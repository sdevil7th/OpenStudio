# OpenStudio mobile interaction design

**Proposed design and acceptance criteria · 27 December 2026.** These are targets for the web Studio, iPhone and iPad Home Screen app, and Android phones and tablets. They do not establish feature availability or a test result. Check the [development log](work-log.md) and [preview limits](../../frontend/web/README.md) for implementation status.

## Start with the music

Open Studio directly into the last safe local workspace. An empty arrangement offers **Record**, **Import audio** and a secondary **Open project**. Returning users should see their music before any community prompts. Keep artist and release tools reachable through the project menu. After the initial installation or offline cache is ready, opening the editor, saving, recovering and exporting must work with no account, paid service or network connection. Request microphone access only after an explicit recording action.

On Android, offer [**Quick recorder**](../../apps/android/README.md) as a separate native capture path. Explain where its files live and provide **Open in Studio** for a finished take. Keep the source recording until the user explicitly removes it. Reopening the recorder must leave the Studio project alone.

Retain the desktop visual hierarchy. A project strip shows the name, save state and export action. Track colors connect the left rail, waveforms and mixer. One ruler and playhead govern the arrangement. Keep a stable bottom transport and open focused controls above it. Use OpenStudio typography, icons, dark panels, blue selections and red recording indicators. Pair color with labels or shapes.

## What the references establish

This review uses publisher documentation and release notes. It does not report hands-on competitor testing or pixel measurements. The older BandLab diagrams illustrate interaction concepts. Current help takes precedence when the instructions differ. No competitor assets are needed.

### BandLab workflow

