"""Opt-in macOS installer regression. See README.md before running."""
import argparse
import fcntl
import hashlib
import json
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile
import time

from build import build

MINIMAX = "minimax-music-3"
STABLE = "stable-audio-3-medium"
APPLE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"
ARCHIVE = "cpython-3.11.15-20260325-arm64.tar.gz"
ARCHIVE_SHA = "054a5e5645c87538df903aa5ffee9ae6b84323545b63bcd0e01285bda8898b6c"
STOP = "QA_STOP_BEFORE_WEIGHTS"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_bytes(data)


def layout(directory, model):
    """Tiny synthetic headers satisfy the app's layout checks, never model inference."""
    mini = model == MINIMAX
    write(directory / ("modular_model_index.json" if mini else "model_index.json"), b"{}")
    write(directory / "tokenizer/tokenizer_config.json", b"{}")
    write(directory / "scheduler/scheduler_config.json", b"{}")
    parts = (["language_model", "condition_encoder", "rvq_depth_decoder", "transformer", "vocoder"]
             if mini else ["vae", "transformer", "text_encoder", "duration_embedder"])
    header = b'{"fixture":{"dtype":"F32","shape":[256],"data_offsets":[0,1024]}}'
    header += b" " * (-len(header) % 8)
    for part in parts:
        write(directory / part / "config.json", b"{}")
        write(directory / part / "fixture.safetensors", len(header).to_bytes(8, "little") + header + bytes(1024))


def profile(root, name):
    data = root / name / "OpenStudio"
    write(data / ".qualification", b"isolated")
    write(data / "Projects/example.osproj", b'{"fixture":true}')
    write(data / "models/stem-test.ckpt", b"unrelated stem fixture")
    write(data / "generation-models/ace-test", b"unrelated generation fixture")
    for model in (MINIMAX, STABLE):
        write(data / "models" / model / "existing", model.encode())
    write(cache(data) / "hub/resume-test.incomplete", b"interrupted model transfer")
    return data


def runtime(data):
    return data / "diffusers-audio-runtime"


def cache(data):
    return runtime(data) / "setup-cache"


def fixtures(data):
    protected = [data / name for name in ("models", "Projects", "generation-models", "source")]
    protected.append(cache(data) / "hub/resume-test.incomplete")
    files = [f for p in protected for f in ([p] if p.is_file() else p.rglob("*")) if f.is_file()]
    return {str(f.relative_to(data)): sha(f) for f in files}


def environment(root, first=None, anonymous=False):
    home = root / "scratch"
    home.mkdir(exist_ok=True)
    # No ambient credentials, pip config, shell profile or personal caches.
    return dict(HOME=str(home), TMPDIR=str(home), XDG_CACHE_HOME=str(home / "cache"),
                OPENSTUDIO_ISSUE41_ROOT=str(root),
                PATH=(str(first.parent) + ":" if first else "") + APPLE_PATH,
                LANG="en_US.UTF-8", HF_HOME=str(home / "hf"), HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
                HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1", PYTHONDONTWRITEBYTECODE="1",
                PYTHONNOUSERSITE="1", PIP_NO_INPUT="1", PIP_CONFIG_FILE="/dev/null",
                PIP_DISABLE_PIP_VERSION_CHECK="1", PIP_CACHE_DIR=str(home / "pip"),
                OPENSTUDIO_QA_ANONYMOUS_ACCESS="1" if anonymous else "0")


def run(data, model, action, *, binary="candidate", first=None, anonymous=False):
    root = data.parents[1]
    directory = root / binary
    audit = root / "results.jsonl"
    original = fixtures(data)
    requests = data / "requests.jsonl"
    offset = requests.stat().st_size if requests.exists() else 0
    name = data.parent.name
    print(binary, name, model, action, flush=True)
    proc = subprocess.run([directory / "native", name, model, action], cwd=directory,
                          env=environment(root, first, anonymous), stdout=subprocess.PIPE,
                          text=True, check=True, timeout=1300)
    result = dict(profile=name, model=model, action=action, binary=binary, steps=[], requests=[])
    for line in proc.stdout.splitlines():
        key, value = line.split(" ", 1)
        if key == "step":
            result["steps"].append(json.loads(value))
        else:
            result[key] = json.loads(value)
    if requests.is_file():
        result["requests"] = [json.loads(line) for line in requests.read_bytes()[offset:].splitlines()]
    result["fixtures"] = fixtures(data)
    with audit.open("a", encoding="utf8") as out:
        print(json.dumps(result, sort_keys=True), file=out)
    if action == "import" and result.get("state") == "ready":
        # Publication moves the whole old snapshot to one session-specific backup.
        backup, = (data / "models").glob(f"{model}.previous-*")
        prefix = f"models/{model}/"
        expected = {k.replace(prefix, f"models/{backup.name}/", 1): v for k, v in original.items()}
        expected.update({prefix + k[len("source/"):]: v for k, v in original.items() if k.startswith("source/")})
        original = expected
    assert original == result["fixtures"], f"Fixture changed in {name}"
    assert all(req["model"] == model for req in result["requests"])
    if action != "download":
        assert not result["requests"], "Unexpected transfer or access probe"
    print(" ", result.get("state", result.get("rejected", "checked")), result.get("code", ""),
          result.get("error", "")[-120:], flush=True)
    return result


