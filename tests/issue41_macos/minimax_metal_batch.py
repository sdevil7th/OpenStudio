"""Two independent seeds sharing streamed weights in the single-window benchmark.

Each layer runs the same tensor shapes as the one-take benchmark. Only loading and
retiring the weights are shared. Use with an exclusive, disposable pipeline.
"""

from contextlib import ExitStack, contextmanager
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch


@contextmanager
def _paired_layers(layers, **overrides):
    """Run both forwards between each layer's existing stream pre/post hooks."""
    peer = SimpleNamespace(hidden=None)

    def paired(forward):
        def run(hidden, *args, **kwargs):
            if hidden.shape != peer.hidden.shape:
                raise ValueError("Paired inputs must have identical shapes")
            result = forward(hidden, *args, **kwargs)
            peer.hidden = forward(peer.hidden, *args, **(kwargs | overrides))
            return result

        return run

    with ExitStack() as stack:
        for layer in layers:
            stack.enter_context(patch.object(layer, "forward", paired(layer.forward)))
        yield peer


@contextmanager
def _paired_sections(layers, cache):
    """Preserve Qwen3's residual order while sharing each streamed projection.

    The layer hook binds attention and both norms. For each MLP projection,
    __call__ on the first take binds its weights. Its forward then handles the
    second take before the following projection can reuse the decoded pages.
    """
    peer = SimpleNamespace(hidden=None)

    def paired(layer):
        def attend(hidden, kwargs):
            result, _ = layer.self_attn(hidden_states=layer.input_layernorm(hidden), **kwargs)
            return hidden + result

        def run(hidden, **kwargs):
            if hidden.shape != peer.hidden.shape:
                raise ValueError("Paired inputs must have identical shapes")
            a = attend(hidden, kwargs)
            b = attend(peer.hidden, kwargs | {"past_key_values": cache})
            left = layer.post_attention_layernorm(a)
            right = layer.post_attention_layernorm(b)
            mlp = layer.mlp
            ga = mlp.act_fn(mlp.gate_proj(left))
            gb = mlp.act_fn(mlp.gate_proj.forward(right))
            ga = ga * mlp.up_proj(left)
            gb = gb * mlp.up_proj.forward(right)
            first = a + mlp.down_proj(ga)
            peer.hidden = b + mlp.down_proj.forward(gb)
            return first

        return run

    with ExitStack() as stack:
        for layer in layers:
            stack.enter_context(patch.object(layer, "forward", paired(layer)))
        yield peer


def _frame(lm, rvq, hidden, mask, generator):
    """Preserve the pinned encoder's semantic draw followed by all RVQ draws."""
    import torch
    from diffusers.modular_pipelines.minimax_music3 import encoders as enc

    logits = lm.lm_head(hidden).float().masked_fill(mask, -torch.inf)
    cond, uncond = logits[:1], logits[1:2]
    guided = uncond + (cond - uncond) * enc._AR_CFG_SCALE
    threshold = torch.topk(cond, enc._AR_CFG_TOP_K, dim=-1).values[..., -1, None]
    guided = guided.masked_fill(cond < threshold, -torch.inf).masked_fill(mask.unsqueeze(0), -torch.inf)
    sampled = enc._sample_top_k(guided, generator)
    if sampled.item() == enc._AUDIO_END_TOKEN_ID:
        raise ValueError("Paired benchmark requires two full-length takes")
    semantic = (sampled - enc._AUDIO_CODE_OFFSET).repeat(2)
    return enc._generate_depth_codes(lm, rvq, hidden, semantic, generator)


def _encode(pipe, prompt, lyrics, frames, generators, sections):
    import torch
    from diffusers.modular_pipelines.minimax_music3 import encoders as enc
    from diffusers.modular_pipelines.modular_pipeline import PipelineState
    from transformers.cache_utils import DynamicCache

    _, tokens = enc.MiniMaxMusic3TokenizeStep()(
        pipe, PipelineState(values={"prompt": prompt, "lyrics": lyrics})
    )
    lm, rvq = pipe.language_model, pipe.rvq_depth_decoder
    text = lm.model.embed_tokens(tokens.get("text_ids"))
    mask = torch.ones(lm.config.vocab_size, dtype=torch.bool, device=text.device)
    mask[enc._AUDIO_CODE_OFFSET : enc._AUDIO_CODE_OFFSET + enc._SEMANTIC_VOCAB_SIZE] = False
    mask[enc._AUDIO_END_TOKEN_ID] = False

    # Only the prompt is identical. After prefill both histories grow independently,
    # with the same positions and causal mask because neither can stop early.
    result = lm.model(inputs_embeds=text, use_cache=True)
    cache = result.past_key_values
    if not isinstance(cache, DynamicCache):
        raise ValueError("Unexpected language cache")
    states = [result.last_hidden_state[:, -1]] * 2
    emitted = [[], []]
    second_cache = DynamicCache(cache, config=lm.config)
    traversal = (
        _paired_sections(lm.model.layers, second_cache)
        if sections
        else _paired_layers(lm.model.layers, past_key_values=second_cache)
    )
    with traversal as peer:
        for index in range(frames + 1):
            feedback = []
            for history, hidden, rng in zip(emitted, states, generators, strict=True):
                codes, depth = _frame(lm, rvq, hidden, mask, rng)
                if index:  # First step advances past the start token.
                    history.append(torch.cat((hidden[:1], depth), dim=-1))
                if index < frames:
                    feedback.append(enc._embed_audio_frame(lm, rvq, codes))
            if index < frames:
                peer.hidden = feedback[1]
                result = lm.model(inputs_embeds=feedback[0], past_key_values=cache, use_cache=True)
                cache = result.past_key_values
                states = (result.last_hidden_state[:, -1], lm.model.norm(peer.hidden)[:, -1])
    return [torch.stack(history, dim=1) for history in emitted]


