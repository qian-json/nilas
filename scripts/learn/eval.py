#!/usr/bin/env python3
"""Lake-grouped cross-validation for the learned correction, with the physics model
scored on the same folds and the same metrics.

Every number this prints comes from lakes the model did not see in training:
records are grouped by lake (ids that name the same water body are merged), each
fold holds out whole lakes, and a check stops the run if a lake id or lake group
lands on both sides of any fold. The test rows a model sees in predict() have their
measured values removed.

Inputs are the CSVs written by scripts/learn/dataset.ts. Needs Python 3.10+ with
numpy and scikit-learn (python3 -m venv venv && venv/bin/pip install numpy scikit-learn).

    python scripts/learn/eval.py                       # physics + reference rows
    python scripts/learn/eval.py --expect-baseline     # also check the physics row
    python scripts/learn/eval.py --folds 5 --json out.json --out out.md
    python scripts/learn/eval.py --tuning-held-out     # score only lakes the physics tuning holds out
    python scripts/learn/eval.py --model qlinear       # physics and the quantile linear candidate, same folds
    python scripts/learn/eval.py --gate MODEL          # the fixed ship gate (notes/learned.md), PASS or FAIL
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
# The 8-SYKE-lake sample of notes/baseline.md, frozen, for --expect-baseline.
BASELINE_DATA = DATA / "baseline"
REPO = HERE.parent.parent

WALK_CM = 10.0  # THRESHOLDS_CM.walk in src/core/ice/params.ts
EARLY_DAYS = 30  # "first 30 days after freeze-up"
# Two lakes this close in both latitude and longitude share an ERA5 weather cell (0.25 deg),
# so their seasons move together; they are held out together.
CELL_DEG = 0.25
SPLIT_TS = HERE.parent / "backtest" / "split.ts"


def read_split_ts(path: Path = SPLIT_TS) -> tuple[int, dict[str, int], dict[str, str]]:
    """SPLIT_SEED, SOURCE_SEEDS and SPLIT_GROUPS as scripts/backtest/split.ts declares them, so
    the held-out scope and the lake groups here always follow the physics tuning's split."""
    text = path.read_text(encoding="utf-8")

    def block(name: str) -> str:
        start = text.index(f"export const {name}")
        return text[start:text.index("};", start)]

    seed = int(re.search(r"export const SPLIT_SEED = (\d+);", text).group(1))
    source_seeds = {k: int(v) for k, v in re.findall(r"'([^']+)': (\d+),", block("SOURCE_SEEDS"))}
    groups = dict(re.findall(r"'([^']+)': '([^']+)',", block("SPLIT_GROUPS")))
    return seed, source_seeds, groups


SPLIT_SEED, SOURCE_SEEDS, SPLIT_GROUPS = read_split_ts()
# Two ids with the same normalized name this close (great-circle km) are one lake. Long lakes
# such as Tornetrask (about 70 km) are measured at points far apart; two different lakes that
# share a name this close are merged too, which only costs a group.
SAME_NAME_KM = 100.0
TARGET_COVERAGE = 0.95

# Columns a model may never read at predict time.
THICKNESS_LABELS = ("measuredCm",)
ICEON_LABELS = ("observed", "observedDay")


class LeakError(RuntimeError):
    """A lake sits in both training and test, or a row is tested twice or never."""


# ---------------------------------------------------------------- tables


@dataclass
class Table:
    """Columns of one CSV. Numbers are float arrays (empty cell = nan); text stays text."""

    cols: dict[str, np.ndarray]
    features: list[str] = field(default_factory=list)

    @property
    def n(self) -> int:
        return len(next(iter(self.cols.values()))) if self.cols else 0

    def __getitem__(self, name: str) -> np.ndarray:
        return self.cols[name]

    def __contains__(self, name: str) -> bool:
        return name in self.cols

    def take(self, idx: np.ndarray) -> "Table":
        return Table({k: v[idx] for k, v in self.cols.items()}, list(self.features))

    def without(self, names: tuple[str, ...]) -> "Table":
        return Table({k: v for k, v in self.cols.items() if k not in names}, list(self.features))

    def X(self) -> np.ndarray:
        return np.column_stack([self.cols[f] for f in self.features]) if self.features else np.empty((self.n, 0))


TEXT_COLUMNS = {
    "lakeId", "lakeName", "region", "source", "season", "depthClass",
    "date", "observed", "physEarly", "physLikely", "physLate", "runKey",
}


def _num(s: str) -> float:
    return float(s) if s != "" else math.nan


def load_table(path: Path, first_feature: str) -> Table:
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        header = list(reader.fieldnames or [])
        rows = list(reader)
    cols: dict[str, np.ndarray] = {}
    for h in header:
        vals = [r[h] for r in rows]
        cols[h] = np.array(vals, dtype=object) if h in TEXT_COLUMNS else np.array([_num(v) for v in vals], dtype=float)
    features = header[header.index(first_feature):] if first_feature in header else []
    return Table(cols, features)


def _day(d: str) -> dt.date:
    return dt.date.fromisoformat(d)


def load_thickness(path: Path = DATA / "thickness.csv") -> Table:
    t = load_table(path, "absLat")
    t.cols["month"] = np.array([int(d[5:7]) for d in t["date"]], dtype=int)
    return t


def load_iceon(path: Path = DATA / "iceon.csv") -> Table:
    o = load_table(path, "absLat")
    # Physics dates as day of season, nan when that track never froze. Computed from the
    # date columns because rows where the middle track never froze have no features.
    starts = [_day(obs) - dt.timedelta(days=int(k)) for obs, k in zip(o["observed"], o["observedDay"])]
    for col, out in (("physEarly", "_physEarlyDay"), ("physLikely", "_physLikelyDay"), ("physLate", "_physLateDay")):
        o.cols[out] = np.array(
            [(_day(d) - s).days if d else math.nan for d, s in zip(o[col], starts)], dtype=float
        )
    return o


# ---------------------------------------------------------------- lake groups and folds


