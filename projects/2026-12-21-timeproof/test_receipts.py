import concurrent.futures
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest

from history import Reading
from receipt_study import experiment
from receipts import ReceiptConflict, ReceiptStore


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "receipt.sqlite"
        self.a = Reading("a", "pump", "heat", 1, 1, 42)
        self.b = Reading("b", "pump", "vibration", 1, 1, 66)

    def store(self):
        store = ReceiptStore(self.path)
        self.addCleanup(store.close)
        return store

    def test_receipt_persists_after_newer_batch_and_restart(self):
        store = self.store()
        first = store.apply("first", 1, [self.a, self.b])
        later = replace(self.a, id="later", measured=2, recorded=2)
        store.apply("second", 2, [later])
        reopened = self.store()
        before = reopened.status()
        replay = reopened.apply("first", 1, [self.b, replace(self.a, value=42.0)])
        self.assertEqual(first, {"request_id": "first", "cutoff": 1, "accepted": 2, "replayed": False})
        self.assertEqual(replay, {**first, "replayed": True})
        self.assertEqual(reopened.status(), before)
        self.assertEqual(reopened.snapshot(["pump"])[1]["pump"]["heat"], later)

    def test_changed_payload_and_multiplicity_are_conflicts(self):
        store = self.store()
        store.apply("x", 1, [self.a])
        for cutoff, rows in ((1, [replace(self.a, value=43)]), (2, [self.a]), (1, [self.a, self.a])):
            with self.assertRaises(ReceiptConflict):
                store.apply("x", cutoff, rows)
        self.assertEqual(store.status()["accepted"], 1)

    def test_failed_request_does_not_reserve_key(self):
        store = self.store()
        with self.assertRaises(ValueError):
            store.apply("x", 1, [self.a, replace(self.a, value=43)])
        self.assertEqual(store.status()["accepted"], 0)
        self.assertEqual(store.apply("x", 1, [self.a])["accepted"], 1)
        with self.assertRaises(ValueError):
            store.apply("y", 1, [self.b])
        self.assertEqual(store.apply("y", 2, [replace(self.b, recorded=2)])["accepted"], 1)

    def test_parallel_same_request_key_single_mutation(self):
        self.store()
        barrier = Barrier(6)
        def submit():
            store = ReceiptStore(self.path)
            try:
                barrier.wait(timeout=10)
                return store.apply("same", 1, [self.a, self.b])
            finally:
                store.close()
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: submit(), range(6)))
        self.assertEqual(sum(not result["replayed"] for result in results), 1)
        self.assertEqual({result["accepted"] for result in results}, {2})
        self.assertEqual(self.store().status()["accepted"], 2)

    def test_invalid_keys_and_cutoffs(self):
        store = self.store()
        for key in ("", "x y", "x/y", "é", "a"*129, None):
            with self.assertRaises(ValueError):
                store.apply(key, 1, [self.a])
        for cutoff in (True, -1, 1.5, 10**9+1):
            with self.assertRaises(ValueError):
                store.apply("x", cutoff, [])
        self.assertEqual(store.status()["cutoff"], -1)

    def test_empty_batch_receipt(self):
        store = self.store()
        first = store.apply("empty", 8, [])
        store.apply("later", 9, [])
        self.assertEqual(first["accepted"], 0)
        self.assertEqual(store.apply("empty", 8, []), {**first, "replayed": True})
        self.assertEqual(store.status()["cutoff"], 9)


class ReceiptEvidenceTests(unittest.TestCase):
    def test_http_delayed_retry_and_actual_process_exit(self):
        evidence = experiment()
        summary = evidence["summary"]
        self.assertEqual(summary, {"stale_retries": 16, "receipt_matches": 16,
            "baseline_stale_rejected": 16, "changed_payload_status": 409,
            "final_snapshot_parity": True, "final_cutoff": 17, "retained_identities": 17})
        self.assertEqual(len(evidence["faults"]), 3)
        self.assertTrue(all(row["recovered"] for row in evidence["faults"]))
        self.assertEqual([r["replayed"] for r in evidence["faults"]], [False, False, True])


if __name__ == "__main__":
    unittest.main()
