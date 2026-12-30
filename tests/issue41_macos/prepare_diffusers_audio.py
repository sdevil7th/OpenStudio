"""Test-only boundary. Permit anonymous model metadata checks, never weights."""
import json
import os
from pathlib import Path
import runpy
import sys


if __name__ == "__main__":
    args = sys.argv[1:]
    assert "--download-model" in args and "--source" not in args
    model = args[args.index("--download-model") + 1]
    assert model in ("minimax-music-3", "stable-audio-3-medium")
    cache = Path(args[args.index("--cache") + 1]).resolve()
    assert cache.name == "setup-cache" and (cache.parents[1] / ".qualification").is_file()
    assert not os.getenv("HF_TOKEN") and not os.getenv("HUGGING_FACE_HUB_TOKEN")
    access = "--check-access" in args
    with (cache.parents[1] / "requests.jsonl").open("a", encoding="utf-8") as log:
        print(json.dumps(dict(model=model, access=access, python=sys.executable)), file=log)
    if not access:
        sys.exit("QA_STOP_BEFORE_WEIGHTS")
    if os.environ.get("OPENSTUDIO_QA_ANONYMOUS_ACCESS") != "1":
        print("Offline fixture grants metadata access for installer testing.")
        sys.exit(0)
    script = Path(__file__).resolve().with_name("real_prepare_diffusers_audio.py")
    sys.path.insert(0, str(script.parent))
    runpy.run_path(str(script), run_name="__main__")
