"""Small deterministic data-parallel trainer used by the recovery study."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
import hashlib
import math
import random
import struct


PARAMETERS = ("w1", "b1", "w2", "b2")
EPOCH_STRIDE = 104729


class DataMismatch(ValueError):
    """A checkpoint and the supplied training rows describe different inputs."""


def training_identity(rows: list) -> dict:
    """Fingerprint ordered finite feature pairs and binary labels in a fixed encoding."""
    if not rows:
        raise ValueError("empty training data")
    digest = hashlib.sha256(b"shardproof/ordered-f64-f64-u8/v1\0")
    for row in rows:
        if not isinstance(row, (tuple, list)) or len(row) != 3:
            raise ValueError("expected a pair of features and a label")
        a, b, label = row
        for feature in (a, b):
            if not ((type(feature) is float and math.isfinite(feature))
                    or (type(feature) is int and abs(feature) <= 2**53)):
                raise ValueError("invalid training feature")
        if type(label) is not int or label not in (0, 1):
            raise ValueError("invalid binary label")
        digest.update(struct.pack(">ddB", a, b, label))
    return {"rows": len(rows), "sha256": digest.hexdigest()}


def training_position(step: int, size: int, batch_size: int) -> tuple[int, int]:
    """A completed final batch belongs to its old epoch until the next step."""
    if step == 0:
        return 0, 0
    batches = (size + batch_size - 1) // batch_size
    epoch, batch = divmod(step - 1, batches)
    return epoch, min(size, (batch + 1) * batch_size)


@dataclass(frozen=True)
class Config:
    hidden: int = 12
    batch_size: int = 31
    learning_rate: float = 0.075
    momentum: float = 0.88
    seed: int = 271828


def dataset(seed: int = 451) -> tuple[list[tuple[float, float, int]], list[tuple[float, float, int]]]:
    """Generate a noisy nonlinear classification problem with a held-out split."""
    rng = random.Random(seed)
    rows = []
    for _ in range(1600):
        x1 = rng.uniform(-1.0, 1.0)
        x2 = rng.uniform(-1.0, 1.0)
        curved = x1 * x2 + 0.18 * math.sin(4.0 * x1) - 0.05
        noisy = curved + rng.gauss(0.0, 0.075)
        rows.append((x1, x2, int(noisy > 0.0)))
    return rows[:1200], rows[1200:]


def initial_state(config: Config = Config()) -> dict:
    rng = random.Random(config.seed)
    scale = 0.55
    params = {
        "w1": [rng.uniform(-scale, scale) for _ in range(config.hidden * 2)],
        "b1": [0.0] * config.hidden,
        "w2": [rng.uniform(-scale, scale) for _ in range(config.hidden)],
        "b2": [0.0],
    }
    return {
        "params": params,
        "velocity": {name: [0.0] * len(values) for name, values in params.items()},
        "step": 0,
        "epoch": 0,
        "cursor": 0,
        "data_id": None,
        "history": [],
        "config": config.__dict__.copy(),
    }


def _forward(params: dict, row: tuple[float, float, int]) -> tuple[list[float], float]:
    x1, x2, _ = row
    hidden = [math.tanh(params["w1"][2 * j] * x1 + params["w1"][2 * j + 1] * x2 + params["b1"][j])
              for j in range(len(params["b1"]))]
    logit = sum(weight * value for weight, value in zip(params["w2"], hidden)) + params["b2"][0]
    probability = 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, logit))))
    return hidden, probability


def _sample_gradient(params: dict, row: tuple[float, float, int]) -> tuple[dict, float]:
    hidden, probability = _forward(params, row)
    x1, x2, label = row
    delta = probability - label
    gradient = {
        "w1": [0.0] * len(params["w1"]),
        "b1": [0.0] * len(params["b1"]),
        "w2": [delta * value for value in hidden],
        "b2": [delta],
    }
    for j, value in enumerate(hidden):
        back = delta * params["w2"][j] * (1.0 - value * value)
        gradient["w1"][2 * j] = back * x1
        gradient["w1"][2 * j + 1] = back * x2
        gradient["b1"][j] = back
    loss = -(label * math.log(max(probability, 1e-12)) +
             (1 - label) * math.log(max(1.0 - probability, 1e-12)))
    return gradient, loss


def _mean_gradient(params: dict, rows: list[tuple[float, float, int]]) -> tuple[dict, float]:
    total = {name: [0.0] * len(params[name]) for name in PARAMETERS}
    loss = 0.0
    for row in rows:
        gradient, sample_loss = _sample_gradient(params, row)
        loss += sample_loss
        for name in PARAMETERS:
            for index, value in enumerate(gradient[name]):
                total[name][index] += value
    size = len(rows)
    return ({name: [value / size for value in total[name]] for name in PARAMETERS}, loss / size)


def partitions(rows: list, workers: int) -> list[list]:
    """Make deterministic, intentionally uneven worker batches."""
    if workers < 1 or workers > len(rows):
        raise ValueError("worker count must fit the batch")
    if workers == 1:
        return [rows]
    weights = [0.78 ** index for index in range(workers)]
    total = sum(weights)
    sizes = [max(1, int(len(rows) * weight / total)) for weight in weights]
    while sum(sizes) > len(rows):
        sizes[sizes.index(max(sizes))] -= 1
    while sum(sizes) < len(rows):
        sizes[0] += 1
    result, offset = [], 0
    for size in sizes:
        result.append(rows[offset:offset + size])
        offset += size
    return result


def reduce_gradients(worker_results: list[tuple[dict, float, int]], method: str) -> tuple[dict, float]:
    """Reduce local mean gradients with correct sample weights or a naive rank mean."""
    if method not in {"weighted", "rank_mean"}:
        raise ValueError("unknown reduction")
    total_examples = sum(size for _, _, size in worker_results)
    output = {name: [0.0] * len(worker_results[0][0][name]) for name in PARAMETERS}
    loss = 0.0
    for gradient, local_loss, size in worker_results:
        weight = size / total_examples if method == "weighted" else 1.0 / len(worker_results)
        loss += local_loss * (size / total_examples)
        for name in PARAMETERS:
            for index, value in enumerate(gradient[name]):
                output[name][index] += value * weight
    return output, loss


def _epoch_order(size: int, seed: int, epoch: int) -> list[int]:
    order = list(range(size))
    random.Random(seed + EPOCH_STRIDE * epoch).shuffle(order)
    return order


def train_to(state: dict, rows: list[tuple[float, float, int]], target_step: int,
             workers: int = 3, reduction: str = "weighted") -> dict:
    """Advance a mutable state to an absolute optimizer step."""
    config = Config(**state["config"])
    if type(target_step) is not int or type(config.batch_size) is not int or config.batch_size < 1:
        raise ValueError("invalid target step or batch size")
    if type(workers) is not int or workers < 1 or reduction not in {"weighted", "rank_mean"}:
        raise ValueError("invalid worker count or reduction")
    if target_step < state["step"]:
        raise ValueError("cannot train backwards")
    identity = training_identity(rows)
    if state["data_id"] != identity and (state["step"] != 0 or state["data_id"] is not None):
        raise DataMismatch("training data mismatch")
    if (state["epoch"], state["cursor"]) != training_position(state["step"], len(rows), config.batch_size):
        raise ValueError("inconsistent training position")
    if target_step > state["step"]:
        state["data_id"] = identity
    while state["step"] < target_step:
        order = _epoch_order(len(rows), config.seed, state["epoch"])
        if state["cursor"] >= len(rows):
            state["epoch"] += 1
            state["cursor"] = 0
            continue
        selected = order[state["cursor"]:state["cursor"] + config.batch_size]
        batch = [rows[index] for index in selected]
        chunks = partitions(batch, min(workers, len(batch)))
        local = []
        for chunk in chunks:
            gradient, loss = _mean_gradient(state["params"], chunk)
            local.append((gradient, loss, len(chunk)))
        gradient, loss = reduce_gradients(local, reduction)
        squared = 0.0
        for name in PARAMETERS:
            for index, value in enumerate(gradient[name]):
                squared += value * value
                velocity = config.momentum * state["velocity"][name][index] + value
                state["velocity"][name][index] = velocity
                state["params"][name][index] -= config.learning_rate * velocity
        state["step"] += 1
        state["cursor"] += len(batch)
        state["history"].append({"step": state["step"], "loss": round(loss, 8),
                                 "gradient_norm": round(math.sqrt(squared), 8)})
    return state


def evaluate(state: dict, rows: list[tuple[float, float, int]]) -> dict:
    correct = 0
    loss = 0.0
    for row in rows:
        _, probability = _forward(state["params"], row)
        label = row[2]
        correct += int((probability >= 0.5) == bool(label))
        loss -= label * math.log(max(probability, 1e-12)) + (1 - label) * math.log(max(1 - probability, 1e-12))
    return {"correct": correct, "total": len(rows), "accuracy": round(correct / len(rows), 6),
            "loss": round(loss / len(rows), 8)}


def clone(state: dict) -> dict:
    return deepcopy(state)


def parameter_vector(state: dict) -> list[float]:
    return [value for name in PARAMETERS for value in state["params"][name]]
