"""Reproduce the Shardproof training and checkpoint recovery study."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import shutil
import tempfile

from checkpoint import CheckpointError, load_checkpoint, save_checkpoint
from trainer import clone, dataset, evaluate, initial_state, parameter_vector, train_to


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

        unsafe = initial_state()
        unsafe["params"] = clone(before)["params"]
        unsafe["step"] = before["step"]
        unsafe["epoch"] = before["epoch"]
        unsafe["cursor"] = 0
        unsafe["history"] = list(before["history"])
        train_to(unsafe, train, TARGET, workers=2)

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
                       "model_only": _trace(unsafe)},
            "limits": [
                "CPU simulation with a small neural network, not a GPU collective benchmark.",
                "Deterministic equality is scoped to this Python runtime and implementation.",
                "Local manifests detect accidental damage; they do not prove who wrote a checkpoint.",
            ],
        }
        return result


if __name__ == "__main__":
    print(json.dumps(run_study(), indent=2, sort_keys=True))
