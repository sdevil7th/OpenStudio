"""Verify the two clocks in an unattended hardware-callback recording."""
import argparse
import json
from pathlib import Path

import numpy as np
import soundfile as sf


def timeline_code(frames):
    bits = (frames.astype(np.uint32) ^ np.uint32(0x9E3779B9)) * np.uint32(2654435761)
    return (bits >> 20).astype(np.int32) - 2048


def measure(file, expected_start, expected_frames, offset=0, length=None):
    mismatches = device_gaps = frames = 0
    first_fault = first_device = previous_device = None
    with sf.SoundFile(file) as source:
        if source.channels != 2:
            raise ValueError(f"Expected stereo input, found {source.channels}")
        source.seek(offset)
        for data in source.blocks(blocksize=65536, frames=length if length is not None else -1, dtype="float32"):
            pcm = np.rint(data * 32768).astype(np.int32)
            expected = timeline_code(np.arange(expected_start + frames, expected_start + frames + len(pcm)))
            faults = np.flatnonzero(pcm[:, 0] != expected)
            if len(faults) and first_fault is None:
                first_fault = frames + int(faults[0])
            mismatches += len(faults)
            device = pcm[:, 1] + 16384
            if previous_device is not None:
                device_gaps += int((device[0] - previous_device) % 32768 != 1)
            device_gaps += int(np.count_nonzero(np.diff(device) % 32768 != 1))
            if first_device is None:
                first_device = int(device[0])
            previous_device = int(device[-1])
            frames += len(pcm)
        return dict(file=Path(file).name, rate=source.samplerate, frames=frames, expectedFrames=expected_frames,
                    timelineMismatches=mismatches, firstTimelineFault=first_fault, deviceDiscontinuities=device_gaps,
                    firstDeviceCode=first_device, lastDeviceCode=previous_device,
                    passed=source.samplerate == 48000 and frames == expected_frames
                    and mismatches == 0 and device_gaps == 0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file")
    parser.add_argument("start", type=int)
    parser.add_argument("count", type=int)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--length", type=int)
    args = parser.parse_args()
    print(json.dumps(measure(args.file, args.start, args.count, args.offset, args.length)))
