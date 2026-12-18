"""Measure one or two fixed, five-second MiniMax Music 3 takes on Apple Silicon.

Run only in a disposable process with the pinned OpenStudio worker environment.
Every stage is single-use. This test deliberately excludes longer requests,
persistent workers and the app's installation and preflight logic.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import mmap
import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path

import psutil

GIB = 1 << 30
START = time.monotonic()
# Pinned snapshot fbdf52fbaaca799592917417eb05f1899f1255ec. The digest covers only
# configs, tensor headers and lengths. Use an independently verified local pack.
FINGERPRINT = "57be6d8a0f20d1a8a32a49ae82922ebeb9a9c1d8abbb79482df4337ae2d0efc9"
COMPONENTS = ("language_model", "rvq_depth_decoder", "condition_encoder", "transformer", "vocoder")
PROMPT = "A mellow acoustic song with a clear solo vocal and gentle guitar."
LYRICS = "[verse]\nMorning light upon the sea\nA quiet song comes back to me"
DURATION = 5
SEED = 123
SEED_PCM = {
    SEED: "2f42f8faf2a2bbb0d5a7878adc2270ad2f376e30dec81b10958bbf51c4bad833",
    124: "fa79703991d644659a058a7d2b35eb008c6dfac1205daf15d128e0106e09d620",
}
STEPS = 30
PAGE = 16384  # macOS arm64


def report(event, **fields):
    scope = "worker" if "--supervised-by" in sys.argv else "supervisor"
    print(
        json.dumps(dict(event=event, scope=scope, t=round(time.monotonic() - START, 3), **fields)),
        flush=True,
    )


def verify_pack(root):
    """Verify the pinned files before constructing the local pipeline."""
    manifest = Path(__file__).with_name("minimax_metal.sha256")
    records = manifest.read_text(encoding="ascii").splitlines()
    if len(records) != 23:
        raise ValueError("Incomplete QA model manifest")
    for line in records:
        digest, name = line.split("  ", 1)
        with (root / name).open("rb") as src:
            if hashlib.file_digest(src, "sha256").hexdigest() != digest:
                raise ValueError(f"Incorrect MiniMax Music 3 file {name}")
    report("verified", files=len(records))


def read_metadata(root):
    configs = ["modular_model_index.json", "scheduler/scheduler_config.json"]
    configs.extend(f"{n}/config.json" for n in COMPONENTS)
    data = {"shards": {}, "configs": {}}
    for path in configs:
        if (root / path).stat().st_size > 65536:
            raise ValueError(f"Unexpected config size {path}")
        data["configs"][path] = json.loads((root / path).read_text(encoding="utf-8"))
    for name in COMPONENTS:
        for f in sorted((root / name).glob("*.safetensors")):
            if len(data["shards"]) >= 9:
                raise ValueError("Unexpected extra shards")
            with f.open("rb") as src:
                size = int.from_bytes(src.read(8), "little")
                if size > 1 << 20:
                    raise ValueError("Unexpected tensor header size")
                data["shards"][f.relative_to(root).as_posix()] = dict(
                    length=f.stat().st_size, header=base64.b64encode(src.read(size)).decode("ascii")
                )
    return data


@dataclass(frozen=True)
class Weight:
    path: Path
    offset: int
    shape: tuple
    dtype: object
    length: int

    def map(self, start=0, stop=None):
        import torch

        stop = self.shape[0] if stop is None else stop
        if not (0 <= start < stop <= self.shape[0]):
            raise ValueError("Invalid tensor range")
        row = self.length // self.shape[0]
        begin = self.offset + start * row
        offset = begin - (begin % mmap.ALLOCATIONGRANULARITY)
        length = (stop - start) * row
        # Private copy-on-write view. torch.frombuffer keeps the mapping alive
        # until its final consumer releases the tensor, never mutating the file.
        with self.path.open("rb") as f:
            view = mmap.mmap(f.fileno(), begin - offset + length, access=mmap.ACCESS_COPY, offset=offset)
        return torch.frombuffer(
            view, dtype=self.dtype, count=length // self.dtype.itemsize, offset=begin - offset
        ).view(stop - start, *self.shape[1:])


def inspect_metadata(root, data):
    import torch

    digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    if digest != FINGERPRINT:
        raise ValueError(f"Unqualified snapshot metadata {digest}")
    tensors = {n: {} for n in COMPONENTS}
    for path, shard in data["shards"].items():
        header = base64.b64decode(shard["header"])
        component = path.split("/")[0]
        entries = tensors[component]
        regions = []
        for key, spec in json.loads(header).items():
            if key == "__metadata__":
                continue
            dtype = {"BF16": torch.bfloat16, "F32": torch.float32}[spec["dtype"]]
            begin, end = spec["data_offsets"]
            shape = tuple(spec["shape"])
            if (
                not shape
                or min(shape) < 1
                or key in entries
                or end - begin != math.prod(shape) * dtype.itemsize
            ):
                raise ValueError(f"Malformed tensor {key}")
            entries[key] = Weight(root / path, len(header) + 8 + begin, shape, dtype, end - begin)
            regions.append((begin, end))
        cursor = 0
        for begin, end in sorted(regions):
            if begin != cursor:
                raise ValueError(f"Invalid shard offsets {path}")
            cursor = end
        if cursor + len(header) + 8 != shard["length"]:
            raise ValueError(f"Wrong shard length {path}")
    return tensors


def skeleton(name, config):
    import torch

    if name == "language_model":
        from transformers import Qwen3Config, Qwen3ForCausalLM

        cfg = Qwen3Config.from_dict(dict(config))
        cfg._attn_implementation = "sdpa"
        with torch.device("meta"):
            model = Qwen3ForCausalLM(cfg)
        # RoPE frequencies are generated, nonpersistent buffers.
        model.model.rotary_emb = type(model.model.rotary_emb)(cfg)
    else:
        import diffusers

        with torch.device("meta"):
            model = getattr(diffusers, config["_class_name"]).from_config(dict(config))
    model.eval().requires_grad_(False)
    if any(x.device.type != "cpu" for x in model.buffers()):
        raise RuntimeError(f"{name} has unmaterialized buffers")
    return model


@contextmanager
def stable_attention():
    """Scope the BF16 workaround to the isolated inference process.

    The pinned fused MPS operation diverged at the first causal attention
    layer. Explicit FP32 scores and softmax keep the original BF16 weights,
    cache, grouped heads and outputs. FP32 diffusion uses stock attention.
    """
    import torch
    import torch.nn.functional as F

    orig = F.scaled_dot_product_attention

    def sdpa(
        query,
        key,
        value,
        attn_mask=None,
        dropout_p=0.0,
        is_causal=False,
        *,
        scale=None,
        enable_gqa=False,
    ):
        q, k, v = query, key, value
        if q.dtype == torch.bfloat16:
            if dropout_p or attn_mask is not None:
                raise ValueError("Expected unmasked inference with zero dropout")
            if enable_gqa:
                k = k.repeat_interleave(q.size(1) // k.size(1), dim=1)
                v = v.repeat_interleave(q.size(1) // v.size(1), dim=1)
            attn = q.float() @ k.float().transpose(-1, -2)
            attn *= scale if scale is not None else 1 / math.sqrt(q.shape[-1])
            if is_causal:
                attn_mask = torch.ones(attn.shape[-2:], device=q.device, dtype=torch.bool).tril()
                attn.masked_fill_(~attn_mask, -torch.inf)
            return (attn.softmax(-1) @ v.float()).to(q.dtype)
        return orig(
            q,
            k,
            v,
            attn_mask=attn_mask,
            dropout_p=dropout_p,
            is_causal=is_causal,
            scale=scale,
            enable_gqa=enable_gqa,
        )

    F.scaled_dot_product_attention = sdpa
    try:
        yield
    finally:
        F.scaled_dot_product_attention = orig


def read_uncached(stream):
    # Direct reads avoid filling the filesystem cache with a > RAM working set.
    import fcntl

    fcntl.fcntl(stream, fcntl.F_NOCACHE, 1)


class Slab:
    """Read contiguous file extents for one full original-precision block."""

    def __init__(self, module, bindings):
        self.module = module
        self.bindings = []
        self.ranges = []
        self.next = None
        self.dtype = bindings[0][1].dtype
        pos = 0
        for param, w in sorted(bindings, key=lambda z: (str(z[1].path), z[1].offset)):
            if self.ranges and w.path == self.ranges[-1][0] and w.offset == self.ranges[-1][2]:
                self.ranges[-1][2] += w.length
            else:
                start = w.offset // PAGE * PAGE
                pos = (pos + (PAGE - 1)) // PAGE * PAGE
                self.ranges.append([w.path, start, w.offset + w.length, pos])
                pos += w.offset - start
            if w.dtype != self.dtype or pos % w.dtype.itemsize:
                raise ValueError("Unexpected tensor alignment or type")
            self.bindings.append((param, pos // w.dtype.itemsize, w))
            pos += w.length
        self.size = (pos + (PAGE - 1)) // PAGE * PAGE

    def read(self, buf):
        for path, start, stop, offset in self.ranges:
            end = min(((stop + (PAGE - 1)) // PAGE) * PAGE, path.stat().st_size)
            length = end - start
            if end < stop or length <= 0 or offset + length > len(buf):
                raise ValueError("Invalid block range")
            with path.open("rb", buffering=0) as f:
                read_uncached(f)
                f.seek(start)
                dst = memoryview(buf)[offset : offset + length]
                while dst:
                    count = f.readinto(dst[: 32 << 20])
                    if count == 0:
                        raise EOFError(path)
                    dst = dst[count:]
        return buf

    def bind(self, device_tensor):
        for param, index, w in self.bindings:
            param.data = device_tensor.narrow(0, index, w.length // w.dtype.itemsize).view(w.shape)


def mark(name, **kw):
    import torch

    torch.mps.synchronize()
    report(
        name,
        active=round(torch.mps.current_allocated_memory() / GIB, 3),
        driver=round(torch.mps.driver_allocated_memory() / GIB, 3),
        avail=round(psutil.virtual_memory().available / GIB, 3),
        **kw,
    )


class Stage:
    def __init__(self, name, blocks, keep):
        self.name = name
        self.blocks = blocks
        self.keep = min(keep, len(blocks) - 1)
        self.suffix = blocks[self.keep :]
        self.pool = ThreadPoolExecutor(1)
        self.pending = None
        self.handles = []
        self.bank = None
        self.dtype = blocks[0].dtype
        self.bytes = max(b.size for b in blocks)
        if self.bytes > 400 * 2**20:
            raise ValueError("Oversized block")
        self.host = mmap.mmap(-1, self.bytes)
        self.read_seconds = 0
        self.staged_bytes = 0
        self.calls = 0

    def read(self, block):
        import torch

        t = time.monotonic()
        buf = block.read(self.host)
        self.read_seconds += time.monotonic() - t
        self.staged_bytes += block.size
        return torch.frombuffer(buf, dtype=self.dtype, count=block.size // self.dtype.itemsize)

    def start(self):
        import torch

        self.bank = torch.empty(self.bytes // self.dtype.itemsize, device="mps", dtype=self.dtype)
        for b in self.blocks[: self.keep]:
            b.bind(self.read(b).to("mps", non_blocking=False))
        for i, block in enumerate(self.suffix):
            block.next = self.suffix[i + 1] if i + 1 < len(self.suffix) else None
            self.handles.append(block.module.register_forward_pre_hook(self.enter(block)))
            self.handles.append(block.module.register_forward_hook(self.leave(block)))
        mark(
            "placement",
            stage=self.name,
            resident=self.keep,
            streamed=len(self.suffix),
            paddedBytesPerCall=sum(b.size for b in self.suffix),
        )

    def enter(self, block):
        def load(module, args):
            import torch

            # The single CPU bank is reusable only after the blocking upload.
            if self.pending is None:
                if block is not self.suffix[0]:
                    raise RuntimeError("unexpected first layer")
                self.calls += 1
                source = self.read(block)
            else:
                expected, future = self.pending
                if expected is not block:
                    raise RuntimeError("out-of-order layer")
                source = future.result()
                self.pending = None
            # One device bank. Force completion of the preceding layer before
            # overwriting it, then overlap the next file extent with compute.
            torch.mps.synchronize()
            dst = self.bank[: source.numel()]
            dst.copy_(source, non_blocking=False)
            torch.mps.synchronize()
            block.bind(dst)
            if block.next is not None:
                self.pending = (block.next, self.pool.submit(self.read, block.next))

        return load

    def leave(self, block):
        def release(module, args, output):
            import torch

            for p, _, _ in block.bindings:
                p.data = torch.empty(0, device="mps", dtype=self.dtype)

        return release

    def close(self):
        import gc

        import torch

        self.pool.shutdown(wait=True)
        self.pending = None
        torch.mps.synchronize()
        for h in self.handles:
            h.remove()
        self.handles.clear()
        for block in self.blocks:
            for p, _, w in block.bindings:
                p.data = torch.empty(0, device="mps", dtype=w.dtype)
        self.bank = None
        self.host = None
        gc.collect()
        torch.mps.synchronize()
        torch.mps.empty_cache()
        mark(
            "retire",
            stage=self.name,
            calls=self.calls,
            paddedBytes=self.staged_bytes,
            readSec=round(self.read_seconds, 2),
        )


def language_group(key, sections):
    """Group by execution order, independently of the checkpoint's file order."""
    prefix, rest = key.split("model.layers.", 1)
    if prefix:
        raise ValueError(key)
    layer, item = rest.split(".", 1)
    number = int(layer)
    if not 0 <= number < 36:
        raise ValueError(key)
    name = f"model.layers.{number}"
    if not sections:
        return number, name
    if item.startswith("mlp."):
        op, leaf = item[4:].split(".")
        if leaf != "weight":
            raise ValueError(key)
        return number * 4 + 1 + ("gate_proj", "up_proj", "down_proj").index(op), f"{name}.mlp.{op}"
    if not item.startswith(("input_layernorm.", "post_attention_layernorm.", "self_attn.")):
        raise ValueError(key)
    return number * 4, name


