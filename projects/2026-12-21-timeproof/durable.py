"""Durable, current-cutoff materialization with an atomic SQLite frontier."""
import sqlite3
from contextlib import contextmanager

from history import FEATURES, TTL, Reading


SCHEMA = """
CREATE TABLE IF NOT EXISTS frontier (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    cutoff INTEGER NOT NULL CHECK(cutoff BETWEEN -1 AND 1000000000),
    ttl INTEGER NOT NULL CHECK(ttl BETWEEN 0 AND 1000000000)
);
CREATE TABLE IF NOT EXISTS identity_log (
    id TEXT PRIMARY KEY NOT NULL,
    asset TEXT NOT NULL, feature TEXT NOT NULL,
    measured INTEGER NOT NULL, recorded INTEGER NOT NULL, value REAL,
    UNIQUE(asset, feature, measured, recorded)
);
CREATE TABLE IF NOT EXISTS active_versions (
    id TEXT NOT NULL REFERENCES identity_log(id),
    asset TEXT NOT NULL, feature TEXT NOT NULL,
    measured INTEGER NOT NULL, recorded INTEGER NOT NULL, value REAL,
    PRIMARY KEY(asset, feature, measured)
);
CREATE INDEX IF NOT EXISTS expiry ON active_versions(measured);
"""

UPSERT = """
INSERT INTO active_versions VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(asset, feature, measured) DO UPDATE SET
    id=excluded.id, recorded=excluded.recorded, value=excluded.value
WHERE excluded.recorded > active_versions.recorded
"""


def values(row):
    return row.id, row.asset, row.feature, row.measured, row.recorded, row.value


class DurableMaterializer:
    """One file, one writer transaction per batch, multiple snapshot readers.

    The database owns the immutable identity ledger, TTL, current materialized
    versions and completeness frontier. No reconstruction of history is needed
    at restart. The caller must assign trustworthy recording hours and provide
    complete batches before advancing the frontier.
    """

    def __init__(self, path, ttl=TTL):
        if type(ttl) is not int or not 0 <= ttl <= 10**9:
            raise ValueError("invalid TTL")
        self._db = sqlite3.connect(path, isolation_level=None, timeout=5)
        try:
            mode = self._db.execute("PRAGMA journal_mode=WAL").fetchone()[0]
            if mode != "wal":
                raise ValueError("durable store requires a file-backed WAL database")
            self._db.execute("PRAGMA synchronous=FULL")
            self._db.execute("PRAGMA foreign_keys=ON")
            self._db.execute("PRAGMA busy_timeout=5000")
            self._db.executescript(SCHEMA)
            with self._transaction(write=True):
                self._db.execute("INSERT OR IGNORE INTO frontier VALUES (1, -1, ?)", (ttl,))
                stored = self._db.execute("SELECT ttl FROM frontier WHERE singleton=1").fetchone()[0]
                if stored != ttl:
                    raise ValueError("TTL differs from the original store configuration")
            self.ttl = ttl
        except BaseException:
            self._db.close()
            raise

    @contextmanager
    def _transaction(self, write=False):
        self._db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        try:
            yield
            self._db.commit()
        except BaseException:
            self._db.rollback()
            raise

    def close(self):
        self._db.close()

    def _cutoff(self):
        return self._db.execute("SELECT cutoff FROM frontier WHERE singleton=1").fetchone()[0]

    def _checkpoint(self, stage):
        """No-op in production. The test subclass can terminate its own process."""

    def advance(self, cutoff, arrivals):
        if type(cutoff) is not int or not 0 <= cutoff <= 10**9:
            raise ValueError("invalid frontier")
        # Validate the whole iterable before taking the write lock.
        batch = [r.validate() for r in arrivals]
        with self._transaction(write=True):
            count = self._apply_batch(cutoff, batch)
            self._checkpoint("before_commit")
        self._checkpoint("after_commit")
        return count

    def _apply_batch(self, cutoff, batch):
        """Apply a validated batch inside the caller's immediate transaction."""
        accepted = []
        previous = self._cutoff()
        if cutoff < previous:
            raise ValueError("regressing frontier")
        for row in batch:
            incoming = values(row)
            known = self._db.execute(
                "SELECT * FROM identity_log WHERE id=?", (row.id,)
            ).fetchone()
            if known is not None:
                if known != incoming:
                    raise ValueError("conflicting replay: " + row.id)
                continue
            if not previous < row.recorded <= cutoff:
                raise ValueError("unseen arrival outside committed frontier")
            try:
                self._db.execute("INSERT INTO identity_log VALUES (?, ?, ?, ?, ?, ?)", incoming)
            except sqlite3.IntegrityError as exc:
                raise ValueError("ambiguous revision") from exc
            accepted.append(row)
        self._checkpoint("after_log")
        oldest = cutoff - self.ttl
        self._db.execute("DELETE FROM active_versions WHERE measured < ?", (oldest,))
        self._db.executemany(UPSERT, (values(row) for row in accepted if row.measured >= oldest))
        self._db.execute("UPDATE frontier SET cutoff=? WHERE singleton=1", (cutoff,))
        return len(accepted)

    def snapshot(self, assets):
        """Return all requested assets and the corresponding frontier atomically."""
        assets = tuple(assets)
        if any(not isinstance(asset, str) or not asset for asset in assets):
            raise ValueError("invalid asset ID")
        # A read transaction pins both the frontier and all queried rows.
        with self._transaction():
            cutoff = self._cutoff()
            if cutoff < 0:
                raise ValueError("frontier not initialized")
            self._checkpoint("after_read_frontier")
            result = {}
            for asset in assets:
                selected = {}
                for feature in FEATURES:
                    row = self._db.execute("""
                        SELECT id, asset, feature, measured, recorded, value FROM active_versions
                        WHERE asset=? AND feature=? AND value IS NOT NULL
                        ORDER BY measured DESC LIMIT 1
                    """, (asset, feature)).fetchone()
                    selected[feature] = Reading(*row) if row else None
                result[asset] = selected
            return cutoff, result

    def status(self):
        """Consistent counts for operational inspection, not storage bytes."""
        with self._transaction():
            return {
                "cutoff": self._cutoff(),
                "ttl": self.ttl,
                "accepted": self._db.execute("SELECT COUNT(*) FROM identity_log").fetchone()[0],
                "active_versions": self._db.execute("SELECT COUNT(*) FROM active_versions").fetchone()[0],
            }
