"""Offline adapter for Meta's CC BY-NC 4.0 DeFormer release.

The installer supplies the licensed local checkout and checkpoint. All model
operations, including STFT, synthesis, overlap-add and sample-rate conversion,
use the official package. This module has no model download path.
"""
from __future__ import annotations

from contextlib import ExitStack
import hashlib
import importlib.util
import math
import os
from pathlib import Path
import shutil
import sys
import tempfile

STEMS = ("drums", "bass", "vocals", "piano", "ac_guitar", "e_guitar", "wind",
         "pitched_perc", "keys", "sitar", "sfx", "strings")
SAMPLE_RATE = 44100
CODE_REVISION = "479901744958475bca09d0c1e52ae088752fb056"
CODE_URL = f"https://codeload.github.com/facebookresearch/DeFormer/zip/{CODE_REVISION}"
CODE_SHA256 = "d8d02877f1f28bed3cec2f9ed9f8ac9619191ea4df3ce95635a34f4ecf473636"
MODEL_REVISION = "5e8783ca563f997dc697bc10c0241a1e42d63ee7"
# facebook/DeFormer LFS metadata at MODEL_REVISION. Do not deserialize an
# unverified .pt file or pass a user-supplied URL to upstream load_model.
CHECKPOINTS = {
    "deformer_m.pt": (610106807, "71e7349625f591af13ecfb2a6dee3411f80609be7066bb278826ef0952d6f7ae"),
    "deformer_s.pt": (184163829, "b29e871046261030f0d8a589d7d5f6db57b5779897cd9c0c4ede0c9f18dd2718"),
    "deformer_paper.pt": (623316505, "817259d48fdd71925e966dde29cfc5a0f018b7733fe054d60080de37d0ad8b81"),
    "deformer_paper_adv.pt": (623319872, "5e7c18ff9bf9c1b5e515fb752f804f79cd1b717744fa0323ab06a58f7609ae98"),
}
# Verify the inference subset even when using an already installed wheel.
_CODE = {
    "__init__.py": "554f0d9e1a6dd15b04e5e0d35779d46bae0ba8852b0b430e9a8b032079a14863",
    "inference.py": "1839de9bf862427d175b2c88853d9eaaec8729d169bf59d17fafb17dbee784d1",
    "model/__init__.py": "e24ae6a9c90508aa5645617413bc29964c8ddbd36c34aec653598fdfff3b3b26",
    "model/blocks.py": "c54d0f99d6a840efecd2193df3fcd00cae3a908691a28bf823534f978f160288",
    "model/deformer.py": "e4e575d8d096bbd3f0b94f3a649c2fb51c6a4da7a58e7f9dac36cec4bde25bf6",
    "model/layers.py": "d99000a01507137754b5301ccdd1581714fd31c1e869dd679d1b3e042498423b",
    "model/sparse.py": "bc08abcebc98ff9f89b0967b67b85df05e4bcb627c4a32a97317a367ebac715f",
}
_BLOCK_SECONDS = 30
_CONTEXT_SECONDS = 4


def _verify_checkpoint(checkpoint):
    path = Path(checkpoint)
    expected = CHECKPOINTS.get(path.name)
    if not expected or path.is_symlink() or not path.is_file() or path.stat().st_size != expected[0]:
        raise ValueError("Select an installed, complete local DeFormer checkpoint.")
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(4 * 1024 ** 2), b""):
            digest.update(chunk)
    if digest.hexdigest() != expected[1]:
        raise ValueError("DeFormer checkpoint verification failed. Repair the installation in AI Tools Setup.")
    return path.resolve(strict=True)