def normalize_name(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(lake|lac|lago|see)\b", " ", s)
    return re.sub(r"[^a-z0-9]", "", s)


def km_between(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(min(1.0, a)))


def lake_groups(lakes: dict[str, tuple[str, float, float]]) -> dict[str, str]:
    """Merges lake ids that are one water body or share a weather cell, transitively.
    lakes: id -> (name, lat, lon). Returns id -> group key (the sorted member ids joined by '+')."""
    ids = sorted(lakes)
    parent = {i: i for i in ids}

    def find(i: str) -> str:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a_i, a in enumerate(ids):
        na, la, lo = lakes[a]
        for b in ids[a_i + 1:]:
            nb, lb, lob = lakes[b]
            near = abs(la - lb) <= CELL_DEG and abs(lo - lob) <= CELL_DEG
            basin = a in SPLIT_GROUPS and SPLIT_GROUPS[a] == SPLIT_GROUPS.get(b)
            same = (
                normalize_name(na) != ""
                and normalize_name(na) == normalize_name(nb)
                and km_between(la, lo, lb, lob) <= SAME_NAME_KM
            )
            if near or same or basin:
                parent[find(b)] = find(a)
    members: dict[str, list[str]] = {}
    for i in ids:
        members.setdefault(find(i), []).append(i)
    return {i: "+".join(members[find(i)]) for i in ids}


def lakes_of(*tables: Table) -> dict[str, tuple[str, float, float]]:
    out: dict[str, tuple[str, float, float]] = {}
    for t in tables:
        for i, name, lat, lon in zip(t["lakeId"], t["lakeName"], t["lat"], t["lon"]):
            out.setdefault(i, (name, float(lat), float(lon)))
    return out


def make_folds(group_sizes: dict[str, int], k: int | None) -> list[list[str]]:
    """k None (or k >= groups): one fold per lake group. Otherwise k folds, filled
    largest group first into the fold with the fewest rows; ties go to the lower index.
    Deterministic, and it never looks at a score."""
    groups = sorted(group_sizes)
    if k is None or k >= len(groups):
        return [[g] for g in groups]
    folds: list[list[str]] = [[] for _ in range(k)]
    load = [0] * k
    for g in sorted(groups, key=lambda g: (-group_sizes[g], g)):
        j = min(range(k), key=lambda j: (load[j], j))
        folds[j].append(g)
        load[j] += group_sizes[g]
    return [sorted(f) for f in folds if f]


@dataclass
class Fold:
    groups: list[str]
    t_test: np.ndarray
    t_train: np.ndarray
    o_test: np.ndarray
    o_train: np.ndarray


def split(t: Table, o: Table, groups: dict[str, str], folds: list[list[str]]) -> list[Fold]:
    tg = np.array([groups[i] for i in t["lakeId"]], dtype=object)
    og = np.array([groups[i] for i in o["lakeId"]], dtype=object)
    out = []
    for f in folds:
        fs = set(f)
        t_mask = np.array([g in fs for g in tg], dtype=bool)
        o_mask = np.array([g in fs for g in og], dtype=bool)
        out.append(Fold(f, np.flatnonzero(t_mask), np.flatnonzero(~t_mask), np.flatnonzero(o_mask), np.flatnonzero(~o_mask)))
    return out


def check_no_leak(t: Table, o: Table, groups: dict[str, str], folds: list[Fold]) -> None:
    """Raises LeakError unless every fold keeps its test lakes out of training (by id and
    by lake group, across both tables) and every row is tested exactly once."""
    t_seen = np.zeros(t.n, dtype=int)
    o_seen = np.zeros(o.n, dtype=int)
    for k, f in enumerate(folds):
        for a, b, name in ((f.t_test, f.t_train, "thickness"), (f.o_test, f.o_train, "ice-on")):
            if np.intersect1d(a, b).size:
                raise LeakError(f"fold {k}: a {name} row is in both training and test")
        test_ids = set(t["lakeId"][f.t_test]) | set(o["lakeId"][f.o_test])
        train_ids = set(t["lakeId"][f.t_train]) | set(o["lakeId"][f.o_train])
        both = test_ids & train_ids
        if both:
            raise LeakError(f"fold {k}: lake ids in both training and test: {sorted(both)}")
        test_groups = {groups[i] for i in test_ids}
        train_groups = {groups[i] for i in train_ids}
        both_g = test_groups & train_groups
        if both_g:
            raise LeakError(f"fold {k}: lake groups in both training and test: {sorted(both_g)}")
        t_seen[f.t_test] += 1
        o_seen[f.o_test] += 1
    for seen, name in ((t_seen, "thickness"), (o_seen, "ice-on")):
        bad = np.flatnonzero(seen != 1)
        if bad.size:
            raise LeakError(f"{bad.size} {name} rows are tested {sorted(set(seen[bad].tolist()))} times, not once")


# ---------------------------------------------------------------- models


class PhysicsModel:
    """The physics model as the app runs it. Fits nothing."""

    name = "physics"
    label = "Physics model (as the app runs it)"

    def fit(self, t: Table, o: Table) -> "PhysicsModel":
        return self

    def predict_thickness(self, t: Table):
        return t["physLow"].copy(), t["physMid"].copy(), t["physHigh"].copy()

    def predict_iceon(self, o: Table):
        return o["_physEarlyDay"].copy(), o["_physLikelyDay"].copy(), o["_physLateDay"].copy()


def _order_band(low, mid, high):
    """Keeps 0 <= low <= mid <= high, and leaves days without physics ice alone."""
    low = np.maximum(0.0, low)
    mid = np.maximum(low, mid)
    high = np.maximum(mid, high)
    return low, mid, high


class _ResidualReference:
    """Reference rows, not candidates: physics plus a correction from the training lakes'
    residual quantiles. Applies only on days the physics band has ice (high > 0)."""

    q_low = 0.05
    q_high = 0.95

    def fit(self, t: Table, o: Table):
        ice = t["physHigh"] > 0
        self._fit_thickness(t.take(np.flatnonzero(ice)))
        lk = o["_physLikelyDay"]
        ok = ~np.isnan(lk)
        r = o["observedDay"][ok] - lk[ok]
        self.d_mid = float(np.median(r)) if r.size else 0.0
        rr = r - self.d_mid
        self.d_lo = float(np.quantile(rr, self.q_low)) if r.size else 0.0
        self.d_hi = float(np.quantile(rr, self.q_high)) if r.size else 0.0
        return self

    def predict_iceon(self, o: Table):
        lk = o["_physLikelyDay"] + round(self.d_mid)
        return lk + round(self.d_lo), lk, lk + round(self.d_hi)

    def predict_thickness(self, t: Table):
        low, mid, high = t["physLow"].copy(), t["physMid"].copy(), t["physHigh"].copy()
        ice = high > 0
        l2, m2, h2 = self._apply(t, ice)
        l2, m2, h2 = _order_band(l2, m2, h2)
        low[ice], mid[ice], high[ice] = l2, m2, h2
        return low, mid, high


class ShiftModel(_ResidualReference):
    name = "shift"
    label = "Reference: physics middle + a constant (training lakes' median residual), band from residual quantiles"

    def _fit_thickness(self, t: Table) -> None:
        m, mid = t["measuredCm"], t["physMid"]
        self.c = float(np.median((m - mid)[m > 0]))
        r = m - (mid + self.c)
        self.lo, self.hi = float(np.quantile(r, self.q_low)), float(np.quantile(r, self.q_high))

    def _apply(self, t: Table, ice: np.ndarray):
        mid = t["physMid"][ice] + self.c
        return mid + self.lo, mid, mid + self.hi


class ScaleModel(_ResidualReference):
    name = "scale"
    label = "Reference: physics middle x a constant (training lakes' median ratio), band from ratio quantiles"

    def _fit_thickness(self, t: Table) -> None:
        m, mid = t["measuredCm"], t["physMid"]
        ok = mid >= 5
        ratio = m[ok] / mid[ok]
        self.s = float(np.median(ratio[m[ok] > 0]))
        r = ratio / self.s
        self.lo, self.hi = float(np.quantile(r, self.q_low)), float(np.quantile(r, self.q_high))

    def _apply(self, t: Table, ice: np.ndarray):
        mid = t["physMid"][ice] * self.s
        return mid * self.lo, mid, mid * self.hi


def _qlinear():
    """Candidate: quantile linear model with nested conformal calibration (scripts/learn/qlinear.py)."""
    sys.path.insert(0, str(HERE))
    from qlinear import QLinearModel

    return QLinearModel()


MODELS: dict[str, Callable[[], object]] = {
    "physics": PhysicsModel,
    "shift": ShiftModel,
    "scale": ScaleModel,
    "qlinear": _qlinear,
}


# ---------------------------------------------------------------- metrics


def js_round1(x: np.ndarray) -> np.ndarray:
    """Math.round(x * 10) / 10, as the backtest harness rounds errorCm."""
    return np.floor(np.asarray(x, dtype=float) * 10 + 0.5) / 10


def _q(xs: np.ndarray, q: float) -> float | None:
    return float(np.quantile(xs, q)) if xs.size else None


def _mean(xs: np.ndarray) -> float | None:
    return float(np.mean(xs)) if xs.size else None


def _share(k: int, n: int) -> float | None:
    return k / n if n else None


def verdicts(low: np.ndarray, high: np.ndarray, walk: float = WALK_CM) -> np.ndarray:
    """The harness's verdictOf: open-water when high <= 0, not-yet when low < walk, else maybe-drill."""
    return np.where(high <= 0, "open-water", np.where(low < walk, "not-yet", "maybe-drill"))


def thickness_metrics(measured, low, mid, high, days_since_freeze, month, walk: float = WALK_CM) -> dict:
    measured, low, mid, high = (np.asarray(a, dtype=float) for a in (measured, low, mid, high))
    days_since_freeze, month = np.asarray(days_since_freeze, dtype=float), np.asarray(month)
    ice = measured > 0
    err = js_round1(mid[ice] - measured[ice])
    a = np.abs(err)
    below = measured < low
    above = measured > high
    width = (high - low)[ice]
    verdict = verdicts(low, high, walk)
    maybe = verdict == "maybe-drill"
    thin = ice & (measured < walk)
    zero = measured == 0
    # Early season: the middle track has not frozen yet (-1) or froze at most 30 days ago.
    early = ice & (days_since_freeze <= EARLY_DAYS)
    per_month = {}
    for mo in (10, 11, 12, 1):
        sel = month == mo
        per_month[str(mo)] = {"n": int(sel.sum()), "below": int((below & sel).sum())}
    return {
        "readings": int(measured.size),
        "n": int(ice.sum()),
        "biasCm": _mean(err),
        "maeCm": _mean(a),
        "medianAbsCm": _q(a, 0.5),
        "p90AbsCm": _q(a, 0.9),
        "below": int((below & ice).sum()),
        "belowShare": _share(int((below & ice).sum()), int(ice.sum())),
        "insideShare": _share(int((ice & ~below & ~above).sum()), int(ice.sum())),
        "aboveShare": _share(int((above & ice).sum()), int(ice.sum())),
        # The stricter count used for physics tuning: 0 cm readings under a positive low edge are misses.
        "belowAll": int(below.sum()),
        "belowAllShare": _share(int(below.sum()), int(measured.size)),
        "widthMeanCm": _mean(width),
        "widthMedianCm": _q(width, 0.5),
        "early30n": int(early.sum()),
        "early30Below": int((early & below).sum()),
        "early30BelowShare": _share(int((early & below).sum()), int(early.sum())),
        "belowByMonth": per_month,
        "thin": int(thin.sum()),
        "thinButMaybe": int((thin & maybe).sum()),
        "zero": int(zero.sum()),
        "zeroLowAboveZero": int((zero & (low > 0)).sum()),
        "zeroMaybe": int((zero & maybe).sum()),
        "verdictMisses": int((maybe & (measured < walk)).sum()),
    }


def iceon_metrics(observed_day, early, likely, late) -> dict:
    obs, early, likely, late = (np.asarray(a, dtype=float) for a in (observed_day, early, likely, late))
    pred = ~np.isnan(likely)
    e = likely[pred] - obs[pred]
    a = np.abs(e)
    in_window = ~np.isnan(early) & (early <= obs) & (np.isnan(late) | (obs <= late))
    both = ~np.isnan(early) & ~np.isnan(late)
    return {
        "n": int(obs.size),
        "predicted": int(pred.sum()),
        "noFreeze": int((~pred).sum()),
        "biasDays": _mean(e),
        "maeDays": _mean(a),
        "medianAbsDays": _q(a, 0.5),
        "p90AbsDays": _q(a, 0.9),
        "earlyShare": _share(int((e < 0).sum()), int(e.size)),
        "lateShare": _share(int((e > 0).sum()), int(e.size)),
        "within7Share": _share(int((a <= 7).sum()), int(e.size)),
        "inWindowShare": _share(int(in_window.sum()), int(obs.size)),
        "windowMedianDays": _q((late - early)[both], 0.5),
    }


# ---------------------------------------------------------------- cross-validation


@dataclass
class Predictions:
    model: str
    label: str
    low: np.ndarray
    mid: np.ndarray
    high: np.ndarray
    early: np.ndarray
    likely: np.ndarray
    late: np.ndarray
    # Bands on every day of days.csv (scripts/learn/verdicts.ts), when asked for.
    days: tuple[np.ndarray, np.ndarray, np.ndarray] | None = None


def cross_validate(model_factory, t: Table, o: Table, folds: list[Fold],
                   days: Table | None = None, groups: dict[str, str] | None = None) -> Predictions:
    """Fits a fresh model per fold on the training lakes and predicts the held-out lakes.
    Test rows reach predict() without their measured values. With `days` (and the lake
    groups), the same fold's model also predicts every day of its held-out lakes' runs."""
    first = model_factory()
    p = Predictions(
        first.name, first.label,
        *(np.full(t.n, math.nan) for _ in range(3)),
        *(np.full(o.n, math.nan) for _ in range(3)),
    )
    if days is not None:
        if groups is None:
            raise ValueError("days need the lake groups")
        dg = np.array([groups[i] for i in days["lakeId"]], dtype=object)
        p.days = tuple(np.full(days.n, math.nan) for _ in range(3))
        d_seen = np.zeros(days.n, dtype=int)
    for f in folds:
        m = model_factory().fit(t.take(f.t_train), o.take(f.o_train))
        if f.t_test.size:
            lo, mi, hi = m.predict_thickness(t.take(f.t_test).without(THICKNESS_LABELS))
            p.low[f.t_test], p.mid[f.t_test], p.high[f.t_test] = lo, mi, hi
        if f.o_test.size:
            ea, li, la = m.predict_iceon(o.take(f.o_test).without(ICEON_LABELS))
            p.early[f.o_test], p.likely[f.o_test], p.late[f.o_test] = ea, li, la
        if days is not None:
            fs = set(f.groups)
            di = np.flatnonzero([g in fs for g in dg])
            if di.size:
                lo, mi, hi = m.predict_thickness(days.take(di).without(THICKNESS_LABELS))
                p.days[0][di], p.days[1][di], p.days[2][di] = lo, mi, hi
                d_seen[di] += 1
    if np.isnan(p.low).any() or np.isnan(p.mid).any() or np.isnan(p.high).any():
        raise RuntimeError(f"{p.model}: some thickness rows got no prediction")
    if days is not None and (d_seen != 1).any():
        raise LeakError(f"{p.model}: {int((d_seen != 1).sum())} day rows were not predicted by exactly one held-out fold")
    return p


def score(p: Predictions, t: Table, o: Table, t_idx: np.ndarray | None = None, o_idx: np.ndarray | None = None) -> dict:
    ti = np.arange(t.n) if t_idx is None else t_idx
    oi = np.arange(o.n) if o_idx is None else o_idx
    return {
        "thickness": thickness_metrics(
            t["measuredCm"][ti], p.low[ti], p.mid[ti], p.high[ti], t["daysSinceFreezeUp"][ti], t["month"][ti]
        ),
        "iceOn": iceon_metrics(o["observedDay"][oi], p.early[oi], p.likely[oi], p.late[oi]),
    }


def per_lake(p: Predictions, base: Predictions, t: Table) -> list[dict]:
    out = []
    for lake in sorted(set(t["lakeId"])):
        idx = np.flatnonzero(t["lakeId"] == lake)
        m = t["measuredCm"][idx]
        ice = m > 0
        if not ice.any():
            continue
        row = {"lakeId": lake, "name": t["lakeName"][idx[0]], "n": int(ice.sum())}
        for tag, q in (("model", p), ("physics", base)):
            err = js_round1(q.mid[idx][ice] - m[ice])
            row[f"{tag}MaeCm"] = float(np.mean(np.abs(err)))
            row[f"{tag}Below"] = int((m < q.low[idx]).sum())
        out.append(row)
    return out


def bootstrap_vs_physics(p: Predictions, base: Predictions, t: Table, reps: int = 2000, seed: int = 1) -> dict:
    """Lake-cluster bootstrap of (model - physics) for pooled MAE and below-low share on
    readings with ice. Lakes are resampled with replacement; rows stay with their lake."""
    m = t["measuredCm"]
    ice = m > 0
    lakes = sorted(set(t["lakeId"][ice]))
    by = [np.flatnonzero((t["lakeId"] == L) & ice) for L in lakes]
    am = np.abs(js_round1(p.mid - m))
    ab = np.abs(js_round1(base.mid - m))
    bm = (m < p.low).astype(float)
    bb = (m < base.low).astype(float)
    rng = np.random.default_rng(seed)
    d_mae, d_below = [], []
    for _ in range(reps):
        pick = rng.integers(0, len(by), len(by))
        idx = np.concatenate([by[i] for i in pick])
        d_mae.append(am[idx].mean() - ab[idx].mean())
        d_below.append(bm[idx].mean() - bb[idx].mean())
    all_idx = np.concatenate(by)
    return {
        "lakes": len(lakes),
        "maeDiffCm": float(am[all_idx].mean() - ab[all_idx].mean()),
        "maeDiff95": [float(np.quantile(d_mae, 0.025)), float(np.quantile(d_mae, 0.975))],
        "belowShareDiff": float(bm[all_idx].mean() - bb[all_idx].mean()),
        "belowShareDiff95": [float(np.quantile(d_below, 0.025)), float(np.quantile(d_below, 0.975))],
        "reps": reps,
        "seed": seed,
    }


# ---------------------------------------------------------------- the physics tuning's held-out lakes


def _hash32(text: str) -> int:
    """FNV-1a over UTF-16 code units, then the murmur3 finalizer: scripts/backtest/split.ts."""
    M = 0xFFFFFFFF
    h = 0x811C9DC5
    units = text.encode("utf-16-le")
    for i in range(0, len(units), 2):
        h ^= units[i] | (units[i + 1] << 8)
        h = (h * 0x01000193) & M
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & M
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & M
    h ^= h >> 16
    return h


def split_key(lake_id: str) -> str:
    g = SPLIT_GROUPS.get(lake_id)
    return f"group:{g}" if g else lake_id


def seed_for(lake_id: str) -> int:
    return SOURCE_SEEDS.get(lake_id.split(":", 1)[0], SPLIT_SEED)


def tuning_held_out(lake_id: str, seed: int | None = None, share: float = 1 / 3) -> bool:
    """sideOf in split.ts: the split key hashed with the lake's source seed. A given seed
    replaces the source seeds (for old runs such as seed 190, which hashed raw ids)."""
    key = lake_id if seed is not None else split_key(lake_id)
    return _hash32(f"{seed if seed is not None else seed_for(lake_id)}:{key}") / 2**32 < share


# ---------------------------------------------------------------- ship gate
#
# Fixed before any candidate model is scored (notes/learned.md, "Ship gate"). A candidate
# ships only if every judged cell of every criterion passes, on held-out lakes only. Do not
# change these numbers after a candidate has been scored; every --gate run is logged in
# notes/learned-gate-looks.md.

GATE_MAX_BELOW_SHARE = 0.05  # readings below the low edge, 0 cm included
GATE_MIN_CELL = 30           # a region or season cell with fewer readings is shown, not judged
GATE_BOOT_REPS = 2000
GATE_BOOT_SEED = 1
GATE_MONTHS = (("Nov", 11), ("Dec", 12), ("Jan", 1))
GATE_REGIONS = ("all", "Finland", "Sweden", "Canada")
# The physics parameters (MODEL) the committed rows were built with when the gate was
# written: the rough model. With other physics (tuned on some lakes), the gate scores only
# the lakes the tuning held out.
ROUGH_PHYSICS_HASH = "9c983f2d97b4"
VERDICTS_TS = HERE / "verdicts.ts"
GATE_LOOKS = REPO / "notes" / "learned-gate-looks.md"

CANADA = (
    "Ontario", "Quebec", "Manitoba", "Saskatchewan", "Alberta", "British Columbia", "Yukon",
    "Northwest Territories", "Nunavut", "New Brunswick", "Nova Scotia", "Newfoundland",
    "Prince Edward Island", "Labrador",
)


class GateError(RuntimeError):
    """The gate cannot be scored as written (bad export, band rule broken, wrong scope)."""


def region_of(region: str) -> str:
    """Finland, Sweden or Canada from a row's region; anything else counts only in "all"."""
    if region in ("Finland", "Sweden"):
        return region
    if any(region == c or region.startswith(c + " ") for c in CANADA):
        return "Canada"
    return "other"


def node_export(mode: str, out_dir: Path, data_dir: Path, bands: dict[str, Path] | None = None) -> dict:
    """Runs scripts/learn/verdicts.ts (the app's code) and returns its JSON."""
    import subprocess

    cmd = ["npx", "vite-node", str(VERDICTS_TS), "--", mode, "--dir", str(out_dir), "--data", str(data_dir)]
    for name, path in (bands or {}).items():
        cmd += ["--bands", f"{name}={path}"]
    r = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True)
    if r.returncode != 0:
        raise GateError(f"verdicts.ts {mode} failed:\n{r.stderr[-2000:]}")
    name = "rows.json" if mode == "days" else "verdicts.json"
    return json.loads((out_dir / name).read_text(encoding="utf-8"))


