"""Check synthetic 4-rack probe timing and monitored contributions after drain."""
import argparse
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np


def check(directory):
    report = json.loads((directory / "result.json").read_bytes())
    case, = report["cases"]
    if (not report["success"] or report["trackCount"] != 4 or report["oversampling"] != 4
            or case["driveTimingScope"] != "embedded_drive_v2_all_intervals"
            or case["finalBufferSamples"] != 16 or not case["stageTraceComplete"]
            or not case["monitorTraceWritten"] or case["monitorDroppedMarkers"]
            or not case["jobTraceComplete"] or case["parallelFailureTraceDropped"]
            or case["deadlineTraceRows"] != case["engineDeadlineMisses"]):
        raise ValueError("Incomplete timing or monitoring evidence")

    def rows(suffix):
        with (directory / ("buffer-16" + suffix + ".csv")).open(encoding="utf-8-sig", newline="") as src:
            yield from csv.DictReader(src)

    totals = defaultdict(int)
    cabinet = defaultdict(Counter)
    ends = {}
    for row in rows("-stages"):
        key = int(row["frame"]), int(row["slot"])
        start, end = int(row["begin"]), int(row["end"])
        if start != ends.get(key, start) or end < start:
            raise ValueError(f"Broken stage interval at {key}")
        ends[key] = end
        if row["stage"].startswith("drive.") or row["stage"] == "nam.drive":
            totals[key] += end - start
        if row["stage"].startswith("cab.") or row["stage"] == "nam.cab":
            cabinet[key][row["stage"]] += end - start
    verified = 0
    split_cabs = 0
    pending = set(ends)
    for row in rows("-jobs"):
        key = int(row["frame"]), int(row["slot"])
        if key not in ends:
            continue
        if key not in pending or row["state"] not in ("2", "3"):
            raise ValueError(f"Invalid detailed job at {key}")
        pending.remove(key)
        if row["state"] == "3":
            if totals[key] <= 0 or totals[key] != int(row["drive_ticks"]):
                raise ValueError(f"Incorrect complete Drive time at {key}")
            stages = cabinet[key]
            if sum(stages.values()) != int(row["cab_ticks"]):
                raise ValueError(f"Incorrect cabinet time at {key}")
            if "cab_head_ticks" in row:
                if (stages["cab.head"] <= 0 or stages["cab.head"] != int(row["cab_head_ticks"])
                        or stages["cab.tail"] != int(row["cab_tail_ticks"])):
                    raise ValueError(f"Incorrect cabinet breakdown at {key}")
                split_cabs += 1
            verified += 1
    if pending or not verified:
        raise ValueError("Missing matching jobs or no completed detailed lanes")

    metadata = list(rows("-monitor"))
    audio = np.fromfile(directory / "buffer-16-monitor.f32", dtype="<f4").reshape(-1, 5, 2, 16)
    if not metadata or len(audio) != len(metadata) or not np.isfinite(audio).all():
        raise ValueError("Invalid capture data")
    masks = Counter()
    missing = []
    engine_markers = set()
    worker_markers = set()
    warmup = report["sampleRate"] * report["warmupSeconds"]
    prev = None
    for row, block in zip(metadata, audio):
        window, frame, mask, engine, worker = (
            int(row[k]) for k in ("window", "frame", "mask", "engine_late", "worker_late"))
        if engine not in (0, 1) or worker not in (0, 1) or frame < 0 or frame % 16:
            raise ValueError(f"Invalid flag or unaligned frame at {frame}")
        if (prev is None and window != 0) or (prev and window not in (prev[0], prev[0] + 1)):
            raise ValueError(f"Invalid window at {frame}")
        if not 0 <= mask <= 15 or (prev and (frame <= prev[1] or
                (prev[0] == window and frame != prev[1] + 16))):
            raise ValueError(f"Invalid capture order or mask at {frame}")
        masks[mask] += 1
        if engine:
            engine_markers.add(frame)
        if worker:
            worker_markers.add(frame)
        if mask != 15:
            missing.append(frame)
            for lane in range(4):
                if not mask & (1 << lane) and np.any(block[lane]):
                    raise ValueError(f"Stale missing lane {lane} at {frame}")
        prev = window, frame
    if prev[0] + 1 != case["monitorWindows"]:
        raise ValueError("Missing monitor windows")
    expected = defaultdict(set)
    for row in rows(""):
        if row["kind"] != "uniform":
            expected[row["kind"]].add(int(row["frame"]))
    if (len(expected["deadline_miss"]) != case["engineDeadlineMisses"]
            or len(expected["parallel_failure"]) != case["parallelFailureTraceRows"]
            or expected["parallel_failure"] != worker_markers
            or expected["deadline_miss"] != {frame for frame in engine_markers if frame >= warmup}):
        raise ValueError("Engine or worker trace disagrees with captured audio markers")
    peaks = np.max(np.abs(audio), axis=(0, 2, 3))
    if not all(peaks > 0) or not masks[15]:
        raise ValueError("Missing track or mix")
    return dict(verifiedDriveJobs=verified, verifiedSplitCabinets=split_cabs,
                framesBySendMask=dict(masks), peak=peaks.tolist(),
                missingSendFrames=missing, triggeredBlocks=len(worker_markers | engine_markers),
                capacityStatus=case["capacityStatus"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    print(json.dumps(check(parser.parse_args().directory), indent=2))
