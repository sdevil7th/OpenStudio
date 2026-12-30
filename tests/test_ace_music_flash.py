"""Contract checks for Flash, independent of model weights or GPU.

For packaged bridge checks run python tests/test_ace_music_flash.py --serve 23784
and launch the app with OPENSTUDIO_ACE_MUSIC_PORT=23784. The fixture emits a
synthetic tone. Use synthetic inputs only.
"""

import io
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[1] / "tools"
RATE = 48_000
TONE = [math.sin(math.tau * sample / 120) * 0.1 for sample in range(120)]
PCM = b"".join(struct.pack("<ff", value, value) for value in TONE)
PCM24 = b"".join(int(value * 8388608).to_bytes(3, "little", signed=True) * 2 for value in TONE)


def wav_bytes(frames, rate=RATE):
    with io.BytesIO() as stream:
        with wave.open(stream, "wb") as output:
            output.setparams((2, 3, rate, 0, "NONE", "not compressed"))
            output.writeframes((PCM24 * (frames // len(TONE) + 1))[:frames * 6])
        return stream.getvalue()


class FakeMusic(ThreadingHTTPServer):
    """Subset of the v0.3.0 local API. Exposes no other operations."""

    def __init__(self, port=0, *, delay=0.0):
        super().__init__(("127.0.0.1", port), MusicHandler)
        self.delay = delay
        self.identity = {"service": "acemusic", "version": "0.3.0"}
        self.info = {"readiness": "ready", "busy": False, "running": [], "queued": [],
                     "audio_backend": "pytorch", "lm_backend": "vllm",
                     "audio_device": "cuda:0", "flash_precision": "INT8"}
        self.launch = {"applied": {"staged": False}, "hardware": {"gpus": [{"name": "Fixture GPU"}]}}
        self.config = {}
        self.calls = []
        self.responses = {}
        self.session_id = uuid.uuid4().hex
        self.started = threading.Event()
        self.stopped = threading.Event()
        self.stop_states = ["stopped"]
        self.exporting = threading.Event()
        self.export_gate = threading.Event()
        self.export_gate.set()
        self.event_pages = None


class MusicHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, value, status=200):
        body = value if isinstance(value, bytes) else json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        host = self.server
        url = urlsplit(self.path)
        path = url.path
        base = "/api/sessions/" + host.session_id
        payload = None
        if self.command == "POST":
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 65536:
                return self.reply({}, 400)
            payload = json.loads(self.rfile.read(length))
        host.calls.append((self.command, self.path, payload))
        if path in host.responses:
            return self.reply(*host.responses[path])
        if path == "/api/identity":
            return self.reply(host.identity)
        if path == "/api/info":
            return self.reply(host.info)
        if path == "/api/launch":
            return self.reply(host.launch)
        if path == "/api/service/config":
            return self.reply(host.config)
        if path == "/api/sessions" and self.command == "POST":
            if host.delay and host.started.is_set():
                host.session_id = uuid.uuid4().hex
            host.stopped.clear()
            host.start_time = time.monotonic()
            host.frames = round(min(30, max(1, payload["duration"])) * RATE)
            host.started.set()
            return self.reply({"id": host.session_id, "status": "running", "batch": [host.session_id],
                               "options": {**payload, "flash_precision": "INT8"}})
        if not host.started.is_set():
            return self.reply({}, 404)
        if path == base + "/stop" and self.command == "POST":
            host.stopped.set()
        if host.stopped.is_set() and path in (base + "/stop", base):
            status = host.stop_states[0]
            if len(host.stop_states) > 1:
                host.stop_states.pop(0)
            return self.reply({"id": host.session_id, "status": status})
        query = parse_qs(url.query)
        if path == base + "/events":
            since = int(query["since"][0])
            if host.event_pages is not None:
                return self.reply(host.event_pages[since])
            elapsed = time.monotonic() - host.start_time
            status = "running"
            events = [{"seq": 1, "event": "status", "status": status, "seed": 12}]
            if elapsed >= host.delay / 7:
                events.append({"seq": 2, "event": "audio", "start": 0, "end": min(host.frames, RATE * 10),
                               "sample_rate": RATE})
            if elapsed >= host.delay:
                status = "complete"
                if host.frames > 10 * RATE:
                    events.append({"seq": 3, "event": "audio", "start": RATE * 10, "end": host.frames,
                                   "sample_rate": RATE})
                events.append({"seq": len(events) + 1, "event": "status", "status": status, "samples": host.frames})
            return self.reply({"events": [event for event in events if event["seq"] > since], "status": status})
        if path == base + "/pcm":
            frames = int(query["end"][0])
            if not 0 < frames <= min(RATE * 32, host.frames):
                return self.reply({}, 400)
            return self.reply((PCM * (frames // len(TONE) + 1))[:frames * 8])
        if path == base + "/wav":
            host.exporting.set()
            if not host.export_gate.wait(3):
                return
            return self.reply(wav_bytes(host.frames))
        return self.reply({}, 404)

    do_POST = do_GET


if __name__ == "__main__" and len(sys.argv) == 3 and sys.argv[1] == "--serve":
    with FakeMusic(int(sys.argv[2]), delay=7.0) as service:
        print("Synthetic Flash contract fixture listening on", service.server_address, flush=True)
        service.serve_forever()
    sys.exit(0)

sys.path.insert(0, str(TOOLS))
import ace_music_flash as flash


class FlashContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.output = self.root / "song.wav"
        self.preview = self.root / "preview.wav"
        self.cancel = self.root / "cancel"
        self.request = self.root / "request.json"
        self.params = {"prompt": "warm brass", "duration": 2.0, "seed": 17}
        self.host = FakeMusic()
        self.base = "/api/sessions/" + self.host.session_id
        self.service = flash.LocalService(self.host.server_port)
        self.progress = []
        thread = threading.Thread(target=self.host.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(self.host.server_close)
        self.addCleanup(thread.join, 1)
        self.addCleanup(self.host.shutdown)
        for mock in [patch.object(flash, "POLL_SECONDS", 0.01),
                     patch.object(flash, "emit", side_effect=lambda **line: self.progress.append(line))]:
            mock.start()
            self.addCleanup(mock.stop)

    def render(self, workflow="text-to-music"):
        self.request.write_text(json.dumps({"workflow": workflow, "params": self.params}), encoding="utf-8")
        flash.generate(self.service, self.request, self.output, self.cancel, self.preview)

    def test_cli_fixture_including_early_audition(self):
        # Exercise the same process interface as the packaged C++ host.
        for port in range(23784, 23764, -1):
            try:
                host = FakeMusic(port, delay=1)
                break
            except OSError:
                continue
        else:
            self.skipTest("All 20 local ACE Music ports are occupied")
        with host:
            thread = threading.Thread(target=host.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                def invoke(*args):
                    run = subprocess.run([sys.executable, "-B", str(TOOLS / "ace_music_flash.py"), *args],
                                         env=dict(os.environ, OPENSTUDIO_ACE_MUSIC_PORT=str(port)),
                                         capture_output=True, text=True, check=True, timeout=8)
                    self.assertNotIn("warm brass", run.stdout + run.stderr)
                    return [json.loads(line) for line in run.stdout.splitlines()]

                self.assertEqual(invoke("--probe")[0]["status"], "ready")
                self.params["duration"] = 12
                self.request.write_text(json.dumps({"workflow": "text-to-music", "params": self.params}))
                lines = invoke("--request", self.request, "--output", self.output,
                               "--preview", self.preview, "--cancel", self.cancel)
                self.assertEqual(sum(bool(line.get("previewReady")) for line in lines), 1)
                self.assertEqual(lines[-1]["state"], "done")
                self.assertEqual(lines[-1]["generationDetails"]["outputFrames"], RATE * 12)
                self.assertEqual(self.preview.stat().st_size, RATE * 10 * 8 + 44)
                self.assertEqual(self.output.read_bytes(), wav_bytes(RATE * 12))
            finally:
                host.shutdown()
                thread.join(1)

    def test_local_only_port(self):
        for value in ("0", "127.0.0.1:23765", "23785", "23764", "abc", "23765/a"):
            with patch.dict(os.environ, OPENSTUDIO_ACE_MUSIC_PORT=value):
                with self.assertRaises(flash.FlashError):
                    flash.local_port()

    def test_request_size_respects_service_utf8_byte_limit(self):
        # The official API counts a compact UTF-8 body, including JSON keys.
        oversized = {"score": "日" * 21_330 + "x"}
        with self.assertRaisesRegex(flash.FlashError, "too large"):
            self.service.json("/sessions", oversized)
        self.assertFalse(self.host.calls)

    def test_probe_never_posts_or_changes_model(self):
        with patch.dict(os.environ, HTTP_PROXY="http://127.0.0.1:1", NO_PROXY=""):
            report = self.service.check()
        self.assertEqual(report["deviceName"], "Fixture GPU")
        self.assertEqual(report["precision"], "INT8")
        for state in ("warming", "cold", "failed", "profiling"):
            self.host.info["readiness"] = state
            with self.assertRaises(flash.Blocked) as error:
                self.render()
            self.assertEqual(isinstance(error.exception, flash.Loading), state in ("warming", "profiling"))
        self.host.info["readiness"] = "ready"
        self.host.info["busy"] = True
        with self.assertRaises(flash.Blocked):
            self.render()
        self.assertEqual(self.service.check(require_idle=False)["status"], "ready")
        self.host.info.update(busy=False, flash_precision=None)
        with self.assertRaises(flash.Blocked):
            self.render()
        self.host.launch["model"] = "flash"
        self.assertEqual(self.service.check()["status"], "ready")
        self.host.info["model"] = "ace-step-1.5"
        with self.assertRaises(flash.Blocked):
            self.render()
        self.host.launch["model"] = "yue2"
        self.host.info["model"] = "flash"
        with self.assertRaises(flash.Blocked):
            self.render()
        self.assertTrue(all(method == "GET" for method, _, _ in self.host.calls))

    def test_staged_flash_identifies_config_and_applied_precision(self):
        self.host.info.update(flash_precision=None, lm_backend=None, dit_patch_size=1)
        self.host.launch["applied"] = {"precision": "bf16", "staged": True}
        self.host.config.update(model="flash", precision="bf16")
        self.assertEqual(self.service.check()["precision"], "BF16")
        self.host.config["model"] = "ace-step-1.5"
        with self.assertRaises(flash.Blocked):
            self.render()
        self.assertTrue(all(method == "GET" for method, _, _ in self.host.calls))

    def test_only_initial_connection_refusal_marks_service_offline(self):
        timeouts = []

        def refused(connection):
            timeouts.append(connection.timeout)
            raise ConnectionRefusedError()

        with patch.object(flash.http.client.HTTPConnection, "connect", refused):
            with self.assertRaises(flash.Offline):
                self.service.check()
            with self.assertRaises(flash.FlashError) as later:
                self.service.json("/info")
            self.assertNotIsInstance(later.exception, flash.Offline)
        self.assertGreater(timeouts[0], 2.1)
        self.assertEqual(timeouts[1], 2.0)
        with patch.object(flash.http.client.HTTPConnection, "connect", side_effect=TimeoutError()):
            with self.assertRaises(flash.FlashError) as timeout:
                self.service.check()
            self.assertNotIsInstance(timeout.exception, flash.Offline)

    def test_wrong_identity_and_redirect_cannot_receive_prompts(self):
        self.host.identity["service"] = "other"
        with self.assertRaises(flash.Blocked):
            self.render()
        self.host.responses["/api/identity"] = ({"service": "acemusic"}, 302)
        with self.assertRaisesRegex(flash.FlashError, "302"):
            self.render()
        self.assertEqual(self.host.calls, [("GET", "/api/identity", None)] * 2)

    def test_instrumental_forwards_only_supported_fields(self):
        self.params.update(lyrics="private", language="hi", source="/private/source.wav", scoreSemitones=8,
                           bpm=0, keyscale="auto", timesignature="auto", seed=-1, otherSetting=True)
        self.render()
        actual = next(body for method, _, body in self.host.calls if method == "POST")
        self.assertEqual(actual, {"lyrics": "", "caption": "warm brass", "abc": False, "duration": 2, "seed": -1})
        self.assertEqual(self.output.read_bytes(), wav_bytes(2 * RATE))
        self.assertEqual(self.progress[-1]["generationDetails"]["execution"]["precision"], "INT8")
        self.assertFalse(self.preview.exists())

    def test_vocal_request_utf8_arrangement_and_supplied_score(self):
        self.params.update(lyrics="आओ चलें", language="hi", abc=True, bpm=95.5, keyscale="F# minor", timesignature="3/4")
        self.render("lyrics-style")
        song = next(body for method, _, body in self.host.calls if method == "POST")
        self.assertEqual((song["lyrics"], song["language"]), ("आओ चलें", "hi"))
        self.assertEqual((song["bpm"], song["timesignature"], song["keyscale"]), (95.5, 3, "F# minor"))
        self.assertNotIn("आओ", str(self.progress))
        self.params.update(score="X:1\nM:4/4\nK:C\nCDEF|", scoreSemitones=-5, abc=False)
        song = flash.options({"workflow": "lyrics-style", "params": self.params})
        self.assertTrue(song["abc"])
        self.assertEqual(song["score_semitones"], -5)
        self.assertFalse({"bpm", "keyscale", "timesignature"}.intersection(song))

    def test_invalid_input_fails_before_post(self):
        for key, value in (("duration", float("nan")), ("duration", 601), ("duration", 0), ("duration", True),
                           ("seed", 4.2), ("seed", -2), ("seed", "42"), ("abc", "yes"), ("bpm", 35),
                           ("timesignature", "7/8"), ("keyscale", "unknown"), ("prompt", 42), ("prompt", "  "),
                           ("prompt", "a" * 4097), ("score", "no header|"), ("score", "K:Am\nCDEF"),
                           ("score", "K:C\n" + ("C|" * 33000))):
            with self.subTest(key=key), patch.dict(self.params, {key: value}):
                with self.assertRaises(flash.FlashError):
                    self.render()
        with self.assertRaises(flash.FlashError):
            self.render("variation")
        with self.assertRaises(flash.FlashError):
            self.render("lyrics-style")
        self.params.update(lyrics="hello", language="xx")
        with self.assertRaises(flash.FlashError):
            self.render("lyrics-style")
        self.assertFalse(self.host.started.is_set())

    def test_no_silent_truncation_of_lyrics_or_score(self):
        self.params.update(lyrics="日" * (4075 - len(self.params["prompt"])), language="ja")
        payload = {"workflow": "lyrics-style", "params": self.params}
        self.assertEqual(flash.options(payload)["lyrics"], self.params["lyrics"])
        self.params["lyrics"] += "a"
        with self.assertRaisesRegex(flash.FlashError, "4,075"):
            flash.options(payload)
        self.params["lyrics"] = "verse"
        for score in ["K:C\nAB|CD", "K:Am\nAB % |", "K:G\n% a |", 'K:A\n"AAA|"']:
            self.params["score"] = score
            with self.assertRaisesRegex(flash.FlashError, "complete bar"):
                flash.options(payload)
        self.params["score"] = "K:G\nABCD|] % ending"
        self.assertEqual(flash.options(payload)["score"], self.params["score"])

    def test_page_cursor_and_terminal_sample_count(self):
        count = RATE * 2
        self.host.event_pages = {
            0: {"status": "complete", "events": [{"seq": n, "event": "plan"} for n in range(1, 257)]},
            256: {"status": "complete", "events": [
                {"seq": 257, "event": "audio", "start": 0, "end": count, "sample_rate": RATE},
                {"seq": 258, "event": "status", "status": "complete", "samples": count},
            ]},
        }
        self.render()
        self.assertEqual(self.output.read_bytes(), wav_bytes(count))

    def test_preview_failure_is_optional(self):
        self.host.delay = 0.2
        self.host.responses[self.base + "/pcm"] = (struct.pack("<f", float("nan")) * (RATE * 4),)
        self.render()
        self.assertFalse(self.preview.exists())
        self.assertTrue(self.output.exists())
        self.assertEqual(sum("/pcm?" in path for _, path, _ in self.host.calls), 1)

    def test_bad_audio_preserves_existing_artifact(self):
        self.output.write_bytes(b"previous")
        for bad in (b"", b"false", wav_bytes(RATE), wav_bytes(2 * RATE)[:-1], wav_bytes(2 * RATE, 44100)):
            self.host.responses[self.base + "/wav"] = (bad,)
            with self.assertRaises(flash.FlashError):
                self.render()
            self.assertEqual(self.output.read_bytes(), b"previous")
            self.assertFalse(list(self.root.glob("*.part")))

    def test_no_insert_on_failed_stopped_paused_or_bad_events(self):
        for reply in ({"events": [], "status": "stopped"}, {"events": [], "status": "paused"},
                      {"events": [], "status": "complete"}, {"status": "running", "events": [{"seq": 0}]},
                      {"status": "failed", "events": [{"seq": 1, "event": "error", "message": "private"}]}):
            self.host.event_pages = {0: reply}
            with self.assertRaises(flash.FlashError) as error:
                self.render()
            self.assertNotIn("private", str(error.exception))
            self.assertFalse(self.output.exists())
            self.assertFalse(any(path.endswith("/wav") for _, path, _ in self.host.calls))

    def test_untrusted_session_id_never_becomes_a_path(self):
        self.host.responses["/api/sessions"] = ({"id": "../other", "status": "running"},)
        with self.assertRaises(flash.FlashError):
            self.render()
        self.assertEqual([path for method, path, _ in self.host.calls if method == "POST"], ["/api/sessions"])

    def test_status_must_belong_to_the_same_song(self):
        self.host.event_pages = {0: {"status": "running", "events": [
            {"seq": 1, "event": "status", "status": "running", "id": uuid.uuid4().hex}]}}
        with self.assertRaisesRegex(flash.FlashError, "event sequence"):
            self.render()
        self.assertFalse(self.output.exists())

    def test_cancel_before_and_after_start(self):
        self.cancel.touch()
        with self.assertRaises(flash.Cancelled):
            self.render()
        self.assertFalse(self.host.calls)
        self.cancel.unlink()
        self.host.delay = 30
        trigger = threading.Thread(target=lambda: self.host.started.wait(3) and self.cancel.touch())
        trigger.start()
        with self.assertRaises(flash.Cancelled):
            self.render()
        trigger.join(1)
        self.assertTrue(self.host.stopped.is_set())
        self.assertFalse(self.output.exists())
        self.assertEqual([path for method, path, _ in self.host.calls if method == "POST"],
                         ["/api/sessions", self.base + "/stop"])

    def test_timeout_stops_only_owned_request(self):
        with patch.object(flash, "TIME_LIMIT", 0), self.assertRaisesRegex(flash.FlashError, "limit"):
            self.render()
        self.assertTrue(self.host.stopped.is_set())
        self.assertFalse(self.output.exists())

    def cancel_accepted_song(self):
        # Deterministically signal cancellation immediately after a session is assigned.
        def cancel_now(*args):
            self.cancel.touch()
            raise flash.Cancelled("Flash generation cancelled.")

        with patch.object(flash, "follow", side_effect=cancel_now):
            self.render()

    def test_cancel_waits_for_its_session_without_replaying_stop(self):
        self.host.stop_states = ["running", "pausing", "paused", "stopped"]
        with self.assertRaises(flash.Cancelled):
            self.cancel_accepted_song()
        self.assertEqual([(method, path) for method, path, _ in self.host.calls if path.startswith(self.base)],
                         [("POST", self.base + "/stop")] + [("GET", self.base)] * 3)
        self.assertFalse(self.output.exists())

    def test_stop_can_wait_through_a_staged_weight_load(self):
        self.host.stop_states = ["running", "running", "stopped"]
        # Simulate a forty-second model swap without sleeping in the suite.
        with patch.object(flash, "time") as clock:
            clock.monotonic.side_effect = lambda: 20 * clock.sleep.call_count
            with self.assertRaises(flash.Cancelled):
                self.cancel_accepted_song()
        self.assertEqual(sum(path.endswith("/stop") for _, path, _ in self.host.calls), 1)
        self.assertFalse(self.output.exists())

    def test_queued_stop_times_out_as_unconfirmed(self):
        self.host.stop_states = ["queued"]
        with patch.object(flash, "STOP_TIMEOUT", 0.25), self.assertRaisesRegex(flash.FlashError, "Could not confirm"):
            self.cancel_accepted_song()
        self.assertEqual(sum(path.endswith("/stop") for _, path, _ in self.host.calls), 1)
        self.assertFalse(self.output.exists())

    def test_mismatched_confirmation_does_not_change_target(self):
        self.host.stop_states = ["running"]
        other = uuid.uuid4().hex
        self.host.responses[self.base] = ({"id": other, "status": "stopped"},)
        with self.assertRaisesRegex(flash.FlashError, "Could not confirm"):
            self.cancel_accepted_song()
        self.assertFalse(any(other in path for _, path, _ in self.host.calls))
        self.assertFalse(self.output.exists())

    def test_stop_failed_or_disconnected_is_not_confirmed(self):
        self.host.responses[self.base + "/stop"] = ({"message": "private lyrics"}, 503)
        with self.assertRaisesRegex(flash.FlashError, "Could not confirm"):
            self.cancel_accepted_song()
        self.assertFalse(self.output.exists())

    def test_completed_song_during_stop_is_left_in_service(self):
        self.host.stop_states = ["running", "complete"]
        with self.assertRaisesRegex(flash.Cancelled, "finished in ACE Music"):
            self.cancel_accepted_song()
        self.assertFalse(any(path.endswith("/wav") for _, path, _ in self.host.calls))
        self.assertFalse(self.output.exists())

    def test_failed_song_during_stop_reports_failure(self):
        self.host.stop_states = ["running", "failed"]
        with self.assertRaisesRegex(flash.FlashError, "failed while stopping"):
            self.cancel_accepted_song()
        self.assertFalse(self.output.exists())

    def test_ambiguous_session_cannot_be_stopped(self):
        self.host.responses["/api/sessions"] = ({"id": self.host.session_id, "batch": [uuid.uuid4().hex]},)
        with self.assertRaisesRegex(flash.FlashError, "valid song ID"):
            self.cancel_accepted_song()
        self.assertFalse(any(path.endswith("/stop") for _, path, _ in self.host.calls))

    def test_cancel_interrupts_blocked_export(self):
        self.host.export_gate.clear()
        trigger = threading.Thread(target=lambda: self.host.exporting.wait(3) and self.cancel.touch())
        trigger.start()
        with self.assertRaises(flash.Cancelled):
            self.render()
        trigger.join(1)
        self.assertFalse(self.output.exists())
        self.assertFalse(list(self.root.glob("*.part")))
        self.assertFalse(self.host.stopped.is_set())  # The song itself was already complete.

    def follow_updates(self, *updates):
        pages = []
        committed = 0
        for seq, (event, snapshot) in enumerate(updates, 1):
            if event.get("event") == "audio":
                committed = event["end"]
            pages.append({"status": "running", "events": [dict(event, seq=seq)], "progress": snapshot})
        pages.append({"status": "complete", "events": [
            {"seq": len(pages) + 1, "event": "audio", "start": committed, "end": RATE * 188, "sample_rate": RATE},
            {"seq": len(pages) + 2, "event": "status", "status": "complete", "samples": RATE * 188}]})
        with patch.object(self.service, "json", side_effect=pages):
            self.assertEqual(flash.follow(self.service, self.base[4:], 188, None, self.cancel), RATE * 188)

    def test_staged_song_keeps_counting_after_first_window_until_audio_handoff(self):
        window = {"stage": "first_window", "current": 768, "total": 768}
        music = {"event": "lm_progress", "stage": "music"}
        self.follow_updates(
            (dict(music, tokens=384), dict(window, current=384)),
            (dict(music, tokens=780), window),
            (dict(music, tokens=4675), window),
            ({"event": "stage_end", "stage": "music", "tokens": 4678, "music_count": 4677}, window),
            ({"event": "stage_handoff", "stage": "audio"}, window),
            ({"event": "dit"}, window),
        )
        self.assertEqual([u["message"] for u in self.progress], [
            "Composing the first section", "Composing music · 780 tokens so far",
            "Composing music · 4,675 tokens so far", "Preparing audio", "Decoding audio"])
        self.assertEqual([u["phaseProgress"] for u in self.progress], [0.5, -1, -1, -1, -1])
        self.assertEqual({u["progress"] for u in self.progress}, {0.02})

    def test_stage_counters_restart_and_ignore_untrusted_text_or_missing_counts(self):
        self.follow_updates(
            ({"event": "lm_progress", "stage": "plan", "tokens": 40}, None),
            ({"event": "lm_progress", "stage": "plan", "tokens": 1}, None),
            ({"event": "abc", "text": "private"}, None),
            ({"event": "lm_progress", "stage": "abc", "tokens": 12}, None),
            ({"event": "abc", "text": "more private text"}, None),
            ({"event": "lm_progress", "stage": "music", "tokens": 3}, {"stage": "music", "total": None}),
            ({"event": "lm_progress", "stage": "music"}, None),
            *(({"event": "lm_progress", "stage": "music", "tokens": value},
               {"stage": "music", "current": value, "total": 10})
              for value in (True, -1, "private", 10**400, float("nan"))),
        )
        self.assertEqual([u["message"] for u in self.progress], [
            "Planning the song · 40 tokens so far", "Planning the song · 1 token so far",
            "Composing the score", "Composing the score · 12 tokens so far",
            "Composing music · 3 tokens so far", "Composing music"])
        self.assertEqual({u["phaseProgress"] for u in self.progress}, {-1})
        json.dumps(self.progress, allow_nan=False)

    def test_streaming_passes_restart_after_audio_and_ignore_stale_windows(self):
        synthesis = {"stage": "dit", "current": 2, "total": 8}
        self.follow_updates(
            ({"event": "lm_progress", "stage": "music"}, {"stage": "music", "current": 20, "total": 100}),
            ({"event": "stage_handoff", "stage": "audio"}, {"stage": "first_window", "current": 8, "total": 8}),
            ({"event": "cache"}, synthesis),
            ({"event": "dit"}, dict(synthesis, current=8)),
            ({"event": "audio", "start": 0, "end": RATE, "sample_rate": RATE},
             {"stage": "first_window", "current": 2, "total": 8}),
            ({"event": "decoder"}, dict(synthesis, current=1)),
            ({"event": "audio", "start": RATE, "end": RATE * 2, "sample_rate": RATE}, None),
        )
        self.assertEqual([(u["phase"], u["phaseProgress"]) for u in self.progress], [
            ("music", 0.2), ("handoff", -1), ("dit", 0.25), ("decoder", -1),
            ("audio", -1), ("dit", 0.125), ("audio", -1)])
        self.assertIn("1.0 s rendered", self.progress[-2]["message"])

    def test_stage_progress_and_first_available_window(self):
        length = 12 * RATE
        window = int(4.48 * RATE)
        self.params["duration"] = 12
        self.host.event_pages = {
            0: {"status": "running", "events": [{"seq": 1, "event": "lm_progress", "stage": "music"}],
                "progress": {"stage": "first_window", "current": 3, "total": 4}},
            1: {"status": "running", "events": [
                {"seq": 2, "event": "audio", "start": 0, "end": window, "sample_rate": RATE}]},
            2: {"status": "complete", "events": [
                {"seq": 3, "event": "audio", "start": window, "end": length, "sample_rate": RATE},
                {"seq": 4, "event": "status", "status": "complete", "samples": length}]},
        }
        self.render()
        self.assertEqual(self.preview.stat().st_size, window * 8 + 44)
        self.assertEqual(self.progress[1]["phaseProgress"], 0.75)
        self.assertEqual(self.progress[2]["phaseProgress"], -1)
        self.assertTrue(self.progress[2]["previewReady"])
        self.assertEqual(self.progress[-1]["state"], "done")


if __name__ == "__main__":
    unittest.main()
