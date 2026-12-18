"""Render OpenStudio's pinned Indic voices and prepare a local blind listening test.

See tests/fixtures/indic-speech/README.md. Only IDs in the supplied consent manifest
are read. No voice, reference transcript or listener score is sent over the network.
"""
from __future__ import annotations

import argparse
import base64
from collections import Counter, defaultdict
import csv
import hashlib
import io
import itertools
import json
import os
from pathlib import Path
import platform
import random
import re
import shutil
import subprocess
from statistics import mean
import tempfile
import time
import uuid
import wave

try:
    import psutil
except ImportError:
    psutil = None

from voice_clone import plain, unprotect
from indic_speech_install import spec_for

TOOLS = Path(__file__).resolve().parent
PROMPTS = TOOLS.parent / "tests" / "fixtures" / "indic-speech" / "prompts.json"
PROVIDERS = {"indicf5-local": {"hi-IN", "bn-IN", "bn-BD"}, "banglabox-local": {"bn-IN", "bn-BD"}}
DIMENSIONS = ("naturalness", "speakerSimilarity", "regionalPronunciation", "intelligibility")
CARD_FIELDS = ("locale", "trial", "text", "reference", "sample", *DIMENSIONS, "notes")
CARD_HEADINGS = {
    "hi": ("भाषा और क्षेत्र", "परीक्षण", "पढ़ा गया पाठ", "मूल आवाज़ की फ़ाइल", "नमूने की फ़ाइल",
           "बोलने का स्वाभाविकपन", "मूल आवाज़ से समानता", "क्षेत्रीय उच्चारण", "शब्दों की स्पष्टता", "टिप्पणी"),
    "bn": ("ভাষা ও অঞ্চল", "পরীক্ষা", "পাঠ্য", "মূল কণ্ঠের ফাইল", "নমুনার ফাইল",
           "বলার স্বাভাবিকতা", "মূল কণ্ঠের সঙ্গে মিল", "আঞ্চলিক উচ্চারণ", "কথার স্পষ্টতা", "মন্তব্য"),
}
SCORE_DIGITS = {symbol: value for digits in ("12345", "१२३४५", "১২৩৪৫")
                for value, symbol in enumerate(digits, start=1)}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, data):
    stage = path.with_suffix(".tmp")
    stage.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    stage.replace(path)


def environment_python(root):
    return root / "env" / "Scripts" / "python.exe"


def preflight(vault):
    try:
        ram = psutil.virtual_memory().total if psutil is not None else None
    except OSError:
        ram = None
    try:
        gpu = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total,driver_version",
                              "--format=csv,noheader"], capture_output=True, text=True, timeout=5)
        gpu_info = gpu.stdout.strip().splitlines() if gpu.returncode == 0 else []
    except (OSError, subprocess.TimeoutExpired):
        gpu_info = []
    report = {"platform": platform.platform(), "cpu": platform.processor(), "systemRamBytes": ram,
              "logicalCores": os.cpu_count(), "nvidiaNameMemoryDriver": gpu_info, "packs": {}}
    for provider in PROVIDERS:
        pack = vault / provider
        receipt = pack / "ready.json"
        details = read_json(receipt) if receipt.is_file() else {}
        report["packs"][provider] = {
            "receiptPresent": receipt.is_file(), "interpreterPresent": environment_python(pack).is_file(),
            "revision": details.get("revision"), "device": details.get("device"),
            "installedLogicalBytes": sum(f.stat().st_size for f in pack.rglob("*") if f.is_file()),
        }
    return report


