"""OpenStudio's isolated offline stock voice worker. Only --setup can fetch a wheel."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import ctypes as ct
import hashlib
import html
import io
import json
import os
import platform
import re
import sys
import tempfile
import wave
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ENGINE = "espeakng-loader-0.2.4"
DATA_HASH = "a5899515f9020b558394c58195447328a7dc03c2bc2e194861b2194639150b30"
# Pin both the archive used for setup and the extracted binary used on each run.
WHEELS = {
    ("Darwin", "x86_64"): (
        "https://files.pythonhosted.org/packages/f8/92/f44ed7f531143c3c6c97d56e2b0f9be8728dc05e18b96d46eb539230ed46/espeakng_loader-0.2.4-py3-none-macosx_10_12_x86_64.whl",
        "b77477ae2ddf62a748e04e49714eabb2f3a24f344166200b00539083bd669904",
        "libespeak-ng.dylib", "d6a7203a3d84c384c5932c468a4d2645b2e7c42613af4e25a621336ab4c1f02a"),
    ("Darwin", "arm64"): (
        "https://files.pythonhosted.org/packages/a8/26/258c0cd43b9bc1043301c5f61767d6a6c3b679df82790c9cb43a3277b865/espeakng_loader-0.2.4-py3-none-macosx_11_0_arm64.whl",
        "d27cdca31112226e7299d8562e889d3e38a1e48055c9ee381b45d669072ee59f",
        "libespeak-ng.dylib", "bb635eee1ee9c456f4a5cf06fb6cb352ecdd4d61e1951743b423ef22bb57f470"),
    ("Linux", "x86_64"): (
        "https://files.pythonhosted.org/packages/de/1e/25ec5ab07528c0fbb215a61800a38eca05c8a99445515a02d7fa5debcb32/espeakng_loader-0.2.4-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
        "08721baf27d13d461f6be6eed9a65277e70d68234ff484fd8b9897b222cdcb6d",
        "libespeak-ng.so", "b15ce0803b26254e8a0d088c6b9281a2637b2b02613147cc320cfdefaf2c3ccf"),
    ("Linux", "arm64"): (
        "https://files.pythonhosted.org/packages/d9/ad/1b768d8daffc2996e07bbcb6f534d8de3202cd75fce1f1c45eced1ce6465/espeakng_loader-0.2.4-py3-none-manylinux_2_28_aarch64.whl",
        "d1e798141b46a050cdb75fcf3c17db969bb2c40394f3f4a48910655d547508b9",
        "libespeak-ng.so", "fe3022609ec80d5f740e046ceb8a0039225fd3de177d99f918858059095b8729"),
    ("Windows", "x86_64"): (
        "https://files.pythonhosted.org/packages/9d/ed/a3d872fbad4f3a3f3db0e8c31768ab14e77cd77306de16b8b20b1e1df7ea/espeakng_loader-0.2.4-py3-none-win_amd64.whl",
        "41f1e08ac9deda2efd1ea9de0b81dab9f5ae3c4b24284f76533d0a7b1dd7abd7",
        "espeak-ng.dll", "646d387acbc7ac2aa45e3625aa00a6835ae5d446ff8b0748298c3900b4dde258"),
    ("Windows", "arm64"): (
        "https://files.pythonhosted.org/packages/29/64/0b75bc50ec53b4e000bac913625511215aa96124adf5dba8c4baa17c02cd/espeakng_loader-0.2.4-py3-none-win_arm64.whl",
        "d7a2928843eaeb2df82f99a370f44e8a630f59b02f9b0d1f168a03c4eeb76b89",
        "espeak-ng.dll", "ebb4694f93506e5019197d7bf0e0f9225c4fcad90a0661870a55112de02e8ae3"),
}

# Stable language and voice IDs. Never ask the engine to guess the closest locale.
LANGUAGES = {
    "en-US": "English (US)", "en-GB": "English (UK)", "es": "Spanish", "es-419": "Spanish (Latin America)",
    "de": "German", "fr-FR": "French", "it": "Italian", "pt": "Portuguese", "pt-BR": "Portuguese (Brazil)",
    "nl": "Dutch", "hi": "Hindi", "bn": "Bengali", "ta": "Tamil", "te": "Telugu", "mr": "Marathi",
    "kn": "Kannada", "ml": "Malayalam", "gu": "Gujarati", "pa": "Punjabi", "ur": "Urdu",
    "zh": "Mandarin Chinese", "ja": "Japanese", "ko": "Korean", "ar": "Arabic", "he": "Hebrew",
    "pl": "Polish", "ru": "Russian", "uk": "Ukrainian", "cs": "Czech", "sv": "Swedish",
    "da": "Danish", "fi": "Finnish", "tr": "Turkish", "id": "Indonesian", "vi": "Vietnamese",
}
VOICES = {
    "espeak-ng:" + tag + suffix: (
        {"zh": "cmn", "en-GB": "en", "fr-FR": "fr"}.get(tag, tag.lower()) + suffix, tag, "Studio " + label + " · " + language
    )
    for tag, language in LANGUAGES.items() for label, suffix in (("A", ""), ("B", "+f3"))
}


def package():
    machine = platform.machine().lower()
    machine = {"aarch64": "arm64", "amd64": "x86_64"}.get(machine, machine)
    key = (platform.system(), machine)
    if key not in WHEELS or sys.maxsize < 2**32 or sys.version_info < (3, 10):
        raise ValueError("Stock speech needs 64-bit Python 3.10+ on macOS, Windows or Linux, x64 or arm64.")
    return WHEELS[key]


def fetch() -> bytes:
    import urllib.request
    url, sha, *_ = package()
    with urllib.request.urlopen(url, timeout=120) as response:
        raw = response.read(12 * 1024**2 + 1)
    if hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError("The stock voice download failed verification. Retry setup.")
    return raw


def unpack(dest: Path, raw: bytes):
    _, sha, binary, _ = package()
    if hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError("Invalid stock voice archive.")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        # Extract engine data only. Do not execute or install wheel Python code.
        for item in z.infolist():
            if item.is_dir():
                continue
            file = item.filename.removeprefix("espeakng_loader/")
            if file != binary and not file.startswith("espeak-ng-data/"):
                continue
            if "\\" in file or ":" in file or ".." in Path(file).parts:
                raise ValueError("Invalid stock voice file path.")
            output = dest / file
            output.parent.mkdir(parents=True, exist_ok=True)
            with output.open("xb") as stream:
                stream.write(z.read(item))


def verify(root: Path):
    _, _, binary, signature = package()
    file = root / binary
    if (root.is_symlink() or file.is_symlink() or not file.is_file() or file.stat().st_size > 1_000_000
            or hashlib.sha256(file.read_bytes()).hexdigest() != signature):
        raise ValueError("The stock voice engine is unavailable or changed. Choose a fresh setup folder.")
    data = root / "espeak-ng-data"
    if data.is_symlink() or not data.is_dir():
        raise ValueError("Missing stock voice data.")
    digest = hashlib.sha256()
    total = 0
    for file in sorted(data.rglob("*"), key=lambda f: f.as_posix()):
        if file.is_symlink():
            raise ValueError("Linked stock voice data is unsupported.")
        if file.is_dir():
            continue
        total += file.stat().st_size
        if total > 20_000_000 or not file.is_file():
            raise ValueError("Invalid stock voice data.")
        name = "espeakng_loader/" + file.relative_to(root).as_posix()
        digest.update(name.encode() + b"\0" + hashlib.sha256(file.read_bytes()).digest())
    if digest.hexdigest() != DATA_HASH:
        raise ValueError("Stock voice data changed. Choose a fresh setup folder.")


# The public eSpeak NG 1.52 C ABI. audio_position is milliseconds from the
# beginning of this exact synthesis, including pauses and pronunciation changes.
class Event(ct.Structure):
    _fields_ = [
        ("kind", ct.c_int), ("identifier", ct.c_uint), ("position", ct.c_int), ("length", ct.c_int),
        ("audio_position", ct.c_int), ("sample", ct.c_int), ("user", ct.c_void_p), ("id", ct.c_uint64),
    ]


Callback = ct.CFUNCTYPE(ct.c_int, ct.POINTER(ct.c_short), ct.c_int, ct.POINTER(Event))
UTF8, SSML, PHONEMES, END_PAUSE = 1, 0x10, 0x100, 0x1000


@contextmanager
def load(root: Path):
    root = root.absolute()
    verify(root)
    file = root / package()[2]
    # Avoid searching beside a user-selected DLL for optional dependencies.
    lib = ct.CDLL(str(file), **({"winmode": 0x00000800} if sys.platform == "win32" else {}))
    lib.espeak_Initialize.argtypes = [ct.c_int, ct.c_int, ct.c_char_p, ct.c_int]
    lib.espeak_SetSynthCallback.argtypes = [Callback]
    lib.espeak_SetSynthCallback.restype = None
    lib.espeak_SetVoiceByName.argtypes = [ct.c_char_p]
    lib.espeak_SetParameter.argtypes = [ct.c_int, ct.c_int, ct.c_int]
    lib.espeak_Synth.argtypes = [ct.c_char_p, ct.c_size_t, ct.c_uint, ct.c_int, ct.c_uint, ct.c_uint,
                                 ct.c_void_p, ct.c_void_p]
    # This library silently ignores long data paths and falls back to its
    # build-machine location. Keep all data lookups relative to the verified
    # engine directory throughout synthesis, including lazy voice loading.
    # Only this isolated, single-job child changes its working directory.
    previous = Path.cwd()
    os.chdir(root)
    try:
        rate = lib.espeak_Initialize(2, 40, b".", 0x8000)  # synchronous memory callback
        if rate != 22050:
            raise ValueError("Stock speech failed to initialize.")
        try:
            yield lib, rate
        finally:
            lib.espeak_Terminate()
    finally:
        os.chdir(previous)


# Bounded English IPA to eSpeak's phoneme alphabet. Unknown symbols fail closed.
IPA = {
    "tʃ": "tS", "dʒ": "dZ", "eɪ": "eI", "aɪ": "aI", "ɔɪ": "OI", "aʊ": "aU", "oʊ": "oU",
    "əʊ": "oU", "ɝ": "3:", "ɚ": "@r", "ɜ": "3", "ɐ": "V", "æ": "a", "ɑ": "A", "ɛ": "E",
    "ə": "@", "ɪ": "I", "ʊ": "U", "ʌ": "V", "ɔ": "O", "ɒ": "0", "ɡ": "g", "ŋ": "N",
    "θ": "T", "ð": "D", "ʃ": "S", "ʒ": "Z", "ʧ": "tS", "ʤ": "dZ", "ɹ": "r",
    "ˈ": "'", "ˌ": ",", "ː": ":", ".": "", "e": "E", "o": "O",
    **{c: c for c in "abdfghijklmnprstuvwyz"},
}


def phonemes(ipa: str):
    if not 1 <= len(ipa) <= 64:
        raise ValueError("Invalid English IPA length.")
    result = ""
    while ipa:
        token = ipa[:2] if ipa[:2] in IPA else ipa[0]
        if token not in IPA:
            raise ValueError("Unsupported English IPA. Use a plain pronunciation substitution instead.")
        result += IPA[token]
        ipa = ipa[len(token):]
    if not re.search("[a-zA-Z0-9@]", result):
        raise ValueError("Choose an English pronunciation with at least one sound.")
    return result


def prepare(job):
    """Parse only the app's bounded, escaped delivery controls. Never forward user XML."""
    text = job["text"]
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 1000 or "\0" in text:
        raise ValueError("Stock speech accepts 1–1000 characters.")
    if "ssml" not in job:
        return text, {}, UTF8 | END_PAUSE, 50
    xml = job["ssml"]
    if len(xml) > 48000 or "<!" in xml:
        raise ValueError("Invalid stock voice controls.")
    root = ET.fromstring(xml)
    tag = lambda node: node.tag.rsplit("}", 1)[-1]
    if tag(root) != "speak":
        raise ValueError("Invalid speech controls.")
    emphasis = "none"
    if len(root) == 1 and tag(root[0]) == "emphasis":
        root = root[0]
        emphasis = root.get("level")
    pitch_range = {"none": 50, "moderate": 65, "strong": 85}[emphasis]
    flags = UTF8 | END_PAUSE | SSML
    labels = {}

    def plain(value):
        # Disable phoneme/control markers in all literal user text.
        return html.escape((value or "").replace("[", " ").replace("]", " "), quote=False)

    markup = plain(root.text)
    for node in root:
        if len(node):
            raise ValueError("Nested speech markup is unsupported.")
        if tag(node) == "break" and re.fullmatch(r"[0-9]{1,4}ms", node.get("time", "")):
            pause = int(node.get("time")[:-2])
            if not 1 <= pause <= 2000:
                raise ValueError("Invalid pause.")
            markup += f'<break time="{pause}ms"/>'
        elif (tag(node) == "phoneme" and job["language"] == "en-US" and node.get("alphabet") == "ipa"
              and re.fullmatch("[A-Za-z]{1,40}", node.text or "")):
            encoded = "[[" + phonemes(node.get("ph", "")) + "]]"
            for pos in range(len(markup), len(markup) + len(encoded)):
                labels[pos] = node.text
            markup += encoded
            flags |= PHONEMES
        else:
            raise ValueError("Unsupported speech control.")
        markup += plain(node.tail)
    return markup, labels, flags, pitch_range


