"""Offline M2M100 adapter for hosts without the bundled Windows tokenizer."""
import argparse
import importlib.metadata
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cue_translation as engine


def render(folder: Path, request: dict):
    if any(path.is_symlink() or path.is_junction() for path in (folder, *folder.parents)):
        raise ValueError("Linked model directories are unsupported.")
    for repo, _, name, size, digest in engine.M2M_FILES:
        if repo != "pypi" and not engine.verified(folder / Path(name).name, size, digest):
            raise ValueError("Missing or damaged multilingual model.")
    # The desktop helper ships a Windows tokenizer wheel. Load the same
    # version from this host's selected Python environment before the model
    # helper looks in the Windows-only lib directory.
    if importlib.metadata.version("sentencepiece") != "0.2.1":
        raise ValueError("Install the matching local tokenizer first.")
    import sentencepiece  # noqa: F401

    source, target = request["sourceLanguage"], request["targetLanguage"]
    text = engine.translate(folder, request["text"], source, target, "m2m100")
    return dict(success=True, sourceLanguage=source, targetLanguage=target, text=text,
                model=engine.M2M_MODEL, revision=engine.M2M_REVISION)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--result", type=Path, required=True)
    parser.add_argument("--provider", choices=("m2m100",), required=True)
    parser.add_argument("--input", type=Path, required=True)
    args = parser.parse_args()
    result = render(args.model_dir, json.loads(args.input.read_text("utf8")))
    args.result.write_text(json.dumps(result), encoding="utf8")
