import csv
import json
from pathlib import Path
import tempfile
import unittest

if __package__:
    from .index_nam_live_runs import update
else:
    from index_nam_live_runs import update


class RunIndexTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "trial"
        self.index = self.root.parent / "index.csv"

    def write_report(self, folder, **changes):
        report = dict(driver="Test ASIO", timingScope="synthetic", success=True,
                      presets=[dict(path="private.preset", sha256="abcd" * 16)],
                      cases=[dict(capacityStatus="fail", engineDeadlineMisses=0,
                                  workerDiagnostics=dict(deadlineMisses=999),
                                  workerCaseDeltas=dict(deadlineMisses=3),
                                  driverXRuns=-1, recording=dict(status="pass", files=["private.wav"])),
                             dict(capacityStatus="pass", recording="not_requested")])
        report.update(changes)
        path = self.root / folder / "result.json"
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(json.dumps(report), encoding="utf-8-sig")

    def read_rows(self):
        with self.index.open(encoding="utf-8", newline="") as stream:
            return list(csv.DictReader(stream))

    def test_integrity_capacity_and_missing_counters_stay_distinct(self):
        self.write_report("live")
        (self.root / "offline").mkdir()
        (self.root / "offline/result.json").write_text('{"cases":[]}', encoding="utf-8")
        self.assertEqual(update(self.index, [self.root]), 2)
        first, second = self.read_rows()
        self.assertEqual((first["reportSuccess"], first["capacityStatus"]), ("True", "fail"))
        self.assertEqual((first["engineDeadlineMisses"], first["workerMisses"]), ("0", "3"))
        self.assertEqual((first["driverXRuns"], second["workerMisses"]), ("-1", ""))
        self.assertEqual((first["recordingStatus"], second["recordingStatus"]), ("pass", "not_requested"))
        self.assertNotIn("private", self.index.read_text(encoding="utf-8"))

    def test_repeated_import_preserves_failure_and_skips_copies(self):
        self.write_report("setup", success=False, cases=[])
        self.assertEqual(update(self.index, [self.root]), 1)
        failure, = self.read_rows()
        self.assertEqual((failure["reportSuccess"], failure["case"], failure["measuredBlocks"]),
                         ("False", "", ""))
        self.write_report("copy", success=False, cases=[])
        self.assertEqual(update(self.index, [self.root]), 0)
        self.write_report("live")
        self.assertEqual(update(self.index, [self.root]), 2)
        self.assertEqual(self.read_rows()[0], failure)

    def test_changed_report_blocks_entire_batch(self):
        self.write_report("original")
        update(self.index, [self.root])
        original = self.index.read_bytes()
        self.write_report("another", sampleRate=44100)
        self.write_report("original", sampleRate=48000)
        with self.assertRaisesRegex(ValueError, "Different evidence"):
            update(self.index, [self.root])
        self.assertEqual(self.index.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