def synthesize(lib, frequency, job):
    voice = job["voiceId"]
    if voice not in VOICES or VOICES[voice][1] != job["language"]:
        raise ValueError("Select an available stock voice in this language.")
    name, language, display = VOICES[voice]
    rate, pitch = job["rate"], job["pitch"]
    if not .75 <= rate <= 1.5 or not .8 <= pitch <= 1.2:
        raise ValueError("Unsupported stock speech rate or pitch.")
    if lib.espeak_SetVoiceByName(name.encode()) != 0:
        raise ValueError("Selected stock voice is unavailable.")
    markup, labels, flags, span = prepare(job)
    for parameter, value in ((1, round(175 * rate)), (3, round(50 + 100 * (pitch - 1))), (4, span)):
        if lib.espeak_SetParameter(parameter, value, 0) != 0:
            raise ValueError("The selected speech controls were rejected.")
    pcm, words = bytearray(), []
    failed = False
    last_position = -1

    @Callback
    def capture(wav, size, events):
        nonlocal failed, last_position
        try:
            if size < 0 or len(pcm) + 2 * size > 2 * frequency * 60:
                failed = True
                return 1
            if wav and size:
                pcm.extend(ct.string_at(wav, size * 2))
            if events:
                for e in events:
                    if not e.kind:
                        break
                    pos = e.position - 1
                    if e.kind != 1 or e.length < 1 or not 0 <= pos < len(markup) or pos == last_position:
                        continue
                    word = labels.get(pos, markup[pos:pos+e.length]).strip()
                    at = e.audio_position / 1000
                    if (word and not re.search(r"[\x00-\x1f]", word) and len(word) <= 1000
                            and at >= 0 and (not words or at > words[-1]["at"])):
                        words.append({"word": word, "at": at})
                        last_position = pos
        except Exception:
            failed = True
            return 1
        return 0

    lib.espeak_SetSynthCallback(capture)
    encoded = markup.encode()
    status = lib.espeak_Synth(encoded, len(encoded) + 1, 0, 1, 0, flags, None, None)
    if failed or status or not any(pcm):
        raise ValueError("Stock speech was incomplete or exceeded 60 seconds. Try a shorter passage.")
    reply = dict(success=True, voiceId=voice, name=display, language=language)
    if 0 < len(words) <= 512 and words[-1]["at"] < len(pcm)/(frequency * 2):
        reply["wordOnsets"] = words
    return reply, pcm


