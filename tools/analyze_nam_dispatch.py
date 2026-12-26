"""Account for time before the first track job in a NAM live probe with thread cycles.

Times are observed wall intervals. A long wake interval includes interruptions
of the thread issuing the signal. It cannot identify a driver or CPU cost.
"""

import argparse
import csv
import json
from bisect import bisect_left
from collections import defaultdict
from contextlib import ExitStack
from itertools import groupby, zip_longest
from math import ceil
from pathlib import Path


def intervals(row):
    """Return elapsed ticks. Claims are job slots, independent of wake order."""
    start = row["start"]
    spans = {"callback": row["end"] - start}
    if not row["published"]:
        return spans
    previous = start
    for key in ("engine_entry", "prepare_begin", "prepare_end", "dispatch",
                "publish_begin", "published", "wake0_begin", "wake0_end",
                "wake1_begin", "wake1_end", "wake2_begin", "wake2_end",
                "wakes_done", "collection", "end"):
        tick = row[key]
        if not tick and key.startswith("wake") and key != "wakes_done":
            continue  # Fewer than three helpers.
        if tick < previous:
            raise ValueError(f"Out of order {key} at frame {row['frame']}")
        previous = tick
    spans.update(
        entry=row["engine_entry"] - start,
        before_prepare=row["prepare_begin"] - row["engine_entry"],
        prepare=row["prepare_end"] - row["prepare_begin"],
        select=row["dispatch"] - row["prepare_end"],
        setup=row["publish_begin"] - row["dispatch"],
        publish=row["published"] - row["publish_begin"],
        wake_checks=row["wakes_done"] - row["published"],
        after_wakes=row["collection"] - row["wakes_done"],
        after_collection=row["end"] - row["collection"],
    )
    for i in range(3):
        if row[f"wake{i}_begin"]:
            spans[f"wake{i}"] = row[f"wake{i}_end"] - row[f"wake{i}_begin"]
    claims = [row[f"claim{i}"] for i in range(4) if row[f"claim{i}"]]
    if claims:
        # A helper may claim a job before the callback timestamps publication.
        spans["first_claim"] = min(claims) - start
        spans["dispatch_to_first"] = min(claims) - row["dispatch"]
    if row["claim0"]:
        spans["slot0"] = row["claim0"] - start
    return spans


def distribution(ticks, scale):
    ticks.sort()
    return {"count": len(ticks), **{
        name: round(ticks[ceil(len(ticks) * p) - 1] * scale, 3)
        for name, p in (("median", .5), ("p99", .99), ("max", 1))
    }}


def tail_intervals(row, tail):
    """Split collection through callback return without counting the intervals twice."""
    if tail is None or any(int(tail[k]) != row[k] for k in ("frame", "collection", "end")):
        raise ValueError(f"Tail clocks differ at frame {row['frame']}")
    if not row["collection"]:
        return {}  # No batch was collected on a quarantined callback.
    spans = {}
    previous = row["collection"]
    for field, name in (("capture_end", "capture"), ("reduction_end", "reduce_and_serial_tracks"),
                        ("master_end", "preview_and_master"), ("metering_end", "meters_and_sync"),
                        ("engine_return", "transport_and_return"), ("end", "probe_exit")):
        tick = int(tail[field])
        if tick < previous:
            raise ValueError(f"Out of order {field} at frame {row['frame']}")
        spans[name] = tick - previous
        previous = tick
    return spans


def drained_stages(source):
    """Index bounded diagnostic intervals. Cycles belong to the whole job."""
    frames = defaultdict(dict)
    for point in csv.DictReader(source):
        frame, slot = int(point["frame"]), int(point["slot"])
        start, end = int(point["begin"]), int(point["end"])
        meta = {k: int(point[k]) for k in ("state_at_collection", "cpu", "tid", "job_cycles")}
        lane = frames[frame].setdefault(slot, {**meta, "intervals": []})
        points = lane["intervals"]
        if (start > end or (points and points[-1]["end"] != start)
                or any(lane[k] != v for k, v in meta.items())):
            raise ValueError(f"Inconsistent DSP interval at frame {frame}, slot {slot}")
        points.append({"stage": point["stage"], "begin": start, "end": end})
    return frames


