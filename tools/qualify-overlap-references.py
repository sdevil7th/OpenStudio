"""Offline reference check for two-speaker dubbing. Uses the installed speech Python.

Pass a local fixture folder with the original UCSB SBC001, SBC002 and SBC004 .wav
and .trn files and the two IFCASL SpeakingGerman WAV/TextGrid sample pairs under
ifcasl/. These corpora are external evaluation inputs. See docs/speech-synthesis.md.
"""
import argparse
from dataclasses import dataclass
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median
import wave
from time import monotonic

import dialogue_alignment as worker


@dataclass
class Reference:
    speaker: str
    wav: Path
    language: str
    start: float
    end: float
    script: str
    # Only indices with an independently annotated onset may be scored.
    onsets: dict[int, float]


# Fixed before inference. Each English window consists of three uninterrupted
# intonation units by the same named speaker. Only their unit starts are known.
ENGLISH = {
    "SBC001": [32.36, 42.84, 48.96, 82.91, 1204.22, 1413.95],
    "SBC002": [277.08, 459.15, 482.64, 678.18, 1102.79, 1411.40],
    "SBC004": [75.38, 90.13, 191.55, 200.55, 822.90, 948.92],
}
# Additional windows chosen before running conversational review on them.
# From each original, take the one-third and two-thirds positions among
# eligible short three-unit passages outside the original benchmark windows.
EXTRA_ENGLISH = {"SBC001": [559.90, 698.63], "SBC002": [708.27, 1156.52], "SBC004": [459.70, 717.23]}
HASHES = {
    "SBC001.wav": "ae064903bc11aab659d308f6b8bf8ff3e3109869dd0a17eee2fbe7259b5717d0",
    "SBC001.trn": "1da23c35673c2eb418310c0afaf9cf22f5dd4ebb1b99c092b40eb96bae941e92",
    "SBC002.wav": "e6fa26ba15da98d8bc244755d0d2027d66abf3b02e5b81c5424f57f3ead8a990",
    "SBC002.trn": "6e7bf5ec824c8a43021ee88632336e030f0914a00e1448cb3234c04dc71a3e02",
    "SBC004.wav": "63a4a5fa973b5dc075f5f0c6ed64589d81b606cea40d441c5a78df6b13897c96",
    "SBC004.trn": "b0921bd2c8f9e2189a6f22987a4874f09092f9b381899ae572beb6807099392a",
    "L1French-SpeakingGerman.wav": "24d55b98d112f662f3e6cd8fdaa81c50641e14235135ac1ff8cac11e8499fbcb",
    "L1French-SpeakingGerman.TextGrid": "30b7e7ff5a97673df26039b4848055b21918b65303cc90ce3900fa43327c0e71",
    "L1German-SpeakingGerman.wav": "64b1de8b445a9298d57f914ed7ed559537f0d267c79b8cb9b308904f8fee92f9",
    "L1German-SpeakingGerman.TextGrid": "e1c79929b515e0a3dae6daf681cf4ffb1847c6b3fa885b3831c59f01b7516a03",
}


def checked(path):
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if HASHES[path.name] != digest:
        raise ValueError(f"Unexpected fixture revision: {path.name}")
    return path


def english_windows(root, recording, starts=None):
    wav = checked(root / (recording + ".wav"))
    rows = []
    speaker = ""
    for line in checked(root / (recording + ".trn")).read_text(encoding="latin-1").splitlines():
        match = re.fullmatch(r"\s*([\d.]+)\s+([\d.]+)\s+(?:(\S+):\s+)?(.+)", line.strip())
        if match:
            start, end, name, text = match.groups()
            speaker = name.upper() if name else speaker
            rows.append((float(start), float(end), speaker, text.strip()))
    if starts is None:
        starts = ENGLISH[recording]
    for onset in starts:
        idx = next(i for i, row in enumerate(rows) if row[0] == onset)
        units = rows[idx:idx + 3]
        start, end = units[0][0], units[-1][1]
        assert len({u[2] for u in units}) == 1
        assert not any(row[0] < end and row[1] > start for row in rows[:idx] + rows[idx + 3:])
        words, onsets = [], {}
        for at, _, _, text in units:
            onsets[len(words)] = at - start
            words.extend(m.group() for m in worker.words_in(text))
        yield Reference(units[0][2], wav, "en", start, end, " ".join(words), onsets)


def german_window(root, speaker):
    wav = checked(root / "ifcasl" / (speaker + "-SpeakingGerman.wav"))
    raw = checked(wav.with_suffix(".TextGrid")).read_bytes()
    text = raw.decode("utf-16" if raw.startswith((b"\xfe\xff", b"\xff\xfe")) else "utf-8")
    tier = text.split('name = "WordTier"', 1)[1].split("item [", 1)[0]
    entries = re.findall(r'intervals \[\d+\]:\s*xmin = ([\d.]+)\s*xmax = [\d.]+\s*text = "([^"]*)"', tier)
    words = [(float(at), label) for at, label in entries if label and label != "#"]
    with wave.open(str(wav)) as f:
        duration = f.getnframes() / f.getframerate()
    assert len(words) == 10
    return Reference(speaker, wav, "de", 0, duration, " ".join(w for _, w in words),
                     {i: at for i, (at, _) in enumerate(words)})


