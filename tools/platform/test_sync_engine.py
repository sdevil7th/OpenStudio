"""No account, external network, disk credentials or music required."""
import argparse
import base64
from contextlib import redirect_stdout, redirect_stderr
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock
from uuid import uuid4

import sync
from studio_sync.contract import MARKER, STATUS, RemoteFile, SyncError
from studio_sync.engine import bind, Project, listing
from studio_sync.files import LEDGER, Directory, Envelope, PREFIX, digest, parse


class Memory:
    def __init__(self):
        self.objects = {}
        self.writes = []
        self.reads = []
        self.who = "opaque account and bucket"
        self.interrupt = None

    def inspect(self):
        return self.who

    def inventory(self):
        return {n: RemoteFile(len(b), digest(b)) for n, b in self.objects.items()}

    def get(self, name, entry):
        self.reads.append(name)
        if self.inventory()[name] != entry:
            raise AssertionError("version mismatch")
        return self.objects[name]

    def put(self, name, data):
        if name in self.objects:
            raise AssertionError("overwrite")
        if not data.startswith(PREFIX):
            raise AssertionError("plaintext transfer")
        self.objects[name] = data
        self.writes.append(name)
        if self.interrupt and name.endswith(self.interrupt):
            self.interrupt = None
            raise SyncError("Lost acknowledgment.", retry=True)


