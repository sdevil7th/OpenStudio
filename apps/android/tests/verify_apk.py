"""Check the local debug artifact against this checkout's editor build."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import struct
import subprocess
import zipfile


def check(ok, name):
    if not ok:
        raise ValueError(name)


def verify_quick_service(job):
    # The packaged component has no public entry point, no separate process,
    # and cannot claim any foreground service capability beyond microphone.
    def attribute(key):
        values = re.findall(r"android:" + key + r"\([^)]*\)=\(type 0x[0-9a-fA-F]+\)(0x[0-9a-fA-F]+)", job)
        check(len(values) == 1, "missing service attribute " + key)
        return int(values[0], 16)

    check(attribute("exported") == 0 and attribute("stopWithTask") != 0 and
          attribute("foregroundServiceType") == 0x80 and "android:process(" not in job,
          "Quick recording must be private and microphone-only")


def verify_elf(data, name):
    # All loadable segments in a 64-bit native library need 16 KiB alignment.
    check(data[:6] == b"\x7fELF\x02\x01", name)
    offset, = struct.unpack_from("<Q", data, 32)
    stride, count = struct.unpack_from("<HH", data, 54)
    alignments = []
    for i in range(count):
        pos = offset + i * stride
        if struct.unpack_from("<I", data, pos)[0] == 1:
            alignments.append(struct.unpack_from("<Q", data, pos + 48)[0])
    check(alignments and min(alignments) >= 16384, f"{name} alignment {alignments}")


def main():
    android = Path(__file__).resolve().parents[1]
    project = android.parents[1]
    parser = argparse.ArgumentParser()
    parser.add_argument('apk', nargs='?', type=Path, default=android / "app/build/outputs/apk/debug/app-debug.apk")
    parser.add_argument('--drive', action='store_true', help='require the registered debug certificate and Drive resources')
    parser.add_argument('--ace', action='store_true', help='require the arm64 ACE-Step pack')
    options = parser.parse_args()
    apk = options.apk
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools/36.0.0"

    def run(tool, *flags):
        executable = tools / (tool + ((".bat" if tool == "apksigner" else ".exe") if os.name == "nt" else ""))
        return subprocess.check_output([str(executable), *flags, str(apk)], text=True)

    signatures = run("apksigner", "verify", "--verbose")
    check("Verified using v2 scheme (APK Signature Scheme v2): true" in signatures, "signature")
    run("zipalign", "-c", "-P", "16", "4")
    metadata = run("aapt", "dump", "badging")
    for item in ["package: name='org.openstudio.recorder.prototype'", "sdkVersion:'27'",
                 "targetSdkVersion:'36'", "application-debuggable"]:
        check(item in metadata, item)
    permissions = re.findall(r"^uses-permission[^:]*: name='([^']+)'", metadata, re.MULTILINE)
    check(sorted(permissions) == [
        "android.permission.ACCESS_NETWORK_STATE", "android.permission.FOREGROUND_SERVICE",
        "android.permission.FOREGROUND_SERVICE_MICROPHONE", "android.permission.INTERNET",
        "android.permission.MODIFY_AUDIO_SETTINGS", "android.permission.POST_NOTIFICATIONS",
        "android.permission.RECEIVE_BOOT_COMPLETED",
        "android.permission.RECORD_AUDIO",
    ], permissions)
    xml = subprocess.check_output([str(tools / ("aapt.exe" if os.name == "nt" else "aapt")),
                                   "dump", "xmltree", str(apk), "AndroidManifest.xml"], text=True)
    check("android.intent.action.BOOT_COMPLETED" not in xml and
          "android.intent.action.LOCKED_BOOT_COMPLETED" not in xml, "unexpected startup receiver")
    jobs = [node for node in re.split(r"(?m)^\s*E: ", xml) if node.startswith("service ")]
    def has_service(name, permission):
        return any(f'"{name}"' in job and f'"{permission}"' in job for job in jobs)

    quick = [job for job in jobs if '"org.openstudio.recorder.QuickRecordingService"' in job]
    check(len(quick) == 1, "missing or duplicate Quick recording service")
    verify_quick_service(quick[0])
    check(len(jobs) == (3 if options.drive else 2) and
          has_service("org.openstudio.recorder.CloudJobService", "android.permission.BIND_JOB_SERVICE"),
          "restricted cloud job")
    resources = run("aapt", "dump", "--values", "resources")
    check(("string/drive_server_client" in resources) == options.drive, "Drive build variant")
    if options.drive:
        check(has_service("com.google.android.gms.auth.api.signin.RevocationBoundService",
                          "com.google.android.gms.auth.api.signin.permission.REVOCATION_NOTIFICATION"),
              "Google revocation permission")
        signer = run("apksigner", "verify", "--print-certs")
        check(re.findall(r"certificate SHA-1 digest: ([0-9a-f]+)", signer) ==
              ["20ec4f1707889e41f6ccb8b55e9edf87547df4ca"], "unregistered Android debug signer")
        clients = re.findall(r"[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com", resources)
        check(len(set(clients)) == 1, "missing or ambiguous Drive client")

    with zipfile.ZipFile(apk) as bundle:
        names = set(bundle.namelist())
        check(len(names) == len(bundle.namelist()), "duplicate APK paths")
        for abi in ["armeabi-v7a", "arm64-v8a", "x86", "x86_64"]:
            for lib in ["studio_recorder", "oboe", "c++_shared"]:
                name = f"lib/{abi}/lib{lib}.so"
                check(name in names, name)
                if abi in ("arm64-v8a", "x86_64"):
                    verify_elf(bundle.read(name), name)
        engine = "lib/arm64-v8a/libstudio_ace.so"
        if options.ace:
            check(engine in names, "missing requested ACE-Step engine")
        if engine in names:
            verify_elf(bundle.read(engine), engine)
            fast = "lib/arm64-v8a/libstudio_acedot.so"
            check(fast in names, "missing optimized ACE-Step engine")
            verify_elf(bundle.read(fast), fast)
            check(bundle.read("assets/ACE-NOTICES.txt"), "missing ACE-Step license")
        check(not any(n.lower().endswith((".gguf", ".pt", ".ckpt")) for n in names), "unexpected model weights")
        dist = project / "frontend/dist-web"
        check((dist / "index.html").is_file(), "missing editor build")
        files = {f"assets/{p.relative_to(dist).as_posix()}": p for p in dist.rglob("*")
                 if p.is_file() and p.name not in ("sw.js", "_headers")}
        for name, path in files.items():
            check(bundle.read(name) == path.read_bytes(), name)
        check(any(n.endswith(".wasm") for n in files), "missing WASM")
        check("assets/sw.js" not in names, "unexpected worker")
        for license_file in ("OPENSTUDIO-LICENSE", "OBOE-LICENSE", "NDK-NOTICE"):
            check(bundle.read(f"assets/{license_file}.txt"), license_file)

    print(f"PASS  signature, alignment, package, permissions, 4 ABIs, {len(files)} editor files and licenses")
    print(hashlib.sha256(apk.read_bytes()).hexdigest(), apk.name)


if __name__ == "__main__":
    main()