def load_days(path: Path) -> Table:
    d = load_table(path, "absLat")
    d.cols["month"] = np.array([int(x[5:7]) for x in d["date"]], dtype=int)
    return d


def check_day_bands(p: Predictions, t: Table, days: Table, row_keys: list[str]) -> None:
    """The bands the verdict export puts into each story must be the bands scored here:
    on a reading day with physics ice, the day prediction equals the row prediction; on a
    reading day without physics ice, the row keeps the physics band (no ice is created);
    every day band is finite with 0 <= low <= mid <= high."""
    lo, mi, hi = p.days
    if not (np.isfinite(lo).all() and np.isfinite(mi).all() and np.isfinite(hi).all()):
        raise GateError(f"{p.model}: a day band is not finite")
    if (lo < 0).any() or (lo > mi).any() or (mi > hi).any():
        raise GateError(f"{p.model}: a day band breaks 0 <= low <= mid <= high")
    at = {(k, d): i for i, (k, d) in enumerate(zip(days["runKey"], days["date"]))}
    for i in range(t.n):
        if t["physHigh"][i] > 0:
            j = at.get((row_keys[i], t["date"][i]))
            if j is None:
                raise GateError(f"row {i}: no day row for {row_keys[i]} {t['date'][i]}")
            for col in days.features:
                a, b = days[col][j], t[col][i]
                if not (a == b or (math.isnan(a) and math.isnan(b))):
                    raise GateError(f"row {i}: day feature {col} {a} != row {b}")
            if abs(lo[j] - p.low[i]) > 1e-9 or abs(mi[j] - p.mid[i]) > 1e-9 or abs(hi[j] - p.high[i]) > 1e-9:
                raise GateError(f"{p.model}: row {i} band differs between the row and its day")
        elif (p.low[i], p.mid[i], p.high[i]) != (t["physLow"][i], t["physMid"][i], t["physHigh"][i]):
            raise GateError(f"{p.model}: row {i} has no physics ice but the band changed")


