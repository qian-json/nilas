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


if __name__ == "__main__":
    unittest.main()
