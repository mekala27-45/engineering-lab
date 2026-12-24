"""Content-addressed, sharded checkpoints with an atomic commit boundary."""

from __future__ import annotations

import hashlib
import ctypes
import errno
import json
import math
import os
from pathlib import Path
import tempfile
import sys

from trainer import PARAMETERS, training_position


FORMAT = "shardproof/v2"


class CheckpointError(ValueError):
    pass


class PublicationUncertainError(CheckpointError):
    """The complete generation is visible, but its directory sync failed."""


def _sync_directory(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _ensure_parent(path: Path) -> None:
    """Persist any newly created ancestor entries from the top down."""
    missing = []
    ancestor = path
    while not ancestor.exists():
        missing.append(ancestor)
        ancestor = ancestor.parent
    for folder in reversed(missing):
        folder.mkdir(exist_ok=True)
        _sync_directory(folder.parent)


def _write_synced(path: Path, data: bytes) -> None:
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def _rename_noreplace(staging: Path, destination: Path) -> None:
    """Publish an existing directory without replacing any destination on Linux."""
    if sys.platform != "linux":
        raise CheckpointError("publication requires Linux renameat2 support")
    rename = getattr(ctypes.CDLL(None, use_errno=True), "renameat2", None)
    if rename is None:
        raise CheckpointError("publication requires libc renameat2 support")
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    rename.restype = ctypes.c_int
    # AT_FDCWD = -100; RENAME_NOREPLACE = 1 (Linux UAPI).
    if rename(-100, os.fsencode(staging), -100, os.fsencode(destination), 1) == 0:
        return
    error = ctypes.get_errno()
    if error in (errno.EEXIST, errno.ENOTEMPTY):
        raise CheckpointError("checkpoint generation already exists")
    if error in (errno.ENOSYS, errno.EINVAL, errno.EOPNOTSUPP):
        raise CheckpointError("filesystem does not support atomic no-replace publication")
    raise OSError(error, os.strerror(error), str(destination))


def _canonical(value: object) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False) + "\n").encode()


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _integer(value: object, minimum: int = 0) -> bool:
    return type(value) is int and value >= minimum


def _sha256(value: object) -> bool:
    return isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)


def _finite(value: object) -> bool:
    if type(value) not in (int, float):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _metadata(trainer: dict) -> dict[str, int]:
    """Validate the training contract independently of content integrity."""
    required = {"format", "step", "epoch", "cursor", "history", "config", "lengths", "data_id"}
    if not isinstance(trainer, dict) or set(trainer) != required or trainer["format"] != FORMAT:
        raise CheckpointError("invalid trainer metadata")
    config = trainer["config"]
    if not isinstance(config, dict) or set(config) != {"hidden", "batch_size", "learning_rate", "momentum", "seed"}:
        raise CheckpointError("invalid configuration fields")
    if not (_integer(config["hidden"], 1) and _integer(config["batch_size"], 1)
            and type(config["seed"]) is int and _finite(config["learning_rate"])
            and config["learning_rate"] > 0 and _finite(config["momentum"])
            and 0 <= config["momentum"] < 1):
        raise CheckpointError("invalid training configuration")
    step, epoch, cursor = (trainer[name] for name in ("step", "epoch", "cursor"))
    if not all(_integer(value) for value in (step, epoch, cursor)):
        raise CheckpointError("invalid training position")
    identity = trainer["data_id"]
    if step == 0:
        if identity is not None:
            raise CheckpointError("unexpected binding before training")
        expected_position = (0, 0)
    else:
        if (not isinstance(identity, dict) or set(identity) != {"rows", "sha256"}
                or not _integer(identity["rows"], 1) or not _sha256(identity["sha256"])):
            raise CheckpointError("invalid training data identity")
        expected_position = training_position(step, identity["rows"], config["batch_size"])
    if (epoch, cursor) != expected_position:
        raise CheckpointError("inconsistent training position")
    history = trainer["history"]
    if not isinstance(history, list) or len(history) != step:
        raise CheckpointError("history does not match optimizer step")
    for index, row in enumerate(history, 1):
        if (not isinstance(row, dict) or set(row) != {"step", "loss", "gradient_norm"}
                or not _integer(row["step"], 1) or row["step"] != index
                or not all(_finite(row[key]) and row[key] >= 0 for key in ("loss", "gradient_norm"))):
            raise CheckpointError("invalid history record")
    hidden = config["hidden"]
    expected = {"w1": 2 * hidden, "b1": hidden, "w2": hidden, "b2": 1}
    lengths = trainer["lengths"]
    if (not isinstance(lengths, dict) or set(lengths) != set(expected)
            or not all(_integer(lengths[key], 1) and lengths[key] == size for key, size in expected.items())):
        raise CheckpointError("parameter layout mismatch")
    return expected