def fresh_code():
    return base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("=")


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.code = fresh_code()
        self.key = Envelope(self.code)
        self.a = self.folder()
        self.b = self.folder()
        self.cloud = Memory()
        self.marker = dict(space=str(uuid4()), project="one", format="OpenStudio Sync 1")
        self.a.publish(MARKER, self.key.seal(self.marker))
        self.p = self.attach(self.a, False)
        self.first = self.commit(self.a)
        self.audio = next(n for n in self.a.inventory() if n.endswith(".oschunk"))

    def folder(self):
        root = self.root / str(uuid4())
        root.mkdir()
        return Directory(root)

    def attach(self, folder, join=True):
        return Project(folder, "google", self.key, bind(folder, self.cloud, self.key, join))

    def commit(self, folder, parent=None, shared=None, **fields):
        if not shared:
            data = self.key.seal({"arbitrary test bytes": str(uuid4())})
            payload = self.key.unpack(data)
            name = str(uuid4())
            folder.publish(name + ".oschunk", data)
            parts = [{"id": name, "hash": "pages:" + digest(payload), "bytes": len(payload)}]
        else:
            parts = parse(self.key.unpack(folder.read(shared + ".osrevision")))["parts"]
        item = dict(id=str(uuid4()), parent=parent, version=1, project="one", space=self.marker["space"],
                    title="Unpublished title", saved=1, parts=parts)
        item.update(fields)
        folder.publish(item["id"] + ".osrevision", self.key.seal(item))
        return item["id"]

    def test_bidirectional_offline_forks_and_delta(self):
        self.assertEqual(self.p.transfer(self.cloud)["uploaded"], 3)
        self.assertEqual(self.cloud.writes, [MARKER, self.audio, self.first + ".osrevision"])
        q = self.attach(self.b)
        self.assertEqual(q.transfer(self.cloud)["downloaded"], 3)
        x = self.commit(self.a, self.first, self.first)
        y = self.commit(self.b, self.first, self.first)
        self.assertEqual(self.p.transfer(self.cloud)["uploaded"], 1)
        self.assertEqual(q.transfer(self.cloud)["heads"], sorted([x, y]))
        self.assertEqual(self.p.transfer(self.cloud)["heads"], sorted([x, y]))
        for device in [self.a, self.b]:
            self.assertEqual(set(device.inventory()), set(self.cloud.objects))
            self.assertEqual(parse(self.key.unpack(device.read(STATUS)))["state"], "verified")
        self.cloud.reads.clear()
        self.assertEqual(self.attach(self.b).transfer(self.cloud)["uploaded"], 0)
        self.assertEqual(self.cloud.reads, [MARKER])  # only explicit rejoin
        self.assertNotIn(STATUS, self.cloud.objects)

    def test_interrupted_each_stage_no_duplicate(self):
        for suffix in [".osmirror", ".oschunk", ".osrevision"]:
            self.cloud.interrupt = suffix
            with self.assertRaisesRegex(SyncError, "acknowledgment"):
                self.p.transfer(self.cloud)
        self.assertEqual(self.p.transfer(self.cloud)["uploaded"], 0)
        self.assertEqual(len(self.cloud.writes), 3)

    def test_no_activation_or_cross_project_on_wrong_grant(self):
        self.p.transfer(self.cloud)
        with self.assertRaises(SyncError):
            bind(self.b, self.cloud, Envelope(fresh_code()), True)
        with self.assertRaises(SyncError):
            bind(self.a, self.cloud, self.key, False)
        self.cloud.who = "someone else"
        with self.assertRaisesRegex(SyncError, "destination"):
            self.p.transfer(self.cloud)
        self.assertFalse(self.b.inventory())

    def test_tampered_remote_can_never_publish_manifest(self):
        self.p.transfer(self.cloud)
        self.cloud.objects[self.audio] = self.cloud.objects[self.audio][:-1] + bytes([self.cloud.objects[self.audio][-1] ^ 1])
        q = self.attach(self.b)
        with self.assertRaises(SyncError):
            q.transfer(self.cloud)
        self.assertNotIn(self.first + ".osrevision", self.b.inventory())
        with self.assertRaisesRegex(SyncError, "Conflicting ciphertext"):
            self.p.transfer(self.cloud)

    def test_changed_page_during_upload_cannot_be_pinned_in_the_ledger(self):
        original = self.cloud.put
        def change(n, data):
            original(n, data)
            if n == self.audio:
                self.a.path(n).write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        self.cloud.put = change
        with self.assertRaisesRegex(SyncError, "changed during upload"):
            self.p.transfer(self.cloud)
        self.assertFalse(any(k.endswith(".osrevision") for k in self.cloud.objects))
        with self.assertRaisesRegex(SyncError, "Conflicting"):
            self.p.transfer(self.cloud)

    def test_orphan_placeholders_do_not_block_verified_edits(self):
        for suffix in (".osrevision", ".oschunk"):
            (self.a.root / (str(uuid4()) + suffix)).touch()
        self.assertEqual(self.p.transfer(self.cloud)["uploaded"], 3)
        self.assertEqual(len(self.cloud.objects), 3)

    def test_large_manifest_population_has_bounded_listing_cost(self):
        tip = self.first
        for _ in range(80):
            tip = self.commit(self.a, tip, self.first)
        base = self.cloud.inventory
        listing_calls = []
        def inventory():
            listing_calls.append(True)
            return base()
        self.cloud.inventory = inventory
        self.cloud.get = lambda n, row:self.cloud.objects[n]
        self.assertEqual(self.p.transfer(self.cloud)["heads"], [tip])
        self.assertLessEqual(len(listing_calls), 5)

    def test_corrupt_readback_no_revision(self):
        get = self.cloud.get
        def corrupt(n, row):
            b = get(n, row)
            return b if n != self.audio else b[:-1] + bytes([b[-1] ^ 1])
        self.cloud.get = corrupt
        with self.assertRaisesRegex(SyncError, "readback"):
            self.p.transfer(self.cloud)
        self.assertEqual(self.cloud.writes, [MARKER, self.audio])

    def test_restart_without_verified_ledger_cannot_restore_remote_deletion(self):
        self.p.transfer(self.cloud)
        del self.cloud.objects[self.audio]
        self.cloud.writes.clear()
        self.a.path(LEDGER).unlink()
        restarted = Project(self.a, "google", self.key, self.p.binding)
        with self.assertRaisesRegex(SyncError, "Missing local sync record"):
            restarted.transfer(self.cloud)
        with self.assertRaisesRegex(SyncError, "Missing local sync record"):
            self.attach(self.a)
        self.assertEqual(self.cloud.writes, [])
        self.assertNotIn(self.audio, self.cloud.objects)

    def test_replacement_ledger_for_different_destination_cannot_reset_history(self):
        self.p.transfer(self.cloud)
        data = parse(self.key.unpack(self.a.read(LEDGER)))
        self.a.publish(LEDGER, self.key.seal(dict(data, identity="different", objects={})))
        del self.cloud.objects[self.first + ".osrevision"]
        self.cloud.writes.clear()
        with self.assertRaisesRegex(SyncError, "sync record changed"):
            self.p.transfer(self.cloud)
        with self.assertRaisesRegex(SyncError, "different project or destination"):
            self.attach(self.a)
        self.assertEqual(self.cloud.writes, [])

    def test_verified_deletion_never_propagates_or_resurrects(self):
        self.p.transfer(self.cloud)
        del self.cloud.objects[self.audio]
        with self.assertRaisesRegex(SyncError, "disappeared"):
            self.p.transfer(self.cloud)
        self.assertNotIn(self.audio, self.cloud.objects)
        self.assertIn(self.audio, self.a.inventory())

    def test_private_strays_invalid_names_symlinks_and_paths(self):
        for name in ["foo.wav", str(uuid4()) + ".oschunk"]:
            (self.a.root / name).write_bytes(b"private" * 100)
        self.p.transfer(self.cloud)
        self.assertEqual(len(self.cloud.objects), 3)
        self.cloud.objects["../escape"] = bytes(100)
        with self.assertRaises(SyncError):
            listing(self.cloud)
        with self.assertRaises(SyncError):
            self.a.publish("../escape", b"x")
        if os.name != "nt":
            (self.a.root / (str(uuid4()) + ".osrevision")).symlink_to(self.a.root / "foo.wav")
            with self.assertRaises(SyncError):
                self.a.inventory()

    def test_malformed_graph_and_page_hash_do_not_publish(self):
        self.commit(self.a, str(uuid4()))
        with self.assertRaisesRegex(SyncError, "parent"):
            self.p.transfer(self.cloud)
        self.assertFalse(self.cloud.writes)

    def test_cycle(self):
        child = str(uuid4())
        self.commit(self.a, child, id=child)
        with self.assertRaisesRegex(SyncError, "cycle"):
            self.p.transfer(self.cloud)
        self.assertFalse(self.cloud.writes)

    def test_offline_retry_on_restart_and_pause_at_quota(self):
        full = SyncError("Full account")
        with patch.object(self.cloud, "put", side_effect=full):
            with self.assertRaisesRegex(SyncError, "Full account"):
                sync.watch(self.p, self.cloud, True, 60)
        self.assertEqual(parse(self.key.unpack(self.a.read(STATUS)))["state"], "paused")
        self.cloud.interrupt = ".osrevision"
        with patch.object(sync.time, "sleep") as sleep, patch.object(sync, "wait", side_effect=KeyboardInterrupt):
            with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()), self.assertRaises(KeyboardInterrupt):
                sync.watch(self.p, self.cloud, False, 60)
            self.assertGreaterEqual(sleep.call_args.args[0], 5)
        self.assertEqual(parse(self.key.unpack(self.a.read(STATUS)))["state"], "stopped")
        self.assertEqual(self.p.transfer(self.cloud)["uploaded"], 0)

    def test_cli_setup_join_resume_disconnect_never_prints_recovery_code(self):
        adapter = Mock()
        adapter.connect.return_value = self.cloud
        args = argparse.Namespace(provider="google", interval=61, once=True, folder=self.a.root,
                                  setup=True, adapter=adapter, disconnect=False, join=False)
        records = {}
        log = io.StringIO()
        with patch.object(sync.vault, "get", side_effect=lambda s,p:records.get((s,p))), \
             patch.object(sync.vault, "put", side_effect=lambda s,p,r:records.update({(s,p):r})), \
             patch.object(sync.vault, "remove", side_effect=lambda s,p:records.pop((s,p),None)), \
             patch.object(sync, "code_prompt", return_value=self.code), redirect_stdout(log), redirect_stderr(log):
            sync.run(args)
            args.setup = False
            sync.run(args)
            args.provider = "huggingface"
            with self.assertRaises(SyncError):
                sync.run(args)
            args.provider = "google"
            args.folder = self.b.root
            args.setup = args.join = True
            sync.run(args)
            self.assertEqual(self.a.inventory(), self.b.inventory())
            args.setup = args.join = False
            args.disconnect = True
            sync.run(args)
            self.assertEqual(len(records), 1)
            self.assertEqual(parse(self.key.unpack(self.b.read(STATUS)))["state"], "disconnected")
            args.disconnect = False
            with self.assertRaisesRegex(SyncError, "not connected"):
                sync.run(args)
        self.assertNotIn(self.code, log.getvalue())
        self.assertNotIn("Unpublished title", log.getvalue())

    def test_one_writer_and_no_partial_local_replacement(self):
        with self.a.lock(), self.assertRaises(SyncError), self.a.lock():
            self.fail("second writer obtained the same lock")
        before = self.a.read(MARKER)
        with self.assertRaises(SyncError):
            self.a.publish(MARKER, b"wrong")
        self.assertEqual(before, self.a.read(MARKER))

    def test_foreign_ledger_prevents_transfer(self):
        self.p.transfer(self.cloud)
        self.a.path(STATUS).write_bytes(self.key.seal(dict(version=1, space="foreign")))
        with self.assertRaises(SyncError):
            Project(self.a, "google", self.key, self.p.binding)


if __name__ == "__main__":
    unittest.main()
