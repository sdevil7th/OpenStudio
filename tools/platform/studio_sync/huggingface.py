"""Private, single-project Hugging Face Storage Bucket for the local sync companion.

The Hub token checks identity and permissions. Only the documented HF S3 gateway
receives object requests, signed with the user's separate HF S3 credentials.
"""
from __future__ import annotations

import argparse
import getpass
import hashlib
import http.client
import json
import os
import re
import sys
import time
import warnings
from urllib.parse import urlsplit

from . import vault
from .contract import MAX_BYTES, MAX_FILE, MAX_FILES, MARKER, RemoteFile, SyncError, validate_name

SERVICE = "huggingface"
PREFIX = "openstudio/v1/"
_HUB = "huggingface.co"
_METADATA_LIMIT = 1024 * 1024
_OWNER = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")
_BUCKET = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,94}[A-Za-z0-9]")
_OBJECT_ID = re.compile(r"[a-f0-9]{24}")


def _target(bucket: str) -> tuple[str, str]:
    owner, _, name = bucket.partition("/") if isinstance(bucket, str) else ("", "", "")
    if not _OWNER.fullmatch(owner) or not _BUCKET.fullmatch(name) or ".." in name:
        raise SyncError("Use --bucket USER/NAME for a dedicated private Hugging Face Storage Bucket.")
    return owner, name


def _delay(headers) -> int:
    value = headers.get("retry-after", "")
    if isinstance(value, str) and re.fullmatch(r"[0-9]{1,8}", value):
        return max(1, min(int(value), 86400))
    # Hub also uses the RateLimit reset duration, in seconds.
    value = headers.get("ratelimit", "")
    match = re.search(r";\s*t=(\d{1,8})(?=\D|$)", value) if isinstance(value, str) else None
    return max(1, min(int(match[1]), 86400)) if match else 60


def _failure(status, headers, code="") -> SyncError:
    if status == 429 or code in ("SlowDown", "Throttling", "TooManyRequestsException"):
        return SyncError("Hugging Face rate limit. Waiting to retry.", retry=True, delay=_delay(headers))
    if status in (402, 413, 507) or code in ("QuotaExceeded", "StorageQuotaExceeded", "EntityTooLarge"):
        return SyncError("Hugging Face storage limit reached. Check free space. Local edits are safe.")
    if status in (401, 403):
        return SyncError("Hugging Face denied access. Check the private bucket, free quota and scoped credentials.")
    if status in (409, 412):
        return SyncError("A Hugging Face object changed during sync. Checking again.", retry=True)
    if status in (408, 425) or isinstance(status, int) and 500 <= status <= 599:
        return SyncError("Hugging Face unavailable. Retrying.", retry=True, delay=_delay(headers))
    return SyncError("Hugging Face rejected the request. Check bucket access and the account's free limits.")


def _metadata(path: str, token: str) -> dict:
    # HTTPSConnection has no redirect handler, ambient authorization or netrc.
    conn = http.client.HTTPSConnection(_HUB, timeout=20)
    try:
        conn.request("GET", path, headers={"Authorization": "Bearer " + token, "Accept": "application/json",
                                          "User-Agent": "OpenStudio-Sync/1"})
        response = conn.getresponse()
        if response.status != 200:
            raise _failure(response.status, response.headers)
        body = response.read(_METADATA_LIMIT + 1)
        if len(body) > _METADATA_LIMIT:
            raise ValueError
        value = json.loads(body)
        if not isinstance(value, dict):
            raise ValueError
        return value
    except (ValueError, RecursionError):
        raise SyncError("Unexpected Hugging Face account response. Sync paused.") from None
    except (OSError, http.client.HTTPException):
        raise SyncError("Cannot reach Hugging Face. Retrying.", retry=True) from None
    finally:
        conn.close()


