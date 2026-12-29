"""Independent RIFF INFO, Vorbis comment and ID3 checks for native render fixtures."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import xml.etree.ElementTree as ET


def riff_tags(data: bytes) -> dict[str, str]:
    if data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("Expected a RIFF WAVE fixture")
    result = {}
    isrc = None
    offset = 12
    while offset + 8 <= len(data):
        name, size = data[offset:offset + 4], struct.unpack_from("<I", data, offset + 4)[0]
        chunk = data[offset + 8:offset + 8 + size]
        if name == b"axml":
            xml = ET.fromstring(chunk.rstrip(b"\0"))
            for element in xml.iter():
                if element.text and element.text.startswith("ISRC:"):
                    isrc = element.text[5:]
        if name == b"LIST" and chunk[:4] == b"INFO":
            cursor = 4
            while cursor + 8 <= len(chunk):
                key = chunk[cursor:cursor + 4].decode("ascii")
                count = struct.unpack_from("<I", chunk, cursor + 4)[0]
                result[key] = chunk[cursor + 8:cursor + 8 + count].rstrip(b"\0").decode("utf-8")
                cursor += 8 + count + count % 2
        offset += 8 + size + size % 2
    mapping = {"INAM": "title", "IART": "artist", "IPRD": "album", "IGNR": "genre", "GENR": "genre",
               "ICRD": "year", "ICMT": "description", "CMNT": "description", "ISRC": "isrc"}
    tags = {mapping[k]: v for k, v in result.items() if k in mapping}
    if isrc is not None: tags["isrc"] = isrc
    return tags


def vorbis_tags(data: bytes) -> dict[str, str]:
    cursor, packet = 0, bytearray()
    while cursor < len(data):
        if data[cursor:cursor + 4] != b"OggS":
            raise ValueError("Invalid Ogg page")
        count = data[cursor + 26]
        lacing = data[cursor + 27:cursor + 27 + count]
        body = cursor + 27 + count
        for size in lacing:
            packet.extend(data[body:body + size]); body += size
            if size < 255:
                if packet[:7] == b"\x03vorbis":
                    raw = bytes(packet); offset = 7
                    vendor = struct.unpack_from("<I", raw, offset)[0]; offset += 4 + vendor
                    entries = struct.unpack_from("<I", raw, offset)[0]; offset += 4
                    tags = {}
                    mapping = {"TITLE": "title", "ARTIST": "artist", "ALBUM": "album", "GENRE": "genre",
                               "DATE": "year", "COMMENT": "description", "ISRC": "isrc"}
                    for _ in range(entries):
                        length = struct.unpack_from("<I", raw, offset)[0]; offset += 4
                        key, value = raw[offset:offset + length].decode("utf-8").split("=", 1); offset += length
                        if key.upper() in mapping: tags[mapping[key.upper()]] = value
                    return tags
                packet.clear()
        cursor = body
    raise ValueError("No Vorbis comment packet")


def syncsafe(data: bytes) -> int:
    if any(value & 128 for value in data): raise ValueError("Invalid ID3 size")
    return sum(value << (7 * (3 - index)) for index, value in enumerate(data))


def id3_tags(data: bytes) -> dict[str, str]:
    if data[:3] != b"ID3": return {}
    version = data[3]
    if version not in (3, 4) or data[5] != 0: raise ValueError("Unexpected ID3 version/flags in fixture")
    end, cursor, tags = 10 + syncsafe(data[6:10]), 10, {}
    mapping = {"TIT2": "title", "TPE1": "artist", "TALB": "album", "TCON": "genre",
               "TDRC": "year", "TYER": "year", "TSRC": "isrc"}
    while cursor + 10 <= end and data[cursor] != 0:
        key = data[cursor:cursor + 4].decode("ascii")
        size = syncsafe(data[cursor + 4:cursor + 8]) if version == 4 else int.from_bytes(data[cursor + 4:cursor + 8], "big")
        frame = data[cursor + 10:cursor + 10 + size]; cursor += 10 + size
        if not frame: continue
        encoding = ["latin-1", "utf-16", "utf-16-be", "utf-8"][frame[0]]
        if key in mapping: tags[mapping[key]] = frame[1:].decode(encoding).rstrip("\0")
        elif key == "COMM":
            text = frame[4:].decode(encoding)
            tags["description"] = text.split("\0", 1)[1].lstrip("\ufeff").rstrip("\0")
        elif key == "TXXX":
            text = frame[1:].decode(encoding).rstrip("\0")
            label, value = text.split("\0", 1)
            target = {"comment": "description", "description": "description", "isrc": "isrc"}.get(label.lower())
            if target: tags[target] = value.lstrip("\ufeff")
    return tags


NATIVE_FIXTURES = {"wav-native": "wav", "wav-src-dither": "wav", "wav-src-float": "wav",
                   "ogg-native": "ogg", "ogg-src": "ogg", "mp3": "mp3"}


def decoded_hash(path: Path, ffmpeg: Path) -> str:
    run = subprocess.run([str(ffmpeg), "-nostdin", "-v", "error", "-i", str(path), "-map", "0:a:0",
                          "-c:a", "pcm_f32le", "-f", "hash", "-hash", "sha256", "-"],
                         capture_output=True, check=True, timeout=30)
    # FFmpeg can hash a partially decoded stream and still exit successfully.
    if run.stderr.strip():
        raise ValueError(f"FFmpeg reported errors for {path}: {run.stderr.decode('utf-8', errors='replace').strip()}")
    match = re.fullmatch(r"SHA256=([0-9a-fA-F]{64})", run.stdout.decode("ascii").strip())
    if not match or match.group(1).lower() == hashlib.sha256(b"").hexdigest():
        raise ValueError(f"No valid decoded audio digest for {path}")
    return match.group(1).lower()


def verify(manifest: Path, ffmpeg: Path, require_native_fixtures: bool = False) -> dict:
    data = json.loads(manifest.read_text(encoding="utf-8-sig"))
    files = data["files"]
    fixtures = {entry["id"]: entry["format"] for entry in files}
    if not fixtures or len(fixtures) != len(files):
        raise ValueError("Metadata fixtures must be nonempty and have distinct IDs")
    if require_native_fixtures and not NATIVE_FIXTURES.items() <= fixtures.items():
        raise ValueError("Missing or mislabeled native render metadata fixture")
    # Check file identities before decoding so aliases cannot stand in for a missing render.
    seen = {}
    for entry in files:
        for role in ("tagged", "plain"):
            info = Path(entry[role]).stat()
            identity = (info.st_dev, info.st_ino)
            if identity in seen:
                raise ValueError(f"{entry['id']} {role} reuses the file for {seen[identity]}")
            seen[identity] = f"{entry['id']} {role}"
    rows = []
    for entry in files:
        parser = {"wav": riff_tags, "ogg": vorbis_tags, "mp3": id3_tags}[entry["format"]]
        tagged, plain = Path(entry["tagged"]), Path(entry["plain"])
        actual = parser(tagged.read_bytes())
        if not actual or actual != entry["expected"]:
            raise ValueError(f"{entry['id']}: expected {entry['expected']}, read {actual}")
        if parser(plain.read_bytes()):
            raise ValueError(f"{entry['id']}: unexpected user tags in control")
        if decoded_hash(tagged, ffmpeg) != decoded_hash(plain, ffmpeg):
            raise ValueError(f"{entry['id']}: decoded audio changed")
        rows.append({"id": entry["id"], "tagsExact": True, "controlHasNoTags": True,
                     "decodedAudioExact": True, "fileSha256": hashlib.sha256(tagged.read_bytes()).hexdigest()})
    result = {"pass": True, "rows": rows, "subjectiveQuality": "not_asserted"}
    manifest.with_name("metadata-independent-verification.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--ffmpeg", type=Path, required=True)
    parser.add_argument("--require-native-fixtures", action="store_true",
                        help="Require every headless native render case, including sample-rate conversion.")
    args = parser.parse_args()
    result = verify(args.manifest, args.ffmpeg.resolve(), args.require_native_fixtures)
    print(f"Passed independent tags/control/decoded-PCM checks for {len(result['rows'])} outputs.")
