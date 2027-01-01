"""Deterministic server, queue and real loopback TLS checks, without audio devices."""
import concurrent.futures
from contextlib import closing
import hashlib
import io
import os
import time
import json
from pathlib import Path
import sqlite3
import ssl
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch
import uuid
import wave

import collaboration_server as server
import collaboration_client as client
from collaboration_private import unseal, seal, crypt, create_local_identity


def wav():
    f = io.BytesIO()
    with wave.open(f, "wb") as writer:
        writer.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        writer.writeframes(b"\x10\x00" * 16000)
    return f.getvalue()


def base():
    return {"version": 1, "projectId": "project", "markers": [{"id": "m", "name": "Start", "time": 1}],
            "clips": [{"id": "c", "trackId": "track", "name": "Audio", "start": 0, "duration": 1, "offset": 0, "asset": hashlib.sha256(wav()).hexdigest()}]}


def edit(target="m", expected=0, **changes):
    return {"id": uuid.uuid4().hex, "kind": "set", "target": target, "expectedVersion": expected,
            "changes": changes or {"time": 2, "name": "Changed"}}


class RoomTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.room = server.Room(self.root, "owner-secret")
        self.owner = "owner-secret"
        self.initial = self.room.create(self.owner, base(), "Owner")
        self.guest = self.room.invite(self.owner, "editor", "Guest")["token"]
    def tearDown(self):
        self.temp.cleanup()
    def test_unauthorised_and_viewer_writes_are_rejected(self):
        with self.assertRaises(server.Rejected):
            self.room.get("wrong-secret")
        self.room.revoke(self.owner, self.room.get(self.guest)["memberId"])
        viewer = self.room.invite(self.owner, "viewer", "Viewer")["token"]
        with self.assertRaises(server.Rejected):
            self.room.edit(viewer, edit())
        self.assertEqual(self.room.get(viewer)["revision"], 0)
    def test_concurrent_same_object_has_one_accepted_edit_and_explicit_conflict(self):
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            replies = list(pool.map(lambda token: self.room.edit(token, edit()), [self.owner, self.guest]))
        self.assertEqual(sum("accepted" in r for r in replies), 1)
        self.assertEqual(sum("conflict" in r for r in replies), 1)
        self.assertEqual(self.room.get(self.owner), {**self.room.get(self.guest), "memberId": self.initial["memberId"], "role": "owner", "undoOp": self.room.get(self.owner)["undoOp"]})
    def test_different_objects_accept_independent_revisions(self):
        self.room.edit(self.owner, edit())
        reply = self.room.edit(self.guest, edit("c", start=5))
        self.assertEqual(reply["snapshot"]["revision"], 2)
    def test_duplicate_receipt_is_idempotent_but_changed_payload_is_rejected(self):
        operation = edit()
        self.room.edit(self.owner, operation)
        self.assertTrue(self.room.edit(self.owner, operation)["duplicate"])
        with self.assertRaises(server.Rejected):
            self.room.edit(self.owner, {**operation, "changes": {"time": 9, "name": "Other"}})
        self.assertEqual(self.room.get(self.owner)["revision"], 1)
    def test_other_author_cannot_reuse_or_undo_an_accepted_id(self):
        operation = edit()
        self.room.edit(self.owner, operation)
        for payload in [operation, {"id": uuid.uuid4().hex, "kind": "undo", "undoId": operation["id"], "expectedVersion": 1}]:
            with self.assertRaises(server.Rejected):
                self.room.edit(self.guest, payload)
    def test_author_undo_is_an_ordered_inverse_and_cannot_erase_later_peer_edits(self):
        operation = edit()
        self.room.edit(self.owner, operation)
        peer = edit(expected=1, time=4, name="Peer")
        self.room.edit(self.guest, peer)
        failed = self.room.edit(self.owner, {"id": uuid.uuid4().hex, "kind": "undo", "undoId": operation["id"], "expectedVersion": 2})
        self.assertIn("conflict", failed)
        undone = self.room.edit(self.guest, {"id": uuid.uuid4().hex, "kind": "undo", "undoId": peer["id"], "expectedVersion": 2})
        marker = next(v for v in undone["snapshot"]["objects"] if v["value"]["id"] == "m")
        self.assertEqual(marker["value"]["time"], 2)
        self.assertEqual(undone["snapshot"]["revision"], 3)
    def test_reordered_future_edit_conflicts_without_overwriting_accepted_state(self):
        self.assertIn("conflict", self.room.edit(self.guest, edit(expected=1)))
        self.assertEqual(self.room.get(self.owner)["revision"], 0)
    def test_reopened_sqlite_retains_state_receipts_and_membership(self):
        operation = edit()
        self.room.edit(self.guest, operation)
        reopened = server.Room(self.root, self.owner)
        self.assertEqual(reopened.get(self.guest)["revision"], 1)
        self.assertTrue(reopened.edit(self.guest, operation)["duplicate"])
    def test_revocation_is_checked_before_duplicate_acknowledgement(self):
        operation = edit()
        self.room.edit(self.guest, operation)
        self.room.revoke(self.owner, self.room.get(self.guest)["memberId"])
        for fn in [lambda: self.room.get(self.guest), lambda: self.room.edit(self.guest, operation)]:
            with self.assertRaises(server.Rejected):
                fn()
    def test_member_and_operation_quotas_fail_closed(self):
        with self.assertRaises(server.Rejected):
            self.room.invite(self.owner, "editor", "Third")
        with self.room.db() as db:
            self.room.put(db, "revision", 1024)
        with self.assertRaises(server.Rejected):
            self.room.edit(self.owner, edit())
    def test_invalid_operations_do_not_enter_the_log(self):
        for payload in [edit(expected=True), edit(start=4), {**edit(), "token": "private"}, edit(time=float("nan"), name="Bad")]:
            with self.assertRaises((server.Rejected, ValueError)):
                self.room.edit(self.owner, payload)
        self.assertEqual(self.room.get(self.owner)["revision"], 0)
    def test_asset_hash_format_bounds_and_missing_state(self):
        key = base()["clips"][0]["asset"]
        self.assertEqual(self.room.get(self.guest)["media"], [])
        with self.assertRaises(server.Rejected):
            self.room.download(self.guest, key)
        with self.assertRaises(server.Rejected):
            self.room.upload(self.owner, key, b"invalid")
        self.room.upload(self.owner, key, wav())
        self.assertEqual(self.room.download(self.guest, key), wav())
        file = self.root / "assets" / (key + ".wav")
        file.write_bytes(wav()[:-1] + b"\xff")
        with self.assertRaises(server.Rejected):
            self.room.download(self.guest, key)
        file.unlink()
        self.assertFalse(self.room.get(self.guest)["media"][0]["available"])
    def test_media_quotas_and_unknown_assets_are_rejected(self):
        key = base()["clips"][0]["asset"]
        with patch.object(server, "MAX_MEDIA", 10):
            with self.assertRaises(server.Rejected):
                self.room.upload(self.owner, key, wav())
        with self.assertRaises(server.Rejected):
            self.room.upload(self.owner, hashlib.sha256(wav() + b"x").hexdigest(), wav() + b"x")
    def test_orphaned_published_media_still_counts_against_the_quota(self):
        (self.root/"assets"/("f"*64+".wav")).write_bytes(wav())
        with patch.object(server,"MAX_MEDIA",len(wav())):
            with self.assertRaises(server.Rejected):
                self.room.upload(self.owner,base()["clips"][0]["asset"],wav())
    def test_deletion_clears_room_content_and_invalidates_members(self):
        key = base()["clips"][0]["asset"]
        self.room.upload(self.owner, key, wav())
        self.room.edit(self.guest, edit())
        self.room.delete(self.owner)
        with self.assertRaises(server.Rejected) as error:
            self.room.get(self.guest)
        self.assertEqual(error.exception.status, 410)
        self.assertEqual(list((self.root / "assets").iterdir()), [])
        with closing(sqlite3.connect(self.root / "room.sqlite")) as db:
            for table in ["members", "objects", "media", "receipts"]:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0], 0)


class TLSAndQueueTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import os
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.root = Path(cls.temp.name).resolve()
        cls.host = cls.root / "hosts" / ("a" * 32)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        if os.name == "nt":
            # QA-only binary links the same Windows code as the application.
            # It is outside the runtime output and is never installed.
            helper = os.environ.get("OPENSTUDIO_WINDOWS_RUNTIME_CHECKS")
            if not helper:
                raise RuntimeError("Build openstudio_windows_runtime_checks and set OPENSTUDIO_WINDOWS_RUNTIME_CHECKS to its path.")
            cls.host.parent.mkdir()
            subprocess.run([helper, str(cls.host)], check=True, timeout=30, env={**os.environ, "PATH": ""})
            server.load_windows_identity(context, cls.host)
        else:
            # This suite owns no desktop keyring. Use opaque in-memory handles
            # for the credential service only. The native regression exercises
            # real Keychain / Secret Service credentials and child processes.
            values = {}
            def credential(data, protect=False):
                if protect:
                    handle = os.urandom(32)
                    values[handle] = bytes(data)
                    return handle
                return values[data]
            service = patch("desktop_protection.crypt", side_effect=credential)
            service.start()
            cls.addClassCleanup(service.stop)
            cls.host.mkdir(mode=0o700, parents=True)
            create_local_identity(cls.host)
            context.load_cert_chain(cls.host / "cert.pem", cls.host / "server-key.pem",
                                    password=crypt((cls.host / "password.secret").read_bytes()))
        cls.server = server.Server(("127.0.0.1", 0), context, server.Room(cls.host, "test-owner-token"))
        cls.config = {"token": "test-owner-token", "endpoint": "https://localhost:" + str(cls.server.server_port), "cert": (cls.host / "cert.pem").read_text()}
        seal(cls.host / "host.secret", cls.config)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.owner_id = "1" * 32
        client.action(cls.root, "collabCreate", {"hostId": "a" * 32, "connectionId": cls.owner_id, "base": base(), "author": "TLS Owner"})
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    @unittest.skipUnless(os.name == "nt", "Windows CNG and DPAPI")
    def test_native_identity_is_local_valid_and_recoverable(self):
        cert = self.host / "cert.pem"
        sealed = self.host / "key.dpapi"
        key = self.host / "startup-key.pem"
        original = (cert.read_bytes(), sealed.read_bytes())
        self.assertNotIn(b"PRIVATE KEY", original[1])
        self.assertTrue(crypt(original[1]).startswith(b"-----BEGIN PRIVATE KEY-----"))
        metadata = ssl._ssl._test_decode_cert(str(cert))
        self.assertEqual(metadata["subjectAltName"], (("DNS", "localhost"),))
        self.assertEqual(metadata["subject"], metadata["issuer"])
        now = time.time()
        self.assertAlmostEqual(ssl.cert_time_to_seconds(metadata["notBefore"]), now - 300, delta=120)
        self.assertAlmostEqual(ssl.cert_time_to_seconds(metadata["notAfter"]), now + 7 * 86400, delta=120)
        self.assertFalse(key.exists())
        # Reject a damaged test certificate and guarantee the staging key is
        # retired on failure as well as on successful reload.
        try:
            cert.write_bytes(b"invalid")
            with self.assertRaises(ssl.SSLError):
                server.load_windows_identity(ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER), self.host)
            self.assertFalse(key.exists())
        finally:
            cert.write_bytes(original[0])
        server.load_windows_identity(ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER), self.host)
        self.assertFalse(key.exists())
        self.assertEqual((cert.read_bytes(), sealed.read_bytes()), original)

    def test_tls_checks_hostname_and_trust_without_system_store_changes(self):
        self.assertTrue(client.request(self.config, "/snapshot")["success"])
        with self.assertRaises(ValueError):
            client.request({**self.config, "endpoint": self.config["endpoint"].replace("localhost", "127.0.0.1")}, "/snapshot")
        with self.assertRaises((ValueError, ssl.SSLError)):
            client.request({**self.config, "cert": "invalid" * 40}, "/snapshot")
        import urllib.error
        import urllib.request
        context=client.trust(self.config)
        with self.assertRaises(urllib.error.URLError):
            urllib.request.urlopen(self.config["endpoint"].replace("localhost","127.0.0.1")+"/snapshot",context=context,timeout=4)
    def test_credentials_are_sealed_and_not_exposed_to_the_frontend(self):
        file = self.root / "clients" / (self.owner_id + ".secret")
        self.assertNotIn(b"test-owner-token", file.read_bytes())
        state = client.action(self.root, "collabPoll", {"connectionId": self.owner_id})
        self.assertNotIn("test-owner-token", json.dumps(state))
    def test_corrupt_media_is_rejected_over_real_tls_after_an_initial_download(self):
        key=base()["clips"][0]["asset"]
        client.request(self.config,"/assets/"+key,wav())
        self.assertEqual(client.request(self.config,"/assets/"+key,binary=True),wav())
        file=self.host/"assets"/(key+".wav")
        file.write_bytes(wav()[:-1]+b"\xff")
        with self.assertRaises(client.Denied):
            client.request(self.config,"/assets/"+key,binary=True)
        file.write_bytes(wav())
    def test_lost_acknowledgement_replays_identical_durable_id_once(self):
        connection = self.owner_id
        file = self.root / "clients" / (connection + ".secret")
        config = unseal(file)
        operation = edit()
        config["queue"] = [operation]
        seal(file, config)
        accepted = client.request(config, "/edit", operation)
        revision = accepted["snapshot"]["revision"]
        result = client.action(self.root, "collabPoll", {"connectionId": connection})
        self.assertEqual(result["pending"], [])
        self.assertEqual(result["snapshot"]["revision"], revision)
    def test_queue_is_durable_before_an_unavailable_connection_and_survives_reopen(self):
        file = self.root / "clients" / (self.owner_id + ".secret")
        original = unseal(file)
        bad = dict(original, endpoint="https://localhost:1")
        # Bounded valid but unavailable loopback endpoint; no insecure retry.
        bad["endpoint"] = "https://localhost:65534"
        seal(file, bad)
        version = next(o["version"] for o in bad["snapshot"]["objects"] if o["value"]["id"] == "c")
        operation = edit("c", version, start=3)
        result = client.action(self.root, "collabQueue", {"connectionId": self.owner_id, "operation": operation})
        self.assertEqual(result["status"], "offline")
        self.assertEqual(unseal(file)["queue"][0]["id"], operation["id"])
        restored = unseal(file)
        restored["endpoint"] = original["endpoint"]
        seal(file, restored)
        result = client.action(self.root, "collabPoll", {"connectionId": self.owner_id})
        self.assertEqual(result["pending"], [])
    def test_invitation_join_permissions_and_explicit_discard(self):
        invite = self.root / "private.oscollab"
        client.action(self.root, "collabInvite", {"connectionId": self.owner_id, "filePath": str(invite), "role": "viewer", "author": "Viewer"})
        result = client.action(self.root, "collabJoin", {"connectionId": "2" * 32, "invitePath": str(invite)})
        self.assertEqual(result["snapshot"]["role"], "viewer")
        with self.assertRaises(ValueError):
            client.action(self.root, "collabQueue", {"connectionId": "2" * 32, "operation": edit()})


if __name__ == "__main__":
    unittest.main()
