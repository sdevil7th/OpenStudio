"""Synthetic contract checks. No user media, model, network access or ML runtime."""
import hashlib
import json
from pathlib import Path
import shutil
import struct
import tempfile
import unittest
from unittest.mock import patch
import wave

import separate as s
import worker


def fixture(path, frames=4801, channels=2, rate=s.RATE, sample=0):
    with wave.open(str(path), "wb") as output:
        output.setparams((channels, 2, rate, frames, "NONE", ""))
        values = [sample, -sample][:channels]
        output.writeframes(struct.pack("<" + "h"*channels, *values) * frames)


class Contract(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.input = self.folder / "capture.wav"
        self.output = self.folder / "capture.osstems"
        self.models = self.folder / "models"
        self.models.mkdir()
        fixture(self.input)

    def arguments(self, model, *extra):
        return s.parse(["--input", str(self.input), "--output", str(self.output), "--model", model,
                        "--models-dir", str(self.models), *extra])

    def test_input(self):
        for channels in (1, 2):
            fixture(self.input, channels=channels)
            source, frames = s.read_request(self.input)
            self.assertEqual(source, hashlib.sha256(self.input.read_bytes()).hexdigest())
            self.assertEqual(frames, 4801)
        for frames, rate in ((0, 48000), (4801, 44100)):
            fixture(self.input, frames, 1, rate)
            with self.assertRaises(ValueError):
                s.read_request(self.input)
        fixture(self.input)
        self.input.write_bytes(self.input.read_bytes()[:-1])
        with self.assertRaises(ValueError):
            s.read_request(self.input)

    def test_long_request_snapshot_and_limit(self):
        fixture(self.input, s.LEGACY_FRAMES + 1, 1, sample=47)
        copy = self.folder/"snapshot.wav"
        pages, frames = s.read_request(self.input, copy)
        self.assertEqual(frames, s.LEGACY_FRAMES + 1)
        data = copy.read_bytes()
        self.assertEqual(data, self.input.read_bytes())
        self.assertEqual(pages, [hashlib.sha256(data[i:i+s.PAGE]).hexdigest()
                                 for i in range(0, len(data), s.PAGE)])
        # Check the cap on a sparse file without writing 35 MB of samples.
        with self.input.open("r+b") as file:
            file.truncate(44 + 4*(s.MAX_FRAMES + 1))
        with self.assertRaisesRegex(ValueError, "three minutes"):
            s.read_request(self.input)
        self.assertGreater(s.scratch_bytes("deformer-m", s.MAX_FRAMES),
                           s.scratch_bytes(s.BS, s.MAX_FRAMES))

    def test_rights_and_missing_weights(self):
        with patch("separate.subprocess.run") as launch:
            with self.assertRaisesRegex(ValueError, "model-rights"):
                s.run(self.arguments(s.BS))
            for model in ("deformer-s", "deformer-m"):
                with self.assertRaisesRegex(ValueError, "noncommercial"):
                    s.run(self.arguments(model))
                with self.assertRaisesRegex(ValueError, "Missing deformer_"):
                    s.run(self.arguments(model, "--noncommercial"))
            with self.assertRaisesRegex(ValueError, "Missing BS-Roformer"):
                s.run(self.arguments(s.BS, "--model-rights"))
            launch.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_untrusted_adapter_and_network_guard(self):
        bad = self.folder/"bad.py"
        bad.write_text("raise AssertionError('must never execute')")
        with self.assertRaisesRegex(ValueError, "revision"):
            worker.run_deformer("deformer-m", self.folder/"deformer_m.pt", bad, self.folder)
        for event in ("socket.connect", "socket.getaddrinfo", "urllib.Request"):
            with self.assertRaises(PermissionError):
                worker.offline(event, ())

    def test_atomic_no_overwrite(self):
        self.output.write_bytes(b"keep")
        with self.assertRaisesRegex(ValueError, "new .osstems"):
            s.run(self.arguments(s.BS, "--model-rights"))
        self.assertEqual(self.output.read_bytes(), b"keep")

    def test_failure_does_not_publish(self):
        with tempfile.TemporaryDirectory(dir=self.folder) as tmp:
            with patch.object(s, "mix_group", side_effect=ValueError("invalid audio")):
                with self.assertRaisesRegex(ValueError, "invalid audio"):
                    s.publish(self.output, Path(tmp)/"audio", s.BS, "0"*64, 4, 4)
        self.assertFalse(self.output.exists())


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "FFmpeg and FFprobe required")
class Conversion(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / "audio"
        self.folder.mkdir()
        self.input = self.root / "source.wav"
        self.output = self.root / "test.osstems"
        fixture(self.input, channels=1, sample=500)
        self.source, self.frames = s.read_request(self.input)

    def check(self, model, worker_frames, levels):
        s.publish(self.output, self.folder, model, self.source, self.frames, worker_frames)
        raw = self.output.read_bytes()
        self.assertEqual(raw[:8], b"OSSTEMS1")
        header_size = struct.unpack_from("<I", raw, 8)[0]
        header = json.loads(raw[12:12+header_size])
        self.assertEqual(header, {"version": 1, "model": model,
                                  "source": hashlib.sha256(self.input.read_bytes()).hexdigest(),
                                  "frames": self.frames,
                                  "stems": [{"name": key, "channels": 2} for key in
                                            ("vocals", "drums", "bass", "guitar", "piano", "other")]})
        audio = raw[12+header_size:]
        self.assertEqual(len(audio), 6*2*self.frames*4)
        for i, level in enumerate(levels):
            for channel, sign in enumerate((1, -1)):
                offset = 4 * ((2*i + channel)*self.frames + 100)
                value = struct.unpack_from("<f", audio, offset)[0]
                self.assertAlmostEqual(value, sign * level / 32768, places=5)

    def test_v2_integrity_and_plane_order(self):
        # Shorten only the test page and threshold so no long render is written.
        with patch.object(s, "LEGACY_FRAMES", 0), patch.object(s, "PAGE", 4096):
            source, frames = s.read_request(self.input)
            work = s.convert_request(self.input, self.root/"converted.wav")
            for i, label in enumerate(s.GROUPS):
                fixture(self.folder/(label.capitalize()+".wav"), work, 2, 44100, 500*(i+1))
            s.publish(self.output, self.folder, s.BS, source, frames, work)
            raw = self.output.read_bytes()
            self.assertEqual(raw[:8], b"OSSTEMS2")
            start = 12 + struct.unpack_from("<I", raw, 8)[0]
            header = json.loads(raw[12:start])
            self.assertEqual(header["version"], 2)
            self.assertEqual(header["source"], source)
            self.assertEqual(len(raw)-start, 48*frames)
            for i, stem in enumerate(header["stems"]):
                self.assertEqual(stem["name"], s.GROUPS[i])
                digests = []
                for ch, sign in enumerate((1,-1)):
                    offset = start + (2*i + ch)*frames*4
                    plane = raw[offset:offset+frames*4]
                    self.assertAlmostEqual(struct.unpack_from("<f", plane, 8192)[0],
                                           sign*500*(i+1)/32768, places=5)
                    digests.extend(hashlib.sha256(plane[j:j+s.PAGE]).hexdigest()
                                   for j in range(0, len(plane), s.PAGE))
                self.assertEqual(stem["pages"], digests)

    def test_bs_fractional_rate_roundtrip(self):
        worker_frames = s.convert_request(self.input, self.root/"converted.wav")
        self.assertEqual(worker_frames, 4411)
        levels = [400, 800, 1200, 1600, 2000, 2400]
        for key, level in zip(s.GROUPS, levels):
            fixture(self.folder/(key.capitalize()+".wav"), worker_frames, 2, 44100, level)
        self.check(s.BS, worker_frames, levels)

    def test_deformer_grouped_outputs(self):
        for key in ("vocals", "drums", "bass", "piano", "ac_guitar", "e_guitar",
                    "wind", "pitched_perc", "keys", "sitar", "sfx", "strings"):
            fixture(self.folder/(key+".wav"), sample=200)
        self.check("deformer-s", self.frames, [200, 200, 200, 400, 200, 1200])

    def test_long_running_deformer_jobs_have_a_bounded_deadline(self):
        self.assertEqual(s.processing_timeout(s.BS, s.MAX_FRAMES), 3600)
        self.assertEqual(s.processing_timeout("deformer-m", 5*s.RATE), 3600)
        self.assertEqual(s.processing_timeout("deformer-m", 60*s.RATE), 7200)
        self.assertEqual(s.processing_timeout("deformer-s", s.MAX_FRAMES), 21600)
        self.assertEqual(s.processing_timeout("deformer-m", s.MAX_FRAMES*10), 21600)

    def test_twelve_independent_stems_are_never_summed(self):
        for i, name in enumerate(s.INDIVIDUAL):
            fixture(self.folder/(name+".wav"), sample=150*(i+1))
        with self.assertRaisesRegex(ValueError, "require DeFormer"):
            s.publish(self.output, self.folder, s.BS, self.source, self.frames, self.frames, individual=True)
        s.publish(self.output, self.folder, "deformer-m", self.source, self.frames, self.frames, individual=True)
        raw = self.output.read_bytes()
        start = 12 + struct.unpack_from("<I", raw, 8)[0]
        meta = json.loads(raw[12:start])
        self.assertEqual([e["name"] for e in meta["stems"]], list(s.INDIVIDUAL))
        self.assertEqual(len(raw), start + self.frames*96)
        for i in range(12):
            self.assertAlmostEqual(struct.unpack_from("<f", raw, start + 8*i*self.frames)[0], 150*(i+1)/32768)

    def test_individual_paged_result_and_reserve(self):
        for name in s.INDIVIDUAL:
            fixture(self.folder/(name+".wav"), sample=200)
        with patch.object(s, "LEGACY_FRAMES", 0), patch.object(s, "PAGE", 4096):
            source, frames = s.read_request(self.input)
            s.publish(self.output, self.folder, "deformer-s", source, frames, frames, individual=True)
            raw = self.output.read_bytes()
            self.assertEqual(raw[:8], b"OSSTEMS2")
            start = 12 + struct.unpack_from("<I", raw, 8)[0]
            meta = json.loads(raw[12:start])
            for index, stem in enumerate(meta["stems"]):
                plane = start+8*frames*index
                hashes = []
                for ch in range(2):
                    data = raw[plane+ch*4*frames:plane+(ch+1)*4*frames]
                    hashes += [hashlib.sha256(data[i:i+s.PAGE]).hexdigest() for i in range(0,len(data),s.PAGE)]
                self.assertEqual(stem["pages"], hashes)
        self.assertEqual(s.scratch_bytes("deformer-s",frames,True)-s.scratch_bytes("deformer-s",frames),frames*48)

    def test_float_stem_and_non_finite_rejection(self):
        path = self.folder/"vocals.wav"
        # Minimal float32 RIFF profile, including a partial final frame block.
        header = struct.pack("<4sI8sIHHIIHH4sI", b"RIFF", 36+self.frames*8, b"WAVEfmt ",
                             16, 3, 2, s.RATE, s.RATE*8, 8, 32, b"data", self.frames*8)
        path.write_bytes(header + struct.pack("<ff", 0.25, -0.125)*self.frames)
        with s.samples(path, s.RATE, self.frames, self.frames) as stream:
            result = s.sample_page(stream, self.frames)
        self.assertEqual((result[0], result[1]), (0.25, -0.125))
        path.write_bytes(header + struct.pack("<ff", float("nan"), 0.125)*self.frames)
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            with s.samples(path, s.RATE, self.frames, self.frames) as stream:
                s.sample_page(stream, self.frames)

    def test_wrong_duration_refused(self):
        fixture(self.folder/"vocals.wav", self.frames-1)
        with self.assertRaisesRegex(ValueError, "frame count"):
            with s.samples(self.folder/"vocals.wav", s.RATE, self.frames, self.frames):
                self.fail("Wrong duration reached the mixer")


if __name__ == "__main__":
    unittest.main()
