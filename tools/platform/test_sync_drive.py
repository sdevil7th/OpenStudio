"""Drive adapter tests with a local OAuth callback and a synthetic Google HTTP transport."""
import argparse
from contextlib import closing
from copy import deepcopy
from email.parser import BytesParser
from email.policy import default
import hashlib
from http.client import HTTPConnection
from io import BytesIO, StringIO
import json
from pathlib import Path
import tempfile
import secrets
from threading import Thread
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

import requests

from studio_sync import drive as d
from studio_sync.contract import MARKER, MAX_FILE, SyncError

CLIENT = dict(client_id="test.apps.googleusercontent.com", client_secret="local-test-only")
CHUNK = "02345678-1111-2222-3333-444444444444.oschunk"
FIRST = "01345678-1111-2222-3333-444444444444.oschunk"
DATA = b"OSPRIV01" + bytes(range(128))
PROFILE = "ce" * 16


def reply(payload, status=200, **headers):
    content = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
    item = requests.Response()
    item.status_code = status
    item.raw = BytesIO(content)
    item.headers.update(headers)
    return item


class Fixture:
    """Accept a genuine prepared request, without contacting Google."""
    def __init__(self):
        self.files = {}
        self.data = {}
        self.ids = []
        self.owner = "123456"
        self.remaining = 5 * MAX_FILE
        self.next_error = None
        self.revoked = False
        self.tokens = []
        self.lost = None

    def create(self, meta, body):
        if meta["id"] in self.files:
            return reply({}, 409)
        obj = dict(meta, ownedByMe=True, shared=False, trashed=False, version="1", isAppAuthorized=True,
                   capabilities=dict(canEdit=True, canAddChildren=True, canDownload=True))
        if body is not None:
            obj.update(size=str(len(body)), sha256Checksum=hashlib.sha256(body).hexdigest())
            self.data[obj["id"]] = body
        self.files[obj["id"]] = obj
        return reply(obj)

    def send(self, request, **options):
        url = urlsplit(request.url)
        params = {k: v[0] for k, v in parse_qs(url.query).items()}
        assert options["stream"] and options["timeout"] and options["verify"] is True
        assert request.method in ("GET", "POST")
        if self.next_error is not None:
            result, self.next_error = self.next_error, None
            return result
        if request.url in (d.TOKEN, d.REVOKE):
            assert "Authorization" not in request.headers
            form = {k: v[0] for k, v in parse_qs(request.body).items()}
            if request.url == d.REVOKE:
                assert form == {"token": "stored"}
                self.revoked = True
                return reply({})
            assert form["client_id"] == CLIENT["client_id"]
            self.tokens.append(form["grant_type"])
            grant = dict(access_token="for-test", token_type="Bearer", expires_in=3600, scope=d.SCOPE)
            if form["grant_type"] == "authorization_code":
                assert form["code"] == "approved" and len(form["code_verifier"]) == 128
                assert form["redirect_uri"].startswith("http://127.0.0.1:")
                grant["refresh_token"] = "stored"
            else:
                assert form["refresh_token"] == "stored"
            return reply(grant)
        assert url.scheme == "https" and url.netloc == "www.googleapis.com"
        assert request.headers["Authorization"] == "Bearer for-test"
        if url.path == "/drive/v3/about":
            return reply(dict(user={"permissionId": self.owner, "me": True},
                              storageQuota={"limit": str(self.remaining + 70), "usage": "70"}))
        if url.path == "/drive/v3/files/generateIds":
            self.ids.append("app_" + str(len(self.ids)))
            return reply(dict(ids=self.ids[-1:]))
        if url.path == "/upload/drive/v3/files":
            assert params["uploadType"] == "multipart"
            content = b"Content-Type: " + request.headers["Content-Type"].encode() + b"\r\n\r\n" + request.body
            parts = list(BytesParser(policy=default).parsebytes(content).iter_parts())
            assert len(parts) == 2 and parts[1].get_content_type() == d.MEDIA
            meta = json.loads(parts[0].get_payload(decode=True))
            if self.lost == "before":
                self.lost = None
                raise requests.Timeout
            result = self.create(meta, parts[1].get_payload(decode=True))
            if self.lost == "after":
                self.lost = None
                raise requests.Timeout
            return result
        if url.path == "/drive/v3/files":
            if request.method == "POST":
                return self.create(json.loads(request.body), None)
            assert params["q"].startswith("'app_0' in parents and trashed = false")
            files = [f for f in self.files.values() if f["mimeType"] != d.FOLDER]
            if " and name = " in params["q"]:
                files = [f for f in files if f["name"] == params["q"].split("'")[-2]]
            # Force multiple pages.
            offset = int(params.get("pageToken", "0"))
            result = {"files": files[offset:offset+1]}
            if len(files) > offset + 1:
                result["nextPageToken"] = str(offset+1)
            return reply(result)
        assert url.path.startswith("/drive/v3/files/")
        file_id = url.path.split("/")[-1]
        if file_id not in self.files:
            return reply({}, 404)
        if params.get("alt") == "media":
            return reply(self.data[file_id])
        return reply(self.files[file_id])