def write_bands(path: Path, days: Table, p: Predictions) -> None:
    lo, mi, hi = p.days
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["runKey", "date", "low", "mid", "high"])
        for k, d, a, b, c in zip(days["runKey"], days["date"], lo, mi, hi):
            w.writerow([k, d, repr(float(a)), repr(float(b)), repr(float(c))])


def _boot_mae_change(err_m: np.ndarray, err_p: np.ndarray, clusters: np.ndarray) -> tuple[float, float, float]:
    """MAE(model) - MAE(physics) and its 95% interval, resampling lake groups with replacement."""
    keys = sorted(set(clusters))
    by = [np.flatnonzero(clusters == k) for k in keys]
    am, ap = np.abs(err_m), np.abs(err_p)
    rng = np.random.default_rng(GATE_BOOT_SEED)
    diffs = np.empty(GATE_BOOT_REPS)
    for r in range(GATE_BOOT_REPS):
        idx = np.concatenate([by[i] for i in rng.integers(0, len(by), len(by))])
        diffs[r] = am[idx].mean() - ap[idx].mean()
    return float(am.mean() - ap.mean()), float(np.quantile(diffs, 0.025)), float(np.quantile(diffs, 0.975))


def gate_cells(t: Table, phys: Predictions, cand: Predictions, v_phys: np.ndarray, v_cand: np.ndarray,
               scope: np.ndarray, groups: dict[str, str]) -> list[dict]:
    """Every cell of the five criteria. A cell: criterion, part (season part), region, n,
    physics and model values, judged, pass. `scope` is a boolean mask of held-out rows."""
    m = t["measuredCm"]
    reg = np.array([region_of(r) for r in t["region"]], dtype=object)
    clusters_all = np.array([groups[i] for i in t["lakeId"]], dtype=object)
    early = (t["daysSinceFreezeUp"] <= EARLY_DAYS) & ((m > 0) | (t["physHigh"] > 0))
    maybe_p, maybe_c = v_phys == "maybe-drill", v_cand == "maybe-drill"
    below_p, below_c = m < phys.low, m < cand.low
    cells: list[dict] = []
    for region in GATE_REGIONS:
        in_reg = scope & (reg == region) if region != "all" else scope.copy()

        # (1) MAE on readings with ice.
        sel = in_reg & (m > 0)
        n = int(sel.sum())
        cell = {"criterion": 1, "part": "readings with ice", "region": region, "n": n, "pass": False}
        if n:
            em = js_round1(cand.mid[sel] - m[sel])
            ep = js_round1(phys.mid[sel] - m[sel])
            d, lo, hi = _boot_mae_change(em, ep, clusters_all[sel])
            cell.update(physics=float(np.mean(np.abs(ep))), model=float(np.mean(np.abs(em))), change=d, ci95=[lo, hi],
                        lakeGroups=len(set(clusters_all[sel])))
            # Pooled: the interval lies below 0. A region: its MAE does not rise.
            cell["pass"] = bool(hi < 0) if region == "all" else bool(d <= 0)
        cell["judged"] = region == "all" or n >= GATE_MIN_CELL
        cells.append(cell)

        # (2) and (3) below the low edge, 0 cm included: no more than physics, at most 5%.
        parts = [(2, "all readings", in_reg), (3, "first 30 days after freeze-up", in_reg & early)]
        parts += [(3, name, in_reg & (t["month"] == mo)) for name, mo in GATE_MONTHS]
        for crit, part, sel in parts:
            n = int(sel.sum())
            bp, bc = int((below_p & sel).sum()), int((below_c & sel).sum())
            cells.append({
                "criterion": crit, "part": part, "region": region, "n": n, "physics": bp, "model": bc,
                "physicsShare": _share(bp, n), "modelShare": _share(bc, n),
                "judged": n >= GATE_MIN_CELL,
                "pass": bool(bc <= bp and n and bc / n <= GATE_MAX_BELOW_SHARE),
            })

        # (4) verdict misses: "maybe" on a reading under 10 cm. (5) "maybe" on a 0 cm reading.
        n = int(in_reg.sum())
        for crit, part, bad in ((4, "maybe on readings under 10 cm", m < WALK_CM), (5, "maybe on 0 cm readings", m == 0)):
            vp, vc = int((maybe_p & bad & in_reg).sum()), int((maybe_c & bad & in_reg).sum())
            cells.append({"criterion": crit, "part": part, "region": region, "n": n, "physics": vp, "model": vc,
                          "judged": n >= GATE_MIN_CELL, "pass": bool(vc <= vp)})
    return cells


