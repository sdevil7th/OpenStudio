#!/usr/bin/env python3
"""Return aligned stem tracks for an exported Studio WAV, using installed local models only."""
from __future__ import annotations

import argparse
import ast
from array import array
from contextlib import ExitStack, contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
RATE = 48000
LEGACY_FRAMES = 25 * RATE
MAX_FRAMES = 180 * RATE
PAGE = 1024**2
HEADER = 64 * 1024
GROUPS = ("vocals", "drums", "bass", "guitar", "piano", "other")
INDIVIDUAL = ("vocals", "drums", "bass", "piano", "ac_guitar", "e_guitar",
              "wind", "pitched_perc", "keys", "sitar", "sfx", "strings")
MODELS = ("bs-roformer-sw", "deformer-s", "deformer-m")
BS = MODELS[0]
NOTICE = "DeFormer by Meta · Noncommercial use only · CC BY-NC 4.0 · https://creativecommons.org/licenses/by-nc/4.0/"
DEFORMER = {
    "guitar": ("ac_guitar", "e_guitar"),
    "other": ("wind", "pitched_perc", "keys", "sitar", "sfx", "strings"),
}


def read_request(path: Path, destination: Path | None = None):
    """Validate Studio's PCM16 RIFF profile and hash the exact bytes copied to the job."""
    limit = 44 + MAX_FRAMES * 4
    if not path.is_file() or not 44 < path.stat().st_size <= limit:
        raise ValueError("Choose a Studio WAV of up to three minutes.")
    with ExitStack() as stack:
        source = stack.enter_context(path.open("rb"))
        length = os.fstat(source.fileno()).st_size
        header = source.read(44)
        if len(header) != 44 or length > limit:
            raise ValueError("Invalid WAV length.")
        riff, size, kind, fmt, codec, channels, rate, bps, align, bits, tag, count = struct.unpack(
            "<4sI8sIHHIIHH4sI", header)
        if (riff != b"RIFF" or size != length-8 or kind != b"WAVEfmt " or fmt != 16 or codec != 1
                or channels not in (1, 2) or rate != RATE or align != 2*channels or bits != 16
                or bps != rate*align or tag != b"data" or count != length-44 or count % align):
            raise ValueError("Export the original 48 kHz mono or stereo PCM16 WAV from Studio.")
        frames = count // align
        if not 1 <= frames <= MAX_FRAMES:
            raise ValueError("Select no more than three minutes.")
        output = stack.enter_context(destination.open("xb")) if destination else None
        digest = hashlib.sha256()
        pages = []
        for start in range(0, length, PAGE):
            block = header if not start else b""
            size = min(PAGE, length-start)
            block += source.read(size-len(block))
            if len(block) != size:
                raise ValueError("The WAV changed during the copy.")
            if output:
                output.write(block)
            if frames <= LEGACY_FRAMES:
                digest.update(block)
            else:
                pages.append(hashlib.sha256(block).hexdigest())
        if source.read(1):
            raise ValueError("The WAV changed during the copy.")
        return pages or digest.hexdigest(), frames


def data_root() -> Path:
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/OpenStudio"
    if sys.platform == "win32":
        return Path(os.environ["LOCALAPPDATA"]) / "OpenStudio"
    return Path(os.getenv("XDG_DATA_HOME") or Path.home()/".local/share") / "OpenStudio"


def active_python(root: Path) -> Path:
    slot = root / "stem-runtime"
    marker = root / "stem-runtime-active.txt"
    if marker.is_file() and marker.stat().st_size <= 256:
        name = marker.read_text(encoding="utf-8").strip()
        if re.fullmatch(r"stem-runtime-(?:candidate|directml)-[a-f0-9]{32}", name) and (root/name).is_dir():
            slot = root/name
    names = ("python.exe", "python/python.exe", "Scripts/python.exe") if sys.platform == "win32" else (
        "python3", "python/bin/python3", "bin/python3", "python/bin/python", "bin/python")
    return next((slot/name for name in names if (slot/name).is_file()), Path(sys.executable))


def audio_tool(tool, *options):
    env = os.environ.copy()
    env.pop("FFREPORT", None)
    return subprocess.run([tool, "-v", "error", *map(str, options)], check=True, timeout=60,
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, env=env).stdout