class DriveTest(unittest.TestCase):
    def setUp(self):
        self.fixture = Fixture()
        self.store = {}
        self.enterContext(patch.object(d.vault, "get", side_effect=lambda s, p: self.store.get((s, p))))
        self.enterContext(patch.object(d.vault, "put", side_effect=lambda s, p, v: self.store.update({(s, p): v})))
        self.enterContext(patch.object(d.vault, "remove", side_effect=lambda s, p: self.store.pop((s, p), None)))
        self.enterContext(patch.object(requests.adapters.HTTPAdapter, "send", side_effect=self.fixture.send))
        self.enterContext(patch("sys.stdout", new=StringIO()))
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.client_json = Path(folder) / "desktop.json"
        self.client_json.write_text(json.dumps({"installed": dict(CLIENT, token_uri="http://invalid",
                                                                   auth_uri="http://invalid")}))
        parser = argparse.ArgumentParser()
        d.configure(parser)
        self.args = parser.parse_args(["--standard-tier", "--primary-workspace", "--client-json", str(self.client_json)])
        self.args.join = False
        self.saved_args = parser.parse_args([])
        self.saved_args.join = False
        self.enterContext(patch.object(d, "_authorize", side_effect=lambda client: dict(
            client, grant_type="authorization_code", code="approved", code_verifier="x"*128,
            redirect_uri="http://127.0.0.1:12345/")))

    def ready(self):
        return d.connect(self.args, PROFILE, setup=True)

    def reconnect(self):
        return d.connect(self.saved_args, PROFILE, setup=False)

    def test_cli_round_trip_two_independent_directories(self):
        import sync
        from studio_sync.files import Envelope, digest, encode, STATUS
        code = secrets.token_urlsafe(32)
        key = Envelope(code)
        self.enterContext(patch.object(sync, "code_prompt", return_value=code))
        first, second = (self.client_json.parent / name for name in ("first", "second"))
        first.mkdir()
        second.mkdir()
        identity = {"space": "01111111-1111-2222-3333-444444444444", "project": "private-session"}
        page = {"sample": 1}
        encrypted = key.seal(page)
        part = {"id": CHUNK.split(".")[0], "bytes": len(encode(page)), "hash": "pages:" + digest(encode(page))}
        root = dict(identity, version=1, id="12345678-1111-2222-3333-444444444444", parent=None,
                    title="private-name", saved=1, parts=[part])
        child = dict(root, id="22345678-1111-2222-3333-444444444444", parent=root["id"], saved=2)
        (first / MARKER).write_bytes(key.seal(dict(identity, format="OpenStudio Sync 1")))
        (first / CHUNK).write_bytes(encrypted)
        (first / (root["id"] + ".osrevision")).write_bytes(key.seal(root))

        def run(folder, *args):
            sync.run(sync.parser().parse_args(["google", "--folder", str(folder), "--once", *args]))

        flags = ["--setup", "--client-json", str(self.client_json), "--standard-tier", "--primary-workspace"]
        run(first, *flags)
        run(second, *flags, "--join", "--drive-id", "app_0")
        self.assertEqual((second / CHUNK).read_bytes(), encrypted)
        filename = child["id"] + ".osrevision"
        (second / filename).write_bytes(key.seal(child))
        run(second)
        run(first)
        self.assertEqual((first / filename).read_bytes(), (second / filename).read_bytes())
        self.assertEqual(json.loads(key.unpack((first / STATUS).read_bytes()))["state"], "verified")
        self.assertEqual(len(self.fixture.data), 4)
        self.assertFalse(any(b"private-name" in payload for payload in self.fixture.data.values()))
        run(first, "--disconnect")
        self.assertTrue((first / filename).exists())
        self.assertEqual(len(self.fixture.data), 4)

    def test_setup_reopen_refresh_join_revoke(self):
        with self.assertRaisesRegex(SyncError, "setup"):
            self.reconnect()
        drive = self.ready()
        self.assertEqual(drive.inspect(), "google:123456:app_0")
        self.assertNotIn("for-test", self.store["google", PROFILE])
        drive.deadline = 0
        drive.inspect()
        self.assertEqual(self.fixture.tokens[-1], "refresh_token")
        drive.put(MARKER, DATA)
        drive.put(CHUNK, DATA + b"\r\n")
        other = self.reconnect()
        self.assertEqual(other.inspect(), drive.inspect())
        objects = other.inventory()
        self.assertEqual(set(objects), {CHUNK, MARKER})
        self.assertEqual(other.get(CHUNK, objects[CHUNK]), DATA + b"\r\n")
        self.args.join = True
        self.args.drive_id = drive.folder
        second = d.connect(self.args, "ab"*16, setup=True)
        self.assertEqual(second.inventory(), objects)
        self.assertEqual(len(self.fixture.ids), 3)
        d.disconnect(self.saved_args, PROFILE)
        self.assertFalse(self.fixture.revoked)
        self.assertNotIn(("google", PROFILE), self.store)
        self.saved_args.revoke_google = True
        d.disconnect(self.saved_args, "ab"*16)
        self.assertTrue(self.fixture.revoked)
        self.assertEqual(self.store, {})

    def test_stopped_or_uncertain_writes_reuse_ids_and_handle_reordering(self):
        drive = self.ready()
        drive.inventory()
        self.fixture.lost = "before"
        with self.assertRaises(SyncError) as failed:
            drive.put(CHUNK, DATA)
        self.assertTrue(failed.exception.retry)
        recovered = self.reconnect()
        self.assertFalse(recovered.inventory())
        recovered.put(FIRST, DATA)
        self.fixture.lost = "after"
        with self.assertRaises(SyncError):
            recovered.put(CHUNK, DATA)
        self.assertEqual(len(self.fixture.ids), 3)
        resumed = self.reconnect()
        items = resumed.inventory()
        self.assertEqual(resumed.get(CHUNK, items[CHUNK]), DATA)
        self.assertFalse(resumed.config["pending"])
        with self.assertRaises(SyncError):
            resumed.put(CHUNK, DATA)
        self.assertEqual(len(self.fixture.ids), 3)

    def test_upload_receipt_survives_an_initially_stale_listing(self):
        drive = self.ready()
        drive.inventory()
        with patch.object(drive, "_list", return_value={}):
            with self.assertRaisesRegex(SyncError, "index") as failure:
                drive.put(CHUNK, DATA)
        self.assertTrue(failure.exception.retry)
        resumed = self.reconnect()
        self.assertIn(CHUNK, resumed.config["pending"])
        self.assertIn(CHUNK, resumed.inventory())
        self.assertFalse(resumed.config["pending"])
        self.assertEqual(len(self.fixture.ids), 2)

    def test_access_flags_account_change_and_trash(self):
        drive = self.ready()
        folder = self.fixture.files[drive.folder]
        for field, bad in [("shared", True), ("trashed", True), ("ownedByMe", False), ("isAppAuthorized", False),
                           ("capabilities", {}), ("appProperties", {}), ("driveId", "team")]:
            with self.subTest(field=field):
                old = folder.copy()
                folder[field] = bad
                with self.assertRaises(SyncError):
                    drive.put(CHUNK, DATA)
                self.fixture.files[drive.folder] = folder = old
        self.fixture.owner = "other"
        with self.assertRaisesRegex(SyncError, "account changed"):
            self.reconnect().inventory()
        self.assertEqual(len(self.fixture.ids), 1)

    def test_quota_and_no_backup_or_cross_project_access(self):
        self.args.primary_workspace = False
        with self.assertRaisesRegex(SyncError, "primary-workspace"):
            self.ready()
        self.args.primary_workspace = True
        self.args.standard_tier = False
        with self.assertRaisesRegex(SyncError, "standard-tier"):
            self.ready()
        self.args.standard_tier = True
        self.fixture.remaining = 1
        drive = self.ready()
        with self.assertRaisesRegex(SyncError, "full"):
            drive.put(CHUNK, DATA)
        for name in ("../elsewhere", "other-file", "' or trashed = false"):
            with self.assertRaises(SyncError):
                drive.put(name, DATA)
        self.assertEqual(len(self.fixture.ids), 1)
        self.args.drive_id = "other"
        self.args.join = True
        with self.assertRaisesRegex(SyncError, "missing"):
            d.connect(self.args, "2a"*16, setup=True)
        self.assertNotIn(("google", "2a"*16), self.store)

    def test_changed_revision_corruption_limits_and_duplicate_names(self):
        drive = self.ready()
        drive.put(CHUNK, DATA)
        item = drive.inventory()[CHUNK]
        file_id = item.version.split(":")[0]
        self.fixture.data[file_id] = bytes(len(DATA))
        with self.assertRaisesRegex(SyncError, "verification"):
            drive.get(CHUNK, item)
        self.fixture.data[file_id] = DATA + b"x"
        with self.assertRaisesRegex(SyncError, "limit"):
            drive.get(CHUNK, item)
        self.fixture.files[file_id]["version"] = "2"
        with self.assertRaisesRegex(SyncError, "changed"):
            drive.get(CHUNK, item)
        self.fixture.files["second"] = dict(deepcopy(self.fixture.files[file_id]), id="second")
        with self.assertRaisesRegex(SyncError, "duplicate"):
            drive.inventory()
        with self.assertRaisesRegex(SyncError, "size"):
            drive.put(FIRST, bytes(MAX_FILE+1))

    def test_no_silent_recreation(self):
        drive = self.ready()
        del self.fixture.files[drive.folder]
        with self.assertRaisesRegex(SyncError, "missing"):
            self.reconnect().inspect()
        with self.assertRaisesRegex(SyncError, "already connected"):
            self.ready()
        self.assertEqual(len(self.fixture.ids), 1)

    def test_no_redirect_and_safe_retry_messages(self):
        drive = self.ready()
        self.fixture.next_error = reply({}, 307, Location="https://invalid/")
        with self.assertRaisesRegex(SyncError, "redirect"):
            drive.inspect()
        self.fixture.next_error = reply({"error": "untrusted server text"}, 429, **{"Retry-After":"30"})
        with self.assertRaises(SyncError) as failed:
            drive.inspect()
        self.assertTrue(failed.exception.retry)
        self.assertEqual(failed.exception.delay, 30)
        self.assertNotIn("untrusted", str(failed.exception))
        self.fixture.next_error = reply({"error": {"errors": [{"reason": "storageQuotaExceeded"}]}}, 403)
        with self.assertRaisesRegex(SyncError, "full"):
            drive.inspect()
        self.fixture.next_error = reply({}, 401)
        self.assertEqual(drive.inspect(), "google:123456:app_0")
        self.assertEqual(self.fixture.tokens[-1], "refresh_token")
        self.fixture.next_error = reply({"error":"invalid_grant"}, 400)
        with self.assertRaisesRegex(SyncError, "sign-in"):
            self.reconnect().inspect()


