from pathlib import Path
from http.client import HTTPException
import tempfile
import os
import subprocess
import sys
import platform
import argparse
import signal
import secrets
import atexit
import time
import urllib.request
import urllib.error

# Track background processes for cleanup
vite_process = None
cpp_process = None

VITE_DEV_HOST = "127.0.0.1"
VITE_DEV_PORT = 5183
VITE_DEV_URL = f"http://{VITE_DEV_HOST}:{VITE_DEV_PORT}"
TONE3000_CLIENT_ID_ENV_NAMES = (
    "TONE3000_PUBLISHABLE_KEY",
    "OPENSTUDIO_TONE3000_CLIENT_ID_VALUE",
    "OPENSTUDIO_TONE3000_CLIENT_ID",
)


def get_first_env_value(names):
    for name in names:
        value = os.environ.get(name, "").strip()
        if value:
            return name, value
    return "", ""


def mask_command_for_log(command):
    if isinstance(command, (list, tuple)):
        command = subprocess.list2cmdline([str(part) for part in command])
    else:
        command = str(command)
    _, tone3000_client_id = get_first_env_value(TONE3000_CLIENT_ID_ENV_NAMES)
    if tone3000_client_id:
        command = command.replace(tone3000_client_id, "<tone3000_publishable_key>")
    return command

def kill_process_tree(pid):
    """Stop a Windows child started by this builder and its descendants."""
    if platform.system() == "Windows":
        # /T = kill child processes, /F = force
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def start_owned_process(command, **kwargs):
    """Give each POSIX app/server a separate group owned by this invocation."""
    if os.name != "nt":
        kwargs["start_new_session"] = True
    return subprocess.Popen(command, **kwargs)


def stop_owned_process(process, timeout_seconds=5):
    """Stop an owned group even when its original parent has already exited."""
    if os.name == "nt":
        if process.poll() is None:
            kill_process_tree(process.pid)
        try:
            process.wait(timeout=timeout_seconds)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        return

    # start_owned_process makes the child's PID its process-group ID. Do not
    # look it up after exit, when a helper may be the only group member left.
    group = process.pid
    if group == os.getpgrp():
        raise RuntimeError("Refusing to stop the builder's own process group")
    try:
        os.killpg(group, signal.SIGTERM)
    except ProcessLookupError:
        process.wait()
        return

    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        process.poll()  # Reap the group leader without blocking on descendants.
        try:
            os.killpg(group, 0)
        except ProcessLookupError:
            break
        time.sleep(0.02)
    else:
        try:
            os.killpg(group, signal.SIGKILL)
        except ProcessLookupError:
            pass
    process.wait()

def cleanup():
    """Kill background processes on exit (including child process trees)"""
    global vite_process, cpp_process
    if cpp_process is not None:
        print("\nStopping C++ app (and WebView2 child processes)...")
        stop_owned_process(cpp_process)
        cpp_process = None
    if vite_process is not None:
        print("Stopping Vite dev server...")
        stop_owned_process(vite_process)
        vite_process = None

# Register cleanup handler
atexit.register(cleanup)

def run_command(command, cwd=None, shell=None, env=None):
    if shell is None:
        shell = isinstance(command, str)
    print(f"Running: {mask_command_for_log(command)}")
    try:
        subprocess.check_call(command, cwd=cwd, shell=shell, env=env)
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"Error running command: {mask_command_for_log(command)}")
        print(error)
        sys.exit(1)

def get_npm_executable():
    return "npm.cmd" if platform.system() == "Windows" else "npm"

def check_vite_frontend(opener, url, session):
    """Verify this launcher's Vite index and transformed entry on loopback."""
    def read(relative, content_type):
        target = url + relative
        with opener.open(target, timeout=2) as response:
            if (response.status != 200 or response.geturl() != target
                    or response.headers.get("X-OpenStudio-Dev-Session") != session
                    or content_type not in response.headers.get_content_type()):
                raise ValueError(f"Unexpected Vite response for {relative}")
            return response.read(64 * 1024)

    index = read("/", "text/html")
    required = (b"<title>OpenStudio</title>", b'id="root"', b'"/@vite/client"')
    if not all(marker in index for marker in required) or not any(
        entry in index for entry in (b'src="./src/main.tsx"', b'src="/src/main.tsx"')
    ):
        raise ValueError("The development server did not return the live OpenStudio index")
    if not read("/src/main.tsx", "javascript").strip():
        raise ValueError("The development server returned an empty application entry")


def wait_for_vite_frontend(url, session, timeout_seconds=45, poll_interval=0.5):
    started = time.monotonic()
    deadline = started + timeout_seconds
    next_update = started + 5
    last_error = None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    while time.monotonic() < deadline:
        if vite_process and vite_process.poll() is not None:
            print("Vite dev server exited before becoming ready.")
            return False

        try:
            check_vite_frontend(opener, url, session)
            print(f"Verified the OpenStudio Vite index and application entry at {url}", flush=True)
            return True
        except (urllib.error.URLError, OSError, ValueError, HTTPException) as exc:
            last_error = exc
            now = time.monotonic()
            if now >= next_update:
                print(f"Waiting for the OpenStudio interface ({now - started:.0f}s). "
                      "The local build will be used if Vite stays unavailable.", flush=True)
                next_update = now + 10
            time.sleep(poll_interval)

    print(f"Timed out waiting for Vite dev server at {url}")
    if last_error is not None:
        print(f"Last connection error: {last_error}")
    return False

