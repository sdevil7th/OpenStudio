# TTS and dubbing implementation plan

November 26–27, 2026. Implementation and verification record for the development checkout based on `e989f7af`. The findings and implementation order below describe the original review.

**December 12 reconciliation.** Steps 1–6 below are implemented in the development tree. The current [Speech & Voices checks](speech-workspace-validation.md#replacement-and-selected-language-delivery) cover the new workspace, two approved readings, placement replacement, Undo and Redo, fresh-process recall and selected-language export. The three-minute fixture independently checks source isolation, overlaps and subtitles. For step 7, listening with permitted human references, measured physical A/V sync and external-engine comparisons remain separate. See the [priorities and acceptance criteria](audio-and-speech-qualification.md). The historical counts below describe their own builds.

## Development checkout results

Dialogue & Dubbing now retains multiple readings per line, links reviewed translations to their source revisions, resolves casting per language or per line, and replaces a managed timeline clip through Undo. Video & Export can render approved placements for one language with an optional dedicated music-and-effects bed. Subtitle choices include separate language files. Scene generation pages its history and checks retained takes and completed requests against the current script and generation controls. Speech & Voices also supports editable, lockable narration paragraphs and measured insertion at the playhead.

| Verification | Result |
| --- | --- |
| Three-minute two-speaker scene | Independent decoding recovered 8,640,000 mono samples from each of the movie and WAV at 48 kHz. Both overlapping target voices and the declared bed landed in their expected windows. Superseded, other-language and camera signals stayed below the fixture threshold. Verified 900 picture frames, both requested SRT files, the native placement identity check and temporary preview release. |
| Local stock speech | 95 native checks passed. Microsoft David generated two natural readings and one timing fit for each of 50 cues. Ten history pages returned 150 distinct requests. Collection copied all 150 recordings and native recall verified every SHA-256. |
| UI and project recall | Chromium exercised the packaged UI at 480 and 800 px, including the picture draft controls and long file and line labels, and reopened the collected 50-cue project with a simulated bridge. A separate test drove the packaged Windows WebView2 editor through the real JUCE bridge. It generated two stock readings, approved and placed the first, replaced it with the second, exercised Undo/Redo, saved, reopened in a fresh process and exported the selected language. Independent decoding of the 12-second MKV and WAV located the approved reading at its timeline position with matching duration and surrounding silence. The movie contained 60 frames and the subtitle file contained the expected line and timecodes. |
| Picture dialogue drafts | The Windows WebView2 editor transcribed overlapping English lines from two prepared microphone channels, displayed them for correction, split and merged a line, assigned both speakers and imported both cues in one undoable edit. Repeating the edit with Redo restored the cue IDs. In a separate 40-second mixed-audio worker check, timestamped segments covered speech through the end of the requested window. The multilingual worker also produced timed drafts for two hash-verified Google FLEURS development recordings. The Spanish text matched the reference. The German result required a spelling correction. Silent input returned zero rows and identical microphone channels were rejected. |
| Frontend regression | All 4,238 tests passed across 335 suites. Coverage includes tab-local draft ownership, interrupted imports, source identity, cue filters, old generated readings, timing extensions and Undo/Redo. |
| Listening and external engines | Pronunciation, likeness, naturalness, physical A/V sync and time to human approval remain unassessed. No ElevenLabs account credential or installed OmniVoice runtime/weights were available for the matched trials. |

### Cue editor follow-up

The cue sheet can combine text search with six workflow filters. An approved reading that fits its slot clears the cue-level overrun warning, and each alternative keeps its own duration. The placement summary names the reading currently on the track and the one approved for delivery. Returning from a timing warning can take the editor to the script or the original reading’s delivery controls. An overlong reading can extend its cue and be retained in one undoable edit.

Picture draft text, times, speakers and selected line stay with the open project tab when switching editors or tabs. Closing a project with unimported lines prompts before discarding them. Import writes the cues into the project document. The review remains available for copying if the picture disappears, and committing a draft checks its original and prepared media again.

The keyboard test opened Dialogue & Dubbing from the command palette, generated and auditioned a reading, approved it, placed it, generated a different reading and replaced the original clip. At 480 px the test rewrote the script and used one Tab to save and return to generation. At 800 px it changed delivery settings. Both widths exercised the project’s Undo and Redo shortcuts. Text-field Undo restored the edited text while leaving the placement intact. Chromium used a simulated speech bridge for these keyboard runs. The 50-cue layout check verified that long text and status labels stayed inside each row at 480, 800 and 1280 px.

The separate Windows WebView2 test used the native bridge. It recovered the draft’s selected line, corrected text, speaker and adjusted times after switching editors and after importing the same movie in a second project tab. The second tab started without a draft. Independent checks read recovery snapshots for both tabs and decoded the approved reading from the exported movie and WAV. All 38 native project-save, recovery and atomic-write checks passed. The broader native runtime suite passed 501 of 506 checks. Three recording checks and two AI-cancellation checks also failed on the previously built November 16 binary under the same conditions.

### Measured local baseline

On Windows 11 with an AMD Ryzen 9 7900X, the stock voice produced the fixture phrase “Open Studio speech check. One, two, three.” in 312 ms on its first generation after catalog discovery and 149 ms on the following request. These are single measurements to a verified playable file. The 50-cue scene took 18.51 seconds including generation, fitting, collection and hash checks. The collected project metadata occupied 390,496 bytes. Native collection took 298 ms and metadata recall took 50 ms before verification of audio hashes. Peak working set for the full headless process was 53.2 MiB. For four-second slots, the natural readings at rate 1 had a median absolute duration error of 455 ms. The fitted files matched the target duration to the sample. Listening remains a separate result.

To reproduce both fixtures, build Debug, then run `python tools/benchmark-local-dubbing.py --output <new-directory>` and `python tools/verify-dubbing-scene.py --output <another-new-directory>`. The former writes the machine measurements and the collected session. The latter writes the movie package and independent decode results. On Windows, run `python tools/verify-dubbing-webview.py --spotting --output <new-directory>` for the packaged desktop workflow. The spotting phase requires the installed local English transcription model. It writes separate edit, recall, spotting and independent audio reports alongside the actual export. From `frontend`, run `npm run test:e2e -- dubbing-editor --project=chromium`. Set `OPENSTUDIO_DUBBING_WEBUI` to the built webui directory for a server-free run and `OPENSTUDIO_DUBBING_SCENE_PROJECT` to the collected project to exercise recall.

For a matched provider trial, use the latency phrase above and “Scene line 1. Meet Mira at the station.” with a four-second target. Record the voice, engine/model version, time to the first playable file, repeated request time, measured duration, number of regenerated readings and a fluent listener’s approval. The installed stock catalog had English US and English India voices. The pinned M2M100 translation vocabulary contains Hindi and Bengali. Neither language has a corresponding installed stock voice on this machine, a pinned local clone language, or a word-alignment backend in this checkout. Translated text and recorded takes can still be edited manually.

ElevenLabs documents source and target revisions and stale output after edits. OmniVoice documents an explicit duration parameter for generation. OpenStudio currently measures natural speech and offers a bounded offline timing fit. Published OmniVoice weights carry CC-BY-NC terms. Provider audio comparison and distribution decisions remain open. [ElevenLabs revisions](https://elevenlabs.io/docs/eleven-api/guides/how-to/dubbing/refine-and-regenerate) · [OmniVoice generation parameters](https://github.com/k2-fsa/OmniVoice/blob/master/docs/generation-parameters.md) · [OmniVoice weights](https://huggingface.co/k2-fsa/OmniVoice)

### Verify the synthetic scene on macOS and Linux

Use the executable inside the Mac app bundle or the native Linux executable.
Point `--ffmpeg` to the program itself and keep FFprobe beside it or on
`PATH`. With no override, the verifier searches the bundled Windows runtime
or uses `PATH` on macOS and Linux. Choose a new output directory for each run.

```sh
python3 tools/verify-dubbing-scene.py --app "$APP" --ffmpeg "$FFMPEG" --output "$OUTPUT"
```

For macOS, `APP` ends in `OpenStudio.app/Contents/MacOS/OpenStudio`.
`native.json` records the replacement, preview cleanup and delivery result.
`decoded.json` includes independent FFprobe stream measurements and the
decoded WAV and movie sample counts. Keep Python assertions enabled.

On 21 December 2026, the clean Mac Release executable at
[`ae189d4`](https://github.com/sdevil7th/OpenStudio/commit/ae189d47d7fe6dbfbd12f38bdadd7f9e9568b625)
passed with FFmpeg and FFprobe 9.1 using both an explicit path containing
spaces and automatic discovery. Both movie streams started at zero. The
180-second movie had 900 frames at 5 fps and stereo audio at 48 kHz.
Independent mono decoding recovered 8,640,000 samples from each file.
Both subtitle files, the overlaps and the excluded signals passed their
checks. Speech quality and physical playback sync remain unassessed.

## Findings checked against the checkout

| Workflow | Current behavior | Implementation consequence |
| --- | --- | --- |
| Keep two readings | Adopting the first result can update the dialogue cue's `voiceId`. The second result from the same saved cue compares its captured `voiceId` against that updated value and fails. | Distinguish a cue's authored inputs, the engine voice used to generate a result, and the vocal source chosen for playback. [Adoption](../frontend/src/services/speechSynthesis.ts) · [Approval](../frontend/src/utils/dialogue.ts) |
| Change an approved take | `acceptDialogueTake` edits the production document. Every `insertVocalCue` call creates a new clip ID. Placing two approved takes in succession on one track leaves both clips at the cue start. | Keep approval and placement explicit. Give each managed placement an identity and an undoable replacement path. [Dialogue](../frontend/src/services/dialogue.ts) · [Timeline insertion](../frontend/src/services/productionWorkflows.ts) |
| Deliver a translation | A reviewed translation receives its own cue ID, loses the source character assignment and stores its relationship in editable notes. The dialogue SRT uses every speech cue. The video SRT uses every cue intersecting the range, including lyrics. The native video package writes one SRT and renders the master mix. | Fix both subtitle entry points. Selecting a language for the audio requires native render routing as well as caption filtering. [Translation](../frontend/src/services/dubbingPreparation.ts) · [Dialogue export](../frontend/src/components/DialoguePanel.tsx) · [Export planner](../frontend/src/utils/videoExport.ts) · [Native package](../Source/VideoExport.inc) |
| Retain a scene's takes | A project accepts 128 distinct vocal sources, shared across characters, recordings and generated alternatives. Generation and fit each check a 64-request project history limit. A batch admits up to 16 cues. | Treat retained sources, request history, and active work as different resources. Changing one constant leaves other admission paths and readers in place. [Project document](../frontend/src/utils/productionDocument.ts) · [Generation](../Source/LocalSpeech.cpp) · [Fit](../Source/LocalSpeechFit.inc) · [Batch](../Source/LocalSpeechBatch.inc) |

Two other details affect the design. Each character has one saved voice binding, and the resolver requires compatibility with both the character's language and the cue's language. A translated character needs casting per target language. Batch resume also compares the *whole* cue, binding and project dictionary. Adding a review note or editing a dictionary entry that the cue never uses can invalidate pending work. [Character voice resolver](../frontend/src/services/characterVoice.ts) · [Batch validation](../frontend/src/services/dubbingPreparation.ts)

## Implementation order

### 1. Keep every valid alternative

Start with the existing dialogue model. In `adoptSpeechResult`, match a dialogue result to the captured project, cue ID, text, timing and available character/language assignment. Attaching another reading must leave the approved take intact. Preserve the existing source-assignment check on plain cues, where adoption directly assigns the playback source. Legacy request journals can lack assignment metadata. Keep their existing identity and only validate fields they actually captured.

Add persistent regressions for generating A and B before adopting either, adopting in both orders, repeating adoption, and fitting a result before adopting its original. Check that a real script, timing, character or language change still prevents attaching the result to the wrong cue. Exercise native JSON timing precision, Undo/Redo, project-tab changes, save/reopen and collection. This fix can land independently.

### 2. Link translations to source lines and cast characters per language

Keep each language variant as an ordinary speech cue with its existing ID. Recording, alignment, generated provenance, drafts and takes already address that ID. Add a structured link from a translation to its root source cue and the source revision reviewed by the editor. Store the target locale, translation provenance and review state explicitly. Support several draft translations for a locale and one chosen version for delivery. Display source text and translation together. A source edit flags dependent translations for review and retains their text and audio.

Give a character a binding per target locale, with an explicit per-line override. Preserve the source character on translation creation. Offer the existing binding as the default for its compatible language and show the actual installed or protected voice that will be used. Carry a target's own timing where an editor has adjusted it.

Update the production-document reader/writer, project validation, tab restore and relinking. Read v1 documents with their original cue, take and media IDs. Use a versioned production-document format when writing relationships that an older reader would discard. Prior translations and timeline clips remain independent until the editor explicitly links them. Notes and matching timestamps can suggest candidates, but overlapping speakers can legitimately share an interval. Test legacy recall, link/unlink Undo, source deletion with dependent variants, duplicate target choices, and archive/reopen with a missing machine-local voice reference. [Document parser](../frontend/src/utils/productionDocument.ts) · [Project validation](../frontend/src/utils/projectValidation.ts) · [Media relinking](../frontend/src/utils/projectMedia.ts)

### 3. Place and replace a take on the timeline

Add a managed placement to `AudioClip` keyed by the variant cue ID and carrying the placed take ID and the last placed source window and timeline bounds. Find the current clip by stable ID across tracks. Offer **Place on timeline**, **Replace placed take**, and **Insert independent copy**. A second Place for the same take should select the existing clip. A change of approval should show which take is still on the timeline.

Perform replacement inside `runClipGraphTransaction`. Reuse the named-clip publication and prepared-reader machinery. The existing native pitch source swap preserves timeline geometry. A dub replacement must safely update file, source offset, start and duration together, including when the second reading is shorter. Check the expected old publication before committing, preserve compatible gain, pan and fades, and publish frontend state only after native success. One Undo restores the exact earlier clip and take window. Keep reader preparation outside the audio callback.

Define ordinary timeline edits in the same change. A track move retains identity. A manual trim or move in time requires review before replacing edited geometry. A copy is independent. A split leaves independently editable pieces and clears managed ownership in the same undoable edit. Deletion makes the cue available for placement again. Preserve edits that require an explicit detach, including comped or source-processed clips. Test retries, a native rejection, tab switches mid-operation, save/reopen, and exactly one audible placement using distinct source signals. [Placement command](../frontend/src/services/productionWorkflows.ts) · [Clip graph](../frontend/src/store/actions/clipBackendSync.ts) · [Native source publication](../Source/PlaybackEngine.cpp)

### 4. Deliver the selected language

Ship scoped captions first. Use one projection for standalone dialogue SRT and packaged sidecars. Select the target locale and chosen script revision, retain simultaneous lines from different characters in deterministic order, and preserve the exporter's range clipping and rebasing. Support captions-only work without requiring a synthesized take. Keep lyrics an explicit export choice. Extend the native package contract and delivery report to name each selected sidecar while retaining the current single-sidecar path for existing requests.

Then add a **Target-language dub** delivery mode alongside the existing arrangement mix. Build an immutable render plan from placed approved takes, their expected publication identities, the editor's selected music-and-effects bed, and any additional declared program material. Show missing or stale placements before final delivery. Offer an explicit partial preview. Make the role of linked camera audio visible because it can already contain the original dialogue.

Extend the production render callback to carry included clip IDs. The `sessionInterchange` bridge currently passes an empty list to `AudioEngine::renderProject`. Reuse the existing `selected_items_master` snapshot/filter logic where it supports the route. Verify *every* requested clip and its current source window. Account explicitly for buses, sends, sidechains, master FX, MIDI beds and optional stems. Start with a supplied audio bed and advertise additional routing combinations as their decoded fixtures pass. Use the same selection for audition modes **Original**, **Dub only** and **Full mix** without rewriting live mute or solo state. [Native bridge](../Source/MainComponent.cpp)

**Exit check.** Export a scene containing two target languages, two overlapping speakers, a lyric, source dialogue and a distinct bed. Independently decode the movie and mix WAV. Check the selected takes, absence of superseded and other-language signals, bed level, range, each SRT and manifest. Repeat after Undo/Redo, reopening, cancellation and an edit during export. [Video export service](../frontend/src/services/videoExport.ts) · [Render callback](../Source/ProductionTools.h) · [Offline mix](../Source/AudioEngine.cpp) · [Existing delivery fixture](../tools/actual-video-dub-delivery.mjs)

### 5. Scale history and generate changed lines

Keep retained take metadata portable in the project and recovery journals local. Page native history by project and cue with a stable cursor. Return summaries for browsing and verify the full result on inspection or adoption. Read existing job folders and batch journals. Use a rebuildable on-disk index with atomic updates so an interrupted write cannot lose a published take. Update synthesis, fitting, the frontend history parser, design and stereo-microphone source admission together. Check the cost of whole-document cloning in `editProductionDocument` and move frequent take edits to smaller undo commands where profiling shows a problem.

Build the input comparison for a pending cue from the actual spoken text, effective pronunciation substitutions, language, cast voice/reference revision, delivery controls and relevant timing. Approval, placement, review notes and unrelated dictionary entries have separate lifecycles. Show **Generate changed cues** with an itemized queue. Reuse the existing sequential worker, cancellation, recovery and warm clone-prompt reuse. Schedule larger selections in resumable groups with persistent progress and explicit retry of failed items. A protected-reference or permission change always triggers revalidation.

**Exit check.** On 50 cues, retain two generations and a fit for each. Scroll and page history, cancel during a group, restart, resume, adopt and collect all 150 assets. Changing one line queues one line. Changing a cast binding queues only affected lines. Editing a review note queues none. Check peak memory, project size and save/reopen time against the same fixture before choosing new storage limits. [Request history](../Source/LocalSpeech.cpp) · [Batch journals](../Source/LocalSpeechBatch.inc) · [Batch preparation](../frontend/src/services/dubbingPreparation.ts)

### 6. Build the cue-centered editor and quick narration entry

Keep the existing menu and Command Palette entry points. In **Dialogue & Dubbing**, keep the searchable cue sheet and place the picture, transport, source/target text, actor, inline take playback and measured timing within reach of the selected line. Put **Record**, **Generate**, **Approve** and **Place/replace** beside the takes. Keep casting, dictionary management and model setup accessible from that context. Reuse the current draft store, recording ownership, audition controller, word-timing editor and narrow-layout cue switcher.

Derive **Missing voice**, **Needs translation review**, **Needs generation**, **Ready to review**, **Too long** and **Timeline out of date** from their respective records. Show target-language translation, speech and alignment availability independently. Add speaker-aware CSV import with a preview for speaker, times, source and target text alongside the existing SRT importer. Show **Natural timing** and **Fit to cue** with measured overrun and the existing permitted stretch range. Expose rewrite, alternate delivery and cue extension for lines outside that range.

In **Speech & Voices**, add a direct path from pasted text to voice, preview and **Insert at playhead**. Give standalone generation its own request shape and source history so preview works without manufacturing a timed cue. On insertion, capture the destination and playhead, create a clip using measured duration and publish it through one undoable command. For longer scripts, make paragraph readings independently regenerable and lockable. Test keyboard-only review, the existing 480/800 px layouts, focus after regeneration, unsaved drafts across tabs and project changes during synthesis. [Speech panel](../frontend/src/components/SpeechSynthesisPanel.tsx) · [Dialogue panel](../frontend/src/components/DialoguePanel.tsx) · [Draft handling](../frontend/src/services/cueDrafts.ts)

### 7. Qualify a scene and compare engines

Use a 3–5 minute scene with two speakers, overlapping dialogue, a proper name, silence, a tight cue, and a supplied music-and-effects bed. Use deterministic fixtures to verify timing, replacement, routing and package contents. Have a fluent reviewer audition the exact takes for pronunciation, delivery, word loss, likeness where applicable, and stretch artifacts. Record physical picture/audio sync separately.

Compare the current local voices, ElevenLabs and OmniVoice on the same permitted script, references and cue timings. Measure cold/warm time to playable audio, time to an approved take, retries, target-duration error and resource use on named hardware. Start with a language supported by every engine tested. Record Hindi and Bengali as separate capability checks for translation, generation and alignment, including unavailable combinations. Use approved material and an authorized account for any external generation.

The current Qwen worker uses a fixed seed. An unchanged retry should not be presented as a new performance style. Compare actual control changes or different providers. Evaluate OmniVoice's model-level duration control against measured produced samples and compare its expressive controls only in supported languages. The published OmniVoice weights carry CC BY-NC terms. A shipping decision requires suitable rights for the intended distribution and use. The scene benchmark can proceed independently of a distribution decision. [Local worker](../tools/voice_clone.py) · [OmniVoice model card](https://huggingface.co/k2-fsa/OmniVoice) · [Generation parameters](https://github.com/k2-fsa/OmniVoice/blob/master/docs/generation-parameters.md) · [ElevenLabs revision workflow](https://elevenlabs.io/docs/eleven-api/guides/how-to/dubbing/refine-and-regenerate)

**Draft cues from picture** is implemented for a 0.25 to 300 second range of linked picture audio. Isolated left/right microphones provide editable channel labels and can yield overlapping turns. Mixed audio starts with unassigned speakers. The editor provides picture and transport review, text and timing adjustments, playhead split, same-speaker merge and a single undoable import. Drafting uses the installed local recognizer independently of protected voice-reference transcription and take word alignment. SRT, CSV and manual spotting remain available.

## Milestones and verification

- **Merge step 1 first** with before/after regression cases. Steps 2 and 3 can then proceed independently if they share the stable variant cue ID. The caption change in step 4 needs step 2. Target-language audio delivery needs both steps 2 and 3.
- **Use one short scene for the first end-to-end milestone.** Exercise A/B review, approval, replacement, archive/reopen and target-language video delivery through the desktop UI. Decode the delivered result before broadening the editor.
- **Land history capacity before offering whole-scene generation.** Move the UI onto the verified operations incrementally. Quick narration can proceed independently once request provenance and insertion semantics are established.
- **Carry the baseline into each change.** Four targeted frontend reproductions confirmed the current behaviors. The 12 existing focused frontend suites passed 177 tests on this checkout. The earlier headless native stock-speech run passed 89 checks. Future passes should include source and native tests, packaged UI, independent delivery decoding, and distinct listening results. Update the app manual and corresponding website guides when each public workflow changes.
