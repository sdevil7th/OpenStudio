"""Synthetic Hub metadata, OS vault and S3 requests. Never use real user credentials."""
from __future__ import annotations

import argparse
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from studio_sync import huggingface as hf
from studio_sync.contract import MARKER, MAX_FILE, RemoteFile, SyncError

try:
    from botocore.awsrequest import AWSResponse
except ImportError:
    AWSResponse = None

TEST = {"bucket": "StudioUser/working-project", "token": "hf_" + "stub" * 7,
        "access": "HFAK" + "stub" * 5, "secret": "TEST_ONLY" * 4}
ID = "0123456789abcdef01234567"
BUCKET = {"_id": ID, "author": "StudioUser", "private": True, "id": TEST["bucket"], "cdnRegions": [],
          "repoType": "bucket", "size": 0, "totalFiles": 0}
SCOPE = {"entity": {"_id": ID, "type": "bucket"}, "permissions": ["repo.write"]}
TOKEN = {"role": "fineGrained", "fineGrained": {"global": [], "scoped": [SCOPE]}}
USER = {"id": "123abc", "name": "StudioUser", "type": "user", "isPro": False, "canPay": False,
        "auth": {"type": "access_token", "accessToken": TOKEN}}
CHUNK = "3df0d049-63e4-4a94-9652-174a237b3d24.oschunk"
ETAG = '"abcdef"'
ENTRY = RemoteFile(5, ETAG)


def row(name=MARKER, size=5, version=ETAG):
    return {"Key": hf.PREFIX + name, "Size": size, "ETag": version}


def listing(*rows, cursor=None):
    return {"Contents": list(rows), "IsTruncated": cursor is not None, "NextContinuationToken": cursor}