class LanguageArena:
    """Own a single MPS allocation for the scratch bank and fixed BF16 weights."""

    def __init__(self, entries, bank_words):
        import torch

        self.used = bank_words
        sizes = [
            w.length for k, w in entries["rvq_depth_decoder"].items() if k != "audio_embeddings.weight"
        ]
        lm = entries["language_model"]
        sizes.extend([lm["model.norm.weight"].length, 16389 * lm["lm_head.weight"].shape[1] * 2])
        storage_words = bank_words + sum(((size + PAGE - 1) // PAGE) * PAGE // 2 for size in sizes)
        self.storage = torch.empty(storage_words, device="mps", dtype=torch.bfloat16)
        self.bank = self.storage[:bank_words]

    def put(self, source):
        if source.dtype != self.storage.dtype:
            raise ValueError("Expected original BF16 weights")
        view = self.storage.narrow(0, self.used, source.numel()).view(source.shape)
        view.copy_(source)
        self.used += ((source.numel() * 2 + PAGE - 1) // PAGE) * PAGE // 2
        return view


def attach(name, model, entries, *, deferred=None, sections=False, mapped_rvq=False, arena=None):
    import torch

    params = dict(model.named_parameters())
    if params.keys() != entries.keys():
        raise RuntimeError(f"Unrecognized {name} checkpoint")
    groups = {}
    for key, p in params.items():
        w = entries[key]
        if tuple(p.shape) != w.shape:
            raise ValueError(key)
        dtype = torch.bfloat16 if name in ("language_model", "rvq_depth_decoder") else torch.float32
        if w.dtype != dtype:
            raise ValueError(key)
        owner, _, leaf = key.rpartition(".")
        parent = model.get_submodule(owner)
        group = None
        if name == "language_model" and key.startswith("model.layers."):
            group = language_group(key, sections)
        if name == "transformer" and key.startswith("transformer_blocks."):
            group = (int(key.split(".")[1]), ".".join(key.split(".")[:2]))
        if group or deferred is not None:
            tensor = torch.empty(0, dtype=w.dtype, device="mps")
        elif (name == "language_model" and key == "model.embed_tokens.weight") or (
            mapped_rvq and name == "rvq_depth_decoder" and key == "audio_embeddings.weight"
        ):
            # Only a few rows contribute to each audio frame. Keep the original
            # BF16 values and leave the sum on the model device.
            tensor = torch.empty(0, dtype=w.dtype, device="mps")
            table = w.map()

            def lookup(idx, source=table):
                return torch.nn.functional.embedding(idx.cpu(), source).to("mps")

            parent.forward = lookup
        elif name == "language_model" and key == "lm_head.weight":
            from diffusers.modular_pipelines.minimax_music3 import encoders

            first = encoders._AUDIO_END_TOKEN_ID
            stop = encoders._AUDIO_CODE_OFFSET + encoders._SEMANTIC_VOCAB_SIZE
            if (first, stop) != (151670, 168059):
                raise ValueError("Unexpected vocabulary mask")
            # Restrict only the linear projection. Retain the original full vector
            # and ID positions when Diffusers masks and samples the result.
            rows = w.map(first, stop)
            tensor = arena.put(rows) if arena is not None else rows.to("mps")

            def head(x, src=tensor, rows=w.shape[0], start=first, end=stop):
                logits = torch.nn.functional.linear(x, src)
                result = x.new_full((*x.shape[:-1], rows), -float("inf"))
                result[..., start:end] = logits
                return result

            parent.forward = head
        else:
            tensor = arena.put(w.map()) if arena is not None else w.map().to("mps")
        param = torch.nn.Parameter(tensor, requires_grad=False)
        setattr(parent, leaf, param)
        if group:
            groups.setdefault(group, []).append((param, w))
        elif deferred is not None:
            deferred.append((param, w))
    for key, b in list(model.named_buffers()):
        owner, _, leaf = key.rpartition(".")
        setattr(model.get_submodule(owner), leaf, b.to("mps"))
    return [Slab(model.get_submodule(group), values) for (_, group), values in sorted(groups.items())]


def retire_model(model):
    import torch

    for param in model.parameters():
        param.data = torch.empty(0, dtype=param.dtype, device="mps")
    if hasattr(model, "lm_head"):
        del model.lm_head.forward
        del model.model.embed_tokens.forward
    if hasattr(model, "audio_embeddings") and "forward" in vars(model.audio_embeddings):
        del model.audio_embeddings.forward


def batch_guidance(pipe):
    """Evaluate both guidance branches together in one traversal per step."""
    import torch
    from diffusers.modular_pipelines.minimax_music3.denoise import MiniMaxMusic3ChunkDenoiseInner

    class Paired(MiniMaxMusic3ChunkDenoiseInner):
        def __call__(self, components, state, k):
            if k != 0 or state.overlap:
                raise ValueError("Only single-window benchmark supported")
            cond = state.condition
            guider = components.guider
            for i, t in enumerate(state.timesteps):
                z = state.latents
                guider.set_state(step=i, num_inference_steps=state.num_inference_steps, timestep=t)
                batches = guider.prepare_inputs(
                    {"encoder_hidden_states": (cond, torch.zeros_like(cond))}
                )
                if len(batches) != 2:
                    raise ValueError("Unexpected guidance branches")
                guider.prepare_models(components.transformer)
                try:
                    pair = components.transformer(
                        hidden_states=torch.cat([z, z]),
                        timestep=t.to(z.dtype).expand(2),
                        encoder_hidden_states=torch.cat(
                            [item.encoder_hidden_states for item in batches]
                        ),
                        return_dict=False,
                    )[0]
                finally:
                    guider.cleanup_models(components.transformer)
                for item, value in zip(batches, pair.chunk(2), strict=True):
                    item.noise_pred = value
                velocity = guider(batches)[0]
                state.latents = components.scheduler.step(velocity, t, z, return_dict=False)[0]
                state.progress_bar.update()
            return components, state

    pipe._blocks = pipe.blocks
    inner = pipe._blocks.sub_blocks["denoise"].sub_blocks["denoise"].sub_blocks
    if type(inner["denoise_inner"]) is not MiniMaxMusic3ChunkDenoiseInner:
        raise ValueError("Unexpected denoiser")
    inner["denoise_inner"] = Paired()


def load(
    root,
    data,
    entries,
    *,
    packed_dir=None,
    records=None,
    adaptive=False,
    host_cache=False,
    sections=False,
    takes=1,
    tuned=False,
    arena=False,
):
    import gc

    import torch
    from ai_execution_policy import minimax_kv_bytes, minimax_prompt_tokens
    from diffusers import ModularPipeline

    pipe = ModularPipeline.from_pretrained(str(root), local_files_only=True)
    pipe.load_components(
        names=["tokenizer", "scheduler"], local_files_only=True, pretrained_model_name_or_path=str(root)
    )
    ntok = minimax_prompt_tokens(root, PROMPT, LYRICS, tokenizer=pipe.tokenizer)
    if not 1 <= ntok <= 256:
        raise ValueError(ntok)
    stages = {}
    # The pipeline consults all component devices and dtypes at startup.
    # Leave typed MPS placeholders until each downstream stage is needed.
    delayed = (
        {"condition_encoder": [], "transformer": [], "vocoder": []} if packed_dir is not None else {}
    )

    def materialize(component):
        for param, weight in delayed.pop(component, ()):
            param.data = weight.map().to("mps")

    weights = LanguageArena(entries, max(rec.words for rec in records["qwen"])) if arena else None
    for name in COMPONENTS:
        model = skeleton(name, data["configs"][name + "/config.json"])
        if name == "language_model":
            kv = takes * minimax_kv_bytes(
                model.config, duration=DURATION, prompt_tokens=ntok, element_size=2
            )
            if kv > 128 * 2**20:
                raise ValueError(kv)
            report("prefill", tokens=ntok, kvBytes=kv)
        blocks = attach(
            name,
            model,
            entries[name],
            deferred=delayed.get(name),
            sections=sections,
            mapped_rvq=tuned,
            arena=weights if name in ("language_model", "rvq_depth_decoder") else None,
        )
        pipe.register_components(**{name: model})
        if blocks:
            stages[name] = blocks
    batch_guidance(pipe)
    if pipe._execution_device.type != "mps" or pipe.sampling_rate != 44100:
        raise RuntimeError("Unexpected device or rate")
    mark("bound")

    def start_stage(component, name, cap, reserve):
        # Model parameters and the driver share memory with the OS. Cap both
        # the resident prefix and the process even when more RAM is available.
        blocks = stages[component]
        if packed_dir is not None:
            from minimax_metal_stream import Stream

            return Stream(
                name,
                blocks,
                packed_dir / name,
                mark,
                records.get(name, ()),
                adaptive=adaptive,
                host_cache=host_cache,
                sections=sections and name == "qwen",
                tuned=tuned,
                bank=weights.bank if name == "qwen" and weights is not None else None,
            ).install()
        # macOS can publish the preceding stage's released pages a little
        # after synchronize(). Wait at most one second for actual headroom.
        block_bytes = max(b.size for b in blocks)
        limit = torch.mps.recommended_max_memory()
        deadline = time.monotonic() + 1
        while True:
            budget = min(limit, psutil.virtual_memory().available)
            keep = max(0, min(cap, int((budget - reserve * GIB) // block_bytes)))
            if keep == cap or name != "flow" or time.monotonic() >= deadline:
                break
            time.sleep(0.05)
        stage = Stage(name, blocks, keep)
        stage.start()
        return stage

    if weights is not None and weights.used != weights.storage.numel():
        raise ValueError("Incorrect fixed weight layout")
    lm = start_stage("language_model", "qwen", 10, 3.5)
    weights = None
    flow = None

    def before_flow(m, args):
        nonlocal flow
        if flow is None:
            retire_model(pipe.language_model)
            retire_model(pipe.rvq_depth_decoder)
            lm.close()
            materialize("condition_encoder")
            materialize("transformer")
            flow = start_stage("transformer", "flow", 16, 3.25)
        if not torch.isfinite(args[0]).all().item():
            raise ValueError("Nonfinite frame state")
        return (args[0].float(),)

    def before_decode(m, args):
        nonlocal flow
        if flow is not None:
            flow.close()
            flow = None
            gc.collect()
            torch.mps.empty_cache()
            materialize("vocoder")
        if not torch.isfinite(args[0]).all().item():
            raise ValueError("Nonfinite latent")
        mark("vocoder-input")

    pipe.condition_encoder.register_forward_pre_hook(before_flow)
    pipe.vocoder.register_forward_pre_hook(before_decode)
    return pipe


def probe_ops():
    import torch

    if not torch.backends.mps.is_available():
        raise RuntimeError("Metal required")
    torch.mps.set_per_process_memory_fraction(0.76)
    # Exercise the same batch, group ratio and causal prefill as the fixture.
    rng = torch.Generator().manual_seed(SEED)
    q, k, v = [torch.randn(2, h, 39, 128, generator=rng).bfloat16() for h in (32, 8, 8)]
    expected = torch.nn.functional.scaled_dot_product_attention(
        q.float(), k.float(), v.float(), is_causal=True, enable_gqa=True
    )
    with stable_attention():
        y = torch.nn.functional.scaled_dot_product_attention(
            q.to("mps"), k.to("mps"), v.to("mps"), is_causal=True, enable_gqa=True
        )
    error = (y.cpu().float() - expected).norm() / expected.norm()
    if y.dtype != torch.bfloat16 or not error.item() < 0.005:
        raise RuntimeError("BF16 attention check failed")
    mark("MPS", recommendedBytes=torch.mps.recommended_max_memory(), relativeError=error.item())


def pack_and_restart(args):
    """Discard all packing allocations before inference, retaining the supervised PID and deadline."""
    import torch
    from minimax_metal_stream import layout_id, prepare

    torch.set_num_threads(4)
    torch.mps.set_per_process_memory_fraction(0.76)
    entries = inspect_metadata(args.root, read_metadata(args.root))
    stages = [("qwen", "language_model", "model.layers.")]
    if args.pack_flow:
        stages.append(("flow", "transformer", "transformer_blocks."))
    layouts = {}
    for name, component, prefix in stages:
        layers = [[] for _ in range(144 if args.sections and name == "qwen" else 36)]
        for key, weight in entries[component].items():
            if key.startswith(prefix):
                index = (
                    language_group(key, args.sections)[0]
                    if name == "qwen"
                    else int(key[len(prefix) :].split(".")[0])
                )
                layers[index].append((None, weight))
        blocks = [Slab(None, layer) for layer in layers]
        folder = args.scratch / name
        folder.mkdir()
        records = prepare(
            blocks,
            folder,
            mark,
            dense=args.dense,
            flow=name == "flow",
            entropy=args.entropy and name == "qwen",
        )
        layouts[name] = [(layout_id(m), asdict(m)) for m in records]
    # No packed weights or metadata are cached across invocations.
    if args.sequence:
        # Keep a single verified packing for just this supervised session.
        # Never read persistent layouts or accept a caller-provided cache.
        with (args.scratch / "layouts.json").open("x", encoding="ascii") as f:
            json.dump(layouts, f)
    handoff = json.dumps([START, layouts])
    os.execv(sys.executable, [sys.executable, "-B", "-u", *sys.argv, "--handoff", handoff])


def run(args, packed_dir=None, records=None):
    import torch

    sys.path.insert(0, str(args.tools.resolve()))
    from diffusers_audio_pipeline import normalize_song_lyrics

    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    torch.set_grad_enabled(False)
    probe_ops()
    report("worker", torch=torch.__version__, threads=torch.get_num_threads())
    data = read_metadata(args.root)
    entries = inspect_metadata(args.root, data)
    seeds = (SEED, 124) if args.pair else (args.seed,)
    pipe = load(
        args.root,
        data,
        entries,
        packed_dir=packed_dir,
        records=records,
        adaptive=args.adaptive,
        host_cache=args.host_cache,
        sections=args.sections,
        takes=len(seeds),
        tuned=args.tuned,
        arena=args.arena,
    )
    report("ready", prompt=PROMPT, lyrics=LYRICS, seeds=seeds, duration=DURATION, steps=STEPS)
    counts = {}

    def watch(name, stride):
        def observe(module, inputs, output):
            counts[name] = counts.get(name, 0) + 1
            if name == "qwen" and counts[name] in [1, 2]:
                x = (
                    output.last_hidden_state.detach()
                    .cpu()
                    .contiguous()
                    .view(torch.uint8)
                    .numpy()
                    .tobytes()
                )
                report("hidden", sha=hashlib.sha256(x).hexdigest())
            if counts[name] <= 2 or counts[name] % stride == 0:
                mark("progress", stage=name, calls=counts[name])

        return observe

    pipe.language_model.model.register_forward_hook(watch("qwen", 5))
    pipe.condition_encoder.register_forward_hook(watch("condition", 1))
    pipe.transformer.register_forward_hook(watch("flow", 2))
    pipe.vocoder.register_forward_hook(watch("vocoder", 1))
    with torch.inference_mode(), stable_attention():
        lyrics = normalize_song_lyrics(LYRICS)
        if args.pair:
            from minimax_metal_batch import generate_pair

            outputs = generate_pair(
                pipe,
                prompt=PROMPT,
                lyrics=lyrics,
                duration=DURATION,
                steps=STEPS,
                seeds=seeds,
                sections=args.sections,
            )
        else:
            gen = torch.Generator("cpu").manual_seed(seeds[0])
            outputs = (
                pipe(
                    prompt=PROMPT,
                    lyrics=lyrics,
                    audio_duration=DURATION,
                    num_inference_steps=STEPS,
                    generator=gen,
                    output="audios",
                )[0],
            )
    if counts != {"qwen": 126, "condition": len(seeds), "flow": STEPS, "vocoder": len(seeds)}:
        raise ValueError(f"Unexpected stage counts {counts}")
    write_takes(output_paths(args.output, args.pair), seeds, outputs, counts, packed_dir is not None)


def output_paths(output, pair):
    if pair:
        return output, output.with_name(output.stem + "-124.wav")
    return (output,)


def write_takes(paths, seeds, outputs, counts, check_digest):
    """Validate every take before publishing any. Never replace a prior artifact."""
    import numpy as np
    import soundfile as sf

    ready = []
    created = []
    try:
        for path, seed, audio in zip(paths, seeds, outputs, strict=True):
            if audio.shape != (2, 220160):
                raise ValueError(f"Unexpected output shape {audio.shape}")
            if not np.isfinite(audio).all() or np.max(np.abs(audio)) < 1e-5:
                raise ValueError("Audio is nonfinite or silent")
            staging = path.with_suffix(".partial")
            with staging.open("xb") as stream:
                created.append(staging)
                sf.write(stream, audio.T, 44100, subtype="FLOAT", format="WAV")
            decoded, rate = sf.read(staging, dtype="float32", always_2d=True)
            if rate != 44100 or not np.array_equal(decoded, audio.T):
                raise ValueError("WAV readback mismatch")
            digest = hashlib.sha256(decoded.astype("<f4", copy=False).tobytes()).hexdigest()
            report("pcm", seed=seed, sha256=digest)
            if check_digest and digest != SEED_PCM[seed]:
                raise ValueError(
                    f"Packed benchmark differs from independent Metal reference for seed {seed}"
                )
            ready.append(
                (
                    staging,
                    path,
                    dict(
                        seed=seed,
                        frames=len(decoded),
                        channels=2,
                        seconds=len(decoded) / 44100,
                        sampleRate=44100,
                        peak=float(np.max(np.abs(audio))),
                        rms=float(np.sqrt(np.mean(audio.astype(np.float64) ** 2))),
                        stages=counts,
                        path=str(path),
                    ),
                )
            )
        for staging, path, stats in ready:
            os.link(staging, path)
            report("wav", **stats)
    finally:
        for staging in created:
            staging.unlink(missing_ok=True)


def sequence(args, scratch):
    # Each invocation gets fresh model, scheduler, RNG, GPU and KV state.
    # Do not charge the second take for the first one or overlap their RAM.
    for index, (path, seed) in enumerate(zip(output_paths(args.output, True), (123, 124), strict=True)):
        started = time.monotonic()
        report("request", seed=seed, reuse=bool(index))
        code = supervise(args, scratch, take=(path, seed))
        report("delivered", code=code, seed=seed, elapsed=round(time.monotonic() - started, 3))
        if code:
            return code
    return 0


def supervise(args, packed_dir=None, *, take=None):
    initial = psutil.virtual_memory().available
    swap = psutil.swap_memory().used
    if initial < 6.5 * GIB:
        raise RuntimeError(f"Need 6.5 GiB available before loading. Found {initial / GIB:.2f} GiB.")
    report("guard", availableBytes=initial, swapBytes=swap, timeoutSec=args.timeout)
    env = dict(
        os.environ,
        MINIMAX_INITIAL_SWAP=str(swap),
        PYTORCH_ENABLE_MPS_FALLBACK="0",
        PYTORCH_MPS_FAST_MATH="0",
        HF_HUB_OFFLINE="1",
        TRANSFORMERS_OFFLINE="1",
        OMP_NUM_THREADS="4",
        HF_HUB_DISABLE_TELEMETRY="1",
        PYTHONNOUSERSITE="1",
        TOKENIZERS_PARALLELISM="false",
        PYTHONDONTWRITEBYTECODE="1",
        VECLIB_MAXIMUM_THREADS="4",
        OPENBLAS_NUM_THREADS="1",
    )
    command = [sys.executable, "-B", "-u", str(Path(__file__).resolve()), *sys.argv[1:]]
    if packed_dir is not None:
        command.extend(["--scratch", str(packed_dir)])
    if take is not None:
        # argparse accepts the last occurrence, including --output= forms.
        path, seed = take
        command.extend(["--output", str(path), "--seed", str(seed)])
    # The supervisor owns the worker lifetime. A parent PID argument is required.
    disk_start = psutil.disk_io_counters()
    started = time.monotonic()
    child = subprocess.Popen(command + ["--supervised-by", str(os.getpid())], env=env)
    process = psutil.Process(child.pid)
    peak, minimum, delta, low, last = 0, initial, 0, 0, 0
    try:
        while child.poll() is None:
            try:
                rss = process.memory_info().rss
            except psutil.NoSuchProcess:
                break
            avail = psutil.virtual_memory().available
            swap_delta = psutil.swap_memory().used - swap
            peak, minimum, delta = max(peak, rss), min(minimum, avail), max(delta, swap_delta)
            low = low + 1 if avail < 1.75 * GIB else 0
            now = time.monotonic()
            if now - last >= 30:
                report("memory", availableBytes=avail, rssBytes=rss, swapDelta=swap_delta)
                last = now
            if avail < GIB or low >= 4 or swap_delta > 384 * 2**20 or rss > 8 * GIB:
                raise RuntimeError(f"Memory stop. available={avail} swapDelta={swap_delta} rss={rss}")
            if now - started >= args.timeout:
                raise TimeoutError("Generation exceeded wall time")
            time.sleep(0.25)
        return child.wait(timeout=5)
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=4)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=5)
        # Global device counters include other processes, verification of
        # scratch files, weights, code and the worker's own I/O.
        disk_end = psutil.disk_io_counters()
        if disk_start and disk_end:
            report(
                "system_disk",
                readBytes=disk_end.read_bytes - disk_start.read_bytes,
                writeBytes=disk_end.write_bytes - disk_start.write_bytes,
            )
        report(
            "exit",
            code=child.returncode,
            workerWallSec=round(time.monotonic() - started, 3),
            peakRssBytes=peak,
            minAvailableBytes=minimum,
            maxSwapDelta=delta,
        )


def main():
    global START
    p = argparse.ArgumentParser()
    p.add_argument("--tools", type=Path, default=Path(__file__).resolve().parents[2] / "tools")
    p.add_argument("--root", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--timeout", type=int, default=3600)
    p.add_argument(
        "--packed", action="store_true", help="Use MLX shared buffers and lossless Metal decoding"
    )
    p.add_argument(
        "--adaptive",
        action="store_true",
        help="Keep extra layers when sustained memory headroom permits",
    )
    p.add_argument(
        "--dense", action="store_true", help="Select the smaller lossless BF16 layout per layer"
    )
    p.add_argument(
        "--pack-flow", action="store_true", help="Also losslessly pack the FP32 diffusion layers"
    )
    p.add_argument(
        "--host-cache",
        action="store_true",
        help="Reuse extra layers from CPU RAM after the Metal budget fills",
    )
    p.add_argument("--seed", type=int, default=SEED, choices=tuple(SEED_PCM))
    p.add_argument(
        "--pair", action="store_true", help="Generate the 123 and 124 fixtures in one traversal"
    )
    p.add_argument(
        "--entropy", action="store_true", help="Choose a prefix code for BF16 layers when smaller"
    )
    p.add_argument(
        "--sections", action="store_true", help="Stage attention, gate, up and down separately"
    )
    p.add_argument(
        "--tuned", action="store_true", help="Use mapped residual embeddings and pipeline disk reads"
    )
    p.add_argument(
        "--arena", action="store_true", help="Allocate fixed weights and language decode bank together"
    )
    p.add_argument(
        "--sequence",
        action="store_true",
        help="Deliver two independent singles in order with one packing",
    )
    p.add_argument("--scratch", type=Path, help=argparse.SUPPRESS)
    p.add_argument("--handoff", help=argparse.SUPPRESS)
    p.add_argument("--supervised-by", type=int, help=argparse.SUPPRESS)
    args = p.parse_args()
    if args.sequence and (
        args.pair or not args.packed or (args.supervised_by is None and args.seed != SEED)
    ):
        p.error("A sequence requires --packed, the default starting seed and no --pair")
    if args.arena and not args.tuned:
        p.error("An arena requires --tuned")
    if args.pair and args.seed != SEED:
        p.error("Paired generation requires the default first seed")
    if (args.pair or args.sections or args.entropy or args.tuned) and not args.packed:
        p.error("The requested experiment requires --packed")
    if args.host_cache and not args.adaptive:
        p.error("CPU caching requires --adaptive")
    if (args.adaptive or args.dense or args.pack_flow) and not args.packed:
        p.error("Streaming options require --packed")
    if not (30 <= args.timeout <= 5400):
        p.error("Timeout must be between 30 and 5400 s")
    if not args.tools.is_dir() or not args.root.is_dir():
        p.error("Expect tools and model directories")
    if args.output.suffix.lower() != ".wav" or not args.output.parent.is_dir():
        p.error("Choose a new .wav path in an existing output directory")
    if any(
        path.exists() or path.with_suffix(".partial").exists()
        for path in output_paths(
            args.output, args.pair or (args.sequence and args.supervised_by is None)
        )
    ):
        p.error("Choose a new output path")
    if sys.platform != "darwin" or os.uname().machine != "arm64":
        p.error("This benchmark requires macOS on Apple Silicon")
    if args.supervised_by is None:
        if args.scratch is not None or args.handoff is not None:
            p.error("Scratch space is managed by the supervisor")
        verify_pack(args.root)
        if args.packed:
            with tempfile.TemporaryDirectory(prefix="minimax-", dir=args.output.parent) as scratch:
                if args.sequence:
                    return sequence(args, Path(scratch))
                return supervise(args, Path(scratch))
        return supervise(args)
    if os.getppid() != args.supervised_by:
        raise RuntimeError("Missing supervisor")
    if args.packed != (args.scratch is not None) or (args.handoff is not None and not args.packed):
        p.error("Missing packed benchmark scratch space")
    records = {}
    if args.handoff is not None:
        from minimax_metal_stream import unpack_layouts

        START, layouts = json.loads(args.handoff)
        records = unpack_layouts(layouts)
    import threading

    def check_parent():
        while True:
            time.sleep(0.5)
            if os.getppid() != args.supervised_by or time.monotonic() - START > args.timeout + 2:
                os._exit(125)

    threading.Thread(target=check_parent, daemon=True).start()
    if args.sequence and args.seed == 124:
        if args.handoff is not None:
            raise RuntimeError("Unexpected second packing")
        from minimax_metal_stream import unpack_layouts

        with (args.scratch / "layouts.json").open(encoding="ascii") as f:
            records = unpack_layouts(json.load(f))
        report("reuse", layers={k: len(v) for k, v in records.items()})
    elif args.packed and args.handoff is None:
        pack_and_restart(args)
    run(args, args.scratch, records)


if __name__ == "__main__":
    sys.exit(main())
