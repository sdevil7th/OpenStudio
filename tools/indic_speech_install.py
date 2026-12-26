"""Install verified snapshots in an isolated desktop environment. Only explicit setup uses the network."""
from fnmatch import fnmatchcase
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request

from voice_clone import ProtocolError, digest, disable_hub_login, file_identity, plain, stream_digest, unprotect, write_json

MANIFEST = Path(__file__).with_name("indic-speech-models.json")
# datasets has an open-ended Arrow dependency. Its newer Windows wheels
# require NumPy 2 at import time, while this IndicF5 runtime needs NumPy 1.
INDICF5_ARROW_VERSION = "19.0.1"


def spec_for(provider):
    spec = json.loads(MANIFEST.read_text(encoding="utf-8"))["providers"].get(provider)
    if not spec:
        raise ProtocolError("Unknown Indian speech provider.")
    return spec


def relative(name):
    if (not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9_./-]+", name)
            or any(p in ("", ".", "..") for p in name.split("/"))):
        raise ProtocolError("Invalid model asset path.")
    return PurePosixPath(name)


class HubRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme != "https":
            raise ProtocolError("The model host redirected to an insecure connection.")
        redir = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redir is not None and urllib.parse.urlsplit(req.full_url).netloc != urllib.parse.urlsplit(newurl).netloc:
            redir.remove_header("Authorization")
        return redir


def hub_read_token():
    # Follow the Hub CLI's active login location without importing the model runtime.
    if os.environ.get("HF_HUB_DISABLE_IMPLICIT_TOKEN", "").strip().upper() in {"1","ON","YES","TRUE"}:
        return ""
    token = (os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN") or "").strip()
    if token:
        return token
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    home = Path(os.environ.get("HF_HOME") or cache / "huggingface")
    path = Path(os.environ.get("HF_TOKEN_PATH") or home / "token").expanduser()
    try:
        return path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    except (OSError, UnicodeError):
        raise ProtocolError("OpenStudio could not read the local Hugging Face sign-in. Check the account and token file permissions.") from None


def open_url(url):
    req = urllib.request.Request(url)
    target = urllib.parse.urlsplit(url)
    hub = target.scheme == "https" and target.netloc == "huggingface.co"
    token = hub_read_token() if hub else ""
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        return urllib.request.build_opener(HubRedirect).open(req, timeout=90)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403) and hub and urllib.parse.urlsplit(error.url).netloc == target.netloc:
            if not token:
                raise ProtocolError("This download was sent without a Hugging Face sign-in. If your account already has access, run hf auth login on this computer or choose a downloaded model folder.") from None
            raise ProtocolError("Hugging Face denied this download with the current sign-in. Check the active account, model access and read permissions for gated models.") from None
        raise ProtocolError("The pinned model host did not return the requested asset.") from None
    except urllib.error.URLError:
        raise ProtocolError("The model host could not be reached. Check the connection and retry setup.") from None


def fetch_json(url):
    with open_url(url) as stream:
        data = stream.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise ProtocolError("The pinned repository inventory is too large.")
    return json.loads(data)


def select_item(name, rules):
    return any(fnmatchcase(name, pattern) for pattern in rules)


def catalog(spec):
    data = fetch_json("https://huggingface.co/api/models/{}/revision/{}?blobs=true".format(spec["repository"], spec["revision"]))
    if data.get("sha") != spec["revision"]:
        raise ProtocolError("The model host returned an unexpected snapshot revision.")
    entries = []
    for item in data["siblings"]:
        name = item["rfilename"]
        if not select_item(name, spec["files"]):
            continue
        relative(name)
        lfs = item.get("lfs") or {}
        size = lfs.get("size", item.get("size"))
        sha = lfs.get("sha256") or item.get("blobId")
        if type(size) is not int or not 0 <= size <= 8 * 1024**3 or not isinstance(sha, str):
            raise ProtocolError("The model host did not supply a verifiable inventory.")
        if not re.fullmatch(r"[a-f0-9]{64}" if lfs else r"[a-f0-9]{40}", sha):
            raise ProtocolError("The model host supplied an invalid content identity.")
        entries.append((name, size, sha, asset_url(spec, name)))
    if not 0 < len(entries) <= 512 or sum(item[1] for item in entries) > 10 * 1024**3:
        raise ProtocolError("The pinned model inventory exceeds the install bounds.")
    return entries


def asset_url(spec, name):
    return "https://huggingface.co/{}/resolve/{}/{}".format(spec["repository"], spec["revision"], urllib.parse.quote(name))


