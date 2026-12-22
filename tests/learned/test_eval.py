"""Tests for scripts/learn/eval.py. Run: python -m unittest discover -s tests/learned -p 'test_*.py'"""
import io
import math
import re
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import numpy as np

sys.dont_write_bytecode = True
REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "learn"))
import eval as ev  # noqa: E402


def table(**cols):
    out = {}
    for k, v in cols.items():
        out[k] = np.array(v, dtype=object) if k in ev.TEXT_COLUMNS else np.array(v, dtype=float)
    return ev.Table(out, [])


def tiny():
    """Three lakes. Lake c has only ice-on rows."""
    t = table(
        lakeId=["a", "a", "b", "b"],
        lakeName=["A", "A", "B", "B"],
        lat=[60, 60, 61, 61],
        lon=[24, 24, 25, 25],
        measuredCm=[10, 20, 30, 0],
        physLow=[5, 10, 20, 0],
        physMid=[8, 15, 25, 0],
        physHigh=[12, 22, 35, 0],
        daysSinceFreezeUp=[5, 40, 50, -1],
    )
    t.cols["month"] = np.array([12, 1, 2, 4])
    o = table(
        lakeId=["a", "c"],
        lakeName=["A", "C"],
        lat=[60, 45],
        lon=[24, -90],
        observedDay=[100, 110],
        _physEarlyDay=[95, 100],
        _physLikelyDay=[102, 105],
        _physLateDay=[110, 108],
    )
    return t, o


class LakeGroups(unittest.TestCase):
    def test_close_points_and_same_names_merge(self):
        g = ev.lake_groups({
            "eccc:lake-tornetrask": ("Lake Tornetrask", 68.404, 18.839),
            "liag:X": ("Torneträsk", 68.30, 19.10),
            "x:1": ("Crystal Lake", 46.0019, -89.6132),
            "y:2": ("Crystal", 46.010, -89.600),
            "z:3": ("Other", 50.0, 10.0),
        })
        self.assertEqual(g["eccc:lake-tornetrask"], g["liag:X"])
        self.assertEqual(g["x:1"], g["y:2"])
        self.assertEqual(g["z:3"], "z:3")
        self.assertEqual(g["x:1"], "x:1+y:2")

    def test_lakes_in_one_weather_cell_merge(self):
        # Mendota, Monona and Wingra share one ERA5 cell: their seasons move together.
        g = ev.lake_groups({
            "wisc:mendota": ("Lake Mendota", 43.105, -89.42),
            "wisc:monona": ("Lake Monona", 43.065, -89.36),
            "wisc:wingra": ("Lake Wingra", 43.053, -89.418),
            "far": ("Far", 43.40, -89.42),
        })
        self.assertEqual(g["wisc:mendota"], "wisc:mendota+wisc:monona+wisc:wingra")
        self.assertEqual(g["far"], "far")

    def test_long_lake_measured_far_apart_merges(self):
        # ECCC and SMHI points on Tornetrask are 1.15 deg of longitude (about 53 km) apart.
        g = ev.lake_groups({
            "eccc:lake-tornetrask": ("Lake Tornetrask", 68.404, 18.8393),
            "smhi:70595": ("Torneträsk", 68.194, 19.9886),
            "smhi:far": ("Torneträsk", 66.0, 19.99),
        })
        self.assertEqual(g["eccc:lake-tornetrask"], "eccc:lake-tornetrask+smhi:70595")
        self.assertEqual(g["smhi:far"], "smhi:far")
        self.assertAlmostEqual(ev.km_between(68.404, 18.8393, 68.194, 19.9886), 52.7, delta=0.2)

    def test_basins_of_one_lake_merge_however_far_apart(self):
        g = ev.lake_groups({"syke:402": ("Saimaa", 61.2, 28.1), "syke:412": ("Pyhäselkä", 62.5, 29.7)})
        self.assertEqual(g["syke:402"], g["syke:412"])

    def test_split_ts_is_read(self):
        self.assertEqual(ev.SPLIT_GROUPS["syke:412"], "saimaa")
        self.assertEqual(ev.SPLIT_GROUPS["eccc-itp:YZF"], ev.SPLIT_GROUPS["eccc-itp:YFL"])
        self.assertGreater(len(ev.SPLIT_GROUPS), 40)
        self.assertIsInstance(ev.SPLIT_SEED, int)
        self.assertIn("eccc-itp", ev.SOURCE_SEEDS)

    def test_split_groups_merge_lakes_far_apart(self):
        # Fort Reliance and Yellowknife are about 300 km apart on Great Slave Lake.
        g = ev.lake_groups({"eccc-itp:YFL": ("Great Slave Lake", 62.7, -109.1), "eccc-itp:YZF": ("Back Bay", 62.47, -114.4)})
        self.assertEqual(g["eccc-itp:YFL"], g["eccc-itp:YZF"])

    def test_normalize_name(self):
        self.assertEqual(ev.normalize_name("Lake Torneträsk"), "tornetrask")
        self.assertEqual(ev.normalize_name("Kilpisjärvi - Alajärvi"), "kilpisjarvialajarvi")


