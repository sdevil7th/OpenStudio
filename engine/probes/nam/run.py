"""Use the existing desktop build cache without invoking CMake or fetching models."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
modes = parser.add_mutually_exclusive_group()
modes.add_argument("--compile", choices=["wasm32-freestanding", "wasm32-wasi"],
                   help="Compile only NAM WaveNet's model.cpp with Zig for the selected target")
modes.add_argument("--wasm", action="store_true", help="Compare linked WASM in Node with native output")
parser.add_argument("--lstm", action="store_true", help="Use the pinned mono LSTM 1×3 example and its separate reactor")
parser.add_argument("--browser", choices=["chromium", "webkit", "firefox"], action="append", default=[],
                    help="Also run WASM in a network-blocked worker via existing Playwright browsers")
parser.add_argument("--emit", action="store_true",
                    help="Refresh the Studio reactor after passing WASM parity tests")
args = parser.parse_args()
if args.lstm and args.compile:
    parser.error("--compile is only for WaveNet")
if args.lstm and args.emit and not {"chromium", "webkit"}.issubset(args.browser):
    parser.error("Emitting the LSTM reactor requires Chromium and WebKit comparisons")
if args.emit and not args.wasm:
    parser.error("--emit requires --wasm")
if args.browser and not args.wasm:
    parser.error("--browser requires --wasm")
here = Path(__file__).resolve().parent
build = here.parents[2] / "build"
core = build / "_deps/neural_amp_modeler_core-src"
fixture = core / "example_models/wavenet_a1_standard.nam"
archive = build / "libopenstudio_namcore.a"
expected = "ceb53469a19ce278e2235da982ae676cb8d5451a8de22a7ecc7a2617d07224d1"
if args.lstm:
    fixture = core / "example_models/lstm.nam"
    expected = "df9f78c49f49c2bb32411df47e3f53746075adb206b92d017e06379d1e56234a"
if (not args.compile and not archive.is_file()) or not fixture.is_file():
    raise SystemExit("Need the existing desktop NAM static archive and pinned example.")
if hashlib.sha256(fixture.read_bytes()).hexdigest() != expected:
    raise SystemExit("Example changed. Check its provenance and invariants before running.")

flags = ["-std=c++20", "-DNDEBUG", "-DNAM_SAMPLE_FLOAT", "-DNAM_USE_INLINE_GEMM",
         "-DNAM_DEFAULT_MAX_BUFFER_SIZE=8192"]
if args.lstm:
    flags.append("-DOPENSTUDIO_NAM_LSTM3")
for include in [core, core / "NAM", core / "Dependencies/eigen", core / "Dependencies/nlohmann"]:
    flags.extend(["-isystem", include])
zig = [os.environ.get("ZIG", "zig"), "c++"]
warnings = ["-Wall", "-Wextra", "-Werror"]


def build_reactor(folder):
    # Each module links only its fixed implementation.
    parts = ["activations", "dsp", "util", "lstm"] if args.lstm else [
        "activations", "conv1d", "dsp", "ring_buffer", "util", "wavenet/model"]
    sources = [core / "NAM" / (part + ".cpp") for part in parts] + [here / "reactor.cpp"]

    def compile_object(source):
        obj = folder / (source.stem + ".o")
        checks = warnings if source.parent == here else []
        subprocess.run([*zig, "-target", "wasm32-wasi", *flags, *checks,
                        "-O2", "-c", source, "-o", obj], check=True)
        return obj

    with ThreadPoolExecutor(max_workers=2) as pool:
        objects = list(pool.map(compile_object, sources))
    module = folder / "nam.wasm"
    subprocess.run([*zig, "-target", "wasm32-wasi", "-mexec-model=reactor", "-O2",
                    "-Wl,--strip-all", "-Wl,-z,stack-size=1048576", "-Wl,--max-memory=16777216",
                    "-Wl,--export=modelData", "-Wl,--export=inputData",
                    "-Wl,--export=prepare", "-Wl,--export=process", *objects, "-o", module], check=True)
    return module


with tempfile.TemporaryDirectory(prefix="studio-nam-") as temp:
    folder = Path(temp)
    if args.compile:
        options = ["-O3", "-nostdlib", "-fno-exceptions", "-fno-rtti", "-fno-builtin"] \
            if args.compile == "wasm32-freestanding" else ["-O0"]
        result = subprocess.run([*zig, "-target", args.compile, *flags, "-DNAM_ENABLE_A2_FAST",
                                 *options, "-c", core / "NAM/wavenet/model.cpp",
                                 "-o", folder / "model.o"])
        raise SystemExit(result.returncode)
    binary = folder / "probe"
    subprocess.run([os.environ.get("CXX", "c++"), *flags, "-DNAM_ENABLE_A2_FAST",
                    "-O2", *warnings, here / "probe.cpp", archive, "-o", binary], check=True)
    subprocess.run([binary, fixture], check=True)
    if args.wasm:
        module = build_reactor(folder)
        reference = subprocess.check_output([binary, fixture, "--reference"])
        subprocess.run(["node", here / "compare.mjs", module, fixture, expected, *args.browser],
                       input=reference, check=True, timeout=120)
        if args.emit:
            dest = here.parents[2] / "frontend/web/process" / ("nam-lstm3.wasm" if args.lstm else "nam-a1.wasm")
            dest.write_bytes(module.read_bytes())
            print("Wrote", dest, hashlib.sha256(dest.read_bytes()).hexdigest())
