"""Native-owned one-shot TLS client; durable sealed queues survive lost replies.

Credentials/invitations never cross into the WebView or command line. Only explicit
upload actions send media. Polling sends the selected room's queued placement edits.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
import uuid
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))

from collaboration_private import atomic, plain, seal, unseal
from collaboration_server import canonical, identity, sha, wav_info, validate_base, validate_operation, Rejected, MAX_ASSET


class Denied(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def trust(config):
    endpoint = config.get("endpoint")
    if not isinstance(endpoint, str) or not re.fullmatch(r"https://localhost:[0-9]{1,5}", endpoint) or not 1024 <= int(endpoint.rsplit(":", 1)[1]) <= 65535:
        raise ValueError("This prototype accepts only a localhost TLS invitation.")
    cert = config.get("cert")
    if not isinstance(cert, str) or not 100 <= len(cert) <= 8192:
        raise ValueError("The invitation has no bounded TLS trust certificate.")
    context = ssl.create_default_context(cadata=cert)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    # The app-local invitation trusts an end-entity self-signed localhost cert,
    # not a CA hierarchy. Chain verification, hostname and expiry remain required.
    context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    return context


def request(config, route, value=None, binary=False):
    context = trust(config)
    data = value if isinstance(value, bytes) else canonical(value).encode() if value is not None else None
    req = urllib.request.Request(config["endpoint"] + route, data=data,
        headers={"Authorization": "Bearer " + config["token"], "Content-Type": "audio/wav" if isinstance(value, bytes) else "application/json"})
    # Explicitly bypass machine proxy configuration for the loopback-only service.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPSHandler(context=context), NoRedirect())
    try:
        with opener.open(req, timeout=4) as response:
            result = response.read((MAX_ASSET if binary else 262144) + 1)
            if len(result) > (MAX_ASSET if binary else 262144):
                raise ValueError("The shared response exceeded its bound.")
            return result if binary else json.loads(result)
    except urllib.error.HTTPError as error:
        # Fixed, bounded server messages. Never echo arbitrary URLs/credentials.
        body = error.read(8192)
        try:
            message = json.loads(body).get("error", "The shared request was rejected.")
        except (ValueError, AttributeError):
            message = "The shared request was rejected."
        raise Denied(error.code, str(message)[:1000])


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Collaboration redirects are not permitted.")


def state(config, connection):
    return {"success": True, "connectionId": connection, "snapshot": config.get("snapshot"), "pending": config.get("queue", []),
            "status": config.get("status", "offline"), "error": config.get("error", ""), "conflict": config.get("conflict", "")}


def sync(config, file, connection):
    try:
        snapshot = request(config, "/snapshot")["snapshot"]
        if snapshot["roomId"] != config["roomId"]:
            raise ValueError("The server returned another shared room.")
        config.update(snapshot=snapshot, status="online", error="", conflict="")
        # Bound work per poll. The next request replays the identical persisted ID.
        for _ in range(4):
            queue = config.get("queue", [])
            if not queue:
                break
            reply = request(config, "/edit", queue[0])
            config["snapshot"] = reply["snapshot"]
            if reply.get("conflict"):
                config.update(conflict=queue[0]["id"], error=reply["error"])
                break
            if reply.get("accepted") != queue[0]["id"]:
                raise ValueError("The shared server did not acknowledge this operation.")
            config["queue"] = queue[1:]
            seal(file, config)
    except Denied as error:
        config.update(status="revoked" if error.status == 403 else "deleted" if error.status == 410 else "blocked", error=str(error))
        if error.status == 410:
            config.update(snapshot=None, queue=[], conflict="")
    except (urllib.error.URLError, TimeoutError, OSError):
        config.update(status="offline", error="The local TLS host is unavailable or its certificate could not be verified. Queued edits remain retained; reconnect without disabling verification.")
    seal(file, config)
    return state(config, connection)


def connect(root, options, host=False):
    connection = identity(options["connectionId"])
    file = plain(root / "clients" / (connection + ".secret"))
    if file.exists():
        raise ValueError("This connection already exists. Reopen it explicitly.")
    if len(list(file.parent.glob("*.secret"))) >= 8:
        raise ValueError("Eight local connections are retained. Forget one explicitly.")
    if host:
        config = unseal(plain(root / "hosts" / identity(options["hostId"]) / "host.secret"))
        snapshot = request(config, "/snapshot")["snapshot"] if host == "owner" else request(config, "/room", {"base": validate_base(options["base"]), "author": options["author"]})["snapshot"]
    else:
        invite = plain(options["invitePath"])
        if not invite.is_file() or invite.stat().st_size > 16384:
            raise ValueError("Choose a private .oscollab invitation of at most 16 KiB.")
        config = json.loads(invite.read_text(encoding="utf-8-sig"))
        if config.get("format") != "openstudio-local-collaboration" or config.get("version") != 1:
            raise ValueError("Unsupported collaboration invitation.")
        snapshot = request(config, "/snapshot")["snapshot"]
        if snapshot["roomId"] != config["roomId"]:
            raise ValueError("The invitation belongs to another room.")
    validate_base(snapshot["base"])
    config = {"endpoint": config["endpoint"], "cert": config["cert"], "token": config["token"], "roomId": snapshot["roomId"],
              "snapshot": snapshot, "queue": [], "status": "online", "error": "", "conflict": ""}
    seal(file, config)
    return state(config, connection)


def action(root, name, options):
    root = plain(root)
    if name in ("collabCreate", "collabOwner", "collabJoin"):
        return connect(root, options, "owner" if name == "collabOwner" else "create" if name == "collabCreate" else False)
    if name == "collabList":
        clients, hosts = [], []
        for file in sorted((root / "clients").glob("*.secret"))[:9]:
            config = unseal(file)
            snapshot = config.get("snapshot")
            clients.append({"id": file.stem, "roomId": config["roomId"], "projectId": snapshot["base"]["projectId"] if snapshot else "", "role": snapshot["role"] if snapshot else "deleted", "pending": len(config["queue"])})
        for folder in sorted((root / "hosts").iterdir()) if (root / "hosts").exists() else []:
            if folder.is_dir() and (folder / "host.secret").is_file():
                identity(folder.name)
                hosts.append(folder.name)
        if len(clients) > 8 or len(hosts) > 8:
            raise ValueError("The prototype local catalogue exceeds its bound.")
        return {"success": True, "clients": clients, "hosts": hosts}
    if name == "collabForgetHost":
        import sqlite3
        import shutil
        from contextlib import closing
        host = identity(options["hostId"])
        folder = plain(root / "hosts" / host)
        if folder.parent != plain(root / "hosts"):
            raise ValueError("Invalid host directory.")
        with closing(sqlite3.connect(plain(folder / "room.sqlite"))) as db:
            row = db.execute("SELECT value FROM meta WHERE key='deleted'").fetchone()
            base = db.execute("SELECT value FROM meta WHERE key='base'").fetchone()
            if base is not None and (not row or json.loads(row[0]) is not True):
                raise ValueError("Delete the room before forgetting its stopped host. Empty interrupted hosts can also be removed.")
        for child in folder.rglob("*"):
            plain(child)
        shutil.rmtree(folder)
        return {"success": True, "forgotten": True}
    connection = identity(options["connectionId"])
    file = plain(root / "clients" / (connection + ".secret"))
    config = unseal(file)
    if name == "collabForget":
        file.unlink()
        return {"success": True, "forgotten": True}
    if name == "collabQueue":
        if len(config["queue"]) >= 32:
            raise ValueError("32 edits are queued. Reconnect or explicitly discard an edit first.")
        if config.get("snapshot", {}).get("role") not in ("owner", "editor") or config.get("status") in ("revoked", "deleted"):
            raise ValueError("This connection cannot edit the shared room.")
        operation = validate_operation(options["operation"])
        identity(operation["id"])
        if any(q["id"] == operation["id"] for q in config["queue"]):
            raise ValueError("This edit is already queued. Recheck it instead of creating it again.")
        if len(canonical(operation)) > 2048:
            raise ValueError("The queued edit exceeds its bound.")
        config["queue"].append(operation)
        seal(file, config)  # Durable before any network write.
        return sync(config, file, connection)
    if name == "collabPoll":
        return sync(config, file, connection)
    if name == "collabDiscard":
        if not config["queue"] or config["queue"][0]["id"] != options["operationId"]:
            raise ValueError("Review the current first queued edit before discarding it.")
        config["queue"] = config["queue"][1:]
        config.update(conflict="", error="")
        seal(file, config)
        return state(config, connection)
    if name == "collabInvite":
        path = plain(options["filePath"])
        if path.exists():
            raise ValueError("Choose a new private invitation file; nothing is overwritten.")
        reply = request(config, "/invite", {"role": options["role"], "author": options["author"]})
        invite = {"format": "openstudio-local-collaboration", "version": 1, "endpoint": config["endpoint"], "cert": config["cert"], "roomId": config["roomId"], "token": reply["token"]}
        try:
            with path.open("xb") as output:
                output.write(canonical(invite).encode())
                output.flush()
                import os
                os.fsync(output.fileno())
        except BaseException:
            request(config, "/revoke", {"memberId": reply["memberId"]})
            raise
        return sync(config, file, connection)
    if name == "collabRevoke":
        config["snapshot"] = request(config, "/revoke", {"memberId": options["memberId"]})["snapshot"]
        seal(file, config)
        return state(config, connection)
    if name == "collabUpload":
        source = plain(options["filePath"])
        expected = sha(options["asset"])
        if not source.is_file() or source.stat().st_size > MAX_ASSET:
            raise ValueError("Choose the selected room's PCM WAV of at most 8 MiB.")
        data = source.read_bytes()
        wav_info(data)
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("The selected media changed. No bytes were uploaded.")
        config["snapshot"] = request(config, "/assets/" + expected, data)["snapshot"]
        seal(file, config)
        return state(config, connection)
    if name == "collabDownload":
        expected = sha(options["asset"])
        data = request(config, "/assets/" + expected, binary=True)
        wav_info(data)
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("The downloaded WAV failed its content hash.")
        path = plain(root / "downloads" / (expected + ".wav"))
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError("The retained download changed. Preserve/relink it explicitly before retrying.")
        cached = list(path.parent.glob("*.wav"))
        if not path.exists() and (len(cached) >= 64 or sum(plain(p).stat().st_size for p in cached) + len(data) > 256 * 1024 * 1024):
            raise ValueError("Retained downloads reached 64 assets / 256 MiB. Preserve referenced files and clean up unused copies explicitly.")
        atomic(path, data)
        return {"success": True, "filePath": str(path), "sha256": expected}
    if name == "collabDelete":
        request(config, "/delete", {})
        config.update(snapshot=None, queue=[], status="deleted", error="", conflict="")
        seal(file, config)
        return {"success": True, "deleted": True}
    raise ValueError("Unknown collaboration action.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--request", type=Path, required=True)
    parser.add_argument("--result", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.request.stat().st_size > 262144:
            raise ValueError("Collaboration request exceeds its bound.")
        options = json.loads(plain(args.request).read_text(encoding="utf-8"))
        result = action(args.root, options.pop("action"), options)
    except (ValueError, Rejected, Denied) as error:
        result = {"success": False, "error": str(error)[:1000]}
    except Exception:
        result = {"success": False, "error": "The local collaboration request failed. Recheck the retained connection/queue before retrying."}
    atomic(args.result, canonical(result).encode())
    raise SystemExit(0 if result["success"] else 1)
