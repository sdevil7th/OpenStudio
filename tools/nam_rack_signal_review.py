#!/usr/bin/env python3
"""Offline NAM checks with synthetic inputs. Requires NumPy and SoundFile.

Only the local manifests contain preset paths. The listening folder contains
level-matched copies and a network-free index. Never modify the source files.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import os
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET

import numpy as np
import soundfile as sf


RATE = 48_000
LABELS = {
    "fuzz-0": "Fuzz · Vintage", "fuzz-1": "Fuzz · Sustain", "fuzz-2": "Fuzz · Gated",
    "delay-0": "Delay · Digital", "delay-1": "Delay · Tape",
    "reverb": "Reverb", "pad": "Reverb + Pad", "precision": "Precision Drive",
    "precision-gated": "Precision Drive · Gate 50%", "distortion-8x": "Distortion · 8×",
}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scenario(name: str, preset: Path, signal: str, controls: dict, *,
             factor: int = 4, channels: int = 1, block: int = 16) -> dict:
    return dict(id=name, sampleRate=RATE, bufferPattern=[block],
                oversamplingFactor=factor, routedInputChannels=channels,
                racks=[dict(presetPath=str(preset), input=signal, overrides=controls)])


def headroom_cases(guitar: Path, bass: Path) -> list[dict]:
    # Match the live probe's guitar Distortion override. First restore each
    # preset unchanged at Output, then resolve the comparison from readback.
    cases = []
    for source, preset in (("guitar", guitar), ("bass", bass)):
        for effect, changes in (("dry", {"reverbEnabled": 0}),
                                ("reverb", {"reverbEnabled": 1, "reverbPad": 0}),
                                ("pad", {"reverbEnabled": 1, "reverbPad": 1})):
            controls = {"chaosEnabled": 1} if source == "guitar" else {}
            cases.append(scenario(f"{source}-{effect}", preset, source, controls | changes))
    return cases


def write_json(path: Path, value) -> None:
    with path.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)


def render(app: Path, folder: Path, cases: list[dict], seconds: float) -> dict:
    folder.mkdir()
    manifest = folder / "cases.json"
    write_json(manifest, dict(schemaVersion=1, repeats=1, warmupSeconds=0.5,
                             measurementSeconds=seconds, probeCallbackHeap=True,
                             exportDirectory="native", cases=cases))
    result = folder / "result.json"
    env = {k: v for k, v in os.environ.items() if not k.startswith("OPENSTUDIO_NAM_")}
    env.update(OPENSTUDIO_NAM_CPU_SCENARIOS=str(manifest), OPENSTUDIO_NAM_TWO_RACK_CPU_ONLY="1",
               TEMP=str(folder), TMP=str(folder), TMPDIR=str(folder))
    with (folder / "run.log").open("xb") as log:
        process = subprocess.run([app, "--nam-rack-regression-headless", result], env=env,
                                 stdout=log, stderr=subprocess.STDOUT, timeout=900,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    report = json.loads(result.read_text(encoding="utf-8-sig"))
    if process.returncode or not report["success"]:
        failures = [c["detail"] for c in report["checks"] if c["status"] == "fail"]
        raise RuntimeError(f"Native render failed, see {result}. {failures[:4]}")
    by_name = {c["id"]: c for c in report["cases"]}
    if len(report["cases"]) != len(cases) or set(by_name) != {c["id"] for c in cases}:
        raise ValueError("Incomplete or duplicate render set")
    for case in by_name.values():
        rack = case["racks"][0]
        if not (case["processingValid"] and rack["resourcesLoaded"] and rack["overridesReadbackMatched"]
                and not case["nonFiniteCount"] and case["callbackHeapMeasured"]
                and not case["callbackAllocations"] and not case["callbackFrees"]
                and not rack["diagnostics"]["modelSnapshotLockMissCount"]
                and not rack["diagnostics"]["rackOutputEmergencyMuteTripCount"]
                and rack["ampLoaded"] and rack["ampExecuted"]):
            raise ValueError(f"{case['id']} did not verify model execution or processing integrity")
        if Path(rack["exportPath"]).resolve() != folder / "native" / f"{case['id']}-rack-1.wav":
            raise ValueError("Unexpected audio destination")
    return by_name


def read_audio(case: dict) -> np.ndarray:
    rack = case["racks"][0]
    path = Path(rack["exportPath"])
    audio, rate = sf.read(path, dtype="float32", always_2d=True)
    if (rate != RATE or audio.shape != (case["warmupFrames"] + case["measuredFrames"], 2)
            or not np.isfinite(audio).all() or not np.any(audio)):
        raise ValueError(f"Invalid stereo WAV {path}")
    hashes = [hashlib.sha256(lane.astype("<f4").tobytes()).hexdigest() for lane in audio.T]
    if hashes != rack["outputChannelSha256"]:
        raise ValueError(f"Unexpected PCM {path}")
    return audio[case["warmupFrames"]:].astype(np.float64)


def rms(audio: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.square(audio))))


def db(value: float) -> float:
    return 20 * math.log10(max(value, 1e-10))


def state(case: dict) -> dict[str, str]:
    return ET.fromstring(case["racks"][0]["actualState"]).attrib


def pedal_cases(guitar: Path, bass: Path) -> list[dict]:
    base = dict(ampEnabled=0, cabEnabled=0, cabRequestedEnabled=0, preEqEnabled=0,
                eqEnabled=0, compressorEnabled=0, modulatorEnabled=0, reverbEnabled=0,
                delayEnabled=0, precisionDriveEnabled=0, chaosEnabled=0, fuzzEnabled=0,
                octaverEnabled=0, cabRoomEnabled=0, cabDoublerEnabled=0,
                inputTrimDb=0, outputTrimDb=-10, gateThresholdDb=-100,
                chaosGate=0, precisionDriveGate=0, pedalMix=0)
    cases = []
    for source, preset in (("guitar", guitar), ("bass", bass)):
        controls = {
            "bypass": {},
            "precision": dict(precisionDriveEnabled=1, precisionDriveDrive=0.5, precisionDriveVolumeDb=0),
            "distortion": dict(chaosEnabled=1, chaosDrive=0.75, chaosMode=0, chaosMix=1),
            "octave-down": dict(octaverEnabled=1, octaverDirectMix=0, octaverDownMix=1, octaverUpMix=0),
            "octave-up": dict(octaverEnabled=1, octaverDirectMix=0, octaverDownMix=0, octaverUpMix=1),
        }
        controls["precision-gated"] = controls["precision"] | dict(precisionDriveGate=0.5)
        controls["distortion-8x"] = controls["distortion"]
        controls["distortion-gated"] = controls["distortion"] | dict(chaosGate=0.5)
        for voice in range(3):
            controls[f"fuzz-{voice}"] = dict(fuzzEnabled=1, fuzzVoice=voice, fuzzDrive=0.75)
        for speed, attack in (("fast", 1), ("slow", 40)):
            controls[f"compressor-{speed}"] = dict(compressorEnabled=1, compressorComp=0.75,
                                                  compressorAttackMs=attack, compressorMix=1)
        for name, params in controls.items():
            cases.append(scenario(f"{source}-{name}", preset, f"{source}-dynamics",
                                  base | params, factor=8 if name.endswith("-8x") else 4, block=128))
    reverb = dict(reverbEnabled=1, reverbShimmer=0, reverbMix=0.5,
                  reverbPreDelayMs=25, reverbDecaySec=2)
    delay = dict(delayEnabled=1, delayTempoSync=0, delayTimeMs=300, delayFeedback=0.5,
                 delayPingPong=1, delayMix=0.5, delayMod=0, delayDucker=0)
    for name, params in (("bypass", {}), ("reverb", reverb | dict(reverbPad=0)),
                         ("pad", reverb | dict(reverbPad=1)), ("delay-0", delay | dict(delayMode=0)),
                         ("delay-1", delay | dict(delayMode=1))):
        cases.append(scenario(f"burst-{name}", guitar, "burst", base | params, channels=2, block=128))
    return cases


def measure(name: str, audio: np.ndarray) -> dict:
    def level(start, end):
        return round(db(rms(audio[round(start * RATE):round(end * RATE)])), 2)

    result = dict(peakDb=db(np.abs(audio).max()), finalSecondDb=level(8, 9))
    if name.startswith("burst-"):
        result.update(sideReturnDb=db(rms(audio[round(0.05 * RATE):, 1])),
                      decayDb=[level(i, i + 1) for i in range(1, 8)],
                      echoDb=[level(i * 0.3, i * 0.3 + 0.06) for i in range(1, 6)])
    else:
        hz = 30.8677063 if name.startswith("bass-") else 82.4068892
        section = audio[round(2.3 * RATE):round(3.3 * RATE), 0]
        window = np.hanning(len(section))
        # One-second coherent projections at the expected string frequencies.
        # These measure components, without asserting reliable pitch tracking.
        phase = -2j * np.pi * hz * np.arange(len(section)) / RATE
        result.update(picksDb=[level(t, t + 0.25) for t in (0, 0.5, 1, 1.5)],
                      attackDb=level(0, 0.02), chordDb=level(3.5, 5),
                      postMuteDb=level(5.1, 5.5),
                      partialsDb=[db(2 * abs(np.sum(section * window * np.exp(phase * ratio)))
                                     / window.sum()) for ratio in (0.5, 1, 2)])
    return result


def listening_set(output: Path, rendered: dict) -> dict:
    target = output / "listening"
    target.mkdir()
    results = {}
    groups = {}
    for name, case in rendered.items():
        signal, effect = name.split("-", 1)
        groups.setdefault(signal, {})[effect] = case
    sections = []
    for signal, group in groups.items():
        audio = {key: read_audio(case) for key, case in group.items()}
        if any(case["racks"][0]["inputChannelSha256"] != group["bypass"]["racks"][0]["inputChannelSha256"]
               for case in group.values()):
            raise ValueError(f"Unmatched {signal} inputs")
        # Match mean stereo power over the whole file, using one target for
        # the entire family so any A/B pairing is valid without clipping.
        common = min(0.04, *(0.8 * rms(y) / np.max(np.abs(y)) for y in audio.values()))
        rows = []
        for key in sorted(audio, key=lambda k: (k != "bypass", k)):
            y = audio[key]
            name = f"{signal}-{key}"
            item = measure(name, y)
            item["differenceDb"] = db(rms(y - audio["bypass"]))
            if key != "bypass" and np.array_equal(y, audio["bypass"]):
                raise ValueError(f"No change for {name}")
            gain = common / rms(y)
            path = target / f"{name}.wav"
            sf.write(path, y * gain, RATE, subtype="PCM_24")
            verified, rate = sf.read(path, always_2d=True)
            if (verified.shape != y.shape or rate != RATE or np.max(abs(verified)) > 0.800001
                    or abs(db(rms(verified)) - db(common)) > 0.001):
                raise ValueError(f"Level check failed for {name}")
            item.update(appliedDb=db(gain), matchedDb=db(common), sha256=digest(path))
            results[name] = item
            label = html.escape(LABELS.get(key, key.replace("-", " ").capitalize()))
            rows.append(f'<label>{label}<audio controls preload="none" src="{path.name}"></audio></label>')
        sections.append(f'<section><h2>{signal.capitalize()}</h2>{"".join(rows)}</section>')
    (target / "index.html").write_text("""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>NAM Rack listening review</title>
