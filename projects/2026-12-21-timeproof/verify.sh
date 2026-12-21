#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PYTHONDONTWRITEBYTECODE=1
python3 -m unittest -v test_history test_online test_durable test_receipts test_service
for path in *.mjs demo/*.mjs; do node --check "$path"; done
python3 study.py demo
python3 study.py bundle | diff -u demo/evidence.json -
python3 study.py parity | node parity.mjs
python3 online.py demo
python3 online.py bundle | diff -u demo/stream.json -
node stream_parity.mjs
python3 durable_study.py demo
python3 durable_study.py bundle | diff -u demo/recovery.json -
python3 receipt_study.py demo
python3 receipt_study.py bundle | diff -u demo/receipts.json -
python3 browser_check.py
