"""Small synthetic fixtures for the post-drain NAM trace checker."""
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np

from tools.check_nam_monitor_capture import check


class MonitorTraceTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.case = dict(driveTimingScope="embedded_drive_v2_all_intervals", finalBufferSamples=16,
                         stageTraceComplete=True, jobTraceComplete=True, monitorTraceWritten=True, monitorWindows=1,
                         monitorDroppedMarkers=0, parallelFailureTraceDropped=0, deadlineTraceRows=1,
                         engineDeadlineMisses=1, parallelFailureTraceRows=2, capacityStatus="fail")
        self.report = dict(success=True, trackCount=4, oversampling=4, sampleRate=48000,
                           warmupSeconds=0, cases=[self.case])
        self.csv("-stages", "frame,slot,stage,begin,end\n"
                 "16,0,drive.cell,1,6\n16,0,nam.drive,6,7\n16,0,cab.setup,7,8\n"
                 "16,0,cab.tail,8,11\n16,0,cab.head,11,13\n16,0,nam.cab,13,15\n")
        self.csv("-jobs", "frame,slot,state,drive_ticks,cab_ticks,cab_head_ticks,cab_tail_ticks\n"
                 "16,0,3,6,8,2,3\n")
        self.csv("", "kind,frame\ndeadline_miss,16\nparallel_failure,16\nparallel_failure,32\n")
        self.csv("-monitor", "window,frame,mask,engine_late,worker_late\n"
                 "0,0,15,0,0\n0,16,13,1,1\n0,32,13,0,1\n0,48,15,0,0\n")
        self.audio = np.ones((4, 5, 2, 16), dtype="<f4")
        self.audio[1:3, 1] = 0

    def csv(self, suffix, text):
        (self.path / f"buffer-16{suffix}.csv").write_text(text, encoding="utf-8")

    def review(self):
        (self.path / "result.json").write_text(json.dumps(self.report), encoding="utf-8")
        self.audio.tofile(self.path / "buffer-16-monitor.f32")
        return check(self.path)

    def test_partial_and_recovered_blocks_preserve_capacity_failure(self):
        result = self.review()
        self.assertEqual(result["missingSendFrames"], [16, 32])
        self.assertEqual(result["triggeredBlocks"], 2)
        self.assertEqual(result["capacityStatus"], "fail")
        self.assertEqual(result["verifiedSplitCabinets"], 1)

    def test_stale_partial_lane(self):
        self.audio[2, 1, 1, 15] = 0.125
        with self.assertRaisesRegex(ValueError, "Stale"):
            self.review()

    def test_wrong_failure_type(self):
        self.csv("", "kind,frame\ndeadline_miss,32\nparallel_failure,16\nparallel_failure,32\n")
        with self.assertRaisesRegex(ValueError, "disagrees"):
            self.review()

    def test_stage_undercount(self):
        for wrong in ("1,8,2,3", "6,5,2,3", "6,8,2,1"):
            self.csv("-jobs", "frame,slot,state,drive_ticks,cab_ticks,cab_head_ticks,cab_tail_ticks\n"
                     f"16,0,3,{wrong}\n")
            with self.subTest(wrong=wrong), self.assertRaisesRegex(ValueError, "Incorrect"):
                self.review()

    def test_incomplete_capture(self):
        self.case["monitorDroppedMarkers"] = 1
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            self.review()

    def test_missing_window(self):
        self.case["monitorWindows"] = 2
        with self.assertRaisesRegex(ValueError, "Missing monitor"):
            self.review()

    def test_orphan_stage(self):
        with (self.path / "buffer-16-stages.csv").open("a", encoding="utf-8") as stream:
            stream.write("16,1,drive.cell,1,3\n")
        with self.assertRaisesRegex(ValueError, "Missing matching"):
            self.review()


if __name__ == "__main__":
    unittest.main()