def build_frontend(mode="dev"):
    frontend_dir = os.path.join(os.getcwd(), "frontend")
    print("--- Building Frontend ---")
    
    # Check if node_modules exists
    if not os.path.exists(os.path.join(frontend_dir, "node_modules")):
        print("Installing dependencies...")
        run_command("npm install", cwd=frontend_dir)

    if mode == "prod":
        run_command("npm run build", cwd=frontend_dir)
    elif mode == "dev":
        # Keep packaged fallback assets current even in dev. The native app normally
        # loads Vite, but it can fall back to webui if WebView2 startup times out.
        run_command("npm run build", cwd=frontend_dir)

def get_cpp_exe_path(config="Debug"):
    """Return the platform-appropriate path to the built C++ executable."""
    if platform.system() == "Windows":
        return os.path.join("build", "OpenStudio_artefacts", config, "OpenStudio.exe")
    elif platform.system() == "Darwin":
        return os.path.join("build", "OpenStudio_artefacts", config,
                            "OpenStudio.app", "Contents", "MacOS", "OpenStudio")
    else:  # Linux
        return os.path.join("build", "OpenStudio_artefacts", config, "OpenStudio")


def build_backend(mode="debug", app_version=None):
    print("--- Building Backend ---")
    if platform.system() == "Windows":
        ffmpeg_setup = [
            "powershell.exe",
            "-NoProfile",
            "-ExecutionPolicy", "Bypass",
            "-File", os.path.join(os.getcwd(), "tools", "setup-ffmpeg.ps1"),
        ]
        if mode == "debug":
            ffmpeg_setup.append("-Development")
        # Python does not perform PowerShell 7's normal edition switch. Let
        # Windows PowerShell discover its own compatible built-in modules.
        setup_env = {key: value for key, value in os.environ.items() if key.upper() != "PSMODULEPATH"}
        run_command(ffmpeg_setup, shell=False, env=setup_env)
    build_dir = os.path.join(os.getcwd(), "build")
    if not os.path.exists(build_dir):
        os.makedirs(build_dir)

    config_type = "Debug" if mode == "debug" else "Release"

    # Configure CMake. On single-config generators (Linux/macOS Make/Ninja)
    # CMAKE_BUILD_TYPE must be set at configure time, not just at build time.
    cmd = ["cmake", "-B", build_dir]
    # Ordinary launches and production packaging never opt into callback profiling.
    cmd.append("-DOPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS=OFF")
    # Production installs must fetch the managed runtime, never depend on system Python.
    cmd.append("-DOPENSTUDIO_ENABLE_EXTERNAL_PYTHON_AI_FALLBACK="
               + ("ON" if mode == "debug" else "OFF"))
    if app_version:
        cmd.append(f"-DOPENSTUDIO_APP_VERSION={app_version}")
    if platform.system() != "Windows":
        cmd.append(f"-DCMAKE_BUILD_TYPE={config_type}")
    tone3000_env_name, tone3000_client_id = get_first_env_value(TONE3000_CLIENT_ID_ENV_NAMES)
    if tone3000_client_id:
        print(f"Using TONE3000 publishable client_id from ${tone3000_env_name}.")
        cmd.append(f"-DOPENSTUDIO_TONE3000_CLIENT_ID_VALUE={tone3000_client_id}")
    else:
        print("No TONE3000 publishable client_id env var found; keeping the existing CMake cache value if one is set.")

    run_command(cmd, shell=False)

    # Build
    run_command(["cmake", "--build", build_dir, "--config", config_type], shell=False)

def _same_frontend_asset(source, packaged):
    # Re-read each launch. A cached match by size and mtime can survive a rebuild.
    if not packaged.is_file() or source.stat().st_size != packaged.stat().st_size:
        return False
    with source.open("rb") as built, packaged.open("rb") as copied:
        while True:
            block = built.read(128 * 1024)
            if block != copied.read(128 * 1024):
                return False
            if not block:
                return True


def verify_packaged_frontend(exe_path):
    """Allow offline fallback only for the frontend just built by this launch."""
    runtime = Path(exe_path).parent
    if platform.system() == "Darwin":
        runtime = runtime.parent / "Resources"
    source = Path("frontend") / "dist"
    packaged = runtime / "webui"
    try:
        if not (source / "index.html").stat().st_size or not any((source / "assets").glob("*.js")):
            raise ValueError("missing frontend entry or scripts")
        for asset in source.rglob("*"):
            if asset.is_file():
                relative = asset.relative_to(source)
                if not _same_frontend_asset(asset, packaged / relative):
                    raise ValueError(f"outdated packaged asset {relative}")
    except (OSError, ValueError) as error:
        raise SystemExit(f"Cannot launch the packaged interface: {error}. Rebuild the Debug app.") from error