def convert_request(source: Path, target: Path) -> int:
    # BS-RoFormer SW expects 44.1 kHz. Keep the input channel layout.
    import wave
    audio_tool("ffmpeg", "-nostdin", "-n", "-protocol_whitelist", "file,pipe", "-f", "wav", "-i", source,
               "-bitexact", "-ar", 44100, "-c:a", "pcm_s16le", target)
    with wave.open(str(target), "rb") as converted:
        return converted.getnframes()


@contextmanager
def samples(path: Path, rate: int, worker_frames: int, frames: int):
    """FFmpeg writes beside the worker files. Never buffer an entire returned stem in Python."""
    if path.is_symlink() or not path.is_file() or path.stat().st_size > worker_frames * 8 + PAGE:
        raise ValueError("Missing or oversized separated stem.")
    fields = "stream=channels,sample_rate,time_base,duration_ts"
    info = json.loads(audio_tool("ffprobe", "-protocol_whitelist", "file,pipe", "-f", "wav",
                                 "-show_entries", fields, "-of", "json", path))
    streams = info["streams"]
    if (len(streams) != 1 or streams[0].get("channels") != 2 or int(streams[0]["sample_rate"]) != rate
            or streams[0]["time_base"] != f"1/{rate}" or streams[0]["duration_ts"] != worker_frames):
        raise ValueError(f"Incorrect channel count, rate or frame count in {path.name}.")
    with tempfile.TemporaryDirectory(dir=path.parent) as directory:
        raw = Path(directory) / "audio.f32"
        audio_tool("ffmpeg", "-nostdin", "-n", "-protocol_whitelist", "file,pipe", "-f", "wav", "-i", path,
                   "-ar", RATE, "-acodec", "pcm_f32le", "-f", "f32le", "-fs", frames*8+PAGE, raw)
        # Only resampler rounding can add a frame or two. Never extend a short render.
        extra = raw.stat().st_size - frames*8
        if extra < 0 or extra % 8 or extra > (16 if rate == 44100 else 0):
            raise ValueError("Resampled output failed the length check.")
        with raw.open("rb") as stream:
            yield stream


def sample_page(stream, count):
    values = array("f")
    values.frombytes(stream.read(count*8))
    if len(values) != count*2:
        raise ValueError("Incomplete stereo stem data.")
    if sys.byteorder != "little":
        values.byteswap()
    if not all(map(math.isfinite, values)):
        raise ValueError("Non-finite sample in separated audio.")
    return values


