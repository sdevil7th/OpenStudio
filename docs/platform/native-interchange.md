# Use desktop plug-ins from a portable session

Private development client `bcb1ecf` · 28 December 2026

**Desktop version matters.** Current desktop `9d99538` omits Audio Units from discovery and refuses to load them. A saved AU descriptor cannot supply sound on that build. Keep a render from a compatible host and the original session. Select a working destination before transferring new clips. The native QA results below are scoped to the tested worktree.

Use this workflow to send portable audio into a desktop effects chain, or editable notes into an instrument prepared on desktop. Native plug-ins run when you open the new project in desktop OpenStudio. A browser, iPhone, iPad or Android device can prepare the transfer without hosting VST3, CLAP, LV2 or third-party editors. The transfer works locally.

## Prepare the sound

1. In a trusted desktop project, create an empty audio track for each chain. Put playback effects in track FX. Input FX act on incoming recording. For an instrument, prepare an empty instrument or MIDI track. Save the plug-in and settings in that project.
2. Disarm the target tracks, turn off their input monitoring and clear hardware MIDI output assignments. Check your existing sends, solo, automation and levels. Leave any existing performances on separate tracks.
3. Use **Collect audio copy** in Project Manager. Keep the entire folder. If you need to hear the existing desktop arrangement on your phone, create the [desktop overdub](../../frontend/web/README.md#desktop-overdubs) from that copy and a matching stereo print starting at zero. For an independent session, the collected project can be a reusable template.

## Map tracks and return

1. In Studio choose **Export → Use desktop plug-ins**. Choose the collected `.osproj`. Studio reads a version 1.2.0 descriptor up to 8 MiB. Review the input, track, instrument and master labels. Names are hints from saved fields. The device cannot check whether a vendor plug-in is installed on your computer.
2. Each portable track starts at **Skip this track**. Choose **Audio** to transfer the current sources or **Notes** for a compatible pattern track. Choose each empty destination once. The locked monitoring print is excluded. An overdub requires the exact original project revision.
3. Choose **Export mapped tracks · ZIP**. Keep the ZIP private. It contains the entire desktop descriptor, including its existing state and references, plus the selected audio sources, even outside visible trims. Existing desktop audio, sample banks, plug-in binaries and licenses stay with the desktop setup.
4. Duplicate the original collected folder. Extract **inside the duplicate**. Leave the new `OpenStudio-transfer-…osproj` file beside both the original media and the matching `transfer-…` folder, if one exists. A notes-only return needs no added audio. Open the newly named descriptor, verify sources and plug-ins, then audition at low level. The original files and the Studio project have not been edited.

| Choice | Material sent | Existing desktop behavior |
|---|---|---|
| Audio | Clip name, source, start, duration, offset, mute, gain and fades. A printed rack or printed instrument stays audio. | The destination's fader, pan, routing, plug-ins and master remain in effect. A printed effect can be applied twice if the same effect is active on desktop. |
| Notes | Trimmed note pairs, velocities, clip mute, expression and pitch bend. Held notes at the left edge restart at the cut. Releases are clamped at the right edge. | The destination chooses the instrument. Studio keeps its original pattern. Matching a portable patch, sample library, MIDI channel, playing technique or bend range is outside this transfer. |

Clip times transfer in seconds. The desktop tempo map governs the grid. An audio source with MIDI on the same track, a printed pattern, a pattern with per-note MPE or a silent trimmed pattern does not qualify for Notes. Choose **Session notes · MIDI** for MPE, or **Audio** to keep a print. For the portable mixer sound choose **Stereo mix · WAV**. To add new tracks alongside the original arrangement, keep using **Return to desktop · ZIP**. Keep an editable project ZIP for the portable version.

## Validation

The [exporter](../../frontend/web/archive.ts) rereads the project and checks its fingerprint immediately before preparing the copy. The [mapping code](../../frontend/web/nativeTemplate.ts) inserts serialized clip lists at the selected empty arrays. It never evaluates native state, follows embedded paths, or reserializes unrelated project numbers. Ambiguous track fields, repeated destinations, ID collisions and incompatible tracks stop export. These checks do not establish that an unknown native project is safe to run. Only use trusted projects.

[Interchange tests](../../frontend/web/nativeTemplate.test.ts) pass the result to the desktop project validator and check an opaque 64-bit value, operator-selected destinations, expression, timing, unsafe mappings and file changes. [Browser coverage](../../frontend/web/e2e/record.spec.ts) checks a phone-width export. The [native return test](roundtrip-checkpoint.md#native-plug-in-return) also reopened AmpliTube 5.12.0 VST3 through the desktop engine after exports from three browser engines. The [instrument return tests](instrument-sync-checkpoint.md#desktop-instruments-and-effects) additionally checked OpenStudio synth, piano and drums, DLSMusicDevice and AUSampler through AUHipass followed by AULowpass. Both plug-ins and editable instrument state remain on desktop. Physical interfaces, the full desktop window, other plug-ins and listening quality require independent checks.