def _identity(account: dict, bucket: dict, owner: str, name: str) -> str:
    if (account.get("type") != "user" or account.get("name") != owner or
            not isinstance(account.get("id"), str) or not account["id"] or
            account.get("isPro") is not False or account.get("canPay") is not False or
            ("billingMode" in account and account["billingMode"] != "prepaid")):
        raise SyncError("Hugging Face must confirm a personal free account without payment capability. "
                        "Missing payment status or postpaid billing pauses sync.")
    ident = bucket.get("_id")
    if (bucket.get("author") != owner or bucket.get("id") != owner + "/" + name or
            not isinstance(ident, str) or not _OBJECT_ID.fullmatch(ident) or bucket.get("repoType") != "bucket" or
            bucket.get("private") is not True or bucket.get("disabled") or bucket.get("cdnRegions") != []):
        raise SyncError("Use an active private Hugging Face bucket you own without CDN prewarming.")
    try:
        grant = account["auth"]["accessToken"]
        fine = grant["fineGrained"]
        scoped = fine["scoped"]
        if (grant["role"] != "fineGrained" or fine.get("global", []) != [] or
                fine.get("canReadGatedRepos", False) is not False or not isinstance(scoped, list)):
            raise ValueError
        # The Hub can include an empty personal-namespace grant.
        effective = [item for item in scoped if item["permissions"] != []]
        target, = effective
        if (target["entity"]["type"] != "bucket" or target["entity"]["_id"] != ident or
                not isinstance(target["permissions"], list) or
                set(target["permissions"]) not in ({"repo.write"}, {"repo.read", "repo.write"})):
            raise ValueError
    except (KeyError, TypeError, ValueError, AttributeError):
        raise SyncError("Use a fine-grained Hugging Face token with write access only to this bucket.") from None
    data = json.dumps([SERVICE, account["id"], owner, ident, name, PREFIX], separators=(",", ":"))
    return hashlib.sha256(data.encode("utf8")).hexdigest()


def _client(owner: str, name: str, access: str, secret: str):
    try:
        from botocore.config import Config
        from botocore.session import Session
    except ImportError:
        raise SyncError("Install the sync companion's boto3 dependency.") from None
    host = owner.lower() + ".s3.hf.co"

    def guard(request, **_):
        url = urlsplit(request.url)
        if (url.scheme != "https" or url.netloc != host or request.method not in ("GET", "PUT") or
                not (url.path == "/" + name or url.path.startswith("/" + name + "/" + PREFIX))):
            raise SyncError("Hugging Face changed its endpoint. No credentials sent to the new destination.")

    try:
        session = Session()
        # Do not load the musician's AWS profile, credentials or endpoint overrides.
        store = session.get_component("config_store")
        store.set_config_variable("profile", None)
        store.set_config_variable("config_file", os.devnull)
        store.set_config_variable("credentials_file", os.devnull)
        store.set_config_variable("data_path", None)
        config = Config(region_name="us-east-1", signature_version="s3v4", s3={"addressing_style": "path"},
                        request_checksum_calculation="when_required", response_checksum_validation="when_required",
                        connect_timeout=10, read_timeout=60, proxies={}, retries={"total_max_attempts": 1},
                        ignore_configured_endpoint_urls=True)
        client = session.create_client("s3", aws_access_key_id=access, aws_secret_access_key=secret,
                                       endpoint_url="https://" + host, verify=True, config=config)
        client.meta.events.register_first("before-send.s3", guard)
        return client
    except Exception:
        raise SyncError("Cannot initialize Hugging Face object transfers. Check the sync dependencies.") from None


def _file(size, etag) -> RemoteFile:
    if (type(size) is not int or not 0 < size <= MAX_FILE or not isinstance(etag, str) or
            not re.fullmatch(r"[\x21-\x7e]{1,256}", etag)):
        raise SyncError("Hugging Face returned an invalid object size or version.")
    return RemoteFile(size=size, version=etag)