def baseline(root, deps, source, legacy):
    build(source, deps, root / "baseline")
    failure = "No matching distribution found for huggingface_hub==1.30.0"
    assert subprocess.check_output(["/usr/bin/python3", "-V"], text=True).startswith("Python 3.9.")
    for name, model in (("Retry", MINIMAX), ("Stale", STABLE)):
        data = profile(root, name)
        result = run(data, model, "download", binary="baseline")
        assert result["state"] == "error" and failure in result["error"] and not result["requests"]
        assert not result["after"]["runtimeReady"]
        if name == "Retry" and legacy:
            retry = run(data, STABLE, "download", first=legacy, binary="baseline")
            assert failure in retry["error"] and retry["before"]["python"] == result["after"]["python"]
        if name == "Stale":
            write(runtime(data) / ".openstudio-diffusers-audio-ready-v1", b"ready\n")
            assert run(data, model, "inspect", binary="baseline")["before"]["runtimeReady"]
    if legacy:
        data = profile(root, "Healthy")
        result = run(data, MINIMAX, "download", binary="baseline", first=legacy)
        assert result["after"]["runtimeReady"] and STOP in result["error"]


def check_ready(data, info):
    assert info["runtimeReady"] and info["model"]["runtimeReady"] and info["model"]["runtimeState"] == "ready"
    assert info["model"]["ready"] == info["model"]["modelReady"]
    python = Path(info["python"])
    assert str(python) == info["engine"] and python.is_file()
    assert python.is_relative_to(runtime(data))
    return python


def check_slot(data):
    base = runtime(data)
    active = json.loads((base / "active.json").read_text(encoding="utf-8-sig"))
    assert active["schemaVersion"] == 1 and len(active["recipeSha256"]) == 64
    name = active["slot"]
    assert name.startswith("env-") and len(name) == 36 and set(name[4:]) <= set("0123456789abcdef")
    python = base / name / "venv/bin/python3"
    assert python.resolve().is_relative_to(base / name)
    env = environment(data.parents[1])
    subprocess.run([python, "-I", "-B", "-c",
                    "import sys,platform; assert sys.version_info[:3] == (3,11,15) and platform.machine() == 'arm64'"],
                   env=env, check=True)
    subprocess.run([python, "-I", "-B", "-m", "pip", "check"], env=env, check=True)
    return python


def seed_cache(data, source):
    shutil.copyfile(cache(source) / ARCHIVE, cache(data) / ARCHIVE)
    shutil.copytree(cache(source) / "python-packages-v1", cache(data) / "python-packages-v1",
                    dirs_exist_ok=True)


def interrupt_setup(root, fresh):
    """Simulate an app crash with the real installer child still running."""
    data = profile(root, "Interrupted")
    seed_cache(data, fresh)
    layout(data / "models" / MINIMAX, MINIMAX)
    before = fixtures(data)
    base = runtime(data)
    # Unowned lookalikes must never be removed during recovery.
    untouched = base / ("env-" + "a" * 32) / "other"
    write(untouched, b"not an installer candidate")
    directory = root / "candidate"
    print("Interrupting the isolated installer host during package installation", flush=True)
    with subprocess.Popen([directory / "native", data.parent.name, MINIMAX, "repair"],
                          cwd=directory, env=environment(root), stdout=subprocess.PIPE, text=True) as proc:
        for line in proc.stdout:
            if line.startswith("step ") and "Installing the verified audio packages" in line:
                proc.kill()
                break
        assert proc.wait(timeout=10) == -9, "Installer did not reach the interruption point"
    started = time.monotonic()
    held = False
    with (base / ".setup.lock").open("a") as lock:
        while time.monotonic() - started < 120:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                held = True
                time.sleep(0.05)
        else:
            raise RuntimeError("The surviving installer child did not release the setup lock")
    print(f"Installer child held the lock for {time.monotonic() - started:.2f}s", flush=True)
    assert held and not (base / "active.json").exists() and fixtures(data) == before
    interrupted, = base.glob("env-*/.installing")
    assert not run(data, MINIMAX, "inspect")["before"]["runtimeReady"]
    result = run(data, MINIMAX, "repair")
    assert result["state"] == "ready" and check_slot(data) == check_ready(data, result["after"])
    assert not interrupted.parent.exists() and not list(base.glob("env-*/.installing"))
    assert untouched.read_bytes() == b"not an installer candidate" and fixtures(data) == before


