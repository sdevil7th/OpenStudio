# Private desktop text jobs

Open **Session options → Desktop render jobs**. In the Android app, choose **On-device & desktop renders**. The [Android local render](../../docs/platform/android-rendering.md) uses a separate engine and needs no job code. Choose speech, translation or an original instrumental description. Enter your own text or select the current cue. Save the encrypted request and keep its 43-character code separately. Send the file and code separately to a trusted desktop. There is no network listener, hosted inference or automatic upload.

The job contains the selected text, task, project ID, starting frame, tempo and duration. The response repeats those fields so they can be reviewed after closing Studio. Anyone with both the code and file can read the contents and create replies. Treat the code like a password. Use a new request for each task and trust only a reply from your own computer. Closing the sheet forgets the code.

## Desktop operation

Use Node 26 LTS from this checkout. Select a private workspace on an appropriate disk with a new output filename. The helper asks for the code on standard input. It checks the operation before starting an engine and ignores paths from the job. No shell, credential arguments or public endpoint are needed.

```sh
node tools/platform/render-text.mjs speech /private/input.osjob /private/reply.osjob
```

- `speech` uses the installed macOS system voice to create a 48 kHz mono WAV. No microphone or cloned voice is requested.
- `translation` uses [the desktop translation helper](../cue_translation.py). Set `OPENSTUDIO_TEXT_PYTHON` to the absolute path of the installed Python executable with ONNX Runtime, NumPy, tokenizers and protobuf. Set `OPENSTUDIO_TRANSLATION_ROOT` to the absolute folder of the pinned English-to-Spanish OPUS model. Install it separately through the desktop workflow or the helper's explicit `--setup` command. A job never installs models.
- `music` calls the [desktop ACE-Step generator](../generate_music.py). Set `OPENSTUDIO_TEXT_PYTHON` to the managed generation Python executable and `OPENSTUDIO_ACE_ROOT` to its complete local ACE-Step XL Turbo Diffusers cache or snapshot. This path checks the installed snapshot and asks for a 10–60 second instrumental at the supplied tempo. It requires a separately qualified runtime and sufficient memory. Only the file round trip and refusal when the checkpoint is absent have been tested in this worktree. In-browser ACE-Step stays disabled.

The helper creates a temporary private directory beside the reply and removes its files on normal exit or a handled error. A force quit can leave unencrypted work files there. Use private local storage and remove abandoned job folders after inspecting them. The helper refuses to overwrite existing replies. On the Mac mini use the external SSD for jobs and runtime caches.

Return to the requesting project, enter the saved code, then choose **Review encrypted reply**. Check the returned request text and time. Preview audio before inserting a new track. A translation adds a separate cue at the matching original interval or a four-second cue at the saved position. Undo removes the insertion. Existing project sync and backup settings apply once you insert material.

## Review a linked cue

Select a saved cue when creating the request. Studio includes the cue ID, source text and original start and end. Use **Reopen saved request** with the request file and separate code to resume a review after closing the panel. The editor checks a linked cue again before insertion. If it changed or disappeared, review the current cue and create a fresh request. Older free-text requests have no cue association.

**Lyrics & captions → Dialogue take** is a separate local review. Choose a clip and use **Approve take**. The project stores the raw clip and source identity, placement, offset and length. Revisit the approval after changing the audio or timing. It does not approve processing, rights or distribution. **Clear approval** and Undo are available.