def speakers_for_run(spec_path, vault, locales):
    speakers = []
    used = set()
    for index, entry in enumerate(read_json(spec_path)["speakers"]):
        locale = entry["locale"]
        if locale not in locales:
            continue
        identity = entry["referenceId"]
        if not re.fullmatch(r"[0-9a-f]{32}", identity) or (identity, locale) in used:
            raise ValueError("Each speaker and locale needs a unique enrolled reference ID")
        if entry.get("localListeningConsent") is not True:
            raise ValueError("Every speaker must permit local synthesis and blind listening")
        used.add((identity, locale))
        ref = unprotect(plain(vault / "references" / (identity + ".voice")))
        if ref.get("id") != identity or ref.get("rights") not in ("self", "permission"):
            raise ValueError("Qualification requires a permitted, enrolled human speaker")
        metadata = {k: ref[k] for k in
                    ("id", "sha256", "sampleRate", "createdAt", "start", "duration", "label", "rights", "scope", "evidence")}
        transcript = ref.get("transcript")
        if transcript:
            metadata["transcript"] = {k: transcript[k] for k in ("version", "revision", "language", "sha256")}
        ref_bytes = base64.b64decode(ref["audio"], validate=True)
        if hashlib.sha256(ref_bytes).hexdigest() != ref["sha256"]:
            raise ValueError("Enrolled reference checksum failed")
        # External comparison recordings are optional and must be consented by the same speaker.
        anchors = {int(k): (spec_path.parent / v).resolve() for k, v in entry.get("realTakes", {}).items()}
        if any(i < 1 or i > 24 or not p.is_file() for i, p in anchors.items()):
            raise ValueError("Real take keys are prompt positions 1–24 with existing WAV files")
        speakers.append({"key": f"S{index + 1:03d}", "locale": locale, "metadata": metadata,
                         "audio": ref_bytes, "anchors": anchors})
    if not speakers:
        raise ValueError("No approved speaker was selected for the requested locales")
    return speakers