class Folds(unittest.TestCase):
    def test_one_fold_per_group_by_default(self):
        self.assertEqual(ev.make_folds({"b": 1, "a": 5}, None), [["a"], ["b"]])

    def test_k_folds_partition_and_are_deterministic(self):
        sizes = {f"l{i}": (i * 7) % 11 + 1 for i in range(13)}
        f1 = ev.make_folds(sizes, 4)
        self.assertEqual(f1, ev.make_folds(dict(reversed(list(sizes.items()))), 4))
        flat = sorted(g for f in f1 for g in f)
        self.assertEqual(flat, sorted(sizes))
        self.assertEqual(len(f1), 4)

    def test_split_holds_out_lakes_in_both_tables(self):
        t, o = tiny()
        groups = ev.lake_groups(ev.lakes_of(t, o))
        folds = ev.split(t, o, groups, ev.make_folds({g: 1 for g in set(groups.values())}, None))
        ev.check_no_leak(t, o, groups, folds)
        fa = next(f for f in folds if f.groups == ["a"])
        self.assertEqual(fa.t_test.tolist(), [0, 1])
        self.assertEqual(fa.o_test.tolist(), [0])
        self.assertEqual(fa.o_train.tolist(), [1])


class LeakCheck(unittest.TestCase):
    def setUp(self):
        self.t, self.o = tiny()
        self.groups = ev.lake_groups(ev.lakes_of(self.t, self.o))

    def test_lake_in_training_and_test_fails(self):
        # Thickness rows of lake a are held out, but its ice-on row stays in training.
        bad = [ev.Fold(["a"], np.array([0, 1]), np.array([2, 3]), np.array([], dtype=int), np.array([0, 1])),
               ev.Fold(["b", "c"], np.array([2, 3]), np.array([0, 1]), np.array([0, 1]), np.array([], dtype=int))]
        with self.assertRaisesRegex(ev.LeakError, "lake ids in both"):
            ev.check_no_leak(self.t, self.o, self.groups, bad)

    def test_merged_group_split_across_sides_fails(self):
        groups = {"a": "a+b", "b": "a+b", "c": "c"}
        folds = [ev.Fold(["a"], np.array([0, 1]), np.array([2, 3]), np.array([0]), np.array([1])),
                 ev.Fold(["b", "c"], np.array([2, 3]), np.array([0, 1]), np.array([1]), np.array([0]))]
        with self.assertRaisesRegex(ev.LeakError, "lake groups in both"):
            ev.check_no_leak(self.t, self.o, groups, folds)

    def test_row_tested_twice_fails(self):
        f = ev.Fold(["a", "b", "c"], np.arange(4), np.array([], dtype=int), np.arange(2), np.array([], dtype=int))
        with self.assertRaisesRegex(ev.LeakError, "tested"):
            ev.check_no_leak(self.t, self.o, self.groups, [f, f])

    def test_leaking_split_fails_the_whole_run(self):
        real = ev.split

        def leaky(t, o, groups, folds):
            out = real(t, o, groups, folds)
            for f in out:
                f.t_train = np.arange(t.n)  # every lake back in training
            return out

        ev.split = leaky
        try:
            err = io.StringIO()
            with redirect_stdout(io.StringIO()), redirect_stderr(err):
                rc = ev.main(["--models", "shift"])
            self.assertEqual(rc, 2)
            self.assertIn("leak", err.getvalue())
        finally:
            ev.split = real


