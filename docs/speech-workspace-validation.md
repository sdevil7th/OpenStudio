# Speech & Voices verification

Development checkout based on `e989f7af` with local changes.

## December 16, 2026 · Model memory and replay

See the [model qualification report](model-qualification-2026-12-16.md)
for the Windows speech and dubbing runs alongside the Mac music tests.
The final VoiceDesign worker matched all six December 15 preset WAVs.
IndicF5 matched both language controls. BanglaBox matched the first paired
render, but CUDA repeats varied even on the original worker. The experiment
that forced deterministic convolutions changed the output and was removed.
The local listening page and measurements are under
`E:/OpenStudio-QA/models-20261216`. Human reference similarity, delivery
and physical speaker timing remain **not_asserted**.

## December 15, 2026 · Line performance

Open `D:/OpenStudio-QA/scene-direction-dec15/review/index.html` locally or
extract `review.zip` beside it. The first two comparisons cover a lost
opening and a lost ending. **In the app** contains real Windows takes,
including both Bengali runs. The remaining comparisons include research
variants. The manifest records scripts, sources, references, seeds when
available and hashes. `gallery.py` verified 164 WAV files in 50 sets and the ZIP.
`reviewcheck.cjs` exercised local playback, A/B, swapping, sequential and
blind controls at 1365 and 390 px. Recorded voices and generated media stay
outside Git. Paths below are relative to that QA directory unless specified.

### What changed

- **Dub to picture → Direct line** has six editable starting points and a
  project-readable direction separate from review comments. Stock, clone,
  fit and batch requests exclude the note. **Voice library → This line**
  assigns a permitted delivery to just this cue, even without a character.
  Clearing it restores the character default. Saving and reverting an
  override or keeping a directed take supports Undo and Redo.
- The optional local **Design a new voice** path uses the words of the
  saved cue and an original voice description with the direction. Compare
  the preview length with the cue, play it and confirm review before
  retaining an alternative. The voice can change. In Hindi and Bengali,
  use different recordings of the same consenting performer. Written
  directions alone cannot steer the installed cloning engines.
- A real bridge run exposed a mismatch between the local voice binding
  and the permission digest sent to the worker. A finished render could
  fail to attach. The line now retains separate binding and request
  signatures and checks both before accepting a result. Older bindings
  remain readable. The review harness waits for the saved cue state.

### Packaged and native checks · pass

Packaged input SHA-256 was
`95b8695a0de2c962f4737df289be3285f9182a5f9a0b496d5ce40aabef81915f`.
These browser tests use bridge substitutes. See `windows.log`,
`remote2.log` and `final-platform/`. Earlier fingerprints and the
separate Mac discovery retry remain in the history below.

| Host | Packaged browser | Local worker tests |
|---|---|---|
| Windows | 38/38 Chromium and 33/33 WebKit | 45 passed, plus 17 pytest cases and 5 subtests |
| Linux x86_64 | 38/38 Chromium | 25 passed, 3 Windows-only skips |
| Mac mini | 33/33 WebKit | 25 passed, 3 Windows-only skips |

The Mac data volume showed 134 GiB available. Frontend types and
4,308 unit tests in 343 files passed. Native headless checks passed for
speech (116), cloning (88) and media preview (41). The frontend was rebuilt
and `cmake --build build --config Debug` completed. All 178 web files
and 12 speech worker, manifest, requirements and notice files matched.
Windows Debug SHA-256 was
`101af3106b9ec4ff5b2d84adefeaa4c7b5f36940ec7937e134551df819df8d28`.

### Native Windows · pass for routing, state and decoded delivery

`tools/run-speech-synthesis-ui-review.ps1` used the packaged Debug app,
WebView2, JUCE, temporary profiles and local inference. The tests exercised
Insert → Text to Speech, audition, insertion at 3.25 s, Undo/Redo, save,
reopen, replacement of an approved take and selected-language delivery.
The harness simulated approval for the fixtures. No user approval is implied.

| Evidence | Initial + reopen | What was verified |
|---|---:|---|
| `finalnative.log` | 27 + 13 | English stock replacement stayed approved and placed. A separate Sad performance of “Is the news true?” survived Undo/Redo and recall, with 46,080 mono frames at 24 kHz. |
| `hiNative.log` | 34 + 13 | One donated English reference generated English (2.960 s) and Hindi (3.968 s). Two Hindi picture takes lasted 4.288 s each. |
| `boxnative2.log` | 31 + 11 | Bengali neutral and whispered references, line assignment, replacement, export and recall. |
| `boxnative3.log` | 31 + 11 | A second Bengali pair with fresh seeds 144046370 and 1177508817, lasting 3.100 and 3.585 s. |

English and Hindi artifacts are under
`E:/OpenStudio-QA/scene-box-dec15/native-final/` and `native-hi/`.
Bengali artifacts are in `boxnative2/` and `boxnative3/`. See each
`audio-analysis.json`, `fixture.json` and `delivery/`. The first English
run timed out on close after recall. Its independent decode passed and
the repeats closed cleanly. The first Bengali automation attempt remains
in `boxnative.log` for comparison.

Each movie decoded to 288 frames. Each mix and movie audio stream yielded
576,000 samples per channel at 48 kHz. Only the approved replacement
played, starting at 2.500 s, with silence outside it. Subtitles matched
the selected text and ended at 6.500 s for English and Bengali and
6.788 s for Hindi. The original stock insertion rendered identical PCM
after recall. Correlation with the expected take was 1.0000 for English,
0.99976 for Hindi and about 0.99996 for both Bengali pairs. This fixture
tests cue placement and exclusions. It does not measure mouth movements.

### Performance and timing · diagnostic_only

