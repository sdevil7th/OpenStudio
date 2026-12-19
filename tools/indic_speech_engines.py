"""Offline, provider-specific inference. All imported model code comes from the verified installation."""
from contextlib import contextmanager, ExitStack, nullcontext
import io
import os
from pathlib import Path
import re
import sys
from unittest.mock import patch

from voice_clone import ProtocolError


def phrasing(text, byte_limit):
    """Preserve native-script words, danda, numbers and line endings at chunk boundaries."""
    pieces = []
    current = ""
    for token in re.findall(r"\S+\s*", text):
        if len(token.rstrip().encode("utf-8")) > byte_limit:
            raise ProtocolError("One word exceeds the provider's cue budget. Split the text before generating.")
        if current and len((current + token).rstrip().encode("utf-8")) > byte_limit:
            pieces.append(current.strip())
            current = ""
        current += token
        if re.search(r"[।॥.!?][”’\")]?\s*$", token):
            pieces.append(current.strip())
            current = ""
    if current.strip():
        pieces.append(current.strip())
    return pieces


def hindi_duration_divisor(words, seconds, segments):
    """Limit excess UTF-8 frames for an English prompt and plain Hindi only.

    The pinned infer_batch_process appends one ASCII space to the conditioned
    prompt and uses a single divisor for every phrase. Protect the shortest
    phrase too. This changes the frame budget before inference, never the PCM.
    """
    if not segments or not words.isascii() or len(re.findall(r"[a-zA-Z]", words)) < 24:
        return 1.0
    divisor = 1.85
    for segment in segments:
        if (not re.fullmatch(r"[\u0900-\u0965\u0970-\u097f\s,.!?…‘’“”'\-]+", segment)
                or len(re.findall(r"[\u0904-\u0939\u0958-\u095f]", segment)) < 7):
            return 1.0
        estimate = seconds * len(segment.encode("utf-8")) / (len(words) + 1)
        # Reserve 100 ms per code point or 2.1 s per phrase, subject to the
        # original budget. See the paired short-question trials in the QA log.
        divisor = min(divisor, estimate / max(2.10, 0.10 * len(segment)))
    return max(1.0, divisor)


def offline():
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false", WANDB_MODE="disabled")
    # The vendored inference sources live in an immutable pack.
    sys.dont_write_bytecode = True


@contextmanager
def _indicf5_embeddings(transformer):
    """Reuse the two fixed text conditions only within a single denoise pass."""
    # The pinned CFM.sample supplies the same immutable token tensor for
    # every ODE step. Its guided and unguided branches use different text
    # embeddings. The next phrase gets a fresh tensor, even at equal length.
    encode = transformer.text_embed.forward
    rotate = transformer.rotary_embed.forward_from_seq_len
    cached_text = cached_length = rotary_length = rotary = None
    embeddings = {}

    def text_forward(text, seq_len, drop_text=False):
        nonlocal cached_text, cached_length
        if text is not cached_text or seq_len != cached_length:
            embeddings.clear()
            cached_text, cached_length = text, seq_len
        if drop_text not in embeddings:
            embeddings[drop_text] = encode(text, seq_len, drop_text=drop_text)
        return embeddings[drop_text]

    def positions(seq_len):
        nonlocal rotary_length, rotary
        if seq_len != rotary_length:
            rotary = rotate(seq_len)
            rotary_length = seq_len
        return rotary

    with patch.object(transformer.text_embed, "forward", text_forward), \
            patch.object(transformer.rotary_embed, "forward_from_seq_len", positions):
        yield