class NoLabelsAtPredict(unittest.TestCase):
    def test_predict_never_sees_measured_values(self):
        t, o = tiny()
        groups = ev.lake_groups(ev.lakes_of(t, o))
        folds = ev.split(t, o, groups, ev.make_folds({g: 1 for g in set(groups.values())}, None))

        class Spy(ev.PhysicsModel):
            name = "spy"

            def predict_thickness(self, tt):
                assert "measuredCm" not in tt
                return super().predict_thickness(tt)

            def predict_iceon(self, oo):
                assert "observedDay" not in oo and "observed" not in oo
                return super().predict_iceon(oo)

        p = ev.cross_validate(Spy, t, o, folds)
        self.assertEqual(p.mid.tolist(), [8, 15, 25, 0])


class Metrics(unittest.TestCase):
    def test_js_round1(self):
        self.assertEqual(ev.js_round1([0.25, -0.25, 1.04]).tolist(), [0.3, -0.2, 1.0])

    def test_thickness_metrics_by_hand(self):
        measured = [0, 0, 5, 12, 30, 40]
        low = [0, 11, 6, 10, 20, 20]
        mid = [0, 14, 8, 15, 25, 30]
        high = [0, 20, 10, 20, 35, 45]
        since = [-1, 3, 3, 10, 60, 90]
        month = [11, 11, 11, 12, 2, 3]
        m = ev.thickness_metrics(measured, low, mid, high, since, month)
        # Readings with ice: 5, 12, 30, 40; errors +3, +3, -5, -10.
        self.assertEqual(m["n"], 4)
        self.assertAlmostEqual(m["biasCm"], -2.25)
        self.assertAlmostEqual(m["maeCm"], 5.25)
        self.assertEqual(m["below"], 1)  # 5 < 6
        self.assertAlmostEqual(m["belowShare"], 0.25)
        self.assertEqual(m["belowAll"], 2)  # plus the 0 cm under an 11 cm low edge
        self.assertAlmostEqual(m["belowAllShare"], 2 / 6)
        self.assertAlmostEqual(m["widthMeanCm"], (4 + 10 + 15 + 25) / 4)
        self.assertEqual((m["early30n"], m["early30Below"]), (2, 1))
        self.assertEqual(m["belowByMonth"]["11"], {"n": 3, "below": 2})
        # "maybe" needs low >= 10 and high > 0: rows 2 (0 cm, low 11), 4, 5, 6.
        self.assertEqual(m["verdictMisses"], 1)
        self.assertEqual((m["thin"], m["thinButMaybe"]), (1, 0))
        self.assertEqual((m["zero"], m["zeroLowAboveZero"], m["zeroMaybe"]), (2, 1, 1))
        self.assertEqual(m["aboveShare"], 0)

    def test_iceon_metrics_by_hand(self):
        nan = math.nan
        m = ev.iceon_metrics([100, 100, 100, 100], [90, nan, 95, 101], [98, nan, 110, 103], [105, nan, nan, 106])
        self.assertEqual((m["n"], m["predicted"], m["noFreeze"]), (4, 3, 1))
        self.assertAlmostEqual(m["biasDays"], (-2 + 10 + 3) / 3)
        self.assertAlmostEqual(m["maeDays"], 5)
        self.assertAlmostEqual(m["inWindowShare"], 2 / 4)  # row 3 has no late date, so it counts
        self.assertAlmostEqual(m["within7Share"], 2 / 3)

    def test_verdicts_match_harness_rule(self):
        self.assertEqual(ev.verdicts(np.array([0, 5, 10, 0]), np.array([0, 12, 30, 1])).tolist(),
                         ["open-water", "not-yet", "maybe-drill", "not-yet"])


