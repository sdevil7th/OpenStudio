"""Render selected voice packs with an isolated, entirely synthetic QA speaker."""
import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch
import uuid
import wave

from indic_speech_install import (INDICF5_ARROW_VERSION, installed_receipt, probe_installation,
                                 protect_bytes, seal_receipt, setup, spec_for)
from qualify_indic_speech import Batch, environment_python, PROMPTS, read_json, write_json
from voice_clone import plain

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "output/review/reference-transcript-fixture/artificial-reference.wav"
EXPECTED_SHA256 = "472a8d2d5428fc381fc7b63c05cfee64ff497b846bec0678f5fdad3cc7d1ff0a"
TRANSCRIPT = "This is an artificial voice for a private software test. The reference words stay on this computer."
LANGUAGES = {"indicf5-local": ("Hindi", "Bengali"), "banglabox-local": ("Bengali",)}
OWNER = b"OpenStudio synthetic Indic QA v1\n"


@contextmanager
def run_workspace(output):
    """Keep child-process staging and disposable model caches on the output volume."""
    with tempfile.TemporaryDirectory(dir=output) as directory:
        work = Path(directory)
        scratch = work / "tmp"
        scratch.mkdir()
        cache_dirs = {
            "XDG_CACHE_HOME": "cache", "TORCH_HOME": "torch", "CUDA_CACHE_PATH": "cuda",
            "HF_HUB_CACHE": "hub", "HF_ASSETS_CACHE": "assets", "HF_MODULES_CACHE": "modules",
            "HF_DATASETS_CACHE": "datasets", "TRANSFORMERS_CACHE": "hub", "NUMBA_CACHE_DIR": "numba",
            "MPLCONFIGDIR": "matplotlib",
        }
        env = {key: str(scratch) for key in ("TMP", "TEMP", "TMPDIR")}
        env.update({key: str(work / name) for key, name in cache_dirs.items()})
        # Keep HF_HOME and its token path available to the authenticated downloader.
        # Workers inherit these overrides. No user- or machine-level setting changes.
        with patch.dict(os.environ, env):
            yield work


