"""Audit the four-rack, 48 kHz / 16-frame loaded synthetic monitoring test.

The transport can finish successfully after missing an audio deadline. Reconcile
the native counters with the frame log and every rack before reporting capacity.
This reads local evidence only. It never opens a device or loads preset paths.
"""
import argparse
import csv
import json
import math
from pathlib import Path
from xml.etree import ElementTree


BLOCK = 16
RATE = 48000
TRACKS = 4
MIN_SECONDS = 1800


def read_markers(rows, case, warmup):
    markers = {"deadline_miss": set(), "parallel_failure": set()}
    stride = case["uniformTraceStride"]
    uniform = 0
    if stride < 1:
        raise ValueError("Invalid uniform trace stride")
    for row in rows:
        kind = row["kind"]
        frame = int(row["frame"])
        if frame % BLOCK or not 0 <= frame < case["processedFrames"] or int(row["samples"]) != BLOCK:
            raise ValueError(f"Invalid trace position at frame {frame}")
        if kind == "uniform":
            if frame != warmup + uniform * stride * BLOCK:
                raise ValueError(f"Unexpected uniform trace position at frame {frame}")
            uniform += 1
            continue
        if kind not in markers or frame in markers[kind]:
            raise ValueError(f"Invalid {kind} marker at frame {frame}")
        markers[kind].add(frame)
    engine, parallel = markers["deadline_miss"], markers["parallel_failure"]
    startup = {frame for frame in parallel if frame < warmup}
    if (uniform != case["uniformTraceRows"] or uniform != (case["measuredBlocks"] + stride - 1) // stride
            or any(frame < warmup for frame in engine)
            or case["parallelFailureTraceDropped"]
            or len(engine) != case["engineDeadlineMisses"]
            or len(engine) != case["deadlineTraceRows"]
            or len(parallel) != case["parallelFailureTraceRows"]
            or len(startup) != case["parallelFailureWarmupBlocks"]
            or len(parallel & engine) != case["parallelFailureDeadlineOverlap"]):
        raise ValueError("Incomplete or conflicting deadline and parallel traces")
    return len((engine | parallel) - startup), len(startup)


