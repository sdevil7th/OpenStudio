"""Google Drive working documents for a single user-selected Studio project.

The desktop companion owns the OAuth grant. Only immutable encrypted objects
created by this app in a private My Drive workspace are in scope.
"""
from __future__ import annotations

import hashlib
import json
import re
import secrets
import time
import webbrowser
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import vault
from .contract import MAX_BYTES, MAX_FILE, MAX_FILES, RemoteFile, SyncError, validate_name

SCOPE = "https://www.googleapis.com/auth/drive.file"
AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN = "https://oauth2.googleapis.com/token"
REVOKE = "https://oauth2.googleapis.com/revoke"
API = "https://www.googleapis.com/drive/v3/"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
FOLDER = "application/vnd.google-apps.folder"
MEDIA = "application/octet-stream"
ID = re.compile(r"[A-Za-z0-9_-]{1,190}")
DIGEST = re.compile(r"[0-9a-f]{64}")
FIELDS = ("id,name,mimeType,ownedByMe,shared,trashed,parents,driveId,isAppAuthorized,"
          "capabilities(canAddChildren,canDownload,canEdit),appProperties,version,size,sha256Checksum")
RECONNECT = ("Google sign-in expired or access changed. Disconnect and reconnect this working "
             "project with --setup --join and its existing Drive folder ID.")
OAUTH_TIMEOUT = 180
MIB = 1024 * 1024


def _check(ok, message="Drive sent an unexpected response. Local files are unchanged."):
    if not ok:
        raise SyncError(message)


def _id(value):
    _check(isinstance(value, str) and ID.fullmatch(value), "Invalid Drive ID.")
    return value


def _number(text):
    _check(isinstance(text, str) and re.fullmatch(r"[0-9]{1,20}", text))
    return int(text)


def _object(body):
    try:
        value = json.loads(body)
    except (ValueError, RecursionError):
        raise SyncError("Unable to read the response from Google.") from None
    _check(isinstance(value, dict))
    return value


def _client(value):
    _check(isinstance(value, dict), "Choose an installed desktop OAuth client JSON file.")
    client, secret = value.get("client_id"), value.get("client_secret")
    _check(isinstance(client, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,160}\.apps\.googleusercontent\.com", client)
           and isinstance(secret, str) and 1 <= len(secret) <= 256, "Invalid desktop OAuth client.")
    # Endpoints and redirect are application constants. Never send a token to
    # a host supplied by an imported configuration file.
    return {"client_id": client, "client_secret": secret}


def _read_client(path):
    try:
        with Path(path).open("rb") as source:
            data = source.read(32769)
    except OSError:
        raise SyncError("Unable to read the desktop OAuth client JSON.") from None
    _check(len(data) <= 32768, "Unexpected desktop OAuth file size.")
    return _client(_object(data).get("installed"))


class _Callback(BaseHTTPRequestHandler):
    """A short-lived loopback receiver. Never log the authorization response."""

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, *args):
        pass

    def do_GET(self):
        valid = False
        if self.headers.get("Host") == self.server.origin and self.path.startswith("/?") and len(self.path) < 8192:
            try:
                params = parse_qs(urlsplit(self.path).query, max_num_fields=24)
                states = params.get("state", [])
                if len(states) == 1 and states[0].isascii() and secrets.compare_digest(states[0], self.server.state):
                    codes = params.get("code", [])
                    self.server.code = codes[0] if len(codes) == 1 and "error" not in params else ""
                    valid = bool(self.server.code)
            except ValueError:
                pass
        text = b"Sign-in received. Return to OpenStudio." if valid else b"Sign-in was not accepted."
        self.send_response(200 if valid else 400)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        self.send_header("Content-Length", str(len(text)))
        self.end_headers()
        self.wfile.write(text)


