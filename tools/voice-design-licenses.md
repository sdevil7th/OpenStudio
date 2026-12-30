# Optional original voice design runtime

Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign by the Qwen team, Alibaba Cloud.
Pinned revision: `5ecdb67327fd37bb2e042aab12ff7391903235d3`.
The model card declares Apache-2.0:
https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign/blob/5ecdb67327fd37bb2e042aab12ff7391903235d3/README.md

The included speech tokenizer is from the same pinned repository. Its checksummed
files are listed separately in voice-design-model.json. Apache-2.0 text is copied
alongside this notice as voice-clone-Apache-2.0.txt.

Inference reuses the existing isolated, hash-locked qwen-tts 0.1.1 / Transformers
4.57.3 / Torch 2.10 CPU environment. Existing runtime dependency notices continue
to apply; this setup downloads weights/configuration only and adds no packages.
No claim of pronunciation, voice identity or commercial output clearance is made
by a successful model setup. Review the generated sample and intended use.
