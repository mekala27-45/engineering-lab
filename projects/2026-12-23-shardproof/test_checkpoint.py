import json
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


if __name__ == "__main__":
    unittest.main()