def _flatten(state: dict) -> tuple[list[float], list[float], dict[str, int]]:
    if not isinstance(state, dict) or set(state) != {
            "params", "velocity", "step", "epoch", "cursor", "history", "config", "data_id"}:
        raise CheckpointError("invalid training state fields")
    for group in ("params", "velocity"):
        tensors = state[group]
        if (not isinstance(tensors, dict) or set(tensors) != set(PARAMETERS)
                or not all(isinstance(tensors[name], list) and all(_finite(v) for v in tensors[name])
                           for name in PARAMETERS)):
            raise CheckpointError("invalid tensor group")
    lengths = {name: len(state["params"][name]) for name in PARAMETERS}
    _metadata({"format": FORMAT, "lengths": lengths,
               **{key: state[key] for key in ("step", "epoch", "cursor", "history", "config", "data_id")}})
    if any(len(state["velocity"][name]) != lengths[name] for name in PARAMETERS):
        raise CheckpointError("optimizer tensor layout mismatch")
    params = [value for name in PARAMETERS for value in state["params"][name]]
    velocity = [value for name in PARAMETERS for value in state["velocity"][name]]
    return params, velocity, lengths


def save_checkpoint(destination: Path | str, state: dict, storage_shards: int = 3,
                    interrupt_after: int | None = None) -> Path:
    """Sync a complete generation, publish without replacement, sync its parent."""
    destination = Path(destination)
    if destination.name.startswith(".partial-"):
        raise CheckpointError("reserved staging name")
    if destination.exists() or destination.is_symlink():
        raise CheckpointError("checkpoint generation already exists")
    params, velocity, lengths = _flatten(state)
    if not _integer(storage_shards, 1) or storage_shards > len(params):
        raise CheckpointError("invalid storage shard count")
    if sys.platform != "linux":
        raise CheckpointError("publication requires Linux renameat2 support")
    _ensure_parent(destination.parent)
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
            _write_synced(staging / name, data)
            files.append({"name": name, "sha256": _digest(data), "bytes": len(data),
                          "start": start, "end": end})
            if interrupt_after is not None and len(files) == interrupt_after:
                raise InterruptedError("synthetic checkpoint interruption")
        trainer = {"format": FORMAT, "step": state["step"], "epoch": state["epoch"],
                   "cursor": state["cursor"], "history": state["history"],
                   "config": state["config"], "lengths": lengths, "data_id": state["data_id"]}
        trainer_data = _canonical(trainer)
        _write_synced(staging / "trainer.json", trainer_data)
        files.append({"name": "trainer.json", "sha256": _digest(trainer_data),
                      "bytes": len(trainer_data)})
        manifest = {"format": FORMAT, "step": state["step"], "storage_shards": storage_shards,
                    "values": len(params), "files": files}
        manifest_data = _canonical(manifest)
        _write_synced(staging / "manifest.json", manifest_data)
        _sync_directory(staging)
        _rename_noreplace(staging, destination)
        try:
            _sync_directory(destination.parent)
        except OSError as error:
            # Rename succeeded. Keep the visible generation and return an
            # unambiguous outcome to callers instead of attempting a rollback.
            raise PublicationUncertainError("generation visible; parent sync failed") from error
        return destination
    except Exception:
        # Any remaining staging directory is deliberately retained as evidence.
        # Even a completed manifest is not a publication marker in staging.
        raise


def _unique_object(pairs: list[tuple[str, object]]) -> dict:
    value = {}
    for key, item in pairs:
        if key in value:
            raise CheckpointError("duplicate JSON field")
        value[key] = item
    return value


def _reject_constant(value: str) -> None:
    raise CheckpointError(f"non-finite JSON constant: {value}")


