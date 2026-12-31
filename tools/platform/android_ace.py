"""Build only ACE-Step's local synthesis CLI for the optional arm64 Android pack.

Use a private work folder outside the checkout. No checkpoint download, model
license acceptance, APK installation, server build or app launch here.
"""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import tarfile
from tempfile import TemporaryDirectory
from urllib.request import urlopen

PINS = {
    "acestep.cpp": ("dea01b490beb0a58dfd6d4b8d37bfb8392236176", "d6e11c8e698cca5015d125771267ee63477e25d1bd13121c070df064473e8093"),
    "ggml": ("9b044a1dabb929ba14444fab3fdff5ddebe067ee", "e3f86f7a395835691648aa660bf9c3cb4b79f14d4a9cb978c3911d521be5fb60"),
}


def extract(cache, repo, dest, offline):
    commit, digest = PINS[repo]
    archive = cache / (repo + "-" + commit + ".tar.gz")
    if not archive.exists() and not offline:
        url = f"https://codeload.github.com/ServeurpersoCom/{repo}/tar.gz/{commit}"
        with urlopen(url, timeout=120) as response:
            body = response.read(32 * 1024**2)
        if hashlib.sha256(body).hexdigest() != digest:
            raise ValueError("Unexpected source archive for " + repo)
        archive.write_bytes(body)
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("Source checksum mismatch for " + repo)
    with tarfile.open(archive) as tar:
        tar.extractall(dest, filter="data")
    return dest / f"{repo}-{commit}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path)
    parser.add_argument("--offline", action="store_true")
    args = parser.parse_args()
    root = args.work.resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    sdk = Path(os.environ["ANDROID_HOME"])
    ndk = sdk / "ndk/28.2.13676358"
    tools = sdk / "cmake/3.22.1/bin"
    cmake = tools / "cmake"
    output = root / "pack"
    if output.exists():
        raise FileExistsError("Use a new output directory. Existing pack preserved.")
    with TemporaryDirectory(dir=root) as temp:
        folder = Path(temp)
        source = extract(root, "acestep.cpp", folder, args.offline)
        ggml = extract(root, "ggml", folder, args.offline)
        # A process kill skips Java cleanup. Stop synthesis even if the OS
        # kills the editor during a model load. Abort if already reparented.
        cli = source / "tools/ace-synth.cpp"
        entry = "int main(int argc, char ** argv) {"
        original = cli.read_text()
        if original.count(entry) != 1:
            raise ValueError("Unexpected ACE-Step entry point")
        header = Path(__file__).with_name("android_ace_entry.h").read_text()
        guard = header + "\n" + entry + "\n    if (!studio_prepare_engine(argv)) return 1;\n"
        cli.write_text(original.replace(entry, guard))
        # Keep the CLI off the realtime priority path and leave CPU headroom
        # for the foreground WebView on phones without active cooling.
        backend = source / "src/backend.h"
        threads = "return n > 0 ? n : 1;"
        original = backend.read_text()
        if original.count(threads) != 1:
            raise ValueError("Unexpected CPU thread policy")
        backend.write_text(original.replace(threads, "return n > 1 ? 2 : 1;"))
        pack = folder / "pack"
        lib = pack / "jni/arm64-v8a"
        lib.mkdir(parents=True)
        strip, = (ndk / "toolchains/llvm/prebuilt").glob("*/bin/llvm-strip")
        for name, arch, define in (("ace", "armv8-a", ""), ("acedot", "armv8-a+dotprod+fp16", "-DSTUDIO_DOTPROD")):
            build = folder / name
            subprocess.run([cmake, "-S", source, "-B", build, "-G", "Ninja",
                            f"-DCMAKE_MAKE_PROGRAM={tools / 'ninja'}",
                            f"-DCMAKE_TOOLCHAIN_FILE={ndk / 'build/cmake/android.toolchain.cmake'}",
                            f"-DGGML_SOURCE_DIR={ggml}", "-DANDROID_ABI=arm64-v8a", "-DANDROID_PLATFORM=android-28",
                            "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=OFF", "-DGGML_NATIVE=OFF",
                            f"-DGGML_CPU_ARM_ARCH={arch}", f"-DCMAKE_CXX_FLAGS={define}", "-DGGML_OPENMP=OFF", "-DGGML_METAL=OFF",
                            "-DGGML_ACCELERATE=OFF", "-DCMAKE_POSITION_INDEPENDENT_CODE=ON"], check=True)
            subprocess.run([cmake, "--build", build, "--target", "ace-synth", "-j3"], check=True)
            subprocess.run([strip, "-o", lib / f"libstudio_{name}.so", build / "ace-synth"], check=True)
        notices = [f"{repo} {pin[0]}" for repo, pin in PINS.items()]
        notices += [(source / "LICENSE").read_text(), (ggml / "LICENSE").read_text(),
                    (source / "vendor/yyjson/yyjson.h").read_text().split("*/", 1)[0] + "*/",
                    (source / "vendor/minimp3/minimp3.h").read_text().split("*/", 1)[0] + "*/"]
        (pack / "assets").mkdir()
        (pack / "assets/ACE-NOTICES.txt").write_text("\n\n".join(notices))
        pack.rename(output)


if __name__ == "__main__":
    main()
