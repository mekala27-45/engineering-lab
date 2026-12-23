"""Content-addressed, sharded checkpoints with an atomic commit boundary."""

from __future__ import annotations

import hashlib
import json
import math
import os
from pathlib import Path
import tempfile

from trainer import PARAMETERS


FORMAT = "shardproof/v1"


class CheckpointError(ValueError):
    pass


def _canonical(value: object) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _flatten(state: dict) -> tuple[list[float], list[float], dict[str, int]]:
    lengths = {name: len(state["params"][name]) for name in PARAMETERS}
    params = [value for name in PARAMETERS for value in state["params"][name]]
    velocity = [value for name in PARAMETERS for value in state["velocity"][name]]
    if len(params) != len(velocity) or not all(math.isfinite(value) for value in params + velocity):
        raise CheckpointError("non-finite or mismatched training state")
    return params, velocity, lengths


def save_checkpoint(destination: Path | str, state: dict, storage_shards: int = 3,
                    interrupt_after: int | None = None) -> Path:
    """Write all pieces to a staging directory, then atomically publish it."""
    destination = Path(destination)
    if destination.exists() or destination.is_symlink():
        raise CheckpointError("checkpoint generation already exists")
    destination.parent.mkdir(parents=True, exist_ok=True)
    params, velocity, lengths = _flatten(state)
    if not 1 <= storage_shards <= len(params):
        raise CheckpointError("invalid storage shard count")
    staging = Path(tempfile.mkdtemp(prefix=".partial-", dir=destination.parent))
    files = []
    try:
        for rank in range(storage_shards):
            start = len(params) * rank // storage_shards
            end = len(params) * (rank + 1) // storage_shards
            payload = {"format": FORMAT, "rank": rank, "start": start, "end": end,
                       "params": params[start:end], "velocity": velocity[start:end]}
            data = _canonical(payload)
            name = f"rank-{rank:03d}.json"
            (staging / name).write_bytes(data)
            files.append({"name": name, "sha256": _digest(data), "bytes": len(data),
                          "start": start, "end": end})
            if interrupt_after is not None and len(files) == interrupt_after:
                raise InterruptedError("synthetic checkpoint interruption")
        trainer = {"format": FORMAT, "step": state["step"], "epoch": state["epoch"],
                   "cursor": state["cursor"], "history": state["history"],
                   "config": state["config"], "lengths": lengths}
        trainer_data = _canonical(trainer)
        (staging / "trainer.json").write_bytes(trainer_data)
        files.append({"name": "trainer.json", "sha256": _digest(trainer_data),
                      "bytes": len(trainer_data)})
        manifest = {"format": FORMAT, "step": state["step"], "storage_shards": storage_shards,
                    "values": len(params), "files": files}
        manifest_data = _canonical(manifest)
        (staging / "manifest.json").write_bytes(manifest_data)
        os.replace(staging, destination)
        return destination
    except Exception:
        # An interrupted staging directory is deliberately retained as evidence.
        # It has no manifest and is never a loadable generation.
        raise


def _read_json(path: Path) -> tuple[dict, bytes]:
    if path.is_symlink() or not path.is_file():
        raise CheckpointError(f"unsafe checkpoint file: {path.name}")
    data = path.read_bytes()
    try:
        value = json.loads(data)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise CheckpointError(f"invalid JSON in {path.name}") from error
    if not isinstance(value, dict):
        raise CheckpointError(f"invalid object in {path.name}")
    return value, data


def load_checkpoint(source: Path | str) -> dict:
    """Verify the committed file set and reconstruct a training state."""
    source = Path(source)
    if source.is_symlink() or not source.is_dir():
        raise CheckpointError("checkpoint is not a safe directory")
    manifest, _ = _read_json(source / "manifest.json")
    if set(manifest) != {"format", "step", "storage_shards", "values", "files"} or manifest["format"] != FORMAT:
        raise CheckpointError("unsupported manifest")
    files = manifest["files"]
    if not isinstance(files, list) or not files:
        raise CheckpointError("empty manifest")
    names = [entry.get("name") for entry in files]
    expected = set(names) | {"manifest.json"}
    actual = {path.name for path in source.iterdir()}
    if actual != expected or len(names) != len(set(names)):
        raise CheckpointError("checkpoint file set differs from manifest")
    payloads = []
    trainer = None
    for entry in files:
        if set(entry) not in ({"name", "sha256", "bytes", "start", "end"},
                              {"name", "sha256", "bytes"}):
            raise CheckpointError("invalid manifest entry")
        name = entry["name"]
        if not isinstance(name, str) or Path(name).name != name:
            raise CheckpointError("unsafe manifest path")
        value, data = _read_json(source / name)
        if len(data) != entry["bytes"] or _digest(data) != entry["sha256"]:
            raise CheckpointError(f"digest mismatch for {name}")
        if name == "trainer.json":
            trainer = value
        else:
            payloads.append(value)
    if trainer is None or trainer.get("format") != FORMAT:
        raise CheckpointError("trainer state missing")
    required = {"format", "step", "epoch", "cursor", "history", "config", "lengths"}
    if set(trainer) != required or trainer["step"] != manifest["step"]:
        raise CheckpointError("trainer metadata mismatch")
    payloads.sort(key=lambda value: value.get("rank", -1))
    params, velocity, end = [], [], 0
    for rank, payload in enumerate(payloads):
        if set(payload) != {"format", "rank", "start", "end", "params", "velocity"} or \
                payload["format"] != FORMAT or payload["rank"] != rank or payload["start"] != end:
            raise CheckpointError("shard layout mismatch")
        if len(payload["params"]) != payload["end"] - payload["start"] or \
                len(payload["velocity"]) != len(payload["params"]):
            raise CheckpointError("shard length mismatch")
        values = payload["params"] + payload["velocity"]
        if not all(isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
                   for value in values):
            raise CheckpointError("invalid tensor value")
        params.extend(payload["params"])
        velocity.extend(payload["velocity"])
        end = payload["end"]
    if len(payloads) != manifest["storage_shards"] or end != manifest["values"]:
        raise CheckpointError("incomplete shard set")
    lengths = trainer["lengths"]
    if set(lengths) != set(PARAMETERS) or sum(lengths.values()) != len(params):
        raise CheckpointError("parameter layout mismatch")
    output_params, output_velocity, offset = {}, {}, 0
    for name in PARAMETERS:
        stop = offset + lengths[name]
        output_params[name] = params[offset:stop]
        output_velocity[name] = velocity[offset:stop]
        offset = stop
    return {"params": output_params, "velocity": output_velocity, "step": trainer["step"],
            "epoch": trainer["epoch"], "cursor": trainer["cursor"],
            "history": trainer["history"], "config": trainer["config"]}