def evaluate(case, model, root, other_script=None, review=False):
    request = dict(filePath=str(case.wav), language=case.language, offset=case.start,
                   duration=case.end-case.start, text=other_script or case.script,
                   expectedSha256=HASHES[case.wav.name], allowPartial=review)
    try:
        result = worker.align(root, request, model)
    except worker.ProtocolError as exc:
        return {"accepted": False, "reason": str(exc)}
    assert result["sourceSha256"] == HASHES[case.wav.name]
    rate = result["sourceSampleRate"]
    first = math.floor(case.start * rate + .5)
    assert result["sourceStartFrame"] == first
    assert result["sourceFrameCount"] == math.floor((case.start + request["duration"]) * rate + .5) - first
    words = result["words"]
    assert [w["word"] for w in words] == [w.group() for w in worker.words_in(request["text"], case.language)]
    indices = [i for i, word in enumerate(words) if "at" in word]
    starts = [words[i]["at"] for i in indices]
    assert all(0 <= t < request["duration"] for t in starts) and all(a < b for a, b in zip(starts, starts[1:]))
    assert all(("confidence" in w) == ("at" in w) for w in words)
    partial = result.get("partial", False)
    assert (review and partial) or len(indices) == len(words)
    row = {"accepted": not partial, "suggestedIndices": indices}
    if other_script:
        return row
    return {**row, "verification": ("independent-spans" if partial else result.get("transcriptVerification", "independent-greedy")), "anchored": [
        {"index": i, "errorMs": round(1000 * (words[i]["at"]-at), 2), "hint": words[i]["confidence"]}
        for i, at in case.onsets.items() if i in indices
    ]}


def score(rows):
    accepted = [r for r in rows if r["accepted"]]
    observations = [w for r in rows for w in r.get("anchored", [])]

    def band(words):
        errors = [abs(w["errorMs"]) for w in words]
        return {"count": len(words), "within100ms": sum(e <= 100 for e in errors),
                "medianAbsoluteMs": median(errors) if errors else None, "maxAbsoluteMs": max(errors, default=None)}
    return {"takes": len(rows), "acceptedTakes": len(accepted),
            "partialTakes": sum(not r["accepted"] and bool(r.get("suggestedIndices")) for r in rows),
            "expectedWords": sum(r["count"] for r in rows), "proposedWords": sum(len(r.get("suggestedIndices", [])) for r in rows),
            "expectedAnchors": sum(r["anchors"] for r in rows), "timedAnchors": band(observations),
            "reviewHint": band([w for w in observations if w["hint"] < .55]),
            "otherHint": band([w for w in observations if w["hint"] >= .55])}


def run(root, fixtures, review=False, extra_english=False):
    import torch
    torch.set_num_threads(3)
    selected = EXTRA_ENGLISH if extra_english else ENGLISH
    sources = [list(english_windows(fixtures, name, starts)) for name, starts in selected.items()]
    pairs = [(sources[i][j], sources[(i+1) % 3][j+1]) for j in range(0, len(sources[0]), 2) for i in range(3)]
    if not extra_english:
        pairs.append((german_window(fixtures, "L1French"), german_window(fixtures, "L1German")))
    output, previous_language, model = [], None, None
    for pair in pairs:
        left, right = pair
        assert left.wav != right.wav and left.speaker != right.speaker
        if left.language != previous_language:
            model = worker.load_model(root, left.language)
            previous_language = left.language
        # Source intervals are placed a quarter second apart on a common clock.
        assert min(left.end-left.start, right.end-right.start+.25) > .25
        rows = []
        for index, case in enumerate(pair):
            started = monotonic()
            row = evaluate(case, model, root, review=review)
            row["wallSeconds"] = round(monotonic() - started, 3)
            row.update(speaker=case.speaker, file=case.wav.name, offset=case.start, pictureStart=3+.25*index,
                       count=len(worker.words_in(case.script, case.language)), anchors=len(case.onsets))
            other = pair[1-index]
            if case.script.casefold() != other.script.casefold():
                wrong = evaluate(case, model, root, other.script, review)
                row["otherSpeakerScriptAccepted"] = wrong["accepted"]
                row["otherSpeakerSuggestedIndices"] = wrong.get("suggestedIndices", [])
            if review or case.script.casefold() == other.script.casefold():
                # The German speakers read the same prompt. A changed word
                # tests transcript matching there. Also challenge reviewed English spans.
                words = case.script.split()
                index = len(words) - 1 if case.language == "de" else len(words) // 2
                words[index] = "war" if case.language == "de" else "zebra"
                assert words[index].lower() not in case.script.lower().split()
                wrong = evaluate(case, model, root, " ".join(words), review)
                row["changedWordAccepted"] = wrong["accepted"]
                row["changedWordSuggested"] = index in wrong.get("suggestedIndices", [])
            rows.append(row)
        output.append({"language": left.language, "bothAccepted": all(r["accepted"] for r in rows), "references": rows})
    return {"pairs": output, "byLanguage": {language:score([r for p in output if p["language"] == language
            for r in p["references"]]) for language in sorted({p["language"] for p in output})}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", action="store_true", help="Measure partial drafts and test changed words on every take.")
    parser.add_argument("--extra-english", action="store_true", help="Check six separate conversation windows from the same source recordings.")
    for key in ("root", "fixtures", "output"):
        parser.add_argument("--" + key, required=True, type=Path)
    args = parser.parse_args()
    report = run(args.root.resolve(), args.fixtures.resolve(), args.review, args.extra_english)
    args.output.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report["byLanguage"], indent=2))
    rows = [r for pair in report["pairs"] for r in pair["references"]]
    if any(r.get("otherSpeakerScriptAccepted") or r.get("otherSpeakerSuggestedIndices")
           or r.get("changedWordAccepted") or r.get("changedWordSuggested") for r in rows):
        raise SystemExit("An incorrect speaker script or changed word was accepted.")
    previously_accepted = {("SBC001.wav", 42.84), ("SBC004.wav", 948.92), ("L1German-SpeakingGerman.wav", 0)}
    if not args.extra_english and not previously_accepted.issubset({(r["file"], r["offset"]) for r in rows if r["accepted"]}):
        raise SystemExit("A previously matched human recording has lost its timing proposal.")
