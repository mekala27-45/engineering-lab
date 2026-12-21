"""Reproduce Timeproof's on-disk recovery and retry experiments."""
import argparse
from collections import defaultdict
from pathlib import Path
import os
import random
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory

from durable import DurableMaterializer
from history import FEATURES, History, Reading, write_json
from online import fleet, Materializer

STAGES = ("after_log", "before_commit", "after_commit")
CRASH_EXIT = 91
ASSETS = ("pump-a", "pump-b")


def scenarios():
    """Different failure semantics: correction, retraction, and TTL expiration."""
    a = Reading("a", "pump-a", "vibration", 1, 1, 32)
    b = Reading("b", "pump-a", "vibration", 4, 4, 65)
    c = Reading("c", "pump-b", "heat", 3, 4, 71)
    prior = (a, b, c)
    return {
        "late correction": (4, prior, 7, (
            Reading("b2", "pump-a", "vibration", 4, 7, 60),
            Reading("a2", "pump-a", "vibration", 1, 6, 39),
            Reading("d", "pump-b", "heat", 6, 7, 72),
        )),
        "retraction fallback": (4, prior, 8, (
            Reading("b2", "pump-a", "vibration", 4, 8, None),
            Reading("d", "pump-b", "heat", 7, 8, 75),
        )),
        "TTL expiry": (4, prior, 17, (
            Reading("late", "pump-a", "vibration", 1, 16, 44),
            Reading("fresh", "pump-b", "heat", 15, 17, 80),
        )),
    }


class CrashStore(DurableMaterializer):
    def __init__(self, path, stage):
        self.stage = stage
        super().__init__(path)

    def _checkpoint(self, stage):
        if stage == self.stage:
            # Abrupt process death without connection close, rollback, or atexit.
            os._exit(CRASH_EXIT)


def worker(path, scenario, stage):
    _, _, cutoff, batch = scenarios()[scenario]
    if stage == "split_frontier":
        # Intentionally incorrect baseline: commit the new frontier before
        # feature writes. This models a lost acknowledgement across the two
        # transactions; a restart exposes the previous feature state.
        db = sqlite3.connect(path)
        with db:
            db.execute("UPDATE frontier SET cutoff=? WHERE singleton=1", (cutoff,))
        os._exit(CRASH_EXIT)
    store = CrashStore(path, stage)
    store.advance(cutoff, batch)
    store.close()
    raise RuntimeError("expected crash did not occur")


def crash(path, scenario, stage):
    command = [sys.executable, str(Path(__file__).resolve()), "worker",
               str(path), scenario, stage]
    result = subprocess.run(command, capture_output=True, text=True, timeout=10)
    if result.returncode != CRASH_EXIT:
        raise RuntimeError(f"unexpected worker exit {result.returncode}: {result.stderr[:300]}")


def reference(history, cutoff):
    return {asset: history.lookup(asset, cutoff) for asset in ASSETS}


def run_crash_matrix(directory):
    results = []
    for i, (name, (previous, prior, cutoff, batch)) in enumerate(scenarios().items()):
        history = History()
        try:
            history.append([*prior, *batch])
            old, new = reference(history, previous), reference(history, cutoff)
            for stage in (*STAGES, "split_frontier"):
                path = Path(directory) / f"trial-{i}-{stage}.sqlite"
                store = DurableMaterializer(path)
                try:
                    store.advance(previous, prior)
                finally:
                    store.close()
                crash(path, name, stage)
                reopened = DurableMaterializer(path)
                try:
                    observed_cutoff, observed = reopened.snapshot(ASSETS)
                    current = new if observed_cutoff == cutoff else old
                    slot_errors = sum(observed[a][f] != current[a][f] for a in ASSETS for f in FEATURES)
                    expected_cutoff = cutoff if stage in ("after_commit", "split_frontier") else previous
                    expected_accepted = len(prior) + (len(batch) if stage == "after_commit" else 0)
                    consistent = (
                        observed_cutoff == expected_cutoff and slot_errors == 0
                        and reopened.status()["accepted"] == expected_accepted
                        and (observed == current)
                    )
                    retry_accepted = None
                    try:
                        retry_accepted = reopened.advance(cutoff, batch)
                    except ValueError:
                        # The split-commit baseline has already crossed the
                        # frontier without registering identities; retry fails.
                        pass
                    final_cutoff, final = reopened.snapshot(ASSETS)
                    expected_retry = 0 if stage == "after_commit" else len(batch)
                    recovered = (final_cutoff == cutoff and final == new and
                                 reopened.status()["accepted"] == len(prior) + len(batch) and
                                 retry_accepted == expected_retry)
                    results.append({
                        "scenario": name, "stage": stage, "exit_code": CRASH_EXIT,
                        "expected_cutoff": expected_cutoff, "observed_cutoff": observed_cutoff,
                        "slot_errors_after_crash": slot_errors, "slots": len(ASSETS) * len(FEATURES),
                        "consistent_on_reopen": consistent, "retry_accepted": retry_accepted,
                        "expected_retry": expected_retry, "parity_after_retry": recovered,
                    })
                finally:
                    reopened.close()
        finally:
            history.close()
    return results