<style>body{background:#11161e;color:#eaf1fc;font:16px/1.5 system-ui;margin:4vw auto;padding:0 4vw;max-width:57rem}
section{background:#1b2431;border-radius:16px;padding:1rem 1.4rem;margin:1.5rem 0}
h2{color:#87dae1;margin:0 0 .5rem}label{display:flex;flex-wrap:wrap;align-items:center;gap:1rem;
padding:.5rem 0;border-top:1px solid #374358}audio{margin-left:auto;width:min(100%,32rem);height:40px}</style>
<h1>NAM Rack listening review</h1><p>Start at low volume. Synthetic sources at 48 kHz with 4× drive
unless marked 8×. Each group shares one RMS level. Perceived loudness can differ.</p>
<p>Compare the four softer picks, low note at 2 s, chord at 3.5 s and mute at 5 s.
The last group starts with a short left-only burst. Listen for repeats, stereo spread and tail decay.</p>
""" + "".join(sections) + """
<script>let active;document.addEventListener('play', e => {
 if(active && active!==e.target)active.pause();active=e.target
},true)</script></html>""", encoding="utf-8")
    return results


def compare_headroom(app: Path, output: Path, cases: list[dict], reduction: float) -> dict:
    original = render(app, output / "original", cases, 4)
    trimmed = []
    for case in cases:
        rack = case["racks"][0]
        gain = float(state(original[case["id"]])["outputTrimDb"])
        if gain - reduction < -24:
            raise ValueError("Insufficient range for this Output reduction")
        gain = float(np.float32(gain - reduction))
        trimmed.append(scenario(case["id"], Path(rack["presetPath"]), rack["input"],
                                rack["overrides"] | {"outputTrimDb": gain}))
    revised = render(app, output / "lower-output", trimmed, 4)
    results = {}
    for name, before in original.items():
        after = revised[name]
        left, right = (case["racks"][0] for case in (before, after))
        a, b = state(before), state(after)
        changed = {k for k in a.keys() | b.keys() if a.get(k) != b.get(k)}
        if (changed != {"outputTrimDb"} or left["inputChannelSha256"] != right["inputChannelSha256"]
                or not math.isclose(float(a["outputTrimDb"]) - float(b["outputTrimDb"]), reduction, abs_tol=1e-5)):
            raise ValueError(f"Comparison changed more than Output in {name}: {changed}")
        x, y = read_audio(before), read_audio(after)
        pair = [item["diagnostics"] for item in (left, right)]
        peaks = [d["rackMaximumRawOutputPeakLinear"] for d in pair]
        # Peak witnesses include the full warmup. Compare the complete run at
        # the actual output boundary, independently of the track fader.
        if not math.isclose(db(peaks[0]) - db(peaks[1]), reduction, abs_tol=0.002):
            raise ValueError(f"Raw output did not move by {reduction} dB in {name}")
        results[name] = dict(rawPeaks=peaks, reductionDb=reduction,
                             outputGuardFrames=[d["rackOutputSafetyGuardHitCount"] for d in pair],
                             compensatedResidualDb=db(rms(x - y * 10 ** (reduction / 20))))
    return results


def compare_reviews(reference: Path, candidate: Path) -> int:
    """Require the same cases, effective controls, captures, inputs and full stereo PCM."""
    def reports(root):
        result = {}
        for path in root.glob("*/result.json"):
            report = json.loads(path.read_text(encoding="utf-8-sig"))
            if not report["success"]:
                raise ValueError(f"Unsuccessful report {path}")
            for case in report["cases"]:
                key = path.parent.name, case["id"]
                if key in result or len(case["racks"]) != 1:
                    raise ValueError(f"Unexpected rack set in {path}")
                result[key] = case
        return result

    baseline, revised = reports(reference), reports(candidate)
    if not baseline or baseline.keys() != revised.keys():
        raise ValueError("Both reviews must contain the same nonempty set of cases")
    count = 0
    for key, before in baseline.items():
        after = revised[key]
        a, b = before["racks"][0], after["racks"][0]
        fields = ("presetSha256", "actualState", "inputChannelSha256", "outputChannelSha256",
                  "ampModelPathSha256", "pedalModelPathSha256", "cabIRPathSha256")
        if (any(before[field] != after[field] for field in ("configuration", "warmupFrames", "measuredFrames"))
                or any(a.get(field) != b.get(field) for field in fields)):
            raise ValueError(f"Different setup or audio for {key}")
        for case in (before, after):
            read_audio(case)
        count += 2 * (after["warmupFrames"] + after["measuredFrames"])
    return count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("app", "guitar", "bass", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--mode", choices=("headroom", "pedals"), default="headroom")
    parser.add_argument("--compare-to", type=Path, help="Require exact reproduction of this local review")
    parser.add_argument("--reduction-db", type=float, default=3)
    args = parser.parse_args()
    if not 0 < args.reduction_db <= 48:
        parser.error("Output reduction must be positive and within 48 dB")
    app, guitar, bass = [p.resolve(strict=True) for p in (args.app, args.guitar, args.bass)]
    output = args.output.resolve()
    source_hashes = {p: digest(p) for p in (app, guitar, bass)}
    output.mkdir(parents=True, exist_ok=False)
    if args.mode == "pedals":
        results = listening_set(output, render(app, output / "pedals", pedal_cases(guitar, bass), 9))
    else:
        results = compare_headroom(app, output, headroom_cases(guitar, bass), args.reduction_db)
    if any(digest(p) != h for p, h in source_hashes.items()):
        raise ValueError("A source changed during the comparison")
    identical = compare_reviews(args.compare_to, output) if args.compare_to else None
    write_json(output / "review.json", dict(executableSha256=source_hashes[app], identicalSamples=identical,
               processing="pass", measurements="diagnostic_only", tone="not_asserted", results=results))
    print(output / "review.json")


if __name__ == "__main__":
    main()
