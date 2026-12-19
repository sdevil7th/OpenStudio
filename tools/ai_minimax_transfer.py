"""Bounded projection staging for the reviewed MiniMax Original BF16 checkpoint.

Qwen runs sequentially on one CUDA stream. Restore each parameter to the
immutable checkpoint view immediately after enqueueing its linear operation.
The next projection may reuse the same scratch tensor in stream order.
"""
from __future__ import annotations

from ai_execution_policy import device_budget, host_available, GIB
from ai_minimax_codec import ProjectionCodec, packed_bytes


def transfer_reserve(kv, host):
    # Keep the standard margin under host pressure or for large requests.
    # The KV allocation itself is also budgeted separately.
    if host is None or host < 8 * GIB:
        return 3 * GIB
    return min(3 * GIB, 2 * GIB + 2 * kv)


def projection_groups(blocks):
    import torch
    groups = []
    for block in blocks:
        group = [m for m in block.modules() if type(m) is torch.nn.Linear]
        if (len(group) != 7 or any(m.bias is not None or m.weight.dtype != torch.bfloat16
                or m.weight.ndim != 2 or m.weight.numel() % 256 or not m.weight.is_contiguous()
                for m in group)):
            return None
        matrices = {id(m.weight) for m in group}
        if len(matrices) != len(group) or any(
                p.ndim != 1 and id(p) not in matrices for p in block.parameters()):
            return None
        groups.append(group)
    return groups