def verify_stages(frame, jobs, stages):
    expected = {i for i, job in enumerate(jobs) if job["state"] != "4"}
    if set(stages) != expected:
        raise ValueError(f"DSP slots differ at frame {frame}")
    for slot, lane in stages.items():
        job = jobs[slot]
        points = lane["intervals"]
        if (lane["state_at_collection"] != int(job["state"]) or points[-1]["stage"] != "job.end"
                or points[0]["begin"] < max(int(job["dispatch"]), int(job["job_start"]))
                or (job["state"] == "3" and (points[-1]["end"] > int(job["job_finish"])
                                             or lane["job_cycles"] != int(job["cycles"])
                                             or lane["cpu"] != int(job["cpu"])))):
            raise ValueError(f"DSP snapshot differs at frame {frame}, slot {slot}")


def batches(dispatch, jobs):
    """Stream the two traces in frame order, including the no-batch sentinel."""
    groups = groupby(csv.DictReader(jobs), key=lambda job: int(job["frame"]))
    previous = -1
    for record, group in zip_longest(csv.DictReader(dispatch), groups):
        if not record or not group or int(record["frame"]) != group[0]:
            raise ValueError("Dispatch and job frames differ")
        row = {k: int(v) for k, v in record.items()}
        frame = row["frame"]
        if frame <= previous:
            raise ValueError(f"Unordered or duplicate frame {frame}")
        previous = frame
        lanes = list(group[1])
        if any(int(job[k]) != row[k] for job in lanes for k in ("start", "dispatch", "collection", "end")):
            raise ValueError(f"Inconsistent callback clocks at frame {frame}")
        slots = [int(job["slot"]) for job in lanes]
        if slots == [-1] and not row["published"]:
            lanes = []
        elif slots != list(range(len(lanes))) or len(lanes) > 4:
            raise ValueError(f"Invalid job slots at frame {frame}")
        for slot, job in enumerate(lanes):
            claim = row[f"claim{slot}"]
            start, finish = int(job["job_start"]), int(job["job_finish"])
            # A running helper can publish its claim during collection.
            # A cancelled job never ran, and only done jobs have a finish.
            if ((start and not row["publish_begin"] <= claim <= start <= row["end"])
                    or (job["state"] == "3" and not 0 < start <= finish <= row["end"])
                    or (job["state"] != "3" and finish)
                    or (job["state"] == "4" and (claim or start or finish))):
                raise ValueError(f"Inconsistent job timing at frame {frame}, slot {slot}")
        yield row, lanes


def late_dsp(row, drained, scale):
    """Measure the last DSP mark independently of collection and job publication.

    job.end precedes the final cycle counter and the done store. A positive
    spill proves work continued beyond the boundary. Zero cannot prove a
    helper published its result in time. Never add overlapping lane times.
    """
    result = []
    for slot, lane in sorted(drained.items()):
        if lane["state_at_collection"] != 2:
            continue
        points = lane["intervals"]
        end = points[-1]["end"]
        slowest = max(points, key=lambda p: p["end"] - p["begin"])
        result.append({
            "slot": slot, "cpu": lane["cpu"], "tid": lane["tid"],
            "job_cycles": lane["job_cycles"] or None,
            "dsp_end_from_entry_us": round((end - row["start"]) * scale, 3),
            "past_collection_us": round(max(0, end - row["collection"]) * scale, 3),
            "past_return_us": round(max(0, end - row["end"]) * scale, 3),
            "longest_stage": slowest["stage"],
            "longest_stage_us": round((slowest["end"] - slowest["begin"]) * scale, 3),
        })
    return result