def _upstream(code_root):
    if code_root is None:
        spec = importlib.util.find_spec("deformer")
        if not spec or not spec.origin:
            raise ImportError("Install DeFormer in AI Tools Setup first.")
        folder = Path(spec.origin).parent
    else:
        folder = Path(code_root) / "deformer"
    for name, digest in _CODE.items():
        path = folder / name
        if (path.is_symlink() or not path.is_file() or path.stat().st_size > 1024**2
                or hashlib.sha256(path.read_bytes()).hexdigest() != digest):
            raise ValueError("DeFormer code verification failed. Repair it in AI Tools Setup.")
    # A private package name keeps adjacent tools and ordinary sys.path imports
    # independent of the model installation.
    key = "_openstudio_deformer_" + CODE_REVISION
    if key not in sys.modules:
        spec = importlib.util.spec_from_file_location(key, folder.resolve() / "__init__.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[key] = module
        try:
            spec.loader.exec_module(module)
        except BaseException:
            for name in tuple(sys.modules):
                if name == key or name.startswith(key + "."):
                    del sys.modules[name]
            raise
    return sys.modules[key]


def _metal_capacity():
    try:
        return os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (AttributeError, OSError, ValueError):
        return 0


def _device(torch, request):
    if request not in ("auto", "cpu", "cuda", "rocm", "mps"):
        raise ValueError("Unknown DeFormer device.")
    if request == "cpu":
        return "cpu"
    if request in ("auto", "cuda", "rocm") and torch.cuda.is_available():
        if request != "rocm" or getattr(torch.version, "hip", None):
            return "cuda"  # PyTorch exposes ROCm through torch.cuda too.
    if request in ("auto", "mps") and torch.backends.mps.is_available():
        # The full M checkpoint's Metal working set can exhaust a 16 GiB Mac
        # before PyTorch returns an exception. Keep that host on bounded CPU.
        if request == "auto" and _metal_capacity() < 32 * 1024**3:
            return "cpu"
        return "mps"
    if request == "auto":
        return "cpu"
    raise RuntimeError(f"DeFormer cannot use {request} on this machine. Select CPU or Auto.")


def _device_name(torch, device):
    # PyTorch uses its CUDA API for HIP. Keep the progress label accurate.
    if str(device).split(":")[0] == "cuda":
        return "ROCm" if getattr(torch.version, "hip", None) else "CUDA"
    return str(device).upper()


def _bound_inference(model, budget=32 * 1024**2):
    """Limit activations. All interacting tokens stay in the same forward pass."""
    import torch
    from types import MethodType

    class SlicedRows(torch.nn.Module):
        def __init__(self, layer):
            super().__init__()
            self.layer = layer

        def forward(self, x):
            # Only the final channel axis interacts in a residual MLP.
            # In attention slice the batch, never the joint sequence.
            mlp = type(self.layer).__name__ == "ResidualMLP"
            axis = max(range(x.ndim-1), key=lambda i: x.shape[i]) if mlp else 0
            cost = x.numel() // x.shape[axis] * 8
            if not mlp:
                cost = max(cost, self.layer.attn.num_heads * x.shape[1] ** 2)
            rows = max(1, budget // (cost * x.element_size()))
            if rows >= x.shape[axis]:
                return self.layer(x)
            # These residual inputs have no other consumer in the pinned
            # network. Recycle a row only after its residual has been added.
            result = x if torch.is_inference_mode_enabled() else torch.empty_like(x)
            for start in range(0, x.shape[axis], rows):
                count = min(rows, x.shape[axis]-start)
                result.narrow(axis, start, count).copy_(self.layer(x.narrow(axis, start, count)))
                if x.is_mps:
                    torch.mps.synchronize()
            return result

    for parent in list(model.modules()):
        for name, child in list(parent.named_children()):
            if type(child).__name__ in ("ResidualAttention", "ResidualMLP"):
                setattr(parent, name, SlicedRows(child).eval())

    # The upstream decoder repeats the entire skip for 12 independent
    # readouts. Each slot has its own last layer, in the original slot order.
    def decode(self, x, levels, rows_per_item, summed_readout=False):
        if summed_readout or rows_per_item != self.n_slots or x.shape[0] != self.n_slots:
            raise ValueError("DeFormer requires one inference window per batch.")
        outputs = []
        for index, slot in enumerate(self.upsamplers[-1].slots):
            value = x[index:index+1]
            for fusion, up, (skip, sizes, sizes_in) in zip(self.fusions, self.upsamplers, reversed(levels)):
                value = fusion(value, skip)
                value = (slot if up is self.upsamplers[-1] else up)(value, sizes, sizes_in)
            outputs.append(value)
            if x.is_mps:
                torch.mps.synchronize()
        return torch.cat(outputs, dim=0)

    if hasattr(model, "_decode"):
        model._decode = MethodType(decode, model)


def _publish(files, targets):
    created = []
    try:
        for name, path in targets.items():
            try:
                os.link(files[name], path)
                created.append(path)
            except FileExistsError:
                raise
            except OSError:
                # A removable volume may not support hard links.
                with files[name].open("rb") as src, path.open("xb") as dst:
                    created.append(path)
                    shutil.copyfileobj(src, dst, length=1024**2)
    except BaseException:
        for path in created:
            path.unlink(missing_ok=True)
        raise


def _interval(source, offset, duration):
    rate = source.samplerate
    if not math.isfinite(offset) or offset < 0 or offset > source.frames / rate:
        raise ValueError("Invalid DeFormer start time.")
    first = round(offset * rate)
    if duration is not None and (not math.isfinite(duration) or duration <= 0
                                 or duration > (source.frames + 1) / rate):
        raise ValueError("Invalid DeFormer duration.")
    count = source.frames - first if duration is None else round(duration * rate)
    if count <= 0 or first + count > source.frames:
        raise ValueError("The selected DeFormer range lies outside the source recording.")
    return first, count


def _render(model, upstream, source, files, report, first, total):
    import numpy as np
    import soundfile as sf
    import torch

    cfg = model.cfg
    if (cfg.sample_rate != SAMPLE_RATE or cfg.segment_samples != 4 * SAMPLE_RATE
            or cfg.audio_channels != 2 or tuple(cfg.sources) != STEMS):
        raise ValueError("Incompatible DeFormer audio configuration or stem order.")
    separator = upstream.Separator(model, overlap=0.5, batch_size=1)
    device_name = _device_name(torch, separator.device)
    rate = source.samplerate
    # Whole-song accumulation otherwise allocates all twelve stereo stems twice.
    # Start each context block on the same two-second hop grid as the full song.
    # Four seconds of context keep artificial edges outside retained samples.
    size, guard = _BLOCK_SECONDS * rate, _CONTEXT_SECONDS * rate
    with ExitStack() as stack, torch.inference_mode():
        writers = {key: stack.enter_context(sf.SoundFile(str(path), "w", samplerate=rate,
                   channels=2, format="WAV", subtype="FLOAT")) for key, path in files.items()}
        for start in range(0, total, size):
            stop = min(start + size, total)
            left, right = max(0, start - guard), min(total, stop + guard)
            source.seek(first + left)
            block = source.read(right-left, dtype="float32", always_2d=True)
            if len(block) != right-left or not np.isfinite(block).all():
                raise ValueError("The source audio is incomplete or contains invalid samples.")
            wave = torch.from_numpy(np.ascontiguousarray(block.T))
            if wave.shape[0] == 1:
                wave = wave.repeat(2, 1)
            # Upstream computes all slots in each network pass. Report those
            # passes without replacing the upstream overlap or weighting code.
            windows = 0
            def step(fraction, label):
                covered = max(start, min(stop, left + (windows + fraction) * 2 * rate))
                report(0.1 + 0.88 * covered / total,
                       f"Separating on {device_name} · window {windows+1} · {label}")

            def window_done(_module, _inputs, _outputs):
                nonlocal windows
                windows += 1
                covered = max(start, min(stop, left + windows * 2 * rate))
                report(0.1 + 0.88 * covered / total, f"Separating on {device_name}")
            # The first full window can take minutes on CPU. Report progress
            # from actual completed network layers instead of a running timer.
            layers = getattr(getattr(model, "bottleneck", None), "blocks", ())
            with ExitStack() as hooks:
                hooks.enter_context(model.register_forward_hook(window_done))
                hooks.enter_context(model.register_forward_pre_hook(
                    lambda *_: step(0, "reading audio")))
                for index, layer in enumerate(layers, 1):
                    hooks.enter_context(layer.register_forward_hook(
                        lambda *_, i=index: step(i/(len(layers)+1), f"step {i} of {len(layers)}")))
                outputs = separator.separate(wave, sample_rate=rate, stems=list(files))
            for key, writer in writers.items():
                signal = outputs[key]
                if tuple(signal.shape) != (2, right-left):
                    raise ValueError("DeFormer did not return the original number of stereo frames.")
                audio = signal[:, start-left:stop-left].cpu().numpy().T
                if not np.isfinite(audio).all():
                    raise ValueError("DeFormer returned non-finite samples.")
                writer.write(audio)
            del outputs, audio, signal
            report(0.1 + 0.88 * stop / total, f"Separated {stop} of {total} frames")


def separate(input_path, output_dir, checkpoint, *, device="auto", stems=None, progress=None, code_root=None,
             offset=0.0, duration=None):
    """Write original-rate stereo WAVs for the selected range, returning paths by stem ID.

    offset and duration are seconds rounded to the nearest source frame. A missing
    duration selects the remaining audio. Progress accepts (fraction, message).
    """
    selected = STEMS if stems is None else tuple(stems)
    if not selected or any(key not in STEMS for key in selected) or len(set(selected)) != len(selected):
        raise ValueError("Choose one or more distinct DeFormer stem IDs.")
    directory = Path(output_dir).resolve()
    targets = {key: directory / f"{key}.wav" for key in selected}
    if any(path.exists() or path.is_symlink() for path in targets.values()):
        raise FileExistsError("Choose a new folder for DeFormer stems. Existing files will not be overwritten.")
    report = progress or (lambda fraction, message: None)
    report(0.01, "Verifying DeFormer")
    path = _verify_checkpoint(checkpoint)
    upstream = _upstream(code_root)
    import soundfile as sf
    import torch

    backend = _device(torch, device)
    with sf.SoundFile(str(input_path)) as source:
        if source.channels not in (1, 2) or source.frames <= 0:
            raise ValueError("Choose a non-empty mono or stereo recording.")
        first, count = _interval(source, offset, duration)
        directory.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=directory, prefix=".deformer-") as temp:
            files = {name: Path(temp) / target.name for name, target in targets.items()}
            device_name = _device_name(torch, backend)
            report(0.05, f"Loading DeFormer on {device_name}")
            try:
                model = upstream.load_model(path, device=backend)
                if backend in ("cpu", "mps") or device_name == "ROCm":
                    _bound_inference(model)
                _render(model, upstream, source, files, report, first, count)
            except (NotImplementedError, RuntimeError) as exc:
                if device != "auto" or backend == "cpu" or not any(
                        tag in str(exc).lower() for tag in ("mps", "metal", "cuda", "hip", "bfloat16")):
                    raise
            else:
                backend = None
            if backend is not None:
                model = None
                report(0.05, "Accelerator unavailable for DeFormer. Retrying on CPU.")
                model = upstream.load_model(path, device="cpu")
                _bound_inference(model)
                _render(model, upstream, source, files, report, first, count)
            for file in files.values():
                info = sf.info(str(file))
                if info.frames != count or info.channels != 2 or info.samplerate != source.samplerate:
                    raise ValueError("The separated audio failed the alignment check.")
            _publish(files, targets)
    report(1.0, "DeFormer separation complete")
    return {name: str(path) for name, path in targets.items()}