class TuningSplit(unittest.TestCase):
    def test_sides_match_split_ts(self):
        # sideOf(id) from scripts/backtest/split.ts at SPLIT_SEED 279, SOURCE_SEEDS {eccc-itp: 12}.
        if ev.SPLIT_SEED != 279 or ev.SOURCE_SEEDS != {"eccc-itp": 12}:
            self.skipTest("split.ts seeds changed; recompute the expected sides")
        expected = {"syke:458": False, "syke:402": True, "syke:412": True, "wisc:monona": False,
                    "wisc:mendota": False, "eccc-itp:YFL": False, "eccc-itp:YZF": False, "eccc-itp:T02": True,
                    "eccc-itp:WIQ": True, "mndnr:27013300": False, "smhi:70595": True, "eccc:lake-239": False,
                    "liag:RA1": False, "syke:528": False}
        self.assertEqual({i: ev.tuning_held_out(i) for i in expected}, expected)

    def test_hash_matches_split_ts(self):
        # Values computed with the TypeScript hash32 in scripts/backtest/split.ts.
        self.assertEqual(ev._hash32("190:syke:458"), 1068518014)
        self.assertEqual(ev._hash32("190:wisc:mendota"), 2802489399)
        self.assertEqual(ev._hash32("190:Kuivajärvi"), 215177694)