def _authorize(client):
    try:
        from google_auth_oauthlib.flow import Flow
    except ImportError:
        raise SyncError("Install the companion's Google OAuth dependencies before setup.") from None
    try:
        with HTTPServer(("127.0.0.1", 0), _Callback) as listener:
            listener.origin = f"127.0.0.1:{listener.server_port}"
            listener.code = None
            redirect = f"http://{listener.origin}/"
            config = dict(client, auth_uri=AUTH, token_uri=TOKEN, redirect_uris=[redirect])
            flow = Flow.from_client_config({"installed": config}, [SCOPE],
                                           autogenerate_code_verifier=True, redirect_uri=redirect)
            with flow.oauth2session:
                url, listener.state = flow.authorization_url(access_type="offline", prompt="consent",
                                                            include_granted_scopes="false")
            _check(flow.code_verifier and listener.state, "Google OAuth setup failed.")
            _check(webbrowser.open(url, new=1), "Google setup requires a local desktop browser.")
            deadline = time.monotonic() + OAUTH_TIMEOUT
            while listener.code is None:
                listener.timeout = deadline - time.monotonic()
                _check(listener.timeout > 0, "Google sign-in timed out. Retry setup.")
                listener.handle_request()
            _check(listener.code, "Google sign-in was declined.")
            return dict(client, grant_type="authorization_code", code=listener.code,
                        redirect_uri=redirect, code_verifier=flow.code_verifier)
    except (OSError, ValueError, webbrowser.Error):
        raise SyncError("Unable to complete the local Google sign-in.") from None


