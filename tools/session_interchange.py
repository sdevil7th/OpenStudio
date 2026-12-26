"""Bounded audio AAF adapter. Run only as an owned offline worker, never pip.

pyaaf2 1.7.1 is pinned beside this script. This helper does not run AAF scripts,
load plugins, follow network media URLs or modify the input session/media.
"""
from __future__ import annotations
import hashlib
import json
import math
import os
from pathlib import Path
import sys
from fractions import Fraction
from urllib.parse import unquote, urlparse
import wave

VENDOR = Path(__file__).resolve().parent / "interchange_vendor"
MAX_BYTES = 1024 * 1024 * 1024


def load_aaf():
    expected = {}
    for line in (VENDOR / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        digest, name = line.split(" ", 1)
        path = VENDOR / name
        if not path.is_file() or path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError("The bundled AAF adapter failed its integrity check.")
        expected[name] = digest
    actual = {p.relative_to(VENDOR).as_posix() for p in (VENDOR / "aaf2").rglob("*.py")}
    if actual != {p for p in expected if p.endswith(".py")}:
        raise ValueError("Unexpected AAF adapter sources.")
    sys.path.insert(0, str(VENDOR))
    import aaf2
    return aaf2


def number(value, low=0, high=86400):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError("Invalid session timing or size.")
    return value


def issue(code, message, track="", severity="warning"):
    return dict(code=code, message=message[:2048], trackId=track, severity=severity)


def write_aaf(request, aaf2):
    document = request["document"]
    tracks = document["tracks"]
    rate = int(number(document["sampleRate"], 8000, 192000))
    if not isinstance(tracks, list) or not 1 <= len(tracks) <= 256:
        raise ValueError("AAF export supports 1–256 mono audio lanes.")
    path = Path(request["output"])
    if path.exists():
        raise ValueError("AAF destination already exists.")
    count = 0
    with aaf2.open(str(path), "w") as f:
        composition = f.create.CompositionMob(document.get("name", "OpenStudio")[:256])
        f.content.mobs.append(composition)
        composition.usage = "Usage_TopLevel"
        for track in tracks:
            slot = composition.create_sound_slot(rate)
            slot.name = str(track["name"])[:256]
            sequence = slot.segment
            cursor = 0
            for clip in sorted(track["clips"], key=lambda c: c["position"]):
                count += 1
                if count > 4096:
                    raise ValueError("AAF export exceeds 4096 clips.")
                start = round(number(clip["position"]) * rate)
                media = Path(clip["filePath"])
                if not media.is_file() or media.stat().st_size > MAX_BYTES:
                    raise ValueError("Consolidated audio is missing or too large.")
                with wave.open(str(media), "rb") as audio:
                    if audio.getnchannels() != 1 or audio.getframerate() != rate or audio.getsampwidth() != 3:
                        raise ValueError("AAF media must be mono PCM24 at the session rate.")
                    frames = audio.getnframes()
                if start < cursor or frames < 1:
                    raise ValueError("AAF lanes cannot contain overlapping or empty clips.")
                if start > cursor:
                    sequence.components.append(f.create.Filler("sound", start - cursor))
                master = f.create.MasterMob(str(clip.get("name", "Audio"))[:256])
                f.content.mobs.append(master)
                media_slot = master.import_audio_essence(str(media), edit_rate=rate)
                sequence.components.append(master.create_source_clip(media_slot.slot_id, start=0, length=frames))
                cursor = start + frames
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("AAF file exceeds the supported 1 GiB limit.")
    return {"success": True, "tracks": len(tracks), "clips": count}


def read_aaf(request, aaf2):
    path = Path(request["filePath"])
    workspace = Path(request["workspace"])
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise ValueError("Choose an AAF file of at most 1 GiB.")
    workspace.mkdir(exist_ok=True, parents=True)
    issues, tracks, extracted = [], [], {}
    media_bytes = 0
    clip_count = 0
    with aaf2.open(str(path), "r") as f:
        compositions = list(f.content.toplevel())
        if not compositions:
            compositions = list(f.content.compositionmobs())
        if not compositions or len(compositions) > 32:
            raise ValueError("AAF needs 1–32 selectable compositions.")
        options = [{"id": str(m.mob_id), "name": m.name or "Composition"} for m in compositions]
        composition = next((m for m in compositions if str(m.mob_id) == request.get("compositionId")), compositions[0])

        def media_file(mob):
            nonlocal media_bytes
            key = str(mob.mob_id)
            if key in extracted:
                return extracted[key]
            descriptor = mob.descriptor
            filename = hashlib.sha256(key.encode()).hexdigest()[:24] + ".wav"
            output = workspace / filename
            if mob.essence is not None:
                if not isinstance(descriptor, aaf2.essence.PCMDescriptor):
                    raise ValueError("Only embedded PCM audio is supported.")
                channels = int(descriptor["Channels"].value)
                bits = int(descriptor["QuantizationBits"].value)
                rate = int(float(descriptor["AudioSamplingRate"].value))
                frames = int(descriptor["Length"].value)
                if channels not in (1, 2) or bits not in (16, 24, 32) or not 8000 <= rate <= 192000 or frames < 1:
                    raise ValueError("Unsupported embedded PCM configuration.")
                size = frames * channels * (bits // 8)
                media_bytes += size
                if size > MAX_BYTES or media_bytes > 2 * MAX_BYTES:
                    raise ValueError("Extracted audio exceeds the import budget.")
                stream = mob.essence.open("r")
                with wave.open(str(output), "wb") as wav:
                    wav.setparams((channels, bits // 8, rate, 0, "NONE", "not compressed"))
                    remaining = size
                    while remaining:
                        data = stream.read(min(1024 * 1024, remaining))
                        if not data:
                            raise ValueError("Truncated embedded PCM essence.")
                        wav.writeframesraw(data)
                        remaining -= len(data)
                extracted[key] = str(output)
                return str(output)
            # Local locators only. Missing sources stay visible for explicit relink.
            locators = descriptor.get("Locator")
            candidates = []
            if locators:
                for locator in locators.value:
                    url = str(locator.get("URLString").value) if locator.get("URLString") else ""
                    parsed = urlparse(url)
                    if parsed.scheme and parsed.scheme != "file":
                        continue
                    if parsed.netloc and parsed.netloc not in ("", "localhost"):
                        continue
                    raw = unquote(parsed.path) if parsed.scheme else unquote(url)
                    if raw.startswith(("\\\\", "//")):
                        continue  # UNC/network paths are outside local interchange.
                    if os.name == "nt" and raw.startswith("/") and len(raw) > 2 and raw[2] == ":":
                        raw = raw[1:]
                    candidate = Path(raw)
                    if not candidate.is_absolute():
                        candidate = path.parent / candidate
                    candidates.extend([candidate, path.parent / "media" / candidate.name])
            if not candidates:
                raise ValueError("No supported local PCM locator or embedded essence.")
            chosen = next((p for p in candidates if p.is_file()), candidates[0])
            extracted[key] = str(chosen.absolute())
            return extracted[key]

        def resolve(clip, offset=Fraction(0), seen=frozenset()):
            mob, slot = clip.mob, clip.slot
            if mob is None or slot is None or len(seen) > 16 or str(mob.mob_id) in seen:
                raise ValueError("Unresolved or cyclic source-mob chain.")
            rate = Fraction(str(slot.edit_rate))
            if rate <= 0 or getattr(slot, "origin", 0) != 0:
                raise ValueError("Invalid source edit rate or nonzero source origin.")
            position = offset + Fraction(clip.start, 1) / rate
            if isinstance(mob, aaf2.mobs.SourceMob) and mob.descriptor is not None:
                return media_file(mob), float(position)
            segment = slot.segment
            if isinstance(segment, aaf2.components.SourceClip):
                return resolve(segment, position, seen | {str(mob.mob_id)})
            raise ValueError("Only direct PCM source-mob chains are supported.")

        slots = list(composition.slots)
        if len(slots) > 256:
            raise ValueError("AAF exceeds 256 tracks.")
        for slot in slots:
            track_id = str(slot.slot_id)
            track = {"id": track_id, "name": slot.name or "Track " + track_id, "supported": True, "clips": []}
            if slot.media_kind != "Sound":
                issues.append(issue("non_audio_track", "Non-audio slot was excluded: " + track["name"], track_id))
                continue
            try:
                rate = Fraction(str(slot.edit_rate))
                if not 1 <= rate <= 192000 or getattr(slot, "origin", 0) != 0:
                    raise ValueError("Nonzero timeline origin or unsupported edit rate; this track requires consolidation in its source app.")
                segment = slot.segment
                components = list(segment.components) if isinstance(segment, aaf2.components.Sequence) else [segment]
                if len(components) > 8192:
                    raise ValueError("Too many timeline components.")
                cursor = 0
                for component in components:
                    length = int(component.length)
                    if length < 0:
                        raise ValueError("Negative component length.")
                    if isinstance(component, aaf2.components.Filler):
                        cursor += length
                        continue
                    if not isinstance(component, aaf2.components.SourceClip):
                        raise ValueError("Transitions, effects, selectors and nested timelines require source-app consolidation.")
                    file_path, offset = resolve(component)
                    clip_count += 1
                    if clip_count > 4096:
                        raise ValueError("AAF exceeds 4096 clips.")
                    track["clips"].append({"id": track_id + ":" + str(clip_count), "name": component.mob.name or "Audio",
                        "filePath": file_path, "position": float(Fraction(cursor, 1) / rate), "length": float(Fraction(length, 1) / rate),
                        "offset": offset, "volumeDB": 0, "missing": not Path(file_path).is_file()})
                    cursor += length
            except (ValueError, KeyError, AttributeError, TypeError, ZeroDivisionError) as error:
                track["supported"] = False
                track["clips"] = []
                issues.append(issue("unsupported_audio_track", str(error), track_id, "error"))
            tracks.append(track)
        issues.append(issue("audio_only", "Audio placement and PCM sources only. MIDI, plugins, automation, routing, mix levels, pan and timecode are not imported."))
        return {"success": True, "name": composition.name or path.stem, "compositions": options, "compositionId": str(composition.mob_id),
            "sampleRate": 48000, "tracks": tracks, "issues": issues[:1024]}


def main():
    if len(sys.argv) != 3:
        raise SystemExit("Use request.json response.json")
    output = Path(sys.argv[2])
    try:
        if sys.version_info < (3, 10):
            raise ValueError("AAF interchange requires Python 3.10 or newer.")
        request_path = Path(sys.argv[1])
        if request_path.stat().st_size > 4 * 1024 * 1024:
            raise ValueError("Interchange request exceeds 4 MiB.")
        request = json.loads(request_path.read_text(encoding="utf-8-sig"))
        aaf2 = load_aaf()
        if request["action"] == "probe":
            result = {"success": True, "python": sys.version.split()[0], "adapter": "pyaaf2 1.7.1"}
        elif request["action"] == "writeAAF":
            result = write_aaf(request, aaf2)
        elif request["action"] == "readAAF":
            result = read_aaf(request, aaf2)
        else:
            raise ValueError("Unknown interchange action.")
    except Exception as error:
        result = {"success": False, "error": str(error)[:4096]}
    output.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    raise SystemExit(0 if result["success"] else 2)


if __name__ == "__main__":
    main()
