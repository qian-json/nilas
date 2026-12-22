"""Tests for scripts/learn/qlinear.py. Run: python -m unittest discover -s tests/learned -p 'test_*.py'"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.dont_write_bytecode = True
REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "learn"))
import eval as ev  # noqa: E402
import qlinear as ql  # noqa: E402


def synthetic(n_lakes=12, per_lake=40, seed=0, no_ice_every=7):
    """Lakes far apart (one group each). Measured ice = 1.2 x physics middle + a lake
    offset + noise; every `no_ice_every`-th row has no physics ice."""
    rng = np.random.default_rng(seed)
    cols = {k: [] for k in ("lakeId", "lakeName", "region", "season", "lat", "lon", "measuredCm", "daysSinceFreezeUp",
                            "fddSinceFreezeUp", "physLow", "physMid", "physHigh", "absLat", "log10AreaKm2", "snowDepthCm",
                            "snowfallSinceFreezeUpCm", "tddSinceFreezeUp", "thawDays14", "dayOfSeason")}
    for k in range(n_lakes):
        off = rng.normal(0, 3)
        for j in range(per_lake):
            d = int(rng.integers(-5, 120))
            fdd = max(0.0, d) * rng.uniform(5, 12)
            mid = 3.0 * np.sqrt(fdd)
            no_ice = j % no_ice_every == 0
            low, high = (0.0, 0.0) if no_ice else (0.7 * mid, 1.3 * mid + 1)
            mid = 0.0 if no_ice else mid
            meas = max(0.0, 1.2 * mid + off + rng.normal(0, 4)) if not no_ice else 0.0
            cols["lakeId"].append(f"l{k}")
            cols["lakeName"].append(f"Lake {k}")
            cols["region"].append("Finland")
            cols["season"].append(f"{2000 + j % 5}-{1 + j % 5:02d}")
            cols["lat"].append(50.0 + 2 * k)
            cols["lon"].append(10.0 + 3 * k)
            cols["measuredCm"].append(meas)
            cols["daysSinceFreezeUp"].append(d)
            cols["fddSinceFreezeUp"].append(fdd)
            cols["physLow"].append(low)
            cols["physMid"].append(mid)
            cols["physHigh"].append(high)
            cols["absLat"].append(50.0 + 2 * k)
            cols["log10AreaKm2"].append(0.1 * k)
            cols["snowDepthCm"].append(rng.uniform(0, 40))
            cols["snowfallSinceFreezeUpCm"].append(rng.uniform(0, 80))
            cols["tddSinceFreezeUp"].append(rng.uniform(0, 10))
            cols["thawDays14"].append(float(rng.integers(0, 5)))
            cols["dayOfSeason"].append(90.0 + max(0, d))
    out = {k: np.array(v, dtype=object) if k in ev.TEXT_COLUMNS else np.array(v, dtype=float) for k, v in cols.items()}
    t = ev.Table(out, [])
    t.cols["month"] = np.array([1] * t.n)
    o = ev.Table({
        "lakeId": np.array([], dtype=object), "lakeName": np.array([], dtype=object),
        "lat": np.array([]), "lon": np.array([]), "observedDay": np.array([]), "_physLikelyDay": np.array([]),
        "_physEarlyDay": np.array([]), "_physLateDay": np.array([]),
    }, [])
    return t, o


class Fitting(unittest.TestCase):
    def test_smoothed_loss_matches_the_exact_quantile_regression(self):
        from sklearn.linear_model import QuantileRegressor

        rng = np.random.default_rng(3)
        Z = rng.normal(size=(600, 3))
        y = 10 + Z @ np.array([2.0, -1.0, 0.5]) + rng.normal(0, 2, 600) * (1 + 0.5 * (Z[:, 0] > 0))
        for tau in ql.TAUS:
            b = ql.fit_quantile(Z, y, tau)
            r = QuantileRegressor(quantile=tau, alpha=0, solver="highs").fit(Z, y)
            self.assertAlmostEqual(float(np.mean(y < b[0] + Z @ b[1:])), tau, delta=0.02)
            np.testing.assert_allclose(b[1:], r.coef_, atol=0.35)
            self.assertAlmostEqual(b[0], r.intercept_, delta=0.35)

    def test_raw_coefficients_give_the_same_predictions(self):
        rng = np.random.default_rng(1)
        X = rng.normal(size=(200, 4)) * [1, 10, 100, 0.1] + [0, 5, 50, 1]
        y = X @ [1.0, 0.2, 0.01, 3.0] + rng.normal(0, 1, 200)
        f = ql.QFit(X, y)
        Xn = rng.normal(size=(20, 4)) * [3, 30, 300, 0.3]  # partly outside the training range
        for tau in ql.TAUS:
            b0, w = f.raw(tau)
            np.testing.assert_allclose(b0 + np.clip(Xn, f.lo, f.hi) @ w, f.predict(Xn, tau), atol=1e-9)

    def test_inputs_are_clipped_to_the_training_range(self):
        X = np.array([[0.0], [1.0], [2.0], [3.0]])
        f = ql.QFit(X, np.array([0.0, 1.0, 2.0, 3.0]))
        for tau in ql.TAUS:
            self.assertAlmostEqual(f.predict(np.array([[30.0]]), tau)[0], f.predict(np.array([[3.0]]), tau)[0])


class Calibration(unittest.TestCase):
    def test_each_lake_group_weighs_the_same(self):
        # Group a: 9 rows of score 0. Group b: 1 row of score 10. With row weights the
        # 60% quantile would be 0 (9 of 10 rows); with equal group weights b holds half the mass.
        s = np.array([0.0] * 9 + [10.0])
        g = np.array(["a"] * 9 + ["b"], dtype=object)
        self.assertEqual(ql.weighted_quantile(s, g, 0.4), 10.0)      # level 0.4 x 1.5 = 0.6 > 0.5
        self.assertEqual(ql.weighted_quantile(s, g, 0.3), 0.0)       # 0.45 < 0.5

    def test_finite_sample_level_reaches_the_largest_score(self):
        s = np.arange(10.0)
        g = np.array([str(i) for i in range(10)], dtype=object)
        # 0.95 x (1 + 1/10) > 1: the largest score.
        self.assertEqual(ql.weighted_quantile(s, g, 0.95), 9.0)
        # 0.5 x 1.1 = 0.55: the 6th of 10 equal weights.
        self.assertEqual(ql.weighted_quantile(s, g, 0.5), 5.0)

    def test_small_stratum_uses_the_pooled_adjustment(self):
        t, _ = synthetic(n_lakes=8)
        tt = t.take(np.flatnonzero(t["physHigh"] > 0))
        X, y = ql.inputs(tt, ql.THICKNESS_INPUTS), tt["measuredCm"]
        g = tt["lakeId"]
        strata = np.where(np.arange(tt.n) < 3, "tiny", "big").astype(object)  # "tiny": one lake
        cal = ql.calibrate(X, y, g, strata)
        self.assertEqual(cal["tiny"], cal["pooled"])
        self.assertEqual(cal["scoredRows"], tt.n)

    def test_low_edge_covers_new_lakes(self):
        t, o = synthetic(n_lakes=16, per_lake=60, seed=5)
        lakes = ev.lakes_of(t, o)
        groups = ev.lake_groups(lakes)
        sizes = {}
        for i in t["lakeId"]:
            sizes[groups[i]] = sizes.get(groups[i], 0) + 1
        folds = ev.split(t, o, groups, ev.make_folds(sizes, None))
        ev.check_no_leak(t, o, groups, folds)
        p = ev.cross_validate(ql.QLinearModel, t, o, folds)
        ice = t["physHigh"] > 0
        self.assertLessEqual(float(np.mean(t["measuredCm"][ice] < p.low[ice])), 0.07)
        self.assertLessEqual(float(np.mean(t["measuredCm"][ice] > p.high[ice])), 0.10)


class Band(unittest.TestCase):
    def setUp(self):
        self.t, self.o = synthetic()
        self.m = ql.QLinearModel().fit(self.t, self.o)
        self.low, self.mid, self.high = self.m.predict_thickness(self.t.without(ev.THICKNESS_LABELS))

    def test_low_never_above_physics_and_band_is_ordered(self):
        self.assertTrue((self.low <= self.t["physLow"] + 1e-12).all())
        self.assertTrue((self.low >= 0).all())
        self.assertTrue((self.low <= self.mid).all())
        self.assertTrue((self.mid <= self.high).all())

    def test_days_without_physics_ice_keep_physics(self):
        none = self.t["physHigh"] <= 0
        self.assertTrue(none.any())
        for a, c in ((self.low, "physLow"), (self.mid, "physMid"), (self.high, "physHigh")):
            np.testing.assert_array_equal(a[none], self.t[c][none])
        self.assertTrue((self.high[none] == 0).all())

    def test_middle_learns_the_bias(self):
        ice = self.t["physHigh"] > 0
        e_phys = np.abs(self.t["physMid"][ice] - self.t["measuredCm"][ice]).mean()
        e_model = np.abs(self.mid[ice] - self.t["measuredCm"][ice]).mean()
        self.assertLess(e_model, e_phys)

    def test_calibration_uses_only_training_lakes(self):
        # Changing the held-out lake's measured values does not change its predictions.
        t = self.t
        test = t["lakeId"] == "l0"
        train = t.take(np.flatnonzero(~test))
        held = t.take(np.flatnonzero(test))
        p1 = ql.QLinearModel().fit(train, self.o).predict_thickness(held.without(ev.THICKNESS_LABELS))
        t2 = ev.Table(dict(t.cols), [])
        t2.cols["measuredCm"] = np.where(test, 999.0, t["measuredCm"])
        held2 = t2.take(np.flatnonzero(test))
        p2 = ql.QLinearModel().fit(train, self.o).predict_thickness(held2.without(ev.THICKNESS_LABELS))
        for a, b in zip(p1, p2):
            np.testing.assert_array_equal(a, b)

    def test_predict_needs_no_measured_values(self):
        stripped = self.t.without(ev.THICKNESS_LABELS)
        self.assertNotIn("measuredCm", stripped)
        self.m.predict_thickness(stripped)  # no KeyError


class Cli(unittest.TestCase):
    def test_model_flag_is_an_alias_of_models(self):
        self.assertIn("qlinear", ev.MODELS)
        self.assertEqual(ev.MODELS["qlinear"]().name, "qlinear")

    def test_eval_scores_physics_and_qlinear_on_the_same_folds(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "r.json"
            import contextlib
            import io

            with contextlib.redirect_stdout(io.StringIO()):
                code = ev.main(["--model", "qlinear", "--folds", "5", "--json", str(out)])
            self.assertEqual(code, 0)
            r = json.loads(out.read_text())
            self.assertEqual([x["model"] for x in r["rows"]], ["physics", "qlinear"])
            self.assertEqual(r["rows"][0]["thickness"]["n"], r["rows"][1]["thickness"]["n"])

    def test_export_is_small_and_complete(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "w.json"
            import contextlib
            import io

            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(ql.main(["--export", str(out)]), 0)
            self.assertLess(out.stat().st_size, 200_000)
            w = json.loads(out.read_text())
            names = [i["name"] for i in w["thickness"]["inputs"]]
            self.assertEqual(names, [n for n, _, _ in ql.THICKNESS_INPUTS])
            for q in ("q05", "q50", "q95"):
                self.assertEqual(sorted(w["thickness"]["lines"][q]["coef"]), sorted(names))
            self.assertEqual(set(w["thickness"]["calibration"]), {"pooled", "early", "later"})
            self.assertGreater(w["thickness"]["lakeSeasons"], 0)


if __name__ == "__main__":
    unittest.main()