def start_vite_server():
    """Return the verified server, or None to launch the current packaged UI."""
    global vite_process
    frontend_dir = os.path.join(os.getcwd(), "frontend")
    print("\n--- Starting Vite Dev Server ---")
    session = secrets.token_hex(16)
    command = [
        get_npm_executable(), "run", "dev", "--", "--host", VITE_DEV_HOST,
        "--port", str(VITE_DEV_PORT), "--strictPort",
    ]
    try:
        vite_process = start_owned_process(
            command, cwd=frontend_dir, shell=False,
            env={**os.environ, "OPENSTUDIO_VITE_DEV_SESSION": session},
        )
    except OSError as error:
        print(f"Unable to start Vite: {error}")
        return None
    print(f"Waiting for Vite to start on {VITE_DEV_URL}...")
    if wait_for_vite_frontend(VITE_DEV_URL, session):
        return vite_process
    stop_owned_process(vite_process)
    vite_process = None
    return None


def run_cpp_app(*, packaged=False):
    """Run the C++ executable"""
    global cpp_process
    exe_path = get_cpp_exe_path("Debug")
    if not os.path.exists(exe_path):
        print(f"ERROR: Executable not found at {exe_path}")
        print("Run 'python build.py dev' first to build the app.")
        sys.exit(1)

    env = os.environ.copy()
    if packaged:
        verify_packaged_frontend(exe_path)
        env.pop("OPENSTUDIO_LAUNCHER_VERIFIED_VITE", None)
        env["OPENSTUDIO_FORCE_PACKAGED_UI"] = "1"
        print("Vite unavailable. Opening the verified local interface without hot reload.", flush=True)
    else:
        env["OPENSTUDIO_LAUNCHER_VERIFIED_VITE"] = "1"
    command = [exe_path]
    mac = platform.system() == "Darwin"
    if mac:
        # A bare Mach-O child can inherit the terminal's privacy identity.
        # LaunchServices must start the signed bundle and own its lifetime.
        bundle = Path(exe_path).parents[2].resolve()
        helper = Path(__file__).resolve().parent / "tools" / "run-macos-debug.swift"
        cache = env.get("SWIFT_MODULE_CACHE_PATH") or str(Path("build").resolve() / "swift-module-cache")
        command = ["/usr/bin/xcrun", "swift", "-module-cache-path", cache, str(helper), str(bundle)]
    print(f"\n--- Launching {exe_path} ---", flush=True)
    cpp_process = start_owned_process(command, env=env)
    
    # Wait for C++ app to finish
    try:
        result = cpp_process.wait()
        if mac and result:
            raise SystemExit(result)
    except KeyboardInterrupt:
        print("\nShutting down...")

def main():
    parser = argparse.ArgumentParser(description="OpenStudio Builder Tool")
    parser.add_argument("mode", choices=["dev", "prod"], help="Build mode: dev or prod")
    parser.add_argument("--run", action="store_true", help="Auto-start Vite and C++ app (dev mode only)")
    parser.add_argument("--version", help="Exact application version (required for prod)")
    parser.add_argument("--notes-file", default="", help="Reviewed release notes (defaults to docs/releases/<version>.md)")
    args = parser.parse_args()

    if args.mode == "dev":
        build_frontend("dev")
        build_backend("debug")
        
        if args.run:
            print("\n" + "="*50)
            print("SINGLE COMMAND DEV MODE")
            print("="*50)
            server = start_vite_server()
            run_cpp_app(packaged=server is None)
        else:
            print("\nBuild Complete. To run:")
            print("1. Manual: cd frontend && npm run dev (then run exe)")
            print("2. Auto:   python build.py dev --run")
    
    elif args.mode == "prod":
        if not args.version:
            parser.error("prod requires --version and reviewed docs/releases/<version>.md")
        version = args.version.removeprefix("v")
        validation = [sys.executable, "tools/validate-release-notes.py", "--version", version]
        if args.notes_file:
            validation.extend(["--notes-file", args.notes_file])
        run_command(validation, shell=False)
        build_frontend("prod")
        build_backend("release", app_version=version)
        app = Path(get_cpp_exe_path("Release"))
        run_command([sys.executable, "tools/verify_tone3000.py", "--build-dir", "build",
                     "--app", str(app.parents[2] if platform.system() == "Darwin" else app)], shell=False)
        if platform.system() in ("Windows", "Linux", "Darwin"):
            with tempfile.TemporaryDirectory(prefix="openstudio-support-") as support_output:
                run_command([sys.executable, "tools/build-support-tool.py", "--version", version,
                             "--output", support_output,
                             "--stage", (str(Path(get_cpp_exe_path("Release")).parents[2]) if platform.system() == "Darwin"
                                         else os.path.dirname(get_cpp_exe_path("Release")))], shell=False)
        run_command([sys.executable, "tools/build-symbols.py", "archive",
                     "--app", get_cpp_exe_path("Release"), "--build-dir", "build"], shell=False)
        print("\nProduction Build Complete.")
        print(f"Run: {get_cpp_exe_path('Release')}")

if __name__ == "__main__":
    main()
