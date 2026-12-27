"""One managed ACE Music operation in OpenStudio's native owned process tree.

Run with Python -I -S. Only trusted, adjacent scripts are imported. The
foreground command never detaches. Its model workers are additionally
covered by ACE Music's Windows job or POSIX parent watchdog.
"""

from __future__ import annotations

import argparse
import http.client
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ace_music_flash as flash


START_TIMEOUT = 40 * 60  # A first NVIDIA compile can take over 20 minutes.
STOP_TIMEOUT = 14
# The executor can acknowledge shutdown while a non-interruptible GPU
# initialization is in flight. It joins that thread before releasing memory.
WARMUP_STOP_TIMEOUT = 180
POLL_SECONDS = 0.2
HEARTBEAT = 5
LOOPBACK = "127.0.0.1"
INSTALL_STATUS = {
    "missing": "Install ACE Music V1 Flash to start a local service.",
    "available": "Local Flash files found. Verify them to use this installation.",
    "incomplete": "Repair the incomplete Flash installation.",
    "installed": "Flash is installed and ready to start.",
}


class ServiceError(Exception):
    """An error that can be shown without exposing paths, prompts or logs."""


def emit(state, message, progress=None):
    event = {"state": state, "message": message}
    if progress is not None:
        event["progress"] = min(1.0, max(0.0, float(progress)))
    print(json.dumps(event, allow_nan=False), flush=True)


def check_port(port):
    # This is a courtesy check. The pinned foreground command binds exactly
    # the named port and fails if another process wins the race.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if os.name == "nt":
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((LOOPBACK, port))
        except OSError as exc:
            raise ServiceError(f"Local port {port} is unavailable. Check for an existing ACE Music service.") from exc


def windows_owns_connection(sock, pid):
    """Check the accepted TCP connection, not just the listener on its port.

    Windows starts this supervisor without a console, so Ctrl+C cannot be
    targeted safely. Verify the server endpoint before sending shutdown over
    the exact same connection. Fail closed if the table cannot be queried.
    """
    import ctypes

    query = ctypes.WinDLL("iphlpapi").GetExtendedTcpTable
    query.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32), ctypes.c_int,
                      ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
    query.restype = ctypes.c_uint32
    size = ctypes.c_uint32(0)
    table = None
    for _ in range(4):
        # AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS. The table can grow
        # between querying the byte count and copying its contents.
        result = query(table, ctypes.byref(size), 0, socket.AF_INET, 4, 0)
        if result == 0 and table is not None:
            break
        if result != 122 or not 4 <= size.value <= 16 * 1024 * 1024:
            return False
        table = ctypes.create_string_buffer(size.value)
    else:
        return False
    if sock.getpeername()[0] != LOOPBACK or sock.getsockname()[0] != LOOPBACK:
        return False
    # MIB_TCPROW_OWNER_PID contains six DWORDs. The addresses and ports
    # are stored in network byte order, and the PID is in host byte order.
    row = struct.Struct("<6I")
    count = struct.unpack_from("<I", table)[0]
    if count > (len(table) - 4) // row.size:
        return False
    local = int.from_bytes(socket.inet_aton(LOOPBACK), "little")
    server_port = socket.htons(sock.getpeername()[1])
    client_port = socket.htons(sock.getsockname()[1])
    established = (5, local, server_port, local, client_port, pid)
    return any(row.unpack_from(table, 4 + i * row.size) == established for i in range(count))


def has_work(info):
    return (info.get("busy") is not False or info.get("readiness") == "profiling"
            or any(info.get(key) for key in ("running", "current", "queued")))


def request_stop(child, port):
    """Only submit a stop for a verified idle child. Never switch endpoints."""
    conn = http.client.HTTPConnection(LOOPBACK, port, timeout=1.5)
    try:
        conn.connect()
        conn.auto_open = False  # Forbid an implicit reconnect if this socket closes.
        if os.name == "nt" and not windows_owns_connection(conn.sock, child.pid):
            return False
        conn.request("GET", "/api/info")
        with conn.getresponse() as response:
            if response.status != 200:
                return False
            data = response.read(262145)
            if len(data) > 262144 or has_work(flash.object_from_json(data)):
                return False
        if child.poll() is not None:
            return True
        if os.name != "nt":
            # The foreground CLI handles SIGTERM with the same clean shutdown.
            child.terminate()
            return True
        # Do not transparently retry an HTTP/1.0 or Connection: close reply
        # on a fresh socket. That endpoint could have a different owner.
        if conn.sock is None:
            return False
        conn.request("POST", "/api/shutdown", b"{}", {"Content-Type": "application/json"})
        with conn.getresponse() as reply:
            return reply.status == 202
    except (OSError, http.client.HTTPException, flash.FlashError):
        return False
    finally:
        conn.close()


