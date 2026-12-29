"""Add native NAM live-probe reports to the monitoring history CSV.

Run against named evidence directories, not a project or an entire drive.
Only the report's scalar diagnostics and content hashes belong in the index.
"""

import argparse
import csv
import hashlib
import json
from pathlib import Path


REPORT = """buildConfiguration sampleRate oversampling trackCount measurementSeconds
warmupSeconds workload backingTracks editorLoadRequested recordingRequested
allRacksPad disablePad disableReverb probeTrackFaderDb guitarOutputTrimDeltaDb
threadCyclesRequested requestedWorkerCount inputFixtureVersion""".split()
CASE = """requestedBufferSamples finalSampleRate finalBufferSamples settingsAccepted
measuredBlocks processingIntegrity capacityStatus meanMicroseconds p99Microseconds
maximumMicroseconds engineDeadlineMisses hostCapacityStatus driverXRuns
deviceCapacityStatus""".split()
WORKERS = """workers workerSpinMicroseconds recoveryGraceMicroseconds addedBufferingSamples
asioCallbackCpu asioPlacedHelpers asioFlexibleHelpers""".split()
DELTAS = """quarantinedBlocks cancelledJobs rejectedBatches rejectedTrackJobs""".split()
FIELDS = ["run", "case", "reportSuccess", *REPORT, "presetHashes", *CASE,
          "workerMisses", "hostOverruns", *DELTAS, *WORKERS, "recordingStatus",
          "executableSha256", "reportSha256"]


def rows(path, run):
    data = path.read_bytes()
    report = json.loads(data.decode("utf-8-sig"))
    # Offline NAM and other harnesses also write result.json.
    if not isinstance(report, dict) or not {"driver", "presets", "timingScope"} <= report.keys():
        return
    base = {key: report.get(key) for key in REPORT}
    base.update(run=run, reportSuccess=report["success"],
                presetHashes=" ".join(sorted({p["sha256"][:12] for p in report["presets"]})),
                executableSha256=report.get("executableSha256"),
                reportSha256=hashlib.sha256(data).hexdigest())
    # Preserve setup failures without inventing a measured case or a zero count.
    if not report["cases"]:
        yield base
    for number, case in enumerate(report["cases"], 1):
        workers = case.get("workerDiagnostics", {})
        deltas = case.get("workerCaseDeltas", {})
        recording = case.get("recording")
        row = dict(base, case=number)
        row.update({key: case.get(key) for key in CASE})
        row.update({key: workers.get(key) for key in WORKERS})
        row.update({key: deltas.get(key) for key in DELTAS})
        row.update(workerMisses=deltas.get("deadlineMisses"),
                   hostOverruns=case.get("engineDiagnostics", {}).get("audioHostXRunCount"),
                   recordingStatus=recording.get("status") if isinstance(recording, dict) else recording)
        yield row


def update(index, roots):
    # Validate the complete batch before appending. A changed report needs a
    # distinct run directory so it cannot silently replace a previous failure.
    known = {}
    if index.exists():
        with index.open(encoding="utf-8", newline="") as stream:
            reader = csv.DictReader(stream)
            if reader.fieldnames != FIELDS:
                raise ValueError(f"Unexpected columns in {index}")
            for row in reader:
                digest = row["reportSha256"]
                if not digest or known.setdefault(row["run"], digest) != digest:
                    raise ValueError(f"Missing or inconsistent report hash in {index}")
    seen = set(known.values())
    additions = []
    for root in roots:
        if not root.is_dir():
            raise ValueError(f"Missing evidence directory {root}")
        for path in sorted(root.rglob("result.json")):
            run = path.parent.relative_to(root.parent).as_posix()
            batch = list(rows(path, run))
            if not batch:
                continue
            digest = batch[0]["reportSha256"]
            if known.setdefault(run, digest) != digest:
                raise ValueError(f"Different evidence already indexed for {run}")
            if digest in seen:
                continue
            seen.add(digest)
            additions.extend(batch)
    if additions:
        new = not index.exists()
        with index.open("x" if new else "a", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
            if new:
                writer.writeheader()
            writer.writerows(additions)
    return len(additions)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roots", type=Path, nargs="+", help="Evidence folders containing run directories")
    parser.add_argument("--index", type=Path, default=Path("docs/nam-monitoring-runs.csv"))
    args = parser.parse_args()
    print(f"Added {update(args.index, args.roots)} rows to {args.index}")


if __name__ == "__main__":
    main()