class OAuthTest(unittest.TestCase):
    def test_real_loopback_receiver_rejects_bad_state_before_accepting_one_code(self):
        jobs, replies, captured = [], [], []
        def callback(redirect, state):
            with closing(HTTPConnection(redirect.hostname, redirect.port, timeout=5)) as connection:
                for value in ("wrong", state):
                    query = urlencode({"code":"approved", "state":value})
                    connection.request("GET", "/?" + query)
                    response = connection.getresponse()
                    replies.append((response.status, response.read()))
        def open_test(url, new):
            parsed = urlsplit(url)
            captured.append((parsed.netloc, parse_qs(parsed.query)))
            args = captured[0][1]
            target = urlsplit(args["redirect_uri"][0])
            jobs.append(Thread(target=callback, args=(target, args["state"][0])))
            jobs[0].start()
            return True
        with patch.object(d.webbrowser, "open", side_effect=open_test), patch.object(d, "OAUTH_TIMEOUT", 5):
            form = d._authorize(CLIENT)
        jobs[0].join(10)
        self.assertEqual(captured[0][0], "accounts.google.com")
        request = captured[0][1]
        self.assertEqual(request["scope"], [d.SCOPE])
        self.assertEqual(request["code_challenge_method"], ["S256"])
        self.assertEqual(request["access_type"], ["offline"])
        self.assertEqual(form["code"], "approved")
        self.assertTrue(form["code_verifier"])
        self.assertEqual([x[0] for x in replies], [400, 200])
        self.assertTrue(all(b"approved" not in text for _, text in replies))
