#!/usr/bin/env python3
"""Quantile linear correction of the physics band, with a nested, lake-grouped
conformal calibration and a cautious low edge.

Thickness: three linear models (5th, 50th and 95th percentile of the measured
thickness) on 13 inputs the browser app has. They are fitted only on readings where
the physics band has ice; days without physics ice keep the physics band (0 cm).

Calibration is nested: inside the training lakes of each fold, 5 inner folds of whole
lake groups give an out-of-fold score for every training reading; the 5th and 95th
percentile lines are then moved by the 95% quantile of those scores, with each lake
group weighted equally, separately for the first 30 days after freeze-up and later.
The held-out lakes are never used to fit or to calibrate.

The band the app would show:
    low    = min(physics low, calibrated 5th percentile)   (never above physics)
    middle = 50th percentile
    high   = max(calibrated 95th percentile, middle)
    0 <= low <= middle <= high

Ice-on: the same method on the freeze-up rows (likely date = 50th percentile, window =
calibrated 5th to 95th percentile).

    python scripts/learn/eval.py --model qlinear          # cross-validated against physics
    python scripts/learn/eval.py --gate qlinear           # the fixed ship gate
    python scripts/learn/qlinear.py --export FILE.json    # fit on every lake, write the weights
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Callable

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import eval as E  # noqa: E402

TAUS = (0.05, 0.5, 0.95)
SMOOTH_CM = 0.25      # logistic smoothing of the pinball loss, in target units
RIDGE = 1e-4          # on standardized coefficients, not the intercept
INNER_FOLDS = 5
COVERAGE = 0.95       # one-sided, for each edge
EARLY_DAYS = E.EARLY_DAYS
MIN_STRATUM_GROUPS = 5  # a stratum with fewer lake groups in calibration uses the pooled adjustment


def _col(name: str) -> Callable[[E.Table], np.ndarray]:
    return lambda t: np.asarray(t[name], dtype=float)


# Inputs, in order. Each is computed from one CSV column (features.ts) with at most a
# sqrt, a floor at 0 or a flag, so the browser can compute the same value.
THICKNESS_INPUTS: list[tuple[str, str, Callable[[E.Table], np.ndarray]]] = [
    ("physLow", "physics low edge (cm)", _col("physLow")),
    ("physMid", "physics middle (cm)", _col("physMid")),
    ("physHigh", "physics high edge (cm)", _col("physHigh")),
    ("sqrtFddSinceFreezeUp", "square root of freezing degree-days since freeze-up (sqrt of degC day)",
     lambda t: np.sqrt(np.maximum(0.0, np.asarray(t["fddSinceFreezeUp"], dtype=float)))),
    ("daysSinceFreezeUp0", "days since freeze-up, 0 before it",
     lambda t: np.maximum(0.0, np.asarray(t["daysSinceFreezeUp"], dtype=float))),
    ("notFrozenYet", "1 if the middle track has not frozen yet, else 0",
     lambda t: (np.asarray(t["daysSinceFreezeUp"], dtype=float) < 0).astype(float)),
    ("absLat", "latitude (degrees, absolute)", _col("absLat")),
    ("log10AreaKm2", "log10 of lake area (km2)", _col("log10AreaKm2")),
    ("snowDepthCm", "last reported snow depth (cm)", _col("snowDepthCm")),
    ("snowfallSinceFreezeUpCm", "snowfall since freeze-up (cm)", _col("snowfallSinceFreezeUpCm")),
    ("tddSinceFreezeUp", "thawing degree-days since freeze-up (degC day)", _col("tddSinceFreezeUp")),
    ("thawDays14", "days above 0 degC in the last 14 days", _col("thawDays14")),
    ("dayOfSeason", "day of season (days since 1 September)", _col("dayOfSeason")),
]

ICEON_INPUTS: list[tuple[str, str, Callable[[E.Table], np.ndarray]]] = [
    ("likelyDay", "physics likely freeze-up, day of season", _col("likelyDay")),
    ("absLat", "latitude (degrees, absolute)", _col("absLat")),
    ("log10AreaKm2", "log10 of lake area (km2)", _col("log10AreaKm2")),
    ("fddAtLikely", "freezing degree-days of the season up to the likely date (degC day)", _col("fddAtLikely")),
    ("meanT30BeforeLikely", "mean air temperature over the 30 days before the likely date (degC)", _col("meanT30BeforeLikely")),
    ("meanT7BeforeLikely", "mean air temperature over the 7 days before the likely date (degC)", _col("meanT7BeforeLikely")),
    ("snowfallBeforeLikelyCm", "snowfall of the season up to the likely date (cm)", _col("snowfallBeforeLikelyCm")),
]


def inputs(t: E.Table, spec) -> np.ndarray:
    return np.column_stack([f(t) for _, _, f in spec]) if t.n else np.empty((0, len(spec)))


# ---------------------------------------------------------------- fitting


def fit_quantile(Z: np.ndarray, y: np.ndarray, tau: float, smooth: float = SMOOTH_CM, ridge: float = RIDGE) -> np.ndarray:
    """Coefficients [intercept, w...] minimizing the mean logistic-smoothed pinball loss
    tau*r + s*log(1 + exp(-r/s)), r = y - prediction, plus ridge * |w|^2. Convex; as s goes
    to 0 it is the quantile regression loss."""
    n, p = Z.shape
    A = np.column_stack([np.ones(n), Z])
    beta0, *_ = np.linalg.lstsq(A, y, rcond=None)

    def f(beta):
        r = y - A @ beta
        loss = np.mean(tau * r + smooth * np.logaddexp(0.0, -r / smooth)) + ridge * float(beta[1:] @ beta[1:])
        g_r = tau - expit(-r / smooth)
        grad = -(A.T @ g_r) / n
        grad[1:] += 2 * ridge * beta[1:]
        return loss, grad

    res = minimize(f, beta0, jac=True, method="L-BFGS-B", options={"maxiter": 5000, "gtol": 1e-9, "ftol": 1e-13})
    return res.x


class QFit:
    """Inputs clipped to the training range, standardized, then one line per quantile."""

    def __init__(self, X: np.ndarray, y: np.ndarray, taus=TAUS):
        self.lo, self.hi = X.min(axis=0), X.max(axis=0)
        Xc = np.clip(X, self.lo, self.hi)
        self.mu = Xc.mean(axis=0)
        sd = Xc.std(axis=0)
        self.sd = np.where(sd > 0, sd, 1.0)
        Z = (Xc - self.mu) / self.sd
        self.taus = tuple(taus)
        self.beta = {tau: fit_quantile(Z, y, tau) for tau in self.taus}

    def predict(self, X: np.ndarray, tau: float) -> np.ndarray:
        Z = (np.clip(X, self.lo, self.hi) - self.mu) / self.sd
        b = self.beta[tau]
        return b[0] + Z @ b[1:]

    def raw(self, tau: float) -> tuple[float, np.ndarray]:
        """Intercept and coefficients on the clipped raw inputs (same predictions)."""
        b = self.beta[tau]
        w = b[1:] / self.sd
        return float(b[0] - w @ self.mu), w


def weighted_quantile(scores: np.ndarray, groups: np.ndarray, level: float) -> float:
    """Quantile of `scores` with every lake group weighted equally (each row 1/rows of its
    group), at the finite-sample level min(1, level * (1 + 1/G)). Returns the largest score
    when that level is 1."""
    scores = np.asarray(scores, dtype=float)
    if scores.size == 0:
        raise ValueError("no scores to calibrate on")
    keys, inv, counts = np.unique(groups, return_inverse=True, return_counts=True)
    w = 1.0 / counts[inv]
    w = w / w.sum()
    lev = min(1.0, level * (1.0 + 1.0 / len(keys)))
    order = np.argsort(scores, kind="stable")
    cum = np.cumsum(w[order])
    k = int(np.searchsorted(cum, lev - 1e-12))
    return float(scores[order][min(k, scores.size - 1)])


def _groups_of(t: E.Table, o: E.Table) -> dict[str, str]:
    return E.lake_groups(E.lakes_of(t, o))


def calibrate(X: np.ndarray, y: np.ndarray, row_groups: np.ndarray, strata: np.ndarray,
              k: int = INNER_FOLDS) -> dict:
    """Out-of-fold scores from k inner folds of whole lake groups, then the equal-group-weight
    95% quantile of the scores, per stratum (pooled when a stratum has too few groups)."""
    sizes: dict[str, int] = {}
    for g in row_groups:
        sizes[g] = sizes.get(g, 0) + 1
    folds = E.make_folds(sizes, k)
    q_lo = np.full(y.size, math.nan)
    q_hi = np.full(y.size, math.nan)
    for f in folds:
        fs = set(f)
        test = np.array([g in fs for g in row_groups], dtype=bool)
        if test.all() or not test.any():
            continue
        m = QFit(X[~test], y[~test], (TAUS[0], TAUS[2]))
        q_lo[test] = m.predict(X[test], TAUS[0])
        q_hi[test] = m.predict(X[test], TAUS[2])
    ok = ~np.isnan(q_lo)
    s_lo = (q_lo - y)[ok]
    s_hi = (y - q_hi)[ok]
    g_ok, st_ok = row_groups[ok], strata[ok]
    out = {"pooled": (weighted_quantile(s_lo, g_ok, COVERAGE), weighted_quantile(s_hi, g_ok, COVERAGE)),
           "scoredRows": int(ok.sum()), "innerFolds": len(folds)}
    for s in sorted(set(strata.tolist())):
        sel = st_ok == s
        n_groups = len(set(g_ok[sel].tolist()))
        if n_groups >= MIN_STRATUM_GROUPS:
            out[s] = (weighted_quantile(s_lo[sel], g_ok[sel], COVERAGE), weighted_quantile(s_hi[sel], g_ok[sel], COVERAGE))
        else:
            out[s] = out["pooled"]
    return out


def thickness_strata(t: E.Table) -> np.ndarray:
    d = np.asarray(t["daysSinceFreezeUp"], dtype=float)
    return np.where(d <= EARLY_DAYS, "early", "later").astype(object)


# ---------------------------------------------------------------- the model eval.py runs


class QLinearModel:
    name = "qlinear"
    label = ("Quantile linear (5th, 50th, 95th percentile) on 13 inputs, nested lake-grouped conformal "
             "calibration; low = min(physics low, calibrated 5th percentile)")

    def fit(self, t: E.Table, o: E.Table) -> "QLinearModel":
        # Lazy: eval.py fits a fresh model for every fold, also folds with no thickness rows.
        self._t, self._o = t, o
        self._groups = _groups_of(t, o)
        self._th = None
        self._io = None
        return self

    # thickness

    def _fit_thickness(self) -> None:
        t = self._t
        tt = t.take(np.flatnonzero(t["physHigh"] > 0))
        X, y = inputs(tt, THICKNESS_INPUTS), np.asarray(tt["measuredCm"], dtype=float)
        g = np.array([self._groups[i] for i in tt["lakeId"]], dtype=object)
        self._th = {"fit": QFit(X, y), "cal": calibrate(X, y, g, thickness_strata(tt))}

    def predict_thickness(self, t: E.Table):
        low, mid, high = (np.asarray(t[c], dtype=float).copy() for c in ("physLow", "physMid", "physHigh"))
        ice = high > 0
        if not ice.any():
            return low, mid, high
        if self._th is None:
            self._fit_thickness()
        fit, cal = self._th["fit"], self._th["cal"]
        ti = t.take(np.flatnonzero(ice))
        X = inputs(ti, THICKNESS_INPUTS)
        st = thickness_strata(ti)
        a_lo = np.array([cal[s][0] for s in st])
        a_hi = np.array([cal[s][1] for s in st])
        l2 = np.minimum(low[ice], fit.predict(X, TAUS[0]) - a_lo)
        m2 = fit.predict(X, TAUS[1])
        h2 = fit.predict(X, TAUS[2]) + a_hi
        l2 = np.maximum(0.0, l2)
        m2 = np.maximum(l2, m2)
        h2 = np.maximum(m2, h2)
        low[ice], mid[ice], high[ice] = l2, m2, h2
        return low, mid, high

    # ice-on

    def _fit_iceon(self) -> None:
        o = self._o
        oo = o.take(np.flatnonzero(~np.isnan(o["_physLikelyDay"])))
        X, y = inputs(oo, ICEON_INPUTS), np.asarray(oo["observedDay"], dtype=float)
        g = np.array([self._groups[i] for i in oo["lakeId"]], dtype=object)
        self._io = {"fit": QFit(X, y), "cal": calibrate(X, y, g, np.full(oo.n, "all", dtype=object))}

    def predict_iceon(self, o: E.Table):
        early = np.full(o.n, math.nan)
        likely = np.full(o.n, math.nan)
        late = np.full(o.n, math.nan)
        ok = ~np.isnan(o["_physLikelyDay"])
        if not ok.any():
            return early, likely, late
        if self._io is None:
            self._fit_iceon()
        fit, (a_lo, a_hi) = self._io["fit"], self._io["cal"]["all"]
        X = inputs(o.take(np.flatnonzero(ok)), ICEON_INPUTS)
        li = np.round(fit.predict(X, TAUS[1]))
        early[ok] = np.minimum(np.round(fit.predict(X, TAUS[0]) - a_lo), li)
        likely[ok] = li
        late[ok] = np.maximum(np.round(fit.predict(X, TAUS[2]) + a_hi), li)
        return early, likely, late


# ---------------------------------------------------------------- export


def _lines(fit: QFit, spec) -> dict:
    out = {}
    for tau in fit.taus:
        b0, w = fit.raw(tau)
        out[f"q{round(tau * 100):02d}"] = {"intercept": b0, "coef": {name: float(c) for (name, _, _), c in zip(spec, w)}}
    return out


def export(t: E.Table, o: E.Table) -> dict:
    """Fits on every lake and returns the weights (raw-input coefficients), the input ranges
    and the calibration, with the counts the screen sentence needs."""
    m = QLinearModel().fit(t, o)
    m._fit_thickness()
    m._fit_iceon()
    tt = t.take(np.flatnonzero(t["physHigh"] > 0))
    regions: dict[str, int] = {}
    for r in tt["region"]:
        k = E.region_of(r)
        regions[k] = regions.get(k, 0) + 1
    th, io = m._th, m._io
    return {
        "model": "qlinear",
        "taus": list(TAUS),
        "thickness": {
            "inputs": [{"name": n, "meaning": d, "min": float(a), "max": float(b)}
                       for (n, d, _), a, b in zip(THICKNESS_INPUTS, th["fit"].lo, th["fit"].hi)],
            "lines": _lines(th["fit"], THICKNESS_INPUTS),
            "calibration": {k: {"lowCm": v[0], "highCm": v[1]} for k, v in th["cal"].items() if isinstance(v, tuple)},
            "earlyDays": EARLY_DAYS,
            "readings": int(tt.n),
            "lakes": len(set(tt["lakeId"])),
            "lakeGroups": len({m._groups[i] for i in tt["lakeId"]}),
            "lakeSeasons": len(set(zip(tt["lakeId"], tt["season"]))),
            "readingsByRegion": regions,
        },
        "iceOn": {
            "inputs": [{"name": n, "meaning": d, "min": float(a), "max": float(b)}
                       for (n, d, _), a, b in zip(ICEON_INPUTS, io["fit"].lo, io["fit"].hi)],
            "lines": _lines(io["fit"], ICEON_INPUTS),
            "calibration": {"lowDays": io["cal"]["all"][0], "highDays": io["cal"]["all"][1]},
            "dates": int((~np.isnan(o["_physLikelyDay"])).sum()),
        },
        "smoothCm": SMOOTH_CM,
        "ridge": RIDGE,
        "innerFolds": INNER_FOLDS,
        "coverage": COVERAGE,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--thickness", type=Path, default=E.DATA / "thickness.csv")
    ap.add_argument("--iceon", type=Path, default=E.DATA / "iceon.csv")
    ap.add_argument("--export", type=Path, required=True, help="write the weights fitted on every lake to this JSON file")
    args = ap.parse_args(argv)
    w = export(E.load_thickness(args.thickness), E.load_iceon(args.iceon))
    args.export.write_text(json.dumps(w, indent=1) + "\n", encoding="utf-8")
    print(f"Wrote {args.export} ({args.export.stat().st_size} bytes).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
