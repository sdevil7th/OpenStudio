"""Bounded offline word alignment using separate English and multilingual models."""
from __future__ import annotations
import argparse
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import sys
import unicodedata

spec = importlib.util.spec_from_file_location("reference_asr", Path(__file__).with_name("reference_asr.py"))
asr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(asr)
ProtocolError = asr.ProtocolError
review_spec = importlib.util.spec_from_file_location("dialogue_alignment_review", Path(__file__).with_name("dialogue_alignment_review.py"))
review = importlib.util.module_from_spec(review_spec)
review_spec.loader.exec_module(review)
REVISION = "87c7102498dcde7456f24cfd30239ca606ed9063"
ALGORITHM = "whisper-tiny-en-cross-attention-dtw-v1"
WORD = re.compile(r"[A-Za-z]+(?:['’][A-Za-z]+)*")
SCRIPT = re.compile(r"""[A-Za-z\s.,!?;:'"()–—…“”‘’\-]+""")
LIMIT = 128 * 1024**2
MULTILINGUAL_REVISION = "169d4a4341b33bc18d8881c4b69c2e104e1cc0af"
MULTILINGUAL_ALGORITHM = "whisper-tiny-multilingual-cross-attention-dtw-v1"
LETTERS = {"es": "A-Za-zÁÉÍÓÚÜÑáéíóúüñ", "de": "A-Za-zÄÖÜẞäöüß"}


def words_in(text, language="en"):
    word, script = WORD, SCRIPT
    if language != "en":
        if language not in LETTERS:
            raise ProtocolError("Choose a saved English, Spanish or German cue.")
        letters = LETTERS[language]
        word = re.compile(f"[{letters}]+(?:['’][{letters}]+)*")
        script = re.compile(rf"""[{letters}\s.,¡!¿?;:'"()–—…“”„‘’«»\-]+""")
    if isinstance(text,str):
        text=unicodedata.normalize("NFC",text)
    if not isinstance(text, str) or not 1 <= len(text) <= 400 or not script.fullmatch(text):
        raise ProtocolError("Use the saved language’s alphabet and up to 400 characters. Spell out numbers before alignment.")
    words = list(word.finditer(text))
    if not 1 <= len(words) <= 64:
        raise ProtocolError("Align one to 64 words at a time.")
    return words


def normalized(words):
    return [w.group().lower().replace("’", "'") for w in words]


def recognized_words(ids, tokenizer, model, language):
    if not len(ids) or int(ids[-1]) != model.config.eos_token_id:
        return []
    try:
        return words_in(tokenizer.decode(ids, skip_special_tokens=True).strip(), language)
    except ProtocolError:
        return []


