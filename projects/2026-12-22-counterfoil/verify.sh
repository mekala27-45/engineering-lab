#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for f in *.mjs demo/*.mjs; do node --check "$f"; done
node --test tests.mjs delivery.test.mjs history.test.mjs
node make-delivery.mjs | diff -u demo/delivery.json -
node delivery-study.mjs | tee /dev/stderr | diff -u demo/delivery-study.json -
node cli.mjs --delivery demo/delivery.json > /dev/null
node cli.mjs example.json | diff -u <(node cli.mjs) -
node study.mjs | tee /dev/stderr | diff -u demo/results.json -
node allocation-study.mjs | tee /dev/stderr | diff -u demo/allocation.json -
node browser.mjs