def launch(installation, root, port, env, worker_args):
    program = installation.executable(root)
    if not program.is_absolute() or not program.is_file():
        raise ServiceError("The verified ACE Music program is missing. Repair the installation.")
    precision = ["--bits", "16"] if sys.platform == "darwin" else ["--precision", "bf16"]
    args = [str(program), "serve", "--model", "flash", "--models", str(root / "models"),
            "--out", str(root / "songs"), "--port", str(port), *precision, "--staged", *worker_args]
    env["ACEMUSIC_HOST"] = f"http://{LOOPBACK}:{port}"
    # The native owner controls the process tree. No shell, detached process,
    # user-selected executable, project-supplied flags or redirected machine.
    return subprocess.Popen(args, cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.PIPE, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def watch_listener(stream, port, announced):
    # This line belongs to the pinned service after its exclusive bind. Drain
    # stderr to prevent pipe stalls, but never forward or retain user logs.
    marker = f"acemusic Rust service at http://{LOOPBACK}:{port}".encode()
    with stream:
        while line := stream.readline(4096):
            if line.strip() == marker:
                announced.set()


def stop(child, port, serving, *, warming=False):
    if child.poll() is None:
        if serving:
            if not request_stop(child, port):
                return False
        else:
            # Still preparing the executor. No server has accepted requests.
            child.terminate()
    emit("stopping", "Cancelling startup. Flash may need to finish loading before it closes."
         if warming else "Stopping the local Flash service…")
    try:
        child.wait(timeout=WARMUP_STOP_TIMEOUT if warming else STOP_TIMEOUT)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait(timeout=1)
        raise ServiceError("The Flash service did not exit cleanly. Check ACE Music before restarting.")
    emit("stopped", "The local Flash service stopped.")
    return True


def supervise(installation, root, marker):
    port = flash.local_port()
    if marker.exists():
        emit("stopped", "Flash startup cancelled.")
        return
    emit("starting", "Checking the local Flash installation…")
    check_port(port)
    installation.verify_installation(root)
    if marker.exists():
        emit("stopped", "Flash startup cancelled.")
        return
    # The cold-start GPU probe may take several seconds. Honour Stop even
    # when it arrives while the driver is initialising.
    try:
        env, worker_args = installation.service_config(root)
    except (RuntimeError, OSError, ValueError):
        if not marker.exists():
            raise
        emit("stopped", "Flash startup cancelled.")
        return
    if marker.exists():
        emit("stopped", "Flash startup cancelled.")
        return
    service = flash.LocalService(port)
    child = launch(installation, root, port, env, worker_args)
    announced = threading.Event()
    reader = threading.Thread(target=watch_listener, args=(child.stderr, port, announced), daemon=True)
    reader.start()
    ready = False
    deadline = time.monotonic() + START_TIMEOUT
    next_update = next_probe = 0.0
    refused_stop = False
    try:
        while child.poll() is None:
            if not marker.exists():
                refused_stop = False
            elif not refused_stop:
                if stop(child, port, announced.is_set(), warming=not ready):
                    return
                # Refuse rather than interrupt a song being made in another app.
                # The parent supplied a dedicated, empty stop marker for this run.
                if marker.is_file() and not marker.is_symlink() and marker.stat().st_size == 0:
                    marker.unlink(missing_ok=True)
                else:
                    refused_stop = True
                emit("ready" if ready else "starting",
                     "Could not confirm Flash is idle. Finish any active song and try stopping again.")
            now = time.monotonic()
            if not ready and now >= deadline:
                raise ServiceError("Flash took too long to load. Check device memory and restart.")
            if not ready and now >= next_probe and announced.is_set():
                try:
                    service.check(require_idle=False)
                except flash.Loading:
                    pass
                except flash.Blocked as exc:
                    raise ServiceError(str(exc)) from exc
                except flash.FlashError:
                    # Model startup can briefly occupy the service. Keep
                    # checking until the bounded deadline or child exit.
                    pass
                else:
                    if child.poll() is not None:
                        break
                    ready = True
                    emit("ready", "ACE Music V1 Flash is ready.", 1.0)
                next_probe = time.monotonic() + 1.0
            if not ready and now >= next_update:
                emit("starting", "Loading Flash. The first startup can take several minutes.")
                next_update = now + HEARTBEAT
            time.sleep(POLL_SECONDS)
        raise ServiceError("Flash exited unexpectedly. Check device memory and the installation, then retry.")
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=2)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=1)
        reader.join(timeout=0.5)


def perform(installation, action, root, marker):
    if not root.is_absolute() or root == root.parent:
        raise ServiceError("Select a dedicated local folder for ACE Music V1 Flash.")
    if action == "status":
        state = installation.inspect_installation(root)
        if state not in INSTALL_STATUS:
            raise ServiceError("Could not check the local Flash installation.")
        emit(state, INSTALL_STATUS[state])
    elif action == "install":
        check_port(flash.local_port())
        emit("installing", "Checking Flash files and available storage…", 0)
        installation.install(root, lambda message, progress: emit("installing", message, progress))
        installation.verify_installation(root)
        emit("installed", INSTALL_STATUS["installed"], 1.0)
    else:
        if marker is None or not marker.is_absolute():
            raise ServiceError("Flash needs a local cancellation marker. Retry from AI Tools Setup.")
        supervise(installation, root, marker)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--action", required=True, choices=("install", "start", "status"))
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--stop-file", type=Path)
    args = parser.parse_args()
    try:
        import ace_music_install as installation
        perform(installation, args.action, args.root, args.stop_file)
        return 0
    except (RuntimeError, ServiceError, flash.FlashError) as exc:
        # Installation and connector errors contain user-facing messages.
        emit("error", str(exc))
    except (OSError, subprocess.SubprocessError, ImportError, ValueError):
        emit("error", "Could not run the Flash connector. Check the installation and available storage.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
