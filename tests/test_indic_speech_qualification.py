import base64
import csv
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import qualify_indic_speech as qa


def fixture_audio():
    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
        f.writeframes(b"".join(struct.pack("<h", (i % 256 - 128) * 64) for i in range(24000)))
    return buf.getvalue()


# A worker fixture for exercising framing, load rotation and malformed-result detection.
MOCK_WORKER = '''
import argparse, json, pathlib, sys, wave
p = argparse.ArgumentParser()
for name in ["provider", "root", "batch-project"]:
    p.add_argument("--" + name)
a = p.parse_args()
for n in range(16):
    key = sys.stdin.readline().strip()
    if not key:
        break
    d = pathlib.Path(a.batch_project) / key
    request = json.loads((d / "clone-input.json").read_text(encoding="utf8"))
    assert request["provider"] == a.provider and key == request["requestId"]
    with wave.open(str(d / "clone-output.wav"), "wb") as w:
        w.setparams((1, 3, 24000, 0, "NONE", "not compressed"))
        w.writeframes(bytes([0, 0, 8, 255, 255, 247]) * 6000)
    tmp = d / "reply.tmp"
    tmp.write_text(json.dumps(dict(success=True, completed=True, provider=a.provider, requestId=key, language=request["language"],
                        modelRevision=request["modelRevision"], sampleRate=24000, frames=12000,
                        generationPolicy={"indicf5-local":"indicf5-reference-text-v1",
                                          "banglabox-local":"banglabox-reference-audio-v1"}[a.provider],
                        reusedModel=bool(n), reusedPrompt=bool(n))))
    tmp.rename(d / "clone-result.json")
'''


