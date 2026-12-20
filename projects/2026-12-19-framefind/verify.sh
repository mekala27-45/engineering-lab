#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for file in demo/*.mjs *.mjs; do node --check "$file"; done
node bundle-scale.mjs --check
node --test tests.mjs scale.test.mjs recovery.test.mjs search.test.mjs pixel.test.mjs sample.test.mjs history.test.mjs policies.test.mjs ties.test.mjs rounds.test.mjs
node scale-benchmark.mjs
node worker-benchmark.mjs
node history-benchmark.mjs
if command -v google-chrome >/dev/null; then
  python3 browser_check.py
  python3 practice_check.py
  python3 replay_check.py
  python3 scale_check.py
  python3 policy_check.py
elif [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  echo 'Hosted browser check requires Chrome' >&2
  exit 1
else
  echo 'Chrome unavailable. Skipped browser controls.'
fi
