"""Compare a newest-name-only restart with verified selection in fresh processes."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from checkpoint import CheckpointError, load_checkpoint
from recover import generation_name, state_digest
from trainer import dataset, initial_state, train_to


HERE = Path(__file__).resolve().parent


def inventory(root: Path) -> dict[str, str]:
    return {str(file.relative_to(root)): hashlib.sha256(file.read_bytes()).hexdigest()
            for file in root.rglob("*") if file.is_file()}


def run_restart_study() -> dict:
    with tempfile.TemporaryDirectory(prefix="shardproof-restart-") as temporary:
        root = Path(temporary) / "input"
        output = Path(temporary) / "output"
        writer = """import os, sys
from pathlib import Path
import checkpoint
from recover import generation_name
from trainer import dataset, initial_state, train_to
root = Path(sys.argv[1])
rows, _ = dataset()
state = initial_state()
for step in (97, 140):
    train_to(state, rows, step, workers=3)
    checkpoint.save_checkpoint(root / generation_name(step), state)
train_to(state, rows, 160, workers=3)
checkpoint._rename_noreplace = lambda *_: os._exit(73)
checkpoint.save_checkpoint(root / generation_name(160), state)
"""
        child = subprocess.run([sys.executable, "-c", writer, str(root)], cwd=HERE,
                               capture_output=True, timeout=20)
        if child.returncode != 73:
            raise RuntimeError(f"writer did not exit at the intended boundary: {child.stderr.decode()}")
        stages = list(root.glob(".partial-*"))
        if len(stages) != 1 or not (stages[0] / "manifest.json").is_file():
            raise AssertionError("writer did not leave complete unpublished staging")
        # A separate media fault damages the newest committed generation.
        damaged = root / generation_name(140) / "rank-001.json"
        damaged.write_bytes(damaged.read_bytes() + b" ")
        before = inventory(root)
        # Baseline: choose the largest committed-looking name and load once.
        latest = max(root.glob("step-*"))
        try:
            load_checkpoint(latest)
        except CheckpointError:
            baseline_resumed = False
        else:
            baseline_resumed = True
        fresh = subprocess.run([sys.executable, str(HERE / "recover.py"), "resume", str(root),
                                "--step", "190", "--out-root", str(output)], cwd=HERE,
                               capture_output=True, text=True, timeout=20, check=True)
        report = json.loads(fresh.stdout)
        actual = load_checkpoint(output / generation_name(190))
        rows, _ = dataset()
        reference = train_to(initial_state(), rows, 190, workers=3)
        return {"writer_exit": child.returncode, "newest_step": 140,
                "baseline_resumed": baseline_resumed,
                "staging_generations": len(stages), "input_preserved": inventory(root) == before,
                "reference_sha256": state_digest(reference),
                "full_state_exact": actual == reference, **report}


if __name__ == "__main__":
    print(json.dumps(run_restart_study(), indent=2, sort_keys=True))