def analyze(directory, report, case):
    if not (case.get("dispatchTraceWritten") and case.get("jobTraceComplete")
            and case.get("traceWritten") and not case["parallelFailureTraceDropped"]
            and case["deadlineTraceRows"] == case["engineDeadlineMisses"]):
        raise ValueError("Missing or incomplete timing capture")
    block = case["requestedBufferSamples"]
    scale = 1e6 / case["clockTicksPerSecond"]
    half_budget = block * case["clockTicksPerSecond"] / (2 * report["sampleRate"])
    warmup = report["warmupSeconds"] * report["sampleRate"]
    failures = defaultdict(set)
    with (directory / f"buffer-{block}.csv").open(encoding="utf-8-sig", newline="") as src:
        for marker in csv.DictReader(src):
            if marker["kind"] != "uniform":
                failures[int(marker["frame"])].add(marker["kind"])
    samples = defaultdict(list)
    cycles = defaultdict(list)
    events = []
    dispatch = directory / f"buffer-{block}-dispatch.csv"
    jobs = directory / f"buffer-{block}-jobs.csv"
    with ExitStack() as stack:
        def open_csv(path):
            return stack.enter_context(path.open(encoding="utf-8-sig", newline=""))

        src, js = open_csv(dispatch), open_csv(jobs)
        tails, stages = None, {}
        if "stageTraceWritten" in case:
            if not case["stageTraceWritten"] or not case.get("stageTraceComplete"):
                raise ValueError("Missing or incomplete DSP capture")
            tails = csv.DictReader(open_csv(directory / f"buffer-{block}-tail.csv"))
            stages = drained_stages(open_csv(directory / f"buffer-{block}-stages.csv"))
        for row, lanes in batches(src, js):
            frame = row["frame"]
            spans = intervals(row)
            drained = stages.pop(frame, {})
            if tails is not None:
                spans.update(tail_intervals(row, next(tails, None)))
                if drained or (lanes and (frame == 0 or int(lanes[0]["missed"]) or spans["callback"] > 2 * half_budget)):
                    verify_stages(frame, lanes, drained)
            starts = [int(job["job_start"]) for job in lanes if int(job["job_start"])]
            if starts:
                spans["first_start"] = min(starts) - row["start"]
                spans["dispatch_to_start"] = min(starts) - row["dispatch"]
            # Don't bias the distribution with extra rows retained on exceptions.
            if frame >= warmup and frame // block % case["jobTraceStride"] == 0:
                for key, ticks in spans.items():
                    samples[key].append(ticks)
                for slot, job in enumerate(lanes):
                    if job["state"] == "3" and int(job["cycles"]) > 0:
                        cycles[slot].append(int(job["cycles"]))
            kinds = sorted(failures.pop(frame, ()))
            if not kinds and max(row["wakes_done"] - row["start"], spans.get("first_start", 0)) <= half_budget:
                continue
            events.append({
                "frame": frame, "warmup": frame < warmup, "markers": kinds,
                "start": row["start"], "cpu": row["host_cpu"], "tid": row["host_tid"],
                "signals": [i for i in range(3) if row[f"wake{i}_signalled"]],
                "claims_us": [round((row[f"claim{i}"] - row["start"]) * scale, 3)
                              if row[f"claim{i}"] else None for i in range(4)],
                "jobs": [{
                    "cpu": int(job["cpu"]), "state": int(job["state"]),
                    "cycles": int(job["cycles"]) or None,
                    "start_us": round((int(job["job_start"]) - row["start"]) * scale, 3)
                    if int(job["job_start"]) else None,
                    "duration_us": round((int(job["job_finish"]) - int(job["job_start"])) * scale, 3)
                    if int(job["job_finish"]) else None,
                } for job in lanes],
                "elapsed_us": {k: round(v * scale, 3) for k, v in spans.items()},
                "host_cycles": row.get("host_cycles") or None,
                **({"drained_stages": drained, "running_at_collection": late_dsp(row, drained, scale)}
                   if drained else {}),
            })
        if stages or (tails is not None and next(tails, None) is not None):
            raise ValueError("Unmatched DSP or tail rows")
    if failures:
        raise ValueError(f"No dispatch row for frame {min(failures)}")
    # Compare charged cycles within a slot. They are not a clock and cannot
    # measure an interrupt duration or identify what interrupted a thread.
    for values in cycles.values():
        values.sort()
    for event in events:
        for slot, job in enumerate(event["jobs"]):
            if job["cycles"] and cycles.get(slot):
                rank = bisect_left(cycles[slot], job["cycles"])
                job["percent_with_fewer_cycles"] = round(100 * rank / len(cycles[slot]), 2)
    return {"block": block, "uniform_us": {k: distribution(v, scale) for k, v in samples.items()},
            "uniform_finished_jobs_with_cycles": {slot: len(v) for slot, v in cycles.items()},
            "events": events}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Folder containing result.json and probe CSVs")
    args = parser.parse_args()
    report = json.loads((args.directory / "result.json").read_text(encoding="utf-8-sig"))
    if report["trackCount"] > 4:
        parser.error("Only the first four claims are captured. Use at most four tracks.")
    print(json.dumps([analyze(args.directory, report, case) for case in report["cases"]], indent=2))


if __name__ == "__main__":
    main()