class IndicF5:
    def __init__(self, directory, device):
        from safetensors import safe_open
        from accelerate import init_empty_weights
        sys.path.insert(0, str(directory))
        from f5_tts.model import CFM, DiT
        from f5_tts.model.utils import get_tokenizer
        from f5_tts.infer.utils_infer import load_vocoder, infer_batch_process

        self.device, self.infer = device, infer_batch_process
        # IndicF5 combines compiled CFM and vocoder weights in one checkpoint.
        # Construct the eager CFM before restoring each namespace independently.
        vocab, vocab_size = get_tokenizer(str(directory / "checkpoints/vocab.txt"), "custom")
        # Every parameter is assigned below. Keep non-persistent positional
        # buffers real while avoiding an entire randomly initialized model.
        with init_empty_weights(include_buffers=False):
            self.model = CFM(transformer=DiT(dim=1024, depth=22, heads=16, ff_mult=2, text_dim=512, conv_layers=4,
                                             text_num_embeds=vocab_size, mel_dim=100),
                             mel_spec_kwargs=dict(mel_spec_type="vocos"), vocab_char_map=vocab)
        self.vocoder = load_vocoder("vocos", is_local=True, local_path=str(directory / "vocos"), device="cpu")
        with safe_open(str(directory / "model.safetensors"), framework="pt", device="cpu") as weights:
            for prefix, module in (("ema_model.", self.model), ("vocoder.", self.vocoder)):
                state = {name[len(prefix):].removeprefix("_orig_mod."): weights.get_tensor(name)
                         for name in weights.keys() if name.startswith(prefix)}
                if not state and prefix == "vocoder.":
                    continue  # The pinned Vocos pack already supplied these weights.
                if not state:
                    # The eager CFM and its compiled module have the same named parameters.
                    targets = set(module.state_dict())
                    state = {name.removeprefix("_orig_mod."): weights.get_tensor(name) for name in weights.keys()
                             if name.removeprefix("_orig_mod.") in targets}
                missing, unexpected = module.load_state_dict(state, strict=False, assign=True)
                if unexpected or set(dict(module.named_parameters())).intersection(missing):
                    raise ProtocolError("IndicF5 weights do not match the pinned inference architecture.")
        self.model.eval().to(device)
        self.vocoder.eval().to(device)

    def condition(self, raw, audio, sample_rate, words):
        import torch
        self.prompt = (torch.from_numpy(audio.copy()).unsqueeze(0), sample_rate)
        # The upstream file-based preprocessor also separates the prompt and generated sentence.
        self.words = words + (" " if words.endswith((".", "!", "?", "।", "॥")) else ". ")
        self.duration = len(audio) / sample_rate

    def generate(self, text, *, english_to_hindi=False):
        # Use the part of the official pipeline which accepts in-memory audio.
        # This avoids its temporary plaintext reference WAV and ASR fallback.
        bytes_per_second = len(self.words.encode("utf-8")) / self.duration
        if len(text.encode("utf-8")) / bytes_per_second > 60:
            raise ProtocolError("The cue exceeds 60 seconds at the reference speaker's pace. Split the cue or check the reference transcript.")
        limit = int(bytes_per_second * (25 - self.duration))
        segments = phrasing(text, max(1, min(limit, 400)))
        self.duration_divisor = hindi_duration_divisor(self.words, self.duration, segments) if english_to_hindi else 1.0
        transformer = getattr(self.model, "transformer", None)
        with _indicf5_embeddings(transformer) if transformer is not None else nullcontext():
            wav, rate, _ = self.infer(self.prompt, self.words, segments, self.model, self.vocoder,
                                      mel_spec_type="vocos", device=self.device, speed=self.duration_divisor)
        return wav, rate


@contextmanager
def _banglabox_alignment_hooks(analyzer_type):
    # The pinned T3 creates a new analyzer for every segment. Its three hooks
    # run on shared layers, but upstream discards their removal handles.
    add_spy = analyzer_type._add_attention_spy
    with ExitStack() as handles:
        def add_scoped_spy(analyzer, transformer, buffer_idx, layer_idx, head_idx):
            layer = transformer.layers[layer_idx].self_attn
            register = layer.register_forward_hook

            def register_spy(hook):
                handle = register(hook)
                handles.callback(handle.remove)
                return handle

            # Capture only the registration made by this analyzer's setup in
            # the single-job worker. Other hooks on the layer keep their handles.
            with patch.object(layer, "register_forward_hook", register_spy):
                return add_spy(analyzer, transformer, buffer_idx, layer_idx, head_idx)

        with patch.object(analyzer_type, "_add_attention_spy", add_scoped_spy):
            yield


