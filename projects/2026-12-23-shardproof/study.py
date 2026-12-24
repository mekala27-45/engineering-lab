"""Reproduce the Shardproof training and checkpoint recovery study."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import shutil
import tempfile

from checkpoint import CheckpointError, load_checkpoint, save_checkpoint
from restart_study import run_restart_study
from trainer import (Config, DataMismatch, EPOCH_STRIDE, clone, dataset, evaluate,
                     initial_state, parameter_vector, train_to, training_identity)


TARGET = 240
CRASH = 97


def _hash(state: dict) -> str:
    data = json.dumps(parameter_vector(state), separators=(",", ":")).encode()
    return hashlib.sha256(data).hexdigest()


def _trace(state: dict, stride: int = 8) -> list[dict]:
    chosen = [row for row in state["history"]
              if row["step"] in {1, CRASH} or row["step"] % stride == 0]
    if chosen[-1]["step"] != state["history"][-1]["step"]:
        chosen.append(state["history"][-1])
    return chosen


def input_trials(checkpoint: Path, rows: list) -> list[dict]:
    """Compare a count-only decision with a real attempted optimizer step."""
    x, y, label = rows[0]
    cases = [
        ("Identical copy", list(rows)),
        ("Reverse row order", rows[::-1]),
        ("Flip one label", [(x, y, 1 - label)] + rows[1:]),
        ("Edit one feature", [(x + 0.1, y, label)] + rows[1:]),
        ("Drop the last row", rows[:-1]),
        ("Replace the split", dataset(452)[0]),
    ]
    trials = []
    for name, candidate in cases:
        restored = load_checkpoint(checkpoint)
        before = clone(restored)
        observed = training_identity(candidate)
        try:
            train_to(restored, candidate, before["step"] + 1, workers=2)
            accepted = True
        except DataMismatch:
            if restored != before:
                raise AssertionError("rejected input changed optimizer state")
            accepted = False
        trials.append({"name": name, "input": observed,
                       "count_accepts": observed["rows"] == before["data_id"]["rows"],
                       "resume_accepts": accepted, "step_after": restored["step"]})
    return trials


def run_study() -> dict:
    train, holdout = dataset()
    with tempfile.TemporaryDirectory(prefix="shardproof-") as temporary:
        root = Path(temporary)

        # The reference and recovered run change from three to two workers at
        # the same step. Weighted reduction makes this topology change safe.
        before = train_to(initial_state(), train, CRASH, workers=3)
        reference = train_to(clone(before), train, TARGET, workers=2)
        checkpoint = save_checkpoint(root / "step-097", before, storage_shards=3)
        recovered = train_to(load_checkpoint(checkpoint), train, TARGET, workers=2)

        # Start a separate weights-only run at the beginning of the interrupted
        # epoch. Offset its shuffle seed to reproduce the original baseline.
        unsafe = initial_state(Config(seed=before["config"]["seed"] + EPOCH_STRIDE * before["epoch"]))
        unsafe["params"] = clone(before)["params"]
        train_to(unsafe, train, TARGET - CRASH, workers=2)
        combined = before["history"] + [dict(row, step=row["step"] + CRASH) for row in unsafe["history"]]

        weighted = train_to(initial_state(), train, TARGET, workers=3, reduction="weighted")
        rank_mean = train_to(initial_state(), train, TARGET, workers=3, reduction="rank_mean")

        exact = parameter_vector(reference) == parameter_vector(recovered)
        unsafe_distance = math.sqrt(sum((a - b) ** 2 for a, b in zip(parameter_vector(reference),
                                                                      parameter_vector(unsafe))))

        stress = []
        for index in range(25):
            crash = 11 + index * 7
            resume_workers = 1 + index % 4
            storage_shards = 1 + index % 5
            prefix = train_to(initial_state(), train, crash, workers=3)
            expected = train_to(clone(prefix), train, 190, workers=resume_workers)
            path = save_checkpoint(root / f"stress-{index:02d}", prefix, storage_shards)
            actual = train_to(load_checkpoint(path), train, 190, workers=resume_workers)
            stress.append({"crash_step": crash, "storage_shards": storage_shards,
                           "resume_workers": resume_workers,
                           "exact": parameter_vector(expected) == parameter_vector(actual)})

        faults = []
        for name in ("missing-shard", "changed-byte", "extra-file", "partial-save"):
            target = root / name
            try:
                if name == "partial-save":
                    try:
                        save_checkpoint(target, before, 3, interrupt_after=2)
                    except InterruptedError:
                        partial = next(root.glob(".partial-*"))
                        load_checkpoint(partial)
                else:
                    shutil.copytree(checkpoint, target)
                    if name == "missing-shard":
                        (target / "rank-001.json").unlink()
                    elif name == "changed-byte":
                        path = target / "rank-001.json"
                        path.write_bytes(path.read_bytes().replace(b"0.", b"1.", 1))
                    else:
                        (target / "notes.txt").write_text("uncommitted", encoding="utf-8")
                    load_checkpoint(target)
                faults.append({"fault": name, "held": False})
            except CheckpointError:
                faults.append({"fault": name, "held": True})

        checkpoint_bytes = sum(path.stat().st_size for path in checkpoint.iterdir())
        result = {
            "project": "Shardproof",
            "seed": 271828,
            "train_examples": len(train),
            "holdout_examples": len(holdout),
            "steps": TARGET,
            "crash_step": CRASH,
            "training_input": before["data_id"],
            "input_trials": input_trials(checkpoint, train),
            "restart": run_restart_study(),
            "checkpoint": {"storage_shards": 3, "resume_workers": 2,
                           "bytes": checkpoint_bytes, "exact_resume": exact,
                           "stress_exact": sum(row["exact"] for row in stress),
                           "stress_total": len(stress)},
            "recovery": {
                "uninterrupted": {**evaluate(reference, holdout), "model_sha256": _hash(reference)},
                "verified": {**evaluate(recovered, holdout), "model_sha256": _hash(recovered)},
                "model_only": {**evaluate(unsafe, holdout), "model_sha256": _hash(unsafe),
                               "distance_from_reference": round(unsafe_distance, 8)},
            },
            "reduction": {
                "sample_weighted": evaluate(weighted, holdout),
                "rank_mean": evaluate(rank_mean, holdout),
            },
            "faults": faults,
            "stress": stress,
            "traces": {"uninterrupted": _trace(reference), "verified": _trace(recovered),
                       "model_only": _trace({"history": combined})},
            "limits": [
                "CPU simulation with a small neural network, not a GPU collective benchmark.",
                "Deterministic equality is scoped to this Python runtime and implementation.",
                "Local manifests detect accidental damage; they do not prove who wrote a checkpoint.",
            ],
        }
        return result


if __name__ == "__main__":
    print(json.dumps(run_study(), indent=2, sort_keys=True))
