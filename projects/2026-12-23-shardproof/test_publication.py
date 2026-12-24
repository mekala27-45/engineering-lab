"""Exercise the filesystem protocol using isolated temporary generations."""

import errno
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import checkpoint
from checkpoint import CheckpointError, PublicationUncertainError, load_checkpoint, save_checkpoint
from trainer import Config, initial_state


class PublicationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="shardproof-publish-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.state = initial_state()

    def test_existing_name_is_never_replaced_at_publication(self):
        rename = checkpoint._rename_noreplace
        for kind in ("directory", "file", "symlink"):
            with self.subTest(kind=kind):
                target = self.root / kind
                original_inode = []

                def create_collision(staging, destination):
                    if kind == "directory":
                        destination.mkdir()
                    elif kind == "file":
                        destination.write_text("keep")
                    else:
                        destination.symlink_to("missing-target")
                    original_inode.append(destination.lstat().st_ino)
                    rename(staging, destination)

                with patch("checkpoint._rename_noreplace", side_effect=create_collision):
                    with self.assertRaisesRegex(CheckpointError, "already exists"):
                        save_checkpoint(target, self.state)
                self.assertEqual(target.lstat().st_ino, original_inode[0])
                if kind == "directory":
                    self.assertEqual(list(target.iterdir()), [])
                elif kind == "file":
                    self.assertEqual(target.read_text(), "keep")
                else:
                    self.assertEqual(os.readlink(target), "missing-target")

    def test_real_syncs_surround_atomic_publication(self):
        events = []
        actual_sync = os.fsync
        actual_rename = checkpoint._rename_noreplace
        target = self.root / "step-000"

        def record_sync(fd):
            events.append(Path(os.readlink(f"/proc/self/fd/{fd}")).name)
            actual_sync(fd)

        def record_rename(staging, destination):
            self.assertFalse(destination.exists())
            self.assertEqual(events[-1], staging.name)
            events.append("rename")
            actual_rename(staging, destination)

        with patch("checkpoint.os.fsync", side_effect=record_sync), patch(
            "checkpoint._rename_noreplace", side_effect=record_rename
        ):
            save_checkpoint(target, self.state, 3)
        self.assertEqual(events[:5], ["rank-000.json", "rank-001.json", "rank-002.json",
                                      "trainer.json", "manifest.json"])
        self.assertTrue(events[5].startswith(".partial-"))
        self.assertEqual(events[6:], ["rename", self.root.name])
        self.assertEqual(load_checkpoint(target), self.state)

    def test_nested_parent_entries_are_synced(self):
        target = self.root / "a" / "b" / "step-000"
        actual = checkpoint._sync_directory
        with patch("checkpoint._sync_directory", wraps=actual) as sync:
            save_checkpoint(target, self.state)
        paths = [call.args[0] for call in sync.call_args_list]
        self.assertEqual(paths[:2], [self.root, self.root / "a"])
        self.assertTrue(paths[2].name.startswith(".partial-"))
        self.assertEqual(paths[3:], [target.parent])
        self.assertEqual(load_checkpoint(target), self.state)

    def test_every_prepublication_sync_failure_leaves_no_generation(self):
        actual = os.fsync
        for boundary in range(1, 7):
            with self.subTest(boundary=boundary):
                target = self.root / f"failure-{boundary}"
                calls = 0

                def fail_at_boundary(fd):
                    nonlocal calls
                    calls += 1
                    if calls == boundary:
                        raise OSError(errno.EIO, "injected sync failure")
                    actual(fd)

                with patch("checkpoint.os.fsync", side_effect=fail_at_boundary):
                    with self.assertRaises(OSError):
                        save_checkpoint(target, self.state)
                self.assertEqual(calls, boundary)
                self.assertFalse(target.exists())
        partials = list(self.root.glob(".partial-*"))
        self.assertEqual(len(partials), 6)
        for partial in partials:
            with self.assertRaises(CheckpointError):
                load_checkpoint(partial)

    def test_postpublication_sync_failure_is_distinct_and_keeps_data(self):
        target = self.root / "uncertain"
        actual = checkpoint._sync_directory

        def fail_parent(path):
            if path == self.root:
                raise OSError(errno.EIO, "injected parent sync failure")
            actual(path)

        with patch("checkpoint._sync_directory", side_effect=fail_parent):
            with self.assertRaisesRegex(PublicationUncertainError, "generation visible"):
                save_checkpoint(target, self.state)
        self.assertEqual(load_checkpoint(target), self.state)
        before = {path.name: path.read_bytes() for path in target.iterdir()}
        with self.assertRaisesRegex(CheckpointError, "already exists"):
            save_checkpoint(target, initial_state(Config(seed=2)))
        self.assertEqual(before, {path.name: path.read_bytes() for path in target.iterdir()})

    def test_process_exit_after_rename_leaves_complete_visible_generation(self):
        target = self.root / "exit-after-rename"
        code = """import os, sys
from pathlib import Path
import checkpoint
from trainer import initial_state
sync = checkpoint._sync_directory
destination = Path(sys.argv[1])
def stop_after_publish(path):
    if path == destination.parent:
        os._exit(74)
    sync(path)
checkpoint._sync_directory = stop_after_publish
checkpoint.save_checkpoint(destination, initial_state())
"""
        child = subprocess.run([sys.executable, "-c", code, str(target)],
                               cwd=Path(__file__).resolve().parent, timeout=15)
        self.assertEqual(child.returncode, 74)
        self.assertEqual(load_checkpoint(target), self.state)
        self.assertEqual(list(self.root.glob(".partial-*")), [])

    def test_two_independent_writers_have_one_winner(self):
        # Both children pause only after the full staging generation is synced.
        # They then race through the real kernel no-replace operation.
        code = """import sys, time
from pathlib import Path
import checkpoint
from trainer import Config, initial_state
target, ready, gate = map(Path, sys.argv[1:4])
seed = int(sys.argv[4])
rename = checkpoint._rename_noreplace
def rendezvous(staging, destination):
    ready.touch()
    deadline = time.monotonic() + 10
    while not gate.exists():
        if time.monotonic() > deadline:
            raise TimeoutError('publication rendezvous')
        time.sleep(0.005)
    rename(staging, destination)
checkpoint._rename_noreplace = rendezvous
try:
    checkpoint.save_checkpoint(target, initial_state(Config(seed=seed)), 3)
except checkpoint.CheckpointError as error:
    if str(error) != 'checkpoint generation already exists':
        raise
    sys.exit(9)
"""
        # Run the race three times; the winner is intentionally unspecified.
        for trial in range(3):
            root = self.root / str(trial)
            root.mkdir()
            target, gate = root / "generation", root / "gate"
            ready = [root / "ready-1", root / "ready-2"]
            children = [subprocess.Popen([sys.executable, "-c", code, str(target), str(path), str(gate),
                                          str(i + 1)], cwd=Path(__file__).resolve().parent,
                                         stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                        for i, path in enumerate(ready)]
            try:
                deadline = time.monotonic() + 10
                while not all(path.exists() for path in ready):
                    for child in children:
                        if child.poll() is not None:
                            self.fail(f"child exited early: {child.communicate()!r}")
                    if time.monotonic() > deadline:
                        self.fail("children did not reach the publication boundary")
                    time.sleep(0.005)
                self.assertFalse(target.exists())
                gate.touch()
                outputs = [child.communicate(timeout=10) for child in children]
                codes = [child.returncode for child in children]
                self.assertEqual(sorted(codes), [0, 9], outputs)
                self.assertEqual(load_checkpoint(target), initial_state(Config(seed=codes.index(0) + 1)))
                stages = list(root.glob(".partial-*"))
                self.assertEqual(len(stages), 1)
                with self.assertRaises(CheckpointError):
                    load_checkpoint(stages[0])
            finally:
                for child in children:
                    if child.poll() is None:
                        child.kill()
                    child.communicate(timeout=5)

    def test_unsupported_rename_never_uses_replacing_fallback(self):
        # Test the actual errno-handling branch without assuming unsupported
        # filesystems are available on a hosted runner.
        target = self.root / "unsupported"

        class Unsupported:
            def __call__(self, *_):
                import ctypes
                ctypes.set_errno(errno.EOPNOTSUPP)
                return -1

        class Library:
            renameat2 = Unsupported()

        with patch("checkpoint.ctypes.CDLL", return_value=Library()), patch("checkpoint.os.replace") as replace:
            with self.assertRaisesRegex(CheckpointError, "does not support"):
                save_checkpoint(target, self.state)
            replace.assert_not_called()
        self.assertFalse(target.exists())


if __name__ == "__main__":
    unittest.main()