| Step | Documented behavior | OpenStudio decision |
|---|---|---|
| Create and add | Create → Open Studio leads to a track chooser. Voice, instruments, files and sounds are entry points. The current guide places Add Track near the top left. [First session](https://help.bandlab.com/hc/en-us/articles/115002945153-Getting-Started-with-the-BandLab-Studio) · [Import](https://help.bandlab.com/hc/en-us/articles/900003008403-Importing-Audio-and-MIDI-Files) | Keep direct first-take actions. A persistent **+ Track** by the rail reopens the supported choices. Name each destination and omit unavailable instruments. |
| Record | A second tap on Record ends capture. Monitoring has its own headphone control. BandLab distinguishes alignment of recorded audio from the delay heard through headphones. [Mobile guide](https://blog.bandlab.com/studio-quicktips-mobile/) · [Monitoring](https://help.bandlab.com/hc/en-us/articles/115002945233-Monitoring-your-Recording) · [Latency](https://help.bandlab.com/hc/en-us/articles/58874563630361-Latency-Issues) | Show take destination, elapsed time, input level and an unmistakable Stop action. Prompt for wired headphones before overdubbing. Offer input routing and live monitoring only where the host supports them. |
| Change view | The selected track header opens a focused view. Close or swipe down returns to the arrangement. The lower-left mix control opens channel adjustments. Undo and Redo remain in the transport. [Mobile guide](https://blog.bandlab.com/studio-quicktips-mobile/) · [Timeline design](https://blog.bandlab.com/the-new-bandlab-mix-editor/) | Keep playback and edit history available while inspecting a track. Close returns to the same timeline position. Offer a visible close button for every swipe dismissal. |
| Edit | Selecting a region reveals edge handles. Slice acts at the playhead. A long press on empty space can begin a multi-region selection. Further adjustments use a contextual menu and bottom controls. [Trim](https://help.bandlab.com/hc/en-us/articles/57253754933529-Duplicating-and-Extending-Regions) · [Slice](https://help.bandlab.com/hc/en-us/articles/57252800910745-Slicing-and-Merging-Regions) · [Adjustments](https://help.bandlab.com/hc/en-us/articles/900003878046-Editing-Audio-Regions) | Separate selecting from seeking. Put the most common actions beside the selected clip or just above transport. Preserve explicit trim commands for small clips and assistive input. |
| Mix | Mix View groups level, pan, mute, solo and track actions. A double tap resets level or pan. The master sits below the tracks. [Mix controls](https://blog.bandlab.com/studio-quicktips-mobile/) | Preserve track order and color. Give level a numeric readout and an explicit reset. Show only controls the audio engine can apply and save. |
| Save and deliver | The older guide distinguishes quick save from publishing. Current help separates cloud saving, mixdown from a project version and individual track export from Mix View. [Offline limits](https://help.bandlab.com/hc/en-us/articles/360025765673-Using-BandLab-Offline) · [Downloads](https://help.bandlab.com/hc/en-us/articles/115002959774-Downloading-Mixdowns-and-Tracks) | Autosave locally. Distinguish a listenable WAV, editable archive, desktop return and public release. No export may publish anything implicitly. |

The [App Store listing](https://apps.apple.com/us/app/bandlab-music-maker-beats/id968585775) confirms iPad support. A dedicated BandLab tablet layout could not be verified. The tablet design below is an OpenStudio proposal.

### Other mobile DAWs

| Product | Evidence and decision |
|---|---|
| GarageBand, iPhone and iPad | The phone editor offers precision zoom at a trim edge. The tablet can expand track icons into headers with mixer controls. Offer both edge handles and an explicit header disclosure. [iPhone regions](https://support.apple.com/en-gb/guide/garageband-iphone/chsec12c15d/ios) · [iPad headers](https://support.apple.com/guide/garageband-ipad/use-the-track-headers-chsb34b9a7c/ipados) |
| Logic Pro for iPad | Bottom view controls toggle working areas and a resize handle changes their height. Keep the arrangement visible above a resizable tablet mixer. [Working areas](https://support.apple.com/en-bh/guide/logicpro-ipad/lpip878dfe7e/ipados) |
| FL Studio Mobile | Playlist and mixer share track order. Track menus depend on the selected content. Use one track identity and one set of actions across all views. [Mixer](https://www.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/FL%20Studio%20Mobile_Mixer.htm) · [Playlist](https://ww2.image-line.com/fl-studio-learning/fl-studio-online-manual/html/plugins/FL%20Studio%20Mobile_Playlist.htm) |
| Cubasis 3.9 | Steinberg announced media search, multi-selection and multi-file drag and drop in 3.9. Its general mixer guide describes tablet sizing controls. Keep file picking accessible by touch and offer a compact or expanded tablet mixer. [3.9 announcement](https://forums.steinberg.net/t/cubasis-3-9-tales-terra-pulse-and-much-more-now-available/1048740) · [Mixer](https://download.steinberg.net/downloads_software/Cubasis/Cubasis_3_Web_Help/MIXER.html) |
| n-Track Studio | Single Track View supports fast track switching. Android offers separate listening and session formats for desktop work. Keep the active track named and distinguish audio from editable projects. [iOS manual](https://www.ntrack.com/help/manual.html?platform=ios) · [Android](https://ntrack.com/android-multitrack-studio.php) |
| Ableton Note | Capture keeps a just-played MIDI idea. Apply the speed of that workflow to an explicit Quick recorder shortcut. Never buffer microphone input before consent. [Capture](https://help.ableton.com/hc/en-us/articles/5953167728796-Capture-in-Note) |
| Audio Evolution Mobile | Scroll mode protects against accidental edits. A project overview and pinch help navigate. Make drag safe by default and provide **Fit project** as a visible route back. [Android arranger](https://www.audio-evolution.com/manual/android/html/TheArrangerScreenBeginnerMode.html) |

## Interaction rules and acceptance tests

Choose the layout using the available window space after safe areas, resizing and split screen. A tablet in a narrow window needs the compact layout. A landscape phone still needs enough height for the waveform. Switching layouts must preserve project, history, selection, playhead and transport state.

Measure actions after the workspace is ready, excluding operating system permission dialogs and file pickers. Test each row on both form factors. These numbers are proposed product targets.

| Workflow | Compact phone | Roomy tablet | Pass condition |
|---|---|---|---|
| Launch and add | Empty canvas actions and a 48–60 CSS px rail. Put **+ Track** at its top. | Show channel names with the same add action above them. | Record or open the audio picker in one tap from empty. Add the next take or file in at most two. No authentication or unsolicited microphone prompt. |
| Quick recorder on Android | A project menu shortcut opens the native recorder. | Keep the same shortcut and show take selection alongside capture controls when space permits. | Reach the recorder in at most two taps. Capture requires a separate explicit action. Import one finished take once. Cancel, retry or denied access must preserve the recording and the existing workspace. |
| Record and review | Keep Record, Stop, Play and elapsed time visible above the safe area. | Keep the destination and input meter visible alongside the arrangement. | One tap stops capture. Audition in at most two more. Permission denial creates zero tracks. Double tapping during startup never creates two captures. |
| Navigate | Drag the arrangement to scroll. Tap or scrub the ruler to seek. Pinch around the time beneath the fingers. | Support the same gestures plus pointer and keyboard controls. Show **Fit project** beside zoom. | Ten pans and ten pinches produce zero edits or seeks. Away from scroll limits the pinch anchor drifts at most 2 CSS px. Fit shows the first and last clip in one action. |
| Select and edit | Tap a clip to reveal Trim, Split and More. Drag a selected edge to preview trim. More exposes Move, Duplicate and Delete. | Keep contextual actions beside the larger timeline. Provide the same commands via keyboard. | Selection leaves the playhead unchanged. Split inside a clip takes one tap once selected. Splitting at a boundary creates no empty clip. Trim stays within source bounds. |
| Change view and mix | One tap opens Mix above transport. A track button reveals its controls. Close or swipe down restores the arrangement. | Show volume, mute and solo inline. Resize the lower mixer or collapse it to regain space. | Opening and closing preserves the active clip, playhead and scroll position when stopped. Changing level in either view updates both. No transport restart or duplicate sound. |
| Recover | Show an inline save state and a persistent recovery action on failure. | Keep status in the project strip even with the mixer open. | After a confirmed local save, offline reload restores the same clips and mix. A failed write never shows success. Interruption during capture leaves a recoverable take or an explicit failure. |
| Export | A top-level Export button opens a labeled list with format and privacy details. | Show the same choices and details in one panel. | WAV or ZIP selection takes at most two taps. Cancel leaves the project intact. Reopen the archive offline and compare timing, levels and source offsets. |

### Gesture conflicts and recovery

- A clip tap selects. A drag scrolls until a dedicated edit handle or an explicit Move action owns it. A second finger on the timeline cancels any uncommitted clip edit before zooming. Pointer cancellation, Escape and layout changes must discard the preview safely.
- Commit each drag or fader adjustment as one undoable command. One Undo restores the prior clip boundaries, source offsets, level or mute state. One Redo reapplies it. Selection, scrolling and zoom consume no history entries.
- Keep touch controls at least 44 × 44 CSS px. When two trim handles would overlap, offer zoom and explicit **Trim start** and **Trim end** instead. Never require a hidden gesture. Label icon controls, announce state changes without reading out every clock tick, and restore focus after closing panels.

### Desktop handoff and privacy

Follow the [desktop overdub contract](../../frontend/web/README.md#desktop-overdubs). Explain that the print is a rendered reference mix starting at project time zero. Ask the musician to check alignment. Keep the first track visibly locked. Reject attempts to split, trim, duplicate, move or delete its clips, including via keyboard. Permit listening adjustments without changing the desktop project.

Test a print plus two staggered takes, one trimmed. The editable mobile archive must omit the original desktop descriptor and retain its revision fingerprint. **Return to desktop** must require the same collected project, reject a changed file, preserve original tracks and plug-in state, append the two takes at their exact sample positions and exclude the reference print. Extract into a copy of the collected folder and verify the result on desktop. Cancel or mismatch must leave both projects intact.

Explain that an editable ZIP includes full source audio, including trimmed material. Warn before any deliberate external share. Verify zero network writes during recording, local autosave, recovery and export. Show **Download started** until the host can confirm completion.

## Verification record

Exercise 320, 390 and 430 CSS px phone widths, 768 and 1024 CSS px tablet widths, both orientations and a narrow tablet window. Include a one-second clip, a clip narrower than two touch targets and a project at the supported track and duration limits. Check that no page scroll hides transport, controls avoid device cutouts and a software keyboard leaves form confirmation reachable.

Run browser automation in Chromium and WebKit. Separately test installed iPhone and iPad web apps and Android phones and tablets with touch, headphones, audio interruptions, microphone denial, storage exhaustion and offline restart. Check VoiceOver, TalkBack, reduced motion and external keyboard navigation. Record build, device, dimensions, host, task, action count, result and evidence in the [work log](work-log.md). Mark hardware and listening checks untested until performed. A passing browser test cannot establish audio quality, latency or hardware support.
