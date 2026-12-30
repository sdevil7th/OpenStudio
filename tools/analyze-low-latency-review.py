"""Summarize device-free diagnostics without treating skipped DSP as headroom."""
import argparse
import json
from pathlib import Path


def summarize(report):
    if report.get("jobTimingCapture", False):
        raise ValueError("Instrumented job traces are diagnostic evidence, not a deadline qualification matrix")
    if report.get("callbackDiagnosticsBuild", False):
        raise ValueError("Callback instrumentation must be disabled for a deadline qualification matrix")
    cases = []
    for row in report["scenarios"]:
        executor = row["executor"]
        callback_misses = row["callbackDeadlineMisses"]
        warmup_misses = row.get("warmupCallbackDeadlineMisses")
        executor_misses = executor["deadlineMisses"]
        quarantine = executor["quarantinedBlocks"]
        cancelled = executor["cancelledJobs"]
        rejected = executor["rejectedTrackJobs"]
        rejected_batches = executor.get("rejectedBatches", 0)
        complete = row.get("finiteAndBounded", True) and not any((callback_misses, warmup_misses, executor_misses, quarantine, cancelled, rejected, rejected_batches))
        gate = "fail" if not complete else "not_asserted" if warmup_misses is None else "pass"
        cases.append({
            **{key: row[key] for key in ("sampleRate", "blockSize", "tracks", "workers", "unbalanced", "budgetUs", "p50Us", "p99Us", "maximumUs")},
            "completeWorkDeadlineGate": gate,
            "callbackDeadlineMisses": callback_misses, "executorDeadlineMisses": executor_misses,
            "warmupCallbackDeadlineMisses": warmup_misses,
            "quarantinedCallbacks": quarantine, "cancelledJobs": cancelled, "rejectedTrackJobs": rejected,
            "rejectedBatches": rejected_batches,
            "headroomInference": "diagnostic_only" if complete else "invalid_skipped_or_late_work",
        })
    return {
        "signalContracts": "pass" if report["overallPass"] else "fail",
        "completeWorkDeadlineGate": "fail" if not report["overallPass"] or not cases or any(c["completeWorkDeadlineGate"] == "fail" for c in cases)
            else "not_asserted" if any(c["completeWorkDeadlineGate"] == "not_asserted" for c in cases) else "pass",
        "timing": "diagnostic_only", "hardwareAndListening": "not_asserted",
        "counterScope": "Percentiles exclude 32 warmups; the gate includes their separately counted callback misses and all executor/quarantine counters. Older reports without cold callback evidence cannot pass. Unpaced execution is not a hardware audio clock.",
        "cases": cases,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reports", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = {str(path): summarize(json.loads(path.read_text(encoding="utf-8-sig"))) for path in args.reports}
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
