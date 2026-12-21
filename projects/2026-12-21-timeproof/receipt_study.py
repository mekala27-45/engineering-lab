"""End-to-end local HTTP retry study and subprocess receipt fault injection."""
import argparse
from dataclasses import asdict
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread

from durable import DurableMaterializer
from history import Reading, write_json
from receipts import ReceiptStore
from service import LocalServer

FAULT_EXIT = 92
STAGES = ("after_log", "before_commit", "after_commit")


def request(port, path, body=None, key=None, headers=None):
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    request_headers = {"Accept": "application/json", **(headers or {})}
    data = None
    if body is not None:
        data = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        request_headers.setdefault("Content-Type", "application/json")
    if key is not None:
        request_headers["Idempotency-Key"] = '"' + key + '"'
    try:
        connection.request("POST" if body is not None else "GET", path, data, request_headers)
        response = connection.getresponse()
        return response.status, json.loads(response.read())
    finally:
        connection.close()


def payload(hour):
    row = Reading(f"v-{hour}", "pump", "vibration", hour, hour, 20 + hour)
    return {"cutoff": hour, "readings": [asdict(row)]}


def run_api(path, baseline_path, batches=16):
    """Discard acknowledgements, advance, and retry all old requests via HTTP."""
    baseline = DurableMaterializer(baseline_path)
    initial = []
    events = []
    with LocalServer(0, path) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_port
        try:
            for hour in range(1, batches + 2):
                key = f"batch-{hour:02}"
                body = payload(hour)
                status, response = request(port, "/v1/advance", body, key)
                if status != 200 or response["accepted"] != 1 or response["replayed"]:
                    raise AssertionError("unexpected initial acknowledgement")
                baseline.advance(hour, [Reading(**r) for r in body["readings"]])
                initial.append((body, key, response))
            # Newer cutoff now committed. Simulate client-side lost responses
            # by retaining only request inputs for the actual retry operation.
            # We keep original responses solely for the independent comparison.
            equal = stale_rejected = 0
            for body, key, original in initial[:-1]:
                status, receipt = request(port, "/v1/advance", body, key)
                retry_matches = (status == 200 and receipt.get("replayed") is True and
                                 {k:v for k,v in receipt.items() if k != "replayed"} ==
                                 {k:v for k,v in original.items() if k != "replayed"})
                equal += retry_matches
                try:
                    baseline.advance(body["cutoff"], [Reading(**r) for r in body["readings"]])
                except ValueError:
                    stale_rejected += 1
                if body["cutoff"] == 1:
                    events.append({"kind": "original", "key": key, "request": body,
                                   "status": 200, "response": original})
                    last_body, last_key, last_response = initial[-1]
                    events.append({"kind": "newer", "key": last_key, "request": last_body,
                                   "status": 200, "response": last_response})
                    events.append({"kind": "retry", "key": key, "request": body,
                                   "status": status, "response": receipt})
            changed = payload(1)
            changed["readings"][0]["value"] = 99
            status, conflict = request(port, "/v1/advance", changed, "batch-01")
            events.append({"kind": "conflict", "key": "batch-01", "request": changed,
                           "status": status, "response": conflict})
            state_status, state = request(port, "/v1/status")
            snapshot_status, snapshot = request(port, "/v1/snapshot", {"assets": ["pump"]})
            expected_cutoff, expected = baseline.snapshot(["pump"])
            equal_snapshot = (snapshot_status == 200 and state_status == 200
                              and snapshot["cutoff"] == expected_cutoff
                              and snapshot["assets"]["pump"]["vibration"] == asdict(expected["pump"]["vibration"])
                              and snapshot["assets"]["pump"]["heat"] is None)
            result = {"stale_retries": batches, "receipt_matches": equal,
                      "baseline_stale_rejected": stale_rejected,
                      "changed_payload_status": status, "final_snapshot_parity": equal_snapshot,
                      "final_cutoff": state["cutoff"], "retained_identities": state["accepted"]}
            if equal != batches or stale_rejected != batches or status != 409 or not equal_snapshot or state["accepted"] != batches+1:
                raise AssertionError("HTTP receipt study failed")
            return {"summary": result, "trace": events}
        finally:
            server.shutdown()
            thread.join(timeout=5)
            baseline.close()


class FaultStore(ReceiptStore):
    def __init__(self, path, stage):
        self.stage = stage
        super().__init__(path)

    def _checkpoint(self, stage):
        if stage == self.stage:
            os._exit(FAULT_EXIT)


def worker(path, stage):
    store = FaultStore(path, stage)
    store.apply("batch-01", 1, [Reading(**payload(1)["readings"][0])])
    raise RuntimeError("expected fault did not occur")


def fault_matrix(directory):
    results = []
    for stage in STAGES:
        path = Path(directory) / ("receipt-" + stage + ".sqlite")
        result = subprocess.run([sys.executable, str(Path(__file__).resolve()), "worker",
                                 str(path), stage], capture_output=True, text=True, timeout=10)
        if result.returncode != FAULT_EXIT:
            raise RuntimeError("unexpected fault worker exit: " + str(result.returncode))
        store = ReceiptStore(path)
        try:
            before = store.status()
            replay = store.apply("batch-01", 1, [Reading(**payload(1)["readings"][0])])
            recovered = (before["cutoff"] == (1 if stage == "after_commit" else -1)
                         and before["accepted"] == int(stage == "after_commit")
                         and replay["replayed"] == (stage == "after_commit")
                         and store.status()["accepted"] == 1 and store.status()["cutoff"] == 1
                         and store.snapshot(["pump"])[1]["pump"]["vibration"].id == "v-1")
            results.append({"stage": stage, "reopened_cutoff": before["cutoff"],
                            "replayed": replay["replayed"], "accepted_receipt": replay["accepted"],
                            "recovered": recovered})
        finally:
            store.close()
    if not all(row["recovered"] for row in results):
        raise AssertionError("receipt atomicity failed")
    return results


def experiment():
    with TemporaryDirectory() as directory:
        path = Path(directory)
        result = run_api(path/"api.sqlite", path/"baseline.sqlite")
        result["faults"] = fault_matrix(directory)
    return result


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
        Path(__file__).with_name("demo").joinpath("receipts.json").write_text(write_json(result))
    elif args.command == "bundle":
        print(write_json(result), end="")
    else:
        print(write_json({"summary": result["summary"], "faults": result["faults"]}), end="")


if __name__ == "__main__":
    main()
