# Optional local cloning runtime

This worker installs a separate, optional per-user environment only after explicit
setup. The application does not distribute model weights in its binary/package.

- Inference code: `qwen-tts==0.1.1`, Alibaba Qwen team, Apache-2.0.
  [Upstream](https://github.com/QwenLM/Qwen3-TTS),
  [package](https://pypi.org/project/qwen-tts/0.1.1/).
- Model: `Qwen/Qwen3-TTS-12Hz-0.6B-Base`, revision
  `5d83992436eae1d760afd27aff78a71d676296fc`, Apache-2.0 per its
  [pinned model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base/blob/5d83992436eae1d760afd27aff78a71d676296fc/README.md).
- Included speech tokenizer/codec: Qwen3-TTS-Tokenizer-12Hz, Apache-2.0 per its
  [model card](https://huggingface.co/Qwen/Qwen3-TTS-Tokenizer-12Hz).
  The nested codec weight hash equals that separate repository's weight hash
  `836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258`.
  No separate vocoder, remote model code or pickle checkpoint is downloaded.
- The full Apache-2.0 text accompanies this worker as `voice-clone-Apache-2.0.txt`.
  The hash lock in `voice-clone-requirements-windows-cpu.txt` covers all downloaded
  Python distributions, including CPU PyTorch/Torchaudio, Transformers and the
  upstream package's dependencies. Their own licence/notice files remain in the
  installed environment's `Lib/site-packages` package and `.dist-info` directories;
  this notice does not replace them. No package is re-licensed by OpenStudio.

Licence permission for an engine is separate from speaker/reference/text rights.
The user must explicitly authorise synthetic voice creation for the stated scope.
No speaker identity, likeness, universal commercial-output right or output quality
is guaranteed. References and derived embeddings are never shared with download
hosts. Generation uses local files and offline Hugging Face/Transformers mode.

The first supported development workflow is Windows x64 / Python 3.13, CPU,
normal-rate English, one 3–15 second permitted reference, saved text at most 160
characters and output shorter than 20 seconds. Other languages, GPU variants,
training, singing and voice conversion have not been qualified by this slice.