def mix_group(model, group, folder, frames, worker_frames):
    labels = (group,) if model == BS else DEFORMER.get(group, (group,))
    with ExitStack() as stack:
        sources = []
        for label in labels:
            file = folder / ((label.capitalize() if model == BS else label) + ".wav")
            sources.append(stack.enter_context(samples(file, 44100 if model == BS else RATE, worker_frames, frames)))
        for start in range(0, frames, PAGE//4):
            count = min(PAGE//4, frames - start)
            mixed = sample_page(sources[0], count)
            for source in sources[1:]:
                for i, value in enumerate(sample_page(source, count)):
                    mixed[i] += value
            if not all(-16.0 <= value <= 16.0 for value in mixed):
                raise ValueError("Stem sum exceeded the Studio safety limit.")
            if sys.byteorder != "little":
                mixed.byteswap()
            yield start, mixed


def publish(destination, folder, model, source, frames, worker_frames, *, individual=False):
    if individual and model not in MODELS[1:]:
        raise ValueError("Twelve individual stems require DeFormer S or M.")
    groups = INDIVIDUAL if individual else GROUPS
    version = 2 if isinstance(source, list) else 1
    pages = (frames*4 + PAGE-1) // PAGE
    stems = [{"name": name, "channels": 2} for name in groups]
    if version == 2:
        for stem in stems:
            stem["pages"] = ["0"*64] * (pages*2)
    manifest = {"version": version, "model": model, "source": source, "frames": frames, "stems": stems}

    def encode():
        return json.dumps(manifest, separators=(",", ":")).encode("utf-8")

    header_size = len(encode())
    if header_size > HEADER:
        raise ValueError("Stem metadata exceeded the Studio limit.")
    temp = folder.parent / "result.part"
    with temp.open("xb") as out:
        # Write each stereo pair in one pass using absolute plane offsets. Reserve
        # a fixed-size header, then fill in the ordered digests before publishing.
        for i, group in enumerate(groups):
            written = 0
            for start, values in mix_group(model, group, folder, frames, worker_frames):
                for channel in (0, 1):
                    plane = values[channel::2]
                    offset = ((2*i + channel)*frames + start) * 4
                    out.seek(12 + header_size + offset)
                    out.write(plane)
                    if version == 2:
                        page = channel*pages + start*4//PAGE
                        stems[i]["pages"][page] = hashlib.sha256(plane).hexdigest()
                written += len(values)//2
            if written != frames:
                raise ValueError("Incomplete separated stem.")
        header = encode()
        if len(header) != header_size:
            raise ValueError("Stem metadata changed size.")
        out.seek(0)
        out.write(f"OSSTEMS{version}".encode("ascii") + struct.pack("<I", len(header)) + header)
        out.flush()
        os.fsync(out.fileno())
    os.link(temp, destination)


def scratch_bytes(model, frames, individual=False):
    # Allow room for the original and converted input, generated stereo WAVs,
    # current group's converted scratch files and the complete output package.
    stems, decoded = (6, 1) if model == BS else (12, 6)
    # Keep the existing grouped reserve as a conservative baseline.
    groups = INDIVIDUAL if individual and model != BS else GROUPS
    return 512 * PAGE + (1 + stems + decoded + len(groups)) * frames * 8


def processing_timeout(model, frames):
    # On a 16 GiB Mac DeFormer M can take several minutes per two-second
    # hop. Bound longer jobs separately from the one-hour short-job limit.
    if model == BS:
        return 3600
    seconds = (frames + RATE - 1) // RATE
    return min(6 * 3600, max(3600, seconds * 120))


def installation(args):
    root = data_root()
    models = root / "models"
    name = "BS-Roformer-SW.ckpt" if args.model == BS else args.model.replace("-", "_") + ".pt"
    if args.models_dir:
        models = args.models_dir
    elif args.model != BS:
        # Current desktop AI Tools Setup installs DeFormer into a versioned
        # HubModels pack. Keep legacy/manual model directories usable.
        pack = root / "HubModels/deformer-v1"
        if (pack / name).is_file() or not (models / name).is_file():
            models = pack
    models = models.resolve()
    pack_python = models / ("env/Scripts/python.exe" if os.name == "nt" else "env/bin/python")
    if args.runtime_root:
        env = args.runtime_root / ("bs" if args.model == BS else "deformer")
        python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    else:
        python = args.runtime_python or (active_python(root) if args.model == BS else pack_python)
    return models / name, python.absolute()


def literal(source, name):
    """Read the worker's pin or a verified adapter table without executing model code."""
    for node in ast.parse(source).body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1 and
                isinstance(node.targets[0], ast.Name) and node.targets[0].id == name):
            return ast.literal_eval(node.value)
    raise ValueError("Required model metadata is missing.")


def matches(path, expected, size=None):
    if not path.is_file() or (size is not None and path.stat().st_size != size):
        return False
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(4 * PAGE), b""):
            digest.update(block)
    return digest.hexdigest() == expected


def installed_adapter():
    """Only fixed OpenStudio paths and the worker's exact pinned revision."""
    candidates = [HERE.parent / "deformer_adapter.py"]
    if sys.platform == "darwin":
        script = Path("OpenStudio.app/Contents/Resources/scripts/deformer_adapter.py")
        candidates.extend([Path.home() / "Applications" / script, Path("/Applications") / script])
    for path in candidates:
        try:
            if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 128*1024:
                continue
            expected = literal((HERE / "worker.py").read_bytes(), "ADAPTER_SHA256")
            if matches(path, expected):
                return path
        except OSError:
            continue
    return None


