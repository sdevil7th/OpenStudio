"""Bidirectional sync of complete, encrypted OpenStudio project graphs.

A local revision file is the durable queue. Neither side accepts an update to
an existing object. The encrypted local ledger is only for verification and
detecting rollback. No credential, plaintext or ledger crosses the provider API.
"""
from __future__ import annotations

import hashlib
import shutil
import time
from graphlib import CycleError, TopologicalSorter

from .contract import MARKER, MAX_FILES, Remote, RemoteFile, STATUS, SyncError, validate_name
from .files import (LEDGER, OVERHEAD, Directory, Envelope, bounds, check, digest,
                    parse, size_limit, valid_id)


def fingerprint(identity):
    check(isinstance(identity, str) and 0 < len(identity) <= 4096, "Missing destination identity.")
    return hashlib.sha256(identity.encode()).hexdigest()


def listing(remote: Remote):
    rows = remote.inventory()
    check(isinstance(rows, dict) and len(rows) <= MAX_FILES, "Remote file limit exceeded.")
    for name, entry in rows.items():
        validate_name(name)
        check(isinstance(entry, RemoteFile) and type(entry.size) is int and
              isinstance(entry.version, str) and 0 < len(entry.version) <= 1024)
    bounds({name: obj.size for name, obj in rows.items()})
    return rows


def fetch(remote, name, entry):
    data = remote.get(name, entry)
    check(isinstance(data, bytes) and len(data) == entry.size <= size_limit(name),
          "The downloaded file was incomplete.", retry=True)
    return data


def bind(folder: Directory, remote: Remote, key: Envelope, join: bool):
    identity = fingerprint(remote.inspect())
    files = listing(remote)
    local = folder.inventory()
    if join:
        check(MARKER in files, "The selected destination has no Studio project yet.")
        marker = fetch(remote, MARKER, files[MARKER])
        if local:
            check(MARKER in local and marker == folder.read(MARKER),
                  "The local folder belongs to another project. Choose an empty directory.")
    else:
        check(not files, "A project already exists here. Use --join to open it.")
        check(MARKER in local, "Select an existing OpenStudio Sync project folder.")
        marker = folder.read(MARKER)
    meta = key.marker(marker)
    # A new binding always has a durable ledger before its credentials can
    # authorize transfers. Losing that ledger later must never reset history.
    ledger = folder.path(LEDGER)
    if ledger.exists() or ledger.is_symlink():
        data = parse(key.unpack(folder.read(LEDGER)))
        check(data.get("version") == 1 and data.get("space") == meta["space"]
              and data.get("identity") == identity and isinstance(data.get("objects"), dict),
              "The local sync record belongs to a different project or destination. Use a fresh directory.")
    else:
        check(not folder.path(STATUS).exists(),
              "Missing local sync record. Preserve this folder and join from an empty directory.")
        folder.publish(LEDGER, key.seal({"version": 1, "space": meta["space"],
                                        "identity": identity, "objects": {}}))
    return {"identity": identity, "space": meta["space"], "marker": digest(marker)}


def generation(raw, identity, name):
    version = raw.get("version")
    check(type(version) is int and version in (1, 2))
    fields = {"version", "id", "project", "space", "parent", "saved", "title", "parts"}
    if version == 2:
        fields.add("resolved")
    check(set(raw) == fields)
    check(raw["space"] == identity["space"] and raw["project"] == identity["project"])
    check(raw["id"] == name[:-11] and valid_id(raw["id"]))
    check(type(raw["saved"]) is int and 0 < raw["saved"] < 8640000000000000)
    check(isinstance(raw["title"], str) and len(raw["title"]) <= 512)
    parent = raw["parent"]
    check(parent is None or valid_id(parent))
    dependencies = () if parent is None else (parent,)
    if version == 2:
        resolved = raw["resolved"]
        check(parent is not None and parent != raw["id"])
        check(isinstance(resolved, list) and 1 <= len(resolved) <= 511)
        check(all(valid_id(item) and item not in (raw["id"], parent) for item in resolved))
        check(len(set(resolved)) == len(resolved))
        dependencies += tuple(resolved)
    parts = raw["parts"]
    check(isinstance(parts, list) and 0 < len(parts) <= 1400)
    total = 0
    pages = {}
    for part in parts:
        check(isinstance(part, dict) and set(part) == {"id", "hash", "bytes"} and valid_id(part["id"]))
        size, sha = part["bytes"], part["hash"]
        check(type(size) is int and 0 < size <= 4 * 1048576 and isinstance(sha, str) and
              len(sha) == 70 and sha.startswith("pages:") and all(c in "0123456789abcdef" for c in sha[6:]))
        page = part["id"] + ".oschunk"
        check(pages.setdefault(page, (size, sha[6:])) == (size, sha[6:]))
        total += size
    check(total <= 1152 * 1048576)
    return dependencies, pages


