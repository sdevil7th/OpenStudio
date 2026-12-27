# Local speech and experimental voice cloning

The speech changes below are **unshipped development work** after app revision
`b553971`, reviewed December 26, 2026. Windows, Mac and Linux share the same
speech workflows. Check the requirements before choosing a voice.

| To do this | Choose | What to install |
| --- | --- | --- |
| Try a line without a recording | [Studio A or Studio B](#generate-and-insert-speech) | Optional eSpeak NG pack and 64-bit Python 3.10 or later |
| Narrate in your own voice | [Qwen3-TTS](#experimental-local-voice-cloning) | Qwen CPU pack and the [Python version for your computer](#choose-a-computer-and-set-up-qwen3-tts) |
| Read Hindi or Bengali | [IndicF5 or BanglaBox](#record-your-voice-for-hindi-or-bengali-speech) | Separate environments with 64-bit Python 3.10 or 3.11. IndicF5 requires model access and the exact reference words. |
| Create an original performance | [VoiceDesign](#original-voice-design--november-17) | Qwen environment and the 4.52 GB VoiceDesign checkpoint |
| Draft English reference text or time dialogue | [Whisper](#optional-automatic-reference-draft--november-17) | Qwen environment and separate English or Spanish/German models |
| Translate a saved cue | [OPUS-MT or M2M100](#dubbing-preparation-and-batches--november-17) | Qwen environment and the selected translation pack |

Initial downloads require your approval. Once installed, the engines process
your script and recordings locally. Reopen older projects with their saved
audio. To generate a new take for a character assigned a Microsoft voice,
choose a current voice and update the assignment explicitly. OpenStudio keeps
the earlier voice identity and recordings when you open the project.

The November 17 [video dubbing plan](video-dubbing-plan.md) adopts all compared
OmniVoice capability groups and sequences linked picture/audio, synchronized
video delivery and expanded speech controls. P0.1–P0.3 linked import/editing/delivery and P1.1 dialogue preparation/rehearsal
are implemented in development. P1.2 adds bounded controls/fit and reusable character bindings below, without changing the
cloning model or introducing a new provider. The later language continuation adds
ten explicit cloning output languages; see below.

## Direct one line against picture

In **Speech & Voices → Dub to picture**, save a line and choose **Direct line**
in its inspector. Try Neutral, Angry, Afraid, Relieved, Sad or Urgent. Edit
the suggestion to describe a turn in the scene, the listener and the words
that deserve emphasis. For instance, try “Keep your voice down so the guard
cannot hear you. Pause after the name and let the last words rush out.”

- **Keep current voice** and **Save direction** record up to 450 characters
  in the project. Clear the field and save to remove the note. It is separate
  from review notes and permission evidence. Anyone receiving the project
  can read it. Leave private details out. The note does not change existing
  audio or go to stock or cloned speech as an instruction.
- **For one speaker in several moods**, record the same consenting actor in
  several deliveries. Use a clean 3–15 second excerpt with a complete
  beginning and ending. Give each performance its own name, for example
  “Mira · guarded” and “Mira · relieved”. Verify the exact spoken words
  for each IndicF5 reference. In **Voice library** choose the performance
  and use **This line** on an unlocked cue. A line can have its own choice
  without a named character. **Use for character** changes the character
  default. An existing **Line override** takes priority. **Clear line override**
  restores fallback to that default. **Use saved voice** drops a temporary
  picker change. Reopen an approved line to recast it. Generate another take
  and compare the first and final words, pauses and timing against picture.
- **Design a new voice** sends the editable performance and original voice
  description to optional local Qwen VoiceDesign, with 600 characters combined
  including the separating space. It reads the saved script as written, up
  to 160 characters in a supported language. Unset language uses English.
  Hindi and Bengali use the performed-reference workflow. A new design can
  change the speaker. The description stays private. The acting direction
  becomes project text when saved or retained. Play the preview, check the
  duration against the cue, confirm review and choose **Keep as take**.
  This adds a separate take and saves the direction in one Undo step.
  Approval, voice assignment and any placed clip remain unchanged.
  Delete a preview to try another direction. Kept takes stay in the project.

To change the arrangement, review and approve the preferred take and
confirm replacement separately. A longer take needs more room in the cue.
Listen before approving each result. Reference delivery can influence
phrasing, but it cannot guarantee the same voice or exact acting.

New BanglaBox takes use a quieter silence threshold with short fades to
protect low-level speech. They may be longer. Existing takes keep the
original audio. Older app versions may reject the new processing identifier
or drop acting notes when saving. Keep a copy before opening a newer project
in an older build.

## Record your voice for Hindi or Bengali speech

Two optional packs work on the supported desktop platforms. **IndicF5**
can read Hindi or Bengali with a permitted reference recording and the exact
words spoken in that recording. **BanglaBox** reads Bengali and needs only the
recording. Both use the reference during generation. They do not train or save
a new model for the speaker. A voice saved in the library can be selected in several
languages. Each reading uses the chosen language’s engine.

1. Choose **Insert > Text to Speech…** or **View > Speech & Voices…**. In **Narrate**, choose Hindi or Bengali. Select **Add my voice** or choose an existing voice. Native-script input is supported. Separate paragraphs with blank lines. Opening the workspace starts no microphone or pack installation.
2. Record one clear speaker with the microphone, import a WAV, or right-click a timeline WAV and choose **Use as voice reference…**. Timeline review uses the portion of the dry clip inside the time selection, including the source offset, up to 15 seconds. Render reversed, warped or comped material to WAV first.
3. Choose **Review excerpt**. Listen and trim to 3–15 seconds. For IndicF5, set the language spoken in the excerpt and enter the exact words you hear. **Use reading prompt** fills an editable draft. Correct and confirm it after any trim. BanglaBox accepts Bengali without a transcript.
4. Choose **Continue to save**, name the voice, specify its allowed use and confirm permission. Another speaker requires permission evidence. **Save voice** returns to the script. In **Voice library**, audition, rename or replace the recording. A replacement needs new permission. After saving, choose whether to keep both. Deleting a voice prevents new readings with it. Already placed audio remains in the arrangement.
5. Open **AI Tools Setup** for installation status and device choices. Select **IndicF5** or **BanglaBox** under **Speech & voices**. For IndicF5, use **Review IndicF5 model access**. If it is installed, expand **Manage IndicF5 installation** first. On supported Windows, Mac and Linux desktops, Indian language packs need 64-bit Python 3.11 or 3.10. For direct IndicF5 downloads, use an approved Hugging Face account. If you already have access in the browser, run `hf auth login` on the computer doing the download. OpenStudio uses the [local Hugging Face login](https://huggingface.co/docs/huggingface_hub/package_reference/environment_variables#hftokenpath) including `HF_TOKEN_PATH` or `HF_HOME`. A browser session alone does not sign the downloader in. If you have a verified snapshot, choose that folder instead and include its `vocos` subfolder. Select **Install to…** to choose the destination parent before installing. OpenStudio adds a dedicated provider directory. **Choose local model folder** supplies downloaded source files. Initial setup still needs network access for manifest validation and runtime dependencies. Choose CPU on any supported desktop, or NVIDIA CUDA where available. Confirm the download. CPU generation can take over a minute for a single sentence. Use CUDA with a compatible NVIDIA GPU and driver. Setup stages model and pip temporary files on the destination volume. Keep the selected drive connected. Remove an existing pack before choosing a new destination. Personal recordings have separate deletion controls.
   If an update is interrupted, reconnect the same drive and retry setup. When the live folder is missing, the app restores the stamped previous installation before checking the new download requirements. It discards only recognized temporary stages. Keep any local source snapshot outside the installation directory. After a low-space error, refresh the model status to see whether the earlier pack is available.
6. Enter the new text and choose **Generate speech**. A new take previews automatically when the editor is active and the transport is idle. **New take** keeps the previous take. Choose the labelled take to replay it. **Match levels** uses a bounded RMS measurement in the preview worker with a target of −30 dBFS and no positive gain. Inserted and rendered files are unchanged. **Reproduce** reuses the stored seed for compatible Indian readings. A seed does not guarantee identical samples, even on the same computer. Replay the saved file when you need the exact take.
7. Choose the destination and **Insert at playhead**. Insertion and creation of a new audio track undo together. Use **Play in mix** to hear the placement with the arrangement and track effects. The preview player plays the stored file. Collect placed audio with the project for portability.

### If Keychain or the desktop keyring asks for access

On Mac, OpenStudio asks Keychain for the local key that protects saved voices,
their words and the installation records for IndicF5 and BanglaBox. The first
request can happen during installation, before you record anything. On Linux
the default Secret Service keyring holds this key. On Windows, DPAPI protects
the data for your signed-in user.

If access fails, return to the original computer and user account, unlock the
credential store and reopen **Speech & Voices**. On Mac, confirm that the
request came from a trusted copy of OpenStudio before granting access. Keep
the existing key. Reinstalling the model cannot recover a lost voice key.
The Hugging Face sign-in controls downloads separately. Already generated
WAVs can play without unlocking the voice library.

### Use one permitted voice in English and Hindi

Install both Qwen3-TTS and IndicF5. Each has its own Python environment.
Choose the version required by each pack, even on the same computer.

1. In **Narrate**, select English and **Qwen3-TTS**, then **Add my voice**. Use one speaker without music or another voice. In **Review excerpt**, listen to a complete phrase and choose the language actually spoken. For an English reference you can enter the exact words and confirm them. Leaving this field blank uses audio alone in Qwen. Permission to use the voice is a separate step.
2. Generate the English paragraph. Add a paragraph, select Hindi, and check the speaker name and **IndicF5**. Switching between supported languages keeps an explicitly selected saved speaker. Enter your Hindi script in Devanagari. Switching languages does not translate the script.
3. **Review words** opens the saved voice. Choose **Listen** and **Load saved reference transcript** to compare the recording and its text. Use **Add words** if none are saved. Changing the transcript requires another check. A failed transcript save leaves the recording available so you can retry without recording again.
4. Listen to each take from start to finish. Check the speaker, first syllable, numbers and endings. A clean recording in the target language remains preferable when available. If a very short Hindi take is rejected as nearly silent, include the adjacent phrase or try a new take.

In this development build, IndicF5 can reduce an excessive duration estimate for plain Hindi with a reviewed English reference. It assigns frames before synthesis. No speech is trimmed or sped up after generation. Short or mixed-script phrases, numeric digits and unsupported reference text can keep the original estimate. The app records adjusted takes as `indicf5-reference-text-hi-v2`. Open those projects with this version or newer. Earlier recordings remain playable. Reusing an older seed can give a different reading after a model or timing change.

### Edit and compare readings

- For an IndicF5 reading, start with a permitted human reference in the output language and verify the transcript against the selected excerpt. Synthetic English reference tests produced long IndicF5 Bengali and Hindi takes. Listen through the last word of each sentence and check any names or numbers. Use a new take or a shorter line if you hear extra material or an unfinished ending. [Development verification](speech-workspace-validation.md#bengali-comparison-follow-up).
- For a longer script, **Generate drafts & listen** plays completed paragraphs in order while others render. **Generate missing or changed** skips unchanged takes and locked paragraphs. Cancel the queue to stop further work. No queue inserts audio automatically.
- **Pronunciation** offers project, character, line and numbered occurrence spelling. Matching is literal and case-sensitive. Check **Spoken as** before generating. Listen for names, dates, negatives, mixed-language words and clipped endings. Use **Flag for review** at a playback position to return to the take later.
- If a reading skips a time or an acronym, try a line-specific pronunciation. For example, try **আটটা পঁয়তাল্লিশে** for **৮:৪৫-এ** or **यू एस बी** for **USB** in a Hindi line. Review the whole phrase including any suffix. Compare the original and revised readings for duration, pauses and the next word. A short negative can still be lost.
- For a plain-text paragraph with multiple sentences, choose the original voice and **Replace a sentence**. Listen to the waveform and use **Mark start** and **Mark end** or enter the bounds. Confirm the interval and choose **Generate sentence**. Compare the full readings before choosing **Use new paragraph**. Undo restores the prior paragraph. A replacement can change duration. For pronunciation overrides, regenerate the paragraph.
- The project stores up to 512 paragraphs and the latest 32 take identities per paragraph. Unplaced audio stays in local speech history. Find the earlier detailed controls under **••• > Timed lyrics & speech history**.

### Dub a scene

Each take shows its duration. **Approved** identifies the chosen reading and **On timeline** identifies the one currently placed. They can differ while you revise a line. **Approve & next** follows the selected language and skips other translations of the same line. If the words, speaker or language changed, generate again or select a matching take before approval. Check timing against the picture and listen for pauses inside the clip. Its start time is the placement of the file, which may include silence.

Choose **Dub to picture** in the workspace or from the video track menu. Import subtitles, add a line at the cursor or open **Import or edit cues** for the detailed dialogue session. The duration estimate becomes a measured length once a take is ready. Use the lane to check neighboring lines and overlaps. For an overrun, shorten the text, extend the cue or use **Fit to cue** when available.

**Approve & next** reviews a line without placing it. **Insert scene** places approved lines in the selected language, including overlaps, on a new track in one Undo step. Resolve existing placements first. **Speakers & translation** opens the detailed tools for translation variants, timing and channel mapping. **Export** opens delivery controls.

To revise a placed line, choose **Reopen line**, generate and approve a new take, then choose **Replace on timeline** and **Confirm replacement**. Undo restores the first reading. Both takes remain in the project. Expand **Export video**, choose the target language under **Audio delivery** and select **Dub only** to exclude the arrangement and camera audio. Add the SRT sidecar if needed. The [native verification](speech-workspace-validation.md) covers replacement, recall and independent movie and mix decoding.

| Optional pack | Model files | Estimated installed with CPU runtime | Installed with CUDA runtime |
|---|---:|---:|---:|
| IndicF5 | 1.457 GB measured | 3.5-5.5 GB | 7.23 GB measured |
| BanglaBox | 3.484 GB measured | 5.5-7.5 GB | 8.71 GB measured |

Sizes are decimal GB. The Windows IndicF5 download contained 1,457,268,085
bytes of model assets, including the vocoder. The installed sizes count all files
in each CUDA pack, including its isolated Python environment.
For CUDA setup, the installer checks for at least 14.22 GB free for BanglaBox
or 12.20 GB for IndicF5 before it starts. Those checks use a 10 GiB staging
allowance. Temporary downloads, package installation and existing packs can
increase peak disk use. Lower-end hardware
and regional speaker preferences still need qualification. The
[qualification guide](../tests/fixtures/indic-speech/README.md) explains how
to collect comparable recordings and score them blind.

Model cards and access terms are available from [AI4Bharat IndicF5](https://huggingface.co/ai4bharat/IndicF5),
[Vocos 24 kHz](https://huggingface.co/charactr/vocos-mel-24khz) and
[BanglaBox](https://huggingface.co/Banglabox/chatterbox-bangla-tts).
OpenStudio's installer contains the adapters. Setup acquires the selected
engine and its runtime separately. Bundled example speakers and training
corpora are excluded from these downloads.

### BanglaBox CPU worker checks on December 26, 2026

The Apple silicon and Linux x86-64 workers each installed the same verified
64-file BanglaBox snapshot (3,484,334,308 bytes) in a fresh Python 3.11.15
environment. Both passed the offline model check. The same synthetic
reference and Bengali test line produced 24 kHz mono output on both systems.
The Mac rendered 39,055 frames and Linux rendered 39,532. Retain the audio
when you need an exact repeat of a take.

These tests used an in-memory stand-in for the protected installation
receipt. They exercised the private worker channel and file checks. They
did not evaluate account key storage, IndicF5, CUDA, likeness or speech
quality. No personal recordings or model credentials were used.

### Windows qualification on December 1, 2026

- **Pass:** the Debug desktop completed eight WebView2 checks covering stored
  Bengali text, both engine selectors, native readiness and input discovery,
  then exited with code 0. The startup-only control also exited with code 0.
- **Pass:** the JUCE virtual-device test recorded four seconds, auditioned a
  three-second trim and compared all 144,000 mono PCM frames after Windows
  decryption. The test also checked permission denial and explicit removal.
  Windows separately enumerated the Audient and OBSBOT input devices.
- **Pass:** 74 native voice checks, 104 speech checks and 23 interchange
  checks. In the restricted-host runtime profile, actual backpressured writes
  and unanswered reads on a Windows pipe both cancelled within the two-second
  bound. The default profile still requires the two separate TCP checks.
- **Fail on this host:** both fresh model installations stopped at DNS lookup.
  The synthetic smoke runner recorded the failures independently. It produced
  zero IndicF5 and BanglaBox takes. The strict TCP cancellation fixtures also
  could not connect to loopback (Windows error 10013).
- **Not asserted:** human Hindi or Bengali intelligibility, naturalness, speaker
  similarity, regional preference or a minimum usable CPU/GPU configuration.
  Human enrollment and blind listening have a separate
  [qualification procedure](../tests/fixtures/indic-speech/README.md).

### Windows voice-pack qualification on December 9, 2026

The offline OpenStudio speech worker rendered Bengali from the pinned BanglaBox
checkpoint (`7c3bf8b`) on a Ryzen 9 7900X with 32 GB of RAM and an RTX 4080
with 16 GB of VRAM. The test used a synthetic reference in an isolated QA vault.
The first install probe rejected a bytecode file created by a diagnostic.
The recovered pack passed the production integrity and offline load checks
against the installer's original protected receipt.

| Bengali cue | Time to playable | Audio duration |
|---|---:|---:|
| “ঢাকনাটা খুলে দাও।” in a fresh worker | 56.35 s | 1.73 s |
| Two studio-meeting sentences in a fresh worker | 44.19 s | 4.84 s |
| Same two sentences with the model and speaker already loaded | 6.59 s | 4.84 s |

For the two-sentence cue, peak sampled resident memory across the Windows
launcher and worker was 6.72 GiB on cold start. Peak sampled private committed
memory was 12.11 GiB. PyTorch reserved up to 3.66 GiB of GPU memory across the
cold and warm takes. These measurements describe one workload on this machine.

In a separate CPU diagnostic on the same machine, the adapter used four CPU
threads and kept CUDA uninitialized. It produced a 1.17-second reading of the
short cue in 43.19 seconds cold, with a 6.74 GiB peak working set. This run
used the installed CUDA build of PyTorch. The CPU-only wheel and smaller
machines require separate tests.

An offline Whisper Tiny transcription with five decoding beams recovered
recognizable words in the short and long Bengali takes. Whisper Small
repeated unrelated characters with greedy decoding and recovered wording from
the long take with five beams. Both could render Bengali phonetically in
another script. These checks support auditioning the takes and do not supply
a reliable Bengali word-error rate.

The official IndicF5 hosted demo also generated a 5.643-second Hindi take and a
6.368-second Bengali take from the same publisher-provided reference. The local
IndicF5 download required account access. Hosted audio supplies no local
install-size or runtime measurements. The local BanglaBox and hosted IndicF5
takes of the studio-meeting sentences used different reference voices.
Speaker similarity and naturalness still need a matched listening test.

### Local IndicF5 qualification on December 10, 2026

The Windows CUDA installer published IndicF5 revision `b82d286` on the
RTX 4080 machine described above. PyArrow 19.0.1 imported with NumPy 1.26.4
and the offline load check passed. The QA pack on D: used 7,225,133,285
logical bytes. The speech worker generated both takes below from the same
synthetic eSpeak reference. Both WAVs passed the 24 kHz mono PCM24 and
SHA-256 checks.

| Cue | Worker state | Time to playable | Audio duration |
|---|---|---:|---:|
| Hindi, “दरवाज़ा बंद कर दो।” | Cold | 11.72 s | 2.79 s |
| Bengali, “ঢাকনাটা খুলে দাও।” | Reused model and reference | 1.92 s | 2.74 s |

The short-cue run peaked at 3.58 GiB sampled resident memory across the
worker process tree, 7.56 GiB sampled private committed memory and 1.39 GiB
of GPU memory reserved by PyTorch. These measurements cover this workload.
Minimum system RAM, total device VRAM and performance under DAW playback
load still require testing on smaller machines.

In a CPU diagnostic, the same short Hindi and Bengali cues took 82.85 s
cold and 70.47 s warm respectively. The adapter ran on four CPU threads,
peaked at 3.44 GiB resident memory and kept CUDA uninitialized. This used
the CUDA build of PyTorch with the device set to CPU. A fresh CPU-only
installation and the 16 GiB system RAM target remain unqualified.

For a longer comparison, both engines read the same two Bengali studio-meeting
sentences using the synthetic reference. With the model and reference loaded,
the packaged IndicF5 renderer wrote 12.13 s of audio in 5.00 s. The BanglaBox
batch published 4.84 s of audio in 6.59 s. The timing boundaries differ
slightly because the BanglaBox measurement includes batch IPC and polling.
A Hindi version of the two sentences yielded 10.72 s in 4.87 s with IndicF5.

In a diagnostic transcription of these warm takes, local Whisper Small used
five beams and the requested language, with no target transcript supplied.
It recovered parts of the Hindi line. For Bengali it returned repeated
characters on the IndicF5 take and recognizable wording in Devanagari on
the BanglaBox take. This warrants checking the Bengali lines by ear. The
test used an English synthetic reference. Pronunciation, naturalness and
similarity with a person's own recording still require listener evaluation.

## Draft dialogue from a linked picture

Open **Dialogue & Dubbing > Draft cues from picture** and choose a range in timeline seconds. Each pass accepts 0.25 to 300 seconds of the picture's prepared 48 kHz audio. English uses the local English Whisper model. Spanish and German use the local multilingual model. **Check transcription model** shows the selected model's status. Once installed, recognition runs offline.

A mixed soundtrack produces lines with unassigned speakers. For isolated stereo microphones, each channel is recognized separately and simultaneous lines can overlap. Review names, boundaries and channel labels against the picture. In the English desktop fixture the recognizer heard “Myra” for “Mira”. The editor allowed the correction before import. Adjust times, split at the playhead, merge adjacent lines from the same speaker and channel, or remove an unwanted line. Use **Import reviewed cues** to commit the review in one Undo step. Revisiting the editor or its open project tab restores the selected line and its corrections. Each project tab owns its draft, including when two tabs use the same movie. Import before closing to include the cues in a saved project. A changed or missing source prevents import until the current media is reviewed.

## Dubbing preparation and batches — November 17

New eSpeak NG takes can retain the word starts the engine reports during
synthesis. In **Dialogue & Dubbing**, open **Recording takes → Word timing** on
the original take. Choose a **Recorded word**, then **Locate word** to seek to
its start against picture. Edit **Start in take (seconds)** and **Save word
start** to review the timing. Undo, Redo, project save and media collection retain
edits per take. **Restore voice timing** returns one word to its measured onset.
This editor changes cue markers. The recorded audio stays in place.

The measured markers use the final spoken words and take-relative times, including
pronunciation substitutions and authored pauses. The engine reports starts without
word durations or confidence scores. The editor is available on full, untrimmed
stock takes with an ordered set of up to 512 markers.
Saved timing from older stock takes stays attached to those recordings.

For an independent recording, retained clone or fitted speech file, save the
cue with its English, Spanish or German language, then open **Recording takes → Word timing → Align words
to recording**. English uses the separate optional Whisper tiny.en model.
Spanish and German share an optional 155 MB multilingual Whisper model.
When an alignment model is missing, the editor opens **AI Tools Setup**
with the appropriate Whisper entry selected. Install Qwen3-TTS first if
prompted, then select Whisper again. Approve the download, choose **Download
and install model** and close setup. Retry alignment on the same take. Recognition and word analysis run offline after setup. The
supported input is a 0.5–20 second take from a mono/stereo WAV or FLAC up to
128 MiB, at 8–96 kHz. Supply 1–64 words (400 characters total) and
spell out numbers. The aligner checks the script against the source audio and
can decline a correct but unclear or differently transcribed phrase. Uncertain
words carry a **Review** label. Confidence is a heuristic. Seek and adjust
starts against picture and sound. Undo, Redo and collected projects retain
per-take edits, the model revision, cue language, exact source hash and sample window. When the recording
or script changes, align the revised take before using those timings again.

For conversational speech, choose **Review conversational timing** in the same
**Word timing** section. The editor shows how many word starts it could suggest.
Choose **Next unmarked word** to visit a gap, then enter a picture time or use
**Mark at playhead**. You can also seek to a suggested start and correct it.
**Apply word timings** saves the complete reviewed map in one undoable edit.
**Discard review** leaves the saved take untouched. Reopening the take shows
which starts came from the recording and which were marked in the editor.

### Align two speakers against picture

1. In **Dialogue & Dubbing**, save two speech cues with intersecting times and assign a different character to each. Attach the recordings under **Recording takes**. Open **Overlapping speakers** on one cue and select its partner.
2. For separate takes, choose each character’s isolated recording. For a stereo recording made with one microphone per channel, select the stereo microphone layout. Choose the recording, enter the picture time at which its retained interval starts, assign Left or Right to the current character, and choose **Create two mono takes**. Both complete cue windows must fit the recording. OpenStudio keeps the original. Each new WAV contains the assigned channel at the original sample rate and can be accepted, auditioned or inserted as an ordinary take.
3. Choose **Review speaker timings**. A full stock take can use measured voice events. For other eligible recordings, the local recognizer can return a whole line, suggest starts for matching phrases, or leave the words blank. Each side keeps its own result. Select a word to seek to its picture, enter a corrected time or mark it at the playhead.
4. For a take without usable timings, choose **Mark words manually**. Each unmarked word starts blank. Enter its picture time or use **Mark at playhead** to advance through the line. For live spotting, turn on **Show picture while reviewing dialogue**, choose **Rehearse saved cue**, and mark the words as the arrangement plays. Stop to adjust the draft. Existing measured or reviewed words remain available. **Apply both timings** requires ordered starts inside each take and saves both speakers together. Undo restores both previous maps. The individual take’s **Word timing** view identifies manually marked words and can locate them after reopening.

Each cue window is 0.5–20 seconds and uses a local WAV or FLAC up to 128 MiB at 8–96 kHz. The stereo workflow requires at least 20 ms of shared time with signal on both channels. It checks for silence and duplicate channels, including gain-scaled and polarity-inverted copies. The engineer identifies who is on each microphone. Room bleed, music and a mixed mono dialogue track still require separate source material to obtain isolated voices. Word edits move markers only. Accept and insert each take separately to change the soundtrack.

### Human-reference check

The first whole-line check used twenty independently annotated human takes and their supplied transcripts. For each pair, the two isolated source windows were placed a quarter-second apart on the project clock. The sources were recorded separately. The figures here are the baseline for the conversational review comparison below.

| Recordings | Correct scripts accepted | Reference timing on accepted recordings | Incorrect script controls |
| --- | --- | --- | --- |
| English spontaneous conversation, 18 takes and 198 words | 2/18, returning 20 words | Six of the 54 annotated phrase-start landmarks were covered. All six were within 100 ms, with median absolute error of 10 ms. The corpus gives intonation-unit times, so the other word starts cannot be scored independently. | All 18 other-speaker scripts were refused. |
| German read speech, two takes of the same ten-word sentence | 1/2, returning ten words | Seven of ten word starts on the accepted take were within 100 ms, with median absolute error of 58 ms and maximum error of 148 ms. | Both one-word substitutions were refused. |

Each of the ten predefined pairs had at least one refusal. A second independent multilingual decode recovered the native German speaker’s line. The recognizer still declined the second recording of the same sentence. It receives audio and the selected language for verification, without a script prompt. The **Check this estimate** indicator is a review hint. The scored samples are too few to calibrate it as a probability.

To reproduce, obtain the original UCSB `SBC001`, `SBC002` and `SBC004` WAVs and transcripts and keep their original filenames in one folder. Under its `ifcasl/` subfolder place the published `L1French-SpeakingGerman` and `L1German-SpeakingGerman` WAV/TextGrid pairs. Using the installed speech Python, run `tools/qualify-overlap-references.py --root <speech-runtime-root> --fixtures <fixture-folder> --output <report.json>`. The checker verifies all ten original file hashes. No corpus recording is bundled with OpenStudio. [UCSB Santa Barbara Corpus, Du Bois and colleagues](https://linguistics.ucsb.edu/research/santa-barbara-corpus-spoken-american-english) · [IFCASL sample recordings and annotations](https://ifcasl.org/corpus.html) · [IFCASL annotation methodology](https://aclanthology.org/L16-1212/) · [Measured results](../output/review/dialogue-overlap-corpus/verified.json)

### Conversational timing results

The original whole-line recognizer rejected 16 English takes before attempting word timing. It omitted fillers or endings, normalized colloquial speech, or heard a different word. The other refusal was a French first-language speaker reading German. The German language score was 0.089 on that take and 0.990 on the native German recording of the same sentence.

Review now compares the script with what the local recognizer heard independently. The English worker also checks a second decode with a short silent lead-in. Both views use the same weights. Word times always come from the original recording. Adjacent words must agree on which occurrence was spoken, including when a word repeats. A sufficiently long matching phrase can survive a mismatch elsewhere in the line. An ambiguous occurrence stays blank. The editor makes the final placement.

| Same 20 takes and scripts | Whole-line baseline | Conversational review |
| --- | ---: | ---: |
| Takes with a whole-line proposal | 3 | 3 |
| Additional takes with some word starts | 0 | 10 |
| Takes requiring all marks by hand | 17 | 7 |
| Word starts proposed, out of 218 | 30 | 121 |

Four of the ten original pairs received at least one start on both sides. The ten partially recognized takes provided 20 additional human-labelled English phrase starts to check. Seventeen were within 100 ms, with median absolute error of 30 ms and maximum error of 110 ms. Other words in those phrases have no independent word-level annotation. Six additional English windows, chosen before running inference on them, returned 44 of 77 word starts. One line was complete and three had partial proposals. These figures describe this corpus and model. [Same 20 takes](../output/review/conversation-alignment/verified-review.json) · [Six additional windows](../output/review/conversation-alignment/verified-extra.json)

All 18 swapped English scripts received zero starts. With a word replaced in each of the 20 original scripts, the substituted word stayed blank in every case. Nine further plausible substitutions or insertions stayed blank, including *in* versus *and* when the two decodes disagreed. One additional control exposed a remaining error. Both decodes heard *because* where the human transcript says *cause*, and the aligner accepted a script containing *because*. Agreement between the two passes provides no independent guarantee of the wording. [Near-word controls](../output/review/conversation-alignment/near-negatives-verified.json) · [Shared recognition error](../output/review/conversation-alignment/shared-substitution.json)

Use the same local reference files and checker above with `--review` to reproduce the table. Add `--extra-english` for the six separate windows. Both modes check that changed words and unrelated speaker scripts receive no suggested starts.

### Larger recognizer benchmark

We tested the 244-million-parameter multilingual Whisper Small checkpoint
`973afd24965f72e36ca33b3055d56a652f456b4d` on the same recordings with three CPU threads.
The benchmark used its required language tokens and the existing word-timing
algorithm. We required the candidate to preserve prior complete lines, improve
coverage on the original and additional passages, and leave the known disputed
word unmarked. [Model card](https://huggingface.co/openai/whisper-small/tree/973afd24965f72e36ca33b3055d56a652f456b4d)

Whisper Small proposed 142 of 218 starts and completed four of the 20 lines.
It lost one of the three previously complete lines and accepted a script containing
*because* where the corpus transcribes *cause*. The 31 scored English landmarks
had a median absolute error of 70 ms, compared with 20 ms across 26 scored
landmarks with Tiny. Measured on the 30 landmarks both configurations covered
across both languages, the median rose from 30 ms to 36 ms. The six extra
passages yielded 44 of 77 starts and one complete line with each configuration.
Whisper Small left the 18 swapped scripts, 20 injected wrong words and nine
other tested confusions unmarked.

The checkpoint download was 926 MiB. Its worker reached 2.44 GiB peak working
set and 4.16 GiB peak committed memory. The median warm request on the 20
original takes was 6.63 seconds. The recorded Tiny baseline was 0.90 seconds.
Those elapsed measurements were taken on the same workstation in separate
runs. A separate sequential profile on the same three English windows
measured median CPU time of 3.66 seconds with Tiny and 19.73 seconds with
Small. Peak working sets were 844 and 2,138 MiB. The app keeps the pinned
Tiny recognizers. [Full benchmark](../output/review/stronger-dialogue-benchmark/whisper-small-results.json) · [Tiny CPU profile](../output/review/stronger-dialogue-benchmark/tiny-profile.json) · [Small CPU profile](../output/review/stronger-dialogue-benchmark/small-profile.json)

### Prepare scripts and pronunciations

In **View > Dialogue & Dubbing…**, expand **Dubbing preparation** to save a
project pronunciation dictionary, review phrase boundaries for a long unrecorded
script, create a supplied reviewed translation alternative or prepare a resumable
batch of up to 16 saved cues. Dictionary, phrase and translation edits use Undo.
Dictionary entries are `language | written text | spoken spelling`; exact locale
overrides primary language, which overrides `und` for the same written text.
Literal, case-sensitive, longest-first substitutions apply once and remain visible
in **Spoken preview**. The original cue text and the actual spoken text/substitutions
are retained separately in generated provenance, including collected media and fits.

Load the offline voices, expand **Find a stock voice** and enter a voice name.
**Suggest matching stock voice** finds a catalogue entry for the saved cue’s
primary language. Review the suggestion and save it explicitly. This does not create a
voice or infer age/timbre/emotion. **Stock speech emphasis** and **Stock pause between
lines (ms)** use app-authored, escaped SSML. They persist with stock character
bindings and apply to new character requests/batches. Cloning supports reviewed
spellings but rejects stock SSML controls. Audition exact results; voice-specific
SSML support and pronunciation quality are not universal guarantees.

### Direct individual words in a stock take

With a saved cue and an installed English (United States) voice, open **Word
pronunciation & pauses**. **Spoken word** lists eligible words after dictionary
substitutions, in reading order. A repeated word has a separate entry at each
position. Choose a word, enter its English IPA, a pause of 1–2,000 ms, or both,
and choose **Apply word controls**. You can direct up to eight occurrences per
take. For example, give the two occurrences of *lead* different readings and
pause after the second. Only simple English words appear in this selector.

**Generate saved speech cue** records the applied instructions with that take.
Inspect the retained settings in **Generated takes**. Adopting the take keeps
them with its audio when the project reopens. OpenStudio clears the working
word choices when the voice or saved script changes. Character presets store
the voice and general delivery settings. Existing takes made with the earlier
single-word control remain readable. A timed pause adds silence. Breath,
laugh and other performed sounds require a voice that can synthesize them.

Older Windows builds used Microsoft voices. In the historical packaged
Microsoft David test, the line *We lead and lead again* used a different IPA
reading for each *lead*. With a 600 ms break after the second *lead*, the next
word began 755 ms later than in the take with no break. Increasing that same
break from 600 to 1,000 ms delayed the next word by another 400 ms. The three
recordings contained 0, 550 and 950 ms of consecutive quiet audio in the target
interval, measured in 10 ms windows below −60 dBFS. Earlier word starts matched.
Use the measured **Word timing** on the generated take when matching picture.
The PCM comparison verified different outputs for the two IPA requests.
The 3.5-second fitted take retained its word instructions and original source
identity when adopted, saved and reopened. Perceived pronunciation and acting
quality require listening. [Packaged word-control evidence](../output/playwright/stock-word-controls-final/result.json)

Phrase preparation proposes text-length-based intervals which must be edited/reviewed
against picture. Apply preserves the whole script in ordered, nonoverlapping cues
inside the original interval, replacing an unrecorded cue in one Undo. Existing takes
block phrase replacement. This is manual phrase timing, not measured forced alignment.
In **Reviewed translation alternative**, type a translation or select a local model.
**English to Spanish · compact** uses a 114 MiB OPUS-MT pack. **Multilingual · M2M100**
uses a separate 609 MiB pack. Set the saved source cue's language, choose a different
target language code, then choose **Translation setup in AI Tools**. Approve
the download and choose **Download and install model**. For an existing pack,
use **Verify or repair model**. Close setup and choose **Draft translation**
for M2M100 or **Draft in Spanish** for OPUS.
Both use the Qwen environment on Windows, Mac and Linux. M2M100 also
downloads the matching verified SentencePiece 0.2.1 wheel from PyPI.
A completed installation works offline. Limits per
cue are 600 characters, 96 input tokens and 128 decoder steps.

Review and edit the draft, then create a separate cue. It keeps the interval,
source text and exact model revision. Set a voice for the new language. Switching
cues keeps pending drafts in the open project tab. A generated draft keeps its
source/target attribution when edited. Discard it to start another language.
M2M100 provides 100 language codes. Six tested directions and two published
model-card examples are documented in the verification record. Dubbing
suitability and regional meaning require review by a speaker of the language.
[OPUS-MT](https://huggingface.co/Helsinki-NLP/opus-mt-en-es) ·
[M2M100 upstream](https://huggingface.co/facebook/m2m100_418M) ·
[pinned multilingual conversion](https://huggingface.co/Xenova/m2m100_418M/tree/9c374f0b7aca709787cea97b047bfbbd1559d177).

**Prepare selected speech batch** captures exact cue/binding/dictionary controls in
a local native journal before generation. **Run or resume reviewed batch** works
sequentially and skips verified completed requests, including after restarting the
app. Changed unfinished cues/bindings/dictionaries reject. Errors stop later work;
Cancel/Recheck use the shared task controls. Inspect and explicitly **Prepare retry
for unfinished cues** to allocate new request IDs for failed work. Successful audio
is never regenerated by retry. Inspect/adopt results explicitly, then audition and
accept before insertion. Journals are machine-local (32/project, 16 cues/journal,
2 MiB/journal). Each project can retain 2,048 speech requests. Forgetting a batch
retains speech history/audio; forgetting history retains audio for project/Undo.
Adopted media and spoken provenance travel with project collection. Cloned cues in the same batch reuse a worker and at most one reference prompt.
Every cue rechecks the model, reference permission and transcript identity.
Completion, cancellation and failures retire the worker. Single-cue generation
continues to use an isolated worker.

Older projects remain readable. Older apps may discard these optional dictionaries,
delivery settings or spoken-provenance fields; use the current checkout for editing.
Original voice design is implemented in the separate optional continuation below.
Additional alignment languages and broader
provider-specific pronunciation and non-verbal controls remain open.
See [exact scope and gates](video-dubbing-plan.md#p12p2-dubbing-preparation-and-resumable-batches)
and [verification](testing.md#dubbing-preparation-and-batches-november-17-2026).

## Original voice design — November 17

Choose **AI Tools Setup → VoiceDesign**. Approve the 4.52 GB Apache-2.0 model
download and choose **Set up optional voice design** to install the pinned
Qwen3-TTS 1.7B VoiceDesign checkpoint. Return to **Direct line** and choose
**Design a new voice**. It reuses the
Qwen CPU environment on Windows, Mac and Linux. Allow 12 GiB free for
setup. We recommend 24 GiB of memory. Generation is offline and can take minutes.

Name the original voice and describe the intended delivery in up to 600
characters. **Use saved cue as script** copies the cue's language and up to
160 script characters. Generate and audition the sample, confirm review and
choose **Retain performance as cue take** to use that performance for the cue.
The model must emit its end-of-speech token and the sample must be shorter
than 20 seconds.

To reuse a designed voice as a cloning reference, select 3–15 seconds in **Reference interval**,
enter allowed use, confirm review and **Save designed voice as protected reference**.
Then choose the reference normally, select output language and **Save reference for
character**. Reuse generates from the same retained source audio, rather than
redesigning the voice on every cue. VoiceDesign and reference cloning both accept ten explicit output languages. Native-speaker listening remains necessary for delivery quality.

Saved preview samples and private description/script metadata stay local. The
metadata and reference are encrypted for your local account. **Delete design
preview sample** removes the preview WAV while keeping saved references and accepted
speech. **Load protected reference design** explicitly restores its private words
after preview deletion/restart. Delete the owned reference separately. At most 16
previews are retained. Projects carry model/design/source hashes and any
explicitly saved acting note. Private voice descriptions, preview paths and
reference recordings stay out of the project. Collection copies adopted generated
speech only. Vault edits are outside project Undo; character saves/adoption/insertion
keep Undo. Older apps may reject the new attribution.

Written direction can request an emotional delivery for a saved cue.
Pronunciation, voice attributes and emotion still require listening. Timing
individual breaths or assigning an emotion curve requires further provider
support. For a different language, prepare and review a translation before
generating the new cue. See
[full contract](video-dubbing-plan.md#optional-original-voice-design--november-17)
and [checks](testing.md#original-voice-design-november-17-2026).
**96 kHz/16-sample deadline qualification remains pending.**

## Cloning output languages — November 17

**Output language** selects English, Chinese, Japanese, Korean, German,
French, Russian, Portuguese, Spanish or Italian in the already-installed Qwen Base
model. Generation does not translate the cue. Matching primary language tags are
required for cue/character labels; regional tags do not guarantee an accent.
Save the selection with **Save reference for character** for repeatable reuse.
Results, accepted sources, collected projects and timing-fit alternatives preserve
that exact output language. Existing English results/bindings remain readable.
Older English-only builds reject the new non-English bindings/results.

Reference transcripts and optional recognition stay English-only in this slice;
their language is independent of the selected output. The 160-character, normal
rate/pitch, explicit end-of-speech and under-20-second limits remain. No new runtime
setup, Auto selection, translation, language detection or retries are introduced.
All languages remain experimental pending native-speaker listening; automated
publication checks cannot establish pronunciation or speaker likeness.
See [scope and source research](video-dubbing-plan.md#p12-expanded-cloning-output-languages).

## Bounded controls and timing fit — November 17

The installed voice catalogue now has a language filter and **Stock speech pitch**
(0.8–1.2 engine-relative tone, not semitones), alongside rate 0.75–1.5. Generation
rejects a conflicting dialogue language label. The cloning adapter supports the ten languages listed below
at normal rate/pitch. Language selection does not translate text; stock-voice
languages come from the actual installed voice catalogue.

Inspect a completed result to compare measured duration with the saved cue. **Use
estimated stock rate** prepares controls for explicit regeneration; the estimate
is not an exact duration promise. **Create timing-fit alternative** instead makes
a new float WAV using the existing native stretch engine with unchanged requested
pitch. Target length is 0.5–30 seconds, source at most 30 seconds, ratio 80–125%;
cloned output stays under 20 seconds. Pauses scale too. Out-of-range requests reject;
there is no hidden retry loop, input-word trimming or automatic project edit.

When a reading falls outside the fit limits, the timing controls take you back to the script or to the selected provider’s delivery settings. After rewriting, **Save and return to generation** keeps the edited script and focuses generation for the current provider. Generate when you are ready to hear another reading. For an overlong reading you want to keep, extend the cue and retain that reading together. Review it before replacing a placed take.

Fit only the original generation, not another fitted file. Parent identity/hash,
algorithm, durations/ratio and original provider controls remain in attribution.
Cancel/recheck/recovery use the existing local request history. Adopt explicitly;
Dialogue & Dubbing retains it as an alternative without changing the accepted
take. Accept/review before insertion. Keep both original and fitted sources in the
project if both should travel with collection. Audition exact artifacts: naturalness,
likeness and absence of stretch artifacts are unasserted. This does not add automatic
phrase/word alignment, voice design or new model languages. Protected reference
transcripts are implemented in the separate continuation below.
See [full bounds and open requirements](video-dubbing-plan.md#p12-bounded-speech-controls-and-timing-fit).

## Reuse a character voice — November 17

Assign and save a speech cue to a character in **Dialogue & Dubbing**, then choose
**Open speech generation and vocal sources**. After loading installed voices, select
the voice/language/rate/pitch and **Save stock controls for character**. Alternatively,
select an existing permitted cloning reference, choose **Output language**
and **Save reference for character**.
Each character has one binding in this project. Saving again explicitly replaces it.

For another cue assigned to that character, **Check character voice**, then
**Generate with character voice**. Generation checks again and uses the exact saved
identity and controls. **Load character stock controls** fills the ordinary controls
without generation. **Clear character voice** removes only the binding. Save/replace/
clear support Undo/Redo and affect future requests; accepted takes/results/inserted
audio stay unchanged. Renaming a character retains its binding. Conflicting character
or cue language labels reject rather than being rewritten; `und` is unspecified.

Stock bindings keep provider/ID/name/language/rate/pitch. Clone bindings keep the
protected reference ID, audio hash and permission-record fingerprint, the explicit output language and
normal controls. Private reference audio/paths/permission text are not copied into
the binding. Generated results retain their existing full permission attribution.
Save/reopen/collection carry the binding; destination voices must be installed,
and protected references remain with their original local account. Missing or changed
references/permissions require an explicit replacement. No default voice fallback,
model setup/download or automatic generation occurs. Older builds may discard the
new metadata. No cross-project preset library or cloning inference requalification
is included. See [scope and remaining requirements](video-dubbing-plan.md#p12-reusable-character-voice-and-control-bindings).

## Protected reference transcripts — November 17

Select a permitted reference under **Local voice cloning**, then **Load saved
reference transcript**. Enter the exact English words spoken in the retained source
interval, up to 1,000 plain-text characters. These are reference words, not the new
dialogue cue. Review against that interval, tick the review checkbox and **Save
protected transcript**. Editing resets the checkbox. **Discard transcript draft**
restores the loaded words. Unsaved text is never used for generation. **Clear saved
reference transcript** removes the saved words, preserving reference audio/permission.

Saving or clearing a transcript changes the shared private vault outside project
Undo. Prior transcript text is discarded. OpenStudio encrypts the words for
the local account and loads them only for editing or synthesis. Projects and
generated takes keep a revision number and hash. Reload stale edits before saving.
An active generation blocks transcript edits/deletion. Each changed revision requires
explicitly reviewing and saving a character binding again. Accepted results and
inserted audio remain intact. Delete owned reference removes its saved words too.

A reviewed English transcript enables Qwen Base reference-text mode. With a
blank, Hindi or Bengali transcript, Qwen uses the recording alone.
The worker validates the captured revision and text hash without a plaintext
transcript in its job file. Output records the
mode used and still requires end-of-speech and the existing short-cue/output bounds.
Errors never silently fall back to another mode. Editing upgrades the encrypted
record to version 2; older builds reject that reference rather than ignoring text.
Use the current build for these references/projects.

The original editing slice added no model. Optional automatic draft transcription
is available in the separate continuation below. Exact-word correctness and voice quality require
audition. See [contract and checks](video-dubbing-plan.md#p12-protected-editable-reference-transcripts).

### Optional automatic reference draft — November 17

After **Load saved reference transcript**, choose **Check local transcription**.
If Whisper is missing, select **Set up English transcription in AI Tools**.
Install Qwen3-TTS if prompted, then return to **Whisper · English**.
Confirm the optional 155 MB Whisper tiny.en download, choose **Download and
install model** and close setup. This MIT model reuses the pinned speech packages;
setup never uploads reference audio or words. Recognition itself works offline.

Choose **Transcribe reference into draft** for the exact permitted 3–15 second
English interval. Save/discard unfinished edits first. Check every recognized word
against the audio: the model can omit or invent words. Edit the draft, tick the
review checkbox and **Save protected transcript**, or **Discard transcript draft**.
The automatic result does not modify the saved transcript, character binding,
accepted take or arrangement. Cancel/Recheck are the existing task controls.
Closing the editor discards its visible draft; no automatic recall/save occurs.
Shared task status retains only encrypted result data. Stale revisions reject.
On Windows, the worker uses DPAPI. On Mac and Linux, OpenStudio passes the
recording and receives the draft through a private connection to the worker.
OpenStudio encrypts the draft before it enters task history. You decide
whether to save the reviewed words.
Setup is bounded to ten minutes and recognition to two minutes. This does not add
translation, broader cloning languages, diarization or word alignment. See
[implementation bounds](video-dubbing-plan.md#p12-optional-local-reference-transcription).

## Generate and insert speech

For a quick reading, open **View → Speech & Voices… → Narrate** and choose
**AI Tools Setup → Stock voices → Offline stock voices**. Setup needs 64-bit Python 3.10 or
later and 64 MiB free. **Choose stock voice folder** lets you select a drive.
Confirm the download of about 10 MB of engine and language data from PyPI and
choose **Install stock voices**. Select Studio A or Studio B in **Voice
library**, type a line and choose **Generate speech**. If the preview fits,
choose **Insert at playhead** to add it to a track. Stock voices need no
reference recording or account sign-in.

For a saved, timed speech cue, open **••• → Timed lyrics & speech history**.

1. Create or select a cue. Choose **Speech / dialogue**, enter 1–1,000 characters
   of plain text, set its timing and choose **Save cue**.
2. Under **Generate speech**, choose **Installed voice**, then **Load installed
   voices and history**. Set the language, voice, **Speech rate** (0.75–1.5×)
   and **Stock speech pitch** (0.8–1.2). The voice reads your supplied text.
   For a different script language, translate and review a separate cue first.
3. Choose **Generate saved speech cue**. After setup, generation runs locally.
   Reopen the window for **Recheck task**, **Cancel task** or **Refresh speech
   history**.
4. Inspect a completed result and use the explicit preview controls. Generation
   creates a WAV/history record without changing the cue or arrangement. Choose
   **Use speech result on original cue**, or **Keep speech as vocal source**.
   Adoption is one Undo/Redo step and preserves provider/voice/language/text/rate,
   captured cue, timestamp, source rate/duration and file hash. A cue changed after
   generation cannot silently receive the old result; keep it as a source instead.
5. Use **Insert saved cue's vocal audio** with a new/existing Audio/AI destination.
   The existing native-confirmed insertion/Undo/Redo path starts at source zero
   and requires the complete speech file to fit the saved cue. Longer speech is
   refused; explicitly extend the cue and retry. No stretching, padding, forced
   word alignment or automatic timing edit occurs. Existing track FX remain active.
   In Dialogue & Dubbing, adoption retains an alternative without replacing an
   accepted take. Accept the intended take and use **Place on timeline**; cue
   edits require review/re-acceptance and never delete retained audio.

If the draft has unsaved changes, save them before generation/linking. The whole
generated WAV and alternative takes remain available.
Inserted audio plays/renders as an ordinary source; no speech engine is needed
to replay it. Preview uses the existing Media Explorer player and stops with its
panel lifecycle. Hardware audition and pronunciation/voice quality are not asserted.

## Bounds, files and recovery

- The optional [eSpeak NG worker](../tools/stock_speech.py) checks the
  platform-specific engine and language data before use. Legacy Microsoft
  voice IDs still identify earlier takes. They cannot generate a new reading
  with Studio A or Studio B until you explicitly choose the new voice.
- Plain text at most 1000 characters; 0.75–1.5× requested engine rate. This is not
  a words-per-minute guarantee. Output must be a non-silent, finite mono/stereo
  WAV at 8–48 kHz, at most 60 seconds / 16 MiB. Provider rate and appended silence
  are retained. eSpeak NG generates mono audio at 22.05 kHz. DAW playback and
  export use ordinary source-rate conversion. Normalisation is not applied.
- The stock worker allows four minutes for setup and 90 seconds for synthesis.
  Enumeration/synthesis/decoding/writing run outside the audio callback. This slice
  does not qualify low-latency capacity or claim neural/ElevenLabs-class speech.
- Each project keeps up to 2,048 request journals, with up to 64 per page.
  Look for `job.json` and `audio.wav` in your account’s application data under
  `OpenStudio/Speech/<project-id>/<request-id>/`.
  Text/provenance journals are ordinary per-user local files, not encrypted voice
  references. No cloning references or embeddings are stored. There is no automatic
  output pruning or total disk-budget claim.
- Native request IDs own generation/cancel/recheck. A journal records the captured
  request and running/done/error/cancelled/interrupted state. Failed/missing voices
  and provider errors are visible. A restart marks an unfinished request interrupted;
  a fully published WAV can be recovered/validated. It does not automatically rerun
  synthesis, attach audio or edit another project. Reopen its original project to
  inspect/use a late result.
- Output is staged, flushed and checked against the exact provider bytes, then
  decoded/validated before publication. Reuse verifies source hashes. A changed,
  missing or unreadable source fails explicitly. Simultaneous app instances share
  project admission/request locks. Existing request directories are never regenerated
  as a hidden retry; generate a new request deliberately.
- **Forget speech history entry** removes only that journal. Audio remains for
  project, portable-copy and Undo references. Keep useful results as vocal sources
  before forgetting their request details. Forgotten/unadopted files can remain in
  the above directory; do not manually delete audio still used by a project/history.

Adopted vocal sources and inserted clips retain synthesis attribution. Save/load,
media inventory, collection, archives and relinking preserve the source/provenance.
Collect the project media before moving a project to another machine. The project
format number is unchanged; old projects still load. Older builds which recognise
only recorded vocal-source rights cannot load new synthetic-source records; stock-only
development builds also cannot load Qwen cloning provenance. Use this development
build when reopening these projects. Provider/voice IDs identify the original
generation environment. Collect the audio to hear the same reading elsewhere.

**Synthetic** is an attribution category, not an assertion of ownership or universal
commercial-use permission. Applicable engine and voice terms and rights to the input
text still apply. Cloning permission cannot be inferred from a recorded-source label.

## Verification and remaining acceptance

The [earlier Windows checks](testing.md#local-stock-speech-november-16-2026)
used Microsoft David. Those timings describe that engine. The current
development checkout uses eSpeak NG for new stock readings.

On December 26, 2026, a separate Apple silicon worker check used Python 3.12
and synthetic speech only. Both translation packs produced an English-to-Spanish
draft. VoiceDesign produced a complete 5.84-second, 24 kHz mono sample.
The English reference draft travelled through the private worker connection.
Picture transcription returned rows in English, German and Spanish. Strict
word timing returned 14, 6 and 6 timed words respectively on matching scripts.
An earlier Spanish mismatch correctly stopped alignment. If recognition
produces a digit, spell out the number and check it against the recording.
These checks cover the workers. Installed releases, device routing, speaker
likeness, pronunciation and translation quality require separate review.

## Experimental local voice cloning

Qwen3-TTS uses one recording to guide a new reading. It does not train a
personal model. Start with a short line, check it by ear and keep the original
recording in case you need to register it again.

### Choose a computer and set up Qwen3-TTS

This CPU workflow needs 16 GiB of RAM and at least 12 GiB free on the setup
drive. Use 64-bit CPython with `venv` and `ensurepip`. Generation can take longer
than the line itself. Mac and Linux support is in development after `b553971`.

| Computer | Python | Access to saved references |
| --- | --- | --- |
| Windows x64 | 3.13 | Sign in as the original Windows user. |
| Apple silicon Mac, macOS 14 or later | 3.11, 3.12 or 3.13 | Unlock your login keychain. Allow OpenStudio to access its voice key when prompted. |
| Linux x86-64 with glibc 2.28 or newer | 3.11, 3.12 or 3.13 | Install the libsecret-1 runtime and unlock the desktop's default Secret Service keyring. |

1. Choose **View → Speech & Voices… → Narrate**. Choose English and open
   **AI Tools Setup**. Choose **Qwen3-TTS**. If it already shows **Ready**,
   continue to the recording.
2. To use a different drive, choose **Install to…** before the first download.
   Select a local parent folder. OpenStudio creates
   `OpenStudio/VoicePacks/qwen3-local` beneath it. Check the displayed folder
   and free space. Keep the drive connected for setup and generation.
3. Approve the download and choose **Set up local cloning**. Setup installs the
   pinned model and packages in a separate environment. It leaves the system
   Python installation and search path unchanged. Your speech and reference
   are not uploaded. If setup stops, reconnect the same drive and retry.
   OpenStudio verifies downloaded model files before reusing them.

### Record once and try a new line

For an existing recording, choose **Add my voice → Import WAV** and skip to
step 2. Use a mono or stereo WAV at 8–48 kHz, up to 256 MiB. You can also
right-click a dry WAV on the timeline and choose **Use as voice reference…**.
Render a comp, reversed clip or warped clip to WAV first.

1. Choose **Add my voice → Microphone**. Select the input connected to your
   mic and choose **Start microphone recording**. Read the on-screen prompt
   at the pace and volume you want for the narration. Use one voice in a
   quiet room without backing audio. Choose **Stop recording** after the
   last word. If no input appears, enable the channel in **Audio Settings**
   and choose **Refresh microphone inputs**.
2. Choose **Review excerpt** and listen. Select 3–15 seconds containing a
   complete phrase. If the sound clips or the recording is too quiet, adjust
   the input gain and record again. For English, enter the exact words you
   hear and tick the review checkbox. **Use reading prompt** fills in the
   suggested words for editing. Leave the field blank to use the audio alone.
3. Choose **Continue to save**. Enter a **Voice name**, choose **My own voice**,
   fill in **Allowed use** and confirm permission. For another speaker, record
   their explicit permission to synthesise speech for that use. Choose
   **Save voice**.
4. Back in **Narrate**, type a different sentence and choose **Generate speech**.
   For example, try “Choose a take and listen to it with the picture.” Check
   the beginning, names, pauses and last word. **New take** keeps the previous
   reading. **Insert at playhead** places your chosen reading on the timeline.

### Use the voice for a dub

Open **View → Dialogue & Dubbing…** and select **Import subtitles** for an
SRT file, or add a line at the playhead. Select a saved line and choose your
reference in **Voice library**. Choose **This line** for a one-off reading or
**Use for character** for the speaker's other lines. Choose **Generate speech**.
Match the script, cue and output language. Qwen reads English, Chinese, Japanese,
Korean, German, French, Russian, Portuguese, Spanish and Italian. Choosing a
language does not translate the text.

Use 1–160 characters at normal rate per cue. The reading must finish in under
20 seconds and fit the entire cue. If it runs long, shorten the text, extend the
cue or review a **Fit to cue** alternative. Check the take against picture before
**Approve & next**. See [Dub a scene](#dub-a-scene) for placement, replacement
and export.

For the detailed editor, choose **••• → Timed lyrics & speech history → Voice
reference**. Choose a **Saved voice** and **Output language** for a saved
speech cue. Choose **Generate saved cue with this reference**, then audition
the result. **Use speech result on original cue** and **Keep speech as vocal
source** are separate choices. Adopting and inserting a take support Undo.

### Protect or remove a saved voice

Open **Voice library** to listen, rename, replace or delete a voice. The detailed
editor also has **Manage saved voice → Delete owned reference → Confirm reference
deletion**. Finish or cancel generation before deleting a reference. Deletion
removes its private copy, permission record and saved transcript outside project
Undo. It leaves original files, backups, generated audio and attribution on
existing takes intact. To use the voice again, register a permitted recording.

Collect the generated audio before moving a project to another computer.
Playback and export of collected takes need neither the model nor the private
reference. For new readings, return to the original account or register a
permitted recording again on the destination and update the voice assignment.
Moving the model folder does not transfer the saved voices.

### Exact engine, licences and resource limits

The selected engine is `qwen-tts==0.1.1` and
`Qwen/Qwen3-TTS-12Hz-0.6B-Base` revision
`5d83992436eae1d760afd27aff78a71d676296fc`. The nested 12-Hz tokenizer/codec is part
of the pinned snapshot; no extra vocoder/checkpoint or remote Python model code is
loaded. The [code/package](https://github.com/QwenLM/Qwen3-TTS),
[pinned model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base/blob/5d83992436eae1d760afd27aff78a71d676296fc/README.md)
and [tokenizer card](https://huggingface.co/Qwen/Qwen3-TTS-Tokenizer-12Hz) list Apache
2.0. See [complete pins/notices](../tools/voice-clone-licenses.md),
[model file sizes and hashes](../tools/voice-clone-model.json) and the package
hash locks for [Windows](../tools/voice-clone-requirements-windows-cpu.txt),
[Mac](../tools/voice-clone-requirements-macos-cpu.txt) and
[Linux](../tools/voice-clone-requirements-linux-cpu.txt).
The previous Chatterbox candidate was not installed; its retirement/version mismatch
was avoided by selecting this exact Qwen pair. Engine licensing does not establish
rights to a person's voice or the input text, nor guarantee commercial output rights.

- Setup downloads 2,516,104,532 bytes (2.52 GB) of model files plus
  platform-specific Python packages. It verifies hashes for downloaded wheels
  and checks the isolated environment before publishing a ready marker.
  Repair builds a clean environment and keeps the prior version until the
  new setup completes. Retry an interrupted setup on the same drive.
  Model files come from Hugging Face. Wheels come from PyPI and, on Windows
  and Linux, the PyTorch CPU index. Qwen3-TTS, VoiceDesign, IndicF5 and
  BanglaBox each allow up to four hours for setup on slower connections.
  Use **Cancel task** in **AI Tools Setup** to stop sooner.
- Generation verifies every pinned model/configuration/tokenizer file before use,
  then sets Hugging Face/Transformers offline and disables their telemetry. No API
  key/provider account is used. Dependencies include upstream demo packages, but
  no Gradio server is started. This is not an OS-level network isolation guarantee.
- Without saved words, Qwen uses the speaker vector from the selected reference.
  A reviewed English transcript enables reference-text conditioning. Attribution
  retains the transcript revision, hash and generation policy. The worker
  computes speaker embeddings in memory and does not save them. It uses CPU
  float32, four inference threads and the upstream sampling defaults on the first attempt.
- **Qwen3-TTS voice cloning in the candidate after `b553971`.** The first
  attempt uses seed 42. Only a full 250-token sequence without a final
  end-of-speech token triggers one automatic retry. The worker uses seed 43
  and a lower sampling temperature of 0.65 for that attempt with the same text, language, voice prompt and 250-token
  limit. A shorter sequence without the end signal fails immediately. If
  neither attempt finishes, the worker publishes no audio. The saved job's
  generation policy identifies the successful seed. Listen to the result to
  check for missing words or pronunciation errors.
- Output is finite/non-silent mono 24 kHz PCM WAV, shorter than 20 seconds and
  within the existing staged/hash-verified speech publication. A native-owned
  process tree and 15-minute generation timeout bound cancellation/teardown.
  No low-latency or realtime generation claim follows from this path.
- The vault holds up to 32 encrypted references, including the selected
  16-bit mono audio, permission record and optional transcript. OpenStudio
  rejects very quiet or heavily clipped audio and leaves the original WAV
  intact. Windows uses
  [user-scope DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata).
  On Mac and Linux an account key stays in the login keychain or desktop
  keyring. On those systems the app sends the decrypted record to the worker
  through a private channel for each cue. A locked or missing key prevents use
  of that reference. Keep the original account and key available. Account
  protection cannot defend against compromise of that account.
- Project archives and named versions exclude the private recording and its
  transcript. Generated takes retain attribution including the voice label,
  reference fingerprint and permitted use. Review this information before
  sharing a project. OpenStudio saves no speaker embeddings.
- Generated files/journals use the existing per-project Speech folders and shared
  2,048-request bound described above. Forgetting history keeps accepted WAV files.
  App exit cancels/tears down owned inference; a restart can recover a fully
  published, validated result but never silently reruns a request. Playback/export
  of accepted files does not require the model, reference or an installed runtime.
- No automatic total-disk pruning, vault export, reference sharing, GPU variant,
  new language, voice conversion, singing, training or provider service is added.

### Acceptance and stopping point

One permitted artificial formant-speech reference and short English script are the
fixed integration QA set; no human identity is impersonated for automated testing.
It checks actual inference and workflow, not human-speaker likeness. The first
baseline exposed token-cap truncation and is retained as superseded diagnostic
material, not accepted audio. The corrected path explicitly checks end-of-speech.
The corrected fixed script produced a 3.44-second EOS-complete file in about 33.75
seconds in the first corrected run and 46.08 seconds in the final export-corrected
run (timings diagnostic only, with different concurrent load). All 27 packaged workflow checks
passed across fresh app processes. See [dated results](testing.md#local-voice-cloning-november-16-2026).

**Not_asserted:** human-reference likeness, intelligibility/pronunciation/naturalness
of the exact generated artifact, bad/noisy real recordings, physical preview/I/O,
installed Release/Store and other platforms, forced physical disk/power-loss faults.
User audition with a permitted reference remains the final acceptance gate. This
bounded slice does not promise ElevenLabs-class results. No second model or adjacent
feature starts automatically. **96 kHz/16-sample deadline qualification remains pending.**

## Directed speech in ten languages

In **Speech & Voices → Voice reference**, expand **Design an original voice**
and choose **Use saved cue as script**. The script and **Original voice
language** follow the saved cue. Enter a written direction, generate the
sample and listen before retaining it as a cue take. The optional local Qwen
VoiceDesign model accepts written requests for tone or pacing. Discrete timed
breaths, laughs and emotion curves require separate model support.
[Qwen VoiceDesign model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign)

**Packaged workflow, November 18, 2026 — pass.** All ten languages produced a
retained take that reopened with its cue. The seven new cues passed 38 checks
in the Windows Release app, including wrong-language rejection and deleting
each temporary preview before reopening. Earlier packaged runs supplied the
English, Spanish and Japanese takes. An independent read of all three saved
projects confirmed the exact cue text, take relationship, take length, language,
model revision, direction fingerprint and retained WAV digest for all ten.
The older English format stores its script directly. All files contained
finite, non-silent, mono 24 kHz PCM. Each of the seven new languages used one
generation attempt, the same original soft, hesitant delivery request, seed
42 and the same installed weights.

**Speech recognition — diagnostic only.** The installed multilingual Whisper
Tiny transcribed each retained file offline with the target language provided.
The recognizer received no cue text. Two transcriptions matched exactly. The
other eight still differed after ignoring case, punctuation and spacing. Each
row preserves the first output. One utterance per language does not measure
language-wide accuracy or establish whether a mismatch came from synthesis or
recognition. Listening by speakers of each language remains necessary to judge
the words, accent, emotion and naturalness.

| Language | Saved cue | Independent transcription | WAV duration |
|---|---|---|---:|
| English | The lead pipe. | Delete pipe. | 0.88 s |
| Spanish | Buenos días. | Buenos días. | 0.96 s |
| Japanese | おはようございます。 | おはようございます。 | 1.36 s |
| German | Der Zug kommt morgen. | Der Zukunft morgen. | 1.52 s |
| French | Le train part demain. | Le time-partement. | 2.96 s |
| Italian | La porta è aperta. | La volta è aperta. | 1.44 s |
| Portuguese | O jardim está aberto. | O jardim está perto. | 2.08 s |
| Russian | Завтра мы едем домой. | Завтра мы едием домой. | 1.92 s |
| Korean | 문 앞에서 만나요. | 무너파서 만나요 | 4.08 s |
| Chinese | 我们在桥边见。 | 我们在瞧边前 | 1.52 s |

The consolidated evidence lives in
`output/playwright/voice-design-language-coverage-20261118`. The packaged
checks are in `result.json`; `independent-asr.json` records the original take
paths, hashes, frame counts and model revisions. The seven-language packaged
fixture uses `tools/run-speech-controls-ui-review.ps1 -RemainingDesignLanguages`
with a fresh output directory. To transcribe existing takes again without
generating audio, run `tools/check-voice-design-language-coverage.py` in the
existing voice environment with the three explicit saved projects.