def check_installation(args, checkpoint, problem):
    tools = HERE.parent
    if not checkpoint.is_file():
        problem("checkpoint", f"Missing {checkpoint.name}. Select the installed pack with --models-dir.")
    elif not 0 < checkpoint.stat().st_size <= 1024**3:
        problem("checkpoint", "Unsupported checkpoint size.")
    if args.model == BS:
        for file in ("BS-Roformer-SW.yaml", "download_checks.json"):
            if not (tools.parent / "resources/models" / file).is_file():
                problem("configuration", f"Missing local {file}. Restore the matching application resources.")
        if checkpoint.is_file() and 0 < checkpoint.stat().st_size <= 1024**3:
            digest = literal((tools / "stem_acceleration.py").read_bytes(), "CHECKPOINT_SHA256")
            if not matches(checkpoint, digest):
                problem("checkpoint", "The BS-RoFormer SW checkpoint differs from the desktop model.")
        return
    adapter = args.deformer_adapter
    if not adapter or not adapter.is_file() or adapter.stat().st_size > 128*1024:
        problem("adapter", "Select the installed deformer_adapter.py with --deformer-adapter.")
        return
    source = adapter.read_bytes()
    if hashlib.sha256(source).hexdigest() != literal((HERE/"worker.py").read_bytes(), "ADAPTER_SHA256"):
        problem("adapter", "Unsupported OpenStudio DeFormer adapter revision.")
        return
    # Follow the same pinned metadata as the worker. Never import the adapter
    # or deserialize a model during a readiness check.
    size, digest = literal(source, "CHECKPOINTS")[checkpoint.name]
    if checkpoint.is_file() and (checkpoint.is_symlink() or not matches(checkpoint, digest, size)):
        problem("checkpoint", "The DeFormer checkpoint is incomplete or differs from the expected revision.")
    for name, expected in literal(source, "_CODE").items():
        path = checkpoint.parent / "deformer" / name
        if (path.is_symlink() or not path.is_file() or path.stat().st_size > PAGE or
                not matches(path, expected)):
            problem("source", "The local DeFormer inference package is missing or differs from the expected revision.")
            break


# Read distribution metadata with the selected interpreter. Keep diagnostics
# independent of accelerator availability and avoid importing ML libraries.
RUNTIME_PROBE = """
import importlib.metadata as metadata
import json, sys
def offline(event, args):
    if event.startswith(("socket.", "urllib.")):
        raise PermissionError("Offline check")
sys.addaudithook(offline)
versions = {}
for name in sys.argv[1:]:
    try:
        versions[name] = metadata.version(name)
    except metadata.PackageNotFoundError:
        versions[name] = None
print(json.dumps(versions))
"""


def probe_environment():
    env = {name: os.environ[name] for name in ("PATH", "SYSTEMROOT", "WINDIR", "TMPDIR", "TEMP", "TMP", "LANG")
           if name in os.environ}
    env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
               USE_HUB_KERNELS="0", HF_HUB_DISABLE_IMPLICIT_TOKEN="1")
    return env


def runtime_problems(python, model):
    if not python.is_file() or not os.access(python, os.X_OK):
        return ["Select a trusted installed interpreter with --runtime-python."]
    requirements = ["torch", "numpy", "soundfile", "audio-separator" if model == BS else "torchaudio"]
    try:
        child = subprocess.run([str(python), "-I", "-B", "-c", RUNTIME_PROBE, *requirements],
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               timeout=15, check=True, env=probe_environment())
        versions = json.loads(child.stdout)
        if not isinstance(versions, dict) or set(versions) != set(requirements):
            raise ValueError("Invalid runtime response.")
    except (subprocess.SubprocessError, OSError, ValueError):
        return ["Unable to inspect the trusted interpreter. Check --runtime-python."]
    missing = [name for name in requirements if not isinstance(versions[name], str) or not versions[name]]
    errors = ["Missing " + ", ".join(missing) + " in the local runtime."] if missing else []
    if model == BS and versions["audio-separator"] and versions["audio-separator"] != "0.41.1":
        errors.append("BS-RoFormer SW requires audio-separator 0.41.1.")
    return errors


