"""Exercise the signed-out pilot via Android 16 JobScheduler in a fresh offline AVD.

Requires the SDK tools on PATH and an installed system image. No account, login,
production credentials, physical device or existing emulator is used.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import tempfile
import time

PACKAGE = "org.openstudio.recorder.prototype"
SERVICE = PACKAGE + "/org.openstudio.recorder.CloudJobService"


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*cmd, check=True, timeout=40, **kwargs):
    result = subprocess.run(cmd, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            timeout=timeout, **kwargs)
    if check and result.returncode:
        raise RuntimeError(f"{cmd[0]} failed: {result.stdout[-800:]}")
    return result.stdout.strip()


def launcher_failure(path, code):
    """Retain a bounded diagnostic before the temporary AVD disappears."""
    try:
        with path.open("rb") as log:
            log.seek(max(0, log.seek(0, os.SEEK_END) - 16384))
            lines = [line.strip() for line in log.read().decode(errors="replace").splitlines()
                     if line.strip()]
    except OSError:
        lines = []
    # Prefer a fatal message to any incidental errors during startup.
    for level in ("FATAL|PANIC", "ERROR"):
        pattern = re.compile(rf"^(?:emulator:\s*)?(?:{level})\b", re.IGNORECASE)
        for line in reversed(lines):
            if pattern.match(line):
                return f"Emulator exited ({code}): {line[:512]}"
    return f"Emulator exited ({code}): {lines[-1][-512:] if lines else 'No launcher output'}"


def verify(port, name, process, pilot, probe):
    serial = f"emulator-{port}"

    def adb(*args, **kwargs):
        return run("adb", "-s", serial, *args, **kwargs)

    def shell(*args, **kwargs):
        return adb("shell", *args, **kwargs)

    def await_boot(previous=""):
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            require(process.poll() is None, "Emulator exited during boot")
            time.sleep(1)
            if shell("getprop", "sys.boot_completed", check=False) != "1":
                continue
            identity = shell("cat", "/proc/sys/kernel/random/boot_id", check=False)
            if not re.fullmatch("[a-f0-9-]{36}", identity) or identity == previous:
                continue
            require(adb("emu", "avd", "name").splitlines()[0] == name, "Unexpected emulator")
            require(shell("getprop", "ro.build.version.sdk") == "36", "Expected Android 16")
            if not previous:
                shell("cmd connectivity airplane-mode enable; svc wifi disable; svc data disable")
            shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard")
            time.sleep(1)
            require(shell("settings get global airplane_mode_on") == "1", "Expected airplane mode")
            require(shell("settings get global wifi_on") == "0", "Expected Wi-Fi off")
            return identity
        raise RuntimeError("Boot timed out")

    def registrations():
        report = shell("dumpsys", "jobscheduler", PACKAGE)
        return {int(job) for job in re.findall(
            r"^\s*JOB #\S+/(\d+): [^\n]*" + re.escape(SERVICE), report, re.MULTILINE)}

    def seed():
        return shell("am", "instrument", "-w", "-e", "fixture", "fresh-offline-avd",
                     PACKAGE + ".test/org.openstudio.recorder.DispatchProbe")

    before = await_boot()
    require(PACKAGE not in shell("pm", "list", "packages"), "Studio already installed")
    for apk in (pilot, probe):
        require("Success" in adb("install", str(apk), timeout=120), "Install failed")
    require("PASS registered" in seed(), "App refused the fixture or job requirements differ")
    require(registrations() == {8021, 8022}, "Expected periodic and catch-up jobs")
    denied = shell("cmd jobscheduler run -s", PACKAGE, "8021", check=False)
    require("constraints" in denied and "Running job" not in denied, "Offline dispatch allowed")
    print("PASS registered jobs and offline constraint refusal", flush=True)
    # Give Android's asynchronous JobStore time to write its persistent entry.
    time.sleep(5)
    require(process.poll() is None and adb("emu", "avd", "name").splitlines()[0] == name,
            "Target changed before reboot")
    adb("reboot")
    await_boot(before)
    require(registrations() == {8021}, "Unexpected registrations after reboot")
    require(not shell("pidof", PACKAGE, check=False), "Studio process was already running")
    print("PASS periodic registration alone survived a cold reboot", flush=True)

    require("Running job" in shell("cmd jobscheduler run -f", PACKAGE, "8021"),
            "OS refused the test dispatch")
    for _ in range(40):
        time.sleep(0.5)
        if not registrations():
            break
    report = shell("dumpsys", "jobscheduler", PACKAGE)
    require(not registrations() and any("STOP-P:" in line and "/8021 " in line and
            SERVICE in line and "app called jobFinished" in line for line in report.splitlines()),
            "Missing completion or stale registration")
    require("FAIL Requires a fresh WebView profile" in seed() and not registrations(),
            "Expected WebView data to prevent reseeding")
    require("android.permission.RECORD_AUDIO: granted=false" in shell("dumpsys", "package", PACKAGE),
            "Expected microphone denied")
    print("PASS forced cold dispatch finished, stale jobs retired, existing WebView rejected, mic denied")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pilot", type=Path)
    parser.add_argument("probe", type=Path)
    parser.add_argument("--image", default="system-images;android-36;default;arm64-v8a")
    parser.add_argument("--port", type=int, default=5574, choices=range(5554, 5682, 2), metavar="EVEN")
    args = parser.parse_args()
    for apk in (args.pilot, args.probe):
        require(apk.is_file(), "Both the pilot and the separate test APK are required")
        print(apk.name, hashlib.sha256(apk.read_bytes()).hexdigest(), flush=True)
    for port in (args.port, args.port + 1):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", port))
    name = "StudioDispatch_" + secrets.token_hex(6)
    with tempfile.TemporaryDirectory(prefix="studio-dispatch-") as home:
        env = dict(os.environ, ANDROID_AVD_HOME=home)
        run("avdmanager", "create", "avd", "-n", name, "-k", args.image, "-d", "pixel_7",
            "-p", str(Path(home) / (name + ".avd")), input="no\n", env=env)
        # The Pixel profile can request 12 GiB by default. Only configure
        # this just-created disposable device, never an existing AVD.
        partition_mb = 3072
        config = Path(home) / (name + ".avd") / "config.ini"
        lines = [line for line in config.read_text().splitlines()
                 if line.partition("=")[0].strip() != "disk.dataPartition.size"]
        lines.append(f"disk.dataPartition.size={partition_mb}M")
        config.write_text("\n".join(lines) + "\n")
        command = ["emulator", "-avd", name, "-port", str(args.port), "-no-snapshot",
                   "-partition-size", str(partition_mb),
                   "-no-boot-anim", "-no-window", "-noaudio", "-no-metrics", "-gpu", "swiftshader",
                   "-camera-back", "none", "-camera-front", "none", "-no-sim", "-dns-server", "127.0.0.1"]
        with open(Path(home) / "android.log", "w") as log:
            process = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT)
            try:
                verify(args.port, name, process, args.pilot, args.probe)
            except (RuntimeError, subprocess.TimeoutExpired, OSError) as error:
                code = process.poll()
                if code is not None:
                    raise RuntimeError(launcher_failure(Path(home) / "android.log", code)) from error
                raise
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=20)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


if __name__ == "__main__":
    main()