def make_trials(speakers, prompts, count):
    trials = []
    # Keep each speaker together so the warm queue measures both repeated and changed conditioning.
    for speaker in speakers:
        statements = prompts[speaker["locale"]]
        for index in range(count):
            number = index % len(statements)
            trials.append({"trial": uuid.uuid4().hex[:16], "speaker": speaker["key"], "locale": speaker["locale"],
                           "promptPosition": number + 1, "text": statements[number],
                           "repetition": index // len(statements)})
    return trials


def inspect_rendered_wav(path, reply):
    """Read the actual worker PCM, including its last frame, before admitting a take."""
    with wave.open(str(path), "rb") as stream:
        rate, frames = stream.getframerate(), stream.getnframes()
        if (rate != 24000 or rate != reply["sampleRate"] or not 0 < frames <= rate * 60
                or frames != reply["frames"] or stream.getnchannels() != 1
                or stream.getsampwidth() != 3 or stream.getcomptype() != "NONE"):
            raise ValueError("Expected a complete 24 kHz mono PCM24 speech take matching the worker result")
        first_sample = None
        varied = False
        remaining = frames
        while remaining:
            count = min(remaining, 8192)
            block = stream.readframes(count)
            if len(block) != count * 3:
                raise ValueError("The speech WAV ended before its declared last frame")
            if first_sample is None:
                first_sample = block[:3]
            varied = varied or block != first_sample * count
            remaining -= count
        if not varied:
            raise ValueError("The speech WAV contains a constant signal")
    return rate, frames


def valid_generation_policy(provider, request, policy):
    """Validate archived pack policies and host processing for the selected route."""
    if request.get("provider") != provider:
        return False
    if policy == spec_for(provider)["policy"]:
        return True
    if policy == "banglabox-reference-audio-v2":
        return provider == "banglabox-local" and request.get("language") == "Bengali"
    if (policy != "indicf5-reference-text-hi-v2" or provider != "indicf5-local"
            or request.get("language") != "Hindi"):
        return False
    clone = request.get("clone")
    transcript = clone.get("transcript") if isinstance(clone, dict) else None
    return (isinstance(transcript, dict) and transcript.get("language") == "en"
            and isinstance(transcript.get("sha256"), str)
            and re.fullmatch("[0-9a-f]{64}", transcript["sha256"]) is not None)


class WorkerMemory:
    """Sample the launched process and its descendants, including Windows venv redirectors."""
    def __init__(self, pid):
        self.launcher = None
        if psutil is not None:
            try:
                self.launcher = psutil.Process(pid)
            except psutil.Error:
                pass
        self.members = []
        self.refresh_after = 0
        self.peak_instance = self.peak_private = None
        self.peak_tree_rss = self.peak_tree_private = None
        self.max_members = 0

    def sample(self, *, refresh=False):
        if self.launcher is None:
            return
        now = time.monotonic()
        if refresh or now >= self.refresh_after:
            self.refresh_after = now + 0.5
            try:
                self.members = [self.launcher, *self.launcher.children(recursive=True)]
            except psutil.Error:
                pass  # Cached members can still be alive after their launcher exits.
        rss_values, private_values = [], []
        for proc in self.members:
            try:
                if not proc.is_running():  # Includes PID reuse since discovery.
                    continue
                info = proc.memory_info()
            except psutil.Error:
                continue
            rss_values.append(info.rss)
            self.peak_instance = max(self.peak_instance or 0, getattr(info, "peak_wset", info.rss))
            private = getattr(info, "private", None)
            if private is not None:
                private_values.append(private)
                self.peak_private = max(self.peak_private or 0, private)
        if rss_values:
            self.max_members = max(self.max_members, len(rss_values))
            # Sum current snapshots. Separate processes may reach their lifetime peaks at different times.
            self.peak_tree_rss = max(self.peak_tree_rss or 0, sum(rss_values))
            if len(private_values) == len(rss_values):
                self.peak_tree_private = max(self.peak_tree_private or 0, sum(private_values))

    def report(self):
        # Legacy fields describe the largest individual process. Tree fields include
        # the Windows redirector and worker; summed RSS can count shared pages twice.
        return {"instancePeakWorkingSetBytes": self.peak_instance, "sampledPeakPrivateBytes": self.peak_private,
                "sampledPeakTreeWorkingSetBytes": self.peak_tree_rss, "sampledPeakTreePrivateBytes": self.peak_tree_private,
                "maxSampledTreeProcesses": self.max_members}


class Batch:
    """Use the same private captured request and bounded stdio protocol as the DAW."""
    def __init__(self, root, provider, project, *, references=None):
        self.references = references
        self.root = root
        self.provider = provider
        self.project = project
        self.process = None
        self.sent = 0

    def close(self):
        if self.process is None:
            return
        try:
            self.process.stdin.close()
        except BrokenPipeError:
            pass
        try:
            self.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=10)
        self.process = None

    def render(self, request, timeout):
        if self.sent == 16:
            self.close()
        started = time.perf_counter()
        cold = self.process is None
        if cold:
            cmd = [str(environment_python(self.root)), "-I", str(TOOLS / "indic_speech.py"),
                   "--provider", self.provider, "--root", str(self.root),
                   "--batch-project", str(self.project)]
            if self.references is not None:
                cmd.extend(["--vault", str(self.references)])
            self.process = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.sent = 0
        memory = WorkerMemory(self.process.pid)
        key = uuid.uuid4().hex
        folder = self.project / key
        folder.mkdir()
        write_json(folder / "clone-input.json", {**request, "requestId": key, "projectId": self.project.name})
        self.process.stdin.write(key.encode("ascii") + b"\n")
        self.process.stdin.flush()
        self.sent += 1
        result = folder / "clone-result.json"
        min_free = None
        while not result.is_file():
            if time.perf_counter() - started > timeout:
                raise TimeoutError(f"{self.provider} exceeded the per-cue timeout")
            if self.process.poll() is not None and not result.is_file():
                raise RuntimeError(f"{self.provider} exited without a completed result")
            memory.sample()
            free = shutil.disk_usage(self.project).free
            min_free = free if min_free is None else min(min_free, free)
            time.sleep(.075)
        seconds = time.perf_counter() - started
        memory.sample(refresh=True)
        reply = read_json(result)
        if not reply.get("success") and reply.get("requestId") == key:
            raise RuntimeError(f"{self.provider}: {reply.get('error') or 'speech generation failed'}")
        if (reply.get("success") is not True or reply.get("completed") is not True or reply.get("provider") != self.provider
                or reply.get("requestId") != key or reply.get("language") != request["language"]
                or not valid_generation_policy(self.provider, request, reply.get("generationPolicy"))
                or reply.get("modelRevision") != request["modelRevision"]):
            raise RuntimeError(f"{self.provider} returned a failed or inconsistent result")
        wav = folder / "clone-output.wav"
        rate, frames = inspect_rendered_wav(wav, reply)
        stats = {"secondsToPlayable": round(seconds, 4), "audioSeconds": frames / rate,
                 "realTimeFactor": round(seconds * rate / frames, 4), "processCold": cold,
                 "generationPolicy": reply["generationPolicy"],
                 "seed": reply.get("seed"), "gainDb": reply.get("gainDb"), "peak4x": reply.get("peak4x"),
                 "reusedModel": reply.get("reusedModel"), "reusedPrompt": reply.get("reusedPrompt"),
                 **memory.report(),
                 "outputVolumeMinFreeBytes": min_free, "peakGpuAllocatedBytes": reply.get("peakGpuAllocatedBytes"),
                 "peakGpuReservedBytes": reply.get("peakGpuReservedBytes")}
        return wav, stats


def listening_wav(source, output):
    """Equalize listening copies with one constant gain and a clipping ceiling."""
    import numpy as np
    import soundfile as sf
    from scipy.signal import resample_poly
    from math import gcd
    with sf.SoundFile(source) as stream:
        if not 0 < len(stream) <= 120 * stream.samplerate or stream.channels not in (1, 2):
            raise ValueError("Expected a bounded mono or stereo listening WAV")
        rate = stream.samplerate
        x = stream.read(dtype="float32", always_2d=True).mean(axis=1)
    if rate != 24000:
        common = gcd(rate, 24000)
        x = resample_poly(x, 24000 // common, rate // common)
    peak = np.abs(x).max()
    if not np.isfinite(x).all() or peak < 1e-6:
        raise ValueError("Non-finite or silent listening WAV")
    active = x[np.abs(x) > peak * .01]
    gain = min(.92 / float(peak), .1 / float(np.sqrt(np.mean(active * active))))
    sf.write(output, x * gain, 24000, subtype="PCM_16")


def prepare_listening(output, trials, speakers):
    waiting = output / ".listening-in-progress"
    waiting.mkdir()
    reference_files = {}
    for speaker in speakers:
        name = uuid.uuid4().hex[:16] + ".wav"
        listening_wav(io.BytesIO(speaker["audio"]), waiting / name)
        reference_files[speaker["key"]] = name
    randomizer = random.SystemRandom()
    answer_key = []
    rating_rows = []
    for trial in trials:
        if trial["repetition"]:
            continue
        speaker = next(s for s in speakers if s["key"] == trial["speaker"])
        candidates = list(trial["outputs"].items())
        position = trial["promptPosition"]
        if position in speaker["anchors"]:
            candidates.append(("human", speaker["anchors"][position]))
        randomizer.shuffle(candidates)
        for slot, (provider, path) in enumerate(candidates):
            name = trial["trial"] + f"-{chr(65 + slot)}.wav"
            listening_wav(path, waiting / name)
            answer_key.append({"sample": name, "provider": provider, "speaker": speaker["key"], "promptPosition": position,
                               "trial": trial["trial"], "locale": trial["locale"]})
            rating_rows.append(dict(locale=trial["locale"], trial=trial["trial"], text=trial["text"],
                                    reference=reference_files[speaker["key"]], sample=name))
    groups = {trial: list(rows) for trial, rows in itertools.groupby(rating_rows, key=lambda r: r["trial"])}
    order = list(groups)
    randomizer.shuffle(order)
    rows = [row for trial in order for row in groups[trial]]
    def write_card(name, headings, entries):
        with (waiting / name).open("w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.writer(handle)
            writer.writerow(headings)
            writer.writerows([row.get(field, "") for field in CARD_FIELDS] for row in entries)
    write_card("ratings.csv", CARD_FIELDS, rows)
    for locale in sorted({row["locale"] for row in rows}):
        language = locale.split("-")[0]
        write_card(f"ratings-{locale}.csv", CARD_HEADINGS[language], (r for r in rows if r["locale"] == locale))
        guide = PROMPTS.parent / f"listener-guide-{language}.md"
        if not (waiting / guide.name).exists():
            shutil.copyfile(guide, waiting / guide.name)
    write_json(output / "private-key.json", answer_key)
    waiting.rename(output / "listening")


def paired_interval(rows):
    """Percentile interval with independent resampling of speakers and raters."""
    speakers = sorted({s for s, _, _ in rows})
    raters = sorted({r for _, r, _ in rows})
    if min(len(speakers), len(raters)) < 2:
        return None
    # Each cell is one speaker's mean over that rater's paired prompts.
    rng = random.Random(9821)
    estimates = []
    for _ in range(1000):
        ss = Counter(rng.choices(speakers, k=len(speakers)))
        rr = Counter(rng.choices(raters, k=len(raters)))
        numerator = denominator = 0
        for s, r, delta in rows:
            weight = ss[s] * rr[r]
            numerator += weight * delta
            denominator += weight
        if denominator:
            estimates.append(numerator / denominator)
    estimates.sort()
    return [round(estimates[round((len(estimates) - 1) * q)], 3) for q in (.025, .975)]


def score(key_path, rating_paths):
    keys = {r["sample"]: r for r in read_json(key_path)}
    if len({p.resolve() for p in rating_paths}) != len(rating_paths):
        raise ValueError("Supply a separate scorecard once for each listener")
    groups = defaultdict(list)
    pairs = defaultdict(dict)
    coverage = defaultdict(lambda: {"speakers": set(), "listeners": set(), "trials": set(), "prompts": set()})
    for rater, path in enumerate(rating_paths):
        seen = set()
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            headers = reader.fieldnames or []
            canonical = next((dict(zip(labels, CARD_FIELDS)) for labels in (CARD_FIELDS, *CARD_HEADINGS.values())
                              if len(headers) == len(labels) and set(headers) == set(labels)), None)
            if canonical is None:
                raise ValueError("Unrecognized listening scorecard headings")
            for entry in reader:
                row = {canonical[k]: v for k, v in entry.items() if k in canonical}
                sample = row["sample"]
                key = keys.get(sample)
                if (not key or sample in seen or row["trial"] != key["trial"] or row["locale"] != key["locale"]):
                    raise ValueError("Duplicate sample or scorecard does not match the blind key")
                seen.add(sample)
                for dimension in DIMENSIONS:
                    cell = row[dimension].strip()
                    if not cell:
                        continue
                    if cell not in SCORE_DIGITS:
                        raise ValueError("Ratings must be integers from 1 to 5")
                    value = SCORE_DIGITS[cell]
                    group = (key["locale"], key["provider"], dimension)
                    groups[group].append(value)
                    measured = coverage[group]
                    measured["speakers"].add(key["speaker"])
                    measured["listeners"].add(rater)
                    measured["trials"].add(key["trial"])
                    if key.get("promptPosition") is not None:
                        measured["prompts"].add(key["promptPosition"])
                    pairs[(key["locale"], dimension, key["speaker"], rater, key["trial"])][key["provider"]] = value
    deltas = defaultdict(lambda: defaultdict(list))
    for (locale, dimension, speaker, rater, _), votes in pairs.items():
        if all(v in votes for v in PROVIDERS):
            deltas[(locale, dimension)][(speaker, rater)].append(votes["banglabox-local"] - votes["indicf5-local"])
    paired = defaultdict(dict)
    for (locale, dimension), cells in deltas.items():
        rows = [(s, r, mean(v)) for (s, r), v in cells.items()]
        paired_votes = [value for v in cells.values() for value in v]
        paired[locale][dimension] = {"speakerCount": len({s for s, _, _ in rows}), "listenerCount": len({r for _, r, _ in rows}),
                          "pairedRatings": len(paired_votes), "banglaBoxHigher": sum(v > 0 for v in paired_votes),
                          "indicF5Higher": sum(v < 0 for v in paired_votes), "ties": paired_votes.count(0),
                          "meanBanglaBoxMinusIndicF5": round(mean(v for _, _, v in rows), 3),
                          "speakerListenerBootstrap95": paired_interval(rows)}
    ratings = []
    for (locale, provider, dimension), values in sorted(groups.items()):
        measured = coverage[(locale, provider, dimension)]
        ratings.append({"locale": locale, "provider": provider, "dimension": dimension,
                        "count": len(values), "mean": round(mean(values), 3),
                        "speakerCount": len(measured["speakers"]), "listenerCount": len(measured["listeners"]),
                        "trialCount": len(measured["trials"]), "uniqueLines": len(measured["prompts"]) or None})
    return {"ratings": ratings,
            "pairedNaturalness": {locale: dims["naturalness"] for locale, dims in paired.items() if "naturalness" in dims},
            "pairedDimensions": dict(paired)}


def run(args):
    vault = args.voice_root.resolve()
    machine = preflight(vault)
    selected = set(args.locales or {s["locale"] for s in read_json(args.speakers)["speakers"]})
    if not selected or selected - {"hi-IN", "bn-IN", "bn-BD"}:
        raise ValueError("Select hi-IN, bn-IN or bn-BD")
    requested = {p for p in (args.providers or PROVIDERS) if selected & PROVIDERS[p]}
    if any(not any(locale in PROVIDERS[p] for p in requested) for locale in selected):
        raise ValueError("No selected provider supports one or more target locales")
    missing = [p for p in sorted(requested) if not all(machine["packs"][p][k] for k in
               ("receiptPresent", "interpreterPresent", "revision"))]
    if missing:
        raise ValueError("Missing installed voice pack or receipt: " + ", ".join(missing))
    speakers = speakers_for_run(args.speakers.resolve(), vault, selected)
    unrepresented = sorted(selected - {s["locale"] for s in speakers})
    if unrepresented:
        raise ValueError("No enrolled, consented speaker for requested locale: " + ", ".join(unrepresented))
    if "indicf5-local" in requested:
        for speaker in speakers:
            transcript = speaker["metadata"].get("transcript")
            if not transcript or not transcript.get("sha256"):
                raise ValueError("Save a reviewed reference transcript for every IndicF5 speaker")
    prompts = read_json(PROMPTS)
    trials = make_trials(speakers, prompts, args.takes_per_speaker)
    by_key = {s["key"]: s for s in speakers}
    work = args.output.resolve()
    work.mkdir(parents=True, exist_ok=False)
    (work / "raw").mkdir()
    report = {"status": "running", "host": machine, "results": [], "subjectiveQuality": "not_asserted",
              "takesPerSpeaker": args.takes_per_speaker, "freeBytesBefore": shutil.disk_usage(work).free}
    write_json(work / "measurements.json", report)
    try:
        with tempfile.TemporaryDirectory(dir=work) as tmp:
            for provider in sorted(requested):
                eligible = [r for r in trials if r["locale"] in PROVIDERS[provider]]
                if not eligible:
                    continue
                project = Path(tmp) / uuid.uuid4().hex
                project.mkdir()
                batch = Batch(vault / provider, provider, project)
                revision = machine["packs"][provider]["revision"]
                try:
                    for trial in eligible:
                        speaker = by_key[trial["speaker"]]
                        request = {"provider": provider, "language": "Hindi" if trial["locale"] == "hi-IN" else "Bengali",
                                   "rate": 1, "modelRevision": revision, "clone": speaker["metadata"], "text": trial["text"]}
                        wav, metrics = batch.render(request, args.timeout)
                        target = work / "raw" / (trial["trial"] + "-" + provider + ".wav")
                        wav.replace(target)
                        trial.setdefault("outputs", {})[provider] = target
                        report["results"].append({**metrics, "provider": provider, "speaker": trial["speaker"],
                                                  "trial": trial["trial"], "locale": trial["locale"],
                                                  "sha256": hashlib.sha256(target.read_bytes()).hexdigest()})
                        write_json(work / "measurements.json", report)
                finally:
                    batch.close()
        prepare_listening(work, trials, speakers)
        report["status"] = "completed"
    finally:
        if report["status"] == "running":
            report["status"] = "incomplete"
            if (work / ".listening-in-progress").exists():
                shutil.rmtree(work / ".listening-in-progress")
        report["freeBytesAfter"] = shutil.disk_usage(work).free
        write_json(work / "measurements.json", report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--voice-root", type=Path, default=Path(os.environ.get("APPDATA", ".")) / "OpenStudio/VoiceCloning")
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("preflight", help="Report machine, install receipts and logical file sizes")
    render = sub.add_parser("run", help="Render through installed workers and create a masked local listening pack")
    render.add_argument("--speakers", type=Path, required=True)
    render.add_argument("--output", type=Path, required=True, help="New, private output directory")
    render.add_argument("--locales", nargs="+", choices=["hi-IN", "bn-IN", "bn-BD"])
    render.add_argument("--providers", nargs="+", choices=sorted(PROVIDERS), help="Default: all eligible engines")
    render.add_argument("--takes-per-speaker", type=int, choices=range(1, 51), metavar="1..50", default=24)
    render.add_argument("--timeout", type=int, default=900, help="Seconds per cue")
    scoring = sub.add_parser("score", help="Score separate per-listener CSVs against the private key")
    scoring.add_argument("--key", required=True, type=Path)
    scoring.add_argument("--ratings", required=True, nargs="+", type=Path)
    args = parser.parse_args()
    if args.action == "preflight":
        print(json.dumps(preflight(args.voice_root.resolve()), indent=2))
        return
    if args.action == "score":
        print(json.dumps(score(args.key, args.ratings), ensure_ascii=True, indent=2))
        return
    if args.timeout <= 0:
        parser.error("Timeout must be positive")
    run(args)


if __name__ == "__main__":
    main()