def ordered(parents):
    """Publish the selected version and every resolved branch before their child."""
    # TopologicalSorter would treat an absent predecessor as another root.
    check(all(item in parents for edges in parents.values() for item in edges),
          "A revision parent has not arrived. Waiting.", retry=True)
    try:
        yield from TopologicalSorter(parents).static_order()
    except CycleError:
        raise SyncError("An invalid revision cycle was detected.") from None


class Project:
    def __init__(self, folder: Directory, provider: str, key: Envelope, binding: dict):
        self.folder = folder
        self.provider = provider
        self.key = key
        self.binding = binding
        self.summary = {"heads": [], "files": 0, "bytes": 0}
        # Do not replace unrelated bookkeeping files with the same names.
        for name in (STATUS, LEDGER):
            if folder.path(name).exists() or folder.path(name).is_symlink():
                prior = parse(key.unpack(folder.read(name)))
                check(prior.get("version") == 1 and prior.get("space") == binding["space"],
                      "This directory has unrelated sync bookkeeping.")

    def receipt(self, state):
        value = dict(self.summary, state=state, version=1, provider=self.provider,
                     space=self.binding["space"], time=int(time.time() * 1000))
        self.folder.publish(STATUS, self.key.seal(value))

    def _previous(self):
        check(self.folder.path(LEDGER).exists(),
              "Missing local sync record. Preserve this folder and join from an empty directory.")
        data = parse(self.key.unpack(self.folder.read(LEDGER)))
        check(data.get("version") == 1 and data.get("space") == self.binding["space"]
              and isinstance(data.get("objects"), dict) and data.get("identity") == self.binding["identity"],
              "The local sync record changed. Preserve this folder and join from an empty directory.")
        return data["objects"]

    def transfer(self, remote: Remote):
        folder = self.folder
        check(fingerprint(remote.inspect()) == self.binding["identity"], "The connected destination changed.")
        before = listing(remote)
        local = folder.inventory()
        previous = self._previous()
        check(previous.keys() <= local.keys() and previous.keys() <= before.keys(),
              "A verified file disappeared. Sync paused to prevent restoring a deletion or spreading data loss.")
        union = {name: row.size for name, row in before.items()}
        for name, size in local.items():
            check(union.setdefault(name, size) == size, "Conflicting immutable files. Both originals retained.")
        bounds(union)
        check(MARKER in union and (MARKER in local or not local) and (MARKER in before or not before),
              "The project identity is unavailable.")
        check(shutil.disk_usage(folder.root).free > sum(n for k, n in union.items() if k not in local) + 16 * 1048576,
              "Not enough local disk space. Free space before retrying.")
        self.receipt("checking")
        done, stamps = {}, {}
        uploaded, downloaded = set(), set()

        def remember(name, payload, entry):
            sha = digest(payload)
            old = previous.get(name)
            check(not old or old["sha"] == sha, "A previously verified immutable object changed. Sync paused.")
            check(stamps[name] == folder.stamp(name), "A file changed during upload. Checking again.", retry=True)
            done[name] = {"sha": sha, "stamp": list(stamps[name]), "version": entry.version if entry else None}

        def read(name):
            row = before.get(name)
            if name not in local:
                return fetch(remote, name, row)
            start = stamps[name] = folder.stamp(name)
            payload = folder.read(name)
            prior = previous.get(name)
            if row and not (prior and row.version == prior["version"] and prior["sha"] == digest(payload)):
                check(fetch(remote, name, row) == payload, "Conflicting ciphertext. Both versions were retained.")
            check(start == folder.stamp(name), "The editor is still writing a file.", retry=True)
            return payload

        def install(name, payload):
            if name not in local:
                stamps[name] = folder.publish(name, payload)
                downloaded.add(name)
            elif name not in before:
                remote.put(name, payload)
                uploaded.add(name)
            remember(name, payload, before.get(name))

        def verify_uploads(names):
            if not names:
                return
            actual = listing(remote)
            for name in names:
                row = actual.get(name)
                check(row, "Waiting for the provider to acknowledge a write.", retry=True)
                check(digest(fetch(remote, name, row)) == done[name]["sha"],
                      "Provider readback differs. No dependent revision was sent.")
                done[name]["version"] = row.version

        marker = read(MARKER)
        check(digest(marker) == self.binding["marker"], "The remote or local project changed.")
        meta = self.key.marker(marker)
        check(meta["space"] == self.binding["space"])
        manifests, parents, pages = {}, {}, {}
        for name in sorted(union):
            if not name.endswith(".osrevision"):
                continue
            data = read(name)
            dependencies, references = generation(parse(self.key.unpack(data)), meta, name)
            parents[name[:-11]] = dependencies
            manifests[name] = data
            for page, info in references.items():
                check(pages.setdefault(page, info) == info, "Different revisions disagree about an audio page.")
                check(union.get(page) == info[0] + OVERHEAD, "Waiting for referenced audio pages.", retry=True)
        order = list(ordered(parents))
        install(MARKER, marker)
        if MARKER in uploaded:
            verify_uploads([MARKER])
        # Ignore stray chunks. A directory is not an upload queue for unrelated data.
        for name, (size, sha) in pages.items():
            prior = previous.get(name)
            if prior and before[name].version == prior["version"] and list(folder.stamp(name)) == prior["stamp"] and prior.get("page") == sha:
                done[name] = prior
                continue
            data = read(name)
            plain = self.key.unpack(data)
            check(len(plain) == size and digest(plain) == sha, "An audio page failed validation. The local edit is safe.")
            install(name, data)
            done[name]["page"] = sha
        verify_uploads(uploaded - {MARKER})
        # The provider acknowledges each manifest in parent-first order. A
        # failed or delayed publication leaves an incomplete branch, which the
        # editor ignores until its ancestry arrives. Batch final readback to
        # avoid re-listing a 512-version project once per manifest.
        check(all(list(folder.stamp(n)) == v["stamp"] for n, v in done.items()),
              "A page changed while verifying media. Checking again.", retry=True)
        revisions = []
        for revision in order:
            name = revision + ".osrevision"
            install(name, manifests[name])
            if name in uploaded:
                revisions.append(name)
        verify_uploads(revisions)
        if not order:
            raise SyncError("Waiting for the first complete Studio version.", retry=True)

        if uploaded or downloaded:
            after = listing(remote)
            check(set(after) == set(before) | uploaded and all(after[n].version == v["version"] for n, v in done.items()),
                  "Another device changed this project during sync. Checking the new version.", retry=True)
        check(folder.inventory().keys() == local.keys() | downloaded and
              all(list(folder.stamp(n)) == v["stamp"] for n, v in done.items()),
              "The editor saved another change. Checking again.", retry=True)
        if done != previous:
            folder.publish(LEDGER, self.key.seal({"version": 1, "space": meta["space"],
                           "identity": self.binding["identity"], "objects": done}))
        ancestors = {item for edges in parents.values() for item in edges}
        self.summary = {"heads": sorted(set(parents) - ancestors),
                        "files": len(done), "bytes": sum(union[k] for k in done)}
        self.receipt("verified")
        return dict(self.summary, uploaded=len(uploaded), downloaded=len(downloaded))
