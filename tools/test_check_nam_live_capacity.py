"""Synthetic fixtures for the sustained monitoring acceptance check."""
import unittest

if __package__:
    from .check_nam_live_capacity import check
else:
    from check_nam_live_capacity import check


class CapacityTest(unittest.TestCase):
    def setUp(self):
        seconds = 1800
        frames = 48000 * (seconds + 2)
        blocks = frames // 16
        files = [dict(trackId=i, frames=frames, expectedFrames=frames, status="pass",
                      maximumRawInputDifference=0, rawInputTolerance=0.0001) for i in range(4)]
        racks = [dict(embeddedDriveActiveOversamplingFactor=4, reverbPadApplied=True,
                      reverbPadReturnPeakLinear=0.01, processedBlockCount=blocks, modelProcessFailCount=0,
                      oversizeBypassCount=0, realtimeSafetyBypassCount=0, rackOutputEmergencyMuteTripCount=0,
                      modelSnapshotLockMissCount=0) for _ in files]
        workers = dict(batches=blocks, completedBatches=blocks, parallelTrackBlocks=blocks, callbackJobs=blocks,
                       workerJobs=3*blocks, deadlineMisses=0, cancelledJobs=0, quarantinedBlocks=0,
                       rejectedTrackJobs=0, rejectedBatches=0, completedLateBatches=0)
        state = ('<OpenStudioNAMRack precisionDriveEnabled="1" ampEnabled="1" cabEnabled="1" '
                 'reverbEnabled="1" reverbPad="1" reverbMix="0.5"/>')
        self.case = dict(
            workerCaseDeltas=workers, workerDiagnostics=dict(addedBufferingSamples=0, recoveryGraceMicroseconds=0),
            engineDiagnostics=dict(audioHostXRunCount=0, recordingWriteLockMissCount=0, playbackReadAheadUnderrunCount=0),
            finalSampleRate=48000, requestedBufferSamples=16, finalBufferSamples=16, meterPolls=100,
            editorControlWrites=100, settingsAccepted=True, processingIntegrity="pass", deviceStarts=1,
            deviceStoppedEarly=False, driverError=False, workerConfigurationVerified=True, traceWritten=True,
            measuredFrames=frames-96000, processedFrames=frames, measuredBlocks=blocks-6000,
            rackDiagnostics=racks, stateReadbacks=[state]*4, recording=dict(status="pass", files=files),
            driverXRuns=-1, allZeroOutputBlocks=0, nonFiniteOutputSamples=0, outputSamplesAtOrAboveFullScale=0,
            capacityStatus="pass", workerCapacityStatus="pass", hostCapacityStatus="pass",
            uniformTraceRows=1, uniformTraceStride=blocks, parallelFailureTraceDropped=0,
            engineDeadlineMisses=0, deadlineTraceRows=0, parallelFailureTraceRows=0,
            parallelFailureWarmupBlocks=0, parallelFailureDeadlineOverlap=0)
        self.report = dict(success=True, audioSystem="ASIO", buildConfiguration="Debug", cases=[self.case],
                           sampleRate=48000, warmupSeconds=2, measurementSeconds=seconds, workload="loaded_nam",
                           trackCount=4, backingTracks=4, inputFixtureVersion=2, oversampling=4, recordingRequested=True,
                           editorLoadRequested=True, allRacksPad=True, disablePad=False, disableReverb=False,
                           probeTrackFaderDb=-12, guitarOutputTrimDeltaDb=-3, threadCyclesRequested=False,
                           jobTimingRequested=False)
        self.rows = [dict(kind="uniform", frame="96000", samples="16")]

    def test_unsupported_driver_and_listening_remain_unknown(self):
        result = check(self.report, self.rows)
        self.assertEqual(result["sustainedSyntheticCapacity"], "pass")
        self.assertEqual(result["driver"], "not_asserted")
        self.assertEqual(result["listening"], "not_asserted")

    def test_instrumented_run_is_not_sustained_proof(self):
        self.report["jobTimingRequested"] = True
        self.assertEqual(check(self.report, self.rows)["sustainedSyntheticCapacity"], "not_asserted")

    def test_host_only_overrun(self):
        self.case["engineDiagnostics"]["audioHostXRunCount"] = 1
        self.assertEqual(check(self.report, self.rows)["syntheticCapacity"], "fail")

    def test_missing_rack_work_with_nominal_pass(self):
        self.case["rackDiagnostics"][3]["processedBlockCount"] -= 1
        result = check(self.report, self.rows)
        self.assertEqual(result["syntheticCapacity"], "fail")
        self.assertEqual(result["missingCalls"], [0, 0, 0, 1])

    def test_duplicates_and_missing_rows(self):
        for rows in [[], self.rows * 2]:
            with self.assertRaises(ValueError):
                check(self.report, rows)

    def test_marks_overlap_and_warmup(self):
        self.case.update(parallelFailureTraceRows=2, parallelFailureWarmupBlocks=1,
                         parallelFailureDeadlineOverlap=1, engineDeadlineMisses=1, deadlineTraceRows=1)
        self.rows.extend([dict(frame=str(frame), kind=kind, samples="16") for frame, kind in
                          [(0, "parallel_failure"), (96016, "parallel_failure"), (96016, "deadline_miss")]])
        result = check(self.report, self.rows)
        self.assertEqual(result["measuredMarkedFrames"], 1)
        self.assertEqual(result["warmupParallelFrames"], 1)
        self.assertEqual(result["syntheticCapacity"], "fail")

    def test_inactive_pad_or_wrong_oversampling(self):
        for field, value in [("reverbPadApplied", False), ("embeddedDriveActiveOversamplingFactor", 2)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.case["rackDiagnostics"][0][field] = value
                try:
                    check(self.report, self.rows)
                finally:
                    self.case["rackDiagnostics"][0] = self.case["rackDiagnostics"][1].copy()

    def test_recording_is_checked_per_input(self):
        self.case["recording"]["files"][2]["maximumRawInputDifference"] = 0.2
        result = check(self.report, self.rows)
        self.assertEqual(result["recording"], "fail")
        self.assertEqual(result["syntheticCapacity"], "fail")


if __name__ == "__main__":
    unittest.main()