def active_window(audio, rate):
    """Avoid anchoring a first word at time zero through a silent lead-in."""
    import numpy as np
    stride = max(1, rate // 100)
    padded = np.pad(audio.astype("float64"), (0, (-len(audio)) % stride))
    rms = np.sqrt(np.mean(padded.reshape(-1, stride)**2, axis=1))
    if np.max(rms) < .001:
        raise ProtocolError("No clear speech in the selected take interval.")
    voiced = np.flatnonzero(rms >= max(.0005, np.max(rms)*.018))
    if len(voiced) < 8:
        raise ProtocolError("Not enough speech in the selected take interval.")
    return max(0, (int(voiced[0])-1)*stride), min(len(audio), (int(voiced[-1])+2)*stride)


def load_interval(request):
    import numpy as np
    import soundfile as sf
    supplied = request.get("filePath")
    if not isinstance(supplied, str) or not Path(supplied).is_absolute() or supplied.startswith(("\\\\","//")):
        raise ProtocolError("Choose a local retained WAV or FLAC.")
    f = asr.common.plain(supplied)
    if not f.is_absolute() or f.suffix.lower() not in {".wav", ".flac"} or not f.is_file() or not 0 < f.stat().st_size <= LIMIT:
        raise ProtocolError("Use a local WAV or FLAC under 128 MiB.")
    digest = asr.common.digest(f)
    if request.get("expectedSha256") and request["expectedSha256"] != digest:
        raise ProtocolError("The retained source audio changed before alignment.")
    offset, duration = request.get("offset"), request.get("duration")
    if any(type(x) not in (float,int) or not math.isfinite(x) for x in (offset,duration)) or offset < 0 or not .5 <= duration <= 20:
        raise ProtocolError("Select a retained take interval between half a second and 20 seconds.")
    with sf.SoundFile(f) as source:
        rate = source.samplerate
        if source.format not in {"WAV","WAVEX","FLAC"} or not 8000 <= rate <= 96000 or not 1 <= source.channels <= 2:
            raise ProtocolError("Use mono or stereo PCM/FLAC at 8–96 kHz.")
        first, end = (math.floor(n*rate+.5) for n in (offset, offset+duration))
        if first < 0 or end > len(source) or end <= first:
            raise ProtocolError("The retained take interval exceeds its source.")
        source.seek(first)
        audio = source.read(end-first, dtype="float32", always_2d=True)
        if len(audio) != end-first or not np.all(np.isfinite(audio)):
            raise ProtocolError("The source window is incomplete or contains invalid samples.")
    # Preserve a usable phase-inverted stereo take: inspect the stronger channel
    # when averaging would cancel most of the available signal.
    mono = audio.mean(axis=1)
    power = np.mean(audio.astype("float64")**2, axis=0)
    if np.mean(mono.astype("float64")**2) < .1*max(power):
        mono = audio[:, int(np.argmax(power))]
    return mono, rate, digest, first


def separated_boundaries(candidates):
    """Choose strictly ordered measured frames with the smallest departure from
    the full-head DTW path. Never split a coincident word by invented spacing."""
    paths = {-1: (0, [])}
    for estimates in candidates:
        next_paths = {}
        for frame in set(estimates):
            possible = [v for previous,v in paths.items() if previous < frame]
            if possible:
                cost,path=min(possible)
                next_paths[frame]=(cost+abs(frame-estimates[0]),path+[frame])
        if not next_paths:
            raise ProtocolError("Word boundaries overlap. Check the recording and script before retrying.")
        paths=next_paths
    return min(paths.values())[1]


def load_model(root, language="en"):
    multilingual = language != "en"
    asr.check_runtime(root)
    asr.verify_model(root, multilingual)
    if asr.manifest(multilingual)["revision"] != (MULTILINGUAL_REVISION if multilingual else REVISION):
        raise ProtocolError("The alignment model revision changed.")
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false")
    import torch
    from transformers import WhisperProcessor, WhisperTokenizerFast, WhisperForConditionalGeneration
    local = str(asr.model_path(root, multilingual))
    processor = WhisperProcessor.from_pretrained(local,local_files_only=True,trust_remote_code=False)
    tokenizer = WhisperTokenizerFast.from_pretrained(local,local_files_only=True,trust_remote_code=False)
    model = WhisperForConditionalGeneration.from_pretrained(local,local_files_only=True,trust_remote_code=False,
        use_safetensors=True,dtype=torch.float32,attn_implementation="eager").eval()
    return processor,tokenizer,model


def align(root, request, engine=None):
    import numpy as np
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false")
    import torch
    from scipy.signal import resample_poly
    from transformers.modeling_outputs import BaseModelOutput
    text = request.get("text")
    language = request.get("language")
    words = words_in(text, language)
    multilingual = language != "en"
    allow_partial = request.get("allowPartial", False)
    if type(allow_partial) is not bool:
        raise ProtocolError("Invalid word timing review option.")
    audio, rate, digest, first = load_interval(request)
    start, end = active_window(audio, rate)
    divisor = math.gcd(rate,16000)
    speech = resample_poly(audio[start:end],16000//divisor,rate//divisor) if rate != 16000 else audio[start:end]
    processor,tokenizer,model = engine if engine is not None else load_model(root, language)
    inputs = processor(speech,sampling_rate=16000,return_tensors="pt",return_attention_mask=True)
    reply = {"success": True, "text": text, "language": language, "sourceSha256": digest, "sourceSampleRate": rate,
             "sourceStartFrame": first, "sourceFrameCount": len(audio), "offset": request["offset"], "duration": request["duration"],
             "modelRevision": MULTILINGUAL_REVISION if multilingual else REVISION,
             "algorithm": MULTILINGUAL_ALGORITHM if multilingual else ALGORITHM}
    # Independently decode first. A forced decoder can put *any* script on a
    # timeline, so an unrecognized word invalidates the whole proposed map.
    with torch.inference_mode():
        encoder=model.model.encoder(inputs.input_features)
        if multilingual:
            # Forced language tokens can otherwise make a short, ambiguous take
            # resemble the requested script. Read the unprompted language vote.
            initial=model(encoder_outputs=encoder,decoder_input_ids=torch.tensor([[model.config.decoder_start_token_id]]))
            language_ids=list(model.generation_config.lang_to_id.values())
            expected_id=model.generation_config.lang_to_id[f"<|{language}|>"]
            probability=initial.logits[0,0,language_ids].softmax(dim=-1)[language_ids.index(expected_id)].item()
            if not math.isfinite(probability) or probability<=.5:
                if allow_partial:
                    return {**reply, "partial": True, "words": [{"word": word.group()} for word in words]}
                raise ProtocolError("The recording language is ambiguous or differs from the saved cue.")
        # The script is never sent to either recognizer pass. Beam expansion can
        # replace fields in encoder_outputs, so the timing pass keeps its own view.
        def transcribe(features, encoded_features, beams):
            encoded = BaseModelOutput(last_hidden_state=encoded_features.last_hidden_state)
            decoded = model.generate(**features, encoder_outputs=encoded, do_sample=False, num_beams=beams,
                                     max_new_tokens=180, return_timestamps=False, return_dict_in_generate=True,
                                     **({"language": language, "task": "transcribe"} if multilingual else {}))
            return recognized_words(decoded.sequences[0], tokenizer, model, language)

        def time_text(transcript):
            return time_transcript(transcript, language, encoder, tokenizer, model, len(speech), start/rate, request["duration"])

        expected = normalized(words)
        primary = transcribe(inputs, encoder, 1)
        primary_words = normalized(primary)
        candidates = [primary]
        whole_line = primary_words == expected
        if multilingual and not whole_line:
            another = transcribe(inputs, encoder, 4)
            candidates.append(another)
            whole_line = normalized(another) == expected
            if whole_line:
                reply["transcriptVerification"] = "independent-beam-4"
        elif not multilingual:
            # Conversation cuts often begin directly on speech. A fixed 300 ms
            # silent lead-in supplies another independent recognition view.
            # The original recording always owns the word-timing clock.
            padded = processor(np.pad(speech, (4800, 0)), sampling_rate=16000,
                               return_tensors="pt", return_attention_mask=True)
            another = transcribe(padded, model.model.encoder(padded.input_features), 1)
            candidates.append(another)
            alternate_words = normalized(another)
            # An alternative that happens to match a typed script is insufficient
            # evidence to certify a whole line. Use the primary view for full
            # verification, and withhold a near-identical contested alternative
            # even when the typed sentence matches the primary reading.
            if len(primary_words) == len(alternate_words) and sum(
                    a != b for a, b in zip(primary_words, alternate_words)) == 1:
                whole_line = False
        if whole_line:
            try:
                return {**reply, "words": time_text(text)}
            except ProtocolError:
                if not allow_partial:
                    raise
        elif not allow_partial:
            raise ProtocolError("The recognized words differ from the saved script. Check the take, script and selected source window.")

        def time_candidate(candidate):
            try:
                return time_text(candidate)
            except ProtocolError:
                # No usable path for this recognized sentence. Decoder, model
                # and filesystem errors are allowed to propagate to the caller.
                return []

        transcripts = list(dict.fromkeys(" ".join(w.group() for w in candidate) for candidate in candidates if candidate))
        suggestions = review.choose_conversational_spans([w.group() for w in words], transcripts, time_candidate, language)
        return {**reply, "partial": True, "words": suggestions}


def time_transcript(text, language, encoder, tokenizer, model, sample_count, start_seconds, duration):
    """Time words against the original encoder and retained source window."""
    import numpy as np
    import torch
    from transformers.models.whisper.generation_whisper import _median_filter, _dynamic_time_warping

    words = words_in(text, language)
    with torch.inference_mode():
        source=" "+unicodedata.normalize("NFC",text)
        enc=tokenizer(source,add_special_tokens=False,return_offsets_mapping=True)
        tokens=enc.input_ids
        if not 0<len(tokens)<=180:
            raise ProtocolError("The script exceeds the alignment token limit.")
        prompt=[model.config.decoder_start_token_id]
        if language != "en":
            prompt.extend([model.generation_config.lang_to_id[f"<|{language}|>"], model.generation_config.task_to_id["transcribe"]])
        prompt.append(model.generation_config.no_timestamps_token_id)
        full=prompt+tokens+[model.config.eos_token_id]
        output=model(encoder_outputs=encoder,decoder_input_ids=torch.tensor([full]),output_attentions=True,use_cache=False)
        no_speech_id = tokenizer.convert_tokens_to_ids("<|nocaptions|>")
        no_speech_probability = output.logits[0,0].softmax(dim=-1)[no_speech_id].item()
        if not math.isfinite(no_speech_probability) or no_speech_probability > .6:
            raise ProtocolError("The model did not find clear speech in this take interval.")
        first_token=len(prompt)-1
        frames=max(1,min(output.cross_attentions[0].shape[-1],math.ceil(sample_count/320)))
        if frames<len(words)+1: raise ProtocolError("Speech is too short for the saved word count.")
        weights=torch.stack([output.cross_attentions[layer][0,head,:,:frames] for layer,head in model.generation_config.alignment_heads])
        # Hugging Face returns normalized attention over the padded 30-second
        # input. Re-normalize on the actual take before comparing text rows.
        weights=weights / weights.sum(dim=-1,keepdim=True).clamp_min(1e-10)
        std,mean=torch.std_mean(weights,dim=-2,keepdim=True,unbiased=False)
        weights=_median_filter((weights-mean)/std.clamp_min(1e-8),model.config.median_filter_width)
        def boundary_frames(heads):
            matrix=heads.mean(dim=0)[first_token:-1].cpu().numpy().astype("float64")
            token_index,time_index=_dynamic_time_warping(-matrix)
            return time_index[np.concatenate(([True],np.diff(token_index)!=0))]
        changes=boundary_frames(weights)
        split_a,split_b=boundary_frames(weights[::2]),boundary_frames(weights[1::2])
        probs=output.logits[0,first_token:first_token+len(tokens),:model.config.eos_token_id].softmax(dim=-1)
        confidence=probs[torch.arange(len(tokens)),torch.tensor(tokens)].cpu().numpy()
    word_tokens=[]
    for match in words:
        left,right=match.start()+1,match.end()+1
        indices=[i for i,(a,b) in enumerate(enc.offset_mapping) if a<right and b>left]
        if not indices or indices[0]>=len(changes): raise ProtocolError("This word could not be mapped to its spoken tokens.")
        word_tokens.append(indices)
    candidates=[tuple(int(path[indices[0]]) for path in (changes,split_a,split_b)) for indices in word_tokens]
    frames=separated_boundaries(candidates)
    result=[]
    for i,(match,indices,frame) in enumerate(zip(words,word_tokens,frames)):
        at=round(start_seconds+frame*.02,6)
        if at>=duration or result and at<=result[-1]["at"]:
            raise ProtocolError("Word boundaries could not be separated inside the selected take.")
        # Decoder support is a review hint, not calibrated recognition accuracy.
        support=float(min(confidence[indices]))
        # Two disjoint subsets of the timing heads disagreeing by >100ms
        # flag uncertainty even if the transcript itself was easy to predict.
        principal, a, b = candidates[i]
        collision = (i>0 and principal==candidates[i-1][0]) or (i+1<len(words) and principal==candidates[i+1][0])
        if not result or collision or frame!=principal or abs(a-b)>5:
            support=min(.50,support)
        result.append({"word":match.group(),"at":at,"confidence":round(support,4)})
    return result


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--root",required=True,type=Path)
    parser.add_argument("--request",required=True,type=Path)
    parser.add_argument("--result",required=True,type=Path)
    args=parser.parse_args()
    try:
        import torch
        torch.set_num_threads(4)
        torch.set_num_interop_threads(1)
        request=json.loads(asr.common.plain(args.request).read_text(encoding="utf-8-sig"))
        asr.common.write_json(args.result,align(asr.common.plain(args.root),request))
    except Exception as error:
        asr.common.write_json(args.result,{"success":False,"error":str(error) if type(error) is ProtocolError else "Local word alignment failed. Check the pinned model and take format."})
        sys.exit(1)
