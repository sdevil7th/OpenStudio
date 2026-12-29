"""MLX inference for the pinned MiniMax Music 3 Qwen3 decoder layers.

Weights are BF16 checkpoint views keyed relative to one model.layers.N.
The caller owns the streaming buffer. Evaluate the output and both cache
arrays with mx.eval(y, *cache) before reusing that buffer.
"""

from __future__ import annotations

from collections.abc import Mapping

import mlx.core as mx

HEAD_DIM = 128
KV_HEADS = 8
QUERY_HEADS = 32
HIDDEN = QUERY_HEADS * HEAD_DIM
MAX_POSITIONS = 10_240

Cache = tuple[mx.array, mx.array]
Weights = Mapping[str, mx.array]


def rms_norm(x: mx.array, weight: mx.array) -> mx.array:
    """Match the checkpoint's FP32 reduction and BF16 rounding before scaling."""
    values = x.astype(mx.float32)
    inv_rms = mx.rsqrt(mx.mean(values * values, axis=-1, keepdims=True) + 1e-6)
    return (values * inv_rms).astype(mx.bfloat16) * weight


def rotary(offset: int, count: int) -> tuple[mx.array, mx.array]:
    """Return BF16 cosine and sine tables, shared across all 36 layers."""
    if offset < 0 or count < 1 or offset + count > MAX_POSITIONS:
        raise ValueError("Invalid MiniMax rotary position range")
    exponent = mx.arange(0, HEAD_DIM, 2, dtype=mx.float32) / HEAD_DIM
    frequency = 1.0 / mx.power(1_000_000.0, exponent)
    position = mx.arange(offset, offset + count, dtype=mx.float32)
    phase = position[:, None] * frequency[None, :]
    phase = mx.concatenate([phase, phase], axis=-1)
    return mx.cos(phase).astype(mx.bfloat16), mx.sin(phase).astype(mx.bfloat16)


def _rotate(x, cos, sin):
    half = HEAD_DIM // 2
    rotated = mx.concatenate([-x[..., half:], x[..., :half]], axis=-1)
    return x * cos + rotated * sin


def trim_cache(cache: Cache | None, length: int) -> Cache | None:
    """Keep the accepted absolute prefix. Discard rejected speculative keys and values."""
    if length < 0 or length > (0 if cache is None else cache[0].shape[2]):
        raise ValueError("Cache rollback exceeds the available prefix")
    if length == 0:
        return None
    k, v = cache
    return k[:, :, :length, :], v[:, :, :length, :]


def _attention(q, k, v):
    # The four consecutive query heads in each group attend to the same KV
    # head. Fold them into the query length to avoid replicating the cache.
    batch, _, count, dim = q.shape
    length = k.shape[2]
    groups = QUERY_HEADS // KV_HEADS
    queries = q.reshape(batch, KV_HEADS, groups * count, dim).astype(mx.float32)
    scores = queries @ k.astype(mx.float32).transpose(0, 1, 3, 2)
    scores = scores * (HEAD_DIM**-0.5)
    if count > 1:
        # Right-align the causal triangle when appending after a prefix.
        positions = mx.arange(length - count, length)
        visible = mx.arange(length)[None, :] <= positions[:, None]
        scores = scores.reshape(batch, KV_HEADS, groups, count, length)
        scores = mx.where(visible, scores, -float("inf"))
        scores = scores.reshape(batch, KV_HEADS, groups * count, length)
    result = mx.softmax(scores, axis=-1) @ v.astype(mx.float32)
    result = result.astype(mx.bfloat16).reshape(batch, QUERY_HEADS, count, dim)
    return result.transpose(0, 2, 1, 3).reshape(batch, count, HIDDEN)


def block(
    x: mx.array, weights: Weights, cache: Cache | None = None, *, rope=None
) -> tuple[mx.array, Cache]:
    """Append one or more tokens shaped [batch, count, 4096] without mutating the prefix."""
    batch, count, width = x.shape
    offset = 0 if cache is None else cache[0].shape[2]
    if width != HIDDEN or x.dtype != mx.bfloat16 or count < 1 or offset + count > MAX_POSITIONS:
        raise ValueError("Unexpected MiniMax hidden state")
    if cache is not None and any(
        t.shape != (batch, KV_HEADS, offset, HEAD_DIM) or t.dtype != mx.bfloat16 for t in cache
    ):
        raise ValueError("Unexpected MiniMax KV cache")
    cos, sin = rotary(offset, count) if rope is None else rope
    normalized = rms_norm(x, weights["input_layernorm.weight"])

    def project(name, heads):
        projected = normalized @ weights[f"self_attn.{name}_proj.weight"].T
        return projected.reshape(batch, count, heads, HEAD_DIM).transpose(0, 2, 1, 3)

    q = _rotate(rms_norm(project("q", QUERY_HEADS), weights["self_attn.q_norm.weight"]), cos, sin)
    k = _rotate(rms_norm(project("k", KV_HEADS), weights["self_attn.k_norm.weight"]), cos, sin)
    v = project("v", KV_HEADS)
    if cache is not None:
        k = mx.concatenate([cache[0], k], axis=2)
        v = mx.concatenate([cache[1], v], axis=2)
    x = x + _attention(q, k, v) @ weights["self_attn.o_proj.weight"].T

    normalized = rms_norm(x, weights["post_attention_layernorm.weight"])
    gate = (normalized @ weights["mlp.gate_proj.weight"].T).astype(mx.float32)
    activated = (gate * mx.sigmoid(gate)).astype(mx.bfloat16)
    up = normalized @ weights["mlp.up_proj.weight"].T
    return x + (activated * up) @ weights["mlp.down_proj.weight"].T, (k, v)


def verify_block(
    x: mx.array, weights: Weights, cache: Cache | None = None, *, rope=None
) -> tuple[mx.array, Cache]:
    """Verify candidate tokens with single-token reduction shapes, sharing one layer read.

    Use this after prompt prefill. Vectorized and single-token matrix kernels can
    round differently. Keep each proposed feedback token in its own matrix call
    when replaying a seeded decode and roll back every layer to the accepted prefix.
    """
    count = x.shape[1]
    offset = 0 if cache is None else cache[0].shape[2]
    cos, sin = rotary(offset, count) if rope is None else rope
    outputs = []
    for i in range(count):
        step_rope = (cos[i : i + 1], sin[i : i + 1])
        token, cache = block(x[:, i : i + 1, :], weights, cache, rope=step_rope)
        outputs.append(token)
    return mx.concatenate(outputs, axis=1), cache