def previous_catalog(spec, records, prefix):
    entries = []
    for item in records:
        installed = item["path"]
        if not installed.startswith(prefix):
            continue
        name = installed[len(prefix):]
        if not select_item(name, spec["files"]) and select_item("checkpoint/" + name, spec["files"]):
            name = "checkpoint/" + name
        if select_item(name, spec["files"]):
            entries.append((name, item["size"], item["sha256"], asset_url(spec, name)))
    return entries


def reuse_asset(source, dest, size, expected):
    """Link across staging on the same volume, copy on other filesystems, and verify before use."""
    try:
        original = plain(source)
        if not original.is_file() or original.stat().st_size != size:
            return None
        try:
            os.link(original, dest)
        except OSError:
            with original.open("rb") as src, dest.open("xb") as target:
                shutil.copyfileobj(src, target, 1024 * 1024)
        sha = digest(dest)
        if len(expected) == 40:
            git = hashlib.sha1(b"blob " + str(size).encode("ascii") + b"\0")
            with dest.open("rb") as stream:
                while block := stream.read(1024 * 1024):
                    git.update(block)
            matched = git.hexdigest() == expected
        else:
            matched = sha == expected
        if matched:
            return sha
    except (OSError, ProtocolError):
        pass
    dest.unlink(missing_ok=True)
    return None


def install_snapshot(model, spec, source=None, prefix="", *, previous=None, old_model=None, stats=None):
    records = []
    # Local imports always verify the selected folder itself, even when a previous pack exists.
    # A protected inventory can authenticate existing bytes without another metadata request.
    entries = previous_catalog(spec, previous, prefix) if previous is not None else catalog(spec)
    for name, size, expected, url in entries:
        # BanglaTTS(root=...) expects adapter/ beside pretrained_models/.
        dest_name = prefix + name.removeprefix("checkpoint/")
        dest = plain(model / relative(dest_name))
        dest.parent.mkdir(parents=True, exist_ok=True)
        if source is None and old_model is not None:
            reused = reuse_asset(old_model / dest_name, dest, size, expected)
            if reused:
                records.append({"path": dest_name, "size": size, "sha256": reused})
                if stats is not None:
                    stats["reusedModelBytes"] += size
                continue
        sha = hashlib.sha256()
        git = hashlib.sha1(b"blob " + str(size).encode("ascii") + b"\0") if len(expected) == 40 else None
        if source is None:
            opened = open_url(url)
        else:
            local = source / relative(name)
            if not local.is_file() or local.stat().st_size != size:
                raise ProtocolError("The selected snapshot is missing a required file or contains a Git LFS pointer.")
            # Hugging Face cache snapshots legitimately link into a separate blob directory.
            # We never import or execute from the selected folder. Copy verified bytes only.
            opened = local.open("rb")
        with opened as stream, dest.open("xb") as out:
            count = 0
            while block := stream.read(1024 * 1024):
                count += len(block)
                if count > size:
                    raise ProtocolError("A model asset exceeded its pinned size.")
                sha.update(block)
                if git:
                    git.update(block)
                out.write(block)
        if count != size or (git or sha).hexdigest() != expected:
            raise ProtocolError("A model asset failed its pinned content check.")
        records.append({"path": dest_name, "size": size, "sha256": sha.hexdigest()})
        if stats is not None:
            stats["downloadedModelBytes" if source is None else "importedModelBytes"] += size
    return records


def normalized_records(ready, spec):
    indexed = {}
    records = ready.get("files")
    if not isinstance(records, list) or not 1 <= len(records) <= 512:
        raise ProtocolError("Speech pack inventory is missing.")
    for item in records:
        name = str(relative(item["path"]))
        if (name in indexed or type(item["size"]) is not int or item["size"] < 0
                or not re.fullmatch(r"[0-9a-f]{64}", item["sha256"])):
            raise ProtocolError("Speech pack inventory is invalid.")
        indexed[name] = item
    if not set(spec["required"]).issubset(indexed):
        raise ProtocolError("The speech pack lacks required model, tokenizer or vocoder files.")
    return indexed


