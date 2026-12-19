#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for file in demo/*.mjs tests.mjs policies.test.mjs bundle-policies.mjs; do node --check "$file"; done
node --test tests.mjs policies.test.mjs
if command -v google-chrome >/dev/null; then
  python3 browser_check.py
  python3 policy_check.py
elif [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  echo 'Hosted browser check requires Chrome' >&2
  exit 1
else
  echo 'Chrome unavailable. Skipped browser controls.'
fi
