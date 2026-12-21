"""Atomic client request receipts for Timeproof's durable feature state."""
from dataclasses import asdict
import hashlib
import json
import re

from durable import DurableMaterializer
from history import TTL

KEY_PATTERN = re.compile(r"[A-Za-z0-9._-]{1,128}", re.ASCII)


def fingerprint(cutoff, batch):
    """Order-independent digest of normalized rows, retaining multiplicity."""
    rows = []
    for row in batch:
        item = asdict(row)
        if item["value"] is not None:
            # Treat numeric representations equal under the reading contract
            # identically, including negative zero.
            item["value"] = float(item["value"]) or 0.0
        rows.append(json.dumps(item, sort_keys=True, separators=(",", ":"), allow_nan=False))
    document = json.dumps([cutoff, sorted(rows)], separators=(",", ":"))
    return hashlib.sha256(document.encode()).hexdigest()


class ReceiptConflict(ValueError):
    """A committed key was presented with a different request."""


class ReceiptStore(DurableMaterializer):
    """Receipts and feature mutations share one write transaction."""

    def __init__(self, path, ttl=TTL):
        super().__init__(path, ttl)
        try:
            self._db.execute("""
                CREATE TABLE IF NOT EXISTS batch_receipts (
                    request_id TEXT PRIMARY KEY NOT NULL,
                    digest TEXT NOT NULL,
                    cutoff INTEGER NOT NULL,
                    accepted INTEGER NOT NULL
                )
            """)
        except BaseException:
            self.close()
            raise

    def apply(self, request_id, cutoff, arrivals):
        if not isinstance(request_id, str) or not KEY_PATTERN.fullmatch(request_id):
            raise ValueError("invalid request ID")
        if type(cutoff) is not int or not 0 <= cutoff <= 10**9:
            raise ValueError("invalid frontier")
        batch = [row.validate() for row in arrivals]
        digest = fingerprint(cutoff, batch)

        with self._transaction(write=True):
            prior = self._db.execute(
                "SELECT digest, cutoff, accepted FROM batch_receipts WHERE request_id=?",
                (request_id,),
            ).fetchone()
            if prior is not None:
                if prior[0] != digest:
                    raise ReceiptConflict("request ID already committed with a different payload")
                # Return the original acknowledgement, even after newer
                # frontiers commit. Never re-run a committed mutation.
                return {"request_id": request_id, "cutoff": prior[1],
                        "accepted": prior[2], "replayed": True}
            count = self._apply_batch(cutoff, batch)
            self._db.execute("INSERT INTO batch_receipts VALUES (?, ?, ?, ?)",
                             (request_id, digest, cutoff, count))
            self._checkpoint("before_commit")
        self._checkpoint("after_commit")
        return {"request_id": request_id, "cutoff": cutoff,
                "accepted": count, "replayed": False}
