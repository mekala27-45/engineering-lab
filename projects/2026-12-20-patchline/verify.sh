#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for path in *.mjs demo/*.mjs; do node --check "$path"; done
node --test test.mjs
node cli.mjs demo
node benchmark.mjs | diff -u results.json -
python3 browser_check.py