class MatrixStage:
    def __init__(self, groups, details):
        self.groups = groups
        self.details = details
        self.handles = []
        self.events = {}
        self.buffers = []
        self.codec = None
        self.stream = None

    def open_codec(self, device):
        try:
            return ProjectionCodec(device)
        except (OSError, AttributeError, RuntimeError) as exc:
            # NVRTC or the matching driver API can be absent on older installs.
            self.stats["codecUnavailable"] = type(exc).__name__
            return None

    def activate(self, owner):
        import torch
        device = owner.device
        self.owner = owner
        self.stream = torch.cuda.current_stream(device)
        self.details["prefetchStagingBytes"] = 0  # No whole-block prefetch.
        self.stats = self.details["matrixTransfers"] = {
            "initialUploads": 0, "packedHostBytes": 0, "verifiedMatrices": 0,
            "rawStreamedMatrices": 0, "residentBlocks": 0, "residentBytes": 0,
        }
        for block in owner.blocks:
            for p in block.parameters():
                if p.ndim == 1:
                    p.data = p.to(device)
            for b in block.buffers():
                b.data = b.to(device)
        largest = max(m.weight.numel() for group in self.groups for m in group)
        self.round = 0
        self.scratch = torch.empty(largest, dtype=torch.bfloat16, device=device)
        self.buffers = [torch.empty(largest, dtype=torch.bfloat16, pin_memory=True) for _ in range(2)]
        self.codec = self.open_codec(self.scratch.device)
        if self.codec:
            self.wire = torch.empty(packed_bytes(largest), dtype=torch.uint8, device=device)
        # Observe physical room after materializing the decoder, compact vocab,
        # norms and scratch. Leave room for KV, the allocator and other apps.
        budget = device_budget(torch, str(device)) or 0
        reserve = transfer_reserve(owner.plan.kv_bytes, host_available())
        room = budget - reserve - owner.plan.kv_bytes
        if room < 0:
            raise torch.OutOfMemoryError("Insufficient GPU memory for staged MiniMax")
        self.stats.update(matrixBytes=self.scratch.nbytes, reserveBytes=reserve, deviceBudget=budget,
                          mode="packed" if self.codec else "matrix")
        verify = torch.empty_like(self.scratch) if self.codec else None
        slab = None
        for index, group in enumerate(self.groups):
            if self.codec:
                # The Windows allocator rounds a 282 MiB layer to 320 MiB.
                # Nine fit in a single 2560 MiB allocation, saving about
                # 1.25 GiB across this model. Keep smaller tails independent.
                if index % 9 == 0 and len(self.groups) - index >= 9:
                    batch = self.groups[index:index+9]
                    total = sum(packed_bytes(m.weight.numel()) for g in batch for m in g)
                    if total <= room:
                        slab = torch.empty(total, dtype=torch.uint8, device=device)
                used, complete = self.pack_layer(group, room, verify, slab)
                if slab is not None:
                    slab = slab[used:] if slab.numel() > used else None
            else:
                used, complete = self.raw_layer(group, room)
            room -= used
            self.stats["residentBlocks"] += int(complete)
            self.stats["residentBytes"] += used
        self.stats["stagingBytes"] = self.scratch.nbytes + (self.wire.nbytes if self.codec else 0)

    def raw_layer(self, group, room):
        total = sum(m.weight.nbytes for m in group)
        for m in group:
            if total <= room:
                self.owner._move(m)
                self.stats["initialUploads"] += m.weight.nbytes
            else:
                self.stage_linear(m)
        return (total, True) if total <= room else (0, False)

    def pack_layer(self, group, room, verify, slab):
        import torch
        # Keep the projections that fit even at a partial layer boundary.
        sizes = [packed_bytes(m.weight.numel()) for m in group]
        offsets = []
        used = 0
        for size in sizes:
            resident = size <= room - used
            offsets.append(used if resident else None)
            if resident:
                used += size
        if slab is None:
            slab = torch.empty(used, dtype=torch.uint8, device=self.owner.device)
        complete = True
        can_cache = used == sum(sizes) or (host_available() or 0) >= 6*GIB + sum(sizes) - used
        for m, size, offset in zip(group, sizes, offsets):
            if offset is None and not can_cache:
                self.stage_linear(m)
                complete = False
                continue
            source = m.weight
            host = self.buffers[0][:source.numel()].view_as(source)
            self.owner.disk_store.read_into(source, host)
            weight = self.scratch[:source.numel()].view_as(source)
            weight.copy_(host)
            self.stats["initialUploads"] += source.nbytes
            data = slab[offset:offset+size] if offset is not None else self.wire[:size]
            if not self.codec.encode(weight, data):
                # More exceptional exponents than the bounded record can
                # hold. Always use the exact original matrix for this case.
                self.stage_linear(m)
                complete = False
                continue
            result = verify[:source.numel()].view_as(source)
            self.codec.decode(data, result)
            if not torch.equal(weight.view(torch.int16), result.view(torch.int16)):
                raise RuntimeError("MiniMax lossless weight verification failed.")
            self.stats["verifiedMatrices"] += 1
            if offset is None:
                data = data.cpu()
                self.stats["packedHostBytes"] += data.nbytes
                complete = False
            self.stage_linear(m, data)
        return used, complete

    def upload(self, destination, weight, packed):
        slot = self.round % len(self.buffers)
        self.round += 1
        if slot in self.events:
            self.events.pop(slot).synchronize()
        host = self.buffers[slot].view(destination.dtype)[:destination.numel()].view_as(destination)
        if packed is None:
            self.owner.disk_store.read_into(weight, host)
        else:
            host.copy_(packed)
        destination.copy_(host, non_blocking=True)
        self.events[slot] = self.stream.record_event()
        self.owner.transfer_bytes += destination.nbytes

    def stage_linear(self, module, packed=None):
        import torch
        source = module.weight.detach()
        if packed is None:
            self.stats["rawStreamedMatrices"] += 1

        def before(layer, _args):
            if torch.cuda.current_stream(self.owner.device) != self.stream:
                raise RuntimeError("MiniMax staging requires a single execution stream.")
            out = self.scratch[:source.numel()].view_as(source)
            if packed is None:
                self.upload(out, layer.weight, None)
            else:
                data = packed
                if packed.device.type == "cpu":
                    data = self.wire[:packed.numel()]
                    self.upload(data, layer.weight, packed)
                self.codec.decode(data, out)
            layer.weight.data = out

        def after(layer, _args, _output):
            layer.weight.data = source

        self.handles.append(module.register_forward_pre_hook(before))
        self.handles.append(module.register_forward_hook(after, always_call=True))

    def release(self):
        # Stage transitions, cancellation and exceptions share one teardown.
        # The parent restores every parameter from its original CPU views.
        for handle in self.handles:
            handle.remove()
        self.handles.clear()
        if self.stream is not None:
            self.stream.synchronize()
            self.stream = None
        self.events.clear()
        self.buffers.clear()
        if self.codec is not None:
            self.codec.close()
            self.codec = None
        self.owner = self.scratch = self.wire = None