def _read_json(path: Path) -> tuple[dict, bytes]:
    if path.is_symlink() or not path.is_file():
        raise CheckpointError(f"unsafe checkpoint file: {path.name}")
    try:
        data = path.read_bytes()
        value = json.loads(data, object_pairs_hook=_unique_object, parse_constant=_reject_constant)
    except (OSError, ValueError, RecursionError) as error:
        raise CheckpointError(f"invalid JSON in {path.name}") from error
    if not isinstance(value, dict):
        raise CheckpointError(f"invalid object in {path.name}")
    return value, data


def load_checkpoint(source: Path | str) -> dict:
    """Verify the committed file set and reconstruct a training state."""
    source = Path(source)
    if source.name.startswith(".partial-") or source.is_symlink() or not source.is_dir():
        raise CheckpointError("checkpoint is not a safe directory")
    manifest, _ = _read_json(source / "manifest.json")
    if set(manifest) != {"format", "step", "storage_shards", "values", "files"} or manifest["format"] != FORMAT:
        raise CheckpointError("unsupported manifest")
    step, count, total = (manifest[key] for key in ("step", "storage_shards", "values"))
    if not (_integer(step) and _integer(count, 1) and _integer(total, count)):
        raise CheckpointError("invalid manifest counts")
    files = manifest["files"]
    if not isinstance(files, list) or len(files) != count + 1:
        raise CheckpointError("invalid manifest file count")
    descriptors = {}
    for entry in files:
        if not isinstance(entry, dict) or not isinstance(entry.get("name"), str):
            raise CheckpointError("invalid manifest entry")
        name = entry["name"]
        digest = entry.get("sha256")
        if name in descriptors or not _integer(entry.get("bytes"), 1) or not _sha256(digest):
            raise CheckpointError("invalid file descriptor")
        descriptors[name] = entry
    expected = {f"rank-{rank:03d}.json" for rank in range(count)} | {"trainer.json"}
    try:
        actual = {path.name for path in source.iterdir()}
    except OSError as error:
        raise CheckpointError("cannot enumerate checkpoint files") from error
    if set(descriptors) != expected or actual != expected | {"manifest.json"}:
        raise CheckpointError("checkpoint file set differs from manifest")

    def checked(name: str) -> dict:
        entry = descriptors[name]
        value, data = _read_json(source / name)
        if len(data) != entry["bytes"] or _digest(data) != entry["sha256"]:
            raise CheckpointError(f"digest mismatch for {name}")
        return value

    if set(descriptors["trainer.json"]) != {"name", "sha256", "bytes"}:
        raise CheckpointError("invalid trainer descriptor")
    trainer = checked("trainer.json")
    lengths = _metadata(trainer)
    if trainer["step"] != step or sum(lengths.values()) != total:
        raise CheckpointError("trainer metadata mismatch")
    params, velocity = [], []
    for rank in range(count):
        name = f"rank-{rank:03d}.json"
        entry = descriptors[name]
        start, end = total * rank // count, total * (rank + 1) // count
        if (set(entry) != {"name", "sha256", "bytes", "start", "end"}
                or not _integer(entry["start"]) or not _integer(entry["end"], 1)
                or (entry["start"], entry["end"]) != (start, end)):
            raise CheckpointError("invalid shard descriptor range")
        payload = checked(name)
        if (set(payload) != {"format", "rank", "start", "end", "params", "velocity"}
                or payload["format"] != FORMAT
                or not all(_integer(payload[key]) for key in ("rank", "start", "end"))
                or (payload["rank"], payload["start"], payload["end"]) != (rank, start, end)):
            raise CheckpointError("shard layout mismatch")
        if not all(isinstance(payload[key], list) and len(payload[key]) == end - start
                   for key in ("params", "velocity")):
            raise CheckpointError("shard length mismatch")
        values = payload["params"] + payload["velocity"]
        if not all(_finite(value) for value in values):
            raise CheckpointError("invalid tensor value")
        params.extend(payload["params"])
        velocity.extend(payload["velocity"])
    output_params, output_velocity, offset = {}, {}, 0
    for name in PARAMETERS:
        stop = offset + lengths[name]
        output_params[name] = params[offset:stop]
        output_velocity[name] = velocity[offset:stop]
        offset = stop
    return {"params": output_params, "velocity": output_velocity, "step": trainer["step"],
            "epoch": trainer["epoch"], "cursor": trainer["cursor"],
            "history": trainer["history"], "config": trainer["config"], "data_id": trainer["data_id"]}
