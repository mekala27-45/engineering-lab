#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
python3 -m py_compile trainer.py checkpoint.py study.py recover.py restart_study.py test_*.py
for file in browser.mjs test_demo.mjs demo/*.js; do node --check "$file"; done
python3 -m unittest -v
node --test test_demo.mjs
python3 study.py | diff -u demo/results.json -
node browser.mjs
