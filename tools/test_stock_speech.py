"""Offline checks. OPENSTUDIO_STOCK_WHEEL enables real local engine output tests."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import wave

import stock_speech as stock


class StockControls(unittest.TestCase):
    def test_six_pinned_wheels(self):
        for system in ("Windows", "Linux", "Darwin"):
            for arch in ("arm64", "x86_64"):
                with patch.object(stock.platform, "system", return_value=system), \
                        patch.object(stock.platform, "machine", return_value=arch):
                    url, sha, binary, signature = stock.package()
                self.assertTrue(url.startswith("https://files.pythonhosted.org/packages/"))
                self.assertRegex(sha, "^[0-9a-f]{64}$")
                self.assertRegex(signature, "^[0-9a-f]{64}$")
                self.assertIn(binary, ("libespeak-ng.dylib", "libespeak-ng.so", "espeak-ng.dll"))

    def test_reject_modified_archive_without_extraction(self):
        with tempfile.TemporaryDirectory() as path:
            with self.assertRaisesRegex(ValueError, "Invalid stock voice archive"):
                stock.unpack(Path(path), b"invalid")
            self.assertEqual(list(Path(path).iterdir()), [])

    def test_nested_voice_pack_rejected_before_fetch(self):
        with tempfile.TemporaryDirectory() as path, patch.object(stock, "fetch") as fetch:
            root = Path(path) / "other" / "OpenStudio" / stock.ENGINE
            root.parent.mkdir(parents=True)
            for marker in (".openstudio-pack", ".openstudio-qwen-runtime"):
                stamp = Path(path) / marker
                stamp.touch()
                with self.assertRaisesRegex(ValueError, "outside other voice packs"):
                    stock.install(root)
                stamp.unlink()
            fetch.assert_not_called()
            self.assertFalse(root.exists())

    def test_no_implicit_phonemes_or_ssml(self):
        raw = '<audio src="private.wav"/> [[g]]'
        text, _, flags, _ = stock.prepare({"text": raw})
        self.assertEqual(text, raw)
        self.assertFalse(flags & (stock.SSML | stock.PHONEMES))
        with self.assertRaises(ValueError):
            stock.prepare({"text": "a", "ssml": "<speak>" + raw + "</speak>"})

    def test_control_bounds_and_plain_text_escape(self):
        job = {"text":"Read it.", "language":"en-US"}
        for child in ('<break time="2001ms"/>', '<voice name="test"/>',
                      '<phoneme alphabet="ipa" ph="]">Read</phoneme>'):
            with self.assertRaises(ValueError):
                stock.prepare(dict(job, ssml="<speak>" + child + "</speak>"))
        markup, labels, flags, _ = stock.prepare(dict(job, ssml=(
            '<speak><phoneme alphabet="ipa" ph="ɹɛd">Read</phoneme>'
            '<break time="550ms"/> &lt;voice&gt; [[other]]</speak>')))
        self.assertNotIn("<voice>", markup)
        self.assertNotIn("[[other]]", markup)
        self.assertIn("[[rEd]]", markup)
        self.assertTrue(flags & stock.PHONEMES)
        self.assertEqual(set(labels.values()), {"Read"})

    def test_no_legacy_voice_substitution(self):
        with self.assertRaisesRegex(ValueError, "Select an available"):
            stock.synthesize(None, 22050, {"voiceId":"legacy-voice", "language":"en-US"})


@unittest.skipUnless(os.getenv("OPENSTUDIO_STOCK_WHEEL"), "Set OPENSTUDIO_STOCK_WHEEL to the local pinned wheel")
class StockAudio(unittest.TestCase):
    def test_install_and_synthesize_offline(self):
        wheel = Path(os.environ["OPENSTUDIO_STOCK_WHEEL"]).resolve(strict=True)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            # Exercise a data path beyond eSpeak's fixed path buffer. Run in a
            # separate child so Windows releases its DLL before directory cleanup.
            root = output/("Studio " + "x" * max(1, 160 - len(str(output))))
            self.assertGreater(len(str(root)), 160)
            subprocess.run([sys.executable, "-I", "-B", "-S", "-c",
                            "import sys; from pathlib import Path; sys.path.insert(0,sys.argv[1]); "
                            "import stock_speech as s; s.fetch = Path(sys.argv[2]).read_bytes; "
                            "s.install(Path(sys.argv[3]))",
                            str(Path(stock.__file__).resolve().parent), str(wheel), str(root)],
                           timeout=20, check=True)
            catalog = json.loads((root/"catalog.json").read_text(encoding="utf-8"))
            self.assertEqual(catalog["voices"][0]["id"], "espeak-ng:en-US")
            self.assertGreaterEqual(len(catalog["voices"]), 2)
            ids = iter(range(20))

            def generate(**controls):
                folder = output / str(next(ids))
                folder.mkdir()
                job = dict(text="Read the book.", voiceId="espeak-ng:en-US", language="en-US", pitch=1., rate=1.)
                job.update(controls)
                (folder/"request").write_text(json.dumps(job), encoding="utf-8")
                subprocess.run([sys.executable, "-I", "-B", "-S", str(Path(stock.__file__).resolve()),
                                "--root", str(root), "--input", str(folder/"request"),
                                "--output", str(folder/"audio.wav"), "--result", str(folder/"result")],
                               timeout=15, check=True)
                result = json.loads((folder/"result").read_text(encoding="utf-8"))
                with wave.open(str(folder/"audio.wav")) as audio:
                    self.assertEqual(audio.getnchannels(), 1)
                    self.assertEqual(audio.getframerate(), 22050)
                    frames = audio.readframes(audio.getnframes())
                self.assertTrue(any(frames))
                return result["wordOnsets"], frames

            words, pcm = generate()
            self.assertEqual([w["word"] for w in words], ["Read", "the", "book"])
            paused, _ = generate(ssml='<speak>Read<break time="500ms"/> the book.</speak>')
            self.assertGreater(paused[1]["at"] - words[1]["at"], .35)
            labels, red = generate(ssml='<speak><phoneme alphabet="ipa" ph="ɹɛd">Read</phoneme> the book.</speak>')
            self.assertEqual(labels[0]["word"], "Read")
            self.assertNotEqual(red, pcm)
            self.assertNotEqual(generate(pitch=.9)[1], pcm)
            self.assertLess(len(generate(rate=1.4)[1]), len(pcm))
            self.assertNotEqual(generate(voiceId="espeak-ng:en-US+f3")[1], pcm)
            (root/"espeak-ng-data"/"phontab").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "data changed"):
                stock.verify(root)


if __name__ == "__main__":
    unittest.main()