class QualificationTests(unittest.TestCase):
    def test_quiet_phrase_policy_is_limited_to_banglabox(self):
        provider = "banglabox-local"
        request = dict(provider=provider, language="Bengali")
        policy = "banglabox-reference-audio-v2"
        self.assertTrue(qa.valid_generation_policy(provider, request, policy))
        self.assertTrue(qa.valid_generation_policy(provider, request, "banglabox-reference-audio-v1"))
        self.assertFalse(qa.valid_generation_policy(provider, request, "banglabox-reference-audio-v3"))
        self.assertFalse(qa.valid_generation_policy(provider, dict(request, language="Hindi"), policy))
        self.assertFalse(qa.valid_generation_policy("indicf5-local", dict(request, provider="indicf5-local"), policy))

    def test_generation_policy_is_scoped_to_the_reviewed_reference_and_language(self):
        provider = "indicf5-local"
        policy = "indicf5-reference-text-hi-v2"
        transcript = dict(language="en", version=1, revision=1, sha256="d" * 64)
        request = dict(provider=provider, language="Hindi", clone=dict(transcript=transcript))
        self.assertTrue(qa.valid_generation_policy(provider, request, policy))
        self.assertTrue(qa.valid_generation_policy(provider, request, "indicf5-reference-text-v1"))
        self.assertFalse(qa.valid_generation_policy(provider, request, "indicf5-reference-text-hi-v3"))
        self.assertFalse(qa.valid_generation_policy(provider, dict(request, language="Bengali"), policy))
        self.assertFalse(qa.valid_generation_policy("banglabox-local", dict(request, provider="banglabox-local"), policy))
        for bad in [None, dict(transcript, language="hi"), dict(transcript, language="bn"),
                    dict(transcript, sha256=""), dict(transcript, sha256="z" * 64)]:
            with self.subTest(transcript=bad):
                invalid = dict(request, clone=dict(transcript=bad))
                self.assertFalse(qa.valid_generation_policy(provider, invalid, policy))

    def test_take_verification_reads_actual_pcm(self):
        reply = dict(sampleRate=24000, frames=16000)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "take.wav"
            for varied in [False, True]:
                with wave.open(str(path), "wb") as wav:
                    wav.setparams((1, 3, 24000, 0, "NONE", "not compressed"))
                    wav.writeframes(bytes(3 * 15999) + bytes([0, 0, int(varied)]))
                if varied:
                    self.assertEqual(qa.inspect_rendered_wav(path, reply), (24000, 16000))
                else:
                    with self.assertRaisesRegex(ValueError, "constant signal"):
                        qa.inspect_rendered_wav(path, reply)
            path.write_bytes(path.read_bytes()[:-3])
            with self.assertRaisesRegex(ValueError, "last frame"):
                qa.inspect_rendered_wav(path, reply)

    def test_fixture_line_coverage(self):
        prompts = qa.read_json(qa.PROMPTS)
        self.assertEqual(set(prompts), {"hi-IN", "bn-IN", "bn-BD"})
        for lines in prompts.values():
            self.assertEqual(len(set(lines)), 24)
            self.assertTrue(all(0 < len(s) <= 160 for s in lines))
        self.assertNotEqual(prompts["bn-IN"], prompts["bn-BD"])

    def test_closed_consent_prevents_reference_access(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "speakers.json"
            qa.write_json(p, {"speakers": [{"locale": "bn-IN", "referenceId": "b" * 32,
                                             "localListeningConsent": False}]})
            with patch.object(qa, "unprotect") as decrypt:
                with self.assertRaisesRegex(ValueError, "permit"):
                    qa.speakers_for_run(p, Path(tmp), {"bn-IN"})
                decrypt.assert_not_called()

    def test_masking_and_scoring_use_paired_naturalness_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixtures = root / "workers"
            fixtures.mkdir()
            (fixtures / "indic_speech.py").write_text(MOCK_WORKER, encoding="utf8")
            ref_id = "a"*32
            raw = fixture_audio()
            metadata = dict(id=ref_id, sha256=hashlib.sha256(raw).hexdigest(), sampleRate=24000,
                            createdAt=1, start=0, duration=1, label="private label", rights="self",
                            scope="test", evidence="test", audio=base64.b64encode(raw).decode(),
                            transcript={"language":"bn", "revision":1, "version":1, "sha256":"d"*64})
            speakers = root / "panel.json"
            qa.write_json(speakers, {"speakers": [{"locale": "bn-IN", "localListeningConsent": True,
                                                   "referenceId": ref_id, "realTakes": {"1": "anchor.wav"}}]})
            (root / "anchor.wav").write_bytes(raw)
            output = root / "result"
            args = SimpleNamespace(voice_root=root, speakers=speakers, locales=None, providers=None, output=output,
                                   takes_per_speaker=17, timeout=10)
            machine = {"packs": {p: {"receiptPresent": True, "interpreterPresent": True,
                                     "revision": "test"} for p in qa.PROVIDERS}}
            with patch.object(qa, "TOOLS", fixtures), patch.object(qa, "preflight", return_value=machine), \
                 patch.object(qa, "environment_python", return_value=Path(sys.executable)), \
                 patch.object(qa, "unprotect", return_value=metadata):
                qa.run(args)
            metrics = qa.read_json(output / "measurements.json")
            self.assertEqual(metrics["status"], "completed")
            self.assertEqual(len(metrics["results"]), 34)
            for row in metrics["results"]:
                self.assertEqual(row["generationPolicy"], qa.spec_for(row["provider"])["policy"])
            self.assertEqual(sum(r["processCold"] for r in metrics["results"]), 4)
            keys = {k["sample"]: k["provider"] for k in qa.read_json(output / "private-key.json")}
            self.assertEqual(len(keys), 35)
            blind = output / "listening"
            self.assertNotIn("private-key.json", {f.name for f in blind.iterdir()})
            cards = blind / "ratings.csv"
            text = cards.read_text(encoding="utf-8-sig")
            for secret in [ref_id, "private label", *qa.PROVIDERS]:
                self.assertNotIn(secret, text)
            with cards.open(encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                rows = list(reader)
                columns = reader.fieldnames
            result = root / "judge.csv"
            with result.open("w", newline="", encoding="utf-8-sig") as f:
                writer = csv.DictWriter(f, fieldnames=columns)
                writer.writeheader()
                for row in rows:
                    row["naturalness"] = "5" if keys[row["sample"]] == "banglabox-local" else "3"
                    writer.writerow(row)
            scores = qa.score(output / "private-key.json", [result])["pairedNaturalness"]["bn-IN"]
            self.assertEqual(scores["pairedRatings"], 17)
            self.assertEqual((scores["banglaBoxHigher"], scores["indicF5Higher"], scores["ties"]), (17, 0, 0))
            self.assertEqual(scores["meanBanglaBoxMinusIndicF5"], 2)
            self.assertIsNone(scores["speakerListenerBootstrap95"])
            with self.assertRaisesRegex(ValueError, "separate scorecard"):
                qa.score(output / "private-key.json", [result, result])

    def test_crossed_interval(self):
        effects = [(s, r, 1.5) for s in ("a", "b") for r in (0, 1)]
        self.assertEqual(qa.paired_interval(effects), [1.5, 1.5])

    def test_regional_scorecards_accept_local_digits_and_preserve_blinding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            audio = fixture_audio()
            wav = root / "generated.wav"
            wav.write_bytes(audio)
            locales = ("hi-IN", "bn-IN", "bn-BD")
            trials = []
            speakers = []
            for n, locale in enumerate(locales):
                key = f"S{n}"
                speakers.append({"key": key, "audio": audio, "anchors": {}})
                trials.append({"trial": f"trial{n}", "locale": locale, "text": "prompt", "speaker": key,
                               "repetition": 0, "promptPosition": 1,
                               "outputs": {p: wav for p, targets in qa.PROVIDERS.items() if locale in targets}})
            qa.prepare_listening(root, trials, speakers)
            for locale in locales:
                language = locale[:2]
                card = root / "listening" / f"ratings-{locale}.csv"
                with card.open(encoding="utf-8-sig", newline="") as handle:
                    data = list(csv.reader(handle))
                self.assertEqual(tuple(data[0]), qa.CARD_HEADINGS[language])
                self.assertTrue(all(row[0] == locale for row in data[1:]))
                self.assertTrue((card.parent / f"listener-guide-{language}.md").is_file())
                self.assertFalse(any(p in card.read_text(encoding="utf-8-sig") for p in qa.PROVIDERS))
                for row in data[1:]:
                    row[5] = "४" if language == "hi" else "৪"
                    row[6] = "३" if language == "hi" else "৩"
                with card.open("w", encoding="utf-8-sig", newline="") as handle:
                    csv.writer(handle).writerows(data)
                result = qa.score(root / "private-key.json", [card])
                self.assertTrue(all(r["locale"] == locale and r["uniqueLines"] == 1 for r in result["ratings"]))
                if language == "bn":
                    self.assertEqual(result["pairedDimensions"][locale]["speakerSimilarity"]["ties"], 1)
                    self.assertEqual(result["pairedNaturalness"][locale]["ties"], 1)


if __name__ == "__main__":
    unittest.main()
