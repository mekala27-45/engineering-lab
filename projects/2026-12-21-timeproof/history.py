"""Versioned sensor history with event-time and availability-time lookups."""
from dataclasses import dataclass, asdict
import json
import math
import sqlite3

FEATURES = ("vibration", "heat")
POLICIES = ("latest", "event", "available")
TTL = 12  # hours, inclusive


@dataclass(frozen=True)
class Reading:
    id: str
    asset: str
    feature: str
    measured: int
    recorded: int
    value: float | None  # None retracts this measurement, not the entire feature

    def validate(self):
        if not isinstance(self.id, str) or not self.id or not isinstance(self.asset, str) or not self.asset:
            raise ValueError("empty reading or asset identifier")
        if self.feature not in FEATURES:
            raise ValueError("unknown feature")
        if type(self.measured) is not int or type(self.recorded) is not int:
            raise ValueError("expected integer hours")
        if not 0 <= self.measured <= self.recorded <= 10**9:
            raise ValueError("impossible timestamps")
        if self.value is not None and (type(self.value) not in (int, float) or
                not 0 <= self.value <= 100 or not math.isfinite(self.value)):
            raise ValueError("invalid sensor value")
        return self


# Both constraints are necessary. A revision can be about an old measurement
# while only becoming visible after the prediction. Rank visible revisions
# before discarding retracted measurements.
QUERY = """
WITH versioned AS (
    SELECT *, ROW_NUMBER() OVER (
        PARTITION BY feature, measured ORDER BY recorded DESC
    ) AS revision_rank
    FROM readings
    WHERE asset = :asset AND measured >= :oldest
    {measured} {recorded}
), valid AS (
    SELECT *, ROW_NUMBER() OVER (
        PARTITION BY feature ORDER BY measured DESC
    ) AS feature_rank
    FROM versioned WHERE revision_rank = 1 AND value IS NOT NULL
)
SELECT id, asset, feature, measured, recorded, value
FROM valid WHERE feature_rank = 1 ORDER BY feature
"""


class History:
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path)
        self.db.execute("PRAGMA busy_timeout = 5000")
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS readings (
            id TEXT PRIMARY KEY NOT NULL,
            asset TEXT NOT NULL, feature TEXT NOT NULL,
            measured INTEGER NOT NULL, recorded INTEGER NOT NULL,
            value REAL,
            UNIQUE(asset, feature, measured, recorded)
        );
        CREATE INDEX IF NOT EXISTS lookup
          ON readings(asset, feature, measured DESC, recorded DESC);
        """)

    def close(self):
        self.db.close()

    def append(self, readings):
        # Entire batch commits or rolls back; duplicate IDs must agree byte-for-value.
        # No caller can accidentally change a historical row through this API.
        batch = [r.validate() for r in readings]
        count = 0
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            for r in batch:
                values = tuple(asdict(r).values())
                prior = self.db.execute("SELECT * FROM readings WHERE id=?", (r.id,)).fetchone()
                if prior is not None:
                    if prior != values:
                        raise ValueError("conflicting replay: " + r.id)
                    continue
                try:
                    self.db.execute("INSERT INTO readings VALUES (?,?,?,?,?,?)", values)
                except sqlite3.IntegrityError as exc:
                    raise ValueError("ambiguous revision at the same recorded hour") from exc
                count += 1
        return count

    def lookup(self, asset, decision, policy="available", ttl=TTL):
        if policy not in POLICIES or type(decision) is not int or type(ttl) is not int or not 0 <= decision <= 10**9 or not 0 <= ttl <= 10**9:
            raise ValueError("invalid lookup")
        sql = QUERY.format(
            measured="AND measured <= :decision" if policy != "latest" else "",
            recorded="AND recorded <= :decision" if policy == "available" else "",
        )
        rows = self.db.execute(sql, {"asset": asset, "decision": decision, "oldest": decision-ttl})
        readings = {r[2]: Reading(*r) for r in rows}
        return {feature: readings.get(feature) for feature in FEATURES}

    def audit(self, asset, decision, policy="available", ttl=TTL):
        readings = self.lookup(asset, decision, policy, ttl)
        return {feature: asdict(r) if r else None for feature, r in readings.items()}


def write_json(value):
    return json.dumps(value, indent=2, sort_keys=True, allow_nan=False) + "\n"