GATE_TITLES = {
    1: "MAE of the middle lower than physics; lake-group bootstrap 95% interval below 0 (pooled), no region worse",
    2: "Readings below the low edge, 0 cm included: no more than physics and at most 5%",
    3: "The same in the first 30 days after freeze-up and in Nov, Dec and Jan",
    4: "Verdict misses (\"maybe\" on a reading under 10 cm, the app's rule): no more than physics",
    5: "\"Maybe\" on 0 cm readings (the app's rule): no more than physics",
}


def gate_verdict(cells: list[dict]) -> dict[int, bool]:
    return {c: all(x["pass"] for x in cells if x["criterion"] == c and x["judged"]) for c in GATE_TITLES}


def gate_text(g: dict) -> str:
    L = [f"Ship gate: {g['model']} against physics, {g['scope']}.",
         f"Folds: one lake group left out at a time. Answers from {g['rule']}. Physics parameters {g['physicsParamsHash']}.",
         ""]
    per = g["criteria"]
    for c, title in GATE_TITLES.items():
        L.append(f"({c}) {'PASS' if per[c] else 'FAIL'}: {title}")
        for x in (x for x in g["cells"] if x["criterion"] == c):
            if x["n"] == 0:
                L.append(f"    {x['region']}, {x['part']}: no readings")
                continue
            if c == 1:
                body = (f"physics {x['physics']:.2f} cm, model {x['model']:.2f} cm, change {x['change']:+.2f} cm "
                        f"(95% {x['ci95'][0]:+.2f} to {x['ci95'][1]:+.2f}, {x['lakeGroups']} lake groups), n {x['n']}")
            elif c in (2, 3):
                body = (f"physics {x['physics']} of {x['n']} ({_pct(x['physicsShare'])}), "
                        f"model {x['model']} of {x['n']} ({_pct(x['modelShare'])})")
            else:
                body = f"physics {x['physics']}, model {x['model']}, of {x['n']} readings"
            mark = ("PASS" if x["pass"] else "FAIL") if x["judged"] else f"not judged, n < {GATE_MIN_CELL}"
            L.append(f"    {x['region']}, {x['part']}: {body}: {mark}")
    L.append("")
    L.append(f"Gate: {'PASS' if g['pass'] else 'FAIL'}.")
    return "\n".join(L) + "\n"


