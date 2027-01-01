"""Accelerated account lifecycle checks. No live credentials, clock changes or external I/O."""
from copy import copy
import io
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import test_sync_drive as google
import test_sync_engine as fixtures
import test_sync_huggingface as hub
from studio_sync import drive, engine, huggingface
from studio_sync.contract import MARKER, STATUS, SyncError
from studio_sync.files import digest, parse


class Continuity(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch("socket.socket.connect", side_effect=AssertionError("Unexpected network access")))
        self.seconds = 0
        clock = SimpleNamespace(monotonic=lambda: self.seconds, time=lambda: 1800000000 + self.seconds)
        for module in (drive, huggingface, engine):
            self.enterContext(patch.object(module, "time", clock))
        self.source = fixtures.Tests()
        self.addCleanup(self.source.doCleanups)
        self.source.setUp()

    def exchange(self, service, first, second, reopen, interrupt):
        # Two independent project folders. Share the source fixture's encrypted
        # bytes only, not its original transfer record or binding.
        fixture = self.source
        key = fixture.key
        a, b = fixture.folder(), fixture.folder()
        for name in fixture.a.inventory():
            a.publish(name, fixture.a.read(name))
        writer = engine.Project(a, service, key, engine.bind(a, first, key, False))
        self.assertEqual(writer.transfer(first)["uploaded"], 3)
        other = second()
        reader = engine.Project(b, service, key, engine.bind(b, other, key, True))
        self.assertEqual(reader.transfer(other)["downloaded"], 3)
        projects = [writer, reader]
        remotes = [first, other]
        base = fixture.first
        for tick in range(1, 15):
            self.seconds = tick * 12 * 3600
            sending = tick % 2
            receiving = 1 - sending
            if tick == 7:
                # Both applications restart using stored grants after idle sleep.
                remotes = list(reopen())
                projects = [engine.Project(job.folder, service, key, job.binding) for job in projects]
            job = projects[sending]
            current = fixture.commit(job.folder, base, fixture.first, saved=self.seconds * 1000)
            if tick == 10:
                with interrupt(), self.assertRaises(SyncError):
                    job.transfer(remotes[sending])
                self.assertNotIn(current + ".osrevision", projects[receiving].folder.inventory())
            self.assertEqual(job.transfer(remotes[sending])["uploaded"], 1)
            self.assertEqual(projects[receiving].transfer(remotes[receiving])["downloaded"], 1)
            for local in (a, b):
                receipt = parse(key.unpack(local.read(STATUS)))
                self.assertEqual(receipt["heads"], [current])
                self.assertEqual(receipt["time"], (1800000000 + self.seconds) * 1000)
                self.assertEqual(receipt["state"], "verified")
            base = current
        self.assertEqual(a.inventory(), b.inventory())
        self.assertEqual(len(a.inventory()), 17)
        self.assertIn(MARKER, a.inventory())
        for name in a.inventory():
            self.assertEqual(a.read(name), b.read(name))

    def test_drive_refresh_after_idle(self):
        test = google.DriveTest()
        self.addCleanup(test.doCleanups)
        test.setUp()
        profile = "db" * 16
        join = copy(test.args)
        join.join, join.drive_id = True, "app_0"
        self.exchange("google", test.ready(), lambda: drive.connect(join, profile, setup=True),
                      lambda: (test.reconnect(), drive.connect(test.saved_args, profile, setup=False)),
                      lambda: patch.object(test.fixture, "owner", "changed"))
        self.assertEqual(test.fixture.tokens.count("authorization_code"), 2)
        self.assertGreaterEqual(test.fixture.tokens.count("refresh_token"), 28)
        self.assertEqual(len(test.fixture.data), 17)

    def test_hub_grant_recheck_after_idle(self):
        test = hub.Contract()
        self.addCleanup(test.doCleanups)
        test.setUp()
        blobs = {}

        def store(**params):
            key = params["Key"]
            self.assertNotIn(key, blobs)
            self.assertEqual(params["IfNoneMatch"], "*")
            blobs[key] = params["Body"]
            return {"ETag": digest(blobs[key])}

        def read(**params):
            value = blobs[params["Key"]]
            return {"Body": io.BytesIO(value), "ETag": digest(value), "ContentLength": len(value)}

        def fresh():
            return huggingface.HuggingFace(**hub.TEST)

        test.s3.put_object.side_effect = store
        test.s3.get_object.side_effect = read
        test.s3.list_objects_v2.side_effect = lambda **_: hub.listing(*(
            hub.row(key[len(huggingface.PREFIX):], len(data), digest(data)) for key, data in blobs.items()))
        self.exchange("huggingface", test.remote, fresh, lambda: (fresh(), fresh()),
                      lambda: patch.dict(test.user, {"canPay": True}))
        self.assertEqual(len(blobs), 17)
        self.assertGreaterEqual(test.metadata.call_count, 56)