def protect_bytes(payload):
    """Only the native app can protect inventory records on POSIX."""
    if os.name != "nt":
        from desktop_protection import crypt
        return crypt(payload, True)
    import ctypes
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]
    memory = (ctypes.c_ubyte * len(payload)).from_buffer_copy(payload)
    source, dest = Blob(len(payload), memory), Blob()
    protect = ctypes.WinDLL("crypt32", use_last_error=True).CryptProtectData
    protect.argtypes = [ctypes.POINTER(Blob), wintypes.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p,
                        ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    if not protect(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(dest)):
        raise ProtocolError("Could not protect the speech data for this Windows user.")
    free = ctypes.WinDLL("kernel32", use_last_error=True).LocalFree
    free.argtypes = [ctypes.c_void_p]
    try:
        return ctypes.string_at(dest.data, dest.size)
    finally:
        free(dest.data)

def seal_receipt(root):
    """Bind the authenticated install inventory to the current account before loading any snapshot code."""
    sealed = protect_bytes(json.dumps({"version": 1, "sha256": digest(root / "ready.json")}).encode())
    with plain(root / "ready.proof").open("xb") as stream:
        stream.write(sealed)
        stream.flush()
        os.fsync(stream.fileno())


def installed_receipt(root, provider, verified_hash=None):
    spec = spec_for(provider)
    receipt = plain(root / "ready.json")
    proof = plain(root / "ready.proof")
    if (not proof.is_file() or not 0 < proof.stat().st_size <= 16384
            or not receipt.is_file() or not 0 < receipt.stat().st_size <= 256 * 1024):
        raise ProtocolError("The protected speech installation inventory is missing. Run setup again.")
    raw = receipt.read_bytes()
    if os.name == "nt":
        claim = unprotect(proof)
    elif verified_hash is not None:
        # Native generation authenticates the proof for every request and
        # passes its digest only in the same private frame as the reference.
        claim = {"version": 1, "sha256": verified_hash}
    else:
        # On setup the unpublished offline probe inherits the installer socket.
        from desktop_protection import crypt
        claim = json.loads(crypt(proof.read_bytes()))
    if claim != {"version": 1, "sha256": hashlib.sha256(raw).hexdigest()}:
        raise ProtocolError("The protected speech installation inventory changed. Run setup again.")
    ready = json.loads(raw)
    if (ready.get("version") != 1 or ready.get("id") != provider or ready.get("revision") != spec["revision"]
            or ready.get("device") not in ("cpu", "cuda") or ready.get("requirementsSha256") != digest(MANIFEST)):
        raise ProtocolError("Speech runtime identity changed. Run setup again.")
    normalized_records(ready, spec)
    return ready


def verify(root, provider, cache=None, verified_hash=None):
    ready = installed_receipt(root, provider, verified_hash)
    indexed = {item["path"]: item for item in ready["files"]}
    model = plain(root / "model")
    # Reject additional modules (including bytecode, extension modules and configs) in the import tree.
    seen = set()
    for directory, folders, names in os.walk(model):
        for item in folders:
            plain(Path(directory) / item)
        for name in names:
            seen.add((Path(directory) / name).relative_to(model).as_posix())
    if seen != indexed.keys():
        raise ProtocolError("Installed speech pack files changed. Run setup again.")
    identities = {}
    for name, item in indexed.items():
        with plain(model / name).open("rb") as stream:
            before = file_identity(stream)
            if before.size != item["size"]:
                raise ProtocolError("A speech pack asset failed size verification.")
            key = (item["sha256"], before)
            if not cache or before.changed is None or cache.get(name) != key:
                if stream_digest(stream) != item["sha256"] or file_identity(stream) != before:
                    raise ProtocolError("A speech pack asset failed checksum verification.")
            identities[name] = key
    if cache is not None and cache != identities:
        raise ProtocolError("The speech pack changed during this batch. Restart the batch.")
    return ready, identities


def python_command():
    # With --copies, venv records the invoked executable's parent as its
    # standard-library home. A versioned link in ~/.local/bin (e.g. uv)
    # points outside the installation and ensurepip then cannot load encodings.
    def interpreter(path):
        return str(Path(path).resolve()) if os.name != "nt" and Path(path).is_file() else path

    if sys.maxsize > 2**32 and sys.version_info[:2] in ((3, 10), (3, 11)):
        return [interpreter(sys.executable)]
    launcher = shutil.which("py") if os.name == "nt" else None
    probe_env = dict(os.environ, PYTHON_MANAGER_AUTOMATIC_INSTALL="false")
    disable_hub_login(probe_env)
    probe_env.pop("PYLAUNCHER_ALLOW_INSTALL", None)
    probe_env.pop("PYLAUNCHER_ALWAYS_INSTALL", None)
    for minor in (11, 10):
        version = "3." + str(minor)
        candidates = []
        for name in (("python" + version + "-64.exe", "python" + version + ".exe") if os.name == "nt" else ("python" + version,)):
            exe = shutil.which(name)
            if exe:
                candidates.append([interpreter(exe)])
        if launcher:
            candidates.append([launcher, "-" + version])
        probe = f"import sys;sys.exit(not (sys.maxsize > 2**32 and sys.version_info[:2] == (3,{minor})))"
        for command in candidates:
            try:
                ok = subprocess.run([*command, "-I", "-c", probe], env=probe_env,
                                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=8)
                if ok.returncode == 0:
                    return command
            except (OSError, subprocess.TimeoutExpired):
                pass
    raise ProtocolError("Install 64-bit Python 3.11 or 3.10 with venv, make its versioned command or launcher available, and retry setup.")


def install_env(env, spec, device):
    scratch = env.parent / "pip-work"
    scratch.mkdir(exist_ok=True)
    child_env = dict(os.environ, PIP_CONFIG_FILE=os.devnull, PIP_NO_INPUT="1",
                     TEMP=str(scratch), TMP=str(scratch), TMPDIR=str(scratch),
                     PIP_CACHE_DIR=str(scratch / "cache"), PIP_NO_CACHE_DIR="1")
    disable_hub_login(child_env, scratch=scratch)
    # Never pass the installer's private receipt socket to package tools or
    # their build scripts. Only the unpublished offline probe needs it.
    quiet = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                 check=True, env=child_env)
    try:
        subprocess.run([*python_command(), "-I", "-m", "venv", "--copies", str(env)], **quiet)
        python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        pip = [str(python), "-I", "-m", "pip", "--isolated", "--disable-pip-version-check", "install", "--no-cache-dir"]
        subprocess.run([*pip, "--index-url", "https://pypi.org/simple", "--only-binary=:all:",
                        "setuptools==75.8.0", "wheel==0.45.1", "pip==25.1.1"], **quiet)
        index = "https://download.pytorch.org/whl/" + ("cu124" if device == "cuda" else "cpu")
        if sys.platform == "darwin":
            index = "https://pypi.org/simple"
        subprocess.run([*pip, "--only-binary=:all:", "--index-url", index, "torch==" + spec["torch"],
                        "torchaudio==" + spec["torch"], "torchvision==0.21.0"], **quiet)
        sources = []
        for pinned, sha in spec["sources"].items():
            name, version = pinned.split("==")
            release = fetch_json("https://pypi.org/pypi/{}/{}/json".format(name, version))
            url = next((item["url"] for item in release["urls"] if item["digests"]["sha256"] == sha), None)
            if not url or urllib.parse.urlsplit(url).hostname != "files.pythonhosted.org":
                raise ProtocolError("A pinned speech runtime dependency could not be verified.")
            sources.append(name + " @ " + url + "#sha256=" + sha)
        # Explicit source archives are hash-pinned. All resolver-selected dependencies must have wheels.
        compatibility = [f"pyarrow=={INDICF5_ARROW_VERSION}"] if spec["repository"] == "ai4bharat/IndicF5" else []
        subprocess.run([*pip, "--index-url", "https://pypi.org/simple", "--only-binary=:all:", "--no-build-isolation",
                        *sources, *spec["packages"], *compatibility], **quiet)
        subprocess.run([str(python), "-I", "-m", "pip", "--isolated", "check"], **quiet)
        listing = subprocess.check_output([str(python), "-I", "-m", "pip", "--isolated", "--disable-pip-version-check",
                                           "list", "--format=json"], stdin=subprocess.DEVNULL,
                                          stderr=subprocess.DEVNULL, env=child_env)
        return python, {item["name"]: item["version"] for item in json.loads(listing)}
    except subprocess.CalledProcessError:
        raise ProtocolError("The isolated speech runtime could not be installed. Check Python, free space and package-index access.") from None