def _delay(value):
    if not value:
        return 0
    if re.fullmatch(r"\d{1,8}", value):
        return min(86400, int(value))
    try:
        delta = parsedate_to_datetime(value) - datetime.now(timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return 0
    return max(0, min(86400, int(delta.total_seconds()) + 1))


class _Unauthorized(SyncError):
    """Google stopped accepting an otherwise valid short-lived bearer."""


class _Exists(SyncError):
    """A reserved Drive ID was already created during an interrupted request."""


def _http_error(status, body, delay):
    reason = None
    try:
        details = json.loads(body).get("error", {})
        reason = details.get("errors", [{}])[0].get("reason") if isinstance(details, dict) else details
    except (ValueError, TypeError, IndexError, AttributeError, KeyError, RecursionError):
        pass
    if status in (408, 429) or status >= 500 or reason in ("rateLimitExceeded", "userRateLimitExceeded"):
        raise SyncError("Google is temporarily unavailable or throttling requests.", retry=True, delay=delay)
    if reason == "storageQuotaExceeded" or status == 507:
        raise SyncError("Drive is full. Free space in your account and retry.")
    if reason == "dailyLimitExceeded":
        raise SyncError("Drive's daily API limit is reached. Wait for the next free quota period.")
    if status == 409:
        raise _Exists("Drive already has this ID. Rechecking the working project.", retry=True)
    if status == 412:
        raise SyncError("Drive changed during transfer. Rechecking the working project.", retry=True)
    if status == 401:
        raise _Unauthorized(RECONNECT)
    if status == 403 or reason == "invalid_grant":
        raise SyncError(RECONNECT)
    if status == 404:
        raise SyncError("The Drive working file is missing or no longer available. Check access and retry.")
    raise SyncError(f"Google refused the requested operation (HTTP {status}).")


def _no_redirect(response, *_, **__):
    if 300 <= response.status_code < 400:
        response.close()
        raise SyncError("Google returned a redirect. Transfer stopped.")


class _Transport:
    def __init__(self):
        try:
            import requests
        except ImportError:
            raise SyncError("Install the companion's Google transport dependencies.") from None
        self.session = requests.Session()
        self.session.trust_env = False  # no .netrc, proxy authorization or credential forwarding
        self.session.hooks["response"].append(_no_redirect)

    def call(self, method, url, *, token=None, params=None, data=None, content_type=None, limit=MIB):
        import requests
        headers = {"Accept-Encoding": "identity", "User-Agent": "OpenStudio-Working-Files/1"}
        if token:
            headers["Authorization"] = "Bearer " + token
        if content_type:
            headers["Content-Type"] = content_type
        try:
            with self.session.request(method, url, params=params, data=data, headers=headers,
                                      stream=True, allow_redirects=False, timeout=(10, 60)) as response:
                failed = response.status_code not in (200, 201)
                if failed:
                    limit = 65536
                size = response.headers.get("Content-Length")
                if size is not None:
                    _check(_number(size) <= limit, "Google's response exceeded the transfer limit.")
                data = bytearray()
                for chunk in response.iter_content(65536):
                    _check(len(data) + len(chunk) <= limit, "Google's response exceeded the transfer limit.")
                    data.extend(chunk)
                if failed:
                    _http_error(response.status_code, data, _delay(response.headers.get("Retry-After")))
                return bytes(data)
        except requests.RequestException:
            raise SyncError("Google is unreachable. The local project is safe.", retry=True) from None


class Drive:
    def __init__(self, profile, config):
        self.profile = profile
        self.config = config
        self.client = _client(config)
        self.http = _Transport()
        self.access = None
        self.deadline = 0
        self.remaining = 0
        self.entries = None

    def _save(self):
        vault.put("google", self.profile, json.dumps(self.config, separators=(",", ":")))

    def _token(self, form):
        payload = _object(self.http.call("POST", TOKEN, data=form, limit=65536))
        access = payload.get("access_token")
        expires = payload.get("expires_in")
        refresh = payload.get("refresh_token", self.config.get("refresh"))
        _check(payload.get("token_type") == "Bearer" and payload.get("scope", SCOPE) == SCOPE and
               isinstance(access, str) and access.isascii() and access.isprintable() and 0 < len(access) <= 8192
               and type(expires) is int and expires > 60 and isinstance(refresh, str)
               and 0 < len(refresh) <= 2048, RECONNECT)
        # Bind a fresh grant to the same owner before allowing any project I/O.
        self._account(access)
        self.access = access
        self.deadline = time.monotonic() + min(3600, expires) - 60
        if refresh != self.config.get("refresh"):
            self.config["refresh"] = refresh
            if "folder" in self.config:
                self._save()

    def _refresh(self):
        if time.monotonic() < self.deadline:
            return
        refresh = self.config.get("refresh")
        _check(isinstance(refresh, str) and bool(refresh), RECONNECT)
        self._token(dict(self.client, grant_type="refresh_token", refresh_token=refresh))

    def _account(self, access):
        info = _object(self.http.call("GET", API + "about", token=access, params={
            "fields": "user(me,permissionId),storageQuota(limit,usage)"
        }))
        user = info.get("user")
        _check(isinstance(user, dict) and user.get("me") is True, RECONNECT)
        owner = _id(user.get("permissionId"))
        _check(owner == self.config.get("owner", owner), "Google Drive account changed. Reconnect the original account.")
        self.config["owner"] = owner
        quota = info.get("storageQuota")
        _check(isinstance(quota, dict) and "limit" in quota and "usage" in quota,
               "Drive could not confirm bounded storage. Check account limits.")
        self.remaining = max(0, _number(quota["limit"]) - _number(quota["usage"]))

    def _call(self, method, url, **kwargs):
        self._refresh()
        try:
            return self.http.call(method, url, token=self.access, **kwargs)
        except _Unauthorized:
            self.deadline = 0
            self._refresh()
            return self.http.call(method, url, token=self.access, **kwargs)

    def _metadata(self, path, **params):
        return _object(self._call("GET", API + path, params=params))

    def _generate(self):
        ids = self._metadata("files/generateIds", count=1, space="drive").get("ids")
        _check(isinstance(ids, list) and len(ids) == 1)
        return _id(ids[0])

    @property
    def folder(self):
        return _id(self.config.get("folder"))

    @property
    def _marker(self):
        return {"studioWorkspace": self.folder, "studioFormat": "working-v1"}

    def _validate(self, item, folder=False):
        _check(isinstance(item, dict))
        kind, action = (FOLDER, "canAddChildren") if folder else (MEDIA, "canDownload")
        caps = item.get("capabilities")
        _check(item.get("mimeType") == kind and item.get("appProperties") == self._marker and
               item.get("ownedByMe") is True and item.get("shared") is False and
               item.get("trashed") is False and not item.get("driveId") and item.get("isAppAuthorized") is True
               and isinstance(caps, dict) and caps.get(action) is True and caps.get("canEdit") is True,
               "Drive workspace access or visibility changed. Use only your own private Studio working folder.")
        file_id = _id(item.get("id"))
        if folder:
            _check(file_id == self.folder, "Drive workspace ID changed.")
            return
        _check(item.get("parents") == [self.folder] and file_id != self.folder)
        name = validate_name(item.get("name"))
        size = _number(item.get("size"))
        version = _number(item.get("version"))
        digest = item.get("sha256Checksum")
        _check(0 < size <= MAX_FILE and isinstance(digest, str) and DIGEST.fullmatch(digest),
               "Drive returned an invalid object or missing SHA-256 checksum.")
        return name, RemoteFile(size, f"{file_id}:{version}:{digest}")

    def _check_folder(self):
        self._validate(self._metadata("files/" + self.folder, fields=FIELDS), folder=True)

    def inspect(self):
        if time.monotonic() < self.deadline:
            try:
                self._account(self.access)
            except _Unauthorized:
                self.deadline = 0
        self._refresh()
        self._check_folder()
        return f"google:{self.config['owner']}:{self.folder}"

    def _create_folder(self):
        # Save the allocated identity first. An interrupted setup may retry
        # this exact ID, but a working connection never recreates a lost folder.
        content = {"id": self.folder, "name": "OpenStudio Project " + self.folder[-8:],
                   "mimeType": FOLDER, "appProperties": self._marker}
        try:
            data = self._call("POST", API + "files", params={"fields": FIELDS}, data=json.dumps(content),
                              content_type="application/json; charset=UTF-8")
            self._validate(_object(data), folder=True)
        except _Exists:
            pass
        self._check_folder()
        del self.config["creating"]
        self._save()

    def _list(self, only=None):
        q = f"'{self.folder}' in parents and trashed = false"
        if only is not None:
            q += " and name = '" + validate_name(only) + "'"
        params = dict(q=q, spaces="drive", corpora="user", pageSize=512,
                      fields=f"nextPageToken,incompleteSearch,files({FIELDS})")
        seen, ids, result, used = set(), set(), {}, 0
        while True:
            page = self._metadata("files", **params)
            _check(page.get("incompleteSearch", False) is False and isinstance(page.get("files"), list),
                   "Drive search was incomplete. Wait and retry.")
            for item in page["files"]:
                name, entry = self._validate(item)
                _check(name not in result and item["id"] not in ids and (only is None or name == only),
                       "Drive contains duplicate project objects. Both versions were preserved.")
                result[name] = entry
                ids.add(item["id"])
                used += entry.size
                _check(len(result) <= MAX_FILES and used <= MAX_BYTES, "Drive project is over the Studio limit.")
            if "nextPageToken" not in page:
                return result
            token = page["nextPageToken"]
            _check(isinstance(token, str) and 0 < len(token) <= 4096 and token not in seen and len(seen) < 128)
            seen.add(token)
            params["pageToken"] = token

    def inventory(self):
        self.entries = None
        self._check_folder()
        entries = self._list()
        pending = self.config.get("pending", {})
        for name in pending.keys() & entries.keys():
            file_id, _, digest = entries[name].version.split(":")
            _check(pending[name] == [file_id, digest], "A pending Drive file changed during transfer.")
            del pending[name]
            self._save()
        self.entries = entries.copy()
        return entries

    def get(self, name, entry):
        validate_name(name)
        _check(type(entry.size) is int and 0 < entry.size <= MAX_FILE)
        _check(self.entries is not None and self.entries.get(name) == entry,
               "Check the latest Drive inventory before reading this file.")
        file_id, _, digest = entry.version.split(":")
        path = "files/" + _id(file_id)
        _check(self._validate(self._metadata(path, fields=FIELDS)) == (name, entry),
               "Drive changed during download. Rescan the project.")
        data = self._call("GET", API + path, params={"alt": "media"}, limit=entry.size)
        _check(len(data) == entry.size and hashlib.sha256(data).hexdigest() == digest,
               "Drive content verification failed. No local file replaced.")
        return data

    def put(self, name, data):
        validate_name(name)
        _check(isinstance(data, bytes) and 0 < len(data) <= MAX_FILE, "Unsupported Drive object size.")
        if self.entries is None:
            self.inventory()
        _check(len(self.entries) < MAX_FILES and sum(item.size for item in self.entries.values()) + len(data) <= MAX_BYTES,
               "The Studio working project has reached its limit.")
        self._check_folder()
        _check(self.remaining >= len(data), "Drive is full. Free space before retrying.")
        if name in self.entries or self._list(name):
            raise SyncError("Another device published this Drive object. Rescan before retrying.", retry=True)
        digest = hashlib.sha256(data).hexdigest()
        # A local edit may sort before an interrupted upload on retry.
        # Keep a small bounded receipt per uncertain write across restarts.
        pending = self.config.setdefault("pending", {})
        if name in pending:
            file_id, expected = pending[name]
            _check(digest == expected, "A pending Drive source changed. Check the local working project.")
        else:
            _check(len(pending) < 4, "Several Drive writes are unconfirmed. Check the older pending edits.")
            file_id = self._generate()
            pending[name] = [file_id, digest]
            self._save()
        meta = dict(id=file_id, name=name, mimeType=MEDIA, parents=[self.folder], appProperties=self._marker)
        # Each ZIP part fits Google's 5 MB multipart profile. A disconnected
        # transfer retries only the missing object using its reserved ID.
        boundary = secrets.token_hex(24)
        header = (f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
                  f"{json.dumps(meta)}\r\n--{boundary}\r\nContent-Type: {MEDIA}\r\n\r\n")
        body = header.encode("ascii") + data + f"\r\n--{boundary}--\r\n".encode("ascii")
        response = self._call("POST", UPLOAD, params={"uploadType": "multipart", "fields": FIELDS},
                              content_type="multipart/related; boundary=" + boundary, data=body)
        actual, entry = self._validate(_object(response))
        _check(actual == name and entry.size == len(data) and entry.version.split(":")[::2] == [file_id, digest],
               "Google did not acknowledge the expected file. Check the working folder.")
        # A successful upload response can precede name visibility. Keep
        # the reservation until an independent listing sees this exact ID.
        listed = self._list(name).get(name)
        if listed is None:
            raise SyncError("Waiting for Drive to index the new object.", retry=True)
        _check(entry == listed, "Drive changed during upload. Check the working project.")
        self.entries[name] = entry
        self.remaining -= len(data)
        del pending[name]
        self._save()


def configure(parser):
    parser.add_argument("--client-json", type=Path, help="Google desktop OAuth client JSON, setup only")
    parser.add_argument("--drive-id", help="Existing Studio working folder ID, required for --join")
    parser.add_argument("--standard-tier", action="store_true",
                        help="Confirm an unbilled Standard Tier project with no Scaled Tier enrollment")
    parser.add_argument("--primary-workspace", action="store_true",
                        help="Use Drive for the selected editable working project. No API backup or library sync")
    parser.add_argument("--revoke-google", action="store_true",
                        help="With --disconnect, revoke Google access for this OAuth project on all devices")


def _load(profile):
    raw = vault.get("google", profile)
    if raw is None:
        return None
    value = _object(raw)
    _check(value.get("version") == 1 and value.get("working") is True and value.get("standard") is True,
           "Invalid Google Drive profile. Reconnect the selected working project.")
    _client(value)
    _id(value.get("owner"))
    _id(value.get("folder"))
    pending = value.get("pending", {})
    _check(isinstance(pending, dict) and len(pending) <= 4)
    for name, pair in pending.items():
        validate_name(name)
        _check(isinstance(pair, list) and len(pair) == 2 and isinstance(pair[1], str)
               and DIGEST.fullmatch(pair[1]), "Invalid Google Drive transfer receipt.")
        _id(pair[0])
    return value


def connect(args, profile, *, setup):
    _check(not args.revoke_google, "Use --revoke-google only with --disconnect.")
    existing = _load(profile)
    if not setup:
        _check(not args.drive_id and not args.client_json, "Select a Google Drive folder only during setup.")
        _check(existing and not existing.get("creating"), "Run Google Drive setup for this working project first.")
        return Drive(profile, existing)

    _check(args.standard_tier and args.primary_workspace,
           "Confirm --standard-tier and --primary-workspace before setup. Drive API backup is unavailable.")
    _check(bool(args.join) == bool(args.drive_id), "Select an existing working project using --join --drive-id ID.")
    if args.drive_id:
        _id(args.drive_id)
    _check(args.client_json is not None, "Choose your desktop OAuth client with --client-json PATH.")
    client = _read_client(args.client_json)
    if existing:
        _check(existing.get("creating") and not args.join and _client(existing) == client,
               "Drive is already connected. Disconnect before switching projects.")
        drive = Drive(profile, existing)
        drive._create_folder()
    else:
        drive = Drive(profile, dict(client, version=1, working=True, standard=True))
        drive._token(_authorize(client))
        if args.join:
            drive.config["folder"] = args.drive_id
            drive._check_folder()
            drive._save()
        else:
            drive.config.update(folder=drive._generate(), creating=True)
            drive._save()
            drive._create_folder()
    print("Google Drive working folder ID", drive.folder, flush=True)
    return drive


def disconnect(args, profile):
    if args.revoke_google:
        current = _load(profile)
        _check(current and current.get("refresh"), "No local token is available. Check Google account permissions.")
        # Revocation may affect every device using this OAuth project. Retain
        # the local profile on network failure so revocation can be retried.
        _Transport().call("POST", REVOKE, data={"token": current["refresh"]}, limit=65536)
    vault.remove("google", profile)