The comparisons used [Thorsten Müller's recorded performances](https://github.com/thorstenMueller/Thorsten-Voice/tree/master/samples/thorsten-21.06-emotional)
([archive](https://zenodo.org/records/5525023)) and
[Kyutai voice donation 3973](https://huggingface.co/kyutai/tts-voices/blob/323332d33f997de8394f24a193e1a76df720e01a/voice-donations/3973.wav).
These are CC0 sources. No user recordings or songs were used. Each
short German sample was repeated once with a 220 ms gap for the reference
minimum. The English donor excerpt ran from 4.530 to 9.850 s.

- **Performed references.** Listening to six Qwen Base readings of
  “You're here. I thought I'd never see you again.”, I heard emphasis on
  “you” in the angry reading and a breathier whisper. Neutral lasted
  2.40 s, angry 3.52 s and whispered 4.64 s. Performance affected more
  than duration. See `perform.py` and the reference comparisons.
- **Written direction, first experiment.** With Qwen VoiceDesign, a shared character
  description and seed 42, the sad reading included a breath and lasted
  5.60 s. Angry and urgent took 2.96 and 3.04 s. In the actual app I
  heard hesitation after “Is”. CPU generation took 40.638 s for 1.92 s
  of audio. The meter registered signal 130 ms after starting playback.
  The warm Hindi takes took 3.003 and 3.169 s including audition detection.
  I heard a similar pause after आपको in both. These are single-machine
  observations, with no measurement at the listener's ear.
- **Exact editor suggestions.** `presets.py` read the six suggestions
  from `LinePerformance.tsx` and ran VoiceDesign with a constant English
  script, the default description and seed 42. In listening set 05, I
  hear quick breaths before “You're here” with Afraid and an exhale
  after it with Relieved. Angry stresses “never”. Urgent still pauses
  after “here” and runs longer than Neutral. The different directions
  can also change the perceived speaker. Sad repeats the earlier prompt
  and yielded identical bytes. The gallery includes that file in both sets.

  | Neutral | Angry | Afraid | Relieved | Sad | Urgent |
  |---:|---:|---:|---:|---:|---:|
  | 3.12 s | 3.76 s | 5.44 s | 3.92 s | 5.60 s | 3.76 s |

- **Research only.** The separate VoxCPM2 trial used 24 English and
  Hindi WAVs with the same donor, seeds 42 and 3973, and stronger
  instructions in the second set. The faster prompt changed 3.36 to
  2.40 s in English and 4.96 to 4.80 s in Hindi. Laughter and crying
  were unconvincing to this reviewer. No new engine was added to the app.

### Bengali boundaries · pass for signal retention, fail for some readings

The prior BanglaBox absolute RMS cutoffs (0.012 and 0.03) discarded
audible quiet speech. `trim/README.md` compares the old trim with the
same raw generation. Four performances at seeds 42 and 3973 were
rerendered with the revised worker. It protects samples above the
quieter of −72 dBFS and 55 dB below peak, keeps 30/60 ms margins,
applies 4 ms ramps and preserves the existing 80/50 ms padding.
New takes use `banglabox-reference-audio-v2`. Existing audio, weights
and watermarking are unchanged.

- **pass** — All eight production checks retained the expected frames
  and decoded successfully. Only one raw rerender was byte-identical.
  Minimum raw waveform correlation was 0.99999999902, diagnostic only.
- **fail** — Previously the first whisper lost 1.430 s at the opening
  of phrase one. I heard “মি” in place of “তুমি”. In the other whisper,
  the second phrase lost 0.540 s at its start and 1.765 s at the end.
  I could hear the missing material after the change. The two full
  outputs went from 3.310 to 4.845 s and 1.355 to 3.408 s respectively.
  Recheck cue fit when regenerating.
- **fail** — In the first native whispered take I heard an extra sound
  like “oi” before তুমি in both the source and mix. In the second
  pair I heard the final দেখব না without that distinct extra sound.
  This is a new seed, so it cannot establish a general repair. Angry
  seed 42 already lacks an opening word before trimming. Surprised
  readings can repeat syllables. Joining sentences also lost pauses
  or produced incomplete starts. The joined version remains a lab test.
- **diagnostic_only** — The 34 IndicF5 WAVs in `joined/` compare production,
  joined sentences and a constrained duration estimate. Three English
  references, Hindi and Bengali, two seeds and distinct-text controls
  were included. The longest inner gap shrank in 11 of 12 scene pairs.
  I still heard unwanted English-like words in a different Bengali line
  and repeated “मुझे” in Hindi. IndicF5 production pacing stays unchanged.

### IndicF5 · separating the reference from the timing budget

I listened to both sections of [Kyutai donation 4189](https://huggingface.co/kyutai/tts-voices/blob/323332d33f997de8394f24a193e1a76df720e01a/voice-donations/4189.wav)
and checked the source SHA-256 against the public recording. The Hindi
excerpt sounds more conversational than the English reading. These
excerpts differ in language, words and pace, so changing references
alone cannot isolate a cause.

`bilingual.py` made eight production controls. The short opening prevented
the existing Hindi timing adjustment from activating. `budgets.py` then
changed only the duration argument to the model for each phrase. It kept
the reference WAV, transcript, script, seed, phrase boundaries and 150 ms
crossfade unchanged within each comparison. One run swapped the requested
frame counts. Another used their geometric mean. Neither changed PCM speed.
See `bilingual/`, `budgets/`, `middle/` and listening sets 43–50.

| Target | Short, from Hindi reference | Intermediate | Long, from English reference |
|---|---|---|---|
| Hindi | 68 + 286 frames, 3.605 s | 121 + 506, 6.517 s | 215 + 894, 11.658 s |
| Bengali | 66 + 191 frames, 2.570 s | 117 + 338, 4.682 s | 208 + 598, 8.426 s |

- **pass** — All 24 files independently decoded with the recorded
  durations and hashes. For all 16 interventions, both original phrase
  frame requests matched the UTF-8 estimate. The first test assertion
  missed one hop per phrase in the decoder output. The corrected frame
  check accounts for both and the overlap. See `budgets.log`,
  `budget2.log` and `middle.log`.
- **fail** — At seed 42, giving the Hindi prompt the longer budget
  introduced fragments resembling its own final words after “তুমি এখানে”
  in Bengali and after “तुम यहाँ हो” in Hindi. Seed 3973 produced stray
  vocalizations. With the English prompt, I heard extra syllables in the
  two long Hindi controls. In the intermediate readings I heard a
  list-like sound after the first phrase at seed 42 with that prompt.
  With the Hindi prompt, I could not hear “तुम्हें” in one intermediate
  Hindi take. The shortest Bengali readings sounded rushed.
- **diagnostic_only** — Excess phrase time can trigger unwanted material
  even with the same speaker and a same-language reference. Shorter
  budgets can suppress it in this scene. Neither this test nor duration
  alone establishes a safe speed for other lines. Preserve approval and
  test first words, endings and pauses before adopting a timing policy.
- **not_asserted** — Emotional accuracy, identity across languages,
  consistent endings, clean starts on unseen lines, physical microphone
  capture, lip sync and native Mac/Linux DAW behavior remain unqualified.
  For the next controlled comparison, use the same permitted Hindi or
  Bengali speaker in that language, recording full 3–15 s neutral,
  angry, frightened and relieved excerpts with exact transcripts.
  Keep mic position and words constant. Compare the same new cue across
  references and seeds and review it in the scene before approval.

## December 15, 2026 · One permitted voice in English and Hindi

Local evidence is under `D:/OpenStudio-QA/speech-human-dec15/`. Open
`review/index.html` for paired audio, UI comparisons, the picture preview
and links to the original exports. Audio, enrolled references and test projects
stay outside the repository. These are development results.

### Human reference and controls

The [Kyutai volunteer collection](https://huggingface.co/kyutai/tts-voices#voice-donations)
identifies the donated recordings as CC0. I listened to the spoken permission in
[3973.wav](https://huggingface.co/kyutai/tts-voices/blob/323332d33f997de8394f24a193e1a76df720e01a/voice-donations/3973.wav)
and verified the two sentences in the 4.530–9.850 s interval against the published
reading prompts. The 24 kHz mono PCM16 excerpt has SHA-256
`a69b824be05c96edf567439284662811090f4543f0dbba1de9fd00e53c6acdf0`.
The optional native test rejects other input files. An additional volunteer,
4189, provided English and Hindi control excerpts. The latter were transcribed
by listening and used only as controls. No personal recording or online
inference service was used.

**fail** · The previous IndicF5 budget produced unwanted leading syllables or
vocalizations in 13 of 16 paired readings by my listening count. With donor 3973
and the final app seed 1517676545, I heard an extra phrase before “आज” in the
7.360 s reading. Both old dub seeds also produced extra material. One very short
control, “हाँ।” with donor 4189 and seed 42, was effectively silent even
with the old budget. The first adjustment also left only about 10 ms of quiet
at the end of one short question. These failures are retained locally.

**diagnostic_only** · The pinned model assigns frames in proportion to the
ratio of target and reference UTF-8 bytes. Devanagari and ASCII encode very
differently. Tests kept text, speaker, model and seed fixed, changing only the
pre-inference frame count. `matrix.py` exercised four lines, two donors, two
seeds (42 and 1543) and four divisors (1, 1.6, 1.95, 2.25), plus eight
Hindi-to-Hindi controls. Qwen produced 12 English comparisons with and without
reviewed words. The Hindi matrix includes a time, a question, a name and train
time, and a two-sentence instruction with borrowed words. I listened to the
16 originals and their final pairs, including starts and final words. I heard
the requested endings in the adjusted group and no comparable extra preambles.
Some readings still have long pauses or tightly spaced endings.

For those 16 pairs the mean clip length fell from 7.692 to 4.181 s. Local
Whisper-small median character edit distance divided by reference length
fell from 34.85% to 18.18% after excluding punctuation and spaces. The 1.95 trial
scored 16.90% but left less space at endings. The 2.25 trial averaged 126 ms
after the last 10 ms frame above 4% of peak. Recognition sometimes missed
audible words. Greedy decoding of the delivered replacement alone repeated
an unrelated syllable. Beam search with five beams, with and without added
silence, recovered the question on the same file and the decoded mix. I heard
the question through “है” in both. Recognition of the time and loanwords was
inconsistent. See `measure.py`, `compare.py`, `reviewasr.log` and
`secondopinion.log`. Recognition and one listening pass cannot establish likeness.

**pass** · The development timing change applies only to Hindi generated with
IndicF5 from a verified English transcript. It limits the divisor to 1.85 and
reserves a nominal 2.10 s or 100 ms per code point per phrase, whichever is
longer, without increasing the original estimate. The shortest eligible budget
constrains all phrases. Sparse prompts, non-ASCII references, mixed scripts,
digits and very short phrases keep the earlier timing. No PCM is cut or
time-stretched. A separate check rejects Hindi noise-floor output below both
0.001 peak and 0.0001 RMS. Existing v1 takes remain readable. Adjusted takes
use `indicf5-reference-text-hi-v2`, validated on generation, history and recall.

In `checked.log` all 28 adjusted outputs reproduced the final comparison
bytes. All 20 timing controls were byte-identical to the unadjusted output,
including all eight Hindi-to-Hindi tests. One noise-floor file was filtered.
The enrolled PCM differs from the imported WAV by up to one PCM16 step. Using
the actual protected test excerpt in memory, `paired.py` reproduced all three
native Hindi WAVs byte for byte and generated the original-budget controls.
The English app reading lasted 2.960 s. The Hindi narration lasted 3.968 s
and both Hindi picture readings lasted 4.288 s. I listened to the actual four
app files, both decoded export soundtracks and the browser preview. There is
a noticeable pause after “हम” in the Hindi narration.

**diagnostic_only** · I also tried seven wordings or spellings across two
seeds after the recognizer misread the hour. I heard “छह” in the original.
With seed 42 the same words had a shorter pause. Moving “हम” to the start
gave a continuous reading and the five-beam recognizer returned the numeral
6 with the app seed. Both alternatives are in the listening page. These
are worker examples using the enrolled clip. No automatic rewriting of
numbers or word order was added. See `speak_times.py` and `numbertest.log`.

### Workspace, native output and delivery

The UX review used [ElevenLabs voice cloning](https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/),
[Voice Library](https://elevenlabs.io/docs/eleven-creative/voices/voice-library/)
and [dubbing](https://elevenlabs.io/docs/eleven-creative/products/dubbing) as
workflow references. Changes include optional Qwen word verification, in-place
transcript playback and editing, retention of the selected speaker when changing
languages, approval checks against the latest line, language-specific navigation
and separate take duration, approval and timeline labels.

**fail** · A new browser fixture initially declared a transcript hash without
matching text. The editor rejected it as intended. The corrected fixture hashes
the actual words. The first native live run also exposed a blank waveform when
the initial native request preceded the cache-ready notification. The player
now listens before requesting peaks, retries a pending read with a bound, and
cancels old work on trim, take switch or close. The earlier signal-timing
helper could complete without a measured peak. Exclude those onset numbers.

**pass** · The final Debug run in `final-live/` used a fresh project,
WebView2, the packaged UI and JUCE with a live two-channel 48 kHz output.
The harness substitutes the chooser path and uses a synthetic 24 fps test
picture. It checked each donor waveform, confirmed permission and transcript
metadata, switched from Qwen CPU to IndicF5 CUDA with the same reference,
placed stock audio at 3.25 s, exercised Undo/Redo, approved and replaced a dub
at 2.50 s, reopened the project in another process and exported only Hindi.
34 initial and 13 reopen checks passed. The initial offline run in `native/`
passed 32 and 12 checks on the earlier adjustment. Keep it separate.

Independent decoding found 288 video frames. Movie and mix each decoded to
576,000 matching mono samples at 48 kHz, with silence outside the placement
and correlation 0.999709 with the replacement. Only its clip ID was included.
The Hindi subtitle spans 2.500–6.788 s. The first sample above 4% of the
mix peak occurs at 2.912 s, about 412 ms after file placement. The source
picture contains no sound. This checks file placement and exclusions, with
no inference about lip sync or a speaking person's mouth movements.

**diagnostic_only** · First observed native master peaks after the request
were 0.503 s for stock, 35.964 s for Qwen and 15.181 s for the first IndicF5
generation. The two subsequent IndicF5 preview requests appeared after 2.394
and 2.401 s, with measured peaks after 3.052 and 2.682 s. These are single-run
UI and meter observations with a threshold of 0.0005 and a moving callback
counter. They include processing and polling. No load benchmark was run.

**pass** · 4,291 frontend tests, end-to-end type checks, 40 Windows Python
tests and 243 headless native checks (114 speech, 88 cloning, 41 preview).
The final portable input was
`d5117fd937d6ffe8d7c6da495ed81d08fb183e62b273f6b71e96d240fc51fd80`.
Packaged browsers passed 61/61 on Windows, 33/33 Chromium on Linux and 28/28
WebKit on Mac. Each remote worker suite passed 25 with three Windows-only
skips. Both SSH exits were zero. Mac Data showed 145 GiB available. These
browser tests use substituted native services. The Windows native counts above
are separate. All 178 copied web files and four speech workers matched source.
The development guide passed type checking and isolated route checks at 390
and 1280 px. The local listening page also loaded at both widths.

**not_asserted** · Speaker identity, naturalness, native listener approval,
physical acoustic onset, microphone capture, lip sync, other language-pair
improvements, service parity, native Mac/Linux speech and release certification.
The prior Bengali issue remains separate. Reproduce the Windows test with
`tools/run-speech-synthesis-ui-review.ps1 -LiveAudio -DonorReview`, the verified
excerpt directory, existing model parent, Qwen runtime and a fresh spare-volume
output. Disposable runtime copies were removed after testing. No release was
prepared or published.

## December 14, 2026 · Packaged regression after nested dialog changes

**pass** · For input `c5d29058bc7a76047fa67c8865fbfa81c7dc65c4f2327fdeb21906ca3182841c`,
Linux Chromium passed 27/27 and Mac WebKit passed 22/22, each in 1.2 minutes.
The Mac dependency step retried before the tests. Each platform ran 28 worker
cases with 25 passing and three Windows-only skips. Both SSH commands exited 0.
The two intermediate inputs `2eb0fc47b063` and `59a45ff15e80` also passed
27/27 and 22/22. Keep the older per-input results below, including the
separate WebKit discovery retry, with their original builds.

Local evidence lives in `output/playwright/p2-dec14/`. See
`run-batch-*.log` and `result-batch-*.log`, with `result-p2-*.log` and
`result-grid-*.log` for the earlier inputs. The subsequent native startup
change left the 178 web files and 12 speech resources unchanged
(`assets.json` and `ready-assets.json`). These browser tests and the
[native window checks](visual-repairs-2026-12-14.md#native-windows-and-editor-coverage)
cover different behavior. **not_asserted** · This pass did not repeat the
native dubbing journey or assess a voice, hardware latency or monitoring.

## December 14, 2026 · Signal chain follow-up

**pass** · The packaged browser test input for this earlier run was
`3b1beefdde4a7376937014918f9735ec042557c308a476bd307d9b2dfe62d2bd`.
Linux Chromium passed 27/27 in 1.1 minutes, Mac WebKit passed 22/22
in 51.7 seconds. Both worker runs passed 25/28 with three Windows-only
skips. SSH exited successfully. Mac Data reported 146 GiB available.
The input hash includes the test helper. The preceding
`037fbc8d3ad1` input passed 27/27 and 22/22 in 1.1 minutes and 53.6
seconds. The helper now waits for callable store and bridge methods.
The shipped assets are the same in these two runs.

The archived logs are in `output/playwright/p2-dec14/prior-p2-*.log`. Earlier pairs
are in `output/playwright/followup-dec14`. See `pre-chain2-*.log` for
`037fbc8d3ad1` and `pre-chain1-*.log` for `cd3c226dfadc`. The final
Debug package matched all 178 web files and 12 speech and voice
resources. See `assets-chain.json` in the same follow-up folder.

**pass** · Windows packaged Debug, JUCE and WebView2 passed 38/38
initial and 9/9 recall checks. Insert → Text to Speech opened Narrate.
Audition, placement at the nonzero playhead, Undo, Redo, dry playback,
protected Hindi and Bengali synthetic reference enrollment, picture
seek, take replacement, save, restart and selected-language export
all succeeded. The recalled stock render matched the original PCM.
An independent decode confirmed 288 frames, Bengali captions, only the
approved replacement, and 576,000 samples with silence outside the cue
in both mix and movie. At 48 kHz and 128 samples the 24-track test
reported zero host or device xruns during 6,709 concurrent and 6,713
baseline callbacks. Driver, deadline and arrival-gap counters were
unavailable. See `output/playwright/followup-dec14/native-c.log` and
`D:/OpenStudio-QA/indic-speech/followup-dec14-c`.

**diagnostic_only** · First digital signal took 368 ms for stock,
12.537 s for Hindi and 12.054 s for the Bengali dub. With playback,
generation took 12.909 s cold, then 2.456 and 2.445 s with model and
prompt reuse. Both decoded streams correlated at 0.999871 with the
approved take. **not_asserted** · Acoustic onset, real speaker identity,
perceived picture sync and listener approval. The original Bengali
listening complaint remains **fail**.

## December 14, 2026 · interrupted installation and accessibility

**pass** · Packaged tests after the NAM forced-color changes used
`cd3c226dfadc2e4ddeb19a649ed70f707910ad20832ce3fcdd19655b367a7d6d`.
Linux Chromium passed 27/27 in 1.2 minutes and Mac WebKit 22/22 in
49.0 seconds. Each host ran 28 Python tests, passed 25 and skipped three
Windows-only cases including the new interrupted swap. The Mac data
volume reported 146 GiB available. See the archived pair above.
The preceding `80ffefa63efa` package passed 27/27 in 1.1 minutes
and 22/22 in 53.3 seconds. Its logs are `pre-rack-linux.log` and
`pre-rack-mac.log` in `output/playwright/followup-dec14`. These are
browser and worker checks. Native desktop results are separate.

**pass** · The isolated Windows JUCE voice suite passed 88/88 on E:
with a protected receipt and a temporary model tree. The native setup
task holds its existing interprocess lock, restores a stamped backup
when the live directory is missing, and discards only recognized
staging folders for that provider. Direct worker setup now restores
before the Python, source and free-space checks and keeps the previous
backup through a failed offline probe. Windows passed 41/41 worker
tests with temporary storage on E:, including low-space rejection, stale
inventory, selective re-download, copy fallback and preservation of
unrecognized files. See `E:/OpenStudio-QA/voice-recovery-dec14/native.json`
and `output/playwright/followup-dec14/workers.log`. The low-space check
used a simulated free-byte count. Neither real pack was reinstalled.

**pass** · In three separate disposable stores on E:, `interrupt.py`
terminated the installer process without cleanup while staging, after
moving the old installation aside and immediately after publishing the new
one. On retry, a simulated full volume prevented new work. The active
receipt and files still verified in every case. After the second rename,
an injected probe failure also preserved the backup. A successful retry
reused all 124 synthetic asset bytes with zero downloaded bytes each time.
The test stubbed package installation, network and model loading. Source
files stayed intact. See `abrupt.log`. Stale-stage cleanup belongs to the
native lock owner and is checked separately in the 88 native tests.

**pass** · The `80ffefa63efa` Windows WebView2 and JUCE journey passed 38
initial checks and nine after reopening. The independently decoded
movie contained 288 frames, matching Bengali captions and only the
approved take. The movie and mix each had 576,000 samples with silence
outside the interval. Both stock exports had identical PCM. At 48 kHz
and 128 samples the 24-track test had 6,889 concurrent and 6,898
baseline callbacks, zero reported host and device xruns. Driver,
deadline and arrival counters were unavailable. See `native-a.log`
in the follow-up folder and `D:/OpenStudio-QA/indic-speech/followup-dec14-a`.

**diagnostic_only** · Digital onset took 360 ms for stock, 13.603 s for
Hindi and 11.576 s for the Bengali dub. Loaded generation took 12.362 s
cold and 2.968 and 2.958 s after model and prompt reuse. The approved
take correlated at 0.999974 with both streams. **not_asserted** ·
Acoustic onset, performance with human references, word accuracy,
naturalness and listener approval. The original Bengali complaint
remains **fail**. No change to the production duration estimator.

**pass** · On the earlier `cd3c226dfadc` package, Debug executable
`fdcdcf8b0832`, the Windows WebView2 and JUCE journey repeated all
38 initial and nine reopened-project checks. Recalled stock PCM matched.
The independent decode again confirmed 288 frames, Bengali captions,
only the approved take and 576,000 samples in each output with silence
outside the cue. At 48 kHz and 128 samples the 24-track playback run
reported zero host and device xruns over 6,523 concurrent and 6,526
baseline callbacks. Driver, deadline and arrival counters were unavailable.
The same executable passed 109/109 speech and 88/88 voice checks in
the headless suites. See `output/playwright/followup-dec14/native-b.log`,
`D:/OpenStudio-QA/indic-speech/followup-dec14-b` and the two
`*-final/native.json` reports in `E:/OpenStudio-QA/voice-recovery-dec14`.

**diagnostic_only** · Stock, Hindi and Bengali dub digital onsets
were 381 ms, 13.581 s and 11.537 s respectively. Loaded generation
took 12.407 s cold, then 2.444 s and 2.456 s with model and prompt
reuse. The mix and movie each correlated at 0.999927 with the approved
take. **not_asserted** · Acoustic onset and subjective delivery.

## December 14, 2026 · editor and setup changes

**pass** · The earlier test input fingerprint was
`ee7583fcfee10a9596cc763b96c2a42fb3e642b92dd3e58bd09c037bb9cddc09`.
The input includes the browser test helpers. Linux Chromium passed 27/27
in 1.1 minutes and Mac WebKit passed 22/22 in 49.7 seconds, each in one
full packaged run. The Linux short hostname timed out before transfer.
The same machine was reached as `<linux-host>.local`. See
`previous-linux.log` and `previous-mac.log` in the follow-up folder.
Before the EQ popup
clipping correction, fingerprint
`d0893000d799d9d63a30d26d072d8e53ca21417ea4e1b8452fb1d645fed201b0`
passed 27/27 in 1.2 minutes and 22/22 in 1.1 minutes. Each host passed 25 Python worker tests and skipped
two Windows-only tests. The earlier 21/22 and 6.3-second retry remain
separate below. Native [window checks](visual-repairs-2026-12-14.md)
have a different scope. Neither remote browser suite proves native
speech generation.

**pass** · Before the EQ-only change, packaged Windows WebView2 with the real JUCE bridge passed
30 initial checks and nine checks after reopening. The journey used
Insert → Text to Speech, preview, 3.25 s placement, Undo/Redo, playback
and new-process recall. The source had 91,040 frames. Both stock exports
decoded to 143,040 frames with identical PCM. Synthetic Hindi and Bengali
references exercised enrollment, IndicF5, picture placement at 2.50 s,
replacement and selected-language export. The independent decoder verified
288 picture frames, Bengali captions, only the current take, 576,000
samples per output for the mix and movie, and surrounding silence.
See `output/playwright/repairs-dec14/speech-native-a.log` and the private
QA folder `D:/OpenStudio-QA/indic-speech/repairs-dec14-a`.

**diagnostic_only** · At 48 kHz and 16 samples, request to digital signal
was 912 ms for the stock take, 45,712 ms for Hindi and 20,470 ms for the
Bengali dub. The mix and movie correlations were 0.999946. These observations
do not measure acoustic output or establish warm latency distributions.

**pass** · The `ee7583fcfee1` package repeated the Windows native journey with
the isolated model location and synthetic voices. It passed 38 initial
and nine recall checks. The stock files decoded to the same frame counts
as above with identical PCM. The movie again had 288 frames, Bengali
captions, only the approved take and silence outside its interval. Both
audio streams decoded to 576,000 samples each. At 48 kHz/128, the
24-track concurrent run logged 6,880 callbacks over 18.347 seconds
and the matched playback window logged 6,883 callbacks. Both had zero
host and device xruns reported. The driver-specific, deadline and
arrival-gap counters were unavailable. The reopened device was back at
16 samples and the saved device settings hash was unchanged.
See `output/playwright/repairs-dec14/speech-native-b.log` and
`D:/OpenStudio-QA/indic-speech/repairs-dec14-b/audio-analysis.json`.

**diagnostic_only** · At 16 samples the first digital signal was measured
at 350 ms for stock, 12.509 s for Hindi and 12.026 s for the Bengali dub.
Three warm previews took 2.414, 2.401 and 2.391 s. Generation during the
128-sample run took 12.854 s cold and 2.971 and 2.439 s after model and
prompt reuse. The approved replacement correlated at 0.999967 with both
decoded streams. Perception and mic-to-ear timing still need listening.

**fail** · The original listening complaint stands. **not_asserted** ·
Human reference performance, pronunciation, endings, naturalness, acoustic
delay, microphone capture and perceived lip sync remain open. No production
pacing change was made. Retain the controls and recording instructions below.

## December 11–12 results

| Layer | Result | Evidence |
| --- | --- | --- |
| Frontend | pass | Third-party notices, TypeScript, Vite and 4,275 Vitest tests in 341 files on the latest development UI |
| Earlier Windows packaged browser | pass | 49 Playwright cases across Chromium and WebKit. Includes the Insert menu, Getting Started, Help Reference, 512 paragraphs, keyboard-only controls, compact widths, microphone review, Hindi transcript correction, Bengali A/B, retained takes, queued playback, stale completions, sentence repair, overlapping cues and Undo/Redo. |
| Earlier Windows scaling | pass | Nine additional Chromium checks covered Bengali A/B, cue timing and compact controls at simulated device scale factors 1.25, 1.5 and 2, with forced colors at 2. These settings exercise the browser renderer, separate from OS-level scaling. |
| Windows native Debug | pass | 109 speech checks, 83 voice-cloning checks and 41 media-preview checks in headless OpenStudio |
| Windows Python workers | pass | On E:, 18 tests in `test_indic_speech.py` and 19 in `test_voice_clone.py` passed with zero skips. |
| Windows WebView2 through JUCE | pass | The native harness opened **Insert → Text to Speech**, generated and previewed a real stock take, placed it at 3.25 s, checked Undo/Redo and mix playback, and reopened the project in a fresh process. It enrolled synthetic Hindi and Bengali WAVs with confirmed transcripts, generated Hindi with IndicF5 and inserted a Bengali dub against linked picture at 2.50 s. The scheduling retest passed 32 initial checks and seven recall checks. An earlier extended run passed 38 initial and nine recall checks, including replacement and selected-language delivery. |
| Linux x86-64 packaged browser | pass | Chromium passed 27/27 in 1.4 minutes on the latest UI. Python 3.14.4 passed 25 worker tests with two Windows-only skips. |
| macOS arm64 packaged browser | pass | WebKit passed 22/22 in one full 1.1-minute run on the revised UI. Python 3.9.6 passed 25 worker tests with two Windows-only skips. |
| Linux and macOS native DAW | not_asserted | The SSH runner shipped web assets and portable worker tests. Native JUCE, audio devices and local model inference outside Windows were outside those runs. |
| CUDA inference | pass | Offline WAV generation with existing QA packs, a synthetic eSpeak reference and both real model workers. The workers reused model and prompt state. |
| CPU inference | pass | Direct adapter calls with CUDA disabled. All three language and model combinations produced finite, non-silent, bounded audio. |
| Scene delivery | pass | Three-minute fixture with two speakers, overlapping lines, one replacement, a background bed, source exclusions, selected language and two subtitle files |
| Physical Windows input | pass for endpoint capture | OBSBOT Meet 2 delivered 384,000 mono frames at 48 kHz in eight seconds. Ambient peak was −42.92 dBFS. The probe retained no audio. Speech capture and enrollment through the app with a consenting speaker remain open. |
| Listening to the two Bengali demo files | fail | The listener reported artificial delivery in both files and additional sounds in the IndicF5 take. |

The first remote run verified all 194 inputs against the Windows package, SHA-256 `c11fa49f35fbecc103f5451403ef1333124ef91a4e4c673aa737534faaab68f8`. Subsequent changes distinguish the model for the next take from the selected recording, clear stale comparison notices and prevent level matching from restarting a stopped preview. The final checkout also links the first-session guide and searchable help to the registered speech commands.

The earlier package `b06cfd8b0fe4a058f300bd37d7a800f792def54ae80407ddc18ab9bcbbc36328` passed 27/27 Linux Chromium cases in 2.3 minutes. On the Mac the full run passed 21/22 in 16 minutes. Getting Started and Help Reference reached the 30-second startup deadline. Its separate retry on the same fingerprint passed in 6.3 seconds. Both Mac runs and the Linux run passed 25 worker tests and skipped two Windows-only checks. The first Linux revision had only 26 browser cases.

To investigate the macOS timeout, run `python tools/check_speech_desktop.py --discovery-only <mac-ssh-alias>`. This repeats the Getting Started and Help Reference case with the same inputs and assertions. It records Playwright call timings and allows 90 seconds for the focused case. The separate `-discovery.log` leaves the original full-suite timing result available for comparison.

The focused Windows WebKit check passed three consecutive runs. Original full and retry logs are preserved in `D:/OpenStudio-QA/rack-p0-dec12/prior-platform/`. After the shared modal, input and menu changes both SSH hosts verified 194 inputs against `180394fe6bc1973b8029fab37bc69427b15096abe29fddfef0bbb4c6d55ce88d`. See `build/speech-platform-<mac-host>.log` and `build/speech-platform-<linux-host>.log`. The portable bundle contains packaged web assets and tests. Neither host ran a matching native DAW build.

### December 12 final context menu build

**pass** · After the shortcut and track menu updates, the remote bundle
fingerprint was `5ab01d126ebd4e2c98741fe5954354dd5e61369ec4bcbd5856d140a2b9e4297b`.
Linux Chromium passed 27/27 in 1.4 minutes. Mac WebKit passed 22/22 in
1.1 minutes. On each machine Python ran 27 worker cases, passing 25 and
skipping two Windows-only cases. The preceding same-day UI revision
`a549b29877f897f4789094b4f1aa1fec97628b6a28239e1aefe2c6a339ed4f6b`
also passed both full suites. The earlier full and focused runs remain
separate above. Mac free space was 148 GiB on the Data volume. No
personal audio, model packs or native DAW binaries were sent by SSH.

**pass** · The Windows packaged WebView2 harness used the real JUCE
bridge and installed models with synthetic references. It passed 38
initial checks and nine after process restart. Insert → Text to Speech,
generation, audition, insertion at 3.25 s, Undo/Redo, save, reopen,
Hindi and Bengali enrollment, picture, approved replacement and language
export were exercised. The initial and recalled stock renders were
PCM-identical across 143,040 frames each. The 12-second movie decoded
to 288 frames. Its Bengali audio and separate mix each decoded to
576,000 samples, with correlation 0.999921 to the approved interval at
2.50 s, surrounding silence, matching subtitles and the previous take
excluded. See `D:/OpenStudio-QA/qualification-dec12b/speech/`, particularly
`initial.json`, `recall.json`, `fixture.json` and `audio-analysis.json`.

**pass for these windows** · At 48 kHz/128, the 24-track run recorded
zero host xruns over 19.028 s of concurrent generation and zero during
matched playback (7,136 and 7,141 callbacks). Completion took 13.432 s
cold, then 2.492 s and 3.015 s with model and prompt reuse. The isolated
app returned to 16 samples and the user settings hash was unchanged.
The earlier 16-frame load failures still stand.

**diagnostic_only** · The live preview signal threshold at 48 kHz/16 was
reached after 0.385 s for stock, 31.906 s for the first Hindi job and
28.316 s for Bengali after switching. The three warm previews took
2.395, 2.408 and 2.907 s. The first two model requests were substantially
slower than the earlier runs below. No causal attribution is available.
Hardware time to audible sound, display alignment, driver xruns and
sustained playback of a real session are **not_asserted**.

**pass** · Repeated the isolated E: installer boundary checks for HTTP
401, HTTP 403, unavailable storage and cancellation. The existing
fixture receipt survived and staging was cleaned up. No media drive
was physically disconnected. Prior offline recovery and setup limits
are recorded below.

### December 12 follow-up on the revised UI

**pass** · Windows WebView2 with the JUCE bridge passed 58 initial checks and nine after reopening in `D:/OpenStudio-QA/indic-speech/qwen-p0-dec12/`. The run started at Insert → Text to Speech, generated and previewed speech, inserted at 3.25 seconds and exercised Undo/Redo. Stock PCM matched after recall. Hindi and Bengali enrollment used permission-confirmed synthetic fixtures. The approved Bengali replacement started at 2.50 seconds. Independent decoding verified the selected subtitle, 288 video frames and 576,000 samples in each mix and movie decode. Both correlated at 0.999985 with the selected take, with silence outside the cue. The previous take and excluded sources did not enter the deliverable.

**pass** · The optional `-QwenRuntime` sweep used the existing offline CPU pack in an isolated directory on D:. All ten language choices produced 24 kHz takes with individual request IDs and hashes in `qwen-languages.json`. Languages were English, Chinese, Japanese, Korean, German, French, Russian, Portuguese, Spanish and Italian. Generation took 44.757 seconds for the first English take and 10.151–16.391 seconds for subsequent languages. Pronunciation and voice likeness are **not_asserted**.

**pass** · At 48 kHz/128 frames, 24 playback tracks ran for 20.216 seconds during three IndicF5 jobs. Times were 14.479, 2.498 and 3.039 seconds, with prompt and model reuse on the last two. JUCE counted zero host overruns over 7,582 concurrent callbacks and 7,585 playback-only callbacks. The unsupported driver counter remains **not_asserted**. The earlier 16-sample failures stand. **diagnostic_only** · Before the buffer change, first observed signal at 48 kHz/16 was 0.367 seconds for stock speech, 30.208 for Hindi and 21.956 for the Bengali dub. These are meter observations. Acoustic onset needs loopback.

**pass** · On E: an isolated test injected HTTP 401, HTTP 403, an I/O error and interruption at the installer's network boundary. Each path preserved the previous test receipt and removed staging. See `D:/OpenStudio-QA/rack-p0-dec12/setup-faults.py` and its log. This excludes real account changes, new dependencies and cable removal.

On December 12, `df -h /System/Volumes/Data` on the Mac reported 135 GiB available. Before allocating QA space, Windows reported 31.77 GiB free on C:, 99.70 GiB on D:, 159.71 GiB on E: and 26.95 GiB on G:. The existing BanglaBox pack on C: was read in place. The IndicF5 QA pack and the new synthesis, preview and WebView2 data stayed on D:. Spare-volume worker and native fixtures ran on E:.

The previous Windows build used per-process MSVC embedded debug information with `_CL_=/Z7` after C1902. This session completed the standard `cmake --build build --config Debug`. The Windows Debug app contained matching copies of all 178 built web files and the four checked Python workers. `python build.py dev --run` started its own Vite instance and the native WebView reached the workspace at `http://127.0.0.1:5183`. Closing the test app stopped the launcher and Vite.

## Rendering checks

The following December 11 timings are **diagnostic_only**. They measure the time to a completed file on this Windows machine with a synthetic reference. The first Hindi request loaded IndicF5. The first Bengali request reused it. The first BanglaBox request loaded its own model.

| Model and language | RTX 4080 first in run | Warm median | Warm p95 | GPU audio length | CPU warm median | CPU audio length |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| IndicF5 Hindi | 14.23 s | 1.89 s | 2.57 s | 2.79 s | 69.41 s | 2.79 s |
| IndicF5 Bengali | 2.34 s | 1.97 s | 2.57 s | 2.74 s | 79.39 s | 2.74 s |
| BanglaBox Bengali | 39.64 s | 2.27 s | 4.92 s | 1.73 s | 12.21 s | 1.17 s |

Each GPU median and p95 uses 30 warm requests, excluding worker reloads. Peak allocated GPU memory for IndicF5 and BanglaBox was 1.36 and 3.46 GiB respectively. Sampled peak process-tree working sets reached 3.60 and 6.71 GiB. These values exclude the rest of a workstation and are insufficient to establish minimum hardware.

The CPU figures are the medians of three warm, direct adapter calls per row with existing CUDA-capable Python environments restricted to the CPU. They include audio encoding. Other tests ran concurrently. CPU and GPU output lengths differed for BanglaBox. A clean CPU-only install, full CPU worker startup and a 30-sample CPU tail latency test remain unqualified.

A different seed changed the file hash in every combination. IndicF5 reproduced the original samples with the original seed. BanglaBox matched in the final short run but differed in the longer benchmark. Comparing the first files from those two runs found 1,840 different samples out of 41,520, with a largest difference of 89 PCM24 units. Replay a stored take for exact recall. The worker checks 4× oversampled peaks before and after PCM24 conversion. In the BanglaBox example the post-conversion peak estimate was 0.8913 after 1.48 dB of attenuation. Preview-only level matching leaves the file unchanged.

The independent decoder found 8,640,000 audio samples per file at 48 kHz in the final WAV and movie. The native fixture reported successful replacement, preview cleanup and export. The first Debug fixture attempts exited with Windows status `0xc0000409`. The harness now owns its offline engine on the heap, ends its lifetime explicitly and records its current stage. Subsequent exports passed, including the final build. The cause of the earlier termination is unresolved.

### Replacement and selected-language delivery

**pass** · The December 12 follow-up extended the packaged WebView2 test through **Reopen line**, **New take**, **Approve & next**, **Replace on timeline** and **Confirm replacement**. The first recording remains placed until confirmation. Replacement, Undo and Redo retain the same clip ID and switch the WAV. A fresh app process recovers both takes, the approved take ID and the current placement. The test opens **Export**, expands **Export video**, chooses the requested language and writes a Matroska package with an SRT sidecar. The first recall attempt timed out because the harness did not expand that disclosure. Opening it solved the automation failure without changing the product.

The revised Debug build has SHA-256 `986b06892769ee6214345f040fdde9b14b6c2006a3a5408725049006312849e6`. The stock-only run passed 20 initial and eight recall checks. FFprobe counted 288 decoded frames. FFmpeg recovered 576,000 mono samples at 48 kHz from each of the WAV and movie. The two decoded streams matched exactly. Correlation with the approved stock reading at 2.50 s exceeded 0.9999, surrounding regions were silent and the English caption spanned 2.50–6.50 s. The earlier Bengali run also passed decoding at 0.99993 correlation. The two rendered stock narration files each contained 143,040 stereo frames at 16 kHz, with identical PCM across restart. The narration overlaps the dub in the arrangement, so the dub-only export checks its exclusion.

The independent three-minute, two-speaker scene passed again on the revised executable. The decoder measured the selected voices and bed, including the overlap, and checked for superseded, camera and other-language tones in the WAV and movie. It verified both SRT files and the manifest's 900-frame count. Reports are under `D:/OpenStudio-QA/rack-review-dec12/stock-delivery/` and `scene/`. The [monitoring review](audio-and-speech-qualification.md) records separate Audient tests. The synthetic scene and file alignment checks cannot establish physical display sync or pronunciation.

**pass** · The live run at `D:/OpenStudio-QA/indic-speech/delivery-dec12-final/` passed 38 initial and nine recall checks on the revised executable. FFprobe counted 288 frames. Both decoded files had 576,000 mono samples at 48 kHz, identical PCM, silence outside the reading and 0.99997 correlation with the replacement at 2.50 s. The sole Bengali caption was “খবরটা সত্যি?” from 2.50 to 6.50 s. In disposable copies the verifier rejected a wrong language, a 200 ms subtitle shift and the superseded take as the expected audio. The 233 headless checks passed again, the 178 web assets matched the rebuilt distribution byte for byte and all four speech worker copies matched their sources. The portable fingerprint was unchanged.

**Device preferences** · After that run the accepted device period was back at 16 samples, but the saved input mask had changed from four channels to the fixture's stereo pair. The original XML was restored and verified against its pre-test SHA-256. Isolated reviews now load the user's device without writing the test project's channel selections into persistent settings. The runner checks the preferences hash after each process exits. Ordinary user changes in Audio Settings still persist.

**pass** · The earlier Debug executable, SHA-256 `849c94bc025e1663137a73b3abb7e242ec808425faeb29c49b149ebc1204077f`, passed all 38 initial and nine recall checks with the hash guard enabled. Both processes preserved the original preferences, including four input channels. The Bengali export again had 288 decoded frames, identical 576,000-sample WAV and movie decodes, the expected SRT and 0.99998 correlation with the replacement. See `D:/OpenStudio-QA/indic-speech/delivery-dec12-isolated/`.

### Live output and playback under load

**pass** · The final Debug build `9c5f936c691e` passed the 30 initial and
nine reopen checks in `D:/OpenStudio-QA/indic-speech/handoff-a2-dec12/`.
The independent decoder verified 288 frames, the Bengali subtitle and
576,000 samples per output, with 0.999980 correlation to the replacement
and silence outside it. The prior stock PCM matched after recall.
The original device preferences hash was unchanged. **diagnostic_only** ·
First meter signal at 48 kHz and 16 frames took 0.351 seconds for stock
speech, 15.635 seconds for Hindi and 13.569 seconds for the dub. Physical
latency remains **not_asserted**.

The later packaged Windows run in `D:/OpenStudio-QA/indic-speech/handoff-rack-dec12/`
repeated the JUCE journey after the Drive work. All 30 initial checks and
nine after reopen passed. The independently decoded WAV and movie each
matched the approved replacement at 0.999958 correlation. This run measured
0.361 s to first visible stock signal, 15.663 s for Hindi and 13.604 s
for the Bengali dub. It did not repeat the optional ten-language sweep.

**diagnostic_only** · In the earlier isolated retest the first measured output was at 0.365 s for stock, 13.634 s for Hindi and 13.665 s after switching to Bengali. The warm preview median was 2.418 s. With 24 playing tracks at 48 kHz/128 samples, generation took 13.876 s cold and 2.441 and 2.439 s warm. Both warm jobs reused their model and prompt. The 18.834 s generation window and matched baseline each passed with zero host xruns (7,064 and 7,068 callbacks respectively).

**diagnostic_only** · The `delivery-dec12-final` run measured the first polled nonzero engine output at 0.364 s for stock, 15.186 s for Hindi, 14.150 s for Bengali after switching references and a 2.426 s median for three warm Bengali previews. At 48 kHz/128 frames, 24 tracks played during a 20.505 s generation window. Completed takes took 15.465, 2.464 and 2.489 s. The latter two reused the model and prompt. The host reported zero xruns over 7,690 concurrent callbacks and zero over 7,696 playback-only callbacks. This short-window check passed. Driver-only counts, sustained performance and acoustic onset remain **not_asserted**. The device returned to 16 samples. Earlier 16-sample failures below remain open.

**diagnostic_only** — On the Windows device at 48 kHz and 16 samples, the baseline harness measured 0.377 s from Generate to the first polled nonzero DAW output for Microsoft David, 13.057 s for cold IndicF5 Hindi and 12.120 s for the Bengali dub after switching references. The warm Bengali narration measured 2.891, 2.414 and 2.412 s. The output threshold was 0.0005 peak, observed after the preview control became active. It measures signal delivered by the engine. Acoustic output and physical audio/video latency were **not_asserted**.

**fail** — The baseline 24-track playback loop recorded 44 new host-reported xruns across 18.26 s with three Bengali requests. The first request loaded a fresh worker and took 13.312 s. The next two reused the model and prompt and took 2.452 and 2.439 s. A playback-only window of equal length recorded zero host xruns. The driver did not expose its own xrun counter, and this Debug configuration did not expose callback-duration or arrival-gap counts. A prior run recorded zero host xruns, so this was intermittent. The windows used short decoded clips and did not include effects or streaming load.

The Windows cloning workers now run in a below-normal priority job. The policy covers child interpreters and keeps inference and waits off the callback. The operating system reported `BelowNormal` for the actual interpreter. The 16-sample rerun still recorded 34 host xruns in 17.80 s with synthesis and zero in matching playback. The cold request took 12.802 s. The two warm requests took 2.475 and 2.454 s. Xruns accumulated in the warm requests as well. Run-to-run variation prevents attributing the change in counts to process priority. The live preview threshold was observed at 0.398 s for stock, 11.605 s for cold Hindi, 11.615 s for Bengali after switching references and a median of 2.403 s for the three warm Bengali previews. Logs are in `native-dec12-final/` before the scheduling change and `native-dec12-below-normal/` after it, under `D:/OpenStudio-QA/indic-speech/`.

**pass for the short 128-sample run** — At 48 kHz and 128 samples, the same 24-track workload recorded zero host xruns during 18.80 s of concurrent generation and zero during matched playback. The cold request took 13.285 s. Warm requests under playback took 2.977 and 2.469 s. The prior 16-sample device setup was restored. Sustained deadline qualification and driver-reported underruns remain **not_asserted**. Results are in `D:/OpenStudio-QA/indic-speech/native-dec12-128/`.

## Bengali comparison follow-up

The design and review pages embedded identical 24 kHz WAVs. Their SHA-256 prefixes were `1277ece41939e22a` for IndicF5 and `4ef155f174812dc9` for BanglaBox. Both used a 5.92-second synthetic English eSpeak recording. The clips cannot establish the quality of a Bengali speaker's own voice. The two-sentence test script was “আজ সন্ধ্যা ছটায় আমরা স্টুডিওতে দেখা করব। আপনি কি কথাগুলো স্পষ্ট শুনতে পাচ্ছেন?”

**diagnostic_only** — The 12.13-second IndicF5 take has two suspect intervals, roughly 0–3.80 s and 6.65–9.15 s. Whisper Small detected English in each interval and returned phonetic approximations of the intended Bengali after each. Whole-file recognition was unreliable. This does not establish the exact words or demonstrate a literal copy of the reference audio.

The installed IndicF5 code estimates generation length in proportion to the ratio of target to reference UTF-8 byte counts. The 79-character Bengali text occupied 211 bytes against 101 bytes for the English reference with separators. The earlier control reproduced the original 291,056 frames. Holding prompt, seed and text constant and changing only the inference duration budget produced 7.06, 5.97, 5.42 and 4.95-second takes. The recognizer identified both sentences of the 5.97-second take as Bengali.

The follow-up generated 72 IndicF5 WAVs using three Bengali and three Hindi lines, three eSpeak reference languages (English, Bengali, Hindi), seeds 42 and 1543, and two duration rules. The rules used either the existing byte estimate or a correction based on NFC Unicode code-point density. For each pair the text, phrase boundaries, seed and model were identical. Twelve BanglaBox WAVs used the same three Bengali prompts, two seeds and English or Bengali synthetic references. The lines covered names, dates and times, `USB drive`, a sentence break and a final negation. Raw WAVs are 24 kHz mono PCM24. The listening copies match active-speech RMS using constant gain and preserve duration and pauses.

| Model and synthetic reference | Target | Median duration, existing budget | Median duration, code-point correction |
| --- | --- | ---: | ---: |
| IndicF5 English | Bengali | 6.72 s | 2.60 s |
| IndicF5 Bengali | Bengali | 3.77 s | 3.89 s |
| IndicF5 Hindi | Bengali | 3.56 s | 3.60 s |
| IndicF5 English | Hindi | 7.49 s | 3.03 s |
| IndicF5 Bengali | Hindi | 4.19 s | 4.50 s |
| IndicF5 Hindi | Hindi | 3.97 s | 4.15 s |
| BanglaBox English | Bengali | 4.40 s |  |
| BanglaBox Bengali | Bengali | 4.87 s |  |

**diagnostic_only** — The matrix confirms that a mismatch in script byte density can inflate IndicF5's allocated length across English-to-Indic references. The 12.13 s control dropped to 4.43 s with the code-point correction, compared with 6.71 s using the synthetic Bengali reference and the existing budget. The flagged intervals again received English language votes. The current evidence leaves their words and origin unresolved.

**diagnostic_only** — Whisper Small emitted Devanagari and occasional unrelated scripts on Bengali WAVs, even with Bengali forced. Automated Bengali character error and exact-ending comparisons were unusable. The 4.43-second candidate's phonetic transcription dropped part of the final question compared with the 5.97-second take. For English-to-Hindi, one seed on the first line improved with the correction, but across six outputs the mean forced character error increased from 0.70 to 0.88 and exact final words fell from 3/6 to 2/6. For Hindi-to-Hindi the final-word count also fell from 4/6 to 3/6. Number formatting can affect character error. The timings support the duration mechanism, while the transcriptions leave skipped words, pauses and duplication open. Production pacing and preprocessing retain their current settings.

**diagnostic_only** · In the follow-up, the assistant listened directly to local level-matched WAVs decoded to 16 kHz mono, separately from ASR. The 12.13-second control contains unrelated speech-like syllables before the Bengali and between sentences (0–3.80 and 6.65–9.15 seconds). The second seed also had insertions, with different sounds. No words or speaker could be attributed reliably. The 5.97-second example retained a more distinct question ending than the rushed 4.43-second version. The 6.71-second Bengali reference avoided the two long interruptions but sounded very evenly spaced. Both BanglaBox versions sounded abrupt at the end.

For Bengali line 2 (seed 42) the English-reference control had a spurious lead-in. The short estimate compressed the date and time. Even with Bengali references, the requested numbers were difficult to recover. On line 3 (seed 1543) USB, drive and the negative ending warrant separate checks in both engines. Hindi line 1 (seed 42) also had a spurious introduction and interjection with the English reference. Neither estimate reliably preserved the appointment details on line 2 (1543) or the English words in line 3 (42). A byte-density mismatch explains excess time, but cannot explain every pronunciation error. No global speed, automatic truncation or caption rewrite was applied.

**not_asserted** · No permitted human recordings with verified transcripts were available. Human-reference quality, naturalness, speaker likeness and acceptance need listener scoring. The original listener assessment remains **fail**. The local evidence is in `D:/OpenStudio-QA/indic-speech/pacing-dec12/`, including raw files, level-matched `listening/`, `Listening samples.md`, `asr.jsonl` and `asr-summary.json`.

### December 12 spoken spelling comparison

**fail** · The original listener complaint remains open. On direct
replay of the level-matched 12.13-second control, I heard unrelated
speech-like syllables before the first intended sentence and between
the sentences in the flagged 0–3.80 and 6.65–9.15 s regions. I did
not hear those two passages in the 5.97-second trial. On a different
line with seed 1543, the short character-based budget compressed the
name and time to the point that I could not recover the full line.

**pass for reproduction** · A separate comparison used the original
same-language synthetic prompts, verified pack revisions and seeds 42
and 1543. It changed only how the time, date and USB were written for
synthesis, with no speed override. The 12 baseline/variant pairs cover
IndicF5 in Bengali and Hindi and BanglaBox in Bengali. All eight
IndicF5 and three of four BanglaBox baselines matched the earlier
raw WAVs byte for byte. For BanglaBox Bengali line 3 seed 42, both
raw files had 97,920 samples. 716 differed by up to five PCM16 steps.
The listening files and exact words are in
`D:/OpenStudio-QA/qualification-dec12b/words/index.html`.

**diagnostic_only** · I auditioned 16 kHz mono decodes of selected
level-matched files separately from ASR. In both IndicF5 Bengali seeds
I could distinguish the date and “আটটা পঁয়তাল্লিশে” more easily when
written out. The original seed-1543 time was unclear. Spelling USB as
“ইউ এস বি” or “यू एस बी” made the letters easier to identify. The short
standalone “না” after the first sentence was hard to hear in both
versions of IndicF5 Bengali line 3 at seed 42. It was distinct at
1543. In BanglaBox the spoken-spelling date and time were easier to
follow at 1543, but the name still sounded uncertain. Some deliveries
remained mechanical. This experiment changes both pronunciation input
and the byte budget. It cannot isolate timing or justify automatic
rewriting. Production pacing, captions and user scripts are unchanged.

**not_asserted** · No consented human reference with a verified transcript
was supplied. Synthetic speech cannot establish native pronunciation,
similarity or user preference. Keep the spelling trials separate from
the duration-only comparisons above.

### Recordings for the next listening pass

The local `D:/OpenStudio-QA/indic-speech/pacing-dec12/Review.html` switches
between six scripts, seeds 42 and 1543, reference languages and timing
experiments. All 87 local audio links loaded metadata in Chromium. The
page contains no uploaded recordings, network requests or tracking.

Record one dry mono WAV per language, ideally 6–12 seconds at 44.1 or 48 kHz. Use the same mic position and level. Leave a short natural pause between sentences and a little room after the last word. Include the words actually spoken in UTF-8, including any departure from the prompt, and confirm permission for on-device synthesis and private listening. Keep the WAVs, words and permission records in a local private folder. One consenting bilingual speaker recording each language provides the first matched cross-language trial. For a later review, use three consenting native speakers and at least 20 held-out prompt lines per language.

- Bengali reference. আজ সকালে জানালার পাশে দাঁড়িয়ে আমি পাখির ডাক শুনলাম। তারপর ধীরে ধীরে এক কাপ চা খেলাম।
- Hindi reference. आज सुबह खिड़की के पास खड़े होकर मैंने चिड़ियों की आवाज़ सुनी। फिर आराम से एक कप चाय पी।
- Optional English reference for the same speaker. This is my voice for a private recording test. After a short pause, I will say the last word clearly.

Record held-out readings of the original Bengali demo and the name, number and mixed-language lines in the matched listening index. Use a separate file for each line. Enroll only the reference excerpts in the app. Rate the received words, names and numbers, pauses, endings, speaker similarity and naturalness separately. The full prompt sets and listener guides are under `tests/fixtures/indic-speech/`.

## Approved plan and open qualification

| Plan increment | Current implementation and evidence | Remaining acceptance |
| --- | --- | --- |
| Entry points and workspace | The action registry opens Narrate or Dub to picture from Insert, View, AI Setup, the video actions and contextual help. The dry timeline clip action carries the intersected interval. Existing detailed editors stay reachable through the workspace. Packaged cases and the Windows native Insert path passed. | Five first-time users and OS-level scaling on physical displays. |
| Narration and recall | Paragraphs, voice selection, retained takes, playhead insertion, track creation, Undo and Redo are wired. Independent stock PCM matched before and after restart. | Cross-platform native app coverage. |
| Voice choice, setup and storage | IndicF5 and BanglaBox use separate protected installs. All ten Qwen language choices generated through Narrate on Windows. On E:, the installer recovered a simulated interrupted swap, preserved the receipt on an injected runtime fault, then repaired the real CUDA pack and passed the offline model probe using its existing environment and 1,457,268,085 bytes of reused model data. Native checks confirmed missing-folder reporting, restoration and removal of the repaired pack and its owned staging while preserving an unrelated file. | Real account denial, fresh dependency installation, physical removable-drive loss and listener review of Qwen pronunciation. |
| Recording and review | Native virtual-device checks cover capture, exact trim, discard and device loss. A real Windows mic supplied ambient frames. The app enrolled Hindi and Bengali fixtures, checked private words and permission and used the protected recordings for synthesis. | Capture and verify spoken Hindi and Bengali through the app on the selected physical microphone. |
| Take comparison and replay | Stored A/B takes, seek, level-matched preview, New take, Reproduce, sentence review and queued drafting are covered by the packaged suite. Native jobs reported model and prompt reuse. The playback loop exposed the stress failure above. | Sustained playback with real projects, effects and small buffers. |
| Pronunciation and pacing | Native-script preparation and scoped pronunciation overrides preserve the caption text. The duration comparison leaves production settings at their existing values. | Same-speaker listener results for the mixed-language scripts and sentence transitions. Automatic Indic transcription, forced alignment and phoneme-level repairs are separate work. |
| Dubbing and delivery | The real app generated and placed an approved Bengali reading against linked picture. The independent scene fixture covered two speakers, overlap, replacement, bed, language selection and multiple subtitle exports. | Consenting speakers and a listener checking picture sync and overlap audibly. |
| Documentation and handoff | The app manual and speech guide were checked against the workspace. The companion patch was applied to the working sibling website as a development guide update based on `e989f7af`. Website TypeScript passed. | Publication and release acceptance remain with the maintainer. |

The packaged browser cases use controlled device and bridge responses. The live Windows harness uses JUCE for the device, selected-WAV decode, protected voice storage, inference, preview, placement, project I/O and video decoding. It supplies only the synthetic fixture path in place of the system file-picker interaction. The qualification used existing weights. The human listening panel, physical removable-drive disconnect and minimum hardware remain **not_asserted**.

## Reproduction

From the frontend directory, run `npm run build`, `npm run test:e2e:types` and `npm test`. From the repository root build Debug with `cmake --build build --config Debug`. For the packaged renderer suite, set `OPENSTUDIO_DUBBING_WEBUI` to the absolute built webui directory. Use Playwright with the Chromium and WebKit projects and the `indic-speech`, `indic-voices` and `dubbing-editor` specs.

Use a new output directory for each native run. Pass `--voice-cloning-regression-headless`, `--speech-regression-headless` or `--media-preview-regression-headless` to the Debug binary with `--report` and a separate JSON destination. `python tools/verify-dubbing-scene.py --output <new-directory>` creates and decodes the independent scene fixture.

Use `tools/run-speech-synthesis-ui-review.ps1 -LiveAudio` for the packaged Windows workspace and the current audio device. For the Indic reference and dubbing flow, pass `-ModelParent` pointing to the parent of `OpenStudio/VoicePacks` and `-ReferenceDirectory` containing the synthetic `reference-hi.wav` and `reference-bn.wav` fixtures. `-MeasureLoad` adds the short 24-track comparison. `-PlaybackBufferSize` requests a temporary period for that comparison and restores the previous audio setup afterward. Use a fresh output folder on the QA drive. The runner opens isolated speech data and WebView2 storage and owns both application processes. Stock WAVs are independently decoded at their source sample rate to compare the same render route before and after recall. The runner also checks the SRT and the decoded movie and WAV against the approved replacement in `audio-analysis.json`.

For the portable UI and worker subset, use `python tools/check_speech_desktop.py <linux-ssh-alias> <mac-ssh-alias>` from an SSH-enabled checkout after building. Omit either host to test one machine. The runner uses a private temporary directory, validates the inputs, runs Chromium on Linux or WebKit on macOS and writes each log under `build/`. It may download test dependencies. It does not transfer the model packs or saved voices. These checks do not establish native JUCE, microphone, protected voice storage or model availability outside Windows.

For the synthetic offline test use `python tools/smoke_indic_speech.py --provider <provider> --pack-root <QA-root> --verify-variation --warm-samples 30 --output <new-directory>` with the existing QA pack. The optional `--installed-root` reads an existing model on a separate drive. Keep the temporary QA reference vault separate from personal references. The repeatability results are in each provider's smoke report.