def owned(root, provider):
    marker = plain(root / ".openstudio-pack")
    return marker.is_file() and marker.stat().st_size == len(provider) and marker.read_bytes() == provider.encode("ascii")


def probe_installation(python, root, provider):
    """Load the candidate through the offline worker before publishing its directory."""
    result = root / "probe.json"
    result.unlink(missing_ok=True)
    probe_env = os.environ.copy()
    disable_hub_login(probe_env, scratch=root / "pip-work")
    process = subprocess.run([str(python), "-I", str(Path(__file__).with_name("indic_speech.py")), "--probe",
                              "--provider", provider, "--root", str(root), "--result", str(result)],
                             env=probe_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        reply = json.loads(result.read_bytes()) if result.is_file() and result.stat().st_size <= 4096 else None
    except (OSError, ValueError):
        reply = None
    finally:
        result.unlink(missing_ok=True)
    if process.returncode == 0 and isinstance(reply, dict) and reply.get("success") is True:
        return
    detail = reply.get("probeImport") if isinstance(reply, dict) else None
    if isinstance(detail, dict):
        fields = [f"{key}={detail[key]}" for key in ("module", "symbol", "caller")
                  if isinstance(detail.get(key), str) and len(detail[key]) <= 120
                  and re.fullmatch(r"[A-Za-z_]\w*(?:\.\w+)*", detail[key])]
        if fields:
            raise ProtocolError("Offline model import failed (" + ", ".join(fields) + ").")
    # Only expose fixed diagnostics from our verifier, never third-party exception text.
    if isinstance(reply, dict) and reply.get("error") in (
        "Installed speech pack files changed. Run setup again.",
        "A speech pack asset failed size verification.",
        "A speech pack asset failed checksum verification.",
        "The selected speech device is unavailable.",
    ):
        raise ProtocolError(reply["error"])
    raise ProtocolError("Speech pack failed its offline model-load check. Verify the selected device and runtime.")


def setup(root, provider, source, device, *, retain_failed_probe=None):
    if device not in ("cpu", "cuda") or (device == "cuda" and sys.platform == "darwin"):
        raise ProtocolError("Choose CPU on this computer. CUDA needs a supported NVIDIA device.")
    root = plain(root)
    if root.name != provider:
        raise ProtocolError("The selected speech installation folder is invalid.")
    spec = spec_for(provider)
    root.parent.mkdir(parents=True, exist_ok=True)
    backup = plain(root.with_name(provider + ".previous"))
    if backup.exists() and not owned(backup, provider):
        raise ProtocolError("A previous speech installation needs recovery before setup.")
    if backup.exists() and not root.exists():
        backup.rename(root)  # Recover interrupted swap before starting a new setup.
    if root.is_dir() and any(root.iterdir()) and not owned(root, provider):
        raise ProtocolError("The selected installation folder contains an unrecognized pack.")
    if source is not None and not source.is_dir():
        raise ProtocolError("Choose the folder containing the model snapshot.")
    python_command()
    if shutil.disk_usage(root.parent).free < spec["modelBytes"] + (10 if device == "cuda" else 5) * 1024**3:
        raise ProtocolError("Insufficient free space to stage the model and its isolated speech runtime.")
    stage = Path(tempfile.mkdtemp(prefix=provider + ".install-", dir=root.parent))
    try:
        (stage / ".openstudio-pack").write_bytes(provider.encode("ascii"))
        model = stage / "model"
        previous = None
        if owned(root, provider):
            try:
                previous = installed_receipt(root, provider)["files"]
            except (OSError, ValueError, KeyError, TypeError):
                pass  # A damaged receipt can be repaired against the pinned host inventory.
        stats = {"downloadedModelBytes": 0, "importedModelBytes": 0, "reusedModelBytes": 0}
        reuse = dict(previous=previous, old_model=root / "model" if root.is_dir() else None, stats=stats)
        files = install_snapshot(model, spec, source, **reuse)
        if "vocoder" in spec:
            local = source / "vocos" if source else None
            files.extend(install_snapshot(model, spec["vocoder"], local if local and local.is_dir() else None, "vocos/", **reuse))
        ready = {"version": 1, "id": provider, "revision": spec["revision"], "device": device,
                 "requirementsSha256": digest(MANIFEST), "files": files}
        normalized_records(ready, spec)
        python, ready["runtimePackages"] = install_env(stage / "env", spec, device)
        write_json(stage / "ready.json", ready)
        seal_receipt(stage)
        try:
            probe_installation(python, stage, provider)
        except ProtocolError:
            # Only the locked synthetic QA runner requests a retained candidate.
            # The normal installer still rolls back and discards a failed probe.
            if retain_failed_probe is not None:
                stage.rename(retain_failed_probe)
            raise
        if root.exists():
            if any(root.iterdir()):
                if not owned(root, provider):
                    raise ProtocolError("The current speech pack could not be verified for replacement.")
                # If a prior swap stopped just after publishing, preserve both
                # copies until a replacement has passed the offline probe.
                if backup.exists():
                    shutil.rmtree(backup)
                root.rename(backup)
            else:
                root.rmdir()
        try:
            stage.rename(root)
        except OSError:
            if backup.exists() and not root.exists():
                backup.rename(root)
            raise
        if backup.exists():
            shutil.rmtree(backup)
        return {"success": True, "ready": True, "provider": provider, "modelRevision": spec["revision"], "device": device, **stats}
    finally:
        if stage.exists():
            shutil.rmtree(stage)