def qualification(root, legacy, anonymous):
    fresh = profile(root, "Fresh Install")
    assert not run(fresh, MINIMAX, "repair")["started"]
    assert not run(fresh, MINIMAX, "unlicensed")["started"]
    first = run(fresh, MINIMAX, "download", anonymous=anonymous)
    assert not first["before"]["runtimeReady"] and first["started"]
    assert first["state"] == "error" and STOP in first["error"], first
    assert [r["access"] for r in first["requests"]] == [True, False]
    python = check_slot(fresh)
    assert python == check_ready(fresh, first["after"])
    assert all(r["python"] == str(python) for r in first["requests"])
    assert sha(cache(fresh) / ARCHIVE) == ARCHIVE_SHA
    second = run(fresh, STABLE, "download")
    assert STOP in second["error"] and second["requests"][-1]["access"] is False
    assert python == check_ready(fresh, second["before"]) == check_ready(fresh, second["after"])
    assert all(r["python"] == str(python) for r in second["requests"])

    # A real Stable Audio account is never used. First demonstrate the gated
    # response on the fresh runtime, then simulate a granted metadata request.
    reverse = profile(root, "Fresh Stable")
    seed_cache(reverse, fresh)
    if anonymous:
        denied = run(reverse, STABLE, "download", anonymous=True)
        assert "access was denied" in denied["error"] and not denied["after"]["runtimeReady"]
        assert not (runtime(reverse) / "active.json").exists()
        assert [r["access"] for r in denied["requests"]] == [True]
    granted = run(reverse, STABLE, "download")
    assert STOP in granted["error"] and granted["after"]["runtimeReady"]
    reverse_python = check_slot(reverse)
    reused = run(reverse, MINIMAX, "download", anonymous=anonymous)
    assert STOP in reused["error"] and reverse_python == check_ready(reverse, reused["after"])
    if anonymous:
        denied = run(reverse, STABLE, "download", anonymous=True)
        assert "access was denied" in denied["error"] and check_ready(reverse, denied["after"]) == reverse_python
        assert [r["access"] for r in denied["requests"]] == [True]

    if legacy:
        data = root / "Healthy/OpenStudio"
        layout(data / "models" / STABLE, STABLE)
        prior = runtime(data) / "bin/python3"
        cfg = runtime(data) / "pyvenv.cfg"
        before = (sha(cfg), prior.stat().st_ino)
        result = run(data, STABLE, "repair")
        assert result["state"] == "ready" and check_ready(data, result["after"]) == prior
        assert before == (sha(cfg), prior.stat().st_ino) and not (runtime(data) / "active.json").exists()

    repair_tests(root, fresh, legacy)
    interrupt_setup(root, fresh)


