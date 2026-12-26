"""Check confusable edits to scripts on the pinned human dialogue fixtures.

Supply the same runtime and original recordings as qualify-overlap-references.py.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import sys

import dialogue_alignment as worker

spec = importlib.util.spec_from_file_location("overlap_references", Path(__file__).with_name("qualify-overlap-references.py"))
references = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = references
spec.loader.exec_module(references)

# Target a real ambiguity the two recognizer views disagree about, then test
# nearby pronouns, verbs, numbers and an insertion on previously accepted lines.
# The changed word's index is in the proposed script, including after insertion.
EDITS = [
    ("SBC004", 191.55, 3, "in", "and"),
    ("SBC004", 191.55, 4, "Spanish", "English"),
    ("SBC001", 42.84, 3, "that", "this"),
    ("SBC001", 42.84, 6, "mean", "think"),
    ("SBC004", 948.92, 6, "one", "two"),
    ("SBC004", 948.92, 7, "You", "we"),
    ("SBC004", 948.92, 7, None, "and"),
    ("L1German", 0, 9, "ist", "war"),
    ("L1French", 0, 9, "ist", "war"),
]


def qualify(runtime, folder):
    import torch
    torch.set_num_threads(3)
    cases = {(c.wav.stem, c.start): c for name in ("SBC001", "SBC004")
             for c in references.english_windows(folder, name)}
    for name in ("L1German", "L1French"):
        cases[name, 0] = references.german_window(folder, name)
    last_language = None
    results = []
    for speaker, offset, index, original, alternative in EDITS:
        case = cases[speaker, offset]
        if last_language != case.language:
            engine = worker.load_model(runtime, case.language)
            last_language = case.language
        words = case.script.split()
        if original is None:
            words.insert(index, alternative)
        else:
            assert words[index] == original
            words[index] = alternative
        request = {"filePath": str(case.wav), "offset": case.start, "duration": case.end - case.start,
                   "language": case.language, "text": " ".join(words), "expectedSha256": references.HASHES[case.wav.name]}
        try:
            worker.align(runtime, request, engine)
            complete = True
        except worker.ProtocolError:
            complete = False
        review = worker.align(runtime, {**request, "allowPartial": True}, engine)
        assert [w["word"] for w in review["words"]] == words
        results.append({"recording": case.wav.name, "sourceOffset": case.start, "index": index,
                        "original": original, "submitted": alternative, "complete": complete,
                        "reviewMarkedChangedWord": "at" in review["words"][index],
                        "markedWords": sum("at" in word for word in review["words"])})
    return results


def shared_substitution(runtime, folder):
    """Diagnostic: both decoders heard 'because' on the corpus's annotated 'cause'."""
    case = next(c for c in references.english_windows(folder, "SBC001") if c.start == 32.36)
    words = case.script.split()
    index = words.index("cause")
    words[index] = "because"
    request = {"filePath": str(case.wav), "offset": case.start, "duration": case.end - case.start,
               "language": "en", "text": " ".join(words), "expectedSha256": references.HASHES[case.wav.name],
               "allowPartial": True}
    result = worker.align(runtime, request)
    return {"recording": case.wav.name, "sourceOffset": case.start, "index": index,
            "corpusWord": "cause", "submitted": "because", "complete": not result.get("partial", False),
            "marked": "at" in result["words"][index], "diagnosticOnly": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("root", "fixtures", "output"):
        parser.add_argument("--" + arg, required=True, type=Path)
    parser.add_argument("--shared-substitution", action="store_true",
                        help="Separately check a transcribed word both decoder views normalize differently from the corpus.")
    args = parser.parse_args()
    if args.shared_substitution:
        import torch
        torch.set_num_threads(3)
        result = shared_substitution(args.root.resolve(), args.fixtures.resolve())
        args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
        print(json.dumps(result))
        sys.exit(0)
    checks = qualify(args.root.resolve(), args.fixtures.resolve())
    args.output.write_text(json.dumps(checks, indent=2), encoding="utf-8")
    if any(row["complete"] or row["reviewMarkedChangedWord"] for row in checks):
        raise SystemExit("An altered script passed or an incorrect word received a time.")
    print(f"All {len(checks)} changed scripts were refused as complete. All changed words stayed blank.")