class HuggingFace:
    def __init__(self, *, bucket: str, token: str, access: str, secret: str, identity: str | None = None):
        self.owner, self.name = _target(bucket)
        if (not re.fullmatch(r"hf_[A-Za-z0-9_-]{12,200}", token) or
                not re.fullmatch(r"HFAK[A-Za-z0-9_-]{8,128}", access) or
                not re.fullmatch(r"[\x21-\x7e]{16,256}", secret)):
            raise SyncError("Expected an HF user token and its Hugging Face S3 credentials.")
        self._token, self._access, self._secret = token, access, secret
        self._pinned = identity
        self._client = None
        self._checked: float | None = None
        self._catalog: dict[str, RemoteFile] | None = None
        self._start, self._available = time.monotonic(), 60.0

    def _pace(self):
        # A long first upload must still verify its pages before a dependent
        # revision. Repeatedly restarting after a 429 can starve that revision.
        # Allow a small burst, then around 750 object requests per five minutes.
        now = time.monotonic()
        tokens = min(60.0, self._available + max(0.0, now - self._start) * 2.5)
        if tokens < 1:
            time.sleep((1 - tokens) / 2.5)
        self._available = max(0.0, tokens - 1)
        self._start = time.monotonic()

    def inspect(self) -> str:
        self._checked = None
        account = _metadata("/api/whoami-v2", self._token)
        meta = _metadata("/api/buckets/" + self.owner + "/" + self.name, self._token)
        identity = _identity(account, meta, self.owner, self.name)
        if self._pinned is not None and self._pinned != identity:
            raise SyncError("The Hugging Face account or bucket was replaced. Sync paused.")
        self._pinned = identity
        self._checked = time.monotonic()
        return identity

    def _request(self, operation: str, **params):
        self._pace()
        if self._checked is None or time.monotonic() - self._checked > 60:
            self.inspect()
        if self._client is None:
            self._client = _client(self.owner, self.name, self._access, self._secret)
        try:
            return getattr(self._client, operation)(Bucket=self.name, **params)
        except SyncError:
            raise
        except Exception as exc:
            response = getattr(exc, "response", None)
            if isinstance(response, dict):
                meta = response.get("ResponseMetadata", {})
                raise _failure(meta.get("HTTPStatusCode"), meta.get("HTTPHeaders", {}),
                               response.get("Error", {}).get("Code")) from None
            raise SyncError("Hugging Face object transfer failed. Retrying.", retry=True) from None

    def inventory(self) -> dict[str, RemoteFile]:
        self._catalog = None
        files, used, tokens = {}, 0, set()
        params = {"Prefix": PREFIX, "MaxKeys": 1000}
        while True:
            page = self._request("list_objects_v2", **params)
            rows = page.get("Contents", [])
            if (not isinstance(rows, list) or len(rows) > 1000 or type(page.get("IsTruncated")) is not bool or
                    page.get("Name", self.name) != self.name or page.get("Prefix", PREFIX) != PREFIX):
                raise SyncError("Unexpected Hugging Face bucket listing.")
            for row in rows:
                key = row.get("Key") if isinstance(row, dict) else None
                if not isinstance(key, str) or not key.startswith(PREFIX):
                    raise SyncError("Hugging Face returned an object outside the Studio prefix.")
                name = validate_name(key[len(PREFIX):])
                if name in files:
                    raise SyncError("Hugging Face listing changed. Checking again.", retry=True)
                entry = _file(row.get("Size"), row.get("ETag"))
                used += entry.size
                if len(files) >= MAX_FILES or used > MAX_BYTES:
                    raise SyncError("Hugging Face project exceeds the Studio folder limit.")
                files[name] = entry
            if not page["IsTruncated"]:
                self._catalog = files.copy()
                return files
            cursor = page.get("NextContinuationToken")
            if (not rows or not isinstance(cursor, str) or not 0 < len(cursor) <= 8192 or
                    cursor in tokens or len(tokens) >= MAX_FILES):
                raise SyncError("Invalid Hugging Face listing continuation.")
            tokens.add(cursor)
            params["ContinuationToken"] = cursor

    def get(self, name: str, entry: RemoteFile) -> bytes:
        validate_name(name)
        _file(entry.size, entry.version)
        result = self._request("get_object", Key=PREFIX + name)
        # This gateway ignores IfMatch on reads. Compare the actual ETag and bound
        # the stream independently of Content-Length before returning any bytes.
        stream = result.get("Body")
        if stream is None:
            raise SyncError("Missing Hugging Face file body.", retry=True)
        try:
            if _file(result.get("ContentLength"), result.get("ETag")) != entry:
                raise SyncError("Hugging Face version changed. Checking again.", retry=True)
            data = stream.read(entry.size + 1)
            if len(data) != entry.size:
                raise SyncError("Incomplete Hugging Face file. Retrying.", retry=True)
            return data
        except SyncError:
            raise
        except Exception:
            raise SyncError("Hugging Face download interrupted. Retrying.", retry=True) from None
        finally:
            stream.close()

    def put(self, name: str, data: bytes) -> None:
        validate_name(name)
        if not isinstance(data, bytes) or not 0 < len(data) <= MAX_FILE:
            raise SyncError("Invalid Hugging Face file size.")
        if self._catalog is None:
            self.inventory()
        assert self._catalog is not None
        if name in self._catalog:
            raise SyncError("Hugging Face file already exists. Checking again.", retry=True)
        if len(self._catalog) >= MAX_FILES or sum(item.size for item in self._catalog.values()) + len(data) > MAX_BYTES:
            raise SyncError("Hugging Face project is at the Studio folder limit.")
        try:
            result = self._request("put_object", Key=PREFIX + name, Body=data, IfNoneMatch="*",
                                   ContentType="application/octet-stream")
            self._catalog[name] = _file(len(data), result.get("ETag"))
        except Exception:
            # An interrupted request might already have succeeded. Re-list before retrying.
            self._catalog = None
            raise


