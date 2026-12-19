"""Compare JPEGs actually displayed by Konva to independently frame-indexed source decodes."""
import argparse
from bisect import bisect_left, bisect_right
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageChops


def compare_tours(review, report, baseline, identity):
    previous = json.loads((baseline / "qualification.json").read_text("utf8"))
    if previous["sourceSha256"] != identity["sourceSha256"]:
        raise ValueError("The original and candidate tours use different source material")
    if not all(row["sameJpegBytes"] and row["exactPixels"] for row in identity["frames"]):
        raise ValueError("Candidate endpoint differs from the ordinal reference")
    for row in identity["frames"]:
        name = str(row["frame"]) + ".jpg"
        if (baseline / "visible-endpoints" / name).read_bytes() != (review / "visible-endpoints" / row["observations"][0]).read_bytes():
            raise ValueError(f"Different rendered JPEG at the same baseline endpoint: {name}")
    requests = report["requests"]
    cancelled = set(requests["cancels"])
    successful = []
    superseded = 0
    for item in requests["calls"]:
        if item.get("success") is True:
            successful.append(item)
            continue
        reason = item.get("error")
        stale = reason == "Error: The project activation changed; its old native reply was retired."
        if not ((stale and item["generationAtEnd"] > item["generation"])
                or (item.get("id") in cancelled and (stale or reason in ("Video thumbnail request retired.", "Production task cancelled.")))):
            raise ValueError(f"Unexpected native failure: {item}")
        superseded += 1
    # Evaluate the retained raw transactions above; an earlier collector treated
    # a concurrently cancelled request whose reply crossed activation as failed.
    for check in report["checks"]:
        if not check["pass"] and check["name"] != "thumbnail requests succeed or explicitly retire on project replacement":
            raise ValueError(f"Unresolved packaged failure: {check['name']}")
    if report["errors"]:
        raise ValueError("Browser exceptions occurred during the tour")
    stops = []
    for old, new in zip(previous["stops"], report["stops"], strict=True):
        if (old["zoom"], old["center"], old["endpoints"]) != (new["zoom"], new["center"], len(new["rows"])):
            raise ValueError("The original and candidate stops are not comparable")
        stops.append({"zoom": old["zoom"], "centerSeconds": old["center"], "slots": old["endpoints"],
                      "baselineMs": old["settleMs"], "candidateMs": new["settleMs"]})
    summary = {"sourceSha256": identity["sourceSha256"], "slots": sum(s["slots"] for s in stops),
               "originalAndOrdinalFramesExact": identity["exact"], "stops": stops,
               "requests": len(requests["calls"]), "requestedTimes": sum(len(c["times"]) for c in requests["calls"]),
               "publishedTransactions": len(successful), "publishedTimes": sum(len(c["times"]) for c in successful),
               "supersededTransactions": superseded, "peakConcurrent": requests["peak"],
               "navigation": report["nav"], "seeks": report["seeks"], "reset": report["reset"],
               "nativeRequestOutcomes": "pass", "deadlineQualification": "deferred"}
    (review / "verified-comparison.json").write_text(json.dumps(summary, indent=2)+"\n", encoding="utf8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ffmpeg", type=Path, required=True)
    parser.add_argument("--review", type=Path, required=True)
    parser.add_argument("--source", type=Path, help="Private source when reusing an earlier saved tour project")
    parser.add_argument("--baseline", type=Path, help="Compare against a previously verified identical project tour")
    args = parser.parse_args()
    review = args.review
    report_path = review / "result.json"
    if not report_path.exists():
        report_path = review / "failure.json"
    report = json.loads(report_path.read_text("utf8"))
    observations = [row for stop in report["stops"] for row in stop["rows"]]
    if not observations:
        raise ValueError("No displayed endpoints recorded")
    target = review / "ordinal-references"
    target.mkdir(exist_ok=True)
    source = args.source or review / "source.mp4"
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    if report.get("sourceSha256", digest) != digest:
        raise ValueError("Private video changed after UI acceptance")

    probe=args.ffmpeg.with_name("ffprobe"+args.ffmpeg.suffix)
    clock=json.loads(subprocess.check_output([probe,"-v","error","-select_streams","v:0","-show_entries",
        "stream=time_base:frame=best_effort_timestamp","-of","json",source],timeout=90))
    base=Fraction(clock["streams"][0]["time_base"])
    def nearest_ns(seconds):
        value=seconds*10**9
        return (2*value.numerator+value.denominator)//(2*value.denominator)
    pts=[nearest_ns(int(f["best_effort_timestamp"])*base) for f in clock["frames"]]
    if not pts or any(a>=b for a,b in zip(pts,pts[1:])):
        raise ValueError("Reference fixture needs an ordered, unambiguous original video clock")
    frames_to_files={}
    for row in observations:
        if "cut" in row:
            # Query against decoded source timestamps in presentation order. The
            # thumbnail request's own reported time never supplies the oracle.
            cut=nearest_ns(Fraction(str(row["cut"])))
            select=bisect_right if row["role"]=="head" else bisect_left
            frame=max(0,select(pts,cut)-1)
            file_name=f'{row["index"]}-{row["role"]}.jpg'
        else:
            frame=row["frame"]
            file_name=f"{frame}.jpg"
        frames_to_files.setdefault(frame,set()).add(file_name)
    frames=sorted(frames_to_files)

    # Decode from frame zero in presentation order. Each small group has a separate
    # one-image JPEG encoder per requested ordinal, like the standalone thumbnail.
    # No input seek, app sampling filter, frame timestamp, or cached reply is reused.
    for start in range(0, len(frames), 16):
        group = frames[start:start+16]
        branches = "".join(f"[s{i}]" for i in range(len(group)))
        graph = f"[0:v:0]scale=160:90:force_original_aspect_ratio=decrease,split={len(group)}{branches}"
        command = [str(args.ffmpeg), "-hide_banner", "-loglevel", "error", "-nostdin",
                   "-threads", "2", "-i", str(source), "-filter_complex_threads", "1"]
        for i, frame in enumerate(group):
            # Encode the selected frame as a standalone image at t=0 so the
            # JPEG encoder's bitrate/quantization does not depend on its ordinal.
            graph += f";[s{i}]select='eq(n,{frame})',setpts=PTS-STARTPTS[f{i}]"
        command += ["-filter_complex", graph]
        for i, frame in enumerate(group):
            command += ["-map", f"[f{i}]", "-frames:v", "1", "-threads", "1", "-fps_mode", "passthrough",
                        "-c:v", "mjpeg", "-update", "1", "-y", str(target / f"{frame}.jpg")]
        subprocess.run(command, check=True, timeout=90)

    results = []
    for frame in frames:
        oracle = target / f"{frame}.jpg"
        names=sorted(frames_to_files[frame])
        maximum=0
        byte_equal=True
        for name in names:
            app=review/"visible-endpoints"/name
            with Image.open(app) as picture, Image.open(oracle) as reference:
                if picture.size != reference.size:
                    raise ValueError(f"Wrong picture dimensions at frame {frame} ({name})")
                diff=ImageChops.difference(picture.convert("RGB"),reference.convert("RGB"))
                maximum=max(maximum,*(channel[1] for channel in diff.getextrema()))
                byte_equal=byte_equal and app.read_bytes()==oracle.read_bytes()
        results.append({"frame":frame,"observations":names,"exactPixels":maximum==0,"maxRgbDifference":maximum,
                        "sameJpegBytes":byte_equal})
    matches = sum(r["exactPixels"] for r in results)
    identity = {"frames": results, "exact": matches, "distinct": len(frames), "sourceSha256": digest,
                "endpointObservations":len(observations),"sourceTimeBase":str(base),"sourcePictureCount":len(pts)}
    (review / "independent-frame-identity.json").write_text(json.dumps(identity, indent=2)+"\n", encoding="utf8")
    print(f"{matches}/{len(frames)} independently selected source frames match displayed pixels exactly.")
    if matches != len(frames):
        raise SystemExit(1)
    if args.baseline:
        compare_tours(review, report, args.baseline, identity)


if __name__ == "__main__":
    main()