def run_fleet(path, seed=9347):
    rows = fleet(seed)
    assets = [f"pump-{i:02}" for i in range(24)]
    rng = random.Random(seed)
    deliveries = defaultdict(list)
    for row in rows:
        deliveries[row.recorded].append(row)
    history = History()
    store = DurableMaterializer(path)
    memory = Materializer()
    duplicates = reopens = slots = sql_differences = memory_differences = peak = 0
    try:
        history.append(rows)
        end = max(row.recorded for row in rows) + 13
        for cutoff in range(end + 1):
            batch = deliveries[cutoff][:]
            if batch and cutoff % 4 == 0:
                batch.append(batch[0])
                duplicates += 1
            if deliveries[cutoff - 1] and cutoff % 5 == 0:
                batch.append(deliveries[cutoff - 1][0])
                duplicates += 1
            rng.shuffle(batch)
            count = store.advance(cutoff, batch)
            if count != memory.advance(cutoff, batch):
                raise AssertionError("accepted versions differ")
            if cutoff % 7 == 0:
                store.close()
                store = DurableMaterializer(path)
                reopens += 1
            actual_cutoff, snapshot = store.snapshot(assets)
            if actual_cutoff != cutoff or store.status()["accepted"] != memory.accepted:
                raise AssertionError("frontier or identity ledger differs")
            peak = max(peak, store.status()["active_versions"])
            for asset in assets:
                reference_rows, memory_rows = history.lookup(asset, cutoff), memory.lookup(asset)
                for feature in FEATURES:
                    slots += 1
                    sql_differences += snapshot[asset][feature] != reference_rows[feature]
                    memory_differences += snapshot[asset][feature] != memory_rows[feature]
        return {
            "seed": seed, "assets": len(assets), "source_versions": len(rows),
            "cutoffs": end + 1, "duplicate_deliveries": duplicates,
            "connection_reopens": reopens, "slots": slots,
            "sql_differences": sql_differences, "memory_differences": memory_differences,
            "peak_active_versions": peak, "retained_ids": store.status()["accepted"],
        }
    finally:
        store.close()
        history.close()


def experiment():
    with TemporaryDirectory() as directory:
        matrix = run_crash_matrix(directory)
        workload = run_fleet(Path(directory) / "fleet.sqlite")
    atomic = [r for r in matrix if r["stage"] != "split_frontier"]
    split = [r for r in matrix if r["stage"] == "split_frontier"]
    summary = {
        "atomic_trials": len(atomic),
        "atomic_consistent": sum(r["consistent_on_reopen"] for r in atomic),
        "atomic_recovered": sum(r["parity_after_retry"] for r in atomic),
        "split_trials": len(split),
        "split_consistent": sum(r["consistent_on_reopen"] for r in split),
        "split_recovered": sum(r["parity_after_retry"] for r in split),
    }
    if (summary["atomic_consistent"] != len(atomic) or summary["atomic_recovered"] != len(atomic)
            or summary["split_consistent"] or summary["split_recovered"]
            or workload["sql_differences"] or workload["memory_differences"]):
        raise AssertionError("recovery contract failed")
    return {"summary": summary, "fleet": workload, "matrix": matrix}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("demo", "bundle", "write", "worker"), default="demo", nargs="?")
    parser.add_argument("args", nargs="*")
    args = parser.parse_args()
    if args.command == "worker":
        worker(*args.args)
        return
    result = experiment()
    if args.command == "write":
        Path(__file__).with_name("demo").joinpath("recovery.json").write_text(write_json(result))
    elif args.command == "bundle":
        print(write_json(result), end="")
    else:
        print(write_json({k: result[k] for k in ("summary", "fleet")}), end="")


if __name__ == "__main__":
    main()