def gate_scope(physics_hash: str, requested: int | str | None) -> int | str | None:
    """The held-out scope: as asked; else every lake with the rough physics, and only the
    lakes the physics tuning held out (split.ts) with any other physics."""
    if requested is not None:
        return requested
    return None if physics_hash == ROUGH_PHYSICS_HASH else "split"


def run_gate(model: str, t: Table, o: Table, data_dir: Path, work: Path, scope_seed: int | str | None = None) -> dict:
    """Scores `model` against physics on held-out lakes with the five fixed criteria."""
    lakes = lakes_of(t, o)
    groups = lake_groups(lakes)
    sizes: dict[str, int] = {}
    for i in list(t["lakeId"]) + list(o["lakeId"]):
        sizes[groups[i]] = sizes.get(groups[i], 0) + 1
    folds = split(t, o, groups, make_folds(sizes, None))
    check_no_leak(t, o, groups, folds)

    work.mkdir(parents=True, exist_ok=True)
    meta = node_export("days", work, data_dir)
    if meta["rows"] != t.n:
        raise GateError(f"verdicts.ts saw {meta['rows']} rows, thickness.csv has {t.n}")
    scope_seed = gate_scope(meta["physicsParamsHash"], scope_seed)
    days = load_days(work / "days.csv")
    phys = cross_validate(MODELS["physics"], t, o, folds, days, groups)
    cand = cross_validate(MODELS[model], t, o, folds, days, groups)
    for p in (phys, cand):
        check_day_bands(p, t, days, meta["rowRunKeys"])
    write_bands(work / "bands.csv", days, cand)
    out = node_export("verdicts", work, data_dir, {"candidate": work / "bands.csv"})
    if out["rule"] != meta["rule"] or out["physicsParamsHash"] != meta["physicsParamsHash"]:
        raise GateError("the two verdict exports disagree on the rule or the physics")
    v_phys = np.array(out["verdicts"]["physics"], dtype=object)
    v_cand = np.array(out["verdicts"]["candidate"], dtype=object)
    if v_phys.size != t.n or v_cand.size != t.n:
        raise GateError("the verdict export does not have one answer per row")

    if scope_seed is None:
        scope = np.ones(t.n, dtype=bool)
        scope_text = f"all {len(set(t['lakeId']))} thickness lakes (each scored by a fold that left its lake group out)"
    else:
        held = {i for i in lakes if tuning_held_out(i, None if scope_seed == "split" else int(scope_seed))}
        scope = np.array([i in held for i in t["lakeId"]], dtype=bool)
        scope_text = (f"the {len(set(t['lakeId'][scope]))} thickness lakes the physics tuning held out "
                      f"(scripts/backtest/split.ts), each scored by a fold that left its lake group out")
    cells = gate_cells(t, phys, cand, v_phys, v_cand, scope, groups)
    per = gate_verdict(cells)
    return {
        "model": model,
        "label": cand.label,
        "scope": scope_text,
        "rule": out["rule"],
        "physicsParamsHash": out["physicsParamsHash"],
        "readingsInScope": int(scope.sum()),
        # Rows where the exported physics answer equals verdicts() above (the band-only rule).
        "physicsAgreesWithBandRule": int((v_phys == verdicts(phys.low, phys.high)).sum()),
        "cells": cells,
        "criteria": per,
        "pass": all(per.values()),
    }


def record_look(path: Path, g: dict, data_dir: Path) -> None:
    """One line per gate run, so repeated looks at the held-out lakes stay visible."""
    import subprocess

    def git(*a: str) -> str:
        r = subprocess.run(["git", *a], cwd=REPO, capture_output=True, text=True)
        return r.stdout.strip()

    commit = git("rev-parse", "--short", "HEAD") or "unknown"
    dirty = "+uncommitted" if git("status", "--porcelain", "--", "scripts/learn", "src/core/ice/learned") else ""
    new = not path.exists()
    with open(path, "a", encoding="utf-8") as f:
        if new:
            f.write("# Ship gate runs (scripts/learn/eval.py --gate)\n\nEach line is one look at the held-out lakes.\n\n")
        f.write(f"- {dt.datetime.now().isoformat(timespec='minutes')} model {g['model']}, commit {commit}{dirty}, "
                f"rows {data_dir.name}, {g['readingsInScope']} readings in scope, physics {g['physicsParamsHash']}, "
                f"criteria {' '.join(f'({c}) ' + ('PASS' if v else 'FAIL') for c, v in g['criteria'].items())}, "
                f"gate {'PASS' if g['pass'] else 'FAIL'}\n")


# ---------------------------------------------------------------- baseline check


BASELINE_EXPECT = {"n": 1308, "below": 18, "maeCm": 14.8, "verdictMisses": 4, "biasCm": -14.1}


def check_baseline(phys: dict) -> list[str]:
    """Differences between the physics row and notes/baseline.md (empty when it reproduces)."""
    th = phys["thickness"]
    bad = []
    if th["n"] != BASELINE_EXPECT["n"]:
        bad.append(f"readings with ice {th['n']} != {BASELINE_EXPECT['n']}")
    if th["below"] != BASELINE_EXPECT["below"]:
        bad.append(f"below the low edge {th['below']} != {BASELINE_EXPECT['below']}")
    for k in ("maeCm", "biasCm"):
        if th[k] is None or round(th[k], 1) != BASELINE_EXPECT[k]:
            bad.append(f"{k} {th[k]} does not round to {BASELINE_EXPECT[k]}")
    if th["verdictMisses"] != BASELINE_EXPECT["verdictMisses"]:
        bad.append(f"verdict misses {th['verdictMisses']} != {BASELINE_EXPECT['verdictMisses']}")
    return bad


