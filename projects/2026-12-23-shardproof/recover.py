"""Discover a usable immutable generation and resume synthetic training."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

from checkpoint import CheckpointError, PublicationUncertainError, load_checkpoint, save_checkpoint
from trainer import Config, dataset, evaluate, initial_state, train_to, training_identity


GENERATION = re.compile(r"step-([0-9]{12})\Z")
MAX_STEP = 999_999_999_999
MAX_CLI_STEPS = 2_000


class NoRecovery(CheckpointError):
    def __init__(self, attempts: list[dict]):
        super().__init__("no compatible committed checkpoint")
        self.attempts = attempts


def generation_name(step: int) -> str:
    if type(step) is not int or not 1 <= step <= MAX_STEP:
        raise ValueError("step must be a positive twelve-digit-or-smaller integer")
    return f"step-{step:012d}"


def state_digest(state: dict) -> str:
    payload = json.dumps(state, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(payload.encode()).hexdigest()


def select_generation(root: Path | str, rows: list, config: Config, target: int) -> tuple[Path, dict, list[dict]]:
    """Select by step, not timestamp; report skipped candidates without modifying them."""
    generation_name(target)
    root = Path(root)
    if root.is_symlink() or not root.is_dir():
        raise CheckpointError("recovery root must be a real directory")
    identity = training_identity(rows)
    candidates = []
    attempts = []
    for path in sorted(root.iterdir(), key=lambda item: item.name):
        if path.name.startswith(".partial-"):
            attempts.append({"step": None, "reason": "unpublished-staging"})
            continue
        match = GENERATION.fullmatch(path.name)
        if match:
            candidates.append((int(match[1]), path))
    for step, path in sorted(candidates, reverse=True):
        if step == 0 or step > target:
            attempts.append({"step": step, "reason": "outside-target"})
            continue
        try:
            state = load_checkpoint(path)
        except (CheckpointError, OSError):
            attempts.append({"step": step, "reason": "invalid-generation"})
            continue
        if state["step"] != step:
            attempts.append({"step": step, "reason": "step-mismatch"})
        elif state["data_id"] != identity:
            attempts.append({"step": step, "reason": "data-mismatch"})
        elif state["config"] != config.__dict__:
            attempts.append({"step": step, "reason": "config-mismatch"})
        else:
            attempts.append({"step": step, "reason": "selected"})
            return path, state, attempts
    raise NoRecovery(attempts)


def resume(root: Path, rows: list, holdout: list, config: Config, target: int,
           workers: int, shards: int, output_root: Path) -> dict:
    selected, state, attempts = select_generation(root, rows, config, target)
    source_step = state["step"]
    train_to(state, rows, target, workers=workers)
    destination = output_root / generation_name(target)
    save_checkpoint(destination, state, shards)
    return {"source": selected.name, "source_step": source_step, "target_step": target,
            "replayed_steps": target - source_step, "attempts": attempts,
            "state_sha256": state_digest(state), "holdout": evaluate(state, holdout),
            "published": destination.name}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("write", "resume"):
        command = sub.add_parser(name)
        command.add_argument("root", type=Path)
        command.add_argument("--step", type=int, required=True)
        command.add_argument("--workers", type=int, default=3)
        command.add_argument("--shards", type=int, default=3)
        command.add_argument("--dataset-seed", type=int, default=451)
        command.add_argument("--model-seed", type=int, default=271828)
        if name == "resume":
            command.add_argument("--out-root", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        name = generation_name(args.step)
        if args.step > MAX_CLI_STEPS:
            raise ValueError(f"CLI study is limited to {MAX_CLI_STEPS} steps")
        if not 1 <= args.workers <= 31 or not 1 <= args.shards <= 49:
            raise ValueError("expected 1–31 workers and 1–49 shards")
        rows, holdout = dataset(args.dataset_seed)
        config = Config(seed=args.model_seed)
        if args.command == "write":
            state = train_to(initial_state(config), rows, args.step, workers=args.workers)
            save_checkpoint(args.root / name, state, args.shards)
            result = {"published": name, "state_sha256": state_digest(state), "holdout": evaluate(state, holdout)}
        else:
            result = resume(args.root, rows, holdout, config, args.step, args.workers,
                            args.shards, args.out_root)
    except NoRecovery as error:
        print(json.dumps({"error": str(error), "attempts": error.attempts}, sort_keys=True), file=sys.stderr)
        return 2
    except PublicationUncertainError as error:
        # The output may exist; an automatic retry must never overwrite it.
        print(json.dumps({"error": str(error), "publication_uncertain": True}), file=sys.stderr)
        return 3
    except (ValueError, OSError) as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
