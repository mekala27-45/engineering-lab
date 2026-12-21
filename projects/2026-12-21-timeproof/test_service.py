from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from receipt_study import payload, request
from service import LocalServer, MAX_BODY


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.directory = TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.server = LocalServer(0, Path(self.directory.name)/"test.sqlite")
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_port
        self.addCleanup(self.close_server)

    def close_server(self):
        self.server.shutdown()
        self.thread.join(timeout=5)
        self.server.server_close()

    def send(self, path, body=None, key=None, headers=None):
        return request(self.port, path, body, key, headers)

    def raw(self, method, path, body=None, headers=None):
        conn = HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path, body, headers or {})
            response = conn.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            conn.close()

    def assert_empty(self):
        status, result = self.send("/v1/status")
        self.assertEqual(status, 200)
        self.assertEqual(result["cutoff"], -1)
        self.assertEqual(result["accepted"], 0)

    def test_http_round_trip_delayed_receipt_and_snapshot(self):
        self.assertEqual(self.send("/v1/snapshot", {"assets":["pump"]})[0], 409)
        first = self.send("/v1/advance", payload(1), "first")
        self.assertEqual(first[0], 200)
        self.send("/v1/advance", payload(2), "later")
        retry = self.send("/v1/advance", payload(1), "first")
        self.assertEqual(retry, (200, {**first[1], "replayed": True}))
        status, snapshot = self.send("/v1/snapshot", {"assets":["pump", "missing"]})
        self.assertEqual(status, 200)
        self.assertEqual(snapshot["cutoff"], 2)
        self.assertEqual(snapshot["assets"]["pump"]["vibration"]["id"], "v-2")
        self.assertIsNone(snapshot["assets"]["missing"]["vibration"])
        self.assertEqual(self.send("/v1/advance", payload(2), "first")[0], 409)

    def test_strict_json_and_schema(self):
        for body in ('{"cutoff":1,"cutoff":2,"readings":[]}', '{"cutoff":NaN,"readings":[]}',
                     '{"cutoff":1,"readings":[],"extra":0}', '{"cutoff":true,"readings":[]}',
                     '{"cutoff":1,"readings":[{}]}', '[1]', '{}', '{'):
            self.assertEqual(self.send("/v1/advance", body, "id")[0], 400, body)
        bad = payload(1)
        bad["readings"][0]["value"] = 10**500
        self.assertEqual(self.send("/v1/advance", bad, "id")[0], 400)
        bad["readings"][0]["value"] = 42
        bad["readings"][0]["asset"] = "invalid\n"
        self.assertEqual(self.send("/v1/advance", bad, "id")[0], 400)
        self.assert_empty()

    def test_key_and_content_type_required(self):
        self.assertEqual(self.send("/v1/advance", payload(1))[0], 400)
        self.assertEqual(self.send("/v1/advance", payload(1), headers={"Idempotency-Key":"unquoted"})[0], 400)
        self.assertEqual(self.send("/v1/advance", payload(1), "id", {"Content-Type":"text/plain"})[0], 415)
        self.assert_empty()

    def test_host_origin_and_transfer_encoding(self):
        for hdr in ({"Host":"other.example:8000"}, {"Origin":"https://other.example"},
                    {"Origin":"null"}):
            self.assertEqual(self.send("/v1/advance", payload(1), "id", hdr)[0], 403)
        self.assertEqual(self.send("/v1/advance", payload(1), "id", {"Transfer-Encoding":"chunked"})[0], 400)
        self.assert_empty()

    def test_size_and_batch_limits(self):
        self.assertEqual(self.send("/v1/advance", "x"*(MAX_BODY+1), "id")[0], 413)
        body = {"cutoff":1,"readings":[payload(1)["readings"][0]]*257}
        self.assertEqual(self.send("/v1/advance", body, "id")[0], 400)
        self.assertEqual(self.send("/v1/snapshot", {"assets":["x"]*65})[0], 400)
        self.assertEqual(self.send("/v1/snapshot", {"assets":["x","x"]})[0], 400)
        self.assert_empty()

    def test_duplicate_request_headers_are_rejected(self):
        data = b'{"cutoff":1,"readings":[]}'
        for duplicate in ("Content-Length", "Idempotency-Key"):
            conn = HTTPConnection("127.0.0.1", self.port, timeout=5)
            try:
                conn.putrequest("POST", "/v1/advance")
                conn.putheader("Content-Type", "application/json")
                conn.putheader("Content-Length", str(len(data)))
                conn.putheader("Idempotency-Key", '"id"')
                conn.putheader(duplicate, str(len(data)) if duplicate == "Content-Length" else '"id"')
                conn.endheaders(data)
                response = conn.getresponse()
                self.assertEqual(response.status, 400)
                response.read()
            finally:
                conn.close()
        self.assert_empty()

    def test_route_and_method_constraints(self):
        self.assertEqual(self.raw("GET", "/../durable.py")[0], 404)
        self.assertEqual(self.raw("GET", "/v1/status?other=1")[0], 404)
        status, headers, _ = self.raw("GET", "/v1/advance")
        self.assertEqual(status, 405)
        self.assertEqual(headers["Allow"], "POST")
        self.assertEqual(self.raw("OPTIONS", "/v1/status")[0], 405)

    def test_no_state_change_on_invalid_reading_after_valid_one(self):
        body = payload(1)
        body["readings"].append({**body["readings"][0], "id":"bad","value":99})
        self.assertEqual(self.send("/v1/advance", body, "id")[0], 409)
        self.assert_empty()
        self.assertEqual(self.send("/v1/advance", payload(1), "id")[0], 200)


if __name__ == "__main__":
    unittest.main()