def _banglabox_phrase(wav, rate):
    """Keep quiet syllables and the pinned 80/50 ms phrase spacing."""
    import numpy as np

    if (rate != 24000 or not isinstance(wav, np.ndarray) or wav.ndim != 1
            or wav.dtype.kind != "f" or not 4 <= wav.size <= 60 * rate
            or not np.isfinite(wav).all()):
        raise ProtocolError("BanglaBox returned invalid phrase audio. Shorten the cue or try another take.")
    magnitude = np.abs(wav)
    peak = float(magnitude.max())
    if peak < .000001:
        raise ProtocolError("BanglaBox returned a silent phrase. Try another take.")

    # The upstream absolute RMS thresholds can cut off a whisper on either
    # side. Trim only samples below both -72 dBFS and -55 dB relative to peak.
    active = magnitude > min(10 ** (-72 / 20), peak * 10 ** (-55 / 20))
    first = max(0, int(active.argmax()) - round(.030 * rate))
    last = min(wav.size, wav.size - int(active[::-1].argmax()) + round(.060 * rate))
    before, after = round(.080 * rate), round(.050 * rate)
    result = np.zeros(before + last - first + after, dtype=np.float32)
    body = result[before:-after]
    body[:] = wav[first:last]
    # Some decoded phrases stop well away from zero, even without trimming.
    ramp = np.sin(np.linspace(0, np.pi / 2, min(round(.004 * rate), len(body) // 2))) ** 2
    body[:len(ramp)] *= ramp
    body[-len(ramp):] *= ramp[::-1]
    return result


class BanglaBox:
    def __init__(self, directory, device):
        sys.path.insert(0, str(directory / "inference"))
        import infer
        from src.chatterbox_.models.t3.inference.alignment_stream_analyzer import AlignmentStreamAnalyzer
        if not callable(getattr(infer, "_stage2_norm", None)):
            raise ProtocolError("The pinned BanglaBox text normalizer failed to load.")
        self.model = infer.BanglaTTS(root=str(directory), device=device)
        t3 = self.model.m.t3
        original_inference = t3.inference

        def checked_inference(*args, **kwargs):
            with _banglabox_alignment_hooks(AlignmentStreamAnalyzer):
                tokens = original_inference(*args, **kwargs)
            if tokens.ndim != 2 or tokens.shape[1] == 0 or int(tokens[0, -1]) != int(t3.hp.stop_speech_token):
                raise ProtocolError("BanglaBox did not finish the cue. Shorten the line and generate again.")
            return tokens
        t3.inference = checked_inference

    def condition(self, raw, audio, sample_rate, words):
        # Chatterbox uses librosa/soundfile; this seekable WAV lives only in memory.
        self.model.m.prepare_conditionals(io.BytesIO(raw))

    def generate(self, text):
        import numpy as np
        parts = []
        frames = 0
        rate = self.model.sr
        for segment in phrasing(text, 300):
            # None reuses the speaker condition prepared from the permitted reference.
            wav, rate = self.model.tts(segment, ref_wav=None, trim=False, best_of=1)
            wav = _banglabox_phrase(wav, rate)
            frames += len(wav)
            if frames > rate * 60:
                raise ProtocolError("Generated speech exceeds the 60-second cue budget.")
            parts.append(wav)
        return (parts[0] if len(parts) == 1 else np.concatenate(parts)), rate


def load(provider, directory, device):
    offline()
    import torch
    if device not in ("cpu", "cuda") or (device == "cuda" and not torch.cuda.is_available()):
        raise ProtocolError("The selected speech device is unavailable.")
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    torch.manual_seed(42)
    if provider == "indicf5-local":
        return IndicF5(Path(directory), device)
    if provider == "banglabox-local":
        return BanglaBox(Path(directory), device)
    raise ProtocolError("Unknown speech provider.")
