import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest

from checkpoint import CheckpointError, load_checkpoint, save_checkpoint
from trainer import clone, dataset, initial_state, parameter_vector, train_to


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="shardproof-test-")
        self.root = Path(self.temporary.name)
        train, _ = dataset()
        self.state = train_to(initial_state(), train, 23, workers=3)

    def tearDown(self):
        self.temporary.cleanup()

    def test_round_trip_preserves_optimizer_cursor_and_history(self):
        path = save_checkpoint(self.root / "generation", self.state, 4)
        loaded = load_checkpoint(path)
        self.assertEqual(loaded, self.state)
        self.assertEqual(parameter_vector(loaded), parameter_vector(self.state))

    def test_storage_topology_does_not_change_state(self):
        states = []
        for count in (1, 2, 3, 5):
            states.append(load_checkpoint(save_checkpoint(self.root / f"shards-{count}", self.state, count)))
        self.assertTrue(all(state == states[0] for state in states))

    def test_interrupted_generation_never_becomes_loadable(self):
        target = self.root / "generation"
        with self.assertRaises(InterruptedError):
            save_checkpoint(target, self.state, 3, interrupt_after=1)
        self.assertFalse(target.exists())
        partial = next(self.root.glob(".partial-*"))
        with self.assertRaises(CheckpointError):
            load_checkpoint(partial)

    def test_missing_changed_and_extra_files_are_held(self):
        cases = []
        for name in ("missing", "changed", "extra"):
            path = save_checkpoint(self.root / name, self.state, 3)
            if name == "missing":
                (path / "rank-001.json").unlink()
            elif name == "changed":
                file = path / "rank-001.json"
                file.write_bytes(file.read_bytes() + b" ")
            else:
                (path / "uncommitted.txt").write_text("extra", encoding="utf-8")
            cases.append(path)
        for path in cases:
            with self.subTest(path=path.name), self.assertRaises(CheckpointError):
                load_checkpoint(path)

    def test_manifest_cannot_escape_generation(self):
        path = save_checkpoint(self.root / "escape", self.state, 2)
        manifest_path = path / "manifest.json"
        manifest = json.loads(manifest_path.read_text())
        manifest["files"][0]["name"] = "../rank-000.json"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaises(CheckpointError):
            load_checkpoint(path)

    def test_existing_generation_is_immutable(self):
        path = save_checkpoint(self.root / "fixed", self.state, 2)
        before = {file.name: file.read_bytes() for file in path.iterdir()}
        with self.assertRaises(CheckpointError):
            save_checkpoint(path, clone(self.state), 2)
        self.assertEqual(before, {file.name: file.read_bytes() for file in path.iterdir()})

    def test_non_finite_state_is_rejected(self):
        broken = clone(self.state)
        broken["params"]["w1"][0] = float("nan")
        with self.assertRaises(CheckpointError):
            save_checkpoint(self.root / "nan", broken)

    def rewrite(self, path, name, mutate):
        """Rehash the altered payload so only semantic validation can catch it."""
        item = path / name
        value = json.loads(item.read_text())
        mutate(value)
        data = json.dumps(value, allow_nan=True).encode()
        item.write_bytes(data)
        manifest_path = path / "manifest.json"
        manifest = json.loads(manifest_path.read_text())
        entry = next(e for e in manifest["files"] if e["name"] == name)
        entry.update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
        manifest_path.write_text(json.dumps(manifest))

    def test_rehashed_inconsistent_metadata_is_held(self):
        mutations = [
            ("negative-cursor", lambda v: v.update(cursor=-1)),
            ("boolean-epoch", lambda v: v.update(epoch=True)),
            ("zero-batch", lambda v: v["config"].update(batch_size=0)),
            ("hidden-shape", lambda v: v["config"].update(hidden=13)),
            ("redistributed-lengths", lambda v: v["lengths"].update(w1=23, b1=13)),
            ("nonfinite-loss", lambda v: v["history"][0].update(loss=float("nan"))),
            ("reordered-history", lambda v: v["history"].reverse()),
            ("excessive-cursor", lambda v: v.update(cursor=100000)),
            ("invalid-momentum", lambda v: v["config"].update(momentum=1.2)),
            ("malformed-history", lambda v: v["history"].__setitem__(0, None)),
        ]
        for label, mutate in mutations:
            with self.subTest(label=label):
                path = save_checkpoint(self.root / label, self.state, 3)
                self.rewrite(path, "trainer.json", mutate)
                with self.assertRaises(CheckpointError):
                    load_checkpoint(path)

    def test_manifest_and_shard_contract(self):
        mutations = [
            ("negative-range", lambda v: v["files"][0].update(start=-1)),
            ("boolean-count", lambda v: v.update(storage_shards=True)),
            ("malformed-entry", lambda v: v["files"].__setitem__(0, None)),
            ("invalid-name", lambda v: v["files"][0].update(name=[])),
            ("extra-trainer-range", lambda v: v["files"][-1].update(start=0, end=1)),
            ("bad-values", lambda v: v.update(values="49")),
        ]
        for label, mutate in mutations:
            with self.subTest(label=label):
                path = save_checkpoint(self.root / label, self.state, 3)
                manifest_path = path / "manifest.json"
                value = json.loads(manifest_path.read_text())
                mutate(value)
                manifest_path.write_text(json.dumps(value))
                with self.assertRaises(CheckpointError):
                    load_checkpoint(path)
        path = save_checkpoint(self.root / "wrong-rank", self.state, 3)
        self.rewrite(path, "rank-000.json", lambda v: v.update(rank=False))
        with self.assertRaises(CheckpointError):
            load_checkpoint(path)

    def test_duplicate_json_keys_are_held(self):
        path = save_checkpoint(self.root / "duplicate", self.state, 3)
        manifest_path = path / "manifest.json"
        manifest_path.write_bytes(manifest_path.read_bytes().replace(b'"step":23', b'"step":0,"step":23'))
        with self.assertRaises(CheckpointError):
            load_checkpoint(path)

    def test_completed_but_unpublished_staging_is_held(self):
        path = save_checkpoint(self.root / "committed", self.state, 3)
        staged = self.root / ".partial-complete"
        shutil.copytree(path, staged)
        with self.assertRaises(CheckpointError):
            load_checkpoint(staged)
        with self.assertRaises(CheckpointError):
            save_checkpoint(self.root / ".partial-reserved", self.state, 3)

    def test_process_exit_before_publish_retains_old_generation(self):
        old = save_checkpoint(self.root / "old", self.state, 3)
        code = """import os, sys
import checkpoint
from checkpoint import save_checkpoint
from trainer import initial_state
checkpoint._rename_noreplace = lambda *_: os._exit(73)
save_checkpoint(sys.argv[1], initial_state(), 3)
"""
        target = self.root / "new"
        process = subprocess.run([sys.executable, "-c", code, str(target)],
                                 cwd=Path(__file__).resolve().parent, timeout=15)
        self.assertEqual(process.returncode, 73)
        self.assertFalse(target.exists())
        incomplete = next(self.root.glob(".partial-*"))
        self.assertTrue((incomplete / "manifest.json").exists())
        with self.assertRaises(CheckpointError):
            load_checkpoint(incomplete)
        self.assertEqual(load_checkpoint(old), self.state)

    def test_invalid_state_cannot_be_published(self):
        broken = clone(self.state)
        broken["velocity"]["w1"].pop()
        broken["velocity"]["b1"].append(0.0)
        target = self.root / "invalid"
        with self.assertRaises(CheckpointError):
            save_checkpoint(target, broken, 3)
        self.assertFalse(target.exists())
        self.assertEqual(list(self.root.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
