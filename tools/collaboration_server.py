"""Local two-member TLS placement-session prototype. No audio callback/network coupling.

Intentionally loopback-only. This is not an internet-facing production service.
SQLite serialises accepted edits, receipts and inverse edits in one transaction.
"""
from __future__ import annotations
import argparse
from contextlib import contextmanager, closing
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import math
from pathlib import Path
import re
import secrets
import sqlite3
import ssl
import os
import threading
import wave
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))

from collaboration_private import atomic, plain, seal, unseal, crypt

MAX_ASSET = 8 * 1024 * 1024
MAX_MEDIA = 32 * 1024 * 1024
MAX_OPERATIONS = 1024


class Rejected(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def identity(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value):
        raise Rejected("Invalid shared object identity.")
    return value


def sha(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value):
        raise Rejected("Invalid media identity.")
    return value


def text(value, maximum):
    if not isinstance(value, str) or not value.strip() or len(value) > maximum or any(ord(c) < 32 for c in value):
        raise Rejected("Invalid shared label.")
    return value


def number(value, minimum=0, maximum=86400):
    if type(value) not in (int, float) or not math.isfinite(value) or not minimum <= value <= maximum:
        raise Rejected("Invalid shared position/duration.")
    return value


def validate_base(value):
    if not isinstance(value, dict) or value.get("version") != 1:
        raise Rejected("Unsupported shared placement document.")
    project = identity(value.get("projectId"))
    markers, clips = value.get("markers"), value.get("clips")
    if not isinstance(markers, list) or len(markers) > 64 or not isinstance(clips, list) or len(clips) > 16 or not (markers or clips):
        raise Rejected("Select 1–64 markers and/or at most 16 ordinary audio clips.")
    ids = set()
    result = {"version": 1, "projectId": project, "markers": [], "clips": []}
    for marker in markers:
        key = identity(marker.get("id"))
        if key in ids:
            raise Rejected("Duplicate shared identity.")
        ids.add(key)
        result["markers"].append({"id": key, "time": number(marker.get("time")), "name": text(marker.get("name"), 200)})
    for clip in clips:
        key = identity(clip.get("id"))
        if key in ids:
            raise Rejected("Duplicate shared identity.")
        ids.add(key)
        result["clips"].append({"id": key, "trackId": identity(clip.get("trackId")), "start": number(clip.get("start")),
            "duration": number(clip.get("duration"), .000001), "offset": number(clip.get("offset")), "asset": sha(clip.get("asset")), "name": text(clip.get("name"), 200)})
        if result["clips"][-1]["start"] + result["clips"][-1]["duration"] > 86400:
            raise Rejected("A clip exceeds the 24-hour placement bound.")
    if len({c["asset"] for c in result["clips"]}) > 8:
        raise Rejected("A room admits at most eight immutable audio assets.")
    return result


def validate_operation(value):
    if not isinstance(value, dict) or len(canonical(value)) > 2048:
        raise Rejected("Shared edit exceeds its bound.")
    identity(value.get("id"))
    expected = value.get("expectedVersion")
    if type(expected) is not int or not 0 <= expected <= MAX_OPERATIONS:
        raise Rejected("Invalid shared object revision.")
    if value.get("kind") == "set":
        if set(value) != {"id", "kind", "target", "expectedVersion", "changes"} or not isinstance(value["changes"], dict):
            raise Rejected("Invalid shared placement edit.")
        identity(value["target"])
        if set(value["changes"]) == {"time", "name"}:
            number(value["changes"]["time"])
            text(value["changes"]["name"], 200)
        elif set(value["changes"]) == {"start"}:
            number(value["changes"]["start"])
        else:
            raise Rejected("Shared edits change only marker labels/times or clip positions.")
    elif value.get("kind") == "undo":
        if set(value) != {"id", "kind", "undoId", "expectedVersion"}:
            raise Rejected("Invalid shared Undo.")
        identity(value["undoId"])
    else:
        raise Rejected("Unsupported shared operation.")
    return value


def wav_info(data):
    if not 44 <= len(data) <= MAX_ASSET:
        raise Rejected("Shared WAV must be at most 8 MiB.")
    try:
        with wave.open(io.BytesIO(data), "rb") as reader:
            rate, channels, frames, width = reader.getframerate(), reader.getnchannels(), reader.getnframes(), reader.getsampwidth()
            if rate < 8000 or rate > 96000 or channels not in (1, 2) or width not in (2, 3, 4) or not 0 < frames <= rate * 30 or reader.getcomptype() != "NONE":
                raise Rejected("Share PCM16/24/32 mono/stereo WAV at 8–96 kHz, at most 30 seconds.")
            if len(reader.readframes(frames)) != frames * channels * width:
                raise Rejected("Shared WAV payload is incomplete.")
    except (wave.Error, EOFError):
        raise Rejected("Only complete integer PCM WAV assets are supported.")
    return {"rate": rate, "channels": channels, "frames": frames, "bytes": len(data)}


class Room:
    def __init__(self, root, bootstrap):
        self.root = plain(root)
        self.assets = plain(self.root / "assets")
        self.assets.mkdir(exist_ok=True)
        self.bootstrap = bootstrap
        self.lock = threading.RLock()
        with self.db() as db:
            db.executescript("""CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY,role TEXT NOT NULL,token TEXT NOT NULL UNIQUE,revoked INTEGER NOT NULL DEFAULT 0);
              CREATE TABLE IF NOT EXISTS objects(id TEXT PRIMARY KEY,kind TEXT NOT NULL,base TEXT NOT NULL,current TEXT NOT NULL,version INTEGER NOT NULL,lastOp TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS receipts(id TEXT PRIMARY KEY,payload TEXT NOT NULL,author TEXT NOT NULL,target TEXT NOT NULL,before TEXT NOT NULL,after TEXT NOT NULL,version INTEGER NOT NULL,revision INTEGER NOT NULL,undoneBy TEXT NOT NULL DEFAULT '');
              CREATE TABLE IF NOT EXISTS media(hash TEXT PRIMARY KEY,info TEXT NOT NULL);""")

    @contextmanager
    def db(self):
        with self.lock:
            db = sqlite3.connect(plain(self.root / "room.sqlite"), timeout=2)
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA secure_delete=ON")
            try:
                db.execute("BEGIN IMMEDIATE")
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise
            finally:
                db.close()

    def meta(self, db, key):
        row = db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def put(self, db, key, value):
        db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key, canonical(value)))

    def auth(self, db, token, owner=False):
        if self.meta(db, "deleted"):
            raise Rejected("This shared room was deleted.", 410)
        member = db.execute("SELECT * FROM members WHERE token=? AND revoked=0", (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
        if member is None or owner and member["role"] != "owner":
            raise Rejected("Membership was revoked or permission is insufficient.", 403)
        return member

    def create(self, token, base, author):
        if not secrets.compare_digest(token, self.bootstrap):
            raise Rejected("Owner permission required.", 403)
        base = validate_base(base)
        author = text(author, 100)
        with self.db() as db:
            if self.meta(db, "base") is not None or self.meta(db, "deleted"):
                raise Rejected("This host already has a room; resume it or start a new host.", 409)
            self.put(db, "base", base)
            self.put(db, "roomId", secrets.token_hex(16))
            self.put(db, "revision", 0)
            member = secrets.token_hex(16)
            db.execute("INSERT INTO members VALUES(?,?,?,0)", (member, "owner", hashlib.sha256(token.encode()).hexdigest()))
            self.put(db, "author:" + member, author)
            for kind in ("markers", "clips"):
                for value in base[kind]:
                    db.execute("INSERT INTO objects VALUES(?,?,?,?,0,'')", (value["id"], kind, canonical(value), canonical(value)))
            return self.snapshot(db, db.execute("SELECT * FROM members WHERE id=?", (member,)).fetchone())

    def snapshot(self, db, member):
        base = self.meta(db, "base")
        if base is None:
            raise Rejected("The room is not initialised.", 409)
        objects = [{"kind": row["kind"], "value": json.loads(row["current"]), "version": row["version"], "lastOp": row["lastOp"]} for row in db.execute("SELECT * FROM objects ORDER BY id")]
        media = [{"hash": row["hash"], **json.loads(row["info"]), "available": plain(self.assets / (row["hash"] + ".wav")).is_file()} for row in db.execute("SELECT * FROM media ORDER BY hash")]
        members = [{"id": row["id"], "role": row["role"], "revoked": bool(row["revoked"]), "author": self.meta(db, "author:" + row["id"])} for row in db.execute("SELECT id,role,revoked FROM members ORDER BY id")]
        last = db.execute("SELECT id FROM receipts WHERE author=? AND undoneBy='' ORDER BY revision DESC LIMIT 1", (member["id"],)).fetchone()
        return {"version": 1, "roomId": self.meta(db, "roomId"), "revision": self.meta(db, "revision"), "base": base,
                "baseHash": hashlib.sha256(canonical(base).encode()).hexdigest(), "objects": objects, "media": media,
                "memberId": member["id"], "role": member["role"], "members": members, "undoOp": last[0] if last else ""}

    def get(self, token):
        with self.db() as db:
            return self.snapshot(db, self.auth(db, token))

    def edit(self, token, operation):
        validate_operation(operation)
        opid = identity(operation.get("id"))
        payload = canonical(operation)
        with self.db() as db:
            member = self.auth(db, token)
            if member["role"] not in ("editor", "owner"):
                raise Rejected("This membership is read-only.", 403)
            receipt = db.execute("SELECT * FROM receipts WHERE id=?", (opid,)).fetchone()
            if receipt:
                if receipt["payload"] != payload or receipt["author"] != member["id"]:
                    raise Rejected("An operation ID was reused with different content/author.", 409)
                return {"accepted": opid, "duplicate": True, "snapshot": self.snapshot(db, member)}
            if self.meta(db, "revision") >= MAX_OPERATIONS:
                raise Rejected("This prototype room reached 1,024 accepted edits.", 409)
            undo = None
            if operation.get("kind") == "undo":
                undo = db.execute("SELECT * FROM receipts WHERE id=?", (identity(operation.get("undoId")),)).fetchone()
                if undo is None or undo["author"] != member["id"] or undo["undoneBy"]:
                    raise Rejected("Only your own un-reverted edit can be undone.", 409)
                target = undo["target"]
            elif operation.get("kind") == "set":
                target = identity(operation.get("target"))
            else:
                raise Rejected("Unsupported shared operation.")
            row = db.execute("SELECT * FROM objects WHERE id=?", (target,)).fetchone()
            if row is None:
                raise Rejected("The shared object no longer exists.", 409)
            expected = operation.get("expectedVersion")
            if type(expected) is not int or expected != row["version"] or undo is not None and row["lastOp"] != undo["id"]:
                return {"conflict": opid, "error": "The shared object changed. Your edit is retained; review/discard it explicitly.", "snapshot": self.snapshot(db, member)}
            before = json.loads(row["current"])
            after = dict(before)
            if undo is not None:
                after = json.loads(undo["before"])
            elif row["kind"] == "markers":
                changes = operation.get("changes", {})
                if not isinstance(changes, dict) or set(changes) != {"time", "name"}:
                    raise Rejected("Marker edits set only time and label.")
                after.update(time=number(changes["time"]), name=text(changes["name"], 200))
            else:
                changes = operation.get("changes", {})
                if not isinstance(changes, dict) or set(changes) != {"start"}:
                    raise Rejected("Clip edits set only timeline placement.")
                after["start"] = number(changes["start"], 0, 86400 - after["duration"])
            version, revision = row["version"] + 1, self.meta(db, "revision") + 1
            db.execute("UPDATE objects SET current=?,version=?,lastOp=? WHERE id=?", (canonical(after), version, opid, target))
            db.execute("INSERT INTO receipts VALUES(?,?,?,?,?,?,?,?,'')", (opid, payload, member["id"], target, canonical(before), canonical(after), version, revision))
            if undo is not None:
                db.execute("UPDATE receipts SET undoneBy=? WHERE id=?", (opid, undo["id"]))
            self.put(db, "revision", revision)
            return {"accepted": opid, "duplicate": False, "snapshot": self.snapshot(db, member)}

    def invite(self, token, role, author):
        if role not in ("editor", "viewer"):
            raise Rejected("Invite an editor or viewer.")
        author = text(author, 100)
        with self.db() as db:
            self.auth(db, token, True)
            if db.execute("SELECT COUNT(*) FROM members WHERE revoked=0").fetchone()[0] >= 2:
                raise Rejected("Two memberships already exist. Revoke the guest before inviting another.", 409)
            # Keep revoked membership/audit growth bounded as well.
            if db.execute("SELECT COUNT(*) FROM members").fetchone()[0] >= 16:
                raise Rejected("This prototype room reached its invitation limit.", 409)
            member, secret = secrets.token_hex(16), secrets.token_urlsafe(32)
            db.execute("INSERT INTO members VALUES(?,?,?,0)", (member, role, hashlib.sha256(secret.encode()).hexdigest()))
            self.put(db, "author:" + member, author)
            return {"memberId": member, "token": secret}

    def revoke(self, token, member):
        member = identity(member)
        with self.db() as db:
            owner = self.auth(db, token, True)
            if member == owner["id"]:
                raise Rejected("Delete the room to retire its owner.")
            if not db.execute("SELECT 1 FROM members WHERE id=?", (member,)).fetchone():
                raise Rejected("Unknown membership.")
            db.execute("UPDATE members SET revoked=1 WHERE id=?", (member,))
            return self.snapshot(db, owner)

    def upload(self, token, key, data):
        key = sha(key)
        if hashlib.sha256(data).hexdigest() != key:
            raise Rejected("Shared media failed its content hash.")
        info = wav_info(data)
        with self.db() as db:
            member = self.auth(db, token)
            if member["role"] not in ("owner", "editor"):
                raise Rejected("This membership cannot upload media.", 403)
            if key not in {c["asset"] for c in self.meta(db, "base")["clips"]}:
                raise Rejected("Only media explicitly referenced by this room can be uploaded.")
            existing = db.execute("SELECT * FROM media WHERE hash=?", (key,)).fetchone()
            published = [plain(file) for file in self.assets.glob("*.wav")]
            destination = plain(self.assets / (key + ".wav"))
            size = sum(file.stat().st_size for file in published)
            replacement_size = destination.stat().st_size if destination.exists() else 0
            if size - replacement_size + len(data) > MAX_MEDIA or not destination.exists() and len(published) >= 8 or not existing and db.execute("SELECT COUNT(*) FROM media").fetchone()[0] >= 8:
                raise Rejected("The room media quota is full.", 409)
            for c in self.meta(db, "base")["clips"]:
                if c["asset"] == key and c["offset"] + c["duration"] > info["frames"] / info["rate"] + .5 / info["rate"]:
                    raise Rejected("A shared clip extends beyond this WAV.")
            atomic(self.assets / (key + ".wav"), data)
            db.execute("INSERT OR REPLACE INTO media VALUES(?,?)", (key, canonical(info)))
            return self.snapshot(db, member)

    def download(self, token, key):
        key = sha(key)
        with self.db() as db:
            self.auth(db, token)
            if not db.execute("SELECT 1 FROM media WHERE hash=?", (key,)).fetchone():
                raise Rejected("This shared media is missing.", 404)
            file = plain(self.assets / (key + ".wav"))
            if not file.is_file() or file.stat().st_size > MAX_ASSET:
                raise Rejected("This shared media is missing or changed.", 404)
            data = file.read_bytes()
            if hashlib.sha256(data).hexdigest() != key:
                raise Rejected("This shared media changed; it will not be transferred.", 409)
            return data

    def delete(self, token):
        with self.db() as db:
            self.auth(db, token, True)
            for file in self.assets.iterdir():
                plain(file)
                if file.is_file():
                    file.unlink()
            for table in ("members", "objects", "receipts", "media", "meta"):
                db.execute("DELETE FROM " + table)
            self.put(db, "deleted", True)
        with self.lock, closing(sqlite3.connect(self.root / "room.sqlite")) as db:
            db.execute("VACUUM")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    def log_message(self, *args):
        pass
    def reply(self, status, value, binary=False):
        data = value if binary else canonical(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "audio/wav" if binary else "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)
    def run_request(self):
        try:
            token = self.headers.get("Authorization", "")
            if not token.startswith("Bearer ") or len(token) > 200:
                raise Rejected("Membership required.", 403)
            token = token[7:]
            room = self.server.room
            if self.command == "GET":
                if self.path == "/snapshot":
                    self.reply(200, {"success": True, "snapshot": room.get(token)})
                elif re.fullmatch(r"/assets/[a-f0-9]{64}", self.path):
                    self.reply(200, room.download(token, self.path.split("/")[-1]), True)
                else:
                    raise Rejected("Unknown room request.", 404)
                return
            length = self.headers.get("Content-Length", "")
            if not length.isdecimal() or not 0 < int(length) <= (MAX_ASSET if self.path.startswith("/assets/") else 131072):
                raise Rejected("Request exceeds the prototype size bound.", 413)
            # Authenticate before receiving potentially large/private request bodies.
            if self.path != "/room":
                with room.db() as db:
                    room.auth(db, token)
            elif not secrets.compare_digest(token, room.bootstrap):
                raise Rejected("Owner permission required.", 403)
            data = self.rfile.read(int(length))
            if len(data) != int(length):
                raise Rejected("Incomplete room request.")
            if re.fullmatch(r"/assets/[a-f0-9]{64}", self.path):
                self.reply(200, {"success": True, "snapshot": room.upload(token, self.path.split("/")[-1], data)})
                return
            value = json.loads(data)
            if self.path == "/room":
                result = {"snapshot": room.create(token, value.get("base"), value.get("author"))}
            elif self.path == "/edit":
                result = room.edit(token, value)
            elif self.path == "/invite":
                result = room.invite(token, value.get("role"), value.get("author"))
            elif self.path == "/revoke":
                result = {"snapshot": room.revoke(token, value.get("memberId"))}
            elif self.path == "/delete":
                room.delete(token)
                result = {"deleted": True}
            else:
                raise Rejected("Unknown room request.", 404)
            self.reply(200, {"success": True, **result})
        except Rejected as error:
            self.reply(error.status, {"success": False, "error": str(error)})
        except (ValueError, TypeError, KeyError, AttributeError):
            self.reply(400, {"success": False, "error": "Malformed shared request."})
        except (OSError, sqlite3.Error):
            self.reply(503, {"success": False, "error": "Shared storage is unavailable. Recheck before retrying; accepted operation IDs are retained."})
    do_GET = run_request
    do_POST = run_request


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    def __init__(self, address, context, room):
        self.context, self.room = context, room
        self.slots = threading.BoundedSemaphore(8)
        super().__init__(address, Handler)
    def get_request(self):
        stream, address = super().get_request()
        stream.settimeout(3)
        try:
            return self.context.wrap_socket(stream, server_side=True), address
        except BaseException:
            stream.close()
            raise
    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            request.close()
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise
    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()


def load_windows_identity(context, root):
    # CPython requires a filename for its key. The owner-only directory contains a
    # temporary decrypted key only while SSL loads it; persistent storage is DPAPI.
    key = root / "startup-key.pem"
    try:
        plain(key).unlink(missing_ok=True)
        # No random plaintext staging filename: stop/restart can remove this
        # exact owner-only temporary path even after an interrupted key write.
        with key.open("xb") as output:
            output.write(crypt(plain(root / "key.dpapi").read_bytes()))
        context.load_cert_chain(plain(root / "cert.pem"), key)
    finally:
        key.unlink(missing_ok=True)


def serve(root):
    root = plain(root)
    config_file = root / "host.secret"
    config = unseal(config_file) if config_file.exists() else {"token": secrets.token_urlsafe(32), "port": 0}
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    if os.name != "nt":
        # The TLS key stays encrypted even if the server dies while starting.
        password = crypt(plain(root / "password.secret").read_bytes())
        context.load_cert_chain(plain(root / "cert.pem"), plain(root / "server-key.pem"), password=password)
        del password
    else:
        load_windows_identity(context, root)
    server = Server(("127.0.0.1", config["port"]), context, Room(root, config["token"]))
    config.update(port=server.server_port, endpoint="https://localhost:" + str(server.server_port), cert=(root / "cert.pem").read_text(encoding="ascii"))
    seal(config_file, config)
    if os.name != "nt":
        # The network service needs no further credential operations.
        with open(os.devnull, "rb") as null:
            os.dup2(null.fileno(), 0)
    atomic(root / "ready.json", canonical({"success": True, "port": server.server_port}).encode())
    try:
        server.serve_forever(poll_interval=.1)
    finally:
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    args = parser.parse_args()
    try:
        serve(args.root)
    except Exception:
        atomic(args.root / "startup-error.json", b'{"success":false,"error":"The local TLS host could not start. Check Python/TLS, retained certificate validity and port availability."}')
        raise SystemExit(1)
