"""Validate the project catalog and build a static GitHub Pages artifact."""

from __future__ import annotations

import argparse
from datetime import date
from html import escape
import json
from pathlib import Path
import re
import shutil
import subprocess

REPO = "https://github.com/mekala27-45"
PAGES = "https://mekala27-45.github.io"
NAME = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2})-([a-z0-9]+(?:-[a-z0-9]+)*)")
STATIC = {".html", ".css", ".js", ".mjs", ".json", ".png", ".jpg", ".webp", ".svg",
          ".avif", ".woff2", ".csv", ".txt", ".wasm", ".ico"}

# The original demos have their own repositories and release histories.
FEATURED = [
    ("stream-recovery", "StreamRecovery", "Distributed systems",
     "Stop a payment consumer mid-write. Find the extra $25 when it restarts.",
     "Kafka · Flink · SQLite"),
    ("hopmark", "Hopmark", "Networking",
     "Trace a slow request across DNS, TCP, TLS and HTTP. Which alert caught it?",
     "Network telemetry · Machine learning"),
    ("datatrust-sql", "DataTrust SQL", "Analytics",
     "Follow two refunds through a join that turns $75 in revenue into $175.",
     "DuckDB · dbt · Python"),
    ("mcp-retry-lab", "MCP Retry Lab", "Agent reliability",
     "Retry a booking after the confirmation disappears. Count the reservations left behind.",
     "Tool calls · Idempotency"),
]


def catalog(root: Path) -> list:
    base = root / "projects"
    if base.is_symlink():
        raise ValueError("the projects directory must be local")
    if not base.exists():
        return []
    seen_dates = set()
    names = {row[0] for row in FEATURED}
    result = []
    for folder in sorted(base.iterdir(), reverse=True):
        match = NAME.fullmatch(folder.name)
        if not match or not folder.is_dir() or folder.is_symlink():
            raise ValueError(f"invalid project directory {folder}")
        day, slug = match.groups()
        date.fromisoformat(day)
        if day in seen_dates or slug in names:
            raise ValueError(f"duplicate day or slug in {folder}")
        seen_dates.add(day)
        names.add(slug)
        for path in folder.rglob("*"):
            if path.is_symlink():
                raise ValueError(f"symlink in {folder}")
        for name in ("project.json", "README.md", "verify.sh", "demo/index.html"):
            path = folder / name
            if not path.is_file() or not path.read_bytes().strip():
                raise ValueError(f"missing {path}")
        metadata = json.loads((folder / "project.json").read_text(encoding="utf-8"))
        if not isinstance(metadata, dict) or set(metadata) != {"title", "area", "summary", "stack"}:
            raise ValueError(f"unexpected fields in {folder}")
        for field, value in metadata.items():
            if not isinstance(value, str) or not value.strip() or len(value) > 200:
                raise ValueError(f"invalid {field} in {folder}")
        total = 0
        for path in (folder / "demo").rglob("*"):
            if not path.is_file():
                continue
            if (any(part.startswith(".") for part in path.relative_to(folder).parts)
                    or path.suffix.lower() not in STATIC):
                raise ValueError(f"unexpected demo file {path}")
            total += path.stat().st_size
        if total > 20 * 1024 * 1024:
            raise ValueError(f"demo exceeds 20 MiB in {folder}")
        result.append((folder, metadata))
    return result


def verify(root: Path, selected: set[str] | None = None) -> None:
    projects = catalog(root)
    if selected and not selected <= {p.name for p, _ in projects}:
        raise ValueError("unknown project selected")
    for folder, _ in projects:
        if selected is None or folder.name in selected:
            print(f"Checking {folder.name}", flush=True)
            subprocess.run(["bash", "-euo", "pipefail", "verify.sh"],
                           cwd=folder, check=True, timeout=300)


def card(title, area, summary, stack, demo, code):
    return (
        f'<article><p class="area">{escape(area)}</p><h2>{escape(title)}</h2>'
        f'<p>{escape(summary)}</p><small>{escape(stack)}</small>'
        f'<footer><a href="{escape(demo)}" aria-label="Try {escape(title)}">Try demo ↗</a>'
        f'<a href="{escape(code)}" aria-label="Source for {escape(title)}">Source</a>'
        '</footer></article>'
    )


def build(root: Path, commit: str) -> None:
    projects = catalog(root)
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        raise ValueError("expected a full Git revision")
    site = root / "_site"
    site.mkdir()
    cards = []
    index = []
    for folder, meta in projects:
        key = folder.name
        shutil.copytree(folder / "demo", site / key)
        code = f"{REPO}/engineering-lab/tree/{commit}/projects/{key}"
        cards.append(card(**meta, demo=f"./{key}/", code=code))
        index.append({"key": key, "title": meta["title"], "source": code})
    for slug, title, area, summary, stack in FEATURED:
        cards.append(card(title, area, summary, stack, f"{PAGES}/{slug}/", f"{REPO}/{slug}"))
    template = (root / "site" / "index.html").read_text(encoding="utf-8")
    html = template.replace("{{revision}}", commit).replace("{{cards}}", "\n".join(cards))
    (site / "index.html").write_text(html, encoding="utf-8")
    (site / "build.json").write_text(json.dumps({
        "commit": commit, "projects": index, "featured": [row[0] for row in FEATURED],
    }, indent=2) + "\n", encoding="utf-8")
    print(f"Built {len(projects)} project demos and {len(FEATURED)} standalone links.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["verify", "build"])
    parser.add_argument("--commit")
    parser.add_argument("--only", nargs="+")
    args = parser.parse_args()
    if args.action == "verify":
        verify(Path.cwd(), set(args.only) if args.only else None)
    else:
        build(Path.cwd(), args.commit or "")
