import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from checkpoint import CheckpointError, load_checkpoint, save_checkpoint
from recover import NoRecovery, generation_name, read_receipts, select_generation, state_digest
from restart_study import inventory, run_restart_study
from trainer import Config, dataset, initial_state, train_to


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.rows, _ = dataset()

    def save(self, name_step, actual_step=None, rows=None, config=Config()):
        state = train_to(initial_state(config), self.rows if rows is None else rows,
                         name_step if actual_step is None else actual_step)
        return save_checkpoint(self.root / generation_name(name_step), state)

    def test_fresh_process_replays_exact_full_state_without_mutation(self):
        result = run_restart_study()
        self.assertEqual(result["writer_exit"], 73)
        self.assertFalse(result["baseline_resumed"])
        self.assertTrue(result["full_state_exact"] and result["input_preserved"])
        self.assertEqual(result["state_sha256"], result["reference_sha256"])
        self.assertEqual((result["source_step"], result["target_step"], result["replayed_steps"]), (97, 190, 93))
        self.assertEqual(result["attempts"], [{"step": None, "reason": "unpublished-staging"},
                                              {"step": 140, "reason": "invalid-generation"},
                                              {"step": 97, "reason": "selected"}])

    def test_selection_uses_verified_step_identity_config_and_target(self):
        good = self.save(10)
        self.save(20, actual_step=19)
        self.save(30, rows=dataset(452)[0])
        self.save(40, config=Config(seed=42))
        self.save(50)
        (self.root / generation_name(45)).symlink_to(good, target_is_directory=True)
        (self.root / generation_name(35)).write_text("not a checkpoint")
        (self.root / ".partial-unpublished").mkdir()
        (self.root / "unrelated").write_text("ignored")
        before = inventory(self.root)
        selected, state, attempts = select_generation(self.root, self.rows, Config(), 49)
        self.assertEqual(selected, good)
        self.assertEqual(state, load_checkpoint(good))
        self.assertEqual(attempts, [{"step": None, "reason": "unpublished-staging"},
                                    {"step": 50, "reason": "outside-target"},
                                    {"step": 45, "reason": "invalid-generation"},
                                    {"step": 40, "reason": "config-mismatch"},
                                    {"step": 35, "reason": "invalid-generation"},
                                    {"step": 30, "reason": "data-mismatch"},
                                    {"step": 20, "reason": "step-mismatch"},
                                    {"step": 10, "reason": "selected"}])
        self.assertEqual(before, inventory(self.root))

    def test_equal_target_selects_without_backwards_training(self):
        path = self.save(12)
        selected, state, _ = select_generation(self.root, self.rows, Config(), 12)
        self.assertEqual(selected, path)
        self.assertEqual(state["step"], 12)

    def test_no_compatible_generation_never_restarts_from_scratch(self):
        self.save(10, rows=dataset(452)[0])
        self.save(20)
        with self.assertRaises(NoRecovery) as raised:
            select_generation(self.root, self.rows, Config(), 15)
        self.assertEqual(raised.exception.attempts, [{"step": 20, "reason": "outside-target"},
                                                     {"step": 10, "reason": "data-mismatch"}])
        destination = self.root / "result"
        result = self.cli("resume", str(self.root), "--step", "15", "--out-root", str(destination))
        self.assertEqual(result.returncode, 2)
        self.assertIn("no compatible", json.loads(result.stderr)["error"])
        self.assertFalse(destination.exists())

    def cli(self, *args):
        return subprocess.run([sys.executable, str(Path(__file__).with_name("recover.py")), *args],
                              capture_output=True, text=True, timeout=20)

    def test_cli_write_resume_and_duplicate_output(self):
        result = self.cli("write", str(self.root), "--step", "10")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["published"], generation_name(10))
        output = self.root / "out"
        args = ("resume", str(self.root), "--step", "20", "--out-root", str(output))
        result = self.cli(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        expected = train_to(initial_state(), self.rows, 20)
        self.assertEqual(json.loads(result.stdout)["state_sha256"], state_digest(expected))
        before = inventory(output)
        duplicate = self.cli(*args)
        self.assertEqual(duplicate.returncode, 2)
        self.assertIn("already exists", json.loads(duplicate.stderr)["error"])
        self.assertEqual(before, inventory(output))

    def test_mixed_runs_fall_back_to_exact_recorded_state(self):
        source = self.root / "source"
        receipts = self.root / "trusted.jsonl"
        first = self.cli("write", str(source), "--step", "10")
        second = self.cli("write", str(self.root / "reference"), "--step", "20")
        self.assertEqual((first.returncode, second.returncode), (0, 0))
        receipts.write_text(first.stdout + second.stdout)
        other = train_to(initial_state(), self.rows, 20, reduction="rank_mean")
        save_checkpoint(source / generation_name(20), other)
        before = inventory(source)
        expected = train_to(initial_state(), self.rows, 30)
        args = ("resume", str(source), "--step", "30", "--out-root")
        baseline = self.cli(*args, str(self.root / "baseline"))
        self.assertEqual(baseline.returncode, 0, baseline.stderr)
        self.assertEqual(json.loads(baseline.stdout)["source_step"], 20)
        self.assertNotEqual(json.loads(baseline.stdout)["state_sha256"], state_digest(expected))
        target = self.root / "verified"
        checked = self.cli(*args, str(target), "--receipts", str(receipts))
        self.assertEqual(checked.returncode, 0, checked.stderr)
        report = json.loads(checked.stdout)
        self.assertEqual(report["attempts"], [{"step": 20, "reason": "state-mismatch"},
                                              {"step": 10, "reason": "selected"}])
        self.assertEqual(report["replayed_steps"], 20)
        self.assertEqual(load_checkpoint(target / generation_name(30)), expected)
        self.assertEqual(inventory(source), before)

    def test_resume_preserves_selected_and_older_generations(self):
        older = self.save(10)
        selected = self.save(20)
        staging = self.root / ".partial-interrupted"
        staging.mkdir()
        before = inventory(self.root)
        for output in (selected, older / "child", staging, staging / ".." / selected.name):
            with self.subTest(output=output):
                result = self.cli("resume", str(self.root), "--step", "30", "--out-root", str(output))
                self.assertEqual(result.returncode, 2)
                self.assertIn("output root", json.loads(result.stderr)["error"])
                self.assertEqual(inventory(self.root), before)
                self.assertEqual(load_checkpoint(older)["step"], 10)
                self.assertEqual(load_checkpoint(selected)["step"], 20)
                self.assertEqual(list(staging.iterdir()), [])

    def test_resume_rejects_output_alias_to_a_generation(self):
        source = self.save(10)
        alias = self.root / "alias"
        alias.symlink_to(source, target_is_directory=True)
        before = inventory(self.root)
        result = self.cli("resume", str(self.root), "--step", "20", "--out-root", str(alias / "new"))
        self.assertEqual(result.returncode, 2)
        self.assertIn("output root", json.loads(result.stderr)["error"])
        self.assertEqual(inventory(self.root), before)
        self.assertEqual(load_checkpoint(source)["step"], 10)

    def test_receipts_never_fall_back_to_unlisted_state(self):
        self.save(10)
        receipts = self.root / "trusted.jsonl"
        output = self.root / "output"
        for content in ("", "broken", json.dumps({"published": generation_name(9),
                                                  "state_sha256": "0" * 64})):
            receipts.write_text(content)
            result = self.cli("resume", str(self.root), "--step", "20", "--out-root",
                              str(output), "--receipts", str(receipts))
            self.assertEqual(result.returncode, 2)
            self.assertFalse(output.exists())
        self.assertEqual(json.loads(result.stderr)["attempts"][0]["reason"], "unlisted-generation")

    def test_receipt_format_rejects_ambiguity(self):
        path = self.root / "receipts"
        line = json.dumps({"published": generation_name(10), "state_sha256": "a" * 64})
        for content in (line + "\n" + line, line.replace("a" * 64, "x" * 64),
                        line.replace(generation_name(10), "step-10"),
                        '{"published":"other",' + line[1:], "null", "{}"):
            with self.subTest(content=content):
                path.write_text(content)
                with self.assertRaises(ValueError):
                    read_receipts(path)

    def test_nonfinite_receipt_metadata_stops_recovery(self):
        path = self.root / "receipts"
        for constant in ("NaN", "Infinity", "-Infinity"):
            with self.subTest(constant=constant):
                path.write_text('{"published":"step-000000000010","state_sha256":"' + "a" * 64
                                + '","holdout":{"loss":' + constant + '}}')
                with self.assertRaisesRegex(ValueError, "invalid or duplicate receipt at line 1"):
                    read_receipts(path)

    def test_invalid_root_and_bounded_cli(self):
        with self.assertRaises(CheckpointError):
            select_generation(self.root / "missing", self.rows, Config(), 30)
        alias = self.root / "alias"
        alias.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(CheckpointError):
            select_generation(alias, self.rows, Config(), 30)
        for step in ("0", "-1", "2001"):
            result = self.cli("write", str(self.root), "--step", step)
            self.assertEqual(result.returncode, 2)
        self.assertEqual(list(self.root.glob("step-*")), [])


if __name__ == "__main__":
    unittest.main()