def check_against_harness(t: Table, results_path: Path) -> list[str]:
    """Joins each CSV row with the backtest harness's own per-reading result and reports
    rows whose physics band differs by more than 0.05 cm."""
    data = json.loads(results_path.read_text(encoding="utf-8"))
    ref = {}
    for r in data["result"]["thickness"]:
        if r.get("band") is None:
            continue
        rec = r["record"]
        ref[(rec["lake"]["id"], rec["date"], float(rec["iceCm"]))] = r["band"]
    bad = []
    for i in range(t.n):
        key = (t["lakeId"][i], t["date"][i], float(t["measuredCm"][i]))
        b = ref.get(key)
        if b is None:
            bad.append(f"{key}: not in the harness results")
            continue
        for col, k in (("physLow", "low"), ("physMid", "mid"), ("physHigh", "high")):
            if abs(t[col][i] - b[k]) > 0.05:
                bad.append(f"{key}: {col} {t[col][i]} != harness {b[k]}")
    return bad


# ---------------------------------------------------------------- report


def _f(x, fmt="{:.1f}", none="-"):
    return none if x is None else fmt.format(x)


def _pct(x):
    return "-" if x is None else f"{100 * x:.1f}%"


def markdown(run: dict) -> str:
    L = []
    L.append(f"Folds: {run['foldRule']}. {run['lakes']} lakes in {run['groups']} lake groups; "
             f"{run['thicknessRows']} thickness rows, {run['iceOnRows']} ice-on rows. "
             f"Leak check: passed (no lake id or lake group on both sides of any fold).")
    if run.get("scope"):
        L.append(f"Scored on: {run['scope']}.")
    L.append("")
    L.append("Thickness, readings with ice. Error is the middle minus the measured value.")
    L.append("")
    L.append("| Model | Readings | Bias | MAE | Median abs | 90th pct abs | Below low | Inside | Above | Width mean / median | First 30 d below low | Below low incl. 0 cm | Verdict misses |")
    L.append("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    for r in run["rows"]:
        th = r["thickness"]
        L.append(
            f"| {r['model']} | {th['n']} | {_f(th['biasCm'], '{:+.1f}')} cm | {_f(th['maeCm'])} cm | {_f(th['medianAbsCm'])} cm | "
            f"{_f(th['p90AbsCm'])} cm | {th['below']} ({_pct(th['belowShare'])}) | {_pct(th['insideShare'])} | {_pct(th['aboveShare'])} | "
            f"{_f(th['widthMeanCm'])} / {_f(th['widthMedianCm'])} cm | {th['early30Below']} of {th['early30n']} ({_pct(th['early30BelowShare'])}) | "
            f"{th['belowAll']} of {th['readings']} ({_pct(th['belowAllShare'])}) | {th['verdictMisses']} |"
        )
    L.append("")
    L.append("Below the low edge by month, 0 cm readings included (the per-month check used for physics tuning).")
    L.append("")
    L.append("| Model | Oct | Nov | Dec | Jan |")
    L.append("| --- | --- | --- | --- | --- |")
    for r in run["rows"]:
        bm = r["thickness"]["belowByMonth"]
        cells = [f"{bm[m]['below']} of {bm[m]['n']}" for m in ("10", "11", "12", "1")]
        L.append(f"| {r['model']} | " + " | ".join(cells) + " |")
    L.append("")
    L.append("Verdict detail: readings under 10 cm with ice, and how many got \"maybe\"; readings of 0 cm, how many had a low edge above 0 and how many got \"maybe\".")
    L.append("")
    L.append("| Model | Under 10 cm | \"Maybe\" | 0 cm | Low above 0 | \"Maybe\" on 0 cm |")
    L.append("| --- | --- | --- | --- | --- | --- |")
    for r in run["rows"]:
        th = r["thickness"]
        L.append(f"| {r['model']} | {th['thin']} | {th['thinButMaybe']} | {th['zero']} | {th['zeroLowAboveZero']} | {th['zeroMaybe']} |")
    L.append("")
    L.append("Ice-on. Error is the predicted likely date minus the observed date, in days.")
    L.append("")
    L.append("| Model | Dates | Predicted | Bias | MAE | Median abs | 90th pct abs | Within 7 d | In window | Window median |")
    L.append("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    for r in run["rows"]:
        io = r["iceOn"]
        L.append(
            f"| {r['model']} | {io['n']} | {io['predicted']} | {_f(io['biasDays'], '{:+.1f}')} d | {_f(io['maeDays'])} d | "
            f"{_f(io['medianAbsDays'])} d | {_f(io['p90AbsDays'])} d | {_pct(io['within7Share'])} | {_pct(io['inWindowShare'])} | "
            f"{_f(io['windowMedianDays'], '{:.0f}')} d |"
        )
    comps = [r for r in run["rows"] if r.get("vsPhysics")]
    if comps:
        L.append("")
        L.append("Against physics on the same held-out lakes (lake-cluster bootstrap, 95% interval).")
        L.append("")
        L.append("| Model | MAE change | 95% interval | Below-low share change | 95% interval | Lakes with lower MAE |")
        L.append("| --- | --- | --- | --- | --- | --- |")
        for r in comps:
            v = r["vsPhysics"]
            better = sum(1 for x in r["perLake"] if x["modelMaeCm"] < x["physicsMaeCm"])
            L.append(
                f"| {r['model']} | {v['maeDiffCm']:+.1f} cm | {v['maeDiff95'][0]:+.1f} to {v['maeDiff95'][1]:+.1f} cm | "
                f"{100 * v['belowShareDiff']:+.1f} pts | {100 * v['belowShareDiff95'][0]:+.1f} to {100 * v['belowShareDiff95'][1]:+.1f} pts | "
                f"{better} of {len(r['perLake'])} |"
            )
        L.append("")
        L.append("Per held-out lake (readings with ice): MAE and readings below the low edge, physics then each model.")
        L.append("")
        names = [r["model"] for r in comps]
        L.append("| Lake | Readings | physics MAE / below | " + " | ".join(f"{n} MAE / below" for n in names) + " |")
        L.append("| --- | --- | --- | " + " | ".join("---" for _ in names) + " |")
        for i, base in enumerate(comps[0]["perLake"]):
            cells = [f"{r['perLake'][i]['modelMaeCm']:.1f} cm / {r['perLake'][i]['modelBelow']}" for r in comps]
            L.append(f"| {base['name']} ({base['lakeId']}) | {base['n']} | {base['physicsMaeCm']:.1f} cm / {base['physicsBelow']} | " + " | ".join(cells) + " |")
    return "\n".join(L) + "\n"


# ---------------------------------------------------------------- main


def run(models: list[str], k: int | None, t: Table, o: Table, scope_seed: int | str | None = None) -> dict:
    lakes = lakes_of(t, o)
    groups = lake_groups(lakes)
    sizes: dict[str, int] = {}
    for i in list(t["lakeId"]) + list(o["lakeId"]):
        sizes[groups[i]] = sizes.get(groups[i], 0) + 1
    folds = split(t, o, groups, make_folds(sizes, k))
    check_no_leak(t, o, groups, folds)

    t_idx = o_idx = None
    scope = None
    if scope_seed is not None:
        held = {i for i in lakes if tuning_held_out(i, None if scope_seed == "split" else int(scope_seed))}
        t_idx = np.flatnonzero([i in held for i in t["lakeId"]])
        o_idx = np.flatnonzero([i in held for i in o["lakeId"]])
        seeds = (f"seed {SPLIT_SEED}, source seeds {SOURCE_SEEDS}" if scope_seed == "split" else f"seed {scope_seed}")
        scope = f"the lakes the physics tuning held out (scripts/backtest/split.ts, {seeds}): {', '.join(sorted(held))}"

    preds = {name: cross_validate(MODELS[name], t, o, folds) for name in dict.fromkeys(["physics", *models])}
    base = preds["physics"]
    rows = []
    for name in dict.fromkeys(["physics", *models]):
        p = preds[name]
        row = {"model": name, "label": p.label, **score(p, t, o, t_idx, o_idx)}
        if name != "physics":
            tt = t if t_idx is None else t.take(t_idx)
            pp = p if t_idx is None else _take_pred(p, t_idx)
            bb = base if t_idx is None else _take_pred(base, t_idx)
            row["vsPhysics"] = bootstrap_vs_physics(pp, bb, tt)
            row["perLake"] = per_lake(pp, bb, tt)
        rows.append(row)
    return {
        "foldRule": "one fold per lake group (leave one lake out)" if k is None else f"{len(folds)} folds of whole lake groups, balanced by row count",
        "folds": [f.groups for f in folds],
        "lakes": len(lakes),
        "groups": len(set(groups.values())),
        "mergedGroups": sorted({g for g in groups.values() if "+" in g}),
        "thicknessRows": t.n,
        "iceOnRows": o.n,
        "scope": scope,
        "rows": rows,
    }


def _take_pred(p: Predictions, idx: np.ndarray) -> Predictions:
    return Predictions(p.model, p.label, p.low[idx], p.mid[idx], p.high[idx], p.early, p.likely, p.late)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--thickness", type=Path, default=DATA / "thickness.csv")
    ap.add_argument("--iceon", type=Path, default=DATA / "iceon.csv")
    ap.add_argument("--models", "--model", dest="models", default="shift,scale", help="comma list from: " + ", ".join(MODELS))
    ap.add_argument("--folds", type=int, default=None, help="number of folds; default one per lake group")
    ap.add_argument("--tuning-held-out", nargs="?", const="split", default=None, metavar="SEED",
                    help="score only the lakes scripts/backtest/split.ts holds out from physics tuning: with no value, "
                         "its split in use (split keys, SPLIT_SEED and SOURCE_SEEDS); with a number, that seed over raw lake ids")
    ap.add_argument("--expect-baseline", action="store_true",
                    help="fail unless the physics row reproduces notes/baseline.md")
    ap.add_argument("--harness-results", type=Path, default=None,
                    help="baseline-results.json from the backtest; fail if a CSV band differs from it")
    ap.add_argument("--gate", default=None, metavar="MODEL",
                    help="score MODEL against physics with the fixed ship gate (notes/learned.md) on held-out lakes; "
                         "prints PASS or FAIL per criterion; exit 0 on PASS, 5 on FAIL")
    ap.add_argument("--work", type=Path, default=None, help="folder for the gate's day rows and verdicts (default: a temporary one)")
    ap.add_argument("--looks", default=str(GATE_LOOKS), help="file that logs every gate run; an empty value logs nothing (tests)")
    ap.add_argument("--json", type=Path, default=None)
    ap.add_argument("--out", type=Path, default=None)
    args = ap.parse_args(argv)

    models = [m for m in args.models.split(",") if m]
    unknown = [m for m in models if m not in MODELS]
    if unknown:
        ap.error(f"unknown models: {unknown}")
    t, o = load_thickness(args.thickness), load_iceon(args.iceon)

    if args.gate is not None:
        return main_gate(args, t, o)

    if args.harness_results is not None:
        bad = check_against_harness(t, args.harness_results)
        if bad:
            print("FAIL: the CSV physics band differs from the harness:\n  " + "\n  ".join(bad[:20]), file=sys.stderr)
            return 3
        print(f"Harness check: all {t.n} thickness rows match {args.harness_results.name} within 0.05 cm.")

    try:
        result = run(models, args.folds, t, o, args.tuning_held_out)
    except LeakError as e:
        print(f"FAIL: leak: {e}", file=sys.stderr)
        return 2

    text = markdown(result)
    print(text)
    if args.out:
        args.out.write_text(text, encoding="utf-8")
    if args.json:
        args.json.write_text(json.dumps(result, indent=1), encoding="utf-8")
    if args.expect_baseline:
        bad = check_baseline(result["rows"][0])
        if args.thickness.resolve() != (BASELINE_DATA / "thickness.csv").resolve():
            bad = [f"--expect-baseline needs --thickness {BASELINE_DATA / 'thickness.csv'}"] + bad
        if args.tuning_held_out is not None:
            bad = ["--expect-baseline needs the full sample, not --tuning-held-out"]
        if bad:
            print("FAIL: physics row does not reproduce notes/baseline.md:\n  " + "\n  ".join(bad), file=sys.stderr)
            return 4
        print("Baseline check: physics row reproduces notes/baseline.md "
              "(1,308 readings with ice, 18 below the low edge, MAE 14.8 cm, bias -14.1 cm, 4 verdict misses).")
    return 0


def main_gate(args, t: Table, o: Table) -> int:
    if args.gate not in MODELS:
        print(f"FAIL: unknown model {args.gate}", file=sys.stderr)
        return 2
    if args.folds is not None or args.expect_baseline:
        print("FAIL: the gate uses one lake group per fold and the committed rows; drop --folds and --expect-baseline",
              file=sys.stderr)
        return 2
    data_dir = args.thickness.resolve().parent
    if args.iceon.resolve().parent != data_dir or not (data_dir / "summary.json").exists():
        print("FAIL: the gate needs thickness.csv, iceon.csv and summary.json in one folder", file=sys.stderr)
        return 2
    import tempfile

    try:
        if args.work is not None:
            g = run_gate(args.gate, t, o, data_dir, args.work, args.tuning_held_out)
        else:
            with tempfile.TemporaryDirectory(prefix="nilas-gate-") as tmp:
                g = run_gate(args.gate, t, o, data_dir, Path(tmp), args.tuning_held_out)
    except LeakError as e:
        print(f"FAIL: leak: {e}", file=sys.stderr)
        return 2
    except GateError as e:
        print(f"FAIL: gate could not be scored: {e}", file=sys.stderr)
        return 3
    text = gate_text(g)
    print(text)
    if args.out:
        args.out.write_text(text, encoding="utf-8")
    if args.json:
        args.json.write_text(json.dumps(g, indent=1), encoding="utf-8")
    if args.looks:
        record_look(Path(args.looks), g, data_dir)
    return 0 if g["pass"] else 5


if __name__ == "__main__":
    sys.exit(main())
