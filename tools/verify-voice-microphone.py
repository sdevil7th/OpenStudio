"""Windows capture-device probe. Default mode enumerates and queries formats only.

An operator can explicitly record eight seconds into memory with --capture and
the exact device name printed by discovery. The report contains signal levels
and timing only. The JUCE recorder/enrollment test lives in the native speech
regression and uses a synthetic signal with known samples.
"""
import argparse
import ctypes
from ctypes import wintypes
import json
import math
from pathlib import Path
import sys
import time


class WaveInCaps(ctypes.Structure):
    _fields_ = [("mid", wintypes.WORD), ("pid", wintypes.WORD), ("version", wintypes.DWORD),
                ("name", wintypes.WCHAR * 32), ("formats", wintypes.DWORD),
                ("channels", wintypes.WORD), ("reserved", wintypes.WORD)]


class Format(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("tag", wintypes.WORD), ("channels", wintypes.WORD), ("rate", wintypes.DWORD),
                ("bytes_per_second", wintypes.DWORD), ("align", wintypes.WORD),
                ("bits", wintypes.WORD), ("extra", wintypes.WORD)]


class Header(ctypes.Structure):
    _fields_ = [("data", ctypes.c_void_p), ("size", wintypes.DWORD), ("received", wintypes.DWORD),
                ("user", ctypes.c_size_t), ("flags", wintypes.DWORD), ("loops", wintypes.DWORD),
                ("next", ctypes.c_void_p), ("reserved", ctypes.c_size_t)]


def get_driver():
    mm = ctypes.WinDLL("winmm")
    mm.waveInGetDevCapsW.argtypes = [ctypes.c_size_t, ctypes.POINTER(WaveInCaps), wintypes.UINT]
    mm.waveInOpen.argtypes = [ctypes.POINTER(wintypes.HANDLE), wintypes.UINT, ctypes.POINTER(Format),
                              ctypes.c_size_t, ctypes.c_size_t, wintypes.DWORD]
    for name in ("waveInPrepareHeader", "waveInAddBuffer", "waveInUnprepareHeader"):
        getattr(mm, name).argtypes = [wintypes.HANDLE, ctypes.POINTER(Header), wintypes.UINT]
    for name in ("waveInStart", "waveInReset", "waveInClose"):
        getattr(mm, name).argtypes = [wintypes.HANDLE]
    return mm


def require(code, action):
    if code:
        raise RuntimeError(f"{action} failed with Windows MMRESULT {code}")


def pcm(channels):
    return Format(1, channels, 48000, 48000 * channels * 2, channels * 2, 16, 0)


def devices(mm):
    rows = []
    for index in range(mm.waveInGetNumDevs()):
        caps = WaveInCaps()
        require(mm.waveInGetDevCapsW(index, ctypes.byref(caps), ctypes.sizeof(caps)), "Read device capabilities")
        supported = [channels for channels in (1, 2)
                     if mm.waveInOpen(None, index, ctypes.byref(pcm(channels)), 0, 0, 1) == 0]
        rows.append({"index": index, "name": caps.name, "pcm48kChannels": supported})
    return rows


def capture(mm, device):
    channels = device["pcm48kChannels"]
    if not channels:
        raise RuntimeError("The selected endpoint did not report 48 kHz PCM support")
    fmt = pcm(channels[0])
    frames = 8 * fmt.rate
    samples = (ctypes.c_int16 * (frames * fmt.channels))()
    header = Header(data=ctypes.addressof(samples), size=ctypes.sizeof(samples))
    handle = wintypes.HANDLE()
    prepared = False
    try:
        require(mm.waveInOpen(ctypes.byref(handle), device["index"], ctypes.byref(fmt), 0, 0, 0), "Open chosen input")
        require(mm.waveInPrepareHeader(handle, ctypes.byref(header), ctypes.sizeof(header)), "Prepare capture")
        prepared = True
        require(mm.waveInAddBuffer(handle, ctypes.byref(header), ctypes.sizeof(header)), "Queue capture")
        require(mm.waveInStart(handle), "Start capture")
        deadline = time.monotonic() + 12
        while not header.flags & 1 and time.monotonic() < deadline:
            time.sleep(.02)
        require(mm.waveInReset(handle), "Stop capture")
        if header.received != header.size:
            raise RuntimeError(f"Received {header.received // fmt.align} of {frames} input frames")
        peaks = [0] * fmt.channels
        energies = [0] * fmt.channels
        for i, sample in enumerate(samples):
            ch = i % fmt.channels
            peaks[ch] = max(peaks[ch], abs(sample))
            energies[ch] += sample * sample
        def db(value):
            return round(20 * math.log10(value / 32768), 2) if value else None
        return {"frames": frames, "rate": fmt.rate, "channels": fmt.channels,
                "peakDbfs": [db(x) for x in peaks], "rmsDbfs": [db(math.sqrt(x/frames)) for x in energies],
                "signalDetected": max(peaks) > 32, "audioRetained": False}
    finally:
        if handle:
            mm.waveInReset(handle)
            if prepared:
                mm.waveInUnprepareHeader(handle, ctypes.byref(header), ctypes.sizeof(header))
            mm.waveInClose(handle)
        ctypes.memset(ctypes.addressof(samples), 0, ctypes.sizeof(samples))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--capture", action="store_true")
    parser.add_argument("--device", help="Exact name returned by discovery")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if sys.platform != "win32":
        parser.error("Windows Audio input is required")
    if args.capture and not args.device:
        parser.error("Supply the exact input name with --device to record")
    driver = get_driver()
    listing = devices(driver)
    report = {"devices": listing, "captureRequested": args.capture}
    if args.capture:
        matches = [row for row in listing if row["name"] == args.device]
        if len(matches) != 1:
            parser.error("The supplied name must select exactly one device")
        print(f"Recording eight seconds from {args.device} in five seconds", flush=True)
        time.sleep(5)
        if devices(driver) != listing:
            raise RuntimeError("The audio endpoints changed. Check the selected input again.")
        report["result"] = capture(driver, matches[0])
    encoded = json.dumps(report, indent=2, ensure_ascii=False)
    print(encoded)
    if args.report:
        args.report.write_text(encoded + "\n", encoding="utf-8")
    return 0 if not args.capture or report["result"]["signalDetected"] else 1


if __name__ == "__main__":
    sys.exit(main())
