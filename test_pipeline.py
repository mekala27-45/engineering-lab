from pathlib import Path
import json
import subprocess
import tempfile
import unittest

import pipeline

REV = "9" * 40


class PipelineTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        (self.root / "site").mkdir()
        (self.root / "site/index.html").write_text("{{revision}} {{cards}}")
        self.project = self.make_project("2026-06-01-replay")

    def make_project(self, key):
        folder = self.root / "projects" / key
        (folder / "demo").mkdir(parents=True)
        (folder / "demo/index.html").write_text("<h1>Replay</h1>")
        (folder / "project.json").write_text(json.dumps({
            "title": "Recover <events>", "area": "Data", "summary": "A & B", "stack": "SQL"
        }))
        (folder / "README.md").write_text("Run the replay")
        (folder / "verify.sh").write_text("test -s demo/index.html\n")
        return folder

    def test_verified_demo_is_published_without_source_files(self):
        pipeline.verify(self.root)
        pipeline.build(self.root, REV)
        site = self.root / "_site"
        html = (site / "index.html").read_text(encoding="utf-8")
        self.assertIn("Recover &lt;events&gt;", html)
        self.assertIn("A &amp; B", html)
        self.assertIn(f"/tree/{REV}/projects/{self.project.name}", html)
        self.assertEqual([p.name for p in (site / self.project.name).iterdir()], ["index.html"])
        self.assertEqual(json.loads((site / "build.json").read_text())["commit"], REV)

    def test_failure_is_not_silently_ignored(self):
        (self.project / "verify.sh").write_text("false\necho should-not-run\n")
        with self.assertRaises(subprocess.CalledProcessError):
            pipeline.verify(self.root)

    def test_duplicate_day(self):
        self.make_project("2026-06-01-different")
        with self.assertRaisesRegex(ValueError, "duplicate"):
            pipeline.catalog(self.root)

    def test_duplicate_slug(self):
        self.make_project("2026-06-02-replay")
        with self.assertRaisesRegex(ValueError, "duplicate"):
            pipeline.catalog(self.root)

    def test_missing_script(self):
        (self.project / "verify.sh").unlink()
        with self.assertRaisesRegex(ValueError, "missing"):
            pipeline.catalog(self.root)

    def test_invalid_calendar_date(self):
        self.make_project("2026-02-29-invalid")
        with self.assertRaises(ValueError):
            pipeline.catalog(self.root)

    def test_symlink_is_rejected(self):
        (self.project / "demo/more.html").symlink_to(self.project / "README.md")
        with self.assertRaisesRegex(ValueError, "symlink"):
            pipeline.catalog(self.root)

    def test_hidden_files_are_rejected(self):
        (self.project / "demo/.local.json").write_text("{}")
        with self.assertRaisesRegex(ValueError, "unexpected demo"):
            pipeline.catalog(self.root)

    def test_unknown_project_filter_fails(self):
        with self.assertRaisesRegex(ValueError, "unknown"):
            pipeline.verify(self.root, {"unknown"})

    def test_invalid_manifest_fails(self):
        (self.project / "project.json").write_text('{"title":"Missing fields"}')
        with self.assertRaisesRegex(ValueError, "unexpected fields"):
            pipeline.catalog(self.root)
