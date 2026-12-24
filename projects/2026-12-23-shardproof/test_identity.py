"""Regression cases for training against a different ordered corpus."""

import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from checkpoint import CheckpointError, load_checkpoint, save_checkpoint
from trainer import Config, clone, dataset, initial_state, train_to


class IdentityTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.rows = dataset()[0][:17]
        self.state = train_to(initial_state(Config(batch_size=6)), self.rows, 4)
        self.path = save_checkpoint(self.root / "four", self.state)

    def test_changed_training_inputs_fail_without_mutating_state(self):
        a, b, label = self.rows[0]
        for name, rows in [
            ("order", self.rows[::-1]),
            ("label", [(a, b, 1 - label)] + self.rows[1:]),
            ("feature", [(a + 0.1, b, label)] + self.rows[1:]),
            ("extra", self.rows + self.rows[:1]),
            ("missing", self.rows[:-1]),
            ("replacement", dataset(452)[0][:17]),
        ]:
            with self.subTest(case=name):
                restored = load_checkpoint(self.path)
                with self.assertRaisesRegex(ValueError, "training data mismatch"):
                    train_to(restored, rows, 5)
                self.assertEqual(restored, self.state)

    def test_position_at_short_batches_and_rollover(self):
        for size in (1, 5, 6, 7, 12, 17):
            rows = self.rows[:size]
            for step in (0, 1, 2, 3, 4, 6, 7):
                with self.subTest(size=size, step=step):
                    prefix = train_to(initial_state(Config(batch_size=6)), rows, step)
                    path = save_checkpoint(self.root / f"{size}-{step}", prefix)
                    actual = train_to(load_checkpoint(path), list(rows), 9, workers=2)
                    self.assertEqual(actual, train_to(clone(prefix), rows, 9, workers=2))

    def test_rehashed_but_inconsistent_positions_and_identity(self):
        for case, change in [
            ("wrong_cursor", lambda t: t.update(cursor=5)),
            ("wrong_epoch", lambda t: t.update(epoch=0)),
            ("missing_binding", lambda t: t.update(data_id=None)),
            ("bad_count", lambda t: t["data_id"].update(rows=True)),
            ("bad_digest", lambda t: t["data_id"].update(sha256="g" * 64)),
            ("batch_changed", lambda t: t["config"].update(batch_size=7)),
        ]:
            with self.subTest(case=case):
                path = save_checkpoint(self.root / case, self.state)
                item = path / "trainer.json"
                value = json.loads(item.read_bytes())
                change(value)
                data = json.dumps(value).encode()
                item.write_bytes(data)
                manifest = path / "manifest.json"
                directory = json.loads(manifest.read_bytes())
                entry = next(f for f in directory["files"] if f["name"] == "trainer.json")
                entry.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
                manifest.write_text(json.dumps(directory))
                with self.assertRaises(CheckpointError):
                    load_checkpoint(path)

    def test_checkpoint_before_training_can_bind_once(self):
        state = load_checkpoint(save_checkpoint(self.root / "fresh", initial_state()))
        train_to(state, self.rows, 1)
        with self.assertRaisesRegex(ValueError, "training data mismatch"):
            train_to(state, self.rows[::-1], 2)

    def test_malformed_examples_rejected_before_training(self):
        for rows in ([], [(0.1, 0.2, True)], [(float("nan"), 0.5, 1)], [(1, 2)], [(1, 2, 3)]):
            with self.subTest(rows=rows):
                state = initial_state()
                with self.assertRaises(ValueError):
                    train_to(state, rows, 1)
                self.assertEqual(state, initial_state())

    def test_v1_without_data_identity_is_rejected(self):
        manifest = self.path / "manifest.json"
        old = json.loads(manifest.read_bytes())
        old["format"] = "shardproof/v1"
        manifest.write_text(json.dumps(old))
        with self.assertRaisesRegex(CheckpointError, "unsupported manifest"):
            load_checkpoint(self.path)
