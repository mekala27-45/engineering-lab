import concurrent.futures
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest

from durable import DurableMaterializer
from durable_study import experiment
from history import Reading


class DurableTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "store.sqlite"
        self.a = Reading("a", "pump", "vibration", 1, 2, 42)
        self.b = Reading("b", "pump", "vibration", 4, 4, 56)
        self.c = Reading("c", "pump", "heat", 3, 4, 72)

    def store(self, ttl=12):
        store = DurableMaterializer(self.path, ttl)
        self.addCleanup(store.close)
        return store

    def test_initial_snapshot_and_validation(self):
        store = self.store()
        with self.assertRaises(ValueError):
            store.snapshot(["pump"])
        self.assertEqual(store.status(), {"cutoff": -1, "ttl": 12, "accepted": 0, "active_versions": 0})
        for bad in (-1, True, 1.2, 10**9+1):
            with self.assertRaises(ValueError):
                store.advance(bad, [])
        with self.assertRaises(ValueError):
            store.advance(3, [self.b])
        self.assertEqual(store.status()["cutoff"], -1)
        with self.assertRaises(ValueError):
            DurableMaterializer(self.path, 1)
        with self.assertRaises(ValueError):
            DurableMaterializer(":memory:")

    def test_retraction_and_revision_order(self):
        store = self.store()
        newer = replace(self.b, id="b2", recorded=7, value=None)
        correction = replace(self.a, id="a2", recorded=6, value=49)
        self.assertEqual(store.advance(7, [newer, correction, self.a, self.b, self.c]), 5)
        self.assertEqual(store.snapshot(["pump"])[1]["pump"], {"vibration": correction, "heat": self.c})
        restore = replace(self.b, id="b3", recorded=8, value=58)
        store.advance(8, [restore])
        self.assertEqual(store.snapshot(["pump"])[1]["pump"]["vibration"], restore)

    def test_ttl_expiration_and_duplicate_after_reopen(self):
        store = DurableMaterializer(self.path, ttl=2)
        try:
            store.advance(2, [self.a])
            store.advance(3, [])
            self.assertEqual(store.snapshot(["pump"])[1]["pump"]["vibration"], self.a)
            store.advance(4, [])
        finally:
            store.close()
        reopened = self.store(ttl=2)
        self.assertEqual(reopened.advance(4, [self.a]), 0)
        self.assertEqual(reopened.status()["accepted"], 1)
        self.assertEqual(reopened.status()["active_versions"], 0)
        self.assertIsNone(reopened.snapshot(["pump"])[1]["pump"]["vibration"])
        with self.assertRaises(ValueError):
            reopened.advance(5, [replace(self.a, value=43)])

    def test_last_operation_in_failed_batch_rolls_back_log_state_and_frontier(self):
        store = self.store()
        store.advance(2, [self.a])
        for bad in (replace(self.a, value=99), replace(self.b, id="tie"),
                    replace(self.c, value=float("nan")), replace(self.c, recorded=7)):
            with self.assertRaises(ValueError):
                store.advance(5, [self.b, bad])
            self.assertEqual(store.status(), {"cutoff": 2, "ttl": 12,
                                              "accepted": 1, "active_versions": 1})
            self.assertEqual(store.snapshot(["pump"])[1]["pump"]["vibration"], self.a)
        self.assertEqual(store.advance(5, [self.b, self.b, self.c]), 2)
        self.assertEqual(store.snapshot(["pump"])[1]["pump"]["vibration"], self.b)
        for cutoff, batch in ((4, []), (5, [replace(self.c, id="late", recorded=5)])):
            with self.assertRaises(ValueError):
                store.advance(cutoff, batch)

    def test_parallel_exact_replays_are_serialized(self):
        self.store()
        barrier = threading.Barrier(6)

        def write():
            conn = DurableMaterializer(self.path)
            try:
                barrier.wait(timeout=10)
                return conn.advance(4, [self.a, self.b, self.c])
            finally:
                conn.close()

        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            counts = list(pool.map(lambda _: write(), range(6)))
        self.assertEqual(sorted(counts), [0, 0, 0, 0, 0, 3])
        final = self.store()
        self.assertEqual(final.status()["accepted"], 3)
        self.assertEqual(final.snapshot(["pump"])[1]["pump"]["vibration"], self.b)

    def test_reader_pins_frontier_even_during_another_writers_commit(self):
        writer = self.store()
        writer.advance(2, [self.a])
        pinned, committed = threading.Event(), threading.Event()

        class PausingReader(DurableMaterializer):
            def _checkpoint(self, stage):
                if stage == "after_read_frontier":
                    pinned.set()
                    if not committed.wait(10):
                        raise RuntimeError("writer did not finish")

        def read():
            reader = PausingReader(self.path)
            try:
                return reader.snapshot(["pump", "missing"])
            finally:
                reader.close()

        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(read)
            try:
                self.assertTrue(pinned.wait(10))
                writer.advance(4, [self.b, self.c])
            finally:
                committed.set()
            cutoff, features = future.result(timeout=10)
        self.assertEqual(cutoff, 2)
        self.assertEqual(features["pump"], {"vibration": self.a, "heat": None})
        self.assertEqual(features["missing"], {"vibration": None, "heat": None})
        self.assertEqual(writer.snapshot(["pump"]), (4, {"pump": {"vibration": self.b, "heat": self.c}}))

    def test_zero_ttl(self):
        store = self.store(ttl=0)
        store.advance(4, [self.a, self.b, self.c])
        self.assertEqual(store.status()["active_versions"], 1)
        self.assertEqual(store.status()["accepted"], 3)
        self.assertEqual(store.snapshot(["pump"])[1]["pump"], {"vibration": self.b, "heat": None})
        store.advance(5, [])
        self.assertEqual(store.status()["active_versions"], 0)


class RecoveryEvidenceTests(unittest.TestCase):
    def test_abrupt_process_exit_and_fleet_parity(self):
        report = experiment()
        self.assertEqual(report["summary"], {"atomic_trials": 9, "atomic_consistent": 9,
                         "atomic_recovered": 9, "split_trials": 3, "split_consistent": 0,
                         "split_recovered": 0})
        for row in report["matrix"]:
            if row["stage"] == "after_commit":
                self.assertEqual(row["retry_accepted"], 0)
            elif row["stage"] == "split_frontier":
                self.assertGreater(row["slot_errors_after_crash"], 0)
                self.assertIsNone(row["retry_accepted"])
            else:
                self.assertGreater(row["retry_accepted"], 0)
        fleet = report["fleet"]
        self.assertEqual(fleet["sql_differences"], 0)
        self.assertEqual(fleet["memory_differences"], 0)
        self.assertEqual(fleet["slots"], 3600)
        self.assertEqual(fleet["source_versions"], fleet["retained_ids"])
        self.assertEqual(fleet["connection_reopens"], 11)


if __name__ == "__main__":
    unittest.main()
