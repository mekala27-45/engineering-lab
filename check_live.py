"""Compare each tracked demo asset to the bytes served by GitHub Pages."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import time
from urllib.parse import quote
from urllib.request import urlopen
from uuid import uuid4


SITE = Path("_site")
BASE = "https://mekala27-45.github.io/engineering-lab/"


def check(path):
    key = path.relative_to(SITE).as_posix()
    url = BASE + quote(key.removesuffix("index.html") if path.name == "index.html" else key)
    expected = path.read_bytes()
    attempts = 5 if "--retry" in sys.argv else 1
    for attempt in range(attempts):
        try:
            with urlopen(url + "?check=" + uuid4().hex, timeout=12) as response:
                if response.status != 200 or response.read(len(expected) + 1) != expected:
                    raise ValueError("published content differs from source")
            print(f"Verified {key}")
            return
        except (OSError, ValueError) as exc:
            if attempt + 1 == attempts:
                raise RuntimeError(f"Check failed for {key}") from exc
            time.sleep(6)


if __name__ == "__main__":
    paths = [p for p in SITE.rglob("*") if p.is_file()]
    if not (SITE / "build.json").is_file() or not (SITE / "index.html").is_file():
        raise SystemExit("The site must be built before verification")
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(check, paths))
