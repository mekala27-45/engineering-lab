import unittest
from dataclasses import replace
from history import History, Reading
from online import Materializer, bundle, fleet, run_replay


class OnlineTests(unittest.TestCase):
    def setUp(self):
        self.a = Reading("a", "pump", "heat", 1, 2, 12)
        self.b = Reading("b", "pump", "heat", 4, 4, 50)
        self.a2 = Reading("a2", "pump", "heat", 1, 6, 32)
        self.b2 = Reading("b2", "pump", "heat", 4, 7, None)

    def test_late_correction_and_tombstone_fallback(self):
        state = Materializer()
        state.advance(6, [self.a2, self.b, self.a])
        self.assertEqual(state.lookup("pump")["heat"], self.b)
        state.advance(7, [self.b2])
        self.assertEqual(state.lookup("pump")["heat"], self.a2)
        restored = replace(self.b2, id="b3", recorded=9, value=44)
        state.advance(9, [restored])
        self.assertEqual(state.lookup("pump")["heat"], restored)

    def test_expiry_is_inclusive_and_does_not_discard_identity(self):
        state = Materializer(ttl=2)
        state.advance(2, [self.a])
        state.advance(3, [])
        self.assertEqual(state.lookup("pump")["heat"], self.a)
        state.advance(4, [self.a])
        self.assertIsNone(state.lookup("pump")["heat"])
        self.assertEqual(state.active_versions, 0)
        self.assertEqual(state.accepted, 1)
        with self.assertRaises(ValueError):
            state.advance(5, [replace(self.a, value=99)])

    def test_expired_revision_is_accepted_but_not_rematerialized(self):
        state = Materializer(ttl=2)
        state.advance(5, [self.a])
        state.advance(6, [self.a2])
        self.assertEqual(state.accepted, 2)
        self.assertEqual(state.active_versions, 0)
        self.assertIsNone(state.lookup("pump")["heat"])

    def test_atomic_batch_on_conflict(self):
        state = Materializer()
        state.advance(2, [self.a])
        for bad in (replace(self.a, value=99), replace(self.b, id="tie"),
                    replace(self.b, id="nan", recorded=5, value=float("nan")),
                    replace(self.b, id="future", recorded=10)):
            with self.assertRaises(ValueError):
                state.advance(5, [self.b, bad])
            self.assertEqual(state.cutoff, 2)
            self.assertEqual(state.accepted, 1)
            self.assertEqual(state.active_versions, 1)
            self.assertEqual(state.lookup("pump")["heat"], self.a)
        self.assertEqual(state.advance(5, [self.b, self.b]), 1)
        self.assertEqual(state.advance(5, [self.b]), 0)

    def test_frontier_validation(self):
        state = Materializer()
        with self.assertRaises(ValueError):
            state.lookup("pump")
        state.advance(4, [self.b])
        for cutoff, arr in ((3, []), (True, []), (5, [self.a]), (4, [self.a])):
            with self.assertRaises(ValueError):
                state.advance(cutoff, arr)
        self.assertEqual(state.cutoff, 4)
        self.assertEqual(state.lookup("pump")["heat"], self.b)

    def test_order_invariance_and_multiple_keys(self):
        rows = [self.a, self.b, self.a2, self.b2,
                replace(self.b, id="other", asset="other"),
                replace(self.b, id="vibration", feature="vibration")]
        one, two = Materializer(), Materializer()
        one.advance(8, rows)
        two.advance(8, reversed(rows))
        self.assertEqual(one.lookup("pump"), two.lookup("pump"))
        self.assertEqual(one.lookup("other"), two.lookup("other"))
        self.assertEqual(one.active_versions, 4)
        self.assertIsNone(one.lookup("missing")["heat"])

    def test_zero_ttl(self):
        state = Materializer(ttl=0)
        state.advance(4, [self.a, self.b])
        self.assertEqual(state.lookup("pump")["heat"], self.b)
        state.advance(5, [])
        self.assertIsNone(state.lookup("pump")["heat"])
        with self.assertRaises(ValueError):
            Materializer(ttl=-1)

    def test_stress_parity_and_baseline_breakdown(self):
        for seed in (9347, 231, 17):
            rows = fleet(seed, assets=8, hours=30)
            metrics = run_replay(rows, [f"pump-{i:02}" for i in range(8)], seed=seed)
            self.assertEqual(metrics["stream_differences"], 0)
            self.assertGreater(metrics["arrival_differences"], 0)
            self.assertEqual(metrics["arrival_differences"],
                             sum(metrics[k] for k in ("arrival_missing", "arrival_wrong_version",
                                                       "arrival_unexpected")))
            self.assertGreater(metrics["duplicated_deliveries"], 0)
            self.assertLess(metrics["max_active_versions"], metrics["max_total_versions"])

    def test_demo_snapshot_matches_sql(self):
        history = History()
        try:
            for step in bundle()["frames"]:
                history.append(Reading(**r) for r in step["arrivals"])
                expected = history.audit("pump", step["cutoff"])["vibration"]
                self.assertEqual(step["online"], expected)
        finally:
            history.close()


if __name__ == "__main__":
    unittest.main()
