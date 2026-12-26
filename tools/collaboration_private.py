"""Windows user-scope credential storage; never put tokens in argv/projects/logs."""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import uuid


def plain(path):
    path = Path(path).absolute()
    for part in (path, *path.parents):
        if part.is_symlink() or part.exists() and getattr(part.stat(), "st_file_attributes", 0) & 0x400:
            raise ValueError("Linked collaboration storage is unsupported.")
    return path


def atomic(path, data):
    path = plain(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    stage = path.with_name(path.name + "." + uuid.uuid4().hex + ".pending")
    try:
        with stage.open("xb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        stage.replace(path)
    finally:
        stage.unlink(missing_ok=True)


def crypt(data, protect=False):
    if os.name != "nt":
        raise ValueError("This prototype requires Windows user-scope credential encryption.")
    class Blob(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]
    source_buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source, result = Blob(len(data), source_buffer), Blob()
    lib = ctypes.WinDLL("crypt32", use_last_error=True)
    if protect:
        function = lib.CryptProtectData
        function.argtypes = [ctypes.POINTER(Blob), wintypes.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
        ok = function(ctypes.byref(source), "OpenStudio collaboration credentials", None, None, None, 1, ctypes.byref(result))
    else:
        function = lib.CryptUnprotectData
        function.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
        ok = function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result))
    if not ok:
        raise ValueError("Collaboration credentials cannot be protected/read by this Windows user.")
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.LocalFree.argtypes = [ctypes.c_void_p]
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.memset(result.data, 0, result.size)
        kernel.LocalFree(result.data)


def seal(path, value):
    atomic(path, crypt(json.dumps(value, ensure_ascii=True, separators=(",", ":")).encode(), True))


def unseal(path):
    path = plain(path)
    if not path.is_file() or path.stat().st_size > 2 * 1024 * 1024:
        raise ValueError("The retained collaboration connection is missing or oversized.")
    return json.loads(crypt(path.read_bytes()))