def configure(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--bucket", metavar="USER/NAME", help="Existing private Hugging Face Storage Bucket (setup only).")
    parser.add_argument("--confirm-private-free", action="store_true",
                        help="I own a personal free bucket with room for my permitted project and no paid storage.")


def connect(args: argparse.Namespace, profile: str, *, setup: bool) -> HuggingFace:
    raw = vault.get(SERVICE, profile)
    if not setup:
        if args.bucket or args.confirm_private_free:
            raise SyncError("Use --bucket and --confirm-private-free only during --setup.")
        if not raw:
            raise SyncError("No Hugging Face connection for this folder. Run --setup first.")
        try:
            settings = json.loads(raw)
            if not re.fullmatch(r"[0-9a-f]{64}", settings["identity"]):
                raise ValueError
            return HuggingFace(**settings)
        except (TypeError, KeyError, ValueError, RecursionError):
            raise SyncError("Invalid Hugging Face credentials. Disconnect and run setup again.") from None
    if raw:
        raise SyncError("A Hugging Face connection already exists. Disconnect it before changing accounts.")
    if not args.confirm_private_free or not args.bucket:
        raise SyncError("Setup requires --bucket USER/NAME and --confirm-private-free.")
    _target(args.bucket)
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise SyncError("Use a private interactive terminal to connect Hugging Face.")
    print("Use one dedicated, private, personal free bucket and its fine-grained write token. "
          "Supply only the S3 keys generated by Hugging Face for that same token. "
          "Check the account's remaining free quota. Only sync content permitted by the Hub.", file=sys.stderr)
    try:
        with warnings.catch_warnings():
            # getpass can fall back to echoed input when the terminal is unavailable.
            warnings.simplefilter("error", getpass.GetPassWarning)
            settings = {"bucket": args.bucket,
                        "token": getpass.getpass("Hugging Face fine-grained token: ").strip(),
                        "access": getpass.getpass("Hugging Face S3 access key ID: ").strip(),
                        "secret": getpass.getpass("Hugging Face S3 secret access key: ").strip()}
    except (getpass.GetPassWarning, EOFError, OSError):
        raise SyncError("Cannot securely read credentials. Use a private interactive terminal.") from None
    remote = HuggingFace(**settings)
    settings["identity"] = remote.inspect()
    files = remote.inventory()
    if args.join:
        if MARKER not in files:
            raise SyncError("This bucket contains no Studio project to join.")
    elif files:
        raise SyncError("Use --join to open an existing project or choose an empty private bucket.")
    vault.put(SERVICE, profile, json.dumps(settings))
    return remote


def disconnect(args: argparse.Namespace, profile: str) -> None:
    vault.remove(SERVICE, profile)