def repair_tests(root, fresh, legacy):
    for name, model in (("Retry", MINIMAX), ("Stale", STABLE), ("Dead", STABLE)):
        data = profile(root, name)
        layout(data / "models" / model, model)
        seed_cache(data, fresh)
        base = runtime(data)
        if name == "Dead":
            (base / "bin").mkdir()
            (base / "bin/python3").symlink_to(base / "gone")
            write(base / ".openstudio-diffusers-audio-ready-v1", b"ready\n")
        info = run(data, model, "inspect")["before"]
        assert not info["runtimeReady"] and not info["python"] and not info["engine"]
        assert info["model"]["runtimeState"] == ("incomplete" if name == "Dead" else "incompatible")
        if name == "Retry":
            assert not run(data, model, "unconfirmed")["started"]
            with (base / ".setup.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                busy = run(data, model, "repair")
                assert busy["state"] == "error" and busy["code"] == "diffusers_runtime_busy"
            assert not (base / "active.json").exists()
            assert run(data, model, "cancel")["state"] == "cancelled"
            assert not (base / "active.json").exists()
        if name == "Dead":
            # Preserve size while corrupting the bootstrap, and interrupt a wheel transfer.
            with (cache(data) / ARCHIVE).open("r+b") as archive:
                archive.write(b"invalid")
            wheel = next((cache(data) / "python-packages-v1").glob("anyio-*.whl"))
            write(wheel, b"partial")
            write(wheel.with_name(wheel.name + ".part"), b"partial")
            corrupt = run(data, model, "repair")
            assert corrupt["code"] == "diffusers_runtime_integrity"
            assert not (base / "active.json").exists() and not (cache(data) / ARCHIVE).exists()
        result = run(data, model, "repair", first=legacy if name == "Retry" else None)
        assert result["state"] == "ready" and result["after"]["model"]["ready"], result
        python = check_slot(data)
        assert check_ready(data, result["after"]) == python
        assert sha(cache(data) / ARCHIVE) == ARCHIVE_SHA
        if name == "Dead":
            assert sha(wheel) == sha(cache(fresh) / "python-packages-v1" / wheel.name)
            assert not wheel.with_name(wheel.name + ".part").exists()
        check = run(data, model, "preflight")
        assert check_ready(data, check["before"]) == python
        assert check["preflight"].get("modelId") == model and check["preflight"]["memory"], check
        assert check["worker"] == str(python) and check["retired"], check

    import_tests(root / "Retry/OpenStudio")


def import_tests(data):
    source = data / "source"
    layout(source, STABLE)
    # A linked folder must not pull an unrelated tree into the managed
    # model, even if the required model components themselves are valid.
    outside = data / "unrelated"
    write(outside / "marker", b"outside the model")
    link = source / "linked"
    link.symlink_to(outside, target_is_directory=True)
    rejected = run(data, STABLE, "import")
    assert rejected["state"] == "error" and "linked folders" in rejected["error"]
    assert not list((data / "models").glob(f"{STABLE}.import-*"))
    assert not list((data / "models").glob(f"{STABLE}.previous-*"))
    assert (outside / "marker").read_bytes() == b"outside the model"
    link.unlink()
    # Hub snapshots commonly store the weight data behind a file symlink.
    weight = source / "vae/fixture.safetensors"
    blob = outside / "weight"
    weight.rename(blob)
    weight.symlink_to(blob)
    result = run(data, STABLE, "import")
    assert result["state"] == "ready" and result["after"]["model"]["ready"]
    assert not (data / "models" / STABLE / "vae/fixture.safetensors").is_symlink()
    assert check_ready(data, result["before"]) == check_ready(data, result["after"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--deps", type=Path, required=True, help="Existing JUCE build/_deps")
    parser.add_argument("--baseline", required=True, type=Path, help="v0.1.09 git archive extracted to its own directory")
    parser.add_argument("--legacy-python", type=Path, help="Native Python 3.12 for a healthy legacy fixture")
    parser.add_argument("--work-dir", type=Path, default=Path("/private/tmp"),
                        help="Existing directory for isolated builds, downloads and test profiles")
    parser.add_argument("--anonymous-access", action="store_true", help="Check MiniMax and Stable Audio metadata on the Hub")
    parser.add_argument("--keep", action="store_true", help="Retain the isolated test profile and JSONL evidence")
    args = parser.parse_args()
    if not __debug__ or platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("Use an arm64 Mac with Python assertions enabled")
    if not args.work_dir.is_dir():
        parser.error("--work-dir must be an existing directory")
    work_dir = args.work_dir.resolve(strict=True)
    if shutil.disk_usage(work_dir).free < 10 * 1024**3:
        parser.error(f"Allow at least 10 GiB in {work_dir} for the isolated tests")
    root = Path(tempfile.mkdtemp(prefix="openstudio-issue41.", dir=work_dir))
    print("Working directory", root, flush=True)
    try:
        deps = args.deps.resolve()
        legacy = args.legacy_python.absolute() if args.legacy_python else None
        baseline(root, deps, args.baseline.resolve(), legacy)
        build(args.source.resolve(), deps, root / "candidate")
        qualification(root, legacy, args.anonymous_access)
        print("PASS native installer, fixture integrity and generation preflight")
    finally:
        if not args.keep:
            shutil.rmtree(root)


if __name__ == "__main__":
    main()
