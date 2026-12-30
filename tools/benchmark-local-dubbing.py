"""Run the Windows stock-voice scene fixture and record reproducible local measurements."""
import argparse
import ctypes
import json
import platform
import subprocess
from ctypes import wintypes
from pathlib import Path
from statistics import median
from time import perf_counter


class MemoryCounters(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
        (name, ctypes.c_size_t) for name in (
            "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
            "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage",
            "PagefileUsage", "PeakPagefileUsage",
        )
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", default="build/OpenStudio_artefacts/Debug/OpenStudio.exe")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=False)
    report = output / "checks.json"
    start = perf_counter()
    with subprocess.Popen([str(Path(args.app).resolve()), "--speech-regression-headless",
                           "--scene-scale", "--report", str(report)]) as app:
        if app.wait() != 0:
            raise RuntimeError(f"Speech regression failed. See {report}")
        counters = MemoryCounters()
        counters.cb = ctypes.sizeof(counters)
        measured = ctypes.windll.psapi.GetProcessMemoryInfo(
            wintypes.HANDLE(app._handle), ctypes.byref(counters), counters.cb)
    elapsed = perf_counter() - start
    checks = json.loads(report.read_text(encoding="utf-8-sig"))
    if not checks["overallPass"]:
        raise RuntimeError(f"A speech check failed. See {report}")
    project = json.loads(Path(checks["sceneProject"]).read_text(encoding="utf-8-sig"))
    voices = [v["speech"] for v in project["productionDocument"]["voices"]]
    natural = [v for v in voices if not v.get("fit") and v["rate"] == 1]
    fitted = [v for v in voices if v.get("fit")]

    def error(v):
        return abs(v["duration"] - (v["cue"]["end"] - v["cue"]["start"]))

    result = {
        "voice": natural[0]["voiceName"], "language": natural[0]["language"],
        "platform": platform.platform(), "processor": platform.processor(),
        "checksPassed": len(checks["checks"]), "elapsedSecondsIncludingOtherChecks": elapsed,
        "processPeakWorkingSetBytesIncludingOtherChecks": counters.PeakWorkingSetSize if measured else None,
        "retained": len(voices), "sceneMilliseconds": checks["sceneScaleMilliseconds"],
        "projectBytes": checks["sceneProjectBytes"], "collectMilliseconds": checks["sceneCollectMilliseconds"],
        "recallMillisecondsExcludingAudioHashChecks": checks["sceneRecallMilliseconds"],
        "latencyScript": checks["generated"]["job"]["text"],
        "firstPlayableMillisecondsAfterVoiceCatalog": checks["firstStockReadMillisecondsAfterCatalog"],
        "repeatPlayableMilliseconds": checks["repeatStockReadMilliseconds"],
        "medianNaturalDurationErrorSeconds": median(map(error, natural)),
        "maximumFittedDurationErrorSeconds": max(map(error, fitted)),
        "humanApprovalTime": None, "subjectiveQuality": "not_asserted",
    }
    (output / "benchmark.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