class Contract(unittest.TestCase):
    def setUp(self):
        self.user = deepcopy(USER)
        self.bucket = deepcopy(BUCKET)
        self.s3 = Mock()
        self.s3.list_objects_v2.return_value = listing()
        self.s3.put_object.return_value = {"ETag": ETAG}
        self.metadata = self.mock("_metadata", side_effect=lambda path, _: self.user if path == "/api/whoami-v2" else self.bucket)
        self.client = self.mock("_client", return_value=self.s3)
        self.remote = hf.HuggingFace(**TEST)

    def mock(self, name, **kwargs):
        patcher = patch.object(hf, name, **kwargs)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def test_personal_private_free_only(self):
        for changed in ({"type": "org"}, {"name": "Elsewhere"}, {"isPro": True}, {"canPay": True},
                        {"isPro": None}, {"auth": None}, {"id": ""}):
            self.user = dict(USER, **changed)
            with self.subTest(keys=changed.keys()), self.assertRaises(SyncError):
                self.remote.inspect()
        self.user = deepcopy(USER)
        for changed in ({"private": False}, {"private": None}, {"private": 1}, {"author": "Other"},
                        {"cdnRegions": [{"provider": "aws", "region": "eu"}]}, {"id": "StudioUser/other"},
                        {"disabled": {"reason": "test"}}, {"_id": None}, {"repoType": "dataset"}):
            self.bucket = dict(BUCKET, **changed)
            with self.subTest(keys=changed.keys()), self.assertRaises(SyncError):
                self.remote.inventory()
        self.client.assert_not_called()

    def test_billing_must_be_unambiguous_before_transfer(self):
        # whoami-v2 can omit these fields. A free assertion is insufficient
        # when the account's ability to pay cannot be established.
        for changed in ({"canPay": None}, {"canPay": 0}, {"billingMode": "postpaid"},
                        {"billingMode": "new-mode"}, {"billingMode": None}, {}):
            self.user = dict(USER, **changed)
            if not changed:
                del self.user["canPay"]
            with self.subTest(changed=changed), self.assertRaises(SyncError):
                self.remote.inspect()
        self.client.assert_not_called()
        self.user = dict(USER, billingMode="prepaid")
        self.remote.inspect()
        del self.user["canPay"]
        with self.assertRaises(SyncError):
            self.remote.inspect()
        with self.assertRaises(SyncError):
            self.remote.inventory()
        self.client.assert_not_called()

    def test_fine_grained_bucket_write_grant_only(self):
        self.user["auth"]["accessToken"]["fineGrained"]["scoped"].append({"permissions": []})
        self.remote.inspect()
        for extra in ({"scoped": []}, {"global": ["post.write"]}, {"canReadGatedRepos": True},
                      {"scoped": [SCOPE, SCOPE]}, {"scoped": [dict(SCOPE, permissions=["repo.read"])]},
                      {"scoped": [dict(SCOPE, permissions=["repo.write", "inference.serverless.write"])]},
                      {"scoped": [dict(SCOPE, entity={"_id": ID, "type": "user"})]},
                      {"scoped": [dict(SCOPE, entity={"_id": "0"*24, "type": "bucket"})]}):
            self.user = deepcopy(USER)
            self.user["auth"]["accessToken"]["fineGrained"].update(extra)
            with self.subTest(keys=extra.keys()), self.assertRaises(SyncError):
                self.remote.inspect()
        self.user["auth"]["accessToken"] = {"role": "write"}
        with self.assertRaises(SyncError):
            self.remote.inspect()

    def test_pinned_immutable_ids_and_recheck(self):
        self.remote.inspect()
        self.user["id"] = "changed-user"
        with self.assertRaisesRegex(SyncError, "replaced"):
            self.remote.inspect()
        self.user["id"] = USER["id"]
        self.user["auth"]["accessToken"]["fineGrained"]["scoped"][0]["entity"]["_id"] = "0"*24
        self.bucket["_id"] = "0"*24
        with self.assertRaisesRegex(SyncError, "replaced"):
            self.remote.inventory()
        self.client.assert_not_called()

    def test_recheck_during_long_transfer(self):
        with patch.object(hf.time, "monotonic", return_value=0):
            self.remote.inventory()
        self.bucket["private"] = False
        with patch.object(hf.time, "monotonic", return_value=62), self.assertRaises(SyncError):
            self.remote.put(MARKER, b"bytes")
        self.s3.put_object.assert_not_called()

    def test_reject_bad_endpoint_and_path_before_network(self):
        for target in ("", "user", "/bucket", ".user/hf", "evil.example/bucket", "user/../bucket", "user/a?b",
                       "user/extra/bucket", "user/☃", "a@b.com/bucket", "https://elsewhere/file"):
            with self.assertRaises(SyncError):
                hf.HuggingFace(**dict(TEST, bucket=target))
        for bad in ("..", "file.wav", "foo/"+MARKER, CHUNK+"\n", "OpenStudio.oscloud", "foo\\bar"):
            with self.assertRaises(SyncError):
                self.remote.get(bad, ENTRY)
            with self.assertRaises(SyncError):
                self.remote.put(bad, b"bytes")
        self.metadata.assert_not_called()

    def test_pagination_and_conditional_put(self):
        self.s3.list_objects_v2.side_effect = [listing(row(), cursor="next"), listing(row(CHUNK))]
        files = self.remote.inventory()
        self.assertEqual(files, {MARKER: ENTRY, CHUNK: ENTRY})
        self.assertEqual(self.s3.list_objects_v2.call_args.kwargs["ContinuationToken"], "next")
        files.clear()
        with self.assertRaises(SyncError):
            self.remote.put(MARKER, b"clobber")
        self.s3.put_object.assert_not_called()
        name = CHUNK.replace("oschunk", "osrevision")
        self.remote.put(name, b"bytes")
        self.s3.put_object.assert_called_once_with(Bucket="working-project", Key=hf.PREFIX+name, Body=b"bytes",
                                                   IfNoneMatch="*", ContentType="application/octet-stream")
        with self.assertRaises(SyncError):
            self.remote.put(name, b"clobber")

    def test_invalid_inventory_and_budget(self):
        for page in ({}, listing(row(), row()), listing(row(size=True)), listing(row(size=MAX_FILE+1)),
                     listing(row(version=None)), listing(dict(row(), Key="other/"+MARKER)), listing(cursor="more"),
                     dict(listing(), Prefix="other"), listing(row("secret.txt"))):
            self.s3.list_objects_v2.return_value = page
            with self.subTest(keys=page.keys()), self.assertRaises(SyncError):
                self.remote.inventory()
        self.s3.list_objects_v2.side_effect = [listing(row(), cursor="a"), listing(row(CHUNK), cursor="a")]
        with self.assertRaises(SyncError):
            self.remote.inventory()
        self.s3.list_objects_v2.side_effect = None
        self.s3.list_objects_v2.return_value = listing(row())
        with patch.object(hf, "MAX_BYTES", 6), self.assertRaises(SyncError):
            self.remote.put(CHUNK, b"bytes")
        self.s3.put_object.assert_not_called()

    def test_reads_are_bounded_versioned_and_closed(self):
        def serve(data=b"bytes", version=ETAG, size=5):
            body = Mock(spec=io.BytesIO)
            body.read.return_value = data
            self.s3.get_object.return_value = {"ContentLength": size, "Body": body, "ETag": version}
            return body

        body = serve()
        self.assertEqual(self.remote.get(MARKER, ENTRY), b"bytes")
        body.read.assert_called_once_with(6)
        body.close.assert_called_once()
        for bad in ({"version": "changed"}, {"size": 4}, {"data": b"shorter"}, {"data": b"tiny"}):
            body = serve(**bad)
            with self.assertRaises(SyncError):
                self.remote.get(MARKER, ENTRY)
            body.close.assert_called_once()

    def test_retry_after_redaction_and_lost_ack(self):
        for status, code, retry, delay in ((429, "SlowDown", True, 97), (412, "PreconditionFailed", True, 0),
                                           (403, "Denied", False, 0), (507, "QuotaExceeded", False, 0)):
            exc = ValueError(TEST["secret"])
            exc.response = {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": status,
                            "HTTPHeaders": {"retry-after": "97"}}}
            self.s3.put_object.side_effect = exc
            with self.assertRaises(SyncError) as cm:
                self.remote.put(MARKER, b"bytes")
            self.assertNotIn(TEST["secret"], str(cm.exception))
            self.assertEqual((cm.exception.retry, cm.exception.delay), (retry, delay))
        self.s3.put_object.side_effect = TimeoutError(TEST["token"])
        with self.assertRaises(SyncError) as cm:
            self.remote.put(MARKER, b"bytes")
        self.assertNotIn(TEST["token"], str(cm.exception))
        self.s3.list_objects_v2.return_value = listing(row())
        with self.assertRaises(SyncError):
            self.remote.put(MARKER, b"bytes")
        self.assertEqual(self.s3.put_object.call_count, 5)

    def test_engine_publish_join_and_restart_with_intercepted_bucket(self):
        from studio_sync.engine import Project, bind
        from studio_sync.files import Directory, Envelope, digest, encode
        objects, calls = {}, []

        def put(Bucket, Key, Body, IfNoneMatch, ContentType):
            self.assertNotIn(Key, objects)
            self.assertEqual(IfNoneMatch, "*")
            self.assertTrue(Body.startswith(b"OSPRIV01"))
            objects[Key] = Body
            calls.append(("put", Key))
            return {"ETag": digest(Body)}

        def read(Bucket, Key):
            data = objects[Key]
            calls.append(("get", Key))
            return {"Body": io.BytesIO(data), "ETag": digest(data), "ContentLength": len(data)}

        def inventory(**kwargs):
            return listing(*(row(k[len(hf.PREFIX):], len(v), digest(v)) for k, v in objects.items()))

        self.s3.put_object.side_effect = put
        self.s3.get_object.side_effect = read
        self.s3.list_objects_v2.side_effect = inventory
        key = Envelope("A" * 43)
        marker = {"format": "OpenStudio Sync 1", "project": "synthetic", "space": CHUNK[:-8]}
        revision = "cf5e7aff-de9a-4404-9984-b09f6b86a24e.osrevision"
        payload = {"synthetic": "page"}
        manifest = {"space": marker["space"], "project": marker["project"], "title": "test", "saved": 1,
                    "id": revision[:-11], "parent": None, "version": 1,
                    "parts": [{"id": CHUNK[:-8], "bytes": len(encode(payload)), "hash": "pages:" + digest(encode(payload))}]}
        with tempfile.TemporaryDirectory() as one, tempfile.TemporaryDirectory() as two:
            source, target = Directory(Path(one)), Directory(Path(two))
            source.publish(MARKER, key.seal(marker))
            source.publish(CHUNK, key.seal(payload))
            source.publish(revision, key.seal(manifest))
            binding = bind(source, self.remote, key, False)
            sent = Project(source, hf.SERVICE, key, binding).transfer(self.remote)
            self.assertEqual(sent["uploaded"], 3)
            self.assertLess(calls.index(("get", hf.PREFIX + CHUNK)), calls.index(("put", hf.PREFIX + revision)))
            second = hf.HuggingFace(**TEST)
            other_binding = bind(target, second, key, True)
            joined = Project(target, hf.SERVICE, key, other_binding).transfer(second)
            self.assertEqual(joined["downloaded"], 3)
            self.assertEqual(target.read(CHUNK), source.read(CHUNK))
            calls.clear()
            result = Project(source, hf.SERVICE, key, binding).transfer(hf.HuggingFace(**TEST))
            self.assertEqual((result["uploaded"], result["downloaded"]), (0, 0))
            self.assertEqual(calls, [])

    @patch.object(hf.time, "sleep")
    @patch.object(hf.time, "monotonic", return_value=5)
    def test_long_initial_sync_paces_object_requests(self, _, sleep):
        self.remote._start = 5
        for _ in range(61):
            self.remote.inventory()
        sleep.assert_called_once_with(0.4)

    @patch.object(hf.sys, "stdin")
    @patch.object(hf.sys, "stderr")
    @patch.object(hf.getpass, "getpass")
    @patch.object(hf, "vault")
    def test_enrollment_restart_disconnect_and_explicit_join(self, vault, prompt, err, inp):
        parser = argparse.ArgumentParser()
        hf.configure(parser)
        args = parser.parse_args(["--bucket", TEST["bucket"], "--confirm-private-free"])
        args.join = False
        vault.get.return_value = None
        with self.assertRaises(SyncError):
            hf.connect(parser.parse_args([]), "profile", setup=False)
        with self.assertRaises(SyncError):
            hf.connect(parser.parse_args([]), "profile", setup=True)
        prompt.assert_not_called()
        self.s3.list_objects_v2.return_value = listing(row())
        prompt.side_effect = [TEST["token"], TEST["access"], TEST["secret"]] * 2
        with self.assertRaises(SyncError):
            hf.connect(args, "profile", setup=True)
        vault.put.assert_not_called()
        args.join = True
        remote = hf.connect(args, "profile", setup=True)
        ident = remote.inspect()
        raw = vault.put.call_args.args[2]
        self.assertEqual(json.loads(raw)["identity"], ident)
        vault.get.return_value = raw
        resumed = hf.connect(parser.parse_args([]), "profile", setup=False)
        self.assertEqual(resumed.inspect(), ident)
        hf.disconnect(args, "profile")
        vault.remove.assert_called_once_with("huggingface", "profile")