def check(report, rows):
    case, = report["cases"]
    workers = case["workerCaseDeltas"]
    config = case["workerDiagnostics"]
    engine = case["engineDiagnostics"]
    warmup = RATE * report["warmupSeconds"]
    measured = RATE * report["measurementSeconds"]
    if not (report["success"] and report["workload"] == "loaded_nam"
            and report["trackCount"] == report["backingTracks"] == TRACKS
            and report["inputFixtureVersion"] == 2 and report["oversampling"] == 4
            and report["sampleRate"] == case["finalSampleRate"] == RATE
            and case["requestedBufferSamples"] == case["finalBufferSamples"] == BLOCK
            and report["recordingRequested"] and report["editorLoadRequested"]
            and report["allRacksPad"] and not report["disablePad"] and not report["disableReverb"]
            and report["probeTrackFaderDb"] == -12 and report["guitarOutputTrimDeltaDb"] == -3
            and case["editorControlWrites"] > 0 and case["meterPolls"] > 0
            and case["settingsAccepted"] and case["processingIntegrity"] == "pass"
            and case["deviceStarts"] == 1 and not case["deviceStoppedEarly"] and not case["driverError"]
            and case["workerConfigurationVerified"] and case["traceWritten"]
            and config["addedBufferingSamples"] == config["recoveryGraceMicroseconds"] == 0
            and report["warmupSeconds"] == 2 and measured > 0
            and case["measuredFrames"] == case["measuredBlocks"] * BLOCK == measured
            and case["processedFrames"] == warmup + measured):
        raise ValueError("Incomplete run or different workload")

    measured_markers, startup = read_markers(rows, case, warmup)
    expected = case["processedFrames"] // BLOCK
    racks = case["rackDiagnostics"]
    if len(racks) != TRACKS or len(case["stateReadbacks"]) != TRACKS:
        raise ValueError("Missing rack diagnostics or state")
    for rack, state in zip(racks, case["stateReadbacks"]):
        settings = ElementTree.fromstring(state).attrib
        enabled = ("precisionDriveEnabled", "ampEnabled", "cabEnabled", "reverbEnabled", "reverbPad")
        if not (all(float(settings[key]) == 1 for key in enabled) and float(settings["reverbMix"]) > 0
                and rack["embeddedDriveActiveOversamplingFactor"] == 4
                and rack["reverbPadApplied"] and 0 < rack["reverbPadReturnPeakLinear"] < math.inf):
            raise ValueError("Missing active 4x Drive, amp, cabinet, Reverb or Pad")
    deficits = [expected - rack["processedBlockCount"] for rack in racks]
    faults = ("modelProcessFailCount", "oversizeBypassCount", "realtimeSafetyBypassCount",
              "rackOutputEmergencyMuteTripCount", "modelSnapshotLockMissCount")
    recording = case["recording"]
    files = recording["files"]
    raw_ok = (recording["status"] == "pass" and len(files) == TRACKS
              and len({item["trackId"] for item in files}) == TRACKS
              and all(item["status"] == "pass"
                      and item["frames"] == item["expectedFrames"] == case["processedFrames"]
                      and 0 <= item["maximumRawInputDifference"] <= item["rawInputTolerance"]
                      for item in files))

    host, driver = engine["audioHostXRunCount"], case["driverXRuns"]
    problems = []
    if measured_markers or startup:
        problems.append("late or failed frames")
    if any(deficits) or any(rack[key] for rack in racks for key in faults):
        problems.append("rack count, bypass or processing fault")
    if (workers["batches"] != expected or workers["completedBatches"] != expected
            or workers["parallelTrackBlocks"] != expected
            or workers["callbackJobs"] + workers["workerJobs"] != TRACKS * expected
            or any(workers[key] for key in ("deadlineMisses", "cancelledJobs", "quarantinedBlocks",
                                            "rejectedTrackJobs", "rejectedBatches", "completedLateBatches"))):
        problems.append("incomplete or late worker batch")
    if host > 0 or driver > 0:
        problems.append("host or driver overrun")
    if not raw_ok or engine["recordingWriteLockMissCount"] or engine["playbackReadAheadUnderrunCount"]:
        problems.append("recording or backing playback")
    if case["allZeroOutputBlocks"] or case["nonFiniteOutputSamples"] or case["outputSamplesAtOrAboveFullScale"]:
        problems.append("invalid or clipped synthetic mix")
    if case["capacityStatus"] == "fail":
        problems.append("native capacity failure")

    status = "fail" if problems else "pass"
    if not problems and (case["capacityStatus"] != "pass" or host < 0
                         or case["workerCapacityStatus"] != "pass" or case["hostCapacityStatus"] != "pass"):
        status = "not_asserted"
    timed = report["threadCyclesRequested"] or report["jobTimingRequested"]
    sustained = status if report["measurementSeconds"] >= MIN_SECONDS and not timed else "not_asserted"
    return dict(system=report["audioSystem"], build=report["buildConfiguration"],
                seconds=report["measurementSeconds"], measuredBlocks=case["measuredBlocks"],
                engine=case["engineDeadlineMisses"], worker=workers["deadlineMisses"], host=host,
                driver=driver if driver >= 0 else "not_asserted", measuredMarkedFrames=measured_markers,
                warmupParallelFrames=startup, missingCalls=deficits, recording="pass" if raw_ok else "fail",
                problems=problems, syntheticCapacity=status, sustainedSyntheticCapacity=sustained,
                listening="not_asserted")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", nargs="+", type=Path, help="Probe directories with result.json and buffer-16.csv")
    args = parser.parse_args()
    failed = False
    for path in args.runs:
        try:
            report = json.loads((path / "result.json").read_bytes())
            with (path / "buffer-16.csv").open(encoding="utf-8-sig", newline="") as stream:
                summary = check(report, csv.DictReader(stream))
        except (OSError, ValueError, KeyError, TypeError, csv.Error, ElementTree.ParseError) as error:
            summary = dict(sustainedSyntheticCapacity="not_asserted", error=str(error))
        print(json.dumps({"run": str(path), **summary}))
        failed |= summary["sustainedSyntheticCapacity"] != "pass"
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
