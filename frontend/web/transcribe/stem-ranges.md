# Separate part of a clip

Select an editable clip and open **Audio to notes & stems**. In **Stem selection**, set the start and end in seconds from the start of the visible clip. The timeline readout shows the absolute placement and frame count. **Use loop or punch overlap** selects only the portion of the active range inside this clip. **Whole clip** resets both times. The stem selection also limits note-range separation. The separate **Detect notes locally** command uses the selected clip.

- **Current rack print** uses the selected processed sound. **Original before rack** uses the original source behind the rack, including its earlier trims. The selector appears for clips with an editable rack. Separation excludes clip gain, fades and track effects. Leave the same source and times selected when importing a result.
- **Separate harmonic & percussive** and [**Separate by note range · Basic Pitch**](README.md#separate-a-note-range-locally) run locally. The optional desktop workflow uses installed, authorized BS-RoFormer SW or Meta DeFormer S or M weights. For DeFormer, open **Desktop helper & optional model** and confirm noncommercial use. The editor requires this acknowledgement for DeFormer submission and import. See [desktop setup and licensing](../../../tools/platform/stem-handoff.md).
- Use a range of up to three minutes, subject to available space and track count. This allows a short excerpt from a longer recording. Studio leaves the arrangement unchanged until you choose **Add selected tracks**.

## One paired desktop job

Open **Pair a desktop for one encrypted job**. Choose the model to see its desktop command. On a trusted desktop, use private local folders and the installed model files. Enter the returned one-time code in the editor and verify its model. Approve only the intended selection. Save the request and transfer it to the desktop exchange folder with the original filename. Approve the matching job on the desktop. Return the encrypted reply to **Open encrypted reply**. Keep the code separate from the files.

Changing the selected source or frame range clears the code and transmission approval. This does not recall a file already transferred. **Cancel job** stops active preparation or review on this device. Stop the desktop helper separately before delivery. After use, close the panel and remove transferred files from both ends. If using **Save selection · WAV** instead, the WAV and the returned .osstems file both contain unencrypted audio.

## Review and placement

Preview the chosen input, one part or **Selected parts together**. Each audition covers the same interval of up to eight seconds before track mixing. Stereo and mono parts share a reduced preview output. The level can vary with the preview peak. **Add selected tracks** inserts only checked parts at the original timeline position. They inherit the clip's fades and gain, and use separate tracks outside any alternate-take group.

**Mute original selection** leaves audio outside a partial selection intact. Studio splits the source at the requested boundaries and mutes only the middle slice. Original rack settings, source offsets and fade timing stay attached. For a whole clip, the existing muted-track workflow applies. Clear the checkbox to leave the original unchanged. One Undo reverses the entire import.

## Development log

28 December 2026 · Added source and range selection, dry rack offsets, model-specific desktop examples, approval reset, combined audition and range-only muting. Existing request, result and archive formats are unchanged. The first Chromium reload check raced asynchronous Redo. It now waits for the saved track state before reloading.

Evidence on the external SSD in Developer/Builds/OpenStudio/platform-qa/priority-commands includes the isolated Vite build, 13 unit tests and 12 Chromium, Firefox and WebKit checks. These cover exact PCM excerpts, source and model mismatch rejection, noncommercial acknowledgement, cancellation, synthetic BS-RoFormer SW and DeFormer M reply handling, local separation, placement, archive recall and Undo/Redo. No model inference, physical device transfer or subjective listening was evaluated. No model was downloaded, and no service was deployed.