class Transport(unittest.TestCase):
    @patch.object(hf.http.client, "HTTPSConnection")
    def test_authenticated_hub_has_no_redirects_or_oversized_responses(self, connection):
        conn = connection.return_value
        response = conn.getresponse.return_value
        response.status, response.headers = 200, {}
        response.read.return_value = b'{"size":1}'
        self.assertEqual(hf._metadata("/api/whoami-v2", TEST["token"]), {"size": 1})
        self.assertEqual(connection.call_args.args[0], "huggingface.co")
        self.assertEqual(conn.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + TEST["token"])
        for response.status, response.headers, response.read.return_value in (
                (302, {"location": "https://other.test"}, b""),
                (429, {"ratelimit": '"api";r=0;t=27'}, b""), (200, {}, b" " * (hf._METADATA_LIMIT + 1))):
            with self.assertRaises(SyncError) as cm:
                hf._metadata("/api/whoami-v2", TEST["token"])
            if response.status == 429:
                self.assertEqual(cm.exception.delay, 27)
        self.assertEqual(conn.request.call_count, 4)
        self.assertEqual(conn.close.call_count, 4)

    @unittest.skipUnless(AWSResponse, "install the external sync dependencies for the signed transport check")
    @patch.object(hf, "_metadata", side_effect=lambda path, _: USER if path == "/api/whoami-v2" else BUCKET)
    def test_real_sdk_serialization_via_intercepted_transport(self, _):
        class Raw(io.BytesIO):
            def stream(self, **kwargs):
                yield self.read()

        remote = hf.HuggingFace(**TEST)
        with patch.dict(os.environ, AWS_DEFAULT_PROFILE="unused", AWS_PROFILE="unused",
                        AWS_ENDPOINT_URL="https://invalid.invalid", AWS_ENDPOINT_URL_S3="https://invalid.invalid"):
            client = hf._client(remote.owner, remote.name, TEST["access"], TEST["secret"])
        remote._client = client
        requests = []

        def send(request):
            url = urlsplit(request.url)
            requests.append((request.method, url.netloc, url.path, parse_qs(url.query),
                             request.headers.get("If-None-Match"), bool(request.headers.get("Authorization"))))
            if request.method == "PUT":
                return AWSResponse(request.url, 200, {"ETag": ETAG}, Raw())
            if url.query:
                body = (b'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">'
                        b'<Name>working-project</Name><Prefix>openstudio/v1/</Prefix><IsTruncated>false</IsTruncated>'
                        b'<KeyCount>0</KeyCount></ListBucketResult>')
                return AWSResponse(request.url, 200, {"content-type": "application/xml"}, Raw(body))
            return AWSResponse(request.url, 200, {"content-length": "5", "etag": ETAG}, Raw(b"bytes"))

        with patch.object(client._endpoint.http_session, "send", side_effect=send):
            self.assertEqual(remote.inventory(), {})
            remote.put(MARKER, b"bytes")
            self.assertEqual(remote.get(MARKER, ENTRY), b"bytes")
        self.assertEqual([r[0] for r in requests], ["GET", "PUT", "GET"])
        self.assertTrue(all(r[1] == "studiouser.s3.hf.co" and r[5] for r in requests))
        self.assertEqual(requests[0][3]["prefix"], [hf.PREFIX])
        self.assertEqual(requests[1][2], "/working-project/" + hf.PREFIX + MARKER)
        self.assertEqual(requests[1][4], b"*")


if __name__ == "__main__":
    unittest.main()