# Load only trusted runtime libraries. No checkpoint, adapter, exchange path
# or source audio is passed to this child. Some libraries print at import,
# so report success via a sentinel and keep their output out of diagnostics.
NATIVE_PROBE = """
import io, sys
from pathlib import Path
def offline(event, args):
    if event.startswith(("socket.connect", "socket.get", "socket.send", "urllib.")):
        raise PermissionError("Offline check")
sys.addaudithook(offline)
import numpy as np
import torch
import soundfile as sf
torch.set_num_threads(1)
samples = np.array([0, 8192, -8192, 0], dtype=np.int16)
buf = io.BytesIO()
sf.write(buf, torch.from_numpy(samples).clone().numpy(), 48000, format="WAV", subtype="PCM_16")
buf.seek(0)
decoded, rate = sf.read(buf, dtype="int16")
if rate != 48000 or not np.array_equal(decoded, samples):
    raise RuntimeError("PCM round trip failed")
Path("pcm-ready").touch()
if sys.argv[1] == "bs-roformer-sw":
    from audio_separator.separator import Separator
else:
    import torchaudio
Path("imports-ready").touch()
"""


def verify_runtime(python, model, scratch):
    """Return a single path-free blocker, or None after an offline smoke check."""
    try:
        with tempfile.TemporaryDirectory(dir=scratch, prefix=".studio-check-") as directory:
            root = Path(directory).resolve()
            # Publishing the final result requires a hard link on this volume.
            (root/"source").touch()
            os.link(root/"source", root/"link")
            env = probe_environment()
            for key in ("HOME", "USERPROFILE", "TMPDIR", "TMP", "TEMP", "XDG_CACHE_HOME", "HF_HOME",
                        "TORCH_HOME", "NUMBA_CACHE_DIR", "MPLCONFIGDIR", "XDG_CONFIG_HOME"):
                env[key] = str(root)
            try:
                subprocess.run([str(python), "-I", "-B", "-c", NATIVE_PROBE, model],
                               cwd=root, env=env, check=True, timeout=45, stdin=subprocess.DEVNULL,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except subprocess.TimeoutExpired:
                return "runtime", "The local library check exceeded 45 seconds."
            except (OSError, subprocess.CalledProcessError):
                if (root/"pcm-ready").is_file():
                    name = "audio-separator" if model == BS else "torchaudio"
                    return "runtime", f"Cannot load {name}. Check its native dependencies and PyTorch version."
                return "runtime", "Cannot verify the PyTorch, NumPy and SoundFile PCM round trip."
            if not (root/"imports-ready").is_file():
                return "runtime", "The trusted interpreter did not complete the local library check."
    except OSError:
        return "storage", "Use a writable private folder with hard-link support for local results."
    return None


def readiness(args):
    """Return path-free diagnostics. Do not read source audio or run inference."""
    errors = []
    def problem(component, message):
        errors.append({"component": component, "message": message})

    checkpoint = None
    try:
        checkpoint, python = installation(args)
        check_installation(args, checkpoint, problem)
        for message in runtime_problems(python, args.model):
            problem("runtime", message)
    except (ValueError, OSError, KeyError, SyntaxError, TypeError, RuntimeError):
        problem("installation", "Cannot verify model metadata. Check the installation and file permissions.")
    for tool in ("ffprobe", "ffmpeg"):
        executable = shutil.which(tool)
        try:
            if executable:
                subprocess.run([executable, "-version"], timeout=10, check=True,
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               env=probe_environment())
                continue
        except (OSError, subprocess.SubprocessError):
            pass
        problem(tool, f"An executable {tool} on PATH is required.")
    required = scratch_bytes(args.model, args.seconds*RATE, args.individual)
    try:
        if checkpoint and checkpoint.is_file():
            required += checkpoint.stat().st_size
        if not args.scratch_dir.is_dir() or not os.access(args.scratch_dir, os.W_OK | os.X_OK):
            raise ValueError("Invalid scratch directory.")
        if shutil.disk_usage(args.scratch_dir).free < required:
            problem("storage", "Insufficient free space beside the selected destination.")
    except (OSError, ValueError):
        problem("storage", "Choose an existing writable destination folder with --scratch-dir.")
    verified = False
    if args.verify_runtime and not errors:
        blocker = verify_runtime(python, args.model, args.scratch_dir)
        if blocker:
            problem(*blocker)
        else:
            verified = True
    return {"version": 1, "model": args.model, "seconds": args.seconds, "scratchBytes": required,
            "tracks": len(INDIVIDUAL if args.individual and args.model != BS else GROUPS),
            "runtimeVerified": verified,
            "checksPassed": not errors, "inferenceRun": False, "blockers": errors,
            "rights": "Confirm permission for the installed checkpoint before processing." if args.model == BS else NOTICE}


def print_readiness(args):
    # Resolve the interpreter and pack independently for every model. A working
    # runner never authorizes a job or silently takes over for a missing one.
    reports = [readiness(argparse.Namespace(**{**vars(args), "model": model}))
               for model in (MODELS if args.check_all else (args.model,))]
    passed = all(item["checksPassed"] for item in reports)
    if args.json:
        result = ({"version": 1, "checksPassed": passed, "inferenceRun": False, "models": reports}
                  if args.check_all else reports[0])
        print(json.dumps(result, ensure_ascii=True, separators=(",", ":")))
    else:
        for report in reports:
            status = "Local checks passed" if report["checksPassed"] else "Local checks incomplete"
            estimate = (report["scratchBytes"] + PAGE - 1) // PAGE
            print(f"{report['model']} · {status} · {args.seconds} s · {estimate} MiB scratch estimate")
            if report.get("runtimeVerified"):
                print("Local library imports, PCM round trip and scratch hard links passed.")
            for error in report["blockers"]:
                print("- " + error["message"])
            print(report["rights"])
        print("No audio processed. Inference, hardware, licensing and real transfers remain unverified.")
    return 0 if passed else 1


def run(args):
    if args.model == BS:
        if not args.model_rights:
            raise ValueError("Use --model-rights only if permitted to use your installed BS-RoFormer SW weights.")
    else:
        print(NOTICE, file=sys.stderr)
        if not args.noncommercial:
            raise ValueError("Use --noncommercial only for an eligible noncommercial DeFormer job.")
    source, frames = read_request(args.input)
    output = args.output.absolute()
    if output.suffix.lower() != ".osstems" or output.exists() or output.is_symlink():
        raise ValueError("Choose a new .osstems output path.")
    checkpoint, python = installation(args)
    if not checkpoint.is_file():
        raise ValueError(f"Missing {checkpoint.name}. Specify its installed folder with --models-dir. Nothing downloaded.")
    if not 0 < checkpoint.stat().st_size <= 1024**3:
        raise ValueError("Unsupported checkpoint size.")
    if not python.is_file():
        raise ValueError("Select an installed OpenStudio Python runtime with --runtime-python.")
    if args.model != BS and (not args.deformer_adapter or not args.deformer_adapter.is_file()):
        raise ValueError("DeFormer requires an existing OpenStudio --deformer-adapter path.")
    if not all(shutil.which(tool) for tool in ("ffprobe", "ffmpeg")):
        raise ValueError("Installed FFmpeg and FFprobe are required on PATH.")
    if shutil.disk_usage(output.parent).free < scratch_bytes(args.model, frames, args.individual) + checkpoint.stat().st_size:
        raise ValueError("Insufficient scratch space on the selected output volume.")
    # Fail before copying or resampling media when the child runtime is
    # incomplete. The worker still verifies the exact private model snapshot.
    errors = runtime_problems(python, args.model)
    if not errors:
        check_installation(args, checkpoint, lambda component, message: errors.append(message))
    if errors:
        raise ValueError(" ".join(errors))
    blocker = verify_runtime(python, args.model, output.parent)
    if blocker:
        raise ValueError(blocker[1])
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".studio-stems-") as directory:
        stage = Path(directory)
        folder = stage / "audio"
        folder.mkdir()
        original = stage / "source.wav"
        if read_request(args.input, original) != (source, frames):
            raise ValueError("The source WAV changed before processing.")
        worker_frames = frames
        if args.model == BS:
            worker_frames = convert_request(original, stage/"converted.wav")
            if not worker_frames or not 0 <= worker_frames * 160 - frames * 147 < 160:
                raise ValueError("Input rate conversion failed. Select a longer region.")
        env = os.environ.copy()
        for name in ("HF_TOKEN", "HF_HUB_TOKEN", "HF_TOKEN_PATH", "HUGGING_FACE_HUB_TOKEN", "HF_STORED_TOKENS_PATH",
                     "AUDIO_SEPARATOR_MODEL_DIR", "FFREPORT"):
            env.pop(name, None)
        for name in ("TMPDIR", "TMP", "TEMP", "HF_HOME", "TORCH_HOME", "XDG_CACHE_HOME", "NUMBA_CACHE_DIR"):
            env[name] = directory
        env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", USE_HUB_KERNELS="0")
        command = [str(python), "-I", "-B", str(HERE/"worker.py"), args.model, str(checkpoint)]
        if args.model != BS:
            command.append(str(args.deformer_adapter.resolve()))
        subprocess.run(command, cwd=directory, check=True, env=env,
                       timeout=processing_timeout(args.model, frames), stdin=subprocess.DEVNULL)
        publish(output, folder, args.model, source, frames, worker_frames, individual=args.individual)


