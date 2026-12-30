import csv
import io
import tempfile
import unittest
from pathlib import Path

from tools.analyze_nam_dispatch import (
    analyze, batches, drained_stages, intervals, late_dsp, tail_intervals, verify_stages,
)


def batch(frame):
    return dict(frame=frame, start=1000, engine_entry=1002, prepare_begin=1010,
                prepare_end=1020, dispatch=1023, publish_begin=1024, published=1027,
                wake0_begin=1028, wake0_end=1034, wake0_signalled=1,
                wake1_begin=1035, wake1_end=1038, wake1_signalled=0,
                wake2_begin=1039, wake2_end=1040, wake2_signalled=1, wakes_done=1041,
                claim0=1042, claim1=1033, claim2=1025, claim3=1049,
                host_cpu=16, host_tid=11, collection=1500, end=1600)


class DispatchTest(unittest.TestCase):
    def test_tail_accounts_for_the_whole_return_interval(self):
        row = batch(16)
        tail = dict(frame=16, collection=1500, capture_end=1510, reduction_end=1520,
                    master_end=1530, metering_end=1540, engine_return=1590, end=1600)
        spans = tail_intervals(row, tail)
        self.assertEqual(sum(spans.values()), 100)
        self.assertEqual(spans["transport_and_return"], 50)
        for change in (dict(frame=0), dict(collection=1400), dict(master_end=1519)):
            with self.assertRaises(ValueError):
                tail_intervals(row, dict(tail, **change))
        self.assertEqual(tail_intervals(dict(row, collection=0), dict(tail, collection=0)), {})

    def test_drain_keeps_late_cycles_separate_from_deadline_snapshot(self):
        header = "frame,slot,state_at_collection,cpu,tid,job_cycles,stage,begin,end\n"
        data = "16,0,2,20,13,33100,nam.cab,1201,1690\n16,0,2,20,13,33100,job.end,1690,1700\n"
        jobs = [dict(state="2", job_start=1200, dispatch=1023, job_finish=0, cycles=0), dict(state="4")]
        stages = drained_stages(io.StringIO(header + data))[16]
        verify_stages(16, jobs, stages)
        self.assertEqual(stages[0]["job_cycles"], 33100)
        self.assertEqual(late_dsp(batch(16), stages, .1), [{
            "slot": 0, "cpu": 20, "tid": 13, "job_cycles": 33100,
            "dsp_end_from_entry_us": 70.0, "past_collection_us": 20.0, "past_return_us": 10.0,
            "longest_stage": "nam.cab", "longest_stage_us": 48.9,
        }])
        self.assertEqual(late_dsp(dict(batch(16), end=1750), stages, .1)[0]["past_return_us"], 0)
        self.assertEqual(late_dsp(batch(16), {0: dict(stages[0], state_at_collection=3)}, .1), [])
        self.assertEqual(jobs[0]["job_finish"], 0)
        with self.assertRaisesRegex(ValueError, "slots"):
            verify_stages(16, jobs, {})
        with self.assertRaisesRegex(ValueError, "snapshot"):
            verify_stages(16, [dict(jobs[0], state="3", cpu=20)], stages)
        for broken in (data.replace("1690,1700", "1691,1700"), data.replace("33100,job", "33101,job")):
            with self.assertRaisesRegex(ValueError, "interval"):
                drained_stages(io.StringIO(header + broken))

    def test_capture_does_not_join_different_frames(self):
        with self.assertRaisesRegex(ValueError, "frames differ"):
            list(batches(io.StringIO("frame\n0\n"), io.StringIO("frame\n16\n")))

    def test_overlapping_helper_claim(self):
        times = intervals(batch(16))
        self.assertEqual(times["dispatch_to_first"], 2)
        self.assertEqual(times["first_claim"], 25)
        self.assertEqual(times["wake_checks"], 14)
        self.assertEqual(times["slot0"], 42)

    def test_no_claim_or_missing_batch(self):
        row = dict(batch(16), claim0=0, claim1=0, claim2=0, claim3=0)
        self.assertNotIn("first_claim", intervals(row))
        self.assertEqual(intervals(dict(row, published=0)), {"callback": 600})
        with self.assertRaisesRegex(ValueError, "wake0_end"):
            intervals(dict(row, wake0_end=1026))

    def test_markers_share_frame_and_do_not_skew_uniform_sample(self):
        report = dict(sampleRate=48000, warmupSeconds=1)
        case = dict(requestedBufferSamples=16, clockTicksPerSecond=10000000,
                    jobTraceStride=2, dispatchTraceWritten=True, jobTraceComplete=True,
                    traceWritten=True, parallelFailureTraceDropped=0,
                    deadlineTraceRows=1, engineDeadlineMisses=1)
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            (base / "buffer-16.csv").write_text(
                "frame,kind\n0,parallel_failure\n48000,uniform\n48016,parallel_failure\n48016,deadline_miss\n")
            rows = [batch(0), batch(48000), dict(batch(48016), end=5400)]
            with (base / "buffer-16-dispatch.csv").open("w", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=batch(0))
                writer.writeheader()
                writer.writerows(rows)
            with (base / "buffer-16-jobs.csv").open("w", newline="") as f:
                writer = csv.writer(f)
                writer.writerow("frame start dispatch collection end slot state job_start job_finish cpu cycles".split())
                for row in rows:
                    for slot in range(4):
                        writer.writerow([row["frame"], 1000, 1023, 1500, row["end"], slot, 3,
                                         row[f"claim{slot}"] + 4, 1250, 16 + slot * 2,
                                         row["frame"] if slot != 3 else 0])
            result = analyze(base, report, case)
            self.assertEqual(result["uniform_us"]["callback"]["count"], 1)
            self.assertEqual(result["uniform_us"]["callback"]["max"], 60)
            warm, measured = result["events"]
            self.assertTrue(warm["warmup"])
            self.assertFalse(measured["warmup"])
            self.assertEqual(measured["markers"], ["deadline_miss", "parallel_failure"])
            self.assertEqual(measured["elapsed_us"]["callback"], 440)
            self.assertEqual(measured["elapsed_us"]["first_start"], 2.9)
            self.assertEqual(measured["elapsed_us"]["dispatch_to_start"], .6)
            self.assertEqual(measured["jobs"][0]["percent_with_fewer_cycles"], 100)
            self.assertNotIn("percent_with_fewer_cycles", measured["jobs"][3])
            self.assertEqual(measured["signals"], [0, 2])
            with self.assertRaisesRegex(ValueError, "incomplete"):
                analyze(base, report, dict(case, jobTraceComplete=False))
            with (base / "buffer-16.csv").open("a") as f:
                f.write("48032,parallel_failure\n")
            with self.assertRaisesRegex(ValueError, "48032"):
                analyze(base, report, case)