def install(root: Path):
    if root.is_symlink():
        raise ValueError("Choose an unlinked stock speech folder.")
    # A nested installation could disappear when the outer pack is removed
    # or its runtime is replaced. Resolve directory aliases before checking.
    for folder in root.resolve().parents:
        if (folder / ".openstudio-pack").exists() or (folder / ".openstudio-qwen-runtime").exists():
            raise ValueError("Choose a stock speech location outside other voice packs.")
    if not root.exists():
        with tempfile.TemporaryDirectory(prefix=".stock-", dir=root.parent) as tmp:
            build = Path(tmp)
            unpack(build, fetch())
            verify(build)
            if root.exists():
                raise ValueError("The destination changed during setup.")
            # Windows locks loaded DLLs. Publish the verified files before loading,
            # then publish catalog.json only after the timing probe succeeds.
            build.rename(root)
    with load(root) as (lib, frequency):
        probe, _ = synthesize(lib, frequency, dict(voiceId="espeak-ng:en-US", language="en-US",
                                                   rate=1, pitch=1, text="Stock voice."))
        if len(probe.get("wordOnsets", [])) != 2:
            raise ValueError("The stock voice timing probe failed.")
        voices = [
            dict(id=key, name=name, language=tag, isDefault=key == "espeak-ng:en-US")
            for key, (speaker, tag, name) in VOICES.items()
            if lib.espeak_SetVoiceByName(speaker.encode()) == 0
        ]
    catalog = dict(engine=ENGINE, binary=package()[2], voices=voices)
    with tempfile.NamedTemporaryFile(mode="w", dir=root, delete=False, encoding="utf-8") as file:
        json.dump(catalog, file)
    os.replace(file.name, root / "catalog.json")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--setup", action="store_true")
    parser.add_argument("--result", required=True, type=Path)
    parser.add_argument("--input", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        if args.setup:
            if args.input or args.output:
                raise ValueError("Setup does not accept a speech request.")
            install(args.root)
            reply = dict(success=True)
        else:
            if not args.input or not args.output or args.input.stat().st_size > 131072:
                raise ValueError("Invalid stock speech request.")
            job = json.loads(args.input.read_text(encoding="utf-8-sig"))
            with load(args.root) as (lib, frequency):
                reply, pcm = synthesize(lib, frequency, job)
            with args.output.open("xb") as output, wave.open(output, "wb") as wav:
                wav.setparams((1, 2, frequency, 0, "NONE", "not compressed"))
                wav.writeframes(pcm)
    except Exception as exc:
        reply = dict(success=False, error=str(exc)[:800] or "Stock voice setup or synthesis failed.")
    with args.result.open("x", encoding="utf-8") as stream:
        json.dump(reply, stream)
    return 0 if reply["success"] else 1


if __name__ == "__main__":
    sys.exit(main())
