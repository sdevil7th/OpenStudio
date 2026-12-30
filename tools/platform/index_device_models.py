"""Regenerate numeric tensor offsets and page digests. No weights in the app.
Run offline with the pinned originals and a private weights-only PyTorch runtime.
"""
import hashlib
import io
import json
from pathlib import Path
import struct
import sys
import zipfile

import torch

PINS = {
    "BS-Roformer-SW.ckpt": "24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e",
    "deformer_s.pt": "b29e871046261030f0d8a589d7d5f6db57b5779897cd9c0c4ede0c9f18dd2718",
    "deformer_m.pt": "71e7349625f591af13ecfb2a6dee3411f80609be7066bb278826ef0952d6f7ae",
}
PAGE = 4 * 1024**2


def index(path):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != PINS[path.name]:
        raise ValueError(f"Unrecognized checkpoint {path.name}")
    pages = [hashlib.sha256(data[i:i + PAGE]).hexdigest() for i in range(0, len(data), PAGE)]
    locations = {}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for item in archive.infolist():
            if "/data/" not in item.filename:
                continue
            assert item.compress_type == zipfile.ZIP_STORED
            start = item.header_offset
            start += 30 + sum(struct.unpack_from("<HH", data, start + 26))
            assert start % 4 == 0
            end = start + item.file_size
            locations[hashlib.sha256(memoryview(data)[start:end]).digest()] = start
    weights = torch.load(io.BytesIO(data), weights_only=True, map_location="cpu")
    layout = {}
    for name, parameter in weights.get("model", weights).items():
        assert parameter.dtype == torch.float32 and parameter.is_contiguous()
        raw = memoryview(parameter.numpy()).cast("B")
        start = locations[hashlib.sha256(raw).digest()]
        assert raw == memoryview(data)[start:start + len(raw)]
        layout[name] = [start, *parameter.shape]
    return {"file": path.name, "size": len(data), "pages": pages, "tensors": layout}


if __name__ == "__main__":
    result = [index(Path(sys.argv[1]) / name) for name in PINS]
    destination = Path(__file__).resolve().parents[2] / "frontend/web/deviceStems"
    for i, model in enumerate(result):
        (destination / ("bs.json", "small.json", "medium.json")[i]).write_text(
            json.dumps(model, separators=(",", ":")).replace(',"', ',\n"') + "\n")
        print(model["file"], model["size"], len(model["tensors"]), "verified tensors")