@contextmanager
def qa_root(path):
    """Lock the root across setup, inference and ephemeral reference retirement."""
    import msvcrt
    path = plain(path)
    marker = path / ".indic-smoke-root"
    try:
        path.mkdir(parents=True)
    except FileExistsError:
        pass
    if not marker.exists():
        if any(path.iterdir()):
            raise ValueError("Choose a new or empty QA pack folder, separate from the OpenStudio voice vault.")
        try:
            with marker.open("xb") as out:
                out.write(OWNER)
        except FileExistsError:
            pass  # Another first run may have claimed it. Verify and lock the same file.
    with plain(marker).open("r+b") as handle:
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as error:
            raise ValueError("Another smoke run owns this QA pack folder. Retry after it finishes.") from error
        try:
            if handle.read(len(OWNER) + 1) != OWNER:
                raise ValueError("Unrecognized QA pack root. Choose a new empty directory.")
            yield path
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def synthetic_audio(espeak, temp):
    if espeak:
        wav = temp / "espeak.wav"
        subprocess.run([espeak, "-v", "en", "-s", "165", "-w", str(wav), TRANSCRIPT],
                       check=True, timeout=30, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        wav = FIXTURE
        if not wav.is_file():
            raise ValueError("The original synthetic fixture is missing. Supply --espeak with the installed eSpeak command.")
    if not 44 < wav.stat().st_size <= 8 * 1024**2:
        raise ValueError("Unexpected synthetic WAV size")
    raw = wav.read_bytes()
    if not espeak and hashlib.sha256(raw).hexdigest() != EXPECTED_SHA256:
        raise ValueError("Synthetic fixture checksum changed. Regenerate with --espeak.")
    return raw


@contextmanager
def enrolled_fixture(root, audio):
    with wave.open(io.BytesIO(audio)) as wav:
        rate, frames = wav.getframerate(), wav.getnframes()
        if (wav.getnchannels() != 1 or wav.getsampwidth() != 2 or not 8000 <= rate <= 48000
                or not 3 <= frames / rate <= 15 or len(wav.readframes(frames)) != frames * 2):
            raise ValueError("Expected 3–15 seconds of mono PCM16 eSpeak audio.")
    transcript = {"version": 1, "revision": 1, "language": "en",
                  "sha256": hashlib.sha256(TRANSCRIPT.encode()).hexdigest()}
    meta = {"id": uuid.uuid4().hex, "sha256": hashlib.sha256(audio).hexdigest(), "sampleRate": rate,
            "duration": frames / rate, "start": 0, "createdAt": datetime.now(timezone.utc).isoformat(),
            "label": "Synthetic eSpeak QA", "rights": "self", "scope": "Local engineering QA",
            "evidence": "Synthetic formant speech, no recorded speaker", "transcript": transcript}
    private = {**meta, "version": 2, "transcript": {**transcript, "text": TRANSCRIPT},
               "audio": base64.b64encode(audio).decode("ascii")}
    refs = plain(root / "references")
    refs.mkdir(exist_ok=True)
    target = refs / (meta["id"] + ".voice")
    sealed = protect_bytes(json.dumps(private).encode())
    handle = target.open("xb")
    try:
        with handle:
            handle.write(sealed)
        yield {**meta, "evidence": "sha256:" + hashlib.sha256(meta["evidence"].encode()).hexdigest()}
    finally:
        target.unlink(missing_ok=True)


def prepare_pending(pending, provider, device, install_missing):
    journal = plain(pending / ".qa-runtime-receipt")
    receipt = installed_receipt(journal if journal.exists() else pending, provider)
    if device and device != receipt["device"]:
        raise ValueError(f"Pending QA pack uses {receipt['device']}. Choose another QA pack root for {device}.")
    packages = receipt.get("runtimePackages", {})
    if (not journal.exists() and provider == "indicf5-local" and packages.get("numpy") == "1.26.4"
            and packages.get("pyarrow", "").split(".")[0] == "26"):
        if not install_missing:
            raise ValueError("Supply --install-missing to repair the pending IndicF5 PyArrow wheel.")
        version = INDICF5_ARROW_VERSION
        python = str(environment_python(pending))
        print(f"Repairing the retained IndicF5 runtime with pyarrow {version}", file=sys.stderr, flush=True)
        pip = [python, "-I", "-m", "pip", "--isolated", "--disable-pip-version-check"]
        pip_env = dict(os.environ, PIP_CONFIG_FILE=os.devnull, PIP_NO_INPUT="1")
        subprocess.run([*pip, "install", "--no-cache-dir", "--no-deps", "--only-binary=:all:",
                        "--index-url", "https://pypi.org/simple", f"pyarrow=={version}"], check=True, env=pip_env)
        subprocess.run([*pip, "check"], check=True, env=pip_env)
        actual = subprocess.check_output([python, "-I", "-c", "import pyarrow; print(pyarrow.__version__)"], text=True)
        if actual.strip() != version:
            raise ValueError("The PyArrow repair could not be verified.")
        receipt["runtimePackages"] = {**packages, "pyarrow": version}
        with tempfile.TemporaryDirectory(dir=pending) as temp:
            new = Path(temp) / "receipt"
            new.mkdir()
            write_json(new / "ready.json", receipt)
            seal_receipt(new)
            new.rename(journal)
    if journal.exists():
        # Retain the signed pair until both replacements succeed. An interrupted
        # retry resumes here under the QA root lock, including while offline.
        with tempfile.TemporaryDirectory(dir=pending) as temp:
            for name in ("ready.json", "ready.proof"):
                copy = Path(temp) / name
                shutil.copyfile(plain(journal / name), copy)
                copy.replace(plain(pending / name))
            installed_receipt(pending, provider)
            journal.rename(Path(temp) / "finished")


def require_pack(root, provider, device, install_missing):
    if not root.exists():
        pending = plain(root.with_name(provider + ".qa-pending"))
        if pending.exists():
            prepare_pending(pending, provider, device, install_missing)
            print(f"Retrying offline validation of {pending}", file=sys.stderr, flush=True)
            probe_installation(environment_python(pending), pending, provider)
            pending.rename(root)
        elif not install_missing:
            raise ValueError("QA pack missing. Supply --install-missing to download it.")
        else:
            print(f"Installing {provider} in {root}", file=sys.stderr, flush=True)
            setup(root, provider, None, device or "cpu", retain_failed_probe=pending)
    receipt = installed_receipt(root, provider)
    if not environment_python(root).is_file():
        raise ValueError("Installed QA pack interpreter is missing.")
    if device and device != receipt["device"]:
        raise ValueError(f"QA pack uses {receipt['device']}. Choose another QA pack root for {device}.")
    return receipt


def run(args):
    if os.name != "nt":
        raise ValueError("The synthetic QA vault requires Windows.")
    base, out = plain(args.pack_root), plain(args.output)
    if out == base or base in out.parents or out in base.parents:
        raise ValueError("Use separate output and QA pack directories.")
    normalized_bases = [Path(os.environ.get("APPDATA", Path.home() / "AppData/Roaming")),
                        Path.home() / "AppData/Roaming"]
    for data in normalized_bases:
        personal = (data / "OpenStudio/VoiceCloning").resolve()
        if any(personal == p or personal in p.parents for p in (out.resolve(), base.resolve())):
            raise ValueError("Choose QA and output folders outside the personal OpenStudio voice vault.")
    external = getattr(args, "installed_root", None)
    if external and args.install_missing:
        raise ValueError("An external test pack must already be installed.")
    prompts = read_json(PROMPTS)
    text = {"Hindi": prompts["hi-IN"][0], "Bengali": prompts["bn-IN"][0]}
    report = {"status": "incomplete", "reference": "synthetic espeak", "subjectiveQuality": "not_asserted",
              "providers": {}}
    run_errors = (OSError, ValueError, EOFError, KeyError, TypeError, RuntimeError, wave.Error, subprocess.SubprocessError)
    with qa_root(base):
        out.mkdir(parents=True, exist_ok=False)
        write_json(out / "smoke.json", report)
        try:
            with run_workspace(out) as work:
                with enrolled_fixture(base, synthetic_audio(args.espeak, work)) as meta:
                    report["referenceSha256"] = meta["sha256"]
                    for provider in ([args.provider] if args.provider else LANGUAGES):
                        row = {"status": "incomplete", "revision": spec_for(provider)["revision"], "takes": []}
                        report["providers"][provider] = row
                        try:
                            model = plain((external or base) / provider)
                            if external and not model.is_dir():
                                raise ValueError("Missing installed speech pack.")
                            receipt = require_pack(model, provider, args.device, args.install_missing)
                            row["device"] = receipt["device"]
                            project = work / uuid.uuid4().hex
                            project.mkdir()
                            batch = Batch(model, provider, project, references=base / "references") if external else Batch(model, provider, project)
                            try:
                                for lang in LANGUAGES[provider]:
                                    print(f"Rendering {lang} with {provider}", file=sys.stderr, flush=True)
                                    req = {"provider": provider, "modelRevision": row["revision"],
                                           "language": lang, "text": text[lang], "rate": 1, "clone": meta}
                                    wav, metrics = batch.render(req, args.timeout)
                                    target = out / (provider + "-" + lang.lower() + ".wav")
                                    wav.replace(target)  # Batch verified identity, completion, shape and PCM.
                                    row["takes"].append({"language": lang, "text": text[lang], "file": target.name,
                                                        "sha256": hashlib.sha256(target.read_bytes()).hexdigest(), **metrics})
                                    if getattr(args, "verify_variation", False):
                                        original = row["takes"][-1]
                                        for seed in [1543, 42]:
                                            retry, timing = batch.render({**req, "seed": seed}, args.timeout)
                                            if timing.get("seed") != seed or not 0 < timing["peak4x"] < 1:
                                                raise ValueError("Variation worker did not confirm the seed or peak.")
                                            digest = hashlib.sha256(retry.read_bytes()).hexdigest()
                                            original.setdefault("variationChecks", []).append({
                                                "sameBytes": digest == original["sha256"], **timing})
                                    warm = getattr(args, "warm_samples", 0)
                                    if warm:
                                        import statistics
                                        # Include process rotations in the raw data. Never count a reload as a warm hit.
                                        samples = []
                                        original = row["takes"][-1]
                                        original["benchmark"] = samples
                                        while sum(not s["processCold"] for s in samples) < warm:
                                            if len(samples) >= 2 * warm + 2:
                                                raise ValueError("Worker reuse unavailable.")
                                            retry, timing = batch.render(req, args.timeout)
                                            samples.append(timing)
                                            retry.unlink()
                                            write_json(out / "smoke.json", report)
                                        latencies = sorted(s["secondsToPlayable"] for s in samples if not s["processCold"])
                                        original["warm"] = {"count": len(latencies), "median": statistics.median(latencies),
                                                            "p95": latencies[(95 * warm + 99) // 100 - 1]}
                                row["status"] = "pass"
                            finally:
                                batch.close()
                        except run_errors as error:
                            row["error"] = str(error)
                        write_json(out / "smoke.json", report)
            if all(row["status"] == "pass" for row in report["providers"].values()):
                report["status"] = "pass"
        except run_errors as error:
            report["error"] = str(error)
        finally:
            write_json(out / "smoke.json", report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="New directory for verified WAVs and smoke.json")
    parser.add_argument("--warm-samples", type=int, choices=range(0, 61), default=0, metavar="0-60",
                        help="Additional warm calls per language. Report WAV completion, including separate cold reloads.")
    parser.add_argument("--verify-variation", action="store_true", help="Compare a new seed and a repeated seed on the same prompt")
    parser.add_argument("--installed-root", type=Path, help="Use existing packs on a separate drive, keeping the temporary synthetic reference under --pack-root")
    parser.add_argument("--pack-root", type=Path, default=ROOT / "build/indic-synthetic-qa-packs")
    parser.add_argument("--provider", choices=LANGUAGES, help="Test only this pack (default: both)")
    parser.add_argument("--device", choices=("cpu", "cuda"), help="Use installed device, or CPU for new packs by default")
    parser.add_argument("--install-missing", action="store_true", help="Download missing models into the dedicated QA root")
    parser.add_argument("--espeak", help="Generate fresh synthetic reference with this eSpeak executable")
    parser.add_argument("--timeout", type=int, default=900, help="Maximum inference seconds per cue")
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    try:
        report = run(args)
    except (OSError, ValueError) as error:
        parser.exit(1, str(error) + "\n")
    print(json.dumps(report, ensure_ascii=True, indent=2))
    return 0 if report["status"] == "pass" else 1


if __name__ == "__main__":
    sys.exit(main())
