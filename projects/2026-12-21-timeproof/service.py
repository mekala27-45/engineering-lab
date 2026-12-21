"""Loopback-only JSON service for inspecting Timeproof's durable request contract."""
import argparse
from dataclasses import asdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
from threading import BoundedSemaphore

from history import Reading
from receipts import ReceiptConflict, ReceiptStore

MAX_BODY = 65_536
MAX_READINGS = 256
MAX_ASSETS = 64
MAX_IDENTIFIER = 128
HEADER_KEY = re.compile(r'"([A-Za-z0-9._-]{1,128})"', re.ASCII)
DEMO = Path(__file__).resolve().with_name("demo")
STATIC = {
    "/": ("receipts.html", "text/html; charset=utf-8"),
    "/receipts.html": ("receipts.html", "text/html; charset=utf-8"),
    "/receipts.mjs": ("receipts.mjs", "text/javascript; charset=utf-8"),
    "/receipts.css": ("receipts.css", "text/css; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/receipts.json": ("receipts.json", "application/json"),
}


class RequestError(ValueError):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def invalid_constant(value):
    raise ValueError("non-finite JSON number")


def identifier(value):
    # ASCII synthetic identifiers avoid control characters, huge keys and
    # visually ambiguous IDs; this is an API boundary, not a general validator.
    if not isinstance(value, str) or not 1 <= len(value) <= MAX_IDENTIFIER or not re.fullmatch(
            r"[A-Za-z0-9._/-]+", value, re.ASCII):
        raise RequestError(400, "invalid identifier")
    return value


def exact_fields(body, fields):
    if type(body) is not dict or set(body) != set(fields):
        raise RequestError(400, "unexpected or missing fields")


def decode_batch(body):
    exact_fields(body, ("cutoff", "readings"))
    rows = body["readings"]
    if type(rows) is not list or len(rows) > MAX_READINGS:
        raise RequestError(400, "readings must be a list of at most 256 objects")
    if type(body["cutoff"]) is not int or not 0 <= body["cutoff"] <= 10**9:
        raise RequestError(400, "invalid cutoff")
    batch = []
    for row in rows:
        exact_fields(row, ("id", "asset", "feature", "measured", "recorded", "value"))
        identifier(row["id"])
        identifier(row["asset"])
        try:
            batch.append(Reading(**row).validate())
        except (ValueError, TypeError) as exc:
            raise RequestError(400, "invalid reading") from exc
    return body["cutoff"], batch


class LocalServer(ThreadingHTTPServer):
    """Bounded concurrent loopback connections for a synthetic demonstration."""
    daemon_threads = True

    def __init__(self, port, db_path, handler=None):
        store = ReceiptStore(db_path)
        store.close()
        self.db_path = db_path
        self._slots = BoundedSemaphore(8)
        super().__init__(("127.0.0.1", port), handler or Handler)

    def process_request(self, request, client_address):
        self._slots.acquire()
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def setup(self):
        self.request.settimeout(3)
        super().setup()

    def log_message(self, *_):
        pass  # do not log payloads or synthetic identifiers

    def _send(self, status, payload, media_type="application/json"):
        if status == 405:
            allowed = "GET" if self.path == "/v1/status" else "POST"
        else:
            allowed = None
        self.send_response(status)
        self.send_header("Content-Type", media_type)
        if allowed:
            self.send_header("Allow", allowed)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; frame-ancestors 'self'; base-uri 'none'; object-src 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def _json(self, status, result):
        self._send(status, json.dumps(result, sort_keys=True, allow_nan=False).encode())

    def _boundary(self):
        # Reject unexpected Host and cross-origin browser requests; the service
        # does not advertise CORS. This is not authentication.
        expected = "127.0.0.1:" + str(self.server.server_port)
        if self.headers.get_all("Host", []) != [expected]:
            raise RequestError(403, "loopback Host required")
        origins = self.headers.get_all("Origin", [])
        if origins and origins != ["http://" + expected]:
            raise RequestError(403, "cross-origin request rejected")
        if self.headers.get_all("Transfer-Encoding", []):
            raise RequestError(400, "transfer encoding unsupported")

    def _read(self):
        headers = self.headers.get_all("Content-Type", [])
        if not headers or len(headers) != 1 or headers[0].split(";")[0].strip().lower() != "application/json":
            raise RequestError(415, "application/json required")
        lengths = self.headers.get_all("Content-Length", [])
        if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,10}", lengths[0], re.ASCII):
            raise RequestError(400, "one valid Content-Length required")
        size = int(lengths[0])
        if size > MAX_BODY:
            raise RequestError(413, "request too large")
        data = self.rfile.read(size)
        if len(data) != size:
            raise RequestError(400, "incomplete body")
        try:
            return json.loads(data.decode("utf-8"), object_pairs_hook=unique_keys,
                              parse_constant=invalid_constant)
        except (ValueError, UnicodeError, RecursionError) as exc:
            raise RequestError(400, "malformed JSON") from exc

    def _dispatch(self):
        self._boundary()
        if self.command == "GET" and self.path in STATIC:
            file, media_type = STATIC[self.path]
            self._send(200, (DEMO / file).read_bytes(), media_type)
            return
        if self.path not in {"/v1/status", "/v1/advance", "/v1/snapshot"}:
            raise RequestError(404, "unknown route")
        if self.path == "/v1/status" and self.command != "GET" or (
                self.path != "/v1/status" and self.command != "POST"):
            raise RequestError(405, "method not allowed")
        store = ReceiptStore(self.server.db_path)
        try:
            if self.path == "/v1/status":
                self._json(200, store.status())
            elif self.path == "/v1/snapshot":
                body = self._read()
                exact_fields(body, ("assets",))
                if type(body["assets"]) is not list or not 1 <= len(body["assets"]) <= MAX_ASSETS:
                    raise RequestError(400, "assets must contain 1 to 64 identifiers")
                assets = [identifier(x) for x in body["assets"]]
                if len(set(assets)) != len(assets):
                    raise RequestError(400, "duplicate asset")
                cutoff, rows = store.snapshot(assets)
                self._json(200, {"cutoff": cutoff, "assets": {
                    asset: {field: asdict(row) if row else None for field, row in features.items()}
                    for asset, features in rows.items()}})
            else:
                keys = self.headers.get_all("Idempotency-Key", [])
                match = HEADER_KEY.fullmatch(keys[0]) if len(keys) == 1 else None
                if match is None:
                    raise RequestError(400, "one quoted Idempotency-Key required")
                cutoff, rows = decode_batch(self._read())
                self._json(200, store.apply(match.group(1), cutoff, rows))
        finally:
            store.close()

    def _handle(self):
        try:
            self._dispatch()
        except RequestError as exc:
            self._json(exc.status, {"error": str(exc)})
        except ReceiptConflict as exc:
            self._json(409, {"error": str(exc)})
        except ValueError:
            self._json(409, {"error": "feature or frontier conflict"})
        except sqlite3.OperationalError:
            self._json(503, {"error": "storage unavailable; retry with the same key"})
        except (TimeoutError, ConnectionError):
            self.close_connection = True

    do_GET = do_POST = do_PUT = do_DELETE = do_OPTIONS = do_PATCH = do_HEAD = _handle


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", required=True, help="path to a new or existing synthetic feature database")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    with LocalServer(args.port, args.db) as server:
        print(f"Open http://127.0.0.1:{server.server_port}/receipts.html", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
