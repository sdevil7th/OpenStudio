import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("review", Path(__file__).with_name("analyze-low-latency-review.py"))
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


class ReviewTests(unittest.TestCase):
    def report(self, **changes):
        executor = dict(deadlineMisses=0, quarantinedBlocks=0, cancelledJobs=0, rejectedTrackJobs=0)
        executor.update(changes)
        row = dict(sampleRate=48000, blockSize=16, tracks=4, workers=3, unbalanced=False,
                   budgetUs=333.3, p50Us=2, p99Us=3, maximumUs=4, callbackDeadlineMisses=0, warmupCallbackDeadlineMisses=0, executor=executor)
        return dict(overallPass=True, scenarios=[row])

    def test_quarantine_invalidates_apparent_headroom(self):
        result = review.summarize(self.report(quarantinedBlocks=100))
        self.assertEqual(result["signalContracts"], "pass")
        self.assertEqual(result["completeWorkDeadlineGate"], "fail")
        self.assertEqual(result["cases"][0]["headroomInference"], "invalid_skipped_or_late_work")

    def test_every_incomplete_work_counter_fails_gate(self):
        for key in ("deadlineMisses", "cancelledJobs", "rejectedTrackJobs", "rejectedBatches"):
            self.assertEqual(review.summarize(self.report(**{key: 1}))["completeWorkDeadlineGate"], "fail")

    def test_full_callback_deadline_overrun_fails_gate(self):
        report = self.report()
        report["scenarios"][0]["callbackDeadlineMisses"] = 1
        self.assertEqual(review.summarize(report)["completeWorkDeadlineGate"], "fail")

    def test_complete_cases_still_do_not_assert_hardware(self):
        result = review.summarize(self.report())
        self.assertEqual(result["completeWorkDeadlineGate"], "pass")
        self.assertEqual(result["hardwareAndListening"], "not_asserted")

    def test_cold_callback_failure_cannot_hide_behind_warm_percentiles(self):
        report = self.report()
        report["scenarios"][0]["warmupCallbackDeadlineMisses"] = 1
        self.assertEqual(review.summarize(report)["completeWorkDeadlineGate"], "fail")

    def test_legacy_reports_cannot_assert_cold_deadlines(self):
        report = self.report()
        del report["scenarios"][0]["warmupCallbackDeadlineMisses"]
        self.assertEqual(review.summarize(report)["completeWorkDeadlineGate"], "not_asserted")

    def test_instrumented_traces_cannot_qualify_deadlines(self):
        report = self.report()
        report["jobTimingCapture"] = True
        with self.assertRaisesRegex(ValueError, "Instrumented"):
            review.summarize(report)

    def test_instrumented_build_cannot_qualify_without_job_tracing(self):
        report = self.report()
        report["callbackDiagnosticsBuild"] = True
        with self.assertRaisesRegex(ValueError, "instrumentation"):
            review.summarize(report)

    def test_empty_or_failed_contracts_cannot_pass(self):
        for changes in ({"scenarios": []}, {"overallPass": False}):
            report = self.report()
            report.update(changes)
            self.assertEqual(review.summarize(report)["completeWorkDeadlineGate"], "fail")
        report = self.report()
        report["scenarios"][0]["finiteAndBounded"] = False
        self.assertEqual(review.summarize(report)["completeWorkDeadlineGate"], "fail")


if __name__ == "__main__":
    unittest.main()
