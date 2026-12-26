"""Native credential storage over the dedicated, inherited worker socket."""
import os
import struct


def _read(count):
    parts = bytearray()
    while count:
        chunk = os.read(0, count)
        if not chunk:
            raise ValueError("The private credential channel closed.")
        parts.extend(chunk)
        count -= len(chunk)
    return bytes(parts)


def crypt(data, protect=False):
    if not 0 < len(data) <= 2 * 1024**2:
        raise ValueError("Invalid credential length.")
    frame = memoryview(struct.pack(">BI", int(protect), len(data)) + data)
    while frame:
        count = os.write(0, frame)
        if count <= 0:
            raise ValueError("The private credential channel is unavailable.")
        frame = frame[count:]
    length, = struct.unpack(">I", _read(4))
    if not 0 < length <= 2 * 1024**2:
        raise ValueError("Invalid credential response.")
    return _read(length)
