"""Decode the bounded packaged speech-fit fixture; no listening-quality claims."""
import argparse
import array
import json
import math
from pathlib import Path
import struct


def read_wav(file):
    data = Path(file).read_bytes()
    offset, fmt, pcm = 12, None, None
    while offset + 8 <= len(data):
        tag = data[offset:offset + 4]
        length = struct.unpack_from("<I", data, offset + 4)[0]
        chunk = data[offset + 8:offset + 8 + length]
        offset += 8 + length + length % 2
        if tag == b"fmt ":
            fmt = chunk
        if tag == b"data":
            pcm = chunk
    code, channels, rate, _, _, bits = struct.unpack_from("<HHIIHH", fmt)
    if code == 65534:
        code = struct.unpack_from("<H", fmt, 24)[0]
    if code != 3 or bits != 32 or pcm is None:
        raise ValueError("Expected the fixture's float32 WAV output")
    samples = array.array("f", pcm)
    return {"format": code, "channels": channels, "rate": rate,
            "bits": bits, "frames": len(samples) // channels}, samples


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    root = parser.parse_args().directory
    evidence = json.loads((root / "result.json").read_text(encoding="utf8"))
    fitted, source = read_wav(evidence["fitted"]["filePath"])
    rendered, output = read_wav(evidence["render"])
    if fitted["channels"] != 1 or rendered["rate"] % fitted["rate"]:
        raise ValueError("This check requires the fixture's mono/integer-rate conversion")
    ratio = rendered["rate"] // fitted["rate"]
    aligned = [output[(rendered["rate"] + i * ratio) * rendered["channels"]]
               for i in range(fitted["frames"])]
    gain = sum(a * b for a, b in zip(source, aligned)) / sum(a * a for a in source)
    error = max(abs(b - gain * a) for a, b in zip(source, aligned))
    checks = {
        "fit_duration_exact": fitted["frames"] == round(evidence["fitted"]["duration"] * fitted["rate"]),
        "finite_fit": all(math.isfinite(v) for v in source),
        "render_preroll_silent": max(map(abs, output[:int(.99 * rendered["rate"]) * rendered["channels"]])) < 1e-7,
        "render_tail_silent": max(map(abs, output[int((1 + evidence["fitted"]["duration"] + .01) * rendered["rate"]) * rendered["channels"]:])) < 1e-7,
        "aligned_source_sample_parity": error < 2e-6,
    }
    report = {"checks": checks, "fitted": fitted, "render": rendered,
              "source_sample_gain": gain, "source_sample_max_error": error,
              "quality": "not_asserted", "hardware": "not_asserted"}
    (root / "decoded-checks.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    print(json.dumps({"pass": all(checks.values()), "checks": len(checks)}))
    if not all(checks.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
