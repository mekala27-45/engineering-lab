"""Incremental current-cutoff feature materialization and deterministic replay."""
from collections import defaultdict
from dataclasses import asdict
from heapq import heappop, heappush
from pathlib import Path
import argparse
import random

from history import FEATURES, TTL, History, Reading, write_json


def revision_key(row):
    return row.asset, row.feature, row.measured, row.recorded


class Materializer:
    """A single-writer, in-memory snapshot driven by a trusted arrival frontier.

    Only current snapshots are available. Identity and revision ledgers are
    retained for exact deduplication even after measurement state expires.
    """

    def __init__(self, ttl=TTL):
        if type(ttl) is not int or not 0 <= ttl <= 10**9:
            raise ValueError("invalid TTL")
        self.ttl = ttl
        self.cutoff = -1
        self._ids = {}
        self._revisions = {}
        self._active = {}
        self._expiry = []

    @property
    def active_versions(self):
        return len(self._expiry)

    @property
    def accepted(self):
        return len(self._ids)

    def advance(self, cutoff, arrivals):
        """Validate whole batch before mutation; accept known exact replays."""
        if type(cutoff) is not int or not 0 <= cutoff <= 10**9 or cutoff < self.cutoff:
            raise ValueError("invalid or regressing frontier")
        pending = {}
        revisions = set()
        for row in arrivals:
            row.validate()
            prior = pending.get(row.id, self._ids.get(row.id))
            if prior is not None:
                if prior != row:
                    raise ValueError("conflicting replay: " + row.id)
                continue
            if not self.cutoff < row.recorded <= cutoff:
                raise ValueError("unseen arrival outside committed frontier")
            key = revision_key(row)
            if key in revisions or key in self._revisions:
                raise ValueError("ambiguous revision")
            pending[row.id] = row
            revisions.add(key)

        oldest = cutoff - self.ttl
        # Each heap entry names a measurement, not a revision.
        while self._expiry and self._expiry[0][0] < oldest:
            measured, asset, feature = heappop(self._expiry)
            active = self._active[asset, feature]
            del active[measured]
            if not active:
                del self._active[asset, feature]

        for row in pending.values():
            self._ids[row.id] = row
            self._revisions[revision_key(row)] = row.id
            if row.measured < oldest:
                continue
            active = self._active.setdefault((row.asset, row.feature), {})
            prior = active.get(row.measured)
            if prior is None:
                heappush(self._expiry, (row.measured, row.asset, row.feature))
            if prior is None or row.recorded > prior.recorded:
                active[row.measured] = row
        self.cutoff = cutoff
        return len(pending)

    def lookup(self, asset):
        if self.cutoff < 0:
            raise ValueError("frontier not initialized")
        return {
            feature: max(
                (row for row in self._active.get((asset, feature), {}).values()
                 if row.value is not None),
                key=lambda row: row.measured, default=None,
            )
            for feature in FEATURES
        }


class LastArrival:
    """Baseline: one latest-arriving row per asset and feature.

    Distinct arrivals in one hour use measured time, then ID, as deterministic
    tie-breakers rather than relying on arbitrary input list order.
    """

    def __init__(self, ttl=TTL):
        self.ttl = ttl
        self._latest = {}

    def advance(self, cutoff, arrivals):
        self.cutoff = cutoff
        for row in arrivals:
            key = row.asset, row.feature
            prior = self._latest.get(key)
            if prior is None or (row.recorded, row.measured, row.id) > (
                    prior.recorded, prior.measured, prior.id):
                self._latest[key] = row

    def lookup(self, asset):
        result = {}
        for feature in FEATURES:
            row = self._latest.get((asset, feature))
            result[feature] = row if row and row.value is not None and (
                row.measured >= self.cutoff - self.ttl) else None
        return result


def fleet(seed=9347, assets=24, hours=48):
    rng = random.Random(seed)
    rows = []
    for asset in range(assets):
        for feature in FEATURES:
            for measured in range(0, hours, 3):
                # Explicitly synthetic, non-uniform delivery latency and
                # corrections. Some late writes are already beyond the TTL.
                label = f"pump-{asset:02}/{feature}/{measured}"
                value = rng.randrange(20, 81)
                recorded = measured + rng.randrange(0, 6)
                rows.append(Reading(label + "/v0", f"pump-{asset:02}", feature,
                                    measured, recorded, value))
                if rng.random() < .4:
                    rows.append(Reading(label + "/v1", f"pump-{asset:02}", feature,
                                        measured, recorded + rng.randrange(1, 13),
                                        None if rng.random() < .35 else rng.randrange(20, 81)))
    return rows