def _flow_inputs(model, z, cond, timestep):
    """Pinned MiniMaxMusic3Transformer1DModel projection before shared blocks."""
    import torch

    h = torch.cat((z, torch.zeros_like(z), cond.transpose(1, 2)), dim=1)
    h = model.preprocess_conv(h) + h
    temb = model.time_embed(model.time_proj(timestep))
    return torch.cat((temb.unsqueeze(1), model.proj_in(h.transpose(1, 2))), dim=1)


def _denoise(pipe, features, generators, steps):
    import torch
    from diffusers.modular_pipelines.minimax_music3 import denoise as den

    model, guider = pipe.transformer, pipe.guider
    takes = []
    for frames, rng in zip(features, generators, strict=True):
        take = SimpleNamespace(
            frame_hiddens=frames,
            generator=rng,
            chunk_starts=[0],
            previous_latent=None,
            num_inference_steps=steps,
            scheduler=deepcopy(pipe.scheduler),
        )
        den.MiniMaxMusic3ChunkConditionStep()(pipe, take, 0)
        den.MiniMaxMusic3ChunkPrepareLatentsStep()(pipe, take, 0)
        scheduler_args = SimpleNamespace(
            _execution_device=pipe._execution_device, scheduler=take.scheduler
        )
        den.MiniMaxMusic3ChunkSetTimestepsStep()(scheduler_args, take, 0)
        takes.append(take)

    with _paired_layers(model.transformer_blocks) as peer:
        for i, t in enumerate(takes[0].timesteps):
            guider.set_state(step=i, num_inference_steps=steps, timestep=t)
            batches = [
                guider.prepare_inputs(
                    {"encoder_hidden_states": (take.condition, torch.zeros_like(take.condition))}
                )
                for take in takes
            ]
            if any(len(batch) != 2 for batch in batches):
                raise ValueError("Expected both guidance branches in each take")
            cond = [torch.cat([item.encoder_hidden_states for item in batch]) for batch in batches]
            z = [torch.cat([take.latents, take.latents]) for take in takes]
            timestep = t.to(z[0].dtype).expand(2)
            guider.prepare_models(model)
            try:
                peer.hidden = _flow_inputs(model, z[1], cond[1], timestep)
                first = model(
                    hidden_states=z[0],
                    timestep=timestep,
                    encoder_hidden_states=cond[0],
                    return_dict=False,
                )[0]
                second = model.proj_out(peer.hidden[:, 1:]).transpose(1, 2)
                second = model.postprocess_conv(second) + second
            finally:
                guider.cleanup_models(model)
            for take, batch, output in zip(takes, batches, (first, second), strict=True):
                for item, value in zip(batch, output.chunk(2), strict=True):
                    item.noise_pred = value
                velocity = guider(batch)[0]
                take.latents = take.scheduler.step(velocity, t, take.latents, return_dict=False)[0]
    return [take.latents for take in takes]


def generate_pair(pipe, *, prompt, lyrics, duration, steps, seeds, sections=False):
    """Return two stereo NumPy arrays in seed order. The caller scopes stable attention."""
    if len(seeds) != 2 or seeds[0] == seeds[1]:
        raise ValueError("Two distinct seeds required")
    if steps <= 0:
        raise ValueError("Expected at least one denoising step")
    import torch
    from diffusers.modular_pipelines.minimax_music3.before_denoise import _CHUNK_FRAMES
    from diffusers.modular_pipelines.minimax_music3.decoders import (
        MiniMaxMusic3VocoderDecodeStep,
    )
    from diffusers.modular_pipelines.modular_pipeline import PipelineState

    frames = int(duration * pipe.frame_rate)
    if not 1 <= frames <= _CHUNK_FRAMES:
        raise ValueError("Only a single nonempty window is supported")
    generators = [torch.Generator("cpu").manual_seed(seed) for seed in seeds]
    with torch.inference_mode():
        features = _encode(pipe, prompt, lyrics, frames, generators, sections)
        latents = _denoise(pipe, features, generators, steps)
        outputs = []
        for latent in latents:
            state = PipelineState(values={"latent_chunks": [latent], "output_type": "np"})
            _, decoded = MiniMaxMusic3VocoderDecodeStep()(pipe, state)
            outputs.append(decoded.get("audios")[0])
    return tuple(outputs)
