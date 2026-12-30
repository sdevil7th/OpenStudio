"""Private one-shot worker launched with -I -B by separate.py in a fresh scratch directory."""
import hashlib
import importlib.metadata
import importlib.util
from pathlib import Path
import shutil
import sys

TOOLS = Path(__file__).resolve().parents[1]
# Match the installed adapter interface used for this trial. It independently
# verifies the selected checkpoint and upstream code before deserialization.
ADAPTER_SHA256 = "2fe2079c8bc60b9b0ec4f977804dfc24127e6312fc8be1f6e7f6fd6e82b04658"


def offline(event, args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.gethostbyname",
                 "socket.gethostbyaddr", "socket.sendto", "socket.sendmsg", "urllib.Request"):
        raise PermissionError("This stem job is offline. Check the installed model and runtime.")


def run_bs(checkpoint, stage):
    sys.path.insert(0, str(TOOLS))
    from stem_acceleration import CHECKPOINT_SHA256
    try:
        installed = importlib.metadata.version("audio-separator")
    except importlib.metadata.PackageNotFoundError:
        installed = None
    if installed != "0.41.1":
        raise ValueError("Point --runtime-python to an installed OpenStudio audio-separator 0.41.1 runtime.")
    # Isolate any model-catalog writes from the desktop installation. Only
    # let the loader access a verified private snapshot and repo metadata.
    models = stage / "models"
    models.mkdir()
    digest = hashlib.sha256()
    with checkpoint.open("rb") as src, (models/"BS-Roformer-SW.ckpt").open("xb") as target:
        for block in iter(lambda: src.read(4 * 1024**2), b""):
            digest.update(block)
            target.write(block)
    if digest.hexdigest() != CHECKPOINT_SHA256:
        raise ValueError("This BS-RoFormer SW checkpoint does not match the verified desktop model.")
    for name in ("download_checks.json", "BS-Roformer-SW.yaml"):
        shutil.copyfile(TOOLS.parent/"resources/models"/name, models/name)
    import stem_separator
    sys.argv = [stem_separator.__file__, "--input", str(stage/"converted.wav"),
                "--output-dir", str(stage/"audio"), "--models-dir", str(models),
                "--model", "BS-Roformer-SW.ckpt", "--sample-rate", "44100",
                "--stems", "vocals,drums,bass,guitar,piano,other"]
    stem_separator.main()


def run_deformer(model, checkpoint, adapter_path, stage):
    if model not in ("deformer-s", "deformer-m") or checkpoint.name != model.replace("-", "_") + ".pt":
        raise ValueError("Use the matching local S or M checkpoint.")
    if adapter_path.stat().st_size > 128*1024:
        raise ValueError("Unexpected DeFormer adapter.")
    code = adapter_path.read_bytes()
    if hashlib.sha256(code).hexdigest() != ADAPTER_SHA256:
        raise ValueError("Unsupported installed OpenStudio DeFormer adapter revision.")
    # Execute only the verified bytes. Never accept a user module from the
    # project or a .pyc sidecar. The external adapter is not distributed here.
    spec = importlib.util.spec_from_file_location("desktop_deformer", adapter_path)
    if not spec:
        raise ValueError("Select the installed deformer_adapter.py file.")
    adapter = importlib.util.module_from_spec(spec)
    exec(compile(code, str(adapter_path), "exec"), vars(adapter))
    adapter.separate(str(stage/"source.wav"), stage/"audio", checkpoint,
                     code_root=checkpoint.parent, progress=lambda n, msg: print(f"{n:.0%} {msg}", flush=True))


if __name__ == "__main__":
    sys.addaudithook(offline)
    try:
        job = Path.cwd()
        if not (job/"audio").is_dir() or not job.name.startswith(".studio-stems-"):
            raise ValueError("Use separate.py to prepare the offline job.")
        model_id, source, *extra = sys.argv[1:]
        if model_id == "bs-roformer-sw":
            run_bs(Path(source), job)
        else:
            run_deformer(model_id, Path(source), Path(extra[0]), job)
    except (OSError, ValueError, ImportError, IndexError) as error:
        raise SystemExit(f"Local stem model unavailable: {error}")
