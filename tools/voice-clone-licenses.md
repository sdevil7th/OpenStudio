# Optional local cloning runtime

This worker installs a separate, optional per-user environment only after explicit
setup. The application does not distribute model weights in its binary/package.

- Alibaba Qwen team's inference code `qwen-tts==0.1.1` uses Apache-2.0.
  [Upstream](https://github.com/QwenLM/Qwen3-TTS),
  [package](https://pypi.org/project/qwen-tts/0.1.1/).
- The model `Qwen/Qwen3-TTS-12Hz-0.6B-Base`, revision
  `5d83992436eae1d760afd27aff78a71d676296fc`, uses Apache-2.0 per its
  [pinned model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base/blob/5d83992436eae1d760afd27aff78a71d676296fc/README.md).
- The included Qwen3-TTS-Tokenizer-12Hz speech codec uses Apache-2.0 per its
  [model card](https://huggingface.co/Qwen/Qwen3-TTS-Tokenizer-12Hz).
  The nested codec weight hash equals that separate repository's weight hash
  `836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258`.
  No separate vocoder, remote model code or pickle checkpoint is downloaded.
- The full Apache-2.0 text accompanies this worker as `voice-clone-Apache-2.0.txt`.

## CPU runtime

Setup verifies each downloaded wheel against a SHA-256 hash in the platform's
lock file. The locks cover PyTorch, Torchaudio, Transformers, Qwen and their
dependencies. Setup uses PyPI on all platforms and the PyTorch CPU wheel index
on Windows and Linux.

| Platform | 64-bit CPython | Wheel lock |
| --- | --- | --- |
| Windows x64 | 3.13 | `voice-clone-requirements-windows-cpu.txt` |
| macOS on Apple silicon | 3.11–3.13 | `voice-clone-requirements-macos-cpu.txt` |
| Linux x86-64 with glibc 2.28 or newer | 3.11–3.13 | `voice-clone-requirements-linux-cpu.txt` |

The packages retain their own licence and notice files in the environment's
`site-packages` and `.dist-info` directories. This notice does not replace them.
OpenStudio does not re-license those packages.

## Voice permissions

Licence permission for an engine is separate from speaker/reference/text rights.
The user must explicitly authorise synthetic voice creation for the stated scope.
No speaker identity, likeness, universal commercial-output right or output quality
is guaranteed. References and derived embeddings are never shared with download
hosts. Generation uses local files and offline Hugging Face/Transformers mode.

Each request uses one permitted 3–15 second reference and up to 160 characters
of saved text in one of the languages listed in `voice-clone-model.json`.
Output must end within 20 seconds. Review each reading before use.
