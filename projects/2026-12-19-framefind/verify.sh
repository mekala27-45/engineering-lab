#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
for file in demo/*.mjs tests.mjs; do node --check "$file"; done
node bundle-scale.mjs --check
node --test tests.mjs scale.test.mjs recovery.test.mjs search.test.mjs pixel.test.mjs
node scale-benchmark.mjs
node worker-benchmark.mjs
if command -v google-chrome >/dev/null; then
  python3 browser_check.py
  python3 scale_check.py
  python3 preview.py
  # Export only the two synthetic UI previews for the README review.
  for name in review phone; do
    base64 -w 1200 "$name.png" | sed "s/^/FRAMEFIND_PNG_$name /"
  done
elif [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  echo 'Hosted browser check requires Chrome' >&2
  exit 1
else
  echo 'Chrome unavailable. Skipped browser controls.'
fi