def run_replay(rows, assets, ttl=TTL, seed=9347):
    """Replay synthetic deliveries, checking every slot against full SQL history."""
    history = History()
    try:
        history.append(rows)
        stream = Materializer(ttl)
        baseline = LastArrival(ttl)
        rng = random.Random(seed)
        deliveries = defaultdict(list)
        for row in rows:
            deliveries[row.recorded].append(row)
        end = max((r.recorded for r in rows), default=0) + ttl + 1
        counts = dict(slots=0, stream_differences=0, arrival_differences=0,
                      arrival_missing=0, arrival_wrong_version=0,
                      arrival_unexpected=0, duplicated_deliveries=0,
                      max_active_versions=0, max_total_versions=0)
        for cutoff in range(end + 1):
            batch = deliveries[cutoff][:]
            # Exact duplicate deliveries within a batch and after its frontier.
            if batch and cutoff % 4 == 0:
                batch.append(batch[0])
                counts["duplicated_deliveries"] += 1
            if deliveries[cutoff - 1] and cutoff % 5 == 0:
                batch.append(deliveries[cutoff - 1][0])
                counts["duplicated_deliveries"] += 1
            rng.shuffle(batch)
            stream.advance(cutoff, batch)
            baseline.advance(cutoff, batch)
            counts["max_active_versions"] = max(counts["max_active_versions"], stream.active_versions)
            counts["max_total_versions"] = max(counts["max_total_versions"], stream.accepted)
            for asset in assets:
                expected = history.lookup(asset, cutoff, ttl=ttl)
                actual = stream.lookup(asset)
                naive = baseline.lookup(asset)
                for field in FEATURES:
                    ref, got = expected[field], naive[field]
                    counts["slots"] += 1
                    counts["stream_differences"] += actual[field] != ref
                    counts["arrival_differences"] += got != ref
                    if got != ref:
                        kind = ("arrival_missing" if got is None else
                                "arrival_unexpected" if ref is None else "arrival_wrong_version")
                        counts[kind] += 1
        return {"seed": seed, "assets": len(assets), "source_versions": len(rows),
                "ttl_hours": ttl, "cutoffs": end + 1, **counts}
    finally:
        history.close()


def bundle():
    # A deliberately small hand-specified stream for inspecting corrections,
    # fallback after retraction, restoration and expiration at the TTL edge.
    rows = [Reading("A", "pump", "vibration", 1, 1, 32),
            Reading("B", "pump", "vibration", 5, 5, 66),
            Reading("A2", "pump", "vibration", 1, 7, 36),
            Reading("B2", "pump", "vibration", 5, 8, None),
            Reading("C", "pump", "vibration", 9, 11, 57),
            Reading("B3", "pump", "vibration", 5, 12, 68)]
    stream, baseline = Materializer(), LastArrival()
    frames = []
    for cutoff in (1, 5, 7, 8, 11, 12, 21, 22):
        arrivals = [r for r in rows if r.recorded == cutoff]
        stream.advance(cutoff, arrivals)
        baseline.advance(cutoff, arrivals)
        record = lambda row: asdict(row) if row else None
        frames.append(dict(cutoff=cutoff, arrivals=[asdict(r) for r in arrivals],
                           online=record(stream.lookup("pump")["vibration"]),
                           naive=record(baseline.lookup("pump")["vibration"])))
    return {"frames": frames, "metrics": run_replay(fleet(), [f"pump-{i:02}" for i in range(24)])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("demo", "bundle", "write"), default="demo", nargs="?")
    args = parser.parse_args()
    data = bundle()
    if data["metrics"]["stream_differences"]:
        raise SystemExit("online features diverged from SQL")
    if args.command == "write":
        Path(__file__).resolve().with_name("demo").joinpath("stream.json").write_text(write_json(data))
    elif args.command == "bundle":
        print(write_json(data), end="")
    else:
        print(write_json(data["metrics"]), end="")


if __name__ == "__main__":
    main()