def parse(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, epilog=NOTICE)
    parser.add_argument("--input", type=Path, help="Studio-exported PCM16 WAV, up to three minutes")
    parser.add_argument("--output", type=Path, help="New .osstems path")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--model", choices=MODELS)
    target.add_argument("--check-all", action="store_true", help="Inspect all installed separators without a job")
    parser.add_argument("--models-dir", type=Path, help="Installed checkpoint folder or DeFormer pack root")
    runtime = parser.add_mutually_exclusive_group()
    runtime.add_argument("--runtime-root", type=Path, help="Trusted directory containing bs and deformer virtual environments")
    runtime.add_argument("--runtime-python", type=Path, help="Interpreter of a trusted installed desktop AI runtime")
    parser.add_argument("--model-rights", action="store_true", help="I have permission to use this BS-RoFormer checkpoint")
    parser.add_argument("--deformer-adapter", type=Path, help="Override the installed, pinned OpenStudio deformer_adapter.py")
    parser.add_argument("--individual", action="store_true", help="Keep all twelve DeFormer outputs separate")
    parser.add_argument("--noncommercial", action="store_true", help="I confirm eligible noncommercial use of DeFormer")
    parser.add_argument("--check", action="store_true", help="Inspect local files and package metadata without a job")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable --check diagnostics")
    parser.add_argument("--verify-runtime", action="store_true",
                        help="With --check or --check-all also test library imports, PCM and scratch hard links")
    parser.add_argument("--seconds", type=int, help="Seconds to budget for --check, from 1 to 180")
    parser.add_argument("--scratch-dir", type=Path, help="Destination volume to inspect with --check")
    args = parser.parse_args(argv)
    if args.individual and args.model == BS:
        parser.error("--individual requires DeFormer S or M")
    if args.check_all:
        args.check = True
    if args.check:
        if args.input or args.output or args.model_rights or args.noncommercial:
            parser.error("installation checks take no audio, output or rights acknowledgements")
        args.scratch_dir = args.scratch_dir or Path.cwd()
        args.seconds = 180 if args.seconds is None else args.seconds
        if not 1 <= args.seconds <= 180:
            parser.error("--seconds must be between 1 and 180")
    elif not args.input or not args.output or args.scratch_dir or args.json or args.verify_runtime or args.seconds is not None:
        parser.error("provide --input and --output for processing, or use --check for diagnostics")
    if args.model != BS and args.deformer_adapter is None:
        args.deformer_adapter = installed_adapter()
    return args


if __name__ == "__main__":
    try:
        args = parse()
        if args.check:
            raise SystemExit(print_readiness(args))
        run(args)
    except subprocess.CalledProcessError as error:
        raise SystemExit(f"Stem handoff stopped after {Path(error.cmd[0]).name} returned {error.returncode}.")
    except subprocess.TimeoutExpired:
        raise SystemExit("The local worker timed out. Try a shorter section.")
    except (ValueError, OSError, KeyError, OverflowError) as error:
        raise SystemExit(f"Stem handoff failed: {error}")