@unittest.skipUnless((ev.BASELINE_DATA / "thickness.csv").exists(), "no baseline dataset")
class BaselineData(unittest.TestCase):
    def test_physics_row_reproduces_baseline(self):
        with redirect_stdout(io.StringIO()):
            rc = ev.main(["--models", "", "--expect-baseline",
                          "--thickness", str(ev.BASELINE_DATA / "thickness.csv"),
                          "--iceon", str(ev.BASELINE_DATA / "iceon.csv")])
        self.assertEqual(rc, 0)

    def test_expect_baseline_refuses_another_dataset(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            rc = ev.main(["--models", "", "--expect-baseline", "--folds", "3",
                          "--thickness", str(ev.DATA / "thickness.csv")])
        self.assertEqual(rc, 4)


@unittest.skipUnless((ev.DATA / "thickness.csv").exists(), "no dataset")
class RealData(unittest.TestCase):

    def test_reference_models_run_on_every_row(self):
        t, o = ev.load_thickness(), ev.load_iceon()
        r = ev.run(["shift", "scale"], 5, t, o)
        self.assertEqual([x["model"] for x in r["rows"]], ["physics", "shift", "scale"])
        for row in r["rows"]:
            self.assertEqual(row["thickness"]["readings"], t.n)
            self.assertEqual(row["iceOn"]["n"], o.n)


def gate_table(n_lakes=4, per_lake=10, region="Finland"):
    """n_lakes far-apart lakes with per_lake readings of 20 cm each; physics band 10/15/25."""
    ids = [f"g:{k}" for k in range(n_lakes) for _ in range(per_lake)]
    t = table(
        lakeId=ids,
        lakeName=[i for i in ids],
        region=[region] * len(ids),
        lat=[50 + 2 * int(i[2:]) for i in ids],
        lon=[10.0] * len(ids),
        measuredCm=[20.0] * len(ids),
        physLow=[10.0] * len(ids),
        physMid=[15.0] * len(ids),
        physHigh=[25.0] * len(ids),
        daysSinceFreezeUp=[10.0] * len(ids),
    )
    t.cols["month"] = np.array([12] * len(ids))
    return t


def preds(name, low, mid, high):
    n = len(low)
    nan = np.full(0, math.nan)
    return ev.Predictions(name, name, np.asarray(low, float), np.asarray(mid, float), np.asarray(high, float), nan, nan, nan)


class Gate(unittest.TestCase):
    def setUp(self):
        self.t = gate_table()
        self.groups = ev.lake_groups(ev.lakes_of(self.t))
        n = self.t.n
        self.phys = preds("physics", [10] * n, [15] * n, [25] * n)
        self.scope = np.ones(n, dtype=bool)
        self.v = np.array(["maybe-drill"] * n, dtype=object)

    def cells(self, cand, v_cand=None):
        return ev.gate_cells(self.t, self.phys, cand, self.v, self.v if v_cand is None else v_cand, self.scope, self.groups)

    def test_region_of(self):
        self.assertEqual([ev.region_of(r) for r in ("Finland", "Sweden", "Ontario", "Manitoba (Churchill)", "Northwest Territories", "Wisconsin", "Alaska")],
                         ["Finland", "Sweden", "Canada", "Canada", "Canada", "other", "other"])

    def test_better_middle_passes_every_criterion(self):
        n = self.t.n
        # Middle 19 cm on every lake: MAE 1 cm against 5 cm, on every resample.
        per = ev.gate_verdict(self.cells(preds("m", [10] * n, [19] * n, [25] * n)))
        self.assertEqual(per, {1: True, 2: True, 3: True, 4: True, 5: True})

    def test_physics_against_itself_fails_only_the_gain(self):
        cells = self.cells(self.phys)
        c1 = [c for c in cells if c["criterion"] == 1 and c["region"] == "all"][0]
        self.assertEqual((c1["change"], c1["ci95"], c1["pass"]), (0.0, [0.0, 0.0], False))
        self.assertEqual(ev.gate_verdict(cells), {1: False, 2: True, 3: True, 4: True, 5: True})

    def test_low_edge_above_more_readings_fails(self):
        n = self.t.n
        low = [10] * n
        low[0] = 21  # one reading of 20 cm now under the low edge: 1 of 40 is 2.5%, but physics had 0
        per = ev.gate_verdict(self.cells(preds("m", low, [19] * n, [25] * n)))
        self.assertFalse(per[2])
        self.assertFalse(per[3])  # first 30 days and Dec hold the same reading

    def test_more_maybe_fails_misses_and_zero_cm(self):
        n = self.t.n
        self.t.cols["measuredCm"][:3] = [5.0, 0.0, 0.0]
        self.v = np.array(["not-yet"] * n, dtype=object)
        v_cand = self.v.copy()
        v_cand[:2] = "maybe-drill"
        per = ev.gate_verdict(self.cells(self.phys, v_cand))
        self.assertFalse(per[4])  # the 5 cm and the 0 cm reading get "maybe"
        self.assertFalse(per[5])

    def test_small_region_is_shown_not_judged(self):
        t2 = gate_table(n_lakes=1, per_lake=5, region="Ontario")
        t2.cols["lakeId"] = np.array(["c:0"] * 5, dtype=object)
        t2.cols["lat"] = np.array([70.0] * 5)
        self.t = ev.Table({k: np.concatenate([self.t.cols[k], t2.cols[k]]) for k in self.t.cols})
        self.groups = ev.lake_groups(ev.lakes_of(self.t))
        n = self.t.n
        self.phys = preds("physics", [10] * n, [15] * n, [25] * n)
        self.scope = np.ones(n, dtype=bool)
        self.v = np.array(["maybe-drill"] * n, dtype=object)
        mid = [19] * n
        mid[-1] = 60  # Canada worse (MAE 8.8 cm against 5 cm), on 5 readings
        cells = self.cells(preds("m", [10] * n, mid, [65] * n))
        canada = [c for c in cells if c["criterion"] == 1 and c["region"] == "Canada"][0]
        self.assertEqual((canada["n"], canada["judged"], canada["pass"]), (5, False, False))
        self.assertTrue(ev.gate_verdict(cells)[1])

    def test_scope_follows_the_physics(self):
        self.assertIsNone(ev.gate_scope(ev.ROUGH_PHYSICS_HASH, None))
        self.assertEqual(ev.gate_scope("0123456789ab", None), "split")
        self.assertEqual(ev.gate_scope("0123456789ab", "190"), "190")

    def test_day_bands_must_match_rows_and_create_no_ice(self):
        t = gate_table(n_lakes=1, per_lake=2)
        t.features = ["physLow", "physMid", "physHigh"]
        t.cols["date"] = np.array(["2020-12-01", "2020-12-02"], dtype=object)
        t.cols["physHigh"][1] = 0.0
        t.cols["physLow"][1] = t.cols["physMid"][1] = 0.0
        days = ev.Table({"runKey": np.array(["r"], dtype=object), "date": np.array(["2020-12-01"], dtype=object),
                         "physLow": np.array([10.0]), "physMid": np.array([15.0]), "physHigh": np.array([25.0])},
                        ["physLow", "physMid", "physHigh"])
        ok = preds("m", [9, 0], [16, 0], [26, 0])
        ok.days = (np.array([9.0]), np.array([16.0]), np.array([26.0]))
        ev.check_day_bands(ok, t, days, ["r", "r"])
        bad_day = preds("m", [9, 0], [16, 0], [26, 0])
        bad_day.days = (np.array([9.0]), np.array([17.0]), np.array([26.0]))
        with self.assertRaisesRegex(ev.GateError, "differs"):
            ev.check_day_bands(bad_day, t, days, ["r", "r"])
        made_ice = preds("m", [9, 0], [16, 1], [26, 2])
        made_ice.days = ok.days
        with self.assertRaisesRegex(ev.GateError, "no physics ice"):
            ev.check_day_bands(made_ice, t, days, ["r", "r"])
        unordered = preds("m", [9, 0], [16, 0], [26, 0])
        unordered.days = (np.array([17.0]), np.array([16.0]), np.array([26.0]))
        with self.assertRaisesRegex(ev.GateError, "low <= mid"):
            ev.check_day_bands(unordered, t, days, ["r", "r"])

    def test_gate_refuses_other_folds(self):
        with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            self.assertEqual(ev.main(["--gate", "physics", "--folds", "5", "--looks", ""]), 2)
            self.assertEqual(ev.main(["--gate", "nope", "--looks", ""]), 2)

    def test_record_look(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "looks.md"
            g = {"model": "m", "readingsInScope": 7, "physicsParamsHash": "abc", "criteria": {1: True, 2: False}, "pass": False}
            ev.record_look(path, g, Path("data"))
            ev.record_look(path, g, Path("data"))
            lines = [x for x in path.read_text().splitlines() if x.startswith("- ")]
            self.assertEqual(len(lines), 2)
            self.assertIn("model m", lines[0])
            self.assertIn("(2) FAIL", lines[0])
            self.assertIn("gate FAIL", lines[0])


@unittest.skipUnless((ev.DATA / "summary.json").exists(), "no dataset")
class GateOnRealData(unittest.TestCase):
    """Physics scored against itself through the whole gate: the verdict export runs the
    app's code (node), every check runs, and the result is the one physics must give."""

    @classmethod
    def setUpClass(cls):
        import tempfile
        cls.tmp = tempfile.TemporaryDirectory(prefix="nilas-gate-test-")
        t, o = ev.load_thickness(), ev.load_iceon()
        cls.t = t
        cls.g = ev.run_gate("physics", t, o, ev.DATA, Path(cls.tmp.name))

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_gain_fails_and_answers_pass(self):
        per = self.g["criteria"]
        self.assertFalse(per[1])
        self.assertTrue(per[4])
        self.assertTrue(per[5])
        self.assertFalse(self.g["pass"])

    def test_every_cell_compares_physics_with_itself(self):
        for c in self.g["cells"]:
            self.assertEqual(c.get("physics"), c.get("model"), c)
            if c["criterion"] == 1 and c["n"]:
                self.assertEqual((c["change"], c["ci95"]), (0.0, [0.0, 0.0]))
            if c["criterion"] in (2, 3) and c["n"]:
                # With equal counts only the 5% cap can fail a cell.
                self.assertEqual(c["pass"], c["physics"] / c["n"] <= ev.GATE_MAX_BELOW_SHARE, c)

    def test_scope_is_every_row_with_the_rough_physics(self):
        if self.g["physicsParamsHash"] != ev.ROUGH_PHYSICS_HASH:
            self.skipTest("the rows use other physics; the scope is the tuning held-out lakes")
        self.assertEqual(self.g["readingsInScope"], self.t.n)
        pooled = [c for c in self.g["cells"] if c["criterion"] == 2 and c["region"] == "all"][0]
        self.assertEqual(pooled["n"], self.t.n)

    def test_exported_answers_match_the_band_rule_without_the_review(self):
        if "src/core/safety" in self.g["rule"] and "not in this tree" not in self.g["rule"]:
            self.skipTest("the safety review is in this tree; it can only be more cautious than the band rule")
        self.assertEqual(self.g["physicsAgreesWithBandRule"], self.t.n)

    def test_regions_cover_the_rows(self):
        n = {c["region"]: c["n"] for c in self.g["cells"] if c["criterion"] == 2}
        self.assertGreater(n["Finland"], 0)
        self.assertGreater(n["Sweden"], 0)
        self.assertGreater(n["Canada"], 0)
        self.assertLessEqual(n["Finland"] + n["Sweden"] + n["Canada"], n["all"])


if __name__ == "__main__":
    unittest.main()
