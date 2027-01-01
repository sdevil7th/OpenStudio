# OpenStudio User Manual

Comprehensive reference for the current source checkout. Published installers
may contain fewer features; consult the [release notes](releases/) for
your application version. The signed updater and macOS/Linux replacement flow
below are implemented in this checkout but still need a new application release.

---

## Table of Contents

1. [Getting Started](#1-getting-started)
2. [Interface Overview](#2-interface-overview)
3. [Working with Tracks](#3-working-with-tracks)
4. [Recording Audio](#4-recording-audio)
5. [Recording MIDI](#5-recording-midi)
6. [Editing](#6-editing)
7. [MIDI Editing](#7-midi-editing)
8. [Mixing](#8-mixing)
9. [Effects](#9-effects)
10. [Automation](#10-automation)
11. [Markers and Regions](#11-markers-and-regions)
12. [Rendering and Exporting](#12-rendering-and-exporting)
13. [Project Management](#13-project-management)
14. [Scripting](#14-scripting)
15. [Customization](#15-customization)
16. [Keyboard Shortcuts](#16-keyboard-shortcuts)
17. [Troubleshooting](#17-troubleshooting)
18. [AI Music and Assisted Audio](#18-ai-music-and-assisted-audio)
19. [In-app updates](#in-app-updates)
20. [File formats and upgrade compatibility](#file-formats-and-upgrade-compatibility)
21. [Project editors](#21-project-editors-development)

---

> **Shortcut notation:** Inline shortcuts in this manual show the OpenStudio
> default keyboard and mouse profiles. The active profile, operating system,
> editor scope, and custom overrides can change them. **Help > Keyboard,
> Mouse & Trackpad** is authoritative for keys and selected base profiles; the
> fine-grained mouse-gesture overrides are shown in **Preferences > Mouse**.

## 1. Getting Started

### 1.1 System Requirements

OpenStudio is a desktop DAW built with a JUCE C++ audio backend and a React/TypeScript frontend rendered through an embedded web UI.

**Minimum requirements:**

- Windows 10 or later (64-bit), a supported macOS release, or an x86-64 Linux
  desktop with GTK 3 and WebKitGTK 4.1 (2.40 or later); use the package built
  and qualified for your distribution/version
- WebView2 Runtime on Windows (typically pre-installed on Windows 10/11)
- Audio interface with ASIO, WASAPI, or DirectSound drivers on Windows
- 4 GB RAM (8 GB or more recommended)
- Multi-core processor

**Supported audio driver types:**

| Driver Type   | Description                                      |
|---------------|--------------------------------------------------|
| ASIO          | Low-latency professional audio drivers           |
| WASAPI        | Windows Audio Session API (built-in)             |
| DirectSound   | Legacy Windows audio (higher latency)            |

### 1.2 Installation

OpenStudio production releases are distributed as platform-specific install packages.

1. Download the Windows installer, macOS package, or Linux package qualified for your distribution from the official download page.
2. Run the installer and complete the setup steps for your platform.
3. Launch OpenStudio from the Start menu, Applications folder, or desktop shortcut.

**Windows:** run the installer and follow the wizard. If you are using the unsigned zero-cost release path, Windows SmartScreen may warn before first launch.

Install updates in place; uninstalling first is unnecessary. Windows uninstall
removes OpenStudio's user-scoped settings, optional AI runtime/model files and
caches, while retaining project folders outside AppData. Interactive uninstall
asks for confirmation. In this source checkout, an explicit unattended uninstall
using `/VERYSILENT /SUPPRESSMSGBOXES` completes without that dialog. Suppressed
installer validation failures return a nonzero result; use the installer log to
diagnose missing payloads, prerequisites or failed startup checks.

If startup reports that the embedded browser is unavailable, **Repair Dependencies** waits for the bundled prerequisite installers and checks browser availability again. If it still fails, open the startup log from the recovery screen and include its WebView2 error details when reporting the problem.

**macOS:** OpenStudio v1 ships as an unsigned DMG. Drag `OpenStudio.app` to `Applications`. If macOS blocks launch, right-click the app, choose **Open**, and if needed allow it under **System Settings > Privacy & Security**.

**Linux native packages:** Ubuntu, Debian and Mint use `.deb`; Fedora uses
`.rpm` when a qualified package is supplied. The public v0.1.05 release includes
an Ubuntu 22.04 amd64 DEB and an AppImage, with no RPM asset. Use the package
qualified for your distribution/version; DEB is not an Arch-native installer.
Open the matching package
with the desktop software installer, approve normal administrator authentication,
then launch **OpenStudio** from the application menu. The package manager installs
runtime dependencies, including FFmpeg and credential-storage tools. Development
headers are not required. Native-package updates use the matching package again;
**Help > Check for Updates...** links to the download page. Do not run the app as root.

**Linux AppImage:** when using the portable download, mark it executable and
launch the AppImage file itself. Copying only its internal `OpenStudio`
executable leaves out the `webui`, effects and script assets it needs to start.
FFmpeg-backed operations use an optional system `ffmpeg` on `PATH`; the AppImage
does not bundle an arbitrary host FFmpeg binary. AppImage availability does not
establish compatibility with every distribution. See the
[package qualification evidence](linux-installation-and-qualification-plan.md#published-package-recheck-2026-10-22-issue-23).

**Development Snap candidate:** Ubuntu App Center delivery is being prepared and
is not a published channel yet. Snap candidates show **Open Snap Store** in
**Help > Check for Updates...** and use the Store's update process instead of an
AppImage replacement. OpenStudio Support has its own launcher and stays inactive
until opened. See [Snap release readiness](snap-store-release.md) for qualification
and account prerequisites.

If double-clicking a `.deb` opens **Archive Manager**, close that window; do not
extract the package. In Files, right-click the downloaded `.deb`, choose **Open
With Other Application**, select **Software Install**, then click **Select**.
Click **Install** and authenticate when prompted. To make future double-clicks
use the installer, open the file's **Properties > Open With**, select **Software
Install**, and choose **Set as default**. Labels vary by desktop; Debian may call
the application **Software**, and Mint uses **Package Installer**. If no package
installer appears, it must first be installed through the distribution's software
center. This one-time desktop setup is part of the supported installation guidance.

To upgrade, open the newer matching package and complete its Install/Upgrade
action; uninstalling first is unnecessary. To remove OpenStudio, find it under
the software center's installed applications and choose **Uninstall** or the
trash button. On Debian/Ubuntu/Mint, `sudo apt remove openstudio` is an alternative;
this removes the application rather than projects saved in your home directory.

Qualification is in progress. Earlier revision 5 passed installed native checks in
Ubuntu 22.04, Debian 13, Fedora 44 and a Mint 22.3 live session, with the exact
desktop and lifecycle limits recorded in the
[Linux installation and qualification plan](linux-installation-and-qualification-plan.md).
Those are historical checkpoints. The integrated PR 26 source and current test
scope are recorded in the [October 7 qualification report](linux-pr26-qualification.md).

OpenStudio also includes automatic update checks. Open **Help > Check for
Updates...** to check immediately and choose when to download/install. See
[in-app updates](#in-app-updates) for platform requirements and older-client migration.

Stem separation uses an optional model. In the development checkout, choose **AI** at the top right, then **Stem separation → BS-RoFormer SW**. You can also choose **Open AI Tools Setup** from Stem Separation. The same window opens with BS-RoFormer SW selected.

On first launch, OpenStudio will:
- Create default configuration files in the application data directory.
- Scan for available audio devices and drivers.
- Present the default project with an empty timeline.

### 1.3 First Launch and Audio Setup

When you first open OpenStudio, you should configure your audio settings:

1. Open the Audio Settings dialog:
   - Go to **View > Audio Settings...** in the menu bar, or
   - Click the **gear icon** in the Main Toolbar.
2. Select your preferred **Audio System**. On Windows choose ASIO if your interface supports it. On Linux choose ALSA for direct access or JACK for a running JACK server or PipeWire with JACK compatibility.
3. If using ASIO, select your **ASIO Driver** from the dropdown.
4. For other audio systems, select your **Input Device** and **Output Device**.
5. Choose a **Sample Rate** (44100 Hz or 48000 Hz are standard).
6. Set a **Buffer Size** (lower values reduce latency but increase CPU load; 256 or 512 samples is a good starting point).
7. Click **Apply** to activate the settings and inspect the accepted values without
   closing the dialog, or **OK** to apply and close it when the requested values
   are accepted.

On Linux, close other clients using the same device before opening direct
ALSA. For JACK, set the rate and quantum in the server first and confirm
the values in OpenStudio. A 16-frame processing block can sit inside a larger
hardware ring. Use a larger block if monitoring drops out.

The development checkout has an [optional Linux ASIO adapter](linux-installation-and-qualification-plan.md#experimental-linux-asio).
It requires a specially built host and a compatible Linux driver module.
The standard Linux build uses ALSA and JACK. Windows ASIO drivers cannot
be selected on Linux. The test module uses a software clock and provides
no connection to an instrument or speakers.

In the development checkout, changing the audio system, WASAPI **Mode**, or
input/output device refreshes the reported choices and selects the new device's
reported default rate and preferred buffer size in the open dialog; adjustments appear above the controls. Changing a rate
or buffer also revalidates the pending selection. **Cancel**, Escape, and the
close button discard unapplied changes; selecting an audio system no longer
activates it immediately.

The October 23 development checkout labels the dialog's **Active audio** rate
and buffer separately from **Pending** edits. For example, selecting 64 samples
can show **Active audio: 44,100 Hz · 8 samples** and **Pending: 44,100 Hz ·
64 samples** until Apply or OK. A supported rate or buffer edit on the same
device stays pending during discovery; it does not reopen the running stream.
After applying, check the active values before testing the complete project.
If no device is open, the dialog reports that instead of showing zero-valued
active settings.

If discovery fails, the requested rate and buffer remain visible as pending;
use **Retry** or correct the selection before applying. Apply verifies an explicit
rate and buffer against the opened device. If a driver silently substitutes a
different value, the dialog reports both values and attempts to restore the
previous setup; the applied snapshot shows the actual recovery state.

The October 22 development checkout also keeps **OK** open if an apply result
reports success with a different buffer or sample rate. It shows the requested
and accepted values, such as “Requested 16 samples; the driver accepted
8 samples,” and the controls show the active settings for review. This feedback
does not make an unsupported setting available or establish that a particular
ASIO driver issue is fixed. Check the running rate/buffer display and test the
actual interface before recording.

Changing only the sample rate or buffer on the same audio system preserves an
explicitly disabled input or output, including input-only/output-only ASIO and
separate-device systems. The ASIO Driver label uses the active endpoint even
when only input is enabled. After the native driver control panel closes, the
dialog refreshes the actual configuration. If restarting the device failed,
it shows that error and the actual closed-device state; reselect the same driver
and Apply to attempt recovery. It does not keep displaying the old active
configuration as though the restart succeeded.

Inactive ASIO drivers are inspected for rates, buffer limits and preferred
settings without opening an audio stream. Small buffers such as 8 and 16 samples
appear when reported by that driver. An unavailable driver shows an error instead
of fabricated options. Rate-dependent restrictions are verified by the driver at
Apply; the displayed applied values reflect what it accepted. WASAPI Shared,
Exclusive, and Shared Low Latency remain subject to the selected device's limits.
These development changes have not yet been qualified on all hardware/platforms.

**Checking a crackle with several NAM Racks.** Keep a dry recording and note
the time of the interruption. Play the same passage with all tracks active.
If the master reaches full scale, lower the track faders together. Leave the
input trim, amp, cabinet and Drive oversampling unchanged. Compare the dry
tracks, soloed racks and exported mix. If the interruption happens only
while monitoring, compare 16 and 128 samples at the same rate, where
supported. Test Pad off and then Reverb off, letting each tail decay.
Four active racks at 4× Drive can still overrun a 16-sample buffer even
with headroom on the master.

When **Output peaks reduced recently** appears, the rack is softening
peaks before the track fader. Replay the loudest notes and lower that
rack's **Output** in small steps until the message stops recurring. Check
the master separately, then compare at matched listening levels. Pad can
raise the peak as the tail builds. A peak warning can also appear with
Reverb off. **Overload** indicates missed processing work.

The Windows development build can place the ASIO callback and three
helpers on separate physical cores at 16 samples and 44.1 or 48 kHz.
It only tries this on compatible multi-cache processors. For a comparison
with Windows scheduling, set `OPENSTUDIO_ASIO_PLACEMENT=off` in the
launch environment and reopen the app. Remove the variable to return to
automatic placement. This does not change the interface buffer, Drive
quality or any saved project setting.

The November 13 development checkout refreshes device availability while Audio
Settings is open. If a device changes while you have pending choices, those
choices remain visible: use **Retry** to refresh them before Apply. A driver error
shows **Audio unavailable** even if the old rate/buffer is still known; Apply can
restart that same device after you restore its connection. Changing the device's
sample rate preserves the transport position in seconds.

**Driver latency** shows the reported input and output delay separately from
**One processing buffer**. Unknown or disabled sides say **not reported**. These
are not measured round-trip numbers and do not include all plugin delays. Buffer
choices observed at another sample rate are explicitly unverified until Apply
checks the driver's accepted configuration.

For systems with separate Input/Output Device selectors, **Disabled** is a
selectable choice. Input-only setups can record without a playback output.
Stop recording before applying settings or opening the ASIO control panel.
If the driver errors or restarts during a take, OpenStudio stops and finalizes
the recorded portion at its original sample rate; it does not continue the take
through a replacement input. Check the interface and track input before recording
again. Hardware interruptions, measured latency and listening remain unqualified
by the [device-free review](audio-device-review.md).

**Linux audio (working-tree candidate):** switching audio systems selects that
system's default devices. A failed switch displays the driver error and restores
the previous setup where possible. JACK requires a running JACK server or
configured PipeWire JACK compatibility; installing the JACK client library alone
is insufficient. ALSA can list both direct hardware devices and desktop-server
routes for the same interface.

For the Audient iD14 MKII, the direct ALSA entry on the qualification machine is
**Audient iD14, USB Audio; Direct hardware device without any conversions**.
Select it for both input and output, start at 48 kHz / 512 samples, and route a
mono audio track to Input 1 or Input 2. By default, arming the track also
lets you hear it through the mixer. Hardware minimum channel counts
may activate all 12 capture and 6 playback channels even when only the first two
are routed. Ten-second writer/device captures passed at 44.1/48 kHz on Ubuntu
26.04; installed track routing, listening, latency and sustained operation are
still qualification gates. An application holding the device may prevent another
application from opening the direct hardware route.

### 1.4 Creating Your First Project

After configuring audio, you are ready to begin:

1. The application starts with a new, empty project.
2. Add your first track:
   - Press `Ctrl+T` to add an audio track, or
   - Press `Ctrl+Shift+T` to add a MIDI track.
3. Import audio:
   - Go to **File > Import > Audio...** (`Ctrl+I` in the OpenStudio profile), or
     **File > Import > MIDI...** (`Ctrl+Alt+I`). **Insert > Media file...** (`Insert`)
     accepts both, plus supported video containers.
   - Select one or more files. A single file uses a compatible selected track;
     otherwise a new track is created. Multiple files create separate tracks at
     the cursor position captured when you opened the chooser. Each file import
     is undoable. MIDI currently combines source MIDI tracks into one clip per file.
   - Import references source audio files; it does not copy them into the project.
     Keyboard profiles and custom shortcuts can change or unbind these defaults.
   - In the development checkout, a newly created audio track follows the file's
     channel count (mono or stereo). Importing onto an existing compatible track
     preserves that track's configuration. MIDI imports use MIDI-compatible tracks.
4. Press `Space` to play back.
5. Save your project with `Ctrl+S` (project files use the `.osproj` extension).

### First-session task guide (development)

Open **Help > Getting Started Guide**, or choose **Choose a first-session task**
from the first-run profile card. Choose **Record audio**, **Import and edit audio**,
or **Make music with MIDI**. Each checklist explains a short task and opens the
existing settings, track, import, navigator, Save or Render workflow. Mark a step
after trying it. Opening a window never marks completion, and the guide never
starts playback, recording or an export automatically. Track/clip creation uses
normal Undo and respects current editing locks and operation availability.

The learning checklist and chosen goal are retained on this computer, separately
from project data. A small **Resume task guide** reminder replaces the larger
Essential Controls card while an incomplete checklist is active. It occupies its
own row above the transport so it does not cover controls. Hide the
reminder or disable it in the guide; Help can reopen the checklist. **Reset
checklist** clears only this learning progress. **Feature tour** retains the
profile-aware navigation/shortcut reference, with a button back to task checklists.
A checked step is self-reported learning progress, not verification of hardware,
recording quality or a completed project.

#### Included sounds and starter sessions (development)

Open **File > Starter Library / Stock Sounds…** or the same Help entry to search
three original MIDI sessions and 30 stock-instrument sounds. Select an
entry, read its included instruments and learning steps, then choose **Open as
new project**. Stop playback first. Unsaved edits use Save/Discard/Cancel; a
recovery copy is required before replacement, and one Undo restores the previous
session. Playback and recording never start automatically.

The [18 Studio voices](platform/studio-instruments.md) are available from
**Preset** in four instrument editors. Use **Playing guide** for the selected
sound. The keyboard and pads audition the sound without writing MIDI to the track.

- In **Basic Synth**, start with Analogue poly or choose a lead, strings,
  woodwinds or an ambient pad. For a slow swell, choose Velvet horizon,
  Glass aurora or Distant tide. Use **Hold keys** to leave a chord ringing.
  Drag right on the pad for Colour and up for Motion. The sliders also
  accept arrow keys. Reset returns to Colour 64 and Motion 0. Turn Hold off
  to release the chord. Rise sets the entrance time for the next attack.
  Release sets the fade after key-up.
- **Clean Guitar** opens on Steel acoustic. The other choices include Clean
  electric, Driven electric, Palm-muted drive and Fingerstyle bass. Use the
  pitch wheel to bend a held note. Choose **Chords** for independent notes.
  For **Hammer / pull** or **Slide**, overlap keys on the same MIDI channel.
  The two buttons set Glide to 12 or 80 ms when you change technique.
  Fine-tune with Glide. Use 1–25 ms for hammer-ons and pull-offs, or 26 ms
  and above for slides. Pressing the active button keeps your custom time.
  For a strum, select notes starting together in the Piano Roll, right-click
  and choose **Strum Chords…**. Set Direction, Total spread (ms) and Velocity
  drop. Undo restores the chord.
- **Piano** opens on Concert grand. Press CC66 while holding a chord. Release
  those keys and play short notes over the ringing chord. Let go of CC66 to
  damp the first chord. CC64 controls the dampers. Compare a partial
  pedal with full sustain, then press again while the strings are fading.
  CC67 softens the attack.
- In **Drums**, Acoustic kit has 49 sounds across Core, Shells, Cymbals,
  Hand drums and Percussion. Use GM notes 35–81 plus 22 and 26. Move the
  hi-hat pedal from 0 (open) toward 127 (closed). Crossing 112 chokes an
  open hat. The pedal strike is a separate sound.

Try Soft, Medium, Firm and Accent on the same key. Preview strength, held
keys and the pad position are performance controls. Changing them in the
desktop preview leaves the preset unchanged.

Choose **Default** in Preset to work with the original instrument controls.

**Pocket electronics**, **Keys and strings** and **Rhythm workshop** use the
existing Synth, Piano, Clean Guitar and Drums with complete native presets and
editable MIDI. No sample downloads or third-party plugins are needed. Each sound
also has a four-bar sketch and appears as **Factory - Starter …** in its
instrument editor's Preset selector. The learning steps are kept in Project
Notes when you save your version. Original MIDI and authored starting-sound
choices are CC0-1.0; the instrument software keeps its existing license.

The November 16 development checkout also offers **Insert into current project**:
add new instrument tracks at the stopped playhead with complete factory sounds
and optional original MIDI phrases. Phrase beats follow the current tempo map;
project settings and existing tracks/FX remain intact. New tracks are disarmed,
monitoring is off, and one native-confirmed Undo/Redo covers insertion.

**Your audio folders** indexes chosen local WAV/AIFF/FLAC/Ogg/MP3 roots with search,
favourites, tags, missing/changed-file feedback, rescan and cancellation. The local
catalog survives restart independently of project history. Audio preview is
separate from import; open the selected file's folder in Media Explorer to import
normally. Limits are 16 roots, 10,000 paths, 50,000 visited entries, 16 directory
levels and 100 results per page. No isolated starter-instrument audition is added.
See [Library expansion](library-expansion.md) for persistence, bounds and failure
handling. Listening and hardware acceptance remain open. See the
[content inventory and recall details](starter-content.md).
Saturator is already included in the free FX suite.

### 1.5 Project File Format

OpenStudio projects are saved as `.osproj` files. These contain:

- Track layout and properties (names, colors, types, volume, pan, solo, mute, armed state)
- Clip references (file paths, positions, durations, offsets, fades, volume)
- MIDI clip data (note events, CC events)
- Automation lanes and points
- Markers and regions
- Tempo map and time signature information
- Mixer state (sends, FX chains)
- Plugin state (FX presets and parameters)
- Project settings (BPM, time signature, grid size, snap mode)

Audio files are stored externally and referenced by path. Moving or deleting source audio files may cause missing media errors.

---

### 1.6 Move a phone song to desktop and back (private development)

**Private Mac Debug build.** In **File → Project Manager / Media Pool… → Cloud sync**, connect the same provider, finish browser approval and click **Check sign-in**. Use **Open cloud project…** and the project recovery code to create a separate local desktop project. For a desktop song, save it locally first and choose **Sync this project…**. After opt-in, normal Save queues a stereo master and timing for the phone once the session is idle. Keep the window open through verification. **Open phone update** moves the link to a new copy and leaves the earlier native project intact. Preserve editable originals on both devices. See the [direct sync guide](platform/phone-desktop-sync.md) for limits and conflict recovery.

If Drive or Hugging Face asks you to wait during setup, the panel shows time remaining. Leave it open with the same options to retry automatically. **Cancel** stops the retry. Reopening the panel still respects the pause for this project and provider while Studio is running.

**Keep an editable desktop arrangement**. On a matching collected project, **Open with desktop tracks** downloads the reviewed phone version again and creates a sibling project. It keeps the existing desktop tracks and plug-in state. New phone takes arrive as muted audio. Unmute the ones you want to remix. The two projects share their original media, so keep those files in place. Phone routing and instrument settings stay on the phone. For the saved phone sound, use **Open phone update**. Either choice moves the sync link to the new project.

**Finding a clip on a small screen.** Open **Session options → Navigate Workspace & Clips** or find the command by name. Search for a track, folder or clip. Reveal a result without changing the playback position, or open its editor. Tab and Shift+Tab move between the dialog controls.

**Check an interface before recording.** Open **Recording setup** and choose **Find inputs**. Studio can list inputs without opening a microphone when the browser already supplies their names. If names are hidden, the browser may ask for microphone access. Choose **Recording input** and **Record channels**, then **Check input levels**. The check uses no playback and saves no audio. Open **Interface inputs** to change **Interface channel count** if the browser rejects the requested width. Confirm each meter with a separate source. Recheck monitoring and delay after changing the route.

**Return to a Quick take on Android.** Open OpenStudio from its launcher while the one-take background option is active to return to Quick. Stop there and verify that the take is saved. Background recording must be selected again for the next take.

**Private room pilot.** Compare your local export with the current page to see changes in likes and replies for matching links you own. If ordinary browsing is capped, choose **Review showcase withdrawal**, check the status and choose **Confirm withdrawal** within 30 seconds. This uses a separate, limited allowance. A stalled comparison expires after one minute. Select the file again to retry. When a moderator loses the curator role, the next room check removes their showcase and its selections. The shared tracks remain.

**Render on Android.** Open **Session options → On-device & desktop renders**. For narration, load installed voices, check the default Android engine and choose a voice and speed. Use an engine you trust. For an instrumental, a compatible ARM64 build can run ACE-Step 1.5 Turbo Q4 with three verified model files. Keep the app visible, preview the result and insert it before closing. See [setup, storage and device limits](platform/android-rendering.md).

**Use a Mac engine from the private editor.** In **Session options → Desktop render jobs** (**On-device & desktop renders** on Android), save the encrypted request and keep its job code separately. In the private Mac Debug build, open **File → Project Manager / Media Pool… → Local jobs**. Choose the request, enter the code and select **Choose reply folder and review**. Use a local folder on a volume that supports hard links. Check the prompt or text, language, available engine and permissions. Select **Render locally and save reply** and keep this tab open. Bring the encrypted reply back to the requesting device. Speech, translation and instrumental music require their respective installed engines. A missing model cannot be supplied by the job file. Review checks local prerequisites before you approve the render. If a package or model is missing, check the selected Python environment and local model directory before retrying. A successful review cannot guarantee that the model will fit in memory.

**Keep MIDI originals and commands separate.** In **Instruments & drums → MIDI**, choose a file. Review the event counts. Open **Keep original MIDI…** to store the exact source, including private text and device commands, unencrypted on this device. Up to four files of 1 MiB each can be shared by local projects. Reopen **Original MIDI files on device… → Show originals** to save an untouched copy or remove it. This local library is independent of the project and account. Back up your source separately. Edits use the supported musical events.

For a pitched pattern without MPE, open **Keyswitch MIDI export** to place a keyswitch, CC or program change before a note or chord. Verify the receiving instrument and channel 1. Use **Save map and assignments** for a portable JSON file. If the target pattern differs, load the definitions and reassign the notes. Triggers go into the requested MIDI file. Normal MIDI export and live playback stay unchanged. For an external sequencer, **Locate by MIDI timecode → Locate from sequencer** sets a position once and leaves playback stopped. Choose MIDI clock for continuous following.

**Review spoken lines.** Open **Session options → Lyrics & captions**. Use **Record this line** or **Record another take** with the intended input and timing. Check the muted recording before approval. With an approved line up to 20 seconds, compare **Voice with backing** and **Backing only**. The preview adds the dry voice once and cannot isolate a voice already mixed into another recording. **Word timing & pronunciation** saves manual drafts on this device for approved passages of 0.5 to 20 seconds in English, Spanish or German. Keep the original audio.

**Bring a desktop dialogue edit back.** Keep the original `Approved-dialogue.zip`. Open **Return desktop dialogue**, choose the ZIP and optionally the matching edited `.osproj`. Select **Review dialogue recordings**. Review each line, selected take, source rights and timing. Only original ZIP recordings can be restored. Bring any new or replaced audio separately. A selected file can include audio outside a later desktop trim. After confirmation, the app adds credits to the project notes and muted takes for fresh review. Undo reverses the import together.

**Recover local separation.** For eligible multi-window BS-RoFormer and DeFormer jobs, **Keep completed windows after reload** uses one optional local slot of up to 256 MiB. It contains unencrypted audio and source details. Reselect the matching model and source, confirm permission again and resume. Storage can be evicted. Do not rely on it as a backup. Observe the model's own usage restrictions.

**Review speech from Android or desktop.** For narration that exceeds its linked cue, choose **Trim clip to cue end** to preview and insert a shorter clip. Check the last word and confirm language and timing again. The full recording is retained. A reduced preview level for a loud return does not reduce the inserted track. Lower that track before playing.

**Using a desktop plug-in template.** If the review flags Automation Safe controls, verify the template with the installed desktop plug-ins before mapping tracks. A changed instrument, master or monitor control can prevent opening the entire project. Keep a separate stereo render you can open independently.

**Taking a mix back to picture.** Link your video in **Session options** and apply the source trim and start. Split and move the linked sections if needed. Use **Preview segment cuts** to inspect the boundaries and relink the same original if requested. Open **Export → Save as & share → Picture handoff · ZIP**. Keep your original video. The ZIP contains the full stereo mix, timing and directions to line up the overlap on desktop. It excludes the video, camera audio and editable session. On Android, save the ZIP and share it from Files. Keep a separate project backup. **Cover video · MP4** uses still artwork.

**Checking input order in the private editor.** For repeated recordings, select a specific input before **Keep layer assignments**. Check it again if a route changes. With several inputs selected, choose **Expected input**, send a single signal to that connector and choose **Check input levels · 10 s**. Compare the measured peak with the channel you chose. Treat browser numbering as a guide. On Android, cable calibration requires Android 13 or later and one identifiable wired or USB output on the default media route. Use manual correction if that check fails.

**On phones, tablets and web**, open **Project library & backup → Google Drive & Hugging Face** to resume an interrupted first upload. Reconnect the original account and keep your saved recovery code. If another device saves during **Open latest**, refresh and review the changed versions. **Compare** and earlier versions still use the selected revision.

**Recover an interrupted upload on Mac Debug**. Use **Retry queued mix** to verify an earlier upload. Successful verification removes the temporary WAV. If another device saved meanwhile, choose **Check for updates**. On a previously synced project, Studio can offer a phone copy while a partial upload is waiting. Review the named mix first. Choosing **Stop retrying this mix** and then **Open phone update** moves sync to the phone copy and leaves the original project and interrupted WAV together on this Mac. The WAV is hidden and may exist only on this Mac.

**After resolving a conflict on another device**, use **Cloud sync → Check for updates**. If a different branch was chosen, review it before opening the new copy. Your existing desktop project stays local. For an interrupted Drive cleanup, use **Retry Drive history cleanup** once the upload is verified and no other mix is waiting.

**Drive history in Mac Debug** is optional. Select **Manage Drive history automatically** during setup to let Studio move eligible older versions to Drive trash after verifying the new mix. Large mixes may reach the 1,152 MiB project limit before enough versions qualify. Drive trash uses account storage. With permanent history, all versions remain. Managed history requires a compatible build. A managed project can pause cleanup separately on this Mac.

**Recover a link.** Choose **Reconnect** and sign in with the original provider account to resume a waiting mix. For a missing local project select **Open cloud project…**, choose the linked item, then **Restore a separate local copy**. You need the recovery code. This opens an independent offline copy and leaves the original sync queue in place. Keep your recovery codes before disconnecting. See the [transfer and recovery guide](platform/phone-desktop-sync.md).

**Manual transfer.** In Studio on your phone, connect Google Drive or Hugging Face and wait for **Synced**. On the computer open the existing project in Studio web using the same account and recovery code. Choose **Export → Desktop mix + tracks · ZIP**. Extract everything together and open **OpenStudio-reference.osproj** in the desktop app. The stereo mix plays first. Mute the reference before unmuting individual tracks. Keep the original portable song for patterns and instrument settings.

After editing, save the desktop project, stop playback and choose **Project Manager / Media Pool… → Prepare for phone…**. Pick a folder with space for a collected copy. In the same linked browser project choose **Export → Bring back desktop mix**, select **session.osproj** and its **StudioMix** WAV, and review the replacement. Wait for sync. Reopen the phone project with **Open verified updates on a clean restart** enabled. You can record over the locked stereo mix. Keep the native folder for editing and the pinned browser copy to recover the earlier arrangement. Newer phone edits do not merge. See the [complete transfer and recovery guide](platform/phone-desktop-sync.md).

## 2. Interface Overview

OpenStudio's interface follows a professional DAW layout with the following main areas arranged from top to bottom:

```text
+--------------------------------------------------+
|  Menu Bar (File, Edit, View, Insert, Item, Track, Options, Actions, Help) |
+--------------------------------------------------+
|  Main Toolbar (Transport, Tools, View Toggles)    |
+--------------------------------------------------+
|  Track Control Panel  |  Timeline / Arrange View  |
|  (Track Headers)      |  (Waveforms, Clips, Ruler)|
+--------------------------------------------------+
|  Mixer Panel (when visible)                       |
+--------------------------------------------------+
|  Transport Bar (Time, Status, Controls, BPM)      |
+--------------------------------------------------+
```

### 2.1 Menu Bar

The Menu Bar runs along the top of the window and doubles as the title bar (drag empty space to move the window). It contains:

| Menu      | Purpose                                                                   |
|-----------|---------------------------------------------------------------------------|
| **File**  | New/Open/Save projects, templates, render, export, archive, media pool    |
| **Edit**  | Undo/Redo, cut/copy/paste, select all, split, group/ungroup, time ops    |
| **View**  | Toggle panels (Mixer, Keyboard, Undo History), zoom, screensets, grid     |
| **Insert**| Add tracks, media files, markers, regions, empty items, MIDI clips        |
| **Item** | Split, join, group, mute, lock, normalize or render selected clips, and open pitch or tempo analysis |
| **Track** | Create, duplicate, route, freeze and render tracks |
| **Options**| Record mode, metronome settings, ripple editing, locking, themes, preferences |
| **Actions** | Open Command Palette, Custom Actions, Toolbar Editor, input profiles or recent commands |
| **Help**  | Getting Started Guide, Help Reference, Keyboard, Mouse & Trackpad, updates, About |

The right side of the Menu Bar contains standard window controls: Minimize, Maximize/Restore, and Close.

### 2.2 Main Toolbar

The Main Toolbar sits below the Menu Bar and provides quick access to commonly used functions, organized into groups separated by vertical dividers:

**Transport Controls:**
- Loop toggle (purple)
- Record (red, active when recording, disabled if no tracks are armed)
- Play (green)
- Stop
- These duplicate the controls in the Transport Bar for convenience.

**Edit Tools:**
- Undo / Redo
- Snap to Grid toggle
- Auto-Crossfade toggle

**Tool Mode:**
| Tool       | Key | Description                                              |
|------------|-----|----------------------------------------------------------|
| Select     | `V` | Default mode for selecting, moving, and resizing clips   |
| Split      | `B` | Click on a clip to split it at that point                |
| Mute       | `X` | Click on a clip to toggle its mute state                 |
| Smart      | `Y` | Context-sensitive tool that auto-switches between move, trim, and fade based on cursor position |

**View Toggles:**
- Mixer panel toggle (`Ctrl+M`)
- AI Tools button for optional stem-separation runtime install/status
- Audio Settings (gear icon)

### 2.3 Track Control Panel (TCP)

The Track Control Panel occupies the left side of the workspace. Each track has a header displaying:

- **Color bar**: Click to open the color picker and assign a custom track color.
- **Track name**: Double-click to rename. Shows track icon if assigned.
- **Record Arm button** (circle icon): Enables recording on this track.
- **Mute button** (M): Silences the track output.
- **Solo button** (S): Solos the track (mutes all non-soloed tracks).
- **FX button**: Opens the FX Chain panel. Glows green when effects are loaded, red when bypassed.
- **FX Bypass button**: Quickly bypass/enable all effects on the track.
- **Volume knob**: Adjust track volume in dB (range: -60 dB to +12 dB).
- **Pan knob**: Adjust stereo panning (L100 to R100, center at C).
- **Input selector**: Choose the audio input channel(s) for recording (stereo or mono pairs).
- **Input type toggle**: Switch between stereo and mono input modes.
- **Activity indicator**: Mini meter bar showing current signal level.
- **Track notes**: Click the sticky note icon to add text notes to a track.

**Track Groups**: Tracks that belong to a group display a colored indicator matching the group color.

**Folder Tracks**: Folder tracks show a collapse/expand chevron to hide or show their child tracks. Nested tracks are indented to indicate hierarchy.

**Master Track in TCP**: The master track can optionally be shown in the TCP via **View > Show Master Track in TCP**.

### 2.4 Timeline / Arrange View

The Timeline is the central canvas-based workspace where you arrange audio and MIDI clips. It is rendered using the Konva library for high-performance canvas drawing.

**Large-session review (development):** visible clip drawing and hit testing use
the current viewport. Waveform tiles are shared across matching source windows;
changing projects retires pending artwork so an old reply cannot repaint the
new session. Newly revealed waveforms can appear after their peak requests finish.
The November 14 follow-up reuses visible waveform geometry while moving clips
across the screen and batches grid/spectral drawing. Completed waveform tiles
remain reusable when you pan or zoom, and trimmed clips avoid loading empty
peaks before their retained audio. Track/mixer control updates and scrollbar
sizing also avoid repeated work during navigation. Vertical navigation and
project changes keep track controls aligned with the timeline, clamping to the
available tracks. Very large sessions can still scroll slowly; these development
changes do not establish a frame-rate or recording-continuity guarantee. A
Windows packaged-app diagnostic with native peaks confirms reduced work with
the audio device disabled; sustained playback/recording remains unqualified.
The vertical-rendering follow-up also reduces browser work around track controls
while retaining focus, menus and track dragging. Silent meters stop repainting
once their displayed activity has settled; incoming levels, resize, reset and
revealing a hidden meter wake their display again.
The unique-media/MIDI follow-up limits waveform fallback searches to the relevant
source and combines peak-ready display updates. MIDI previews batch note drawing
and reuse unchanged clip analysis; selection, loop/trim placement and Undo retain
their existing behavior. Large synthetic packaged sessions are checked with the
audio device disabled; an earlier mixed-session UI build completed a two-hour endurance run.
A further cache-retention pass limits historical MIDI preview data, releases old
recording-preview generations and favors recently viewed waveform tiles during
eviction. Evicted previews are rebuilt when revisited; clip data and audio are
unchanged. Closing a project also releases source data that a queued timeline
refresh previously kept reachable. Timeline waveform peaks now stay in compact
numeric buffers, and joined windows reuse those buffers. The cache accounts for
backing-buffer bytes and metadata, with a conservative estimate for older object
responses. Drawing, MIDI note indexing and unchanged layout selections also
create fewer temporary objects. Closing a project clears waveform payloads even
when older canvas handlers still exist; command availability lookups also avoid
keeping closed-project tracks alive. This does not cap total application memory.
The MIDI projection follow-up builds previews without copying full note metadata
or creating editor note identities. Trimmed loops, overlapping notes, chance
settings and Undo retain their existing behavior. Track meters, name editors,
MIDI-device controls and the timeline reuse unchanged store selections instead
of creating comparison objects for every unrelated scroll or launcher update.
The waveform geometry follow-up stores only the vertical coordinates of ordinary
waveforms, while preserving their precision and appearance. Timeline pointer
queries find the current clip without rebuilding a rectangle for every visible
clip during each scroll. Split-at-playhead availability reuses its result until
content, selection, locking or the playhead changes. Simple timeline shapes also
avoid redundant browser drawing checks.
The selector/launcher follow-up avoids notifying the whole interface when a
native launcher status poll contains no changes. Playing positions, capture,
readiness and errors still update; closing the launcher panel still does not
stop a performance. Toolbar, mixer and metronome selections reuse unchanged
values, and ordinary clip backgrounds and MIDI frames use fewer drawing nodes
while retaining their appearance and interaction surfaces.
The earlier two-hour synthetic UI checks cover repeated
project resets and cache turnover; physical playback/recording, plugins, other
platforms and unrestricted session capacity remain unqualified.
See the [review and measured limits](large-session-performance.md).

**Streaming review (development):** repeated clips can share decoded source
audio while keeping independent offsets and edits. Longer sources use separate
read-ahead cursors. Streaming PCM has a 128 MiB budget per playback engine,
including readers being prepared or retired. Nearby clips are prefetched and
distant streaming readers can be released, then loaded again automatically.
**Playback streaming capacity reached** means some sources are waiting for
memory and their audio may be missing. Reduce overlapping clips or bounce to
fewer audio files; dismissing the warning does not supply missing audio. The
warning clears when the capacity pressure clears. This limit covers streaming
buffers, not total application memory or fully decoded short files.
Source preparation and restoration keep disk waits off the
audio callback, and failed background reads can retry. Waveform data can be
evicted from memory and reloaded as you navigate. Slow storage or cold seeks
can still cause missing playback data; these changes do not guarantee dropout-free
playback. See [streaming scope and limits](streaming-review.md).

**Key elements:**

- **Ruler**: Displays time positions at the top. Shows bars/beats or time depending on grid settings. Click the ruler to move the playhead.
- **Playhead**: A vertical line indicating the current playback/edit position. The red line moves during playback.
- **Clips**: Rectangular blocks representing audio or MIDI data. Each clip displays:
  - The clip name
  - Waveform visualization (for audio clips)
  - MIDI note visualization (for MIDI clips)
  - Fade-in and fade-out handles at the top corners
  - Trim handles on the left and right edges (in Select or Smart tool mode)
- **Grid lines**: Vertical lines aligned to the current grid setting (bar, beat, subdivision).
- **Automation lanes**: Per-track lanes below the track that display automation curves.
- **Time selection**: A highlighted editing region created with Primary+drag on the timeline background or set/extended with Shift+drag on the ruler (`Primary` is Ctrl on Windows/Linux and Command on macOS). A plain horizontal ruler drag sets the separate project/loop range. A plain vertical ruler drag zooms time out upward and in downward, anchored to its starting time; direction locks after a small threshold. Click without dragging seeks. Explicit mouse-profile/custom ruler actions take priority; see [input profiles](input-profiles.md#mouse-and-wheel-safety).
- **Razor edits**: Semi-transparent selection areas created with Alt/Option+drag on the timeline background for precise non-destructive editing.

**Essential Navigation:**
- **Scroll**: native vertical scrolling through the workspace.
- **Ctrl+Scroll**: horizontal timeline zoom around the mouse pointer.
- **Shift+Scroll**: horizontal timeline scroll.
- **Alt+Scroll**: track height resize.
- **Ctrl+Shift+Scroll**: waveform-height zoom for the hovered track.
- **First-session hotkeys**: `Space`, `R`, `1`, `+`/`=` and `-`, `Ctrl+T`, `Ctrl+M`, `S`, `B`, `Delete`, `Ctrl+S`, `F1`, `Ctrl+Shift+P`. These are OpenStudio-profile defaults; vendor profiles and custom overrides retain their effective bindings.
- **Need a refresher?** Press `F1` for the searchable **Help Reference** and open **Help > Keyboard, Mouse & Trackpad** for the full shortcut list and custom scoped rebinding.

**Zoom and Scroll:**
- **Horizontal zoom**: `Ctrl+Scroll wheel`, `+`/`=` and `-` (also numpad `+`/`-`, with `Ctrl++` / `Ctrl+-` retained). Zoom range: 1 to 1000 pixels per second. Plain vertical ruler drag also zooms time.
- **Playhead visibility**: the ruler marker and vertical line update together after zoom, scroll, or resize, including while stopped, whenever the playhead lies within the visible time range.
- **Horizontal scroll**: Shift+scroll wheel, or use the horizontal scrollbar.
- **Vertical scroll**: Scroll wheel when hovering over the track area.
- **Zoom to Full Project**: `Ctrl+0` fits the timeline's clips, including the current recording extent, as far as the zoom limits allow. Long recordings can still require horizontal scrolling at the minimum zoom. The View menu command also works after using track or mixer controls.
- **Wide views**: bar labels and displayed grid lines thin out to stay readable. Their musical positions and the selected snap resolution stay unchanged; ruler beats follow the time signature's beat value.
- **Zoom to Time Selection**: `Ctrl+Shift+E` zooms the view to fit the current time selection.
- **Crosshair cursor**: Toggle via View menu for precise positioning guidance.

### 2.5 Transport Bar

The Transport Bar runs along the bottom of the window and provides:

**Left Section - Time Display:**
- Current playhead position displayed in one of three modes (click to cycle):
  - **Time mode** (green): `MM:SS.mmm` format
  - **Beats mode** (blue): `BAR.BEAT.TICK` format
  - **SMPTE mode** (amber): `HH:MM:SS:FF` format (frame rate configurable)
- Transport status indicator: `[Playing]`, `[Recording]`, `[Paused]`, or `[Stopped]`
- Record mode indicator (when not Normal): Shows `OVERDUB` or `REPLACE` badge
- Ripple mode indicator (when active): Shows `Ripple: Track` or `Ripple: All`

**Center Section - Transport Controls:**
- **Go to Start** (skip back icon): Returns the playhead to the beginning.
- **Record** (red circle): `R` starts recording on armed tracks; pressing it again finishes the recording. `Ctrl+R` and numpad `*` remain aliases. Audio/MIDI tracks and Normal/Overdub/Replace modes use the same command.
- **Play / Pause** (green triangle): Starts or pauses playback. The default `Space` shortcut starts or stops transport, including an active recording.
- **Stop** (square): Stops playback or recording. There is no separate default keyboard shortcut.
- **Pause** (parallel bars): Pauses playback in place.
- **Loop** (repeat icon): Toggles loop playback mode. `L`
- **Metronome** (metronome icon): Toggles metronome **Enable**. `K`

**Right Section - Project Info:**
- **Time Signature** input: Click to change numerator/denominator (e.g., 4/4, 3/4, 6/8).
- **Metronome Settings** (gear icon): Opens metronome configuration (sound, accent pattern, volume).
- **BPM** input: Type a new tempo value (range: 10-300 BPM). Press Enter or click away to apply.
- **TAP** button: Tap repeatedly to set tempo by feel. Also available via `T` key.

The yellow triangle beside the metronome starts practice without moving the playhead. It changes to a square while running. The green triangle plays the song. The desktop, web and mobile transports use the same icon pair.

**Private desktop sync**

If a pending update has missing or edited files, use **Project Manager → Cloud sync → Missing or changed download? → Download fresh copy**. This needs space for another local copy. The earlier files and queued work stay where they are. Review the replacement before choosing which copy to sync. Switching tabs and saving again respect provider retry delays during the current desktop session.

**Private web and mobile editor**

These controls are on the development branch. Keep an editable archive and a reference mix before switching builds. Older editors can reject newer settings.

- **Choose a clip tool.** On a phone, select a clip and open **Clip tool**. On wide screens, use the three buttons in the project bar. The default OpenStudio keys are V for Select, B for Split and X for Mute. Split and Mute stay active between edits. Tap **Exit clip tool** or press Escape to return to Select. Imported and custom profiles can assign different keys.
- **Move the sound inside a clip** with **More edits → Slip audio**. Set the starting source frame or step earlier or later by one frame or 10 ms. Clip edges stay put. The selection must have enough source audio in the chosen direction.
- **Paste at a specific position** by copying clips and right-clicking an empty part of the destination lane. Review the exact frame and destination tracks before choosing **Paste clips**. The playhead stays in place. Touch users can enter the exact frame in the paste review.
- **Switch mixer channels without losing clip selection.** Select a strip title to target its track. Use **Select first clip on track** to select its first clip explicitly. With a header or strip button focused, M and S control track mute and solo in the OpenStudio profile. Delete asks before removing tracks.
- **Edit a mixer strip.** Tap **FX** for the channel and sends. The adjacent power button bypasses an existing insert. Enter a level in the dB field under the fader. Portable levels accept −60 to 0 dB, with −60 or `-inf` for silence. Escape cancels an entry. The desktop upper limit is +12 dB.
- **Keep a guide audible** by enabling **Solo Safe** in Track properties or the mixer's Channel section. With a mouse, right-click the track's S button while stopped. The crossed S marks protection. Solo Safe lets this track through when another track is soloed. Track, group and master mute still work. An isolated stem still contains only its own sources. Reopen projects using Solo Safe with this editor version or newer.
- **Check the original desktop session before playback.** The template review flags missing effects referenced through automation and saved recording arms or monitoring, including unmapped tracks. Some native dialogue edits stay in the original project. Keep the original and a rendered reference.
- **Revisit a section** by opening **Range → Saved edit ranges**. Give In and Out a name. Choose a project region and **Recall as edit selection** to use it for editing or export without changing a loop or punch.
- **Shift later clips together** with **More edits → Clip ripple**. Choose **Per track** or **All tracks**. Move, cut or delete clips and review each affected track before confirming. Drag across tracks or use **Move to tracks**. Only the selected clips change tracks. Later clips move in time on their own tracks. One Undo restores the edit. Markers and mixer automation stay at their original times. Use **Range** to splice project time. Clip ripple turns off when you switch or reopen a project.
- **Group tracks visually** in the track manager. Folders can nest four levels. Select a folder and its contents together to move them. Routing stays separate. Switching between local songs retains a limited Undo history for up to four inactive projects. Replacing media, closing a song or reloading can end that history.
- **Open mixer in new window** from the command palette in a browser that supports pop-ups. Both windows use the current project's Undo. Keep the editor visible. Choose **Return mixer** to bring it back. On a phone, use **Track mixer**.
- **Choose where a send starts** while playback is stopped. **Pre-FX** feeds dry clips to a group before inserts and ducking. **Pre-fader** includes inserts. Both skip the channel fader and balance. **Post-fader** follows the channel. Mute and solo still apply. Send automation scales the saved level. Print a reference mix when switching to a host that cannot reproduce parallel routing.
- **Duck one track under another** by opening **Sidechain ducking** on the track to lower. Choose the key and set threshold, depth and release. Turn on **Low cut on key** to reduce the influence of bass below the selected frequency (20–500 Hz). **Listen to key** previews up to three seconds from the first active key clip in the selection or song. The filter affects detection and preview only. Choose **Enable live ducking** for continuous response, or analyze the key to write editable volume points. The key follows dry clips even when its track is muted. Mute a clip to exclude it. A seek resets the detector, so a passage rendered on its own can start differently from the same passage in a complete mix.
- **Move several effect settings together** in **More edits → Effects, pitch & NAM → Rack macro**. Capture A, change settings, capture B and adjust the slider. Edit individual endpoints and the curve or choose **Reverse range**. Keep the same effects, modes, routing, bypass and linked files. Choose **Render** to listen, then **Apply** to print a single reversible edit. In **Saved macro pairs**, enter a name and choose **Save pair**. **Recall pair at A** restores both endpoints to the draft. Replace or delete only after checking the selected name. This library holds up to 32 pairs on this device, subject to available storage. Back up any required model and cabinet files separately. The pair library stays out of project archives.
- **Repair a sample or keep a live run** in the pad editor. Review the affected pitches and loop points before **Relink and save bank**. For a live run, **Stop and insert played bars** includes the current bar and ignores future launches. Reassign a pad or clear a dialogue approval before cutting its source.
- **Play expressive notes on a single channel** with **Single voice · Expression**. Match **Receiver bend range** on the device and avoid overlapping notes on that channel. Recheck the port after reconnecting. For simultaneous independent bends choose an MPE receiver.
- **Separate a section in stages** under **AI stems on this device**. Choose only the parts you need, then **Run first window**. If enough audio remains, **Run next window** processes one more step and pauses. Resume to finish. Choose **Discard local progress** before changing the range, outputs or file. Model permissions and any noncommercial restrictions still apply.
- **Compare separated audio** with **Compare input and selected parts**. Switch between the source and checked parts without restarting the excerpt. Leave the original intact to add tracks from a locked or referenced source.
- **Work against a picture** with **Source in**, **Source out** and **Apply trim and start**. The picture stays local. Under **Align picture to audio**, pin a time inside the trim to the playhead or nudge the start by a frame at the chosen rate. Apply to keep the change. For two overlapping speaker cues on a stereo clip, review the microphone assignments before **Create two mono takes**. They start muted and need separate approval.
- **Place a desktop job** by selecting a passage, loop or punch before opening **Desktop render jobs** (**On-device & desktop renders** on Android). Check the rounded job duration and tempo. By default a return uses its actual length. For translations, check the speaker, language and original text before adding a separate line. Regenerate older requests if their source cannot be verified.
- **Review a reply** before inserting it. With a longer instrumental reply, use a selection beginning at the requested start and enable **Trim clip to selection end**. **Clip properties → Position, source offset and length → Use full source at this position** restores the full take. Editing a translated cue requires fresh review. It leaves the encrypted response untouched.
- **Restore version from release kit** in **Local release versions** to review metadata from another installation. Restore the project ZIP separately and explicitly link the project. A kit does not contain project audio or grant access.
- **Check a local release** in **Artist preview → Local release versions → Private project reference**. Use **Update older reference** while the original project still matches. After restoring an older ZIP you may need to relink manually. The reference checks saved fields and source identifiers. It cannot verify audible equivalence.
- **Find your showcase entry**. In a private room, **Review my entry** works even when a search hides the submission. Use **Withdraw entry** to remove it. You can submit one entry at a time. A busy room may ask you to wait before reviewing.
- **Compare with a room export**. In **My links**, choose an existing JSON export from **Profile, data and account → Export my room data**. Studio compares likes and replies on matching links on the current page. The historical counts are unverified and may include replies or likes later removed. Studio keeps the file on your device. If the system picker took you out of the room, refresh **My links** and choose **Compare selected export** within a minute. Refreshing clears the comparison.
- **Review private links** in an invitation-only room. Search with an exact @handle to distinguish artists with the same name. **My links → Compare links on this device** checks local release metadata without posting a fingerprint. Draft replies last only while their links stay in the current results. Refresh a changed showcase before submitting again.

- **Distinguish imported kits** with **Only this release**. Include or exclude a link from Following, or hide just that release. Restore hidden releases in **Safety**. Reports and artist-wide blocks still apply. Check the link when titles and artists match.
- **Reopen a project after an empty take** when Studio shows **Incomplete recording information**. Choose **View saved project only** to inspect it. **Set aside empty take and reopen** is offered only for supported records with zero saved audio blocks. It preserves those records on this device. Existing automatic sync can resume after reopening.
- **Monitor a saved amp** by choosing a capture in **Input monitoring & latency**. Confirm the cabinet, headphones and current route again. File mismatches or an unsupported live configuration require a new choice. Offline rendering is separate.
- **Check for Apple Audio Units**. When **Use desktop plug-ins** warns about Audio Units, check the destination build before changing computers. An unsupported instrument can leave notes silent. Map a muted audio backup to a separate track and keep a rendered mix if the sound depends on inserts or master effects.
- **Return to a desktop template** with **Start all mapped clips muted** if you want to check routing before playback. Desktop plug-ins, automation and sends affect the sound. Keep the portable mix as a listening reference.

- **Set an edit selection**. Choose **Range → Draw edit selection** and drag either way on the ruler. For precise work, enter In and Out and use **Set edit selection**. The green selection can be as short as one frame. An existing blue playback loop or red recording punch stays armed. Check both lines in the range bar before recording. Clear the edit selection with its ×. To clear only the loop or punch, open **Range** and use its separate Clear button.
- **Loop from the ruler**. With no independent edit selection, hold the ruler for about 0.4 seconds until it highlights and drag, or Shift-drag with a mouse. With an edit selection, those gestures set a new edit interval. Choose **Range → Select on timeline · loop** to draw a loop explicitly. Tap to seek. Drag either edge of the active interval to resize it.
- **Render a passage**. Use **Render** beside the range, or open **Range**, enter exact times and choose **Render range**. Loop and punch require 250 ms. Rendering can use a shorter interval. In **Export → Render settings**, choose **Edit selection**, the armed loop or punch, or the entire session. Check the interval before saving.
- **Recall a trimmed warp**. Select the muted source from an earlier warp. In **Clip properties → Time stretch and warp** choose **Recall trimmed warp**. This loads pitch and timing for just the retained part. The original map stays available if you restore the original trim before printing again. Save a copy to keep both maps across a new print.
- **Follow a signal**. In **Mixer and recording settings → Group routing & receives → Routing matrix**, choose the source row and destination. **Mstr** is Master. **G1** through **G4** are the four groups. Check the path, level or reason a signal is blocked. This is saved gain at the cursor, before master processing and hardware routing. Stop playback before moving or adding a connection. Moving a disabled main output can enable it.
- **Blend effects in parallel**. From **Effects, pitch & NAM**, choose **Add parallel path**, set its first and last inserts, then optionally choose **Add inner path**. The inner path runs first. Both paths blend their processed audio with the signal that entered the path. An inner path is limited to 60 seconds stereo or 120 seconds mono. Preview, then **Apply**. Keep an audio print for earlier app versions that cannot read the nested settings.
- **Monitor a tuned vocal**. Under **Input monitoring & latency**, use one input channel and select **Vocal tuning**. Choose the key, allowed notes, response and tuned mix. **Save tuning here** remembers settings locally. It never enables a microphone or arms monitoring. Use wired headphones and confirm every take. The performance is recorded dry.
- **Edit a pitch phrase**. Choose **Select phrase** on the pitch graph and drag over notes in either direction, or set the last note by number. **Center correction** moves pitches toward the scale. Turn on **Replace drift correction** to change slow movement too. **Apply to selected notes** keeps bypassed attacks, bends and vibrato. **Undo pitch** reverses that draft change. Render and apply to commit.
- **Save an AIFF file**. Choose **Render settings → Render format → AIFF** for signed 16-bit or 24-bit PCM. Changing from float WAV selects 24-bit. Choose mono or stereo, sample rate and export interval. **Add to render queue** preserves those choices. For a 24-bit stereo copy, choose **Audio · AIFF** from track or mix export, then **Inspect prepared file** or **Save file**.
- **Check calibration and MIDI after a cable change**. A detected audio route change clears the previous delay measurement and cable confirmation. If a test clips, lower the level and measure again. If MIDI thru loses an input, it releases held notes. Discover and connect the input again even if the replacement has the same name.
- **Reconnect a MIDI output**. In **Hardware routing**, use **Load route** after a disconnect. Discover an unused port and check the channel span, MPE zones, program and clock settings against the receiver. Confirm before applying. The pending route lasts only in this session. Recheck audio connections after a device change.
- **Replace a controller**. On a new input with no bindings, open **Copy controls from another input**. Review the saved controls from this project and choose **Copy these controls**. Switches, transport and motor feedback stay off. Move each absolute fader to its pickup position before using it.
- **Play mapped samples**. In **Live keys**, connect a MIDI input to play notes outside the visible octave. Velocity selects the mapped layer. Four voices can sound together. Release sustained notes or disconnect to silence them.
- **Capture a scene sequence**. In **Live scene capture**, set **Live follow** and **Launches** before starting a scene. Repeat or move forward or backward through populated scenes for up to 16 bars. Keep ends the run with the current bar. Cancel leaves the prior queue intact. Check the queue before inserting it.
- **Save a NAM capture locally**. In **Effects, pitch & NAM → NAM**, load your own supported capture and open **Amps on this device**. **Save current amp here** makes one local copy. You can keep up to 24. Search by filename, model type or fingerprint. Use the star to pin favorites. An existing amp link only accepts its matching fingerprint. Use **Remove amp** before changing models. Forgetting a saved copy leaves the original file intact. Project backups contain links, so keep your source files.
- **Return instruments to desktop**. Review each destination, master and monitor warning in the template transfer sheet. Check **Require plain audio backups for notes** to require a separate muted stereo audio fallback per instrument. Choose tracks without inserts, sidechains or send returns. Keep the collected folder together. Only desktop can check the installed plug-ins and render the native parts.
- **Measure stem separation first**. For a supported multi-window selection, choose **Run first window** after file, permission and device checks. Studio reports progress and estimated remaining time. Resume reuses completed work in this panel. Closing it loses the memory checkpoint. Hiding Studio interrupts the job. Keep original model files available.
- **Check a desktop render job**. Review its start time, tempo, meter and returned duration before inserting. Returned audio uses the saved request location. **Listen with a device voice** previews speech or a translation with a voice the browser reports as local. Choose the voice and press **Read aloud**. Playback uses system output and stops on line or device changes where the browser reports them. No preview recording is saved. Desktop speech rendering remains separate.
- **Explore clips without changing the playhead**. With a keyboard in the web or Android editor, use **F6** with the OpenStudio profile until focus reaches a clip. Left and right move along a track. Up and down find the nearest clip on another track. **Enter** selects, and **Shift + Enter** changes group-aware multi-selection. Use **U** to toggle mute and **Ctrl + Z** or **Command + Z** to undo it. Custom keyboard profiles can change these shortcuts.
- **Open an automatic cloud update**. When an unchanged local song has a single newer version, leave Studio open while it checks each part. The progress display counts distinct verified parts. The launch screen waits up to two minutes without another part and up to 30 minutes overall. **Open local copy now** stops waiting. If you skip or time out, review the cloud versions before making edits to the older local copy.
- **Remember which project you reviewed**. In **Artist preview → Local release versions**, save or select a version. Under **Private project reference**, choose **Check open project** and then **Link open project**. Confirm only after checking the arrangement. A rename or edit can change the result. Reopen the original to compare again. **Relink to open project** replaces the reference, and **Unlink project** forgets it. This local fingerprint checks document fields and media references. Keep a separate project backup for the audio.
- **Check a dialogue take against the picture**. In **Session options → Lyrics & captions**, select a saved cue. Expand **Speaker & language** and check the speaker and language code. Pick **Overlapping audio** and review the source start and end before choosing **Approve take**. If you reassign a reviewed line, confirm clearing the affected approvals and review the source again. Undo restores the earlier assignment and review. The muted picture helps check timing. Use the source window for export decisions.
- **Build a comp on a phone or tablet**. Open **More edits → Alternate takes**, check the aligned source tracks and choose **New comp playlist**. Tap **Show all takes** to compare them. Swipe across a source lane to use a phrase in the draft. A tap selects the whole piece. Use **Source**, **Range** or **All** to preview. **Save playlist** commits the draft in one Undo step. **Save and bounce playlist** also creates a stereo print while preserving the editable version.
- **Mark directly on a track**. In **Range**, choose **Paint a razor area** and drag either way across one lane. Use **Erase a razor mark** to subtract part of the mark without deleting audio. To remove an exact interval, choose **Subtract from marks** in the edit sheet. Review the highlighted areas before applying one edit. Escape cancels a pending stroke.
- **Punch without losing your loop**. Set a loop first, then draw a punch. **Cancel punch and restore loop** brings the loop back without recording. A completed punch restores a valid parked loop. These temporary ranges belong to the open transport.
- **Pause long stem jobs**. In **Audio to notes & stems → AI stems on this device**, check the space warning and **Keep outputs** before you start. **Pause after window** waits for the current section to finish. Leave Studio visible until the saved-window count appears. Choose **Resume** to continue, or **Cancel job** to stop immediately during processing. Only complete windows are retained. Close and Escape return you to the decision while progress is held. Reloading or leaving the app can still lose in-memory progress. The final window opens review.
- **Align picture during playback**. Choose **Resync picture** if the preview drifts. If a seek is already running, the explicit correction waits for it. For exports, keep the editor open through the final encoding step. If your browser cannot produce AAC, choose WAV or FLAC for audio.
- **Manage overlapping clips**. Choose the lane button on an overlapping track, or open **Manage track lanes** from clip properties. With a clip focused, Shift+F10 opens its lane. Choose a lane and clip. The selection preview includes linked clips. **Mute lane** affects just that lane. Review separation before moving one or all lanes to adjacent tracks. The source and timing stay the same but processing each track separately can change the mix. Undo restores the prior layout.
- **Edit separate passages together**. Open **Range → Edit time selection**. Set In and Out. To restrict the next area, enable **Razor edit by track** and check tracks and lanes. Choose **Add razor area** for each interval, up to 32. Close the sheet to inspect the gold marks. Return to **Range** to copy, cut, split, mute, unmute or delete the marked contents in one action. Overlaps count once per clip. Pasting keeps gaps. **Clear areas** discards the list. The draft also clears on a track edit or project switch.
- **Select whole clips**. Open **Range**, set In and Out, then choose **Select clips inside**. A clip touching either boundary counts if all its audio fits inside. Review the count of linked clips outside the interval. A range with no whole clips clears the clip selection. The locked desktop print stays separate.
- **Move or copy to another track**. Select clips and use **More edits → Move to tracks** to keep the original timing. To copy, choose **Copy clips**, position the playhead, then use **More edits → Paste to tracks**. After cutting the last clip, use **Paste to tracks** on the clipboard bar. Choose a different destination for each source or pick **New track**. Existing tracks apply their own mix. New tracks copy the source settings. Review overlap or mute warnings, then confirm. Undo reverts the whole operation.
- **Drag with a mouse or pen**. Drag the clip body onto another existing row. A straight vertical move keeps the original timing. Use the copy modifier in your mouse profile for a duplicate. Escape or releasing outside the track area cancels the drag. On a phone use **Move to tracks** so one finger can still scroll and two can zoom. Finish or clear staged razor areas before dragging or trimming clips.
- **Manage tracks**. Choose **Manage tracks** from **Create** or **Add track**, or find **Manage tracks** in the command palette. Create empty tracks or select several rows to mute, solo, protect from recording, duplicate, remove or move together. For a move, choose another track and **Move before** or **Move after**. A selected clip can stay on a different track.
- **Record to a track**. Open **Track mixer** and use **R** for one layered take. With split inputs, assign the destinations in recording setup. Record-safe tracks cannot be armed. Arming and monitoring are separate.
- **Import several files**. Choose multiple audio files under **Import audio**. Review the files, order, skipped items and placement. **Place one after another** staggers their start times. Each file gets its own track. One Undo removes the batch.
- **Keep an independent copy**. In **Project library & backup**, save a version with a note or choose **Save a copy**. The copy starts with sync off and the current project stays open. Projects linked to a desktop return use saved versions. The sync summary separates this project from the default for new sessions. Keep your recovery codes outside Studio.
- **Protect an editable backup**. Choose **Export → Checked backup · ZIP**. A current Studio reader checks saved settings and every audio page. For missing audio, choose a matching same-project backup or its exact original WAV, then open the recovered copy. Missing settings or a damaged desktop-linked project require an intact backup. This check detects corruption. The ZIP is unencrypted and includes full takes and original audio behind effects. Use **Editable project · ZIP** for older Studio versions.
- **Compare versions**. In the version list, choose **Compare** beside an alternative. **Play loop** starts with the saved mix. Toggle **Hear current** to switch between the two mixes without opening or saving either version. The loop covers up to eight seconds. A shorter mix plays silence beyond its end. Turn off **Match level · RMS** to hear the original levels. Drive and Hugging Face show project limits and usage from the last check when available. Your account can fill sooner.
- **Keep several local projects open**. Select the song title → **Switch projects** → **New local project**. Choose an inactive song to save the current one and switch. Only the current song plays. **Close** moves an inactive song to Project library. Finish syncing and disconnect a linked workspace before using local switching. Export a backup before clearing site data or uninstalling.
- **Keyboard profiles on web and mobile**. In the shortcut editor, import a desktop profile, review the assignments and choose **Save shortcuts**. The editor retains bindings for commands on other platforms. Filter the list, use the arrow keys to choose a command and press Tab to set its shortcut. Export a profile for reuse or save a printable reference.
- **Move clips to new tracks**. Select clips and drag to the empty row below the last track. On a phone, drag the grip on a selected clip. Check the preview for how many tracks will be created. A second finger cancels a touch move. Undo reverses the move and removes the new tracks together.
- **Check recording inputs**. In **Recording setup**, check channel order and rehearse before capture. Swapping two pins preserves the other assignments. Choose **Require browser processing off** only when the browser can confirm that gain control, echo cancellation and noise suppression are off. Recheck delay after changing the input, output or processing. A route change can end capture to protect the take.
- **Continue a Quick take on Android 13 or later**. With monitoring off, select **Keep recording this take when locked or in another app**. If asked, allow notifications, then select the option again. Tap **Record** and wait for confirmation before leaving Quick. Stop from the recording notification or Quick recorder. This applies to one dry take. If the option is unavailable, keep Quick open. In the multitrack editor, keep Studio visible throughout recording.
- **Recover an Android take**. Open Quick recorder and look for **Retry take recovery**. The saved take list reports duration, format and stop reason when available. Export an unreadable take for repair. Only validated takes can play or return to Studio.
- **Quick recorder on Android**. Open **Quick recorder** from the project where you want the take. When you bring the recording back, Studio places it where the playhead was when you left. If the transfer fails, keep the original WAV in Quick and retry in the same project. Cancelling a transfer leaves the WAV in Quick.
- **Rescue a recording**. If recovery offers **Check saved recording**, let it verify the continuous audio from the start. **Save recording ZIP** keeps that portion at time zero, without effects or input correction. Verify your copy before clearing local data.
- **Track effects**. Use **FX** on a track header to open that channel’s width, saturation, blend, bypass and sends. This preserves your selected clip. Use the clip processor for a printed rack. Full desktop insert chains and input FX are separate development work.

- **Join separate audio clips**. Select two or more plain audio clips, choose **More edits → Glue selected audio**, review timing and choose **Prepare join**. **Listen to join** previews up to ten seconds at a time before channel effects. **Apply join** replaces the selection in one undoable step. On one track, processing stays live. Across tracks, confirm that a new dry mix track may sound different because it bypasses the original channel settings and routing. Save a version first if you want the original arrangement after closing Studio.
- **Heal a split or join MIDI**. To restore compatible slices of one source, select the left clip and use **More edits → Join split to right**. For two to eight adjacent, whole MIDI patterns on one track choose **More edits → Join selected MIDI clips**. Use matching tempo, sound and groove with a combined length of 32, 64 or 128 sixteenth-note steps (2, 4 or 8 bars in 4/4). The current audio stays until you edit the joined notes.

For **click-only practice**, use **Play click only / Stop click only** in Metronome
Settings, or press **Ctrl+Shift+Space** on Windows/Linux and **Cmd+Shift+Space** on
macOS. This shortcut is available in all 19 built-in keyboard profiles, works with
the dialog closed, and can be reassigned or disabled in **Keyboard, Mouse &
Trackpad**. While transport is stopped, the click plays with live input monitoring;
clips do not play and the playhead stays parked. During Play/Record, the click follows
transport and standalone practice can resume when transport stops. **Stop click
only** stops standalone practice; if **Enable** is on, the transport-driven click
can still sound during playback or recording. Sound, accent, volume, and
render-as-track controls share the same settings.

**Click sounds** starts collapsed. Expand it to choose **Electronic (original)**,
**Woodblock**, **808-style cowbell**, or **Mechanical tick** independently for Regular and
Accent. **Play click only** auditions the current pair without moving the playhead.
The cowbell is an electronic drum-machine sound; its accent is a stronger strike
at the same pitch. Use a custom sample for an acoustic cowbell sound.
**Choose file…** accepts WAV, AIFF, FLAC or Ogg. Use one sharp hit: the first two
seconds are inspected, DC offset is removed, and the strongest channel is used
to avoid stereo cancellation. The first attack peak is aligned to 1 ms after the
beat, its peak level is matched, and its tail fades to at most 100 ms. Silent,
clipped, non-finite, slow-attack and detectable multiple-hit samples are rejected;
the previous sound stays selected. Automatic detection cannot guarantee that
every noisy or complex recording is a suitable click, so audition imported pairs.

Prepared copies are kept in the app-data **MetronomeSounds** folder. Project
save/load preserves the selections; old projects use the original sounds. Moving
the original upload does not break the prepared copy. When transferring a project
to another computer, include its prepared click files; missing copies produce a
warning and fall back to the original electronic sound. Existing rendered click
tracks must be regenerated to pick up a changed sound.

### 2.6 Mixer Panel

The Mixer Panel appears at the bottom of the workspace when toggled (`Ctrl+M`). It provides a horizontal mixer console layout.

**Meter display (development):** off-screen track and mixer meters pause visual
updates. Scrolling them into view resumes from the latest retained level and
clip status. Audio processing and recording continue independently of meter
visibility; this display change does not establish audio-device capacity.

**Header:**
- "Mixer" label
- Close button

**Mixer Snapshots Toolbar:**
- Named snapshot buttons: Click to recall a previously saved mixer state.
- Delete button (trash icon) next to each snapshot.
- **Save** button: Saves the current mixer state as a new named snapshot.

**Channel Strips:**
- The **Master** channel strip is fixed on the left, separated by a divider.
- Track channel strips follow in order. They can be reordered via drag-and-drop.
- Each strip shows: track name, volume fader, pan knob, solo/mute buttons, record arm, FX indicator, peak meter, and gain staging display.

For detailed mixer usage, see [Section 8: Mixing](#8-mixing).

### 2.7 Additional Panels

OpenStudio includes several additional panels accessible via the View menu:

| Panel                    | Access                  | Description                                    |
|--------------------------|-------------------------|------------------------------------------------|
| Navigate Workspace & Clips | View menu / Command Palette | Keyboard access to panels and active arrangement tracks/clips (development) |
| Virtual MIDI Keyboard    | `Alt+B`                 | 88-key on-screen MIDI keyboard                 |
| Undo History             | `Ctrl+Alt+Z`            | Scrollable history of all undo/redo actions     |
| Region/Marker Manager    | View menu               | List and manage all markers and regions         |
| Clip Properties          | `F2`                    | Detailed properties of the selected clip        |
| Big Clock                | View menu               | Large timecode display                          |
| Render Queue             | View menu               | Queue and manage multiple render jobs           |
| Routing Matrix           | View menu               | Visual signal routing between tracks/buses      |
| Media Explorer           | View menu               | Browse/import media and audition audio with seek and level controls (development) |
| Project Manager / Media Pool | File menu / Command Palette | Search tracks, media, groups, FX and floating editors (development) |
| Loudness Meter           | View > Metering         | LUFS loudness measurement                       |
| Spectrum Analyzer        | View > Metering         | Frequency spectrum display                      |
| Phase Correlation Meter  | View > Metering         | Stereo phase correlation                        |
| Video Window             | View menu               | Video playback for scoring to picture           |
| Script Editor            | View menu               | Lua scripting environment                       |
| Toolbar Editor           | View menu               | Customize toolbar layout                        |
| Command Palette          | `Ctrl+Shift+P`          | Fuzzy search for any action in the application  |
| Help Reference           | `F1`                    | Searchable in-app reference for controls and features |
| Keyboard, Mouse & Trackpad | Help menu               | Searchable reference, input profiles, and custom scoped rebinding |

### 2.8 Keyboard navigation and readable layouts (development)

On Mac, use `Tab` and `Shift+Tab` to move between controls in **Audio
Settings** and the standalone **Plugin Browser**. Moving past the last
control returns to the first. Use `Escape` to close the window with the
default shortcuts. Editors that use `Tab` for indentation keep that behavior.

Use **View > Navigate Workspace & Clips…** to move focus to visible track controls,
Timeline, transport, Mixer, docked MIDI editor or main toolbar. Search by track or
clip name, track notes and audio/MIDI type. **Reveal** selects and scrolls to an
active arrangement item, expanding hidden parent folders with Undo. **Edit MIDI**
opens the actual Piano Roll and moves focus there. Retained takes and external
assets remain in Project Manager / Media Pool. The list initially shows up to
100 matches; search more precisely or choose **Show next 100 entries**.

Keyboard Tab reaches **Skip to timeline** and **Navigate tracks and clips** at the
start of the main window. The action catalog also offers **Focus Track Controls**,
**Focus Timeline**, **Focus Transport**, **Focus Mixer**, **Focus MIDI Editor** and
**Focus Main Toolbar**. These have no new default bindings, so they do not take
vendor-profile keys. Assign bindings in Keyboard, Mouse & Trackpad if useful.
Closing the navigator moves focus after its dialog has retired. Selection text
exposes clip names, tracks and timing without announcing every playback frame.

Focus the **Resize track panel** separator and use Left/Right; focus the **Resize
Piano Roll editor** or Mixer grip and use Up/Down. Shift uses a larger step;
Home/End select the allowed bounds and double-click resets the size. Pointer
Escape cancels a drag. The MIDI lower-zone preference can reach 96 px; available
space may further allocate panel sizes and scrolling keeps open panels reachable.

Dialogs now constrain their outer width/height to the viewport; long content
scrolls. Shared form controls retain explicit names, required/error states and
help/error descriptions. Loading buttons keep their names, toggles expose Off as
well as On, and tabs use selection semantics. Inside a dialog, Space activates a
focused button or checkbox. Outside dialogs, the effective Play binding retains
its established transport precedence on non-text controls. Escape and other
bindings still follow the selected profile/custom overrides.

**Options > Preferences > Display** persists **UI Font Scale** (75–150%),
**Interface motion** (Follow system / Reduce motion / Full motion) and **Larger
toolbar and navigation controls** locally. Motion controls the shared dialog/panel
transitions and recording indicator, with a static indicator in reduced mode.
Comfortable controls increases the main toolbar, transport and new navigation /
guide hit areas. Relative-size text follows font scale; fixed-pixel canvas art
and native/plugin editors keep their own sizing. These changes do not establish
complete application-wide screen-reader support or WCAG conformance; native
WebView, physical assistive-technology and platform acceptance remain separate.

---

## 3. Working with Tracks

### 3.1 Track Types

OpenStudio supports several track types:

| Type        | Description                                                      |
|-------------|------------------------------------------------------------------|
| **Audio**   | Records and plays back audio files. Supports stereo/mono input.  |
| **MIDI**    | Records and plays back MIDI data. No audio processing.           |
| **Instrument** | MIDI track with a virtual instrument (VSTi) plugin loaded.    |
| **Bus/Group** | Receives audio from track sends. Used for submixing, parallel processing, and effects returns. |
| **Folder**  | Organizational container that can hold other tracks. Does not carry audio. |

### 3.2 Creating Tracks

There are several ways to add tracks:

| Method                          | Shortcut/Action                                        |
|---------------------------------|--------------------------------------------------------|
| New Audio Track                 | `Ctrl+T` or Insert > New Audio Track                   |
| New MIDI Track                  | `Ctrl+Shift+T` or Insert > New MIDI Track              |
| Virtual Instrument on New Track | Insert > Virtual Instrument on New Track...             |
| Quick Add Instrument Track      | `Ctrl+Shift+I`                                         |
| New Bus/Group Track             | Insert > New Bus/Group Track                           |
| New Folder Track                | Insert > New Folder Track                              |
| Create Bus from Selected Tracks | Insert > Create Bus from Selected Tracks               |
| Insert Multiple Tracks          | Insert > Insert Multiple Tracks...                     |

In **Insert > Insert Multiple Tracks...**, choose a whole number from 1 to 128.
The suggested naming prefix follows the track type until you type your own.
You can also right-click empty space in the track list and choose **Add Multiple Tracks...**. Both routes open the same dialog. Undo removes the entire batch in one step. Redo restores the track IDs and names.

When creating an Instrument track, the Plugin Browser automatically opens so you can select a virtual instrument (VST3).

### 3.3 Selecting Tracks

- **Single select**: Click on a track header in the TCP.
- **Add to selection**: `Ctrl+Click` on additional track headers.
- **Range select**: `Shift+Click` to select all tracks between the last selected track and the clicked track.
- **Select all**: `Ctrl+A`
- **Deselect all**: `Esc` or click empty space in the TCP or Mixer.

### 3.4 Renaming Tracks

1. Double-click on the track name in the Track Header.
2. Type the new name.
3. Press `Enter` or click away to confirm.

### 3.5 Reordering Tracks

Tracks can be reordered by drag-and-drop in both the Track Control Panel and the Mixer:

1. Hover over the drag handle on the track header (the grip dots area).
2. Click and drag the track to the desired position.
3. Release to drop.

Track reordering can also be done via Lua scripting using `openstudio.reorderTrack(fromIndex, toIndex)`.

### 3.6 Track Colors

Each track can be assigned a custom color:

1. Click the colored vertical bar on the left edge of the track header.
2. Select a color from the palette.
3. The color is applied to the track header, timeline clips, and mixer channel strip.

You can also set track colors via the right-click context menu on a track header.

### 3.7 Track Properties

Each track has the following configurable properties:

| Property          | Description                                                          |
|-------------------|----------------------------------------------------------------------|
| Name              | Display name of the track                                            |
| Color             | Visual color for identification                                      |
| Volume            | Output level in dB (-60 to +12 dB)                                  |
| Pan               | Stereo position (-1.0 left to +1.0 right)                           |
| Mute              | Silences the track output                                            |
| Solo              | Isolates the track (mutes all non-soloed tracks)                     |
| Record Arm        | Enables recording and, by default, monitors live audio                |
| Record Safe       | Prevents accidental recording on the track                           |
| Input Monitoring  | Lets you hear a disarmed audio input in Automatic or Manual mode      |
| Input Channel     | Which audio input channels to use for recording                      |
| FX Bypass         | Bypasses all effects on the track                                    |
| Frozen            | Freezes the track (renders FX to audio for CPU savings)              |
| Icon              | Custom icon displayed next to the track name                         |
| Notes             | Free-text notes attached to the track                                |

### 3.8 Track Context Menu

Right-click a track header to open its menu. Use Up or Down to move
between available commands, Home or End to jump, Right to enter a
submenu, Left to return and Enter to choose. The configured Close Dialog
shortcut dismisses the menu. Available commands include

- Rename
- Set track color
- Duplicate track
- Remove track
- Add to folder
- Remove from folder
- Track type conversion
- Create group from selection (when multiple tracks selected)
- Solo/Mute/Arm operations

### 3.9 Deleting Tracks

- Select one or more tracks, then press `Delete`.
- Or right-click a track and choose "Remove Track".
- Deleting tracks is undoable with `Ctrl+Z`.

### 3.10 Folder Tracks

Folder tracks provide hierarchical organization:

1. Create a folder track via **Insert > New Folder Track**.
2. Move tracks into the folder:
   - Right-click a track > "Move to Folder" > select the target folder.
   - Or select tracks and use the context menu "Move Selected to Folder".
3. Click the folder's expand/collapse chevron to show or hide child tracks.
4. Folder nesting is supported (folders inside folders). Child tracks are visually indented.

### 3.11 Track Groups

Track groups link multiple tracks so that adjusting one parameter on any member affects all members. This is useful for drum submixes, orchestral sections, or any scenario where multiple tracks should move together.

**Creating a group:**
1. Select multiple tracks (`Ctrl+Click` or `Shift+Click`).
2. Right-click and choose "Create Group from Selected" or use **Insert > Create Bus from Selected Tracks**.
3. The group is assigned a unique color indicator.

**Linked parameters:**
- Volume (relative offset maintained)
- Pan
- Mute
- Solo
- Record Arm
- FX Bypass

**Managing groups:**
- View group membership in the Channel Strip context menu.
- Remove tracks from a group via context menu.
- Delete an entire group via context menu.
- Adjust which parameters are linked via group settings.

### 3.12 VCA Faders

VCA (Voltage Controlled Amplifier) style grouping allows controlling the volume of multiple tracks from a single fader without creating a submix bus. When you adjust a VCA fader, the linked tracks' volumes change proportionally, maintaining relative levels.

### 3.13 Track Freeze

Right-click a track and choose **Freeze Track** to print its processing to a WAV. The print includes the inserts and any rendered effect tail. The track fader, pan, width, mute and sends still work during frozen playback.

Choose **Unfreeze Track** to bring back the source clips and live processing. OpenStudio retains the print for Undo and Redo. If a project uses an older freeze print, unfreeze and freeze the track again to create the new print.

Lua's `openstudio.freezeTrack(trackId)` returns the offline print and its timing. The track menu applies the print to the project and records the change in Undo history.

### 3.14 Track Spacers

For visual organization, you can insert empty spacer rows between tracks:

- **Insert > Track Spacer Below**: Adds a visual spacer below the selected track.
- Spacers do not carry audio and serve only as visual separators.

---

## 4. Recording Audio

### 4.1 Setting Up Inputs

Before recording, configure your audio inputs:

1. Open **Audio Settings** (View > Audio Settings...) and verify your audio device is selected.
2. On each track you want to record:
   - Select the input source using the input dropdown in the Track Header.
   - Choose between **Stereo** (paired channels) or **Mono** (single channel) input mode.
   - Available inputs are determined by your audio interface's channel count.

For example, record guitar on mono input 1, bass on mono 2, drums on stereo
3/4 and vocals on mono 5. This needs five independent inputs. Play each source
separately, check its meter, then record and play back a short take. Check both
sides of the drum track.

The **December 16 development checkout** checks the active device inputs
before starting a take. One unavailable input, even half of a stereo
pair, prevents all armed tracks from starting. When the driver identifies the
inactive channels, the message lists the affected tracks and input numbers.
Choose active inputs or disarm those tracks. If you use input 5, enable inputs
1 through 5 on the interface so the channel numbers match.

### 4.2 Arming Tracks for Recording

- Before arming a microphone, use headphones with the speakers off or mute the track to avoid feedback.
- Click the **Record Arm** button (red circle) on each track you want to record.
- A track must be armed before recording can begin.
- The Record button in the Transport Bar will be disabled if no tracks are armed.
- Multiple tracks can be armed simultaneously for multi-track recording.

### 4.3 Input Monitoring

By default, **Record Arm** sends live audio through the track's effects and
mixer while stopped, playing or recording. Arm a guitar track to hear NAM
Rack. The WAV stays dry. The buffer, driver and effects all affect latency.

In the development build, stop the transport and open
**Options → Preferences → General → Audio input monitoring**. The choice
applies across projects on this computer. It leaves MIDI, saved track settings
and your interface mixer unchanged.

- **Automatic (when armed)** is the default. While armed, click **Monitor**
  (the headphones button) to silence the live return immediately while
  recording continues. Click again to resume. Disarming clears this override.
  To listen independently of record arm, turn on **Monitor** while disarmed.
- **Manual (Monitor button)** lets you decide which live inputs to hear. For
  example, arm guitar, bass, stereo drums and vocals and enable **Monitor**
  on just the guitar and bass tracks to hear their amps.
- **Direct (audio interface)** silences all software returns of live audio,
  including tracks with **Monitor** enabled. Set up the mix on your interface.
  Recorded clips still play. For a live NAM Rack audition, use Automatic or
  Manual and enable the software return. Direct disables that control.

An armed audio track still records and shows its dry input level when software
monitoring is off. **Mute** also silences clips on that track. For playback
alone, disarm the track, turn off **Monitor** and unmute it. If you use the
interface mixer, turn down its direct input there. For several selected
tracks, **Help → Command Palette → Toggle Selected Track Input Monitoring**
toggles the live return on eligible tracks. In Direct mode the command
leaves audio tracks alone. An unavailable hardware input does not substitute
the track's playback level for the dry input meter.

When you reopen a project, OpenStudio restores saved record arm and monitoring
after routing and effects are ready. If the project opens with effects bypassed
or reports a routing or effects problem, check the signal path before
re-enabling those controls.

### 4.4 Recording

1. Arm the desired track(s).
2. Position the playhead where you want recording to begin.
3. Press the **Record** button in the Transport Bar or press `R` (`Ctrl+R` and numpad `*` are aliases). Press `R` again to finish the recording.
4. The transport status changes to `[Recording]` and a red dot indicator appears.
5. Perform your recording.
6. Press `Space` or the **Stop** button to end recording.
7. In the development build, OpenStudio selects all the new audio and MIDI
   clips together as soon as they appear on the timeline.

To discard a take, press `Delete` after **Stop** (OpenStudio timeline
defaults). You can press it once while the recording is still being saved.
For a complete take, OpenStudio applies that request to the new clips.
One **Undo** restores the group. Selecting something else before the clips
arrive cancels the queued Delete and preserves your new selection.
An empty, incomplete or failed take protects the prior selection or surviving
clips. Select the items again to delete them deliberately. Save and recovery
wait for Stop to finish. Wait until the take appears before changing projects,
closing the project or starting a render.

Recorded audio files are saved as WAV files in `Documents/OpenStudio/Audio` by default
and referenced by the project. Collect the project media when making a portable copy.

**Recording preparation and completion (development):** starting a take prepares its
files and recording buffers in the background. A fresh start keeps transport
stopped until the armed inputs are ready; Stop cancels a pending start. Changing
the device or armed inputs during preparation rejects that start. When you stop
an active take, capture ends immediately and the interface stays available while
audio files finish draining and MIDI files are written. The new clips appear
when that work completes. A loop pass keeps recording into the current take
until its replacement is ready; sample-exact loop boundaries are not guaranteed.
Closing the app waits for owned recording file work. These changes do not remove
physical drive stalls or qualify 96 kHz/16-sample operation.

**Storage pressure and input gaps (development)**

OpenStudio reserves 16 seconds of recording data when the armed tracks together
need at most 32 MiB for that reserve and the memory is available. The five-input
example at 48 kHz uses about 15 MiB. Otherwise OpenStudio tries a four-second
reserve for every track. Prepared, active and finishing takes share a 512 MiB
PCM-buffer budget. Recording starts only when the entire group fits.
The reserve adds no monitoring latency. File checkpoints can wait while queued
audio catches up. If the disk falls too far behind, the storage warning appears
and the take retains the uninterrupted audio up to the first loss.

If an input interval is missing or repeated inside a take, **Recording interrupted:
input gap** reports it and that take stops accepting further audio. Stop to finish
the available audio, check the audio setup, then start another take. Other tracks
and monitoring continue. Normal loop replacement starts a new take; this does
not guarantee a sample-exact loop boundary or recover missing input.

**Live waveform navigation (development):** recording waveforms continue refreshing while you scroll or zoom, including a held ruler gesture. Newly revealed areas may briefly use an earlier preview while current detail arrives. Holding the ruler still keeps automatic following paused until the gesture ends.

### 4.5 Record Modes

OpenStudio offers three record modes, configurable via **Options > Record Mode**:

| Mode        | Behavior                                                              |
|-------------|-----------------------------------------------------------------------|
| **Normal**  | Creates a new clip on the armed track. Existing clips are preserved.  |
| **Overdub** | Records a new layer (take) over existing clips. Both are preserved for comping. |
| **Replace** | Trims editable audio inside the active pass and retains both sides of a longer clip. |

In Replace, locked items and material owned by other editors, including
active comp sessions and linked picture, keep their original geometry. Check
any reported overlap before playback. **Undo** restores the pre-recording
layout. Deleting the new item alone leaves the edit in place.

The current record mode is displayed as a badge in the Transport Bar when not set to Normal.

### 4.6 Loop recording and timed dialogue

A time selection alone does not limit what Record captures. To record
several passes of a section, set a loop range on the ruler, turn on Loop,
arm the tracks and start recording. Playback wraps at the loop boundary.
For a timed voice replacement, use a dialogue cue and its recording controls.
The cue defines the in and out points independently of the loop.

### 4.7 Takes and Comping

Multiple loop passes within one recording session form one clip with alternate
takes. The last pass is both the visible item and the playback source; earlier
passes remain available. Separate recording sessions normally create separate
clips rather than automatically joining an earlier take stack.

For audio-only cycle recording, OpenStudio captures one source file per armed
track. Each take keeps its own start and length in that source. Starting or
stopping partway through the loop preserves the partial take. Stop before moving the cursor or
changing the loop. The loop must span at least one audio buffer.

**Take lanes & comping (November 11 development checkout):**

1. Select an audio clip and open **Edit > Take Lanes & Comping...**. The same
   action is in Command Palette and the Clip Properties panel. To combine
   existing clips first, run **Implode Clips into Takes** from Command Palette.
2. Each waveform lane represents a retained source. Drag horizontally across a
   lane to use that passage. **Use all** chooses its available duration. Short
   takes cannot replace a later passage with silence.
3. For keyboard editing, choose **Take**, enter **Start** and **End** in seconds,
   then choose **Use range**. Times are relative to the stack's project start.
4. **Audition take** plays the chosen range from that source, including its
   source offset. Audition uses the native output at an initial −12 dB and
   bypasses clip/track FX; it leaves project transport alone. Stop audition or
   close the editor to stop it. A missing file/device reports an error.
5. **Crossfade (ms)** sets a 0–50 ms linear handoff, initially 5 ms. **Apply
   crossfade** changes existing joins; a swipe also applies the current setting.
   Joins are bounded by available source audio. Original gain envelopes and
   source fade curves remain active. Listening acceptance is separate from the
   numerical envelope checks.
6. Each swipe, crossfade change, flatten or restore is one Undo step. The editor's
   Undo/Redo buttons and effective profile keyboard shortcuts use project
   history; focused number/text fields keep their normal text-editing commands.
7. **Flatten comp** keeps the resulting ordinary timeline clips and releases
   their comp grouping. It retains the original source bank for recovery; it
   does not bounce a new single audio file. **Restore original takes** replaces
   the comp pieces with the original stack and is itself undoable.

Comp pieces play and export through the ordinary clip path. Source files are
never rewritten. Comp/source banks are saved in projects, protected from project
cleanup and included in missing-media relinking. Track copies receive independent
comp identities. If pieces are edited outside this editor, range replacement
pauses to protect those edits; flatten to keep them or restore the original.
Recording, track freeze and global/item locks prevent comp edits.

**Richer comping (November 16 development checkout):** **Show timeline lanes**
expands this stack under its track; drag across an inline take to choose a range.
**Edit comp / playlists…** returns to the numeric/keyboard editor. Collapse hides
the lanes; the expanded stack is saved with the project and supports Undo.

Enter **Playlist name** and choose **Save new playlist** to retain up to 16 named
region/crossfade versions sharing the original source bank. **Comp playlist**
recalls a version. Later edits change the working comp; **Update playlist** saves
those changes explicitly. Rename and Delete affect only the saved version and
are undoable. Relinking and project collection retain all playlists and sources.

With transport stopped, **Bounce comp to one file** replaces the unchanged comp
with a unique stereo float WAV before track FX, retaining clip gain and handoffs.
Track FX then run once on the bounced item. Sources/playlists remain available;
Undo restores the pieces, Redo reuses the file, and Restore original takes still
restores the original stack. **Cancel bounce**, source changes and project
replacement prevent late application. A native publication failure restores the
comp. Bounce supports up to 30 minutes at 44.1/48/88.2/96 kHz. Render transformed
speed/pitch/reversed takes to audio first. Use project collection to carry cached
bounce audio to another computer. Listening acceptance remains deferred.

The editor supports up to 128 sources and 2048 regions per comp. See
[the comping contract](take-comping.md) for protection and bounce limits. Existing
**Explode Takes to New Tracks** and **Implode Clips into Takes** are available in
Command Palette without default shortcuts. These changes describe the development
checkout and are not a claim about an already released installer.

---

## 5. Recording MIDI

### 5.1 MIDI Device Setup

OpenStudio automatically detects connected MIDI devices:

- MIDI devices are listed in the Track Header's MIDI input selector.
- Select a MIDI device from the dropdown on a MIDI or Instrument track.
- Available devices can be queried via Lua: `openstudio.getMIDIDevices()`.

In the development build, OpenStudio keeps the selected MIDI input and output
names while checking devices. **(checking)** means detection is in progress,
**(unavailable)** means the device was absent from the last list, and
**(unverified)** means OpenStudio could not read the list. Focus the selector
to refresh it.

If a USB MIDI input drops out, reconnect it and let OpenStudio try to reopen
it automatically. Play a note or hit a pad and watch the armed track's meter.
If it stays idle, stop playback and recording, then click **Reconnect** beside
the MIDI input. With **All Inputs**, choose the affected device from the
reconnect menu. This reopens that port for all tracks and keeps their device
and channel choices. Record again to replace any missed notes.

When similarly named ports appear together, OpenStudio keeps the device
identifier for that session. If the original port is ambiguous, stop and
verify the correct device before continuing. Projects store display names,
so double-check identical controllers after a fresh launch.

Track Routing > MIDI hardware output > Same-key overlap defaults to Raw note messages. Merge overlapping keys sends the first note-on and last note-off for each channel/key, suppressing intermediate retriggers. Changes take effect after held keys are released. This setting is saved with the track and supports Undo/Redo. It affects one track's hardware output; use separate MIDI channels for independent tracks sharing a receiver. Controllers and aftertouch pass through. Relative RPN reconstruction without a known absolute baseline is skipped rather than inventing receiver state.

If the hardware MIDI queue loses messages, the sender discards the compromised backlog, releases sustain/sostenuto and notes on channels used by that track, resets overlap ownership, then resumes fresh events. Disconnecting or removing the track also releases its used channels. The routing window reports dropped messages, recovery resets and oversized messages; counts are temporary and reset when the track processor is recreated. Use separate channels for tracks sharing a receiver: channel-wide recovery can stop other voices using that same channel. This prevents retaining known stale ownership after a queue loss; it cannot restore discarded performance events or guarantee a device/driver response.


### 5.2 Recording MIDI

1. Create a MIDI track (`Ctrl+Shift+T`) or an Instrument track (`Ctrl+Shift+I`).
2. If using an Instrument track, select a virtual instrument via the Plugin Browser.
3. Select your MIDI input device on the track.
4. Arm the track for recording.
5. Play a note and check the armed track's meter. Instrument tracks accept live
   notes automatically. On a MIDI track, enable input monitoring to hear a
   connected instrument. Meter activity confirms input even without sound.
6. Press Record (`R`, also `Ctrl+R` or numpad `*`) and play your MIDI controller.
7. Press **Stop** or `R` again to finish. The new MIDI clip contains the
   recorded notes and controller data. Polyphonic aftertouch, channel
   pressure, program changes and release velocity survive save and MIDI
   export. The receiving instrument determines how pressure affects sound.
   To recover missing pressure in an older clip, import the original
   recording on a separate MIDI track if the raw MIDI file contains it.

In the development build, **No MIDI events recorded** identifies armed tracks
that received no events, even if other tracks recorded audio. Check the device
and MIDI channel, then play a note before the next take. A controller-only
take can contain events without any notes.

### 5.3 Step Input

Step input allows you to enter MIDI notes one at a time using your computer keyboard, rather than playing in real-time:

1. Open the Piano Roll for a MIDI clip (double-click the clip).
2. Enable **Step Input** mode in the Piano Roll toolbar.
3. Select the **step size** (1/4, 1/8, 1/16, or 1/32 note).
4. Set the **octave** for keyboard input.
5. Press letter keys (`C`, `D`, `E`, `F`, `G`, `A`, `B`) to insert notes.
6. The cursor advances by the step size after each note.

### 5.4 Virtual MIDI Keyboard

OpenStudio includes an 88-key on-screen MIDI keyboard:

- Toggle with `Alt+B` or **View > Show Virtual MIDI Keyboard**.
- Click keys to send MIDI notes to the selected MIDI/Instrument track.
- Useful when you do not have a physical MIDI controller.

### 5.5 MIDI Learn

MIDI Learn allows you to map physical MIDI controller knobs, faders, and buttons to OpenStudio parameters:

1. Right-click a parameter (e.g., a track fader or plugin knob).
2. Select "MIDI Learn" from the context menu.
3. Move the desired knob or fader on your MIDI controller.
4. The mapping is established and the physical control now adjusts the parameter.

---

## 6. Editing

### 6.1 Selection

**Clip selection:**
- Click a clip to select it.
- Primary+click to add/remove a clip from the selection (`Primary` is Ctrl on Windows/Linux and Command on macOS).
- Plain-drag empty timeline space to marquee-select every audio or MIDI clip intersecting the rectangle.
- Click empty timeline background to deselect all clips.
- `Ctrl+Shift+A` to select all clips.
- `Esc` to deselect all.

**Track selection:**
- Click a track header to select it.
- `Ctrl+Click` for multi-select.
- `Shift+Click` for range select.
- `Ctrl+A` to select all tracks.

**Time selection:**
- Primary+drag on the timeline background creates a time selection; Shift+drag on the ruler sets or extends it (`Primary` is Ctrl on Windows/Linux and Command on macOS). Plain horizontal ruler drag changes the separate project/loop range and leaves the edit selection unchanged. These are OpenStudio-profile defaults; custom mappings take priority.
- The time selection is highlighted as a blue shaded region. A timeline label shows its start, end and duration, with **Select clips inside**, **Set loop** and **Clear** actions. Cyan clip outlines indicate selected clips instead. In the default OpenStudio mouse profile, Ctrl/Command+drag on a clip body copies it; Ctrl/Command+Shift+drag slips its source contents. A persistent **Source offset +N s** label describes the clip trim, not an active gesture.
- Time selections are used for rendering bounds and editing operations.

### 6.2 Moving Clips

- Click and drag a clip to move it to a new position or track.
- A click selects without moving or trimming the clip, even when it is off-grid. Small pointer movements below four screen pixels also count as a click.
- When snap is enabled, the clip snaps to grid lines.
- Hold `Primary` while dragging to copy the selected clip group with one Undo step. Half-transparent previews show its destination while originals stay in place. If compatible destination tracks must be appended, their span preserves source row order and gaps.
- Hold `Shift` while dragging to lock movement to the first axis that crosses the drag threshold.
- Hold `Alt`/`Option` while dragging to bypass snapping.
- Multi-selected clips move together as a group.
- In the development checkout, dropping on a track body moves compatible clips
  there. Dropping on a highlighted divider inserts destination tracks at that
  position with one Undo; a selection spanning several source rows creates one
  new row per source row in the same order. Dropping MIDI over an audio track
  creates a compatible MIDI row below rather than changing the audio track.

### 6.3 Splitting Clips

Split a clip into two separate clips at a specific point:

- **At playhead**: Select a clip and press `S`, or use **Edit > Split at Cursor**.
- **Using Split Tool**: Press `B` to activate the Split Tool, then click on a clip where you want to split.
- **At time selection**: Use **Edit > Split at Time Selection** to split all clips at the time selection boundaries.

Split operations are undoable with `Ctrl+Z`.

### 6.4 Trimming Clips

Trim the start or end of a clip to reveal or hide content:

1. Hover over the left or right edge of a clip in Select tool mode (cursor changes to a resize arrow).
2. Click and drag the edge inward to shorten the clip, or outward to extend it (revealing previously trimmed content).
3. If snap is enabled, the trim point snaps to the grid.

**Note**: Trimming is non-destructive. The original audio data is preserved; only the visible portion changes.

### 6.5 Slip Editing

Slip editing moves the audio content within a clip without changing the clip's position on the timeline:

1. Hold `Primary+Shift` and drag within a clip (`Primary` is Ctrl on Windows/Linux and Command on macOS).
2. The clip's boundaries stay fixed, but the audio content slides earlier or later within the clip.
3. This is useful for adjusting the timing of audio relative to the clip boundaries.

### 6.6 Fade In/Fade Out

Each clip has adjustable fade-in and fade-out regions:

1. Hover over the top-left corner of a clip to see the fade-in handle.
2. Hover over the top-right corner to see the fade-out handle.
3. Drag the handle inward to create or extend the fade.
4. The fade is displayed as a curved line on the clip.

**Auto-Crossfade**: When enabled (toggle in Main Toolbar or View menu), overlapping clips on the same track automatically create crossfades.

**Crossfade selected clips (development):** Select overlapping audio clips on one
track and use **Crossfade Selected Audio Clips** in the clip context menu, or
`Shift+X` in the OpenStudio Timeline profile. The clips remain separate, and the
whole operation is one Undo step. Adjoining clips hand off across their overlap;
a contained replacement fades in and back out while the underlying clip returns.
Same-start, same-end, coincident and nested/multiple overlaps share a consistent
handoff sequence, with later-starting clips taking foreground priority. Coincident
items follow their arrangement stack order. No source files are rewritten.

**Edit Selected Crossfade...** opens the resulting gain-curve preview from any
member of an existing crossfade, including a split fragment. Choose incoming/outgoing curves and automatic or custom
handoff lengths; lengths are bounded to prevent colliding transitions. Automatic
uses the available overlap for adjoining clips and the configured default short
crossfade length for contained entry/exit. Crossfades are an independent gain
layer: existing manual clip fades and gain-envelope points remain active and
unchanged. Reapplying replaces the affected existing crossfades together. If linked
partners are not selected, the editor lists the affected clips before applying.
**Remove Crossfade** removes the listed linked layers and restores manual gain
behavior, with Undo. Layers survive project save/load, trim/untrim, move, split
and time stretch. Copies keep their curves in independent groups, so editing or
removing their crossfade does not change the originals. Other input profiles/custom
bindings can change the shortcut.

For an audio clip's gain envelope, Shift+click the clip to add a point. Drag an
existing point to change its time and gain; right-click a point to remove it.

### 6.7 Undo and Redo

OpenStudio provides comprehensive undo/redo support for virtually all editing operations:

- **Undo**: `Ctrl+Z`
- **Redo**: `Ctrl+Shift+Z`

The undo history can be viewed via **View > Undo History** (`Ctrl+Alt+Z`), which shows a scrollable list of all operations. Click any item in the history to jump to that state.

Operations tracked by undo include:
- Adding, removing, moving, splitting, resizing clips
- Changing clip properties (volume, pan, fades, color, mute, lock, group, reverse)
- Paste, nudge, quantize, normalize operations
- Time selection operations (cut, delete, insert silence)
- Razor edit content deletion
- Track property changes (name, color, volume, pan, mute, solo, armed)

### 6.8 Clipboard Operations

| Operation | Shortcut   | Description                              |
|-----------|------------|------------------------------------------|
| Cut       | `Ctrl+X`   | Remove selected clips and place on clipboard |
| Copy      | `Ctrl+C`   | Copy selected clips to clipboard          |
| Paste     | `Ctrl+V`   | Paste clips from clipboard at playhead    |

Clipboard operations support:
- Single clip copy/paste
- Multi-clip copy/paste (preserves relative track positions)
- Copy/Cut within time selection

`Ctrl+D` duplicates the selected clips by one shared time offset: the span from
the earliest selected start to the latest selected end. Relative gaps and track
positions stay intact instead of each clip moving by its own length. Hold Ctrl
(Command on macOS) while dragging a selected clip to copy the entire selected
group. The complete audio/MIDI preview is shown at 50% opacity; the originals
stay in place. Release to commit one Undo step, or press Escape to cancel.

Holding Ctrl/Command while dragging a selected track header copies the entire
selected track group, including its clips, settings and FX. Drop on another row
to insert the copies before it. The track preview also shows 50% opacity, and
the whole operation is one Undo step.

### 6.9 Nudging Clips

Move selected clips by small increments:

| Action          | Shortcut     | Description                    |
|-----------------|--------------|--------------------------------|
| Nudge Left      | `Left`       | Move clip(s) left by grid unit |
| Nudge Right     | `Right`      | Move clip(s) right by grid unit|
| Nudge Left Fine | `Ctrl+Left`  | Move clip(s) left by fine amount |
| Nudge Right Fine| `Ctrl+Right` | Move clip(s) right by fine amount |

### 6.10 Time Selection Operations

When a time selection is active, the following operations are available:

| Operation                      | Description                                          |
|--------------------------------|------------------------------------------------------|
| Cut within Time Selection      | Removes content in the time selection from all tracks |
| Copy within Time Selection     | Copies content within the time selection              |
| Delete within Time Selection   | Deletes content and ripples subsequent clips earlier  |
| Insert Silence                 | Inserts silence at the time selection, pushing content later |
| Split at Time Selection        | Splits all clips at both edges of the time selection  |
| Set Loop to Selection          | Sets the loop region to match the time selection (`Ctrl+L`) |

### 6.11 Razor Editing

Razor editing provides a fast way to select and delete specific regions across multiple tracks:

1. Hold `Alt`/`Option` and drag on the timeline background to create a razor selection area.
2. The razor area appears as a semi-transparent highlight.
3. Press `Delete` or use **Edit > Delete Razor Edit Content** to remove the content within the razor areas.
4. Run **Clear Razor Edits** from the Command Palette to dismiss the razor selection without deleting.

Deleting razor-edit content currently leaves a gap; it does not apply ripple mode.

### 6.12 Ripple Editing

Ripple editing determines how clips shift when content is deleted or inserted:

| Mode           | Behavior                                                     |
|----------------|--------------------------------------------------------------|
| **Off**        | Clips remain in place when content is deleted (leaves gaps). |
| **Per Track**  | Subsequent clips on the same track shift to fill gaps.       |
| **All Tracks** | Subsequent clips on all tracks shift to fill gaps.           |

A simultaneous multitrack take closes one gap in **All Tracks** mode.
Overlapping deleted ranges count once. **Per Track** combines ranges on
each affected track separately. Locked, frozen and linked picture material
stays in place. The same rule applies to Cut and Delete on selected items.

Set ripple mode via **Options > Ripple Editing** or the Preferences dialog.

### 6.13 Clip Properties

In a small window, scroll inside Clip Properties to reach the last clip
settings. The header stays in the workspace so you can close the panel
without changing Snap. When a second panel is open, the available height
follows the workspace.

**Toggle Clip Mute**: Select a clip and press `U` to toggle its mute state.

**Toggle Clip Lock**: Locked clips cannot be moved, resized, or deleted. Toggle via **Edit > Toggle Clip Lock** or the context menu.

**Clip Volume**: Each clip has an independent volume setting (in dB) adjustable via the Clip Properties panel (`F2`).

**Reverse Clip**: Reverses the audio content of a clip. Available via **Edit > Reverse Clip** or the context menu.

**Normalize**: Adjusts clip volume so the peak level reaches 0 dB. Use **Edit > Normalize Selected Clips**.

### 6.14 Grouping Clips

Group multiple clips so they move and edit together:

- **Group**: Select clips, then `Ctrl+G` or **Edit > Group Selected Clips**.
- **Ungroup**: Select grouped clips, then `Ctrl+Shift+G` or **Edit > Ungroup Selected Clips**.

### 6.15 Quantize Clips

Align clip start positions to the grid:

- Select clips and use **Edit > Quantize Items to Grid**.
- Clips snap to the nearest grid position based on the current grid size.

### 6.16 Dynamic Split

Dynamic Split cuts an audio clip at detected transients.

- Select an editable audio clip and choose **Edit > Dynamic Split...**.
- Set **Sensitivity** and **Min Gap**, then click **Detect Transients** to review the suggested points.
- Click **Split at … Points** to apply the cuts. One Undo restores the original clip and its selection. Redo restores the same pieces.

### 6.17 Transient Navigation

Navigate between transients in a selected audio clip:

- **Next Transient**: `Tab`
- **Previous Transient**: `Shift+Tab`

The playhead jumps to the next or previous transient position within the selected clip.

### 6.18 Free Item Positioning

When enabled via **View > Free Item Positioning**, clips can be placed at any vertical position within a track lane, rather than being confined to a single row. This is useful for arranging overlapping clips visually.

### 6.19 Detecting Clip Tempo (development)

**First import in a new project** · Import a recording, or select several stems
together to start them on separate tracks at the same position. An untouched
tempo starts at 120 BPM. OpenStudio analyzes eligible sources on this device
and offers one result for the group. Deliberately entering 120 counts as a
choice. A project with a chosen tempo keeps it.

In **Project Settings → First audio import on this device**, choose **Detect and ask**
(the default), **Auto if clear** or **Keep project BPM**. The preference is local.
The accepted tempo travels with the project. Tap **Review**, choose a rhythm
track and use **Listen with click** if both a slower and faster pulse fit.
**Use** changes the grid. **Keep tempo** dismisses the suggestion. Undoing an
accepted tempo leaves the imported audio in place. No audio is trimmed or
stretched and the first attack is never treated as a guaranteed downbeat.
If no steady beat is found, press **Tap beat** at least twice. Continue tapping
to average the spacing. Press **Use** to commit the displayed BPM as one manual
change. A read error prevents automatic adoption for the whole batch.
For a changing tempo or a short pickup, use manual detection and inspect the grid.

**Manual detection**

Right-click an audio or MIDI clip and choose **Detect Tempo...**. You can also
select one clip, open **Help > Command Palette** (`Ctrl+Shift+P` in the OpenStudio
keyboard profile), search for "tempo", and run **Detect Selected Clip Tempo...**.
An intersecting
timeline time selection initializes the range; otherwise the whole retained clip
is selected. Edit Start and End in seconds from the clip start, then **Analyze
range**. Audio analysis compares up to three audible sections with at most 60
seconds of spectral analysis in total. Section buttons show the analyzed ranges
and choose a preview location. MIDI uses retained source tempo metadata when
available, otherwise it compares repeated beat grids in the selected notes.

Review the editable BPM, pulse evidence, section spread and half/double or triplet
candidates. Pulse evidence is a heuristic rather than a probability; neither
automatic path identifies the intended downbeat. Sparse notes, syncopation and
changing tempos can remain ambiguous. **Cancel analysis** stops pending native
analysis without closing the dialog. Closing the dialog or changing its clip also
cancels that work. Tempo analysis uses a separate bounded worker so obsolete
analyses do not queue ahead of waveform requests. You can still enter BPM, **Tap pulse**, or expand
**Set tempo by counting beats in the selected range** when analysis finds no pulse.
For counting, set the range ends on beats and enter the number of intervals:
beat 1 to beat 5 spans four intervals.

**Audition clip + click** plays a separate bounded dry preview, including clip
gain/fades but excluding track/master FX. Set Preview from, choose four or eight
seconds, and adjust First accented click and Group pulses by ear. Source only
keeps the source playing while you tap a new tempo. MIDI uses simple note guide
tones instead of impersonating the track's instrument or effects. Preview level
is bounded; high-rate files may produce a shorter excerpt to keep transfer size
bounded. Stop project playback/recording before starting this separate audition.
The preview uses the WebView/system audio output, which can differ from the
project's selected ASIO or other native audio-device route.

Stop audition, Close, changing clips, hiding the page or leaving its window stops
the preview and rejects stale work. Preview does not seek or start project
transport, alter recording, write source files, or save a tempo/phase change.

**Apply Project Tempo** changes the base BPM in one Undo step. It leaves clip
positions and audio intact and does not apply the estimated beat offset. Existing
tempo markers remain and can override the base tempo along the timeline.

To enter a tempo change, open **View → Region/Marker Manager → Tempo Map**.
Choose **Add at playhead**, confirm its time in seconds and enter the new BPM.
Select a saved time to seek to it. Use the row's edit or delete button to change
it. Add, edit and delete each use ordinary Undo and Redo. The map is saved with
the project. Marker locks and active recording disable tempo edits.

---

### 6.20 Audio Warp & Grooves (development)

Select an audio clip and open **Edit > Audio Warp & Grooves...**, the same action
in Command Palette, or **Audio warp & grooves…** in Clip Properties. This
November 11 development workflow changes timing inside the clip. The existing
item quantise action above moves clip starts only; the existing edge-stretch
gesture remains a uniform whole-file stretch.

1. **Detect transients** analyzes the selected clip's retained source window,
   including its source offset. Lower **Detection threshold** finds more energy
   onsets. Detection replaces interior draft anchors; Undo restores the previous
   draft. This is a timing aid, not a guarantee of the intended musical onset.
2. Add anchors with **New source time (s) > Add marker**, or double-click the
   source waveform. Select a **Marker** to enter source and target seconds.
   Drag target handles in the lower waveform to move an event in time. Keep the
   first anchor at zero and the last source anchor at the source end; editing
   the final target time changes the output duration.
3. Choose a **Musical grid**, **Strength (%)** and **Swing (%)**, then
   **Quantise markers**. The calculation uses the clip's project position and
   the current integrated tempo-marker map. Strength blends from current target
   times toward the grid. Swing amount delays alternate grid steps by up to 49%
   of one step. Endpoints, ordering and supported stretch ratios are protected.
4. **Capture timing groove** saves the current target timing as a repeating
   16-grid-step pattern of offsets measured in quarter notes. Name it, choose it
   under **Timing groove**, and quantise markers on another clip. The editor
   shows that template's retained grid and disables the separate grid control;
   Swing can add alternate-step delay within the combined 49% step limit.
   The project retains up to 64 grooves. Missing pattern slots use straight timing. These
   audio captures carry timing only. Imported MIDI grooves can also contain
   velocity targets; audio anchors ignore those velocity values.
5. **Apply warp** renders the validated map from the retained source to a new
   32-bit float WAV under `Documents/OpenStudio/Audio/Warp`. It updates the
   timeline clip in one project Undo step. Playback and export use that same
   file; source-relative gain envelopes and fades are mapped to the new times.
   Original files are not rewritten, and repeated edits use the retained source.
6. **Cancel render/analysis**, closing the editor, a project change or a change
   to the pending clip rejects stale work. Unused stale render files are
   discarded. Undo/Redo covers local draft edits and groove actions in order;
   an applied warp is a normal project history entry. Editable fields retain
   their normal text-editing shortcuts.
7. **Restore original audio** restores the retained pre-warp audio/timing and
   is undoable. If a rendered clip was trimmed, stretched or otherwise edited
   outside this editor, choose Restore or explicitly **Use current audio as new
   source** before applying a new map. Rebase uses the current audible file/window
   as the new source. Source references remain protected by project cleanup,
   missing-media relinking and project save/load.

**Audition source** and **Audition current clip** use bounded dry native output
without moving project transport. Draft marker changes are heard after Apply;
the visual draft is not realtime audio preview. Initial audition level is −12 dB,
with FX bypassed. Stop audition or close the editor to stop it.

The initial workflow supports native-decoder mono/stereo files at 8–384 kHz,
source/output windows up to 600 seconds, and 2–1024 ordered anchors. Each segment
must remain at least one sample long and between 1/8× and 8× its source length.
Recording, freezing and global/item locks prevent edits. Audio remains at its
rendered absolute timing after later tempo changes; automatic tempo following,
multitrack phase-coherent warp and realtime draft audition remain future work.
The November 16 development checkout adds **Edit > Groove Exchange...** with
version-1 `.osgroove` import/export, a visual pattern and MIDI before/after preview,
MIDI timing/velocity capture, timing/velocity strength and swing. One source pass
in one MIDI clip is edited with native-confirmed Undo/Redo; note lengths, source
bounds, explicit identities and controller times are preserved. Repeated loops
must become a single pass first. Files are limited to 64 KiB / 2–64 steps, with
up to 64 templates per project. Import/Export is also available in the audio-warp
editor; imported timing feeds its existing anchor draft and renderer. See
[Groove exchange](groove-exchange.md) for format, limits and failure behavior.
Listening quality and physical
device behaviour are unasserted here. These are development changes, not a claim
about a released installer.

### 6.21 Clip launcher (November 16 development checkout)

Open **View > Clip Launcher (Session View)**. Add a lane and choose an existing
Audio track, or choose **Add audio track** to create and assign one. Lanes retain
track IDs, so reordering tracks cannot redirect a performance. The grid supports
0–32 lanes, 1–32 scenes and up to 256 populated audio/MIDI slots. The audio
workflow follows; the MIDI extension is described below.

- Click an empty slot or choose **Load selected slot** to choose audio. **Copy
  selected arrangement clip** retains the current clip's file, source window,
  gain and fades in an independent slot. Bounce linked crossfades to one file
  before copying. Native preparation reports missing/unreadable sources.
- Choose **One shot**, **Loop** or **Toggle (retrigger stops)**. Toggle loops until
  retriggered or stopped. Arrow keys select neighbouring slots; Enter activates
  the focused slot. Clicking a playing/queued slot stops/cancels it. The inspector
  also provides separate Launch and Stop controls.
- **Launch quantize** offers Immediate, Quarter bar, Half bar, 1, 2 and 4 bars.
  Timing follows the project meter and tempo map. Scene buttons launch populated
  cells together and stop lanes whose scene cell is empty. Rename the selected
  scene in the inspector. Follow actions are None, Next, Previous, Random or Stop,
  timed in quarter-note beats from the launch, independently of loop wraps.
  Next/Previous/Random choose another playable slot; if none exists they stop.
- A launched audio slot replaces arrangement audio only on its destination and only
  while active, before normal track FX, gain, mute/solo, sends and master routing.
  A one-shot with a later follow action owns a silent gap after its file ends.
  **Stop lane** is quantized; **Stop all / arrangement** returns immediately to
  the arrangement. Transport stop, seek/arrangement-loop wrap and device loss
  stop launches. Closing this panel keeps playback running. Queued, playing,
  stop-queued and source-error indicators come from native state.
- Choose **Capture performance**, perform, then **Finish capture / stop clips**.
  **Insert captured arrangement** places ordinary audio clips in the intervals
  actually played, retaining partial-loop source offsets and owned silent gaps.
  Ordinary arrangement audio in those ranges is replaced; surrounding audio and
  fades are retained. Insertion is one Undo/Redo step. Locked, warped, comped,
  take-stacked or linked-fade items in affected ranges block insertion so their
  edit history is preserved. Use an empty Audio track or flatten/unlock first.

Slot, destination, size, scene-name, follow and quantize edits support Undo/Redo.
Source/destination edits stop current launches during preparation; quantize
changes do not rebuild the sources. Slot media participates in missing-file
relinking and cleanup protection. Project save/load retains the document and
migrates legacy indexed slots, but never restores live playback or an unfinished
capture. Insert a captured take before changing projects or closing the app.
A capture retains at most 4096 intervals; reaching the bound shows a partial-take
warning and requires explicit partial insertion or discard.

This initial workflow plays mono/stereo native-decoder files at source speed,
8–384 kHz, with 10 ms–4 hour source windows. Audio destinations cannot use active ARA, frozen tracks or Audio tracks
containing MIDI clips. MIDI/instrument destinations are supported by the
separate MIDI workflow below. Gate/legato launch and follow probabilities remain follow-ups.

**Experimental tempo-stretch prototype:** use exactly one lane and one populated
audio slot, a 0.1–8-second source window and 48-kHz output. In **Audio timing**,
choose **Tempo stretch (experimental · one slot)**, enter **Loop quarter beats**
(1–64) and **Downbeat source seconds** relative to the trimmed window. Loop/no
follows are enforced; these edits support Undo. Input/output rate must stay 0.5–2.
Launch prepares for at least 250 ms before the chosen quantization, including
Immediate. DSP lookahead is pre-rolled; known tempo markers work, while live base
tempo/map edits stop the prototype and invalidate its take. Stop before relaunching.
The 5-ms tail/head overlap changes the loop seam; sound quality awaits audition.
Capture prints at most 30 seconds of actual pre-track-FX PCM to ordinary audio,
with source/mapping provenance and native-confirmed Undo/Redo. Save/export then
uses that print without stretching it again. Insert before changing projects;
failed writes retain the in-memory take for retry. Multi-slot, other output rates,
transpose and wider modes await a separate go/no-go decision. See
[prototype instructions and limits](realtime-launcher-stretching.md).

**MIDI extension:** select an arrangement MIDI clip, add a lane and choose **Copy
selected arrangement clip**, then assign a MIDI/instrument destination. The slot
retains an independent visible-window/loop snapshot with quarter-note beat timing;
choose Loop or One shot. MIDI follow/toggle/gate/legato modes are outside this
slice. Existing arrangement/live MIDI remains alongside launched notes, through
destination automation, instrument and native FX. Source inline MIDI modifiers
are baked into the copy; later modifier edits do not change it.

MIDI keys and sustain/sostenuto are owned separately from ordinary input. Shared
MIDI 1 channel/key voices wait for both owners to release; channel-wide expression
and pedals remain shared. MIDI capture adds ordinary clips alongside existing
MIDI, retaining chase, expressive messages and exact same-sample releases. Mixed
audio/MIDI capture inserts with one native-confirmed Undo/Redo. Keep the tempo map
unchanged during a take containing MIDI; an edit invalidates that take explicitly.
Projects with pre-existing tempo changes are supported. Source snapshots allow
8,192 projected events per slot and 65,536 per grid; runtime/capture limits report
errors rather than silently discarding note cleanup. See
[MIDI clip launching](midi-clip-launching.md) for supported messages, bounds and
capture semantics. Listening and physical audio/MIDI acceptance remain open;
96 kHz/16-sample deadline qualification remains pending.

Offline export renders the arrangement; insert a captured performance first to
export it. Hardware, native WebView and listening acceptance remain separate.

---

## 7. MIDI Editing

### 7.1 Opening the Piano Roll

Double-click a MIDI clip on the timeline to open the Piano Roll editor. The Piano Roll is a full-featured MIDI note editor rendered using Konva canvas.

### 7.2 Piano Roll Layout

The Piano Roll consists of several areas:

- **Toolbar**: Tool selection (Draw, Select, Erase), step input controls, quantize, scale highlighting options.
- **Piano keyboard**: Vertical piano keyboard on the left (128 notes, C-2 to G8). Click keys to preview notes.
- **Note grid**: The main editing area where notes are displayed as colored rectangles. Color indicates velocity (blue = quiet, green = medium, yellow/red = loud).
- **Note hover (development)**: Hover a note to see its note name, MIDI pitch number
  and velocity, including notes too narrow to contain a label. Leaving the grid or
  starting an edit hides the tooltip.
- **Velocity lane**: Bottom strip showing velocity bars for each note. Drag bars to adjust velocity.
- **CC lane**: Additional lane for MIDI Continuous Controller editing.

### 7.3 Drawing Notes

1. Select the **Draw** tool in the toolbar.
2. Click in the grid to place a note. The note's pitch corresponds to the row, and its time position corresponds to the column.
3. Drag while placing to set the note duration.
4. Notes snap to the grid if snap is enabled.

### 7.4 Selecting Notes

1. Select the **Select** tool.
2. Click a note to select it.
3. `Shift+Click` to add/remove notes from the selection.
4. Click and drag on empty space to rubber-band select multiple notes.
5. Use **MIDI > Select All Notes** to select all notes in the clip.

### 7.5 Editing Notes

- **Move**: Drag selected notes to a new pitch/time position. Ctrl/Cmd+drag keeps each original pitch and moves time only, retaining the existing off-grid placement behavior. Shift+drag keeps each exact start time and moves pitch only. Constraints apply to the selected group; durations, velocities and relative spacing are preserved. Alt/Option+drag copies the notes; the complete copy-and-move is one Undo step.
- **Resize**: Drag the right edge of a note to change its duration.
- **Delete**: Select notes and press `Delete`, or use the **Erase** tool to click-delete individual notes.

### 7.6 Velocity Editing

Note velocity determines how loud a note plays (0-127):

- **Velocity lane**: At the bottom of the Piano Roll, vertical bars represent each note's velocity. Drag bars up/down to adjust.
- **Velocity scaling**: Use MIDI > Velocity +10% or Velocity -10% to scale velocities of selected notes.
- **Color coding**: Notes are color-coded by velocity:
  - Blue = quiet (low velocity)
  - Green/Cyan = medium
  - Yellow = medium-loud
  - Red = loud (high velocity)

### 7.7 CC Lanes

MIDI Continuous Controller (CC) messages can be drawn and edited in CC lanes:

- Click the CC lane dropdown to select a CC number.
- Available presets: CC#1 Modulation, CC#7 Volume, CC#10 Pan, CC#11 Expression, CC#64 Sustain.
- Click and drag in the CC lane to draw CC values.
- CC values range from 0 to 127.

### 7.8 Quantize

Align note start times to the grid:

1. Select notes (or select all with `Ctrl+A` in the Piano Roll).
2. Open **MIDI > Quantize Notes...** to choose the grid, strength, and whether to quantize note ends.
3. Press `Q` to reapply the last-used MIDI quantize settings without reopening the panel.

### 7.9 MIDI Transform Operations

OpenStudio provides several MIDI transform operations available via the Edit and MIDI menus:

| Operation              | Description                                               |
|------------------------|-----------------------------------------------------------|
| Transpose +1 Semitone  | Move selected notes up by one semitone                    |
| Transpose -1 Semitone  | Move selected notes down by one semitone                  |
| Transpose Octave Up    | Move selected notes up by 12 semitones                    |
| Transpose Octave Down  | Move selected notes down by 12 semitones                  |
| Velocity +10%          | Increase velocity of selected notes by 10%                |
| Velocity -10%          | Decrease velocity of selected notes by 10%                |
| Reverse MIDI Notes     | Reverse the order of selected notes in time               |
| Invert MIDI Pitches    | Mirror note pitches around a center point                 |

### 7.10 Scale Highlighting

The Piano Roll can highlight notes that belong to a specific musical scale:

1. Select a **Scale Root** (C, C#, D, ... B) from the toolbar.
2. Select a **Scale Type**:
   - Chromatic (all notes)
   - Major
   - Minor
   - Dorian
   - Mixolydian
   - Pentatonic Major
   - Pentatonic Minor
   - Blues
3. Notes outside the selected scale are displayed with a dimmed background, making it easy to stay in key.

### 7.11 Drum Editor

The development checkout provides **View > Drum Editor & Step Sequencer...**.
The Command Palette's **Toggle Step Sequencer** and **Toggle Drum Editor** open
the same pattern workflow. Piano-roll step input remains a separate note-entry mode.

1. Choose a MIDI/instrument destination, or **Create drum track** to add the full
   **OpenStudio Drums** instrument. Open its track FX editor to adjust the kit,
   articulation mapping, tuning and output routing.
2. Click named lane steps to enable hits. Arrow keys move the selected cell;
   **Enter** toggles it. Select a lane to edit its name, distinct MIDI input note
   or mute state. Stock-kit mapping feedback shows the effective voice, including
   ignored/remapped keys; labels on other instruments are your own mapping.
3. Set **Steps** (4–64), straight or triplet **Step grid**, **Swing (%)** and
   **MIDI channel**. Edit the selected step's **velocity**, **Chance (%)** and
   **Gate (%)**. Swing delays odd steps by up to 49% of one step; gate controls
   the note-off within the following interval. Drum voices can ignore note-off
   according to their kit/articulation settings.
4. **Save pattern** stores a snapshot in the project's library (up to 128).
   Load, copy, delete, clear and new-pattern operations support Undo. Working
   patterns, the library and inserted clip snapshots survive project save/load.
5. Set **Insert at (s)** or **Use playhead**, choose 1–16 **Repeats**, and
   **Preview pattern** or **Audition lane**. Audition renders a separate snapshot
   of the selected track's stock drum instrument, bypasses track/mixer FX and
   folds exclusive piece outputs into stereo. It never starts project transport.
   The output follows the existing preview/master output controls. Phrases are
   limited to 60 seconds/32,768 events, with up to four seconds of tail and a
   final fade; long cymbal/reverb tails can be shortened. **Stop audition**, edits,
   recording, track/project replacement and closing retire pending previews.
   Other instruments/hardware can receive inserted MIDI; isolated audition is
   currently supported for OpenStudio Drums only.
6. **Insert as MIDI** creates ordinary MIDI clips using the current tempo map;
   preview and insertion use the same baked chance results. **New variation**
   changes those results. Extending a clip repeats that baked phrase, rather than
   rerolling chance on every playback. Subsequent tempo edits do not regenerate
   the clip automatically; update or reinsert it deliberately.
7. Select a generated clip and choose **Edit > Edit Selected Drum Pattern...**
   to reopen its snapshot. **Update pattern clip** preserves clip identity and
   uses the saved repeat count; **Insert copy as MIDI** uses the current insertion
   controls. Updating is disabled after piano-roll, trim, loop or mute edits;
   insert a copy to preserve them. Moving or renaming alone does not invalidate
   the pattern. Each insert/update is one Undo step and uses normal MIDI playback
   and export. Reopening a pattern does not silently replace its MIDI.

Arbitrary MIDI-to-grid conversion, live chance rerolls, cross-project pattern
exchange and non-stock instrument audition are outside this initial workflow.
Older enabled generic sequencer patterns retain their original descending pitches;
new patterns use named GM-style lanes.

### 7.12 Multi-Clip MIDI Editing

The Piano Roll supports editing multiple MIDI clips simultaneously:

- When additional clips are loaded, their notes are displayed with distinct color tints (pink, green, yellow, indigo, etc.).
- The primary clip's notes use the standard velocity coloring.
- This allows comparing and editing parts across multiple clips in context.

### 7.13 Composition, articulation maps and note expression (development)

Open **View > Composition & Expression...**. **Edit > MIDI Articulations...**
and **Edit > MIDI Note Expression...** open its corresponding pages. The same
commands appear in the Command Palette and can receive custom bindings; no new
default shortcuts are assigned. Choose a MIDI/instrument destination and source
clip. Form/curve drafts take effect only with their **Save** or **Bake** button;
each applied chord, library, assignment or clip edit supports Undo.

**Chords:** set the project key root and Major, Minor, Dorian or Mixolydian scale.
**Add 1–5–6–4 progression** appends four diatonic regions of four quarter-note
beats each. Select a region, edit its zero-based start, length, root MIDI note,
quality, inversion and velocity, then **Save chord**. **New chord draft** prepares
a region after the current sequence. Chords cannot overlap and invalid/high
voicings are rejected rather than clamped. Key changes revoice diatonic regions
by scale degree; explicitly named chord qualities retain their roots.

The **Chord Track Lane** appears below the arrangement ruler when it contains
regions. It follows project tempo markers, zoom and scroll; click a chord to edit
that region. **View > Chord Track Lane** controls visibility. **Use key in piano
roll** sets the existing scale-highlight/snap controls; snapping notes remains an
explicit piano-roll action.

**Insert chords as MIDI** writes paired notes at current project chord positions,
with 95% gate, into an ordinary MIDI clip. **Update harmony clip** uses that
clip's saved channel and current chord positions; later note/trim/loop/mute edits
disable update so they are preserved. Insert another clip instead. MIDI captures
the current tempo map; later tempo changes update the visual chord lane but do
not automatically regenerate inserted notes. Chord state and generated source
snapshots survive project recall. Other tracks are not automatically reharmonized.

**Articulations:** create a map draft or start with **Stock guitar map draft**.
Maps contain up to 128 named keyswitch, control-change or program entries, each
with an output channel, number/value and 0–500 ms lead. Keyswitch length is
10–200 ms; programs are zero-based. **Save articulation map**, **Assign map to
track**, choose a **Target MIDI note** and **Articulation to bake**, then **Bake
articulation before note**. Existing setup/releases precede an equal-time switch,
which precedes the target onset. Lead cannot precede the clip source and a
keyswitch cannot collide with an existing note on the same key/channel.

The stock guitar map uses MIDI 24–32. Enable the guitar's **Plucked loop** engine
and articulation keys in its FX editor; Legacy does not consume these switches.
Other libraries/devices need their documented mapping. These are ordinary MIDI
messages: changing/deleting a map does not rewrite already baked switches.
A project holds up to 64 maps and retains track assignments. Layout templates
omit project-scoped map assignments; transfer the project to retain definitions.

**Note expression:** choose one note, output channel and integer **Bend range**
(1–96 semitones). Edit Pitch, Pressure and Slide points using the point selector,
position/value fields and Add/Delete buttons; endpoints remain at 0% and 100%.
Curves linearly interpolate and bake at 50 Hz plus explicit anchors, with up to
64 draft points per curve and a 120-second note limit. Existing controller data
is reduced to at most 64 points for draft review; it is unchanged until Bake.

**Bake note expression** writes MIDI 1 pitch bend, channel pressure and CC74,
updates the chosen note's channel and sends neutral resets after release. If a
source ends at note-off, it receives an undoable 1 ms tail so the reset remains
inside its playback window. **Send channel bend range (RPN 0)** optionally writes
absolute range setup before the onset; it also affects subsequent notes on that
channel. Explicit RPN 0 is read within this source only. Match the destination's
range; fractional recorded ranges are outside this initial editor.

Channel messages require independent member channels for overlapping voices.
Baking rejects overlapping notes or other clip ownership on that channel,
conflicting separate CC74 lane points, notes shorter than 10 ms and timing/arp
MIDI effects. Articulation baking also requires pitch/timing/arp MIDI effects to
be bypassed. These tools initially accept untrimmed, single-pass sources;
prepare a separate source copy before editing expanded/trimmed material.
For stock Synth, enable MPE zones, choose a configured member channel with a
matching note bend range, keep track MIDI input on **All**, and route pressure
or slide in the Matrix. The editor does not configure zones or infer destination
capabilities. Plugin and hardware response must be qualified separately.

Baked controllers remain ordinary events in the piano-roll lanes, project and
MIDI export. Later note moves/resizes do not move their curves automatically.
Automatic member allocation, live chord following, symbolic articulation lanes,
map exchange outside projects and instrument/hardware qualification remain
follow-ups. Subjective listening is separate from the automated MIDI checks.

---

## 8. Mixing

### 8.1 Opening the Mixer

Toggle the Mixer Panel with `Ctrl+M` or **View > Show Mixer** or the mixer icon in the Main Toolbar.

In the development checkout, drag the grip in the docked mixer's header to resize
it. The Mixer title, grip, pop-out and close buttons share one row; the buttons
have separate hit areas and do not start resizing. Focus the grip and use
Up/Down (Shift for larger steps), Home/End for the
available limits, or double-click to restore the preferred 340 px height. The
preferred height is remembered on this computer and clamped to preserve timeline
space as other editors open or the window changes size. Detached mixer windows
retain their own window sizing.

Pointer resizing leaves the previous Timeline or Piano Roll editing context in
place. Releasing or cancelling a drag releases pointer capture and the temporary
Escape handler; the grip does not keep keyboard focus. Tab navigation still
focuses the grip intentionally for keyboard resizing.

### 8.2 Channel Strip

Each track has a channel strip in the mixer that provides:

**From top to bottom:**
- **Track name** and color indicator
- **Track group** color badge (if member of a group)
- **FX indicator**: Shows FX count. Click to open the FX Chain panel.
- **Sends section**: Shows active sends to bus tracks.
- **Pan knob**: Stereo pan position (L100 to C to R100).
- **Volume fader**: Vertical fader from -60 dB (infinity) to +12 dB.
  - dB scale markings: +12, +6, 0, -6, -12, -24, -48, -inf
  - Gain staging indicator shows the current value.
- **Peak meter**: Real-time level display updated at 10 Hz.
- **Solo (S), Mute (M), Record Arm** buttons. In the OpenStudio profile,
  `Ctrl+Shift+R` arms selected tracks with track controls or Mixer focused;
  `R` starts or finishes transport recording. Other profiles/custom bindings can differ.
- **Phase invert** toggle for polarity correction.

### 8.3 Master Channel

The Master channel strip is always visible on the left side of the Mixer:

- Controls the final stereo output volume and pan.
- Displays the master peak level meter.
- Has its own FX chain (master FX).
- Includes Mute and Mono controls; it has no Solo or Record Arm button.

#### Mix & Master (development)

Click **MASTER ▾** in the desktop mixer or run **Mix & Master** from the
Command Palette. On web, Android and the installed iPhone or iPad web app,
open **Mastering** from the mixer or Export.

- Start with **Universal**. Try **Fire** for extra weight, **Clarity** for
  presence, **Tape** for softer highs, **Spiral** for echoes, **Natural** for
  light treatment, **Cinematic** for a larger space, **Spatial** for width,
  or **Punch** for attack. **Hiss** starts at zero. **Space** controls the
  effect return. Adjust intensity, gain and EQ. **My presets** saves a copy
  on this device without track edits.
- **Balance tracks and review** samples eligible audio tracks. Check each
  role and proposed level, pin tracks to protect them and opt into panning
  individually. The adjustment stays within 3 dB of the starting mix on
  repeated passes. After you apply a balance, changing a track’s fader or pan pins it on the next review.
  A Lead needs its own track to receive a separate adjustment. A stereo mix
  stays stereo.
- Review **EQ** and **Compression** separately for each track. They use a
  dedicated channel strip and leave your existing inserts in place.
  **Applied channel strips** lets you remove a strip without resetting your
  fader, pan, inserts or master. Undo restores the strip.
- On desktop, pause transport and click **Play loop**. The comparison uses up
  to eight seconds from your selection or cursor. **Hear original** switches
  between saved and proposed settings on the same clock. You can preview the
  balance alone. **Match level** uses measured loudness when available, with
  an RMS fallback. These listening gains never enter the render. The loop
  plays on the system audio output, which can differ from your DAW device.
  Resolve pending automation previews before comparing. The master processor
  follows user master FX and precedes the final fader.
- On web and mobile, **Play loop** compares the proposed mix with the saved
  mix. **Match level** adjusts audition loudness by RMS. **Prepare master**
  builds a separate stereo 24-bit, 48 kHz WAV. For the nine new styles the estimated
  peak ceiling takes precedence over the loudness goal. Classic styles use
  sample peaks. The comparison after preparation
  uses the same proposed track balance on both sides. Choose a tail for
  ambience and check the last note.
- Use **Apply to mix** for the style and approved track edits, **Apply balance
  only** to keep the existing mastering, or **Discard balance** to apply the
  style alone. Applying makes one Undo step. A changed balance saves a
  **Before balance** mixer snapshot when space is available. Web and mobile
  keep up to eight snapshots and never overwrite one to make room.
  Bypassing mastering leaves the approved faders and pans in place.

### 8.4 Volume and Pan

**Volume:**
- Drag the mixer fader upward to raise volume and downward to lower it, or use
  the track header volume knob. A completed drag is one undoable edit. With a
  fader focused, Up/Down adjust the value and Home/End select its minimum/maximum.
- Range: -60 dB (silence) to +12 dB.
- **Numeric level (development):** Click the dB readout below a track or master
  fader and type a value. Enter or moving focus applies one Undo step; Escape
  discards the draft. `-inf` or `-∞` sets silence. Invalid and out-of-range drafts
  do not change the level. Typing leaves playback and recording shortcuts inactive
  in the text field.
- Double-click the fader to reset to 0 dB (unity gain).
- Volume changes are smooth (no zipper noise) due to pre-computed gain caching.

**Pan:**
- Drag the pan knob in the channel strip or track header.
- Range: L100 (fully left) to R100 (fully right), center at C.
- Pan law uses equal-power panning (cosine/sine).

### 8.5 Solo and Mute

- **Mute**: Silences the track output. The button glows when active.
- **Solo**: Mutes all non-soloed tracks. Multiple tracks can be soloed simultaneously.
- Solo and mute interact: a soloed track plays even if other tracks are muted.
- These can be linked via track groups for coordinated control.

### 8.6 Sends

Sends route a copy of the track's signal to a bus track for effects processing (reverb bus, delay bus, parallel compression, etc.):

1. In the channel strip, click the sends area or use the context menu.
2. Select a destination bus/group track.
3. Adjust the send level (0.0 to 1.0).
4. Configure **Pre-fader** or **Post-fader** mode:
   - **Pre-fader**: Send level is independent of the track fader.
   - **Post-fader**: Send level follows the track fader.
5. Sends can be enabled/disabled individually.

**Development checkout:** a destination track's live hardware input now stays
mixed with its incoming sends while the transport is stopped, as well as
during playback. An armed destination's recording tap retains the incoming
send mixture with its live input, including during NAM worker-overload
recovery. An overloaded source can still interrupt its own contribution;
check the recorded file and monitoring separately.

### 8.7 Bus and Group Tracks

Bus tracks receive audio from sends and can apply their own FX chain:

1. Create a bus track: **Insert > New Bus/Group Track**.
2. On source tracks, add sends pointing to the bus.
3. The bus receives the mixed signal from all sends.
4. Add effects to the bus (e.g., reverb, compression).
5. The bus output feeds into the master.

**Create Bus from Selected Tracks**: Automatically creates a bus and adds sends from all selected tracks to it.

### 8.8 Mixer Snapshots

Mixer snapshots save and recall the complete mixer state:

**Saving a snapshot:**
1. Configure your mixer (volumes, pans, mutes, solos).
2. Click the **Save** button in the Mixer Snapshots toolbar.
3. Enter a name for the snapshot.

**Recalling a snapshot:**
- Click the snapshot name button to instantly restore that mixer state.

**Deleting a snapshot:**
- Click the trash icon next to the snapshot name.

Use cases: A/B comparing mix versions, saving different mix passes, storing reference levels.

### 8.9 Channel Strip Gain Staging

The channel strip displays gain staging information showing the signal level at different points in the signal chain. This helps identify where clipping occurs:

- Clip gain (per-clip volume)
- Track fader position
- Master output level

### 8.10 Routing Matrix

The Routing Matrix (**View > Routing Matrix**) provides a visual overview of all signal routing between tracks, buses, and the master output. It shows which tracks send to which destinations.

---

## 9. Effects

### 9.1 FX Chain Architecture

OpenStudio supports three FX chain positions per track:

| Chain Position | Description                                                          |
|----------------|----------------------------------------------------------------------|
| **Input FX**   | Processing applied before the track fader. Used for input conditioning (EQ, compression, gating). |
| **Track FX**   | Processing applied after the track fader. Standard insert effects.    |
| **Master FX**  | Processing on the master bus output. Mastering chain.                 |

### 9.2 Opening the FX Chain Panel

1. Click the **FX** button on a track header or channel strip.
2. The FX Chain Panel opens, showing the current chain for that track.
3. Use the chain type selector to switch between Input FX and Track FX.
4. For the master, access via the Master channel strip FX button.

### 9.3 Built-in OpenStudio Effects

OpenStudio includes a set of built-in effects identified by the `OpenStudio` prefix in current releases. Legacy `OpenStudio` effect names are still accepted for compatibility in older projects and scripts.

**Design 03 editors, development checkout, October 22, 2026:** the revised non-NAM interfaces are implemented in the working tree, with qualification in progress. They use the existing native settings and history. This does not describe a published installer or establish final listening, device or visual acceptance. NAM Rack retains its separate editor. Pitch Correct retains realtime FX settings and the existing recorded-clip Edit Pitch workflow.

| Plugin | Editor |
|---|---|
| **OpenStudio EQ** | Full-width 24-band graph, Filter/Dynamics inspector, Minimum/Linear/Minimum FIR selector, output strip; advanced analyzer, matching and MIDI program tools remain available |
| **OpenStudio Graphic EQ** | Independent 10/31-band banks, all 31 faders in a wide window, frequency pages in compact windows, grouped edits, Flat bank, Reset selected and output trim |
| **OpenStudio Compressor** | Model-specific primary controls, native level/reduction history, detector, linking and character details |
| **OpenStudio Gate / Limiter** | Primary dynamics controls, native reduction/status readouts and model-relevant advanced controls |
| **OpenStudio Delay** | Independent stereo timing, free/sync mode, host-tempo status, feedback, balance and colour; Motion, Ducking, Routing and Dual Engine B details |
| **OpenStudio Reverb** | Search/category browser for 41 types, contextual machine pages, shared Setup policies, wet/dry/output strip, native readings, Response analysis and the existing IR workflows |
| **OpenStudio Preamp / Saturator** | Drive, tone and output hierarchy with native signal-level feedback; retained engines and detailed colour controls |
| **OpenStudio Chorus** | Chorus/Flanger/Phaser modes, contextual voices/stages, independent modulation divisions and tone controls |
| **OpenStudio Gain Phase** | Manual gain, left/right timing and polarity, existing group alignment, all-pass phase shaping and spectral phase settings |
| **OpenStudio Pitch Correct** | Click the FX slot name to edit the pitch of an audio clip. Use its **Open realtime controls** button to adjust key, scale, Retune, and other settings for the live processor. |
| **Basic Synth / Piano / Clean Guitar** | Compact sound/performance subpages, wide Overview, persistent output/audition controls; received keys/pedals remain distinct from sounding/releasing voices |
| **OpenStudio Drums** | Core kit and Cymbals & extras compact pad views, named selected-piece inspector, eight output groups, wide Overview and complete 128-note remapping/Ignore |

**Find a control:** use **Find** in the plugin toolbar to search native parameter names, modes or named workflows such as Modulation matrix, Drum map, EQ Match and Response analysis. Selecting a result opens its page and moves focus to the control or workflow entry. Find preserves the current sound: it does not switch a model or enable an effect. If a setting is inactive in the current configuration, it explains that its stored value is retained. Hidden machine memories and compatibility aliases are not listed as duplicate controls.

**Window size:** compact editors prioritize the main sound controls and use tabs or expandable details for secondary settings. Synth Voice separates Oscillators, Filter and Amplifier; Modulation separates Matrix, LFO and Macros. Piano Performance separates Touch and Pedals. Guitar Play separates Sound, Articulation and Performance; Drums separates Pads, Selected piece and Character. Instrument output and audition controls stay outside the scrolling detail area. A wide, tall instrument host offers Overview with those existing sections together; smaller hosts return an active Overview to the main page. Dense details can scroll, and individual pages remain available. Large Reverb windows expose additional machine sections and manual Response analysis. These choices follow the plugin window's size, including display scaling, rather than the screen's advertised resolution. The suite's native minimum of 640x480 describes the outer window; the frame and title bar reduce the space available to its editor.

**Inactive settings:** explanatory disabled controls or contextual pages retain saved values for other models and modes. For example, Articulated Drums retains the Legacy-only Kit and Hi-hat Tightness settings; Guitar's harmonic and slide controls apply to their relevant articulations. Gate disables Hold/Hysteresis in downward expansion, and Limiter explains Classic/Edge restrictions. Incoming MIDI, actual sounding voices and measured audio levels remain separate readouts; unavailable data is not replaced by simulated activity.

Vintage hall/random retain Build-up (0-300 ms) and independent Input diffusion. Build-up is the summed delay of four input allpass stages before the tank, not an exact acoustic attack time. Zero preserves the original input; Input diffusion zero gives a simple added delay and higher values distribute the excitation. Tank Diffusion stays separate. Both types remember their controls independently, including presets, Compare and Undo.

Drag a knob vertically, hold **Shift** for fine adjustment, or double-click to reset it. Click a value to enter a number; **Enter** commits and **Escape** cancels the entry. Normalized controls display percentages while retaining their native stored values. Focused knobs support arrow keys, Page Up/Down, Home and End. **Undo** and **Redo** apply to editor parameter gestures; an EQ node drag changes frequency and gain in one gesture. Select an EQ band by its numbered button to edit or enable it.

The other free editors share preset/history/A/B controls. A continuous knob or slider gesture creates one editor Undo step; discrete choices use the same native edit path. A/B compares complete native configurations, including hidden engine settings, compressor/reverb memories and embedded IRs. The copy button follows the active slot: **A → B** when A is active, **B → A** when B is active. Preset, Default, Compare and IR changes share editor Undo/Redo. Comparison slots last for the editor session. Editors follow their processor identity through chain reordering and reject writes after removal. Plugin options provides complete `.ospreset` import/export and the saved processor-bypass setting. A preset from another processor type is rejected. The toolbar Host bypass controls the actual FX slot and synchronizes with the chain. It is separate from the processor state stored in presets and Compare, and supports editor Undo/Redo and main-window project history.

**Original audio stages (development):** Compressor and Preamp offer Audio stages > Original stages, with Legacy as the default for both new and older state. Compressor applies separate input/output colour around gain reduction in FET, Tube Opto, Solid State Opto, Bus VCA and Punch VCA. FET Ratio Off retains these stages; Clean and Legacy models use a linear path. Headroom offset shifts the digital operating level, not interface dBu calibration. Compressor reserves the prepared 16x filter delay in addition to its 20 ms path, including the aligned dry signal. Preamp keeps the existing 4x path in Legacy; Original stages uses a prepared 16x FIR path with separately reported latency. It places input colour before Tone EQ, Output drive after it, and linear Output trim last. Audio character is a configuration change with one Undo step; Headroom and Preamp Output drive support automation. These original level- and history-dependent algorithms are not fitted commercial circuit models. Original Preamp reports 78 samples of filter delay; at 48 kHz Original Compressor reports 1038 samples in total. Original stages use more CPU than Legacy. Aggressive combined drive/headroom settings can alias; listening acceptance and reference fidelity remain open.

**Gate response:** new standalone instances select Transient response. In Gate mode, Peak/Auto detector rise is immediate before the user Attack envelope; RMS retains its integration window. Downward expansion retains its existing continuous detector response. Legacy projects and NAM keep Legacy response. There is no added lookahead, so an instantaneous pulse is not promised intact.

**Pitch entry and Humanize:** when a track has one eligible selected audio clip, Pitch Correct can use it; otherwise choose a clip. Input/master FX always require an explicit recorded clip choice. The entry checks whether realtime correction is already active on the clip's playback route before opening the existing graphical session. It does not silently bypass that effect. Realtime Humanize offers Legacy amount and opt-in Sustained notes; the latter starts relaxing correction after a 200 ms onset grace and ramps over 400 ms. Old state keeps Legacy. This does not add Humanize to the graphical editor.

**Pitch automation:** graphical note edits change the clip's working audio and
do not require a track envelope. Envelopes for Pitch Correct control its
compatible realtime FX processor (for example Retune, Mix or Bypass), separately
from the graphical Edit Pitch session opened by its entry button.

**Delay readouts:** synced milliseconds reflect the processor's nominal effective delay. Tempo status distinguishes the current host value, a retained host value, and the 120 BPM fallback. It does not display the instantaneous modulated read head. Free delay values are retained while sync is active. Diffusion Span is added after the repeat and is not timing compensation.

**Instrument export:** the host reserves rate-aware release bounds, including supported release automation and coupled-body decay, and releases sustain/sostenuto at the end of exported content. Held live notes and intentionally indefinite effects are separate from a finite release tail.

#### Parametric EQ

EQ's toolbar provides preset save/load, Default reset, Undo/Redo, A/B, copy and Host bypass. A/B slots last for the editor session; presets and project state persist. Host bypass controls the FX Chain slot; the retained DSP bypass field belongs to complete EQ state. Select a band on the graph or band strip; double-click empty graph space to enable an unused non-cut band. Filter and Dynamics reuse the same inspector area. Controls that do not apply to the selected filter are hidden. Auto gain estimates compensation from the filter response; it is not measured loudness matching. Spectrum and output meters display dBFS, not LUFS or true peak.

The standalone EQ now has 24 bands on three pages of eight; the channel-strip EQ retains eight. Added bands start disabled, and all bands are available on the graph and Listen control. Each standalone band has a Stereo/Left/Right/Mid/Side target. Global Mid/Side processing overrides individual targets; choose Stereo to use them. With individual targets, the graph shows the stereo-energy response for equal-energy uncorrelated inputs, including the ordered interaction of L/R and M/S filters. It is not the response of every possible stereo input. In Minimum phase, Auto gain is unavailable while an enabled band uses an individual target. Linear phase estimates compensation from its full stereo matrix. Cuts add 72/96 dB/octave Butterworth choices; shelves use the existing gain-distributed cascade behavior. Old projects keep their first eight settings and restore added bands disabled. Band IDs keep their automation positions. Spectral dynamics are described below; Opt-in Minimum FIR supports continuous and finite-brickwall cuts with compensated latency. Matching and analyzer workflows are described below.

**EQ instances and preset library (development):** Instances opens a searchable list of running track/input/master EQs. Edit navigates to the full editor in the same window, retaining separate Undo/Redo histories. Pins, pin sets, local names and ordering are browser-profile view preferences tied to running instance IDs; they do not rename or reorder tracks and are not project data. Track order restores the host ordering when available. Compare starts anew when navigating. The preset toolbar ellipsis opens EQ preset library: search names, folder, tags, author and notes, filter Favorites, refresh, then Load selected. Local metadata is not embedded in preset files. Copy settings / Paste settings transfers the complete EQ state between instances sharing this browser profile; Paste is one Undo step and rejects other plugin types.

EQ Instances now offers Graph overview. Compare up to six native response curves per page, with optional input/output spectra, selectable gain range, search and pinned sets. Spectra have their own -100 to 0 dBFS scale. Offscreen graphs pause; Pause graphs freezes visible snapshots. Edit opens the selected instance in the same window with its independent Undo history. Removed or unavailable instances show a message instead of retaining a stale response.

The EQ preset library has a Files & startup tab. Import file applies a complete `.ospreset` as one undoable change; Export current saves the complete current state with native overwrite confirmation. Open preset folder opens the native library. Use current for new EQs saves a startup default for newly added track, input and master EQs; Factory for new EQs clears it. Existing instances, saved projects and explicitly recalled presets retain their own settings.

EQ preset library > MIDI programs stores up to 32 captured settings with stable bank/program addresses. Stop playback and recording to edit the map. Capture each setting while recall is disabled, then enable recall and choose Omni or a channel. Numbers are zero-based: bank = CC0 x 128 + CC32, followed by Program Change. Capturing the same address replaces it. Maps travel with projects, presets, Undo/Redo and Compare. Mixed phase, quality, Minimum FIR/Analog, spectral/Linear dynamics and external-key configurations are prepared before activation. The armed bank reserves its largest latency for every setting; each change warms the incoming processor and crossfades over 20 ms. Rapid recalls finish an audible fade before starting the latest requested setting. Only the current and incoming processors run. Event timing selects the target; it does not make an audible crossfade instantaneous. Disable recall before manually changing processing configuration. Same-configuration maps keep the existing sample-timed target path. Unmapped MIDI passes downstream unchanged. Prepared-bank draft audition leaves the saved EQ and its reserved latency unchanged.


**Plate filter and material controls (development):** Studio Plate adds a Decay filters tab: Legacy damping preserves prior behavior, Off removes additional feedback loss, and Low-pass uses a separate 200 Hz-20 kHz decay corner. Output low-pass off independently bypasses the returning High Cut filter. Hold suspends feedback loss; retiring Studio Plate tails retain their settings. Legacy and Modal engines keep their separate tone controls. Modal Plate adds Material: choose Coefficient for the original Bending coefficient, or Material to derive bending from Young modulus, density, thickness and Poisson ratio. Tension speed remains independent. Exciter and Pickup radii set ideal Gaussian spatial footprints in mm (standard deviation); zero retains point contacts and larger radii reduce short-wavelength modes. Geometry/material/contact edits clear the Modal tail and use complete-state Undo/Compare/preset recall. This is a normalized, finite-mode model of an ideal supported rectangle, not a measured physical plate or vendor-model calibration.

The Phase selector chooses Minimum phase (the unchanged zero-latency default) or Linear phase. Linear phase uses symmetric finite filters at Low/Medium/High resolutions: 1025/4097/16385 taps and 768/2304/8448 samples of latency. Higher resolution gives finer low-frequency shaping at increased delay and CPU cost; the graph shows the actual finite response. Host compensation aligns parallel tracks and exports. Bypass retains the same delay. Linear phase applies static bands by default; enable Linear band dynamics for ordinary dynamic bells/shelves, or Spectral for per-bin correction. Phase/resolution changes restart filter history and are not automatable. Ordinary band edits build on a worker and crossfade using existing input history; Updating filter indicates pending work. Presets, Compare and Undo retain the mode and resolution. This original FIR mode does not claim proprietary Natural Phase behavior; pre-ringing and listening quality require audition.

All Pass changes phase in Minimum phase, using Frequency and Q; it is inactive in Linear phase. Linear-phase high/low cuts also offer a continuous 3-96 dB/oct target and a finite brickwall target. Resolution controls the finite transition width; the graph shows the actual filter. The default zero-latency path retains stepped slopes. Enable Minimum FIR for advanced cut targets; its causal finite kernels add 256 samples of compensated delay. Analog target adds another 256 samples (512 total) and uses original unwarped prototype responses. Quality controls finite-tail accuracy. Older states keep both options Off; the graph shows the prepared response. These are finite-band approximations, not proprietary Natural Phase emulations.

**Grab** freezes the current raw output spectrum (Input when the Analyzer is set to Input). Drag a numbered peak horizontally for frequency and vertically for gain; release to add a bell. Initial Q estimates the peak width from the display grid and stays bounded; use the wheel over the peak or the Q box to adjust it. Keyboard users can choose a peak, focus its numbered handle, use Left/Right for frequency and Up/Down for gain (Shift for fine changes), then Enter to apply. Escape cancels a draft; a second Escape or Exit grab returns to the normal graph. Drafts leave audio unchanged unless Audition peak is enabled. That temporary preview follows frequency/gain/Q edits, with one update in flight and short filter-output crossfades. Stop audition, Escape, Recapture or closing Grab cancels it. Release/Enter/Apply still commits one bell and one Undo step. Audition requires active Stereo with Auto gain and Listen off; it supports ordinary dynamics and prepared Linear, Minimum FIR, Analog and spectral paths; it never enters saved state or offline export. The capture is independent of analyzer tilt, hold and pause. No peak detection is a claim that the signal needs correction.

Standalone EQ Analyzer also offers **External key** and **All + key**. The pink trace shows the raw track-FX sidechain bus before detector filtering and does not depend on the Dynamics Key source setting. Assign the source with the FX chain SC selector. Left/Right/Stereo power and display history apply to this trace too; missing sources show silence. Grab captures that key when External key alone is selected. Input/master FX have no track-source route. The separate References workflow supplies supported EQ-instance overlays; the raw external-key trace is not a masking diagnosis.

Standalone EQ Dynamic Range extends to +/-30 dB, with static plus dynamic filter gain still limited to +/-30 dB. Embedded channel EQ retains +/-24 dB. Existing automation keeps its original mapping; the new Range control records the expanded range.

The EQ Dynamics tab adds independent Threshold (Manual/Adaptive) and Timing (Manual/Auto). Adaptive replaces the fixed threshold with Sensitivity (-12 to +12 dB): positive values increase triggering. It learns the filtered key level with slower recovery and displays its effective threshold. Auto timing follows band frequency, range and key transients, with live attack/release readouts. Switch back to Manual to recover the saved Threshold/Attack/Release values. Dynamics must be On with a non-zero Range. Global/Internal/External and Band/Free detector choices also feed these modes. Older projects retain Manual/Manual. These original band-level rules apply in Minimum phase and opt-in Linear band dynamics; Spectral supplies separate per-frequency detection.

The **Detector** tab configures each dynamic bell/shelf separately. Band key can inherit the Global key from Dynamics, or override it with Internal/External. All External bands share this EQ's FX-chain SC source. Band triggering follows the band's frequency and Q; Free uses independent second-order high/low-pass cuts. Low cut is limited to 19 kHz, high cut stays at least 5% above it, and DSP limits both below Nyquist at lower device rates. Listen key auditions the selected filtered detector, even with that band's Dynamics off; a persistent status row provides Stop key listen. Bypass restores main audio. Source and trigger changes smooth over 10 ms and audition over 15 ms. Detector settings survive project, preset, Compare and Undo; older state defaults to Global/Band with audition off. Linear phase requires Linear band dynamics or Spectral for dynamic correction; key audition uses the prepared frequency stage. This is one auxiliary bus per EQ, not independently routed tracks per band.





**HPF / LPF:** the default first and last bands are High Pass (Low Cut) and Low Pass (High Cut), initially off. Their band-strip entries show HPF/LPF, cutoff frequency and a power button. Enable one to see its labeled cutoff handle and the combined filter roll-off on the graph. Select it to edit Cutoff, Slope and applicable Q. Drag its graph handle horizontally to change cutoff without changing gain; Undo restores the gesture. Disabled cuts contribute no roll-off and have no active graph handle. The graph responds to settings even while playback is stopped. Changing a band's Shape updates its label; older presets retain their existing band types. Adding a bell by double-click does not repurpose a disabled HPF/LPF.

**EQ Match (development):** Open Match in the standalone EQ. Play with looping off and Learn current output, then select an existing track/input/master EQ and Learn reference output. Each learns about four seconds of stereo output; the same instance can learn another passage as reference. Choose Maximum bells, Propose match and review the gray target/blue fitted curve. Apply bells adds up to eight static Stereo bells to unused bands in one Undo step, preserving existing filters and trim. Current processing must be active Stereo with Auto gain and band Listen off. Dynamic processing can be captured; the static proposal matches that captured average, not every moment of a changing envelope. Changed settings, silence and insufficient shared broadband energy reject learning/apply. Matching removes average level difference and covers 80 Hz to min(16 kHz, 40% of sample rate); bells are limited to +/-9 dB and Q 0.35-3. It does not match loudness or perceived sound. Use Undo/Redo or Compare to audition. Unsaved captures are temporary and live captures may contain gaps between analysis windows.

**EQ reference files and library (development):** EQ Match also offers Learn audio file: select mono/stereo WAV, AIFF or FLAC at 8-192 kHz and enter File start in seconds; up to four seconds are analyzed without playback. A section shorter than 8192 samples is rejected. Save current or Save reference stores one of up to 32 named spectra on this device/browser profile; select it under Saved reference and use Remove saved to delete it. Libraries contain spectrum/analysis metadata only, not audio, file paths or EQ state, and are not included in projects/presets. Corrupt or full storage reports an error without replacing existing data. References can be reused at another sample rate when their measured frequency range covers the current grid; otherwise relearn at a higher rate. Current live output still needs a fresh capture after its processing changes.

EQ's **Display** popover controls only its analyzer view: 60/90/120 dB range, Instant/Fast/Medium/Slow release, and 0/3/4.5 dB-per-octave tilt around 1 kHz. **Hold peaks** accumulates maxima; **Pause** keeps a fixed snapshot; **Clear** resumes from the current input. Tilt is labelled separately from the dBFS scale. The EQ curve, band nodes, audio and Undo history stay unchanged. Settings last for the open window and are not saved in projects or presets. Escape or a click outside dismisses the popover.

Draw and EQ Match now offer Audition proposal before Apply. This temporarily processes the proposed filters without changing saved bands, presets/projects or Undo. Stop audition restores the current EQ; Apply commits the proposal as one Undo step. Use active Stereo with Auto gain and Listen off. Audition follows ordinary dynamics and prepared Linear, Minimum FIR, Analog and spectral paths without changing latency. Changing the proposal/settings, closing its panel, losing the editor connection, stopping the audio device or starting offline rendering cancels audition. Saved state always contains the committed EQ. Dynamic and prepared-phase previews are included; Grab has its own Audition peak control. Match resets unused-band special settings when applying so an older Gain-Q or spectral mode cannot alter the fitted correction.

EQ **Display > Resolution** selects 1024, 2048, 4096 or 8192 samples. Larger windows separate nearby frequencies better but take longer to collect. **Source** selects Left, Right or Stereo power (mean channel energy, so opposite phases do not cancel). Defaults remain 2048 and Left. The popover reports the actual window duration and bin spacing. Changing resolution/source clears the displayed capture, including a paused snapshot, until a compatible frame arrives; it does not change EQ audio, latency, presets or Undo.

The EQ's Peaks menu captures up to six prominent input-spectrum frequencies. Choose one to add a neutral 0 dB bell with Q 1, then adjust its gain. The entire addition is one Undo step. Capture uses the current input frame independently of display tilt, hold or pause; the captured list stays fixed until recaptured and clears when resolution or channel source changes. Frequencies are approximate display-grid values, not diagnoses or automatic correction. Existing cut bands are reserved; if no other disabled band is available, free one first.

EQ Display offers opt-in Automatic Spectrum Grab for this editor window. Rest the mouse near the displayed spectrum for 1.8 seconds to freeze current raw peaks. Moving, leaving, dragging, pausing, changing analyzer source/resolution or running out of free bands prevents that capture. Explicit Grab remains available for keyboard and touch. Keep capture retains the frozen frame after each bell and marks used peaks; every applied bell has its own Undo step. Recapture updates the spectrum and re-enables its candidates. Capturing leaves audio unchanged; editing changes it temporarily only when Audition peak is enabled. Release, Enter or Apply bell commits one change.

**External detector keys (development checkout):** standalone Compressor, Gate and dynamic EQ offer **Key source > Internal / External**. In track FX, choose the feeding track with that effect's **SC** selector. Each effect can use a different source; the source follows reorder/removal Undo, track duplication and project recall. Sources are the source track's processed post-fader output, so mute/solo and the source FX affect the key. Missing sources feed silence. Input and master FX cannot receive track keys. Source switching crossfades for 10 ms; Compressor retains its fixed 20 ms main/detector alignment. Gate's Detector Listen monitors the selected key. Dynamic EQ bands can follow the global key or override it with Internal/External, using their own band filters and targets. Stem and selected-item exports process required upstream source tracks without adding them directly to the output mix. Existing states default to Internal. The EQ analyzer can display the raw external key spectrum independently of detector selection. Hardware/plugin timing remains unqualified.

EQ **Group** selects any combination of the 24 bands, or all/enabled bands. Relative offsets shift frequency by the same number of semitones and add a common gain offset to bells/shelves. The whole edit is rejected if a selected value would exceed its native range, preserving frequency ratios and gain differences. Group also offers Flip gain and range, Enable, Bypass and Reset to defaults.

Scale gain and range multiplies both signed dB values around zero (0-2x) for bells/shelves. Scale Q multiplies Q (0.125-8x) where that control is active, skipping 6 dB/oct cuts and continuous/brickwall Linear-phase cuts. Any native range violation rejects the whole group. Each Apply is one Undo step and retains full-state Compare. Bypass/reset clears audition for affected bands. Selection is shared with the graph and inspector. Rectangle or modifier-click selection and grouped drags preserve relative values; Escape cancels the gesture.

Group Copy/Paste uses a separate validated local group clipboard shared by editors with the same browser storage. Paste creates enabled bands in unused non-cut slots outside the current selection, selects the pasted group and records one Undo transaction. Insufficient slots or invalid clipboard data cause no parameter changes. Values are bounded by destination descriptors. System clipboard and separate WebView storage profiles are outside this workflow.

EQ **View** offers 1x/2x/4x/8x frequency zoom, center/pan, Focus band and Full range. It affects this editor window only. Analyzer references use the same axis; Grab captures visible peaks. Changing the view discards an unapplied Grab draft. Filters outside the view remain available in the band inspector.

Click the selected EQ band name to open its actions: Copy, Paste as new, Duplicate, Flip gain and range, Reset and Remove. Paste/Duplicate use an unused non-cut band and each edit is one Undo step. Reset/Remove also stops listening to that band. The validated local EQ clipboard is shared by editors using the same browser storage; it is separate from the system clipboard. It copies scalar band controls, including dynamics, detector settings and stereo target, while global processing and other bands stay unchanged.

The EQ band menu also accepts frequency text such as 2k, A4 or C#3+12ct. Notes use twelve-tone equal temperament with A4=440 Hz; Apply rejects frequencies outside the native band range and is one Undo step. View offers +/-3/6/12/30 dB gain scales. The spectrum keeps its dBFS scale while filter curves zoom. Offscreen band handles remain editable in the inspector; Focus band chooses enough range to reveal the selected gain. Full range restores both axes.

**Selecting and editing several EQ bands**

Drag a rectangle on empty EQ graph space to select the bands inside it. Shift-click, Ctrl-click or Command-click a graph node or band-strip button to add/remove it. The Group popup uses the same selection; its checkboxes also select bands on the graph. With graph focus, Ctrl+A / Command+A selects the visible enabled bands.

Drag any selected node to move the group. Frequencies keep their ratios; gain-capable shapes keep their gain differences. The whole group stops at the first parameter limit. Arrow keys shift frequency or gain, Shift makes smaller changes, and Alt+Up/Down scales eligible Q values. Escape cancels a drag. One editor Undo restores the entire gesture.

The inspector applies frequency/gain/Q edits relatively to the selection. Shared shape, target and applicable dynamics/detector settings use the chosen value for compatible selected bands. The displayed controls belong to the active band. Double-click empty graph space to add a band; a single background click changes selection without creating a filter.

EQ Draw lets you draw an added correction with mouse/touch or edit its points using the keyboard and numeric Gain field. Shapes selects Bells or Bells, shelves and cuts. Fit proposes up to eight static Stereo filters; Apply adds them to unused non-cut slots as one Undo step, preserving existing filters and resetting reused slots. Use active Stereo with Auto gain and Listen off in any phase mode. Drawing and fitting do not change audio. Bells uses a +/-12 dB target with fitted gains up to +/-9 dB and Q 0.35-3. Mixed mode accepts -48 to +24 dB targets and fits bells/shelves up to +/-18 dB plus 6/12/24/48 dB/oct cuts. Drawing spans 80 Hz to 16 kHz, lower at low sample rates. Gray shows the target and blue the fitted correction. RMS residual is a fitting diagnostic. Settings or sample-rate changes require refitting. Fitting is approximate, not exact source-filter recovery.

EQ References shows up to two other EQ instances with Input/Output spectra, following Display resolution, channel, range, tilt, Hold and Pause. Refresh instances after adding or removing effects. Missing instances clear their overlay. Overlap guide shades jointly strong energy against this EQ's output; it is disabled during Hold/Pause and does not establish perceptual masking. Independent capture times limit transient comparisons. These are local-window views; audio, routing, project state and Undo remain unchanged.

Standalone EQ adds Spectral processing above the graph. Enable it, select a bell or shelf, open Dynamics and select Spectral; Dynamic must also be On with a non-zero Range. Density controls how narrowly frequencies trigger, and +3 dB/oct key tilt emphasizes higher detector frequencies. Manual/Adaptive threshold and Manual/Auto timing remain available, with Global/Internal/External keys. Free restricts admitted key frequencies. Per-frequency correction follows the static EQ, whose Minimum/Linear phase setting remains unchanged. Low/Medium/High add 1024/2048/4096 samples of delay, in addition to any static FIR latency. Stage enable and resolution restart processing history and are not automatable; per-band controls retain normal automation, Undo, presets and Compare. Bypass keeps delay. Listen suspends spectral correction and auditions the selected key; Linear uses the prepared frequency stage. The graph shows static filters; the spectral gain readout is the strongest per-bin correction, and adaptive threshold is a mask-weighted summary. These original algorithms do not claim reference sound or measured hardware performance.

EQ adds Tilt Shelf and Flat Tilt. Positive gain brightens the sound around the Frequency pivot. Tilt Shelf combines opposing low/high shelves and exposes Q; Flat Tilt distributes eight gentle shelves across the range and normalizes the pivot, approximating a straight log-frequency tilt without a Q control. Gain-Q on Bell subtly narrows the filter as gain rises and increases gain at high Q; it defaults off. Frequency now accepts 10 Hz-30 kHz, including musical entry and group operations. Requested centers are saved; processing and graph data remain below Nyquist. Existing automation ranges are preserved through appended controls. Band actions can split an enabled Stereo band into Left/Right or Mid/Side, using one unused band and one Undo step. Global processing must be Stereo. Split copies settings and avoids inserting across filters with conflicting L/R versus M/S targets; free an adjacent band if no compatible slot is available. Split Dynamics can respond independently per target. The new shapes are static, including in Linear phase; tilt Dynamics are unavailable. The curves are original designs rather than calibrated vendor copies.

In EQ Linear phase, enable Linear band dynamics for ordinary dynamic bells/shelves. This adds a prepared frequency stage with one filtered RMS detector per band; Spectral remains a separate per-frequency choice. Both use the selected resolution, with their stage delay added once to static FIR latency. Bypass retains the delay. The graph shows static response and activity shows dynamic gain. Key Listen works in the prepared linear path and Stop key listen exits it. Old state leaves Linear band dynamics Off.

#### Compressors

**Compressor:** new standalone instances offer Clean, FET, Tube Opto, Solid State Opto, Bus VCA and Punch VCA. Models use peak or RMS detection and optical release memory; they are original dynamics models, not licensed circuit emulations. Selecting a model applies starting timing/ratio values in one undo step. Legacy states recall the previous Style selection. Models retain their own settings in project, preset and Compare state. Standalone Legacy audio character uses a fixed 20 ms aligned dry/wet path while Lookahead changes detector timing. Opt-in Original stages adds its oversampling-filter latency to that path. NAM Rack retains its existing compressor path. **Gate:** new instances use sample-rate-independent detector timing; older states retain their historical timing until Rate-correct timing is enabled. **Limiter:** Maximize supplies continuous gain toward Ceiling. The standalone path reports 20 ms of lookahead plus its output guard and any selected oversampling filter delay. True Peak is enabled for new instances and adds an 8-phase reconstructed-peak safety envelope with a 0.5 dB reserve. Turning it off retains sample-peak limiting; older states default to off. Final-output checks use an independent 16x FIR reconstruction at 44.1/48/96/192 kHz. The output rail measures true peak with a separate 16x FIR and shows K-weighted momentary (400 ms) and short-term (3 s) loudness. Integrated loudness and LRA are available in the measurement panel below. Calibration fixtures pass; full EBU test-set certification and arbitrary-input guarantees are not claimed.

Standalone Compressor's **FET** model adds an **Input-driven** engine. Response offers Legacy/Input-driven selection, 4:1/8:1/12:1/20:1, All buttons and Off, Attack (0.02-0.8 ms) and Release (50-1100 ms). Smaller times are faster. Input (-24 to +36 dB) drives both signal and detector; Output (-36 to +24 dB) follows reduction. Generic Threshold/Makeup/Auto makeup controls are hidden in this engine. Ratio Off removes compression over 20 ms while retaining Input/Output gain; detector/timing controls are hidden until a compressing ratio is selected. Recovery memory controls exposure-dependent release. All buttons uses a wider knee and different threshold/timing/memory law; it is an original approximation, not a circuit or distortion match. Detector filtering, lookahead and linked stereo detection remain available. Mix blends with the aligned, unamplified dry signal, and latency is unchanged. Input/output meters remain dBFS, with GR in dB, not hardware VU calibration. The FET settings survive model changes, projects, presets, Undo and Compare. Older states retain Legacy until Input-driven is selected. Optional Original stages adds independent input/output colour and a digital Headroom offset; calibrated hardware response remains unqualified.

Input-driven FET > Detector adds **Key tilt**, separate from Sidechain HPF. On emphasizes the selected internal/external key by approximately 3 dB/octave, with unity gain at 1 kHz, before gain detection. The audio signal itself is not filtered. The original digital approximation is qualified from 100 Hz to 6.4 kHz; its bounded low/high-frequency response is not a commercial circuit model. Toggle changes smooth over 20 ms. Ratio Off hides the inactive detector controls. Old states restore Key tilt Off; model switching, presets, Compare and Undo retain the setting.

The input-driven FET offers five additional adjacent-button profiles: 4+8, 8+12, 12+20, 4+8+12 and 8+12+20. Each uses an original ratio, knee, threshold and recovery law; these are not calibrated hardware models. Existing single ratios, All buttons and Off remain available. Punch VCA has Noise & monitor: optional per-channel synthetic noise and 50/60 Hz hum, with zero preserving the original output. At 100%, the floor is -78 dBFS RMS noise plus -84 dBFS peak hum, added after wet gain and scaled by Mix. Linked uses the first level for both channels; Dual mono and Mid/Side retain independent levels. Monitor acts after Mix: Stereo, Left, Mono or Right. In Mid/Side routing, Left and Right audition Mid and Side. These controls retain Undo, Compare and portable state. The noise is generated, not sampled from hardware.

Standalone Compressor's **Tube Opto** and **Solid State Opto** now offer an **Optical** engine, each with its own settings. **Peak Reduction** (0-100) increases compression; zero removes reduction while retaining **Gain** (0-40 dB). Gain follows the detector and does not increase compression. **Compress** uses a nominal 3:1 soft-knee response; **Limit** applies a stronger optical response, not a brickwall ceiling. **HF Emphasis** increases from flat at zero toward reduced low-frequency detector sensitivity at 100%; it does not EQ the audible signal. The two models use different energy/attack and recovery profiles, with fast and slow release components plus exposure memory. Normal optical controls hide generic Threshold, Ratio, Attack/Release, SC HPF and automatic makeup; Lookahead, Stereo Link and aligned Mix remain available. Fixed latency remains 20 ms. Both optical banks survive model changes, project/preset recall, Undo and Compare. Older states restore **Legacy** until Optical is selected. These are original digital response models; measured photocell, tube/transformer coloration, hardware headroom and VU calibration are not implemented.

Standalone Compressor's **Bus VCA** and **Punch VCA** add an **RMS VCA** engine. Bus uses a soft knee, Input (-18..18 dB), Threshold (-50..-10 dB), Output (0..40 dB), Attack (0.3..50 ms), Release (100..4000 ms) and Auto Release. Auto Release ignores the saved manual Release value, which is hidden until Auto is disabled. Punch uses a hard knee, Input/Output (-20..20 dB), Threshold (-60..-9 dB) and automatic program-dependent timing. Finite ratios span 1.5..100:1 for Bus and 1..100:1 for Punch. **Infinity ratio** replaces the finite ratio with an infinite steady-state ratio; it is not a brickwall safety limiter.

**Routing** offers Linked, Dual mono and Mid/Side. Linked applies the first bank to both channels and retains the second bank for later recall. In Dual mono, **Channel** selects independent Left/Right settings; in Mid/Side it selects Mid/Side settings, using a normalized sum/difference matrix. Each path has independent detector history. Switching routing crossfades over 20 ms. Mono instances use the first bank as Linked. The per-channel **SC 90 Hz** switch only high-pass filters detection. **Curve** contains Input and ratio; **Timing** appears only for Bus; **Detector** contains SC 90 Hz and shared Lookahead. Mix blends with unchanged aligned dry audio, with fixed 20 ms latency. Input/output meters remain raw-input/final-output dBFS; GR reports the maximum active channel reduction. Both banks persist through model changes, projects, presets, Undo and Compare. Existing states restore Legacy. These original responses do not establish measured VCA/transformer coloration, exact hardware timing, noise or VU calibration equivalence.

**Compressor meter views (development):** The standalone Compressor center meter can show Gain reduction, Input average or Output average. Average views select Stereo max, Left or Right, with 0 referenced to a sine peak from -24 to -6 dBFS (default -18). Input is measured before Input drive and output after wet/dry mix. The level meter uses an original rectified, sine-calibrated 300 ms average response; it is not certified VU ballistics or a calibrated hardware dBu reference. Side In/Out meters remain peaks and Gain reduction retains the native block peak. These display settings support Undo, Compare and preset/project recall without changing audio or automation.

Limiter Response adds Crest (crest-adaptive recovery), Bus (soft-knee RMS compression before peak protection), Edge (minimal hold and fast recovery) and Gentle (cascaded reduction smoothing). Classic, Swift, Balanced and Sustain retain their existing behavior. Edge hides Slow attack, Auto recovery and Release link because those controls do not apply. The new strategies use the existing independent peak guard and quality settings. They are original response laws, not commercial-style emulations.

Limiter Quality offers Off (1x), 2x, 4x, 8x, 16x and 32x audio processing. The limiter runs at the selected higher rate, then protects and meters the downsampled output. Quality changes restart processing history and update host delay compensation; they are saved in projects, presets and Compare but are not automatable. Old projects default to Off. At 48 kHz the total delays are 960, 1078, 1093, 1099, 1103 and 1104 samples respectively. Higher factors use more CPU; 16x/32x are primarily useful for offline evaluation. Oversampling does not establish better audible quality or guarantee every possible reconstructed peak.

#### Signal compatibility and corrected processing (development)

**Signal path:** EQ, Preamp, Saturator, Chorus, realtime Pitch Correct, Basic Synth, Piano, Clean Guitar and Drums offer **Plugin options > Signal path > Legacy / Corrected**. New instances and factory reset select Corrected; older complete states and named numeric snapshots select Legacy. The choice is saved with the plugin and included in Undo and Compare. Change it while stopped: changing paths resets processing history. It is independent of each instrument's voice engine and the effects' audio-character controls. NAM Rack retains its existing signal paths.

Corrected preserves floating-point EQ headroom, makes Foldback symmetric, uses absolute C-B note switches only for Custom pitch scales, and supports the configured low-note pitch range at higher sample rates through anti-aliased analysis. It also uses continuous fractional instrument/modulation phases, maps Synth/Guitar tone poles to their 48 kHz reference, makes Preamp's internal bypass transparent after its reported latency, and commits Saturator type changes at the fade endpoint. Corrected pitch analysis uses an anti-aliased 22.05-32 kHz analysis stream and a 2048-sample window (about 64-93 ms). Work is spread over the next analysis hop (up to approximately 23 ms at 44.1 kHz). Low-note support therefore adds detector decision time; the audio stream's reported alignment latency is unchanged. All tested 48 kHz pitch workloads met their deadlines on the audit machine; repeated 192 kHz small-buffer probes recorded occasional single-instance misses and more frequent four-instance misses. Exact listening acceptance remains pending.

Drum All Notes Off now lets one-shot decays finish; All Sound Off remains immediate. Automatic export tails include drum decay, chorus feedback, filter ringing and manual delay support. These declarations are conservative and can add silence. In the Articulated drum engine, **Kit** and **Hi-hat Tightness** are disabled because that engine supplies its own voices and hat response; those controls remain available in the Legacy voice engine. This voice-engine choice is separate from Signal path.

#### Reverb and convolution

**Reverb Output (development):** The standalone Reverb footer has an **Output** control from -60 to +12 dB, default 0 dB. It changes the complete plugin output after the wet/dry mix and ducking, including retained tails and convolution cross outputs. Output remains editable in Send mode and keeps its value when switching reverb types. Projects, presets, Compare, portable preset files and editor Undo/Redo retain it; older saved states open at 0 dB. Lock balance continues to preserve the wet/dry routing fields when recalling presets; presets can restore their own Output value. This is an unreleased source-checkout addition.

**Return level (development):** All 41 types show **Original / Calibrated** on **Setup**. Calibrated applies fixed wet-return trims to current algorithmic voices; the compatibility Legacy Room/Hall/Chamber/Plate engines and custom IRs retain their levels. Both Legacy and Dispersive Spring receive calibration. Wet, Dry and Output remain independent. Return level is also independent of **Processing: Original / Refined**: Original processing can use a Calibrated return. The shared choice stays editable in Send mode and is retained by projects, presets, Compare, portable files and editor Undo/Redo. New Reverb instances use Calibrated. Older saved states without this choice restore Original, preserving their previous return level. Factory reset chooses Calibrated. These fixed trims do not guarantee equal perceived loudness across settings or source material; Vowel hall remains particularly source-dependent, and audition is required. This is unshipped source-checkout behavior.

**Controls (development):** Setup offers **Legacy / Corrected**, independently of Processing and Return level. Corrected ramps dedicated-engine Wet/Dry changes over 20 ms, bounds Spatial modulation by each delay's available range, and preserves 48 kHz damping time constants at other sample rates in Studio/Plate Legacy tone, Clear and Shimmer/Nonlinear. Tone changes are smoothed; explicit filter bypass remains exact. Vintage/Retro era processing retains its intentional rate conversion. New standalone instances, factory reset and the Voiced presets use Corrected; older states without this choice and the eight historical presets use Legacy. Projects, Compare, portable presets and Undo/Redo retain the choice. This does not change historical Legacy-engine Wet/Early routing: Early can remain audible at Wet zero in those engines. NAM Rack is unchanged. These are unshipped control corrections, not listening acceptance.

**Voiced preset headroom and Shimmer (development):** The 41 individual Voiced presets use fixed Output trims (0 to -13 dB), designed for about 3 dB of sample-peak headroom on the shared guitar reference at Dry 70% / Wet 100% (input peak -1.09 dBFS). Output scales dry and wet together; raising it does not increase the reverb-to-dry ratio. The all-bank collection uses one shared -14 dB Output trim, because Output is global. Adjust Output to suit the track and downstream headroom. These are fixed authored choices, not automatic loudness matching or a guarantee against clipping on other material, boosted input or held accumulation. Saved states and the eight older factory presets retain their levels.

The new **Factory - Voiced Shimmer** uses Input routing: octave/fifth voices feed the long base tank once. Tank and Input + Tank remain available for recirculating pitch, whose extra loop losses shorten decay. Decay is nominal, not a measured broadband RT60; damping and routing matter. Input/Both activate the input pitch pair and can cost more than Tank. Processing > Original remains available when the intentionally colored Refined Plate/Cloud readout is unwanted.

**Factory voices (development):** In **Plugin options**, **Load voice preset** recalls the selected type's complete voiced preset. **Load voiced collection** installs all authored banks for browsing. Both actions replace plugin settings and support Undo; changing Type alone keeps edits. The Preset dropdown also offers `Factory - Voiced <type name>` for each of the 41 types, with authored timing, tone, density and family controls. **Factory - Voiced collection** installs those profiles into all type memories at once, then selects Room; browse the type selector to compare them. Width, Wet, Dry, Output and Processing are shared rather than per-type, so the collection uses a common balance/width and Refined processing. Individual voices also recall their own shared settings. The eight earlier presets, including Tight room, Long dark hall and Shimmer halo, retain their settings. Recall replaces complete plugin state as one undoable change. Save a new name or export current settings to keep edits. Generated entries cannot be overwritten or deleted; an existing user preset with the same name keeps priority. Lock balance preserves routing balance during recall, while Output, Return level and other shared character choices follow the preset. Constructor defaults and older projects retain their settings. These unshipped voices still require listening and are not loudness matched.

**Contextual controls:** Shaped reflections displays Duration in milliseconds (25-2000 ms), with an early-envelope caption; storage and automation still use the original normalized value. Shimmer Amount double-click resets to the Shimmer bank's 50% starting value. Tone help shows effective Vintage/Retro era bandwidth limits. Bloom help explains that Length has no effect at zero Diffusion. Shimmer's Decay remains a nominal tank setting: Amount and Tank/Both pitch routing can shorten the actual tail; the Voiced preset uses Input routing and a fixed Output trim; this does not make the knob a measured broadband RT60.

**Shimmer pitch scheduling (development):** Spectral Shimmer offers **Original / Spread** on Character. Spread divides spectral work, including FFT stages, and staggers the tank/input pitch roles. It retains the 120 ms analysis window and 30 ms hop, adding one hop to the pitched path while dry timing stays unchanged. This is an explicit saved choice, independent of Refined processing. New instances and older states without it use Original; the Voiced Shimmer and collection presets select Spread. A live scheduling change primes and warms the prepared alternate bank before a 20 ms fade, temporarily running both banks. In steady Spread/Input routing, the unused tank pitch bank sleeps. Selecting Tank/Both refills it with current audio for about 300 ms before the usual 50 ms route fade; the Input path remains audible while it warms, and an interrupted change can cancel the wakeup. Original-only routing retains its earlier behavior. Prepared memory remains allocated, and Both routing still processes both stages. High sample rates, many instances and live transitions involving Original can exceed callback budgets; see the dated measurements in [audio qualification limits](testing.md#retained-audio-qualification-and-limits). Device performance must be qualified on the actual setup.

**Vowel broadband body (development):** Vowel hall adds **Broadband body** on Character. It mixes a wet bed beneath the existing vowel resonances, bypassing the formants while retaining common cuts and Width, helping material with little energy at the formant frequencies. Zero preserves the formant-only response; dry audio and feedback are unchanged. The control ramps over 20 ms and is stored with projects/presets/Compare. New instances and older states without it use zero; the Voiced Vowel and collection presets use a body contribution. It changes tonal balance and does not guarantee perceived loudness on every source.

**Processing (development):** Applicable types show **Original / Refined** on the Character page. Original remains the default and is restored when older saved states lack this choice. Refined adds a short, signed wet-output diffusion stage with frequency coloration to Studio Plate and Cloud field; it uses settled integer tank taps when motion is off in Drifting, Clear and supported digital spaces. The control appears only when the selected engine uses it; Legacy/Modal Plate and Shaped reflections retain their own processing. Processing is shared across types and stored in projects, presets, Compare and portable preset files, with editor Undo/Redo. The new Bright short plate, Modulated cloud and Grand gallery factory voices explicitly select Refined. This is an unreleased opt-in change; audible improvements and loudness matching remain unqualified.

Standalone Reverb also shows current-block L/R input and output sample peaks in dBFS. The output reading includes wet/dry mix, Send, ducking and Output trim; mono is shown in both columns. Silence or unavailable data appears as a dash, and readings at or above 0 dBFS are highlighted. Current shows the latest block; Maximum shows native maxima retained across blocks until Reset peaks, processor reset or prepare. A 0 dBFS reached indicator stays visible after a brief full-scale event. Reset peaks acts on the next audio block, with pending status if processing is stopped. This telemetry action does not change audio, saved state or Undo. These are sample peaks, not true-peak or loudness measurements. Short windows keep the labelled numeric output controls visible while hiding their duplicate knobs.

**Reverb:** Room, Hall, Plate, Chamber, Spring, Shimmer, Nonlinear, Convolution, Church, Ambience, Vintage hall and Vintage random remember separate settings. Church has a larger sixteen-line network with dense scattering, long reflections and a 6 s default decay; Ambience emphasizes short early reflections over a quiet, sparse late field with a 0.35 s default decay. These two types always use their dedicated networks; they have no Legacy selector.

Reverb peak measurement defaults to Sample. Choose 8x peak for an optional finite reconstructed-peak estimate in dBTP, with independent input/output L/R readings, Current/Maximum views and Reset peaks. The choice is saved and supports Undo/Redo and Compare; measured maxima are transient. Reset takes effect on the next audio block. Turning the estimate off clears its histories and stops its extra computation. This meter adds no audio latency and does not change or limit audio. It is an estimate, not a certified true-peak meter. Short editor windows keep the labelled numeric Wet/Dry/Width controls visible instead of the duplicate knobs.

Nonlinear Hold circulates stored excitation through the current early envelope and sustains the independent late network. Freeze excludes new input; Infinite adds new diffused input. Duration and Shape edits wait for release, and modulation pauses. Output tone and Late level remain active. The early pattern repeats over Duration; this is an original hold mechanism. Releasing Hold restores ordinary feedback and decay; Spillover releases outgoing Hold before draining.

**Hold headroom (development):** Infinite keeps admitting new input to a sustained tank; Freeze stops new held excitation. Earlier continuing-input tests reached safety clamps, especially maximum Nonlinear with a Calibrated return. The October 22 implementation adds smooth buildup handling to Nonlinear, Dispersive Spring and Rising while retaining these distinct Hold input policies. All 16 bounded headroom fixtures pass on the final local Release build without final safety-clamp hits. This does not establish indefinite stability, every possible input or listening acceptance. Reduce incoming level or excitation duration when needed; Wet or Output attenuation lowers the final level but cannot restore an already saturated tank. Return calibration changes wet readout gain rather than feedback.

Nonlinear reverb has a Motion tab. Modulation moves both the reflection taps and the late reverb delays, with up to 2 ms peak movement at full depth. Mod rate controls both stages from 0.05 to 8 Hz. The default zero depth retains fixed delays. This is an original modulation design; the timing graph still shows only the early amplitude envelope.

Reverb adds Drifting hall, Drifting chamber and Drifting diffuse. These original spaces use separate long, short and medium-delay networks. Tape feedback adds Drive and frequency emphasis around feedback saturation; zero Drive retains linear feedback. Motion combines irregular Wow and faster Flutter with a shared rate control. Tone includes independent Bass decay and crossover. Each type remembers its settings. Freeze excludes new excitation, Infinite admits it, and both suspend saturation and moving delays until released. Spillover retains the outgoing settings and lets the old tail decay when changing types. The existing Vintage hall/random stay unchanged. The new type selector preserves old automation mappings. These are original algorithmic spaces, not calibrated reproductions of commercial reverb or tape hardware; the timing guide remains nominal.

Reverb adds Clear plate, Clear room and Clear random. Clear plate uses sixteen delays with distributed output taps; Clear room uses eight shorter delays and explicit early reflections; Clear random crossfades between stationary randomized taps. Onset separates Early diffusion from Onset spread; Space retains Late diffusion. Motion controls depth and rate, while Tone separates Bass decay and crossover from damping and wet filters. Each type remembers its controls, supports Freeze/Infinite and can retain its outgoing tail with Spillover. Onset spread shapes delay timing rather than adding a fixed silent wait. These are original algorithmic spaces; the timing guide is schematic and commercial sound equivalence is not claimed.

Reverb adds fourteen original digital spaces: Radiant hall, Diffuse plate, Compact room, Cross chamber, Ensemble space, Reflection field, Vault, Grain hall, Grain plate, Shaped reflections, Long nave, Grand gallery, Aperture chamber and Aperture hall. Each remembers its own settings. Feedback spaces offer 0.1-70 s nominal Decay, independent Early/Late diffusion, Motion, Bass decay and Hold input policy. Attack spreads the onset, except Reflection field where it balances early reflections against the tail. Shaped reflections instead has a 25-2000 ms Duration and an envelope that moves from truncated decay through flat to reverse; it has no Hold or feedback tail. Era changes among prepared 24/32/48 kHz processing paths, capped at the host rate, with filtered conversion and different resolution/bandwidth. Grain keeps feedback quantization even in Clean. The two Aperture spaces add a feedback-smoothing control. Spillover preserves outgoing type/era settings with a 120-second retirement cap. These are original algorithms and nominal controls, not calibrated reproductions of commercial reverbs.

Reverb's Rendered response button replaces the schematic with a read-only diagnostic view. Select a 2, 5 or 10-second window and a Left, Right or Both impulse, then Render response. A fresh wet-only copy uses the current sample rate and published tempo with a -12 dBFS impulse per selected input after 100 ms silent warm-up. Blue/green are left/right, solid lines are peak envelopes and dashed lines are RMS; exact maxima are shown below. Rendering changes neither playback settings nor Undo. Cancel or close stops the worker; changing settings, tempo or rate invalidates the graph. Long predelay or Freeze may produce silence within the finite window. This level-dependent result includes current wet processing but starts with an empty tail; it is not a measured room IR or certified RT60. Preparation stages may finish before cancellation takes effect.

New Room, Hall and Chamber instances use distinct Studio feedback networks and stereo early reflections. Size changes propagation timing independently of nominal Decay; adjusting Size can create a pitch glide while delay lengths settle. Tone & motion adds Modulation and Bass decay (0.5-2x, with a 250 Hz transition), alongside damping, filters and Freeze. Bass decay is a low-frequency target; actual broadband decay also depends on damping and modulation. Each space remembers these controls and its engine selection independently. Older states retain Legacy until Studio is selected; Legacy hides the new controls. These are original algorithmic spaces, not measured-room or commercial emulations.

Prepared **Room > Character** selects Original or Compact bright when Space engine is Studio. Compact bright uses shorter reflections and a separate, less damped network. Both characters share Room controls; Spillover retains the outgoing tail. Legacy uses the original compatibility engine. Old projects select Original.

Studio Room (both characters), Hall, Chamber, Church and Ambience add **Decay filters**. Decay filter selects Legacy damping, Off, or Low-pass with a 200 Hz-20 kHz cutoff. This controls high-frequency loss inside the feedback network. **Output low-pass off** independently bypasses the returning sound's High Cut filter. Legacy damping keeps the original Damping knob; Low-pass uses the Hz cutoff instead. Each space remembers both settings. Hold suspends decay filtering, and outgoing tails retain their own settings. These are original digital filters; old projects retain Legacy damping and the enabled output filter.

Contour room, Open hall and Diffuse loop add Low shelf (-24 to 0 dB), an original first-order 250 Hz shelving cut on incoming audio and every repeat. Zero dB is Off. Low Cut remains a separate high-pass filter. Each spatial type remembers its shelf. At zero input delay, Feedback is ineffective while its saved value remains available for a nonzero delay.

Convolution Motion adds 0-5 ms depth and 0.05-5 Hz rate on a separate Motion tab. It varies a short fractional delay after the wet IR return, with offset stereo phases, so pitch moves; this is an original effect rather than measured venue motion. Zero depth leaves audio unchanged. Controls are smoothed and retained with an outgoing convolution tail when Spillover is enabled. IR source bytes, shape/damping diagnostics and isolated IR audition exclude this outer processor. Dry output is unchanged; interpolation can colour high frequencies. Older projects restore depth 0 and rate 0.3 Hz.

Transitions > Spillover retains outgoing prepared Studio spaces, Studio Plate characters, Vintage, spatial, ambient, echo-room, Convolution, Spring, Shimmer and Nonlinear tails through type changes. New excitation goes to the selected type, while old tank settings drain; outgoing Hold releases to the stored decay. Wet, timing and ducking still apply to the combined return. Dry level does not increase with overlapping tails. Re-entering a retained tank continues its history. Off keeps the original short crossfade, and older states restore Off. Legacy Studio/Plate engines still crossfade. Spring/Shimmer/Nonlinear keep separate outgoing settings and gated predelay histories; held Shimmer releases to its stored decay while pitch feedback continues. Retained tails have finite deadlines and fade before suspension; switching Spillover off cancels retention. IR replacements still use their own kernel crossfade.

Studio Room/Hall/Chamber/Church/Ambience, Studio Plate, spatial room/hall and Shimmer have a Hold tab. Freeze excludes new excitation; Infinite adds it to the sustained tail. Each type remembers its mode, and dry routing remains independent. Hold off restores decay and motion. Shimmer sustains the unpitched tank while held and resumes pitched feedback on release. Older Shimmer states start with Hold off. Internal bounds prevent unchecked accumulation; these original hold behaviors do not establish commercial sound equivalence. Other modes retain their existing controls; the four ambient modes already provide Off/Infinite/Freeze.

Vintage hall and Vintage random now have an independent Tank rate menu in Colour & motion: Host, 24 kHz or 48 kHz. The lower rates are capped at the device rate. Each runs the complete tank with rate-correct timing and filtered conversion; the existing Converter menu still controls the wet-return colour. Rate changes crossfade and follow Tail spillover. Older projects use Host.

New Plate instances use Studio plate, a dedicated algorithmic tank with Compact, Classic and Expansive timing characters. The Plate tab contains the engine selector, character, Decay, Pre-delay and Diffusion; Tone & motion contains Damping, Low/High Cut, Modulation and Freeze. Decay specifies nominal undamped decay; damping and modulation can shorten the measured high-frequency tail. Freeze stops new excitation and holds the tank, while output filters still apply. Older states retain Legacy until Studio plate is selected. Size and Early level are hidden for Studio plate because they do not apply. This is not a physical EMT or commercial-reference emulation.

Spring uses dispersive feedback delays; Shimmer uses an eight-line feedback network with two tunable pitch voices. In Routing, choose Tank for repeated shifting in feedback, Input for a single pitch stage before the tank, or Input + Tank for both independent stages. Shimmer amount controls their pitched contribution. In Voices, Pitch A and Pitch B span -24 to +24 semitones; Voice B blend crossfades from A only (0%) to B only (100%). New instances use spectral Dual voice processing. Older states retain Legacy octave; select Dual voice in Routing to enable the tunable voices. Nonlinear provides Ramp, Gate, Reverse, Swell, Decay, Gaussian, Swoosh and Bounce reflection envelopes with a 0.1-2 second Duration. Feedback repeats the early reflection pattern and Diffusion softens its input. Late reverb adds a separate Level and 0.1-20 second nominal Decay after the reflections. The timing guide shows only the early envelope; feedback and late reverb can extend the actual tail. Older states retain Tank routing, Ramp, zero feedback/diffusion and zero late level. Changes are smoothed, and settings survive type switching, presets, undo and Compare. These are original algorithms, not qualified BigSky emulations. Irrelevant controls are hidden.

The three new types crossfade over 50 ms; their guide describes timing rather than measuring the audio. Send selects wet-only output and turning Send off restores the preceding wet/dry balance. Mix Lock preserves routing and wet/dry settings on preset recall. Type changes, remembered settings and routing changes are undoable. The graph remains a timing guide, not a measured impulse response.

The Timing & ducking tab is shared across types. Tempo sync replaces the manual Pre-delay with nineteen divisions from 1/64 through sixteen quarter-note beats, including triplet/dotted choices; timing follows host tempo (10-300 BPM, retaining the last valid tempo or 120 BPM before one arrives). The actual milliseconds and BPM appear beside the ducking readout. Synced timing delays the combined wet return, capped by the prepared Delay capacity; dry audio stays immediate. Manual predelay retains its original 0-500 ms input-side behavior. Timing changes glide over 100 ms and sync toggles crossfade over 50 ms, so changes can produce a pitch glide. Duck depth (0-24 dB) attenuates only the wet return using a linked stereo peak detector, a 5 ms attack, Threshold (-60 to 0 dBFS) and Release (20-2000 ms). Reduction ramps from zero at Threshold to full depth 12 dB above it. These controls are global across types, and survive presets, undo and Compare. Older states disable both additions. This is not Raum predelay feedback or full reference-feature parity.

Shared Timing & ducking offers divisions through sixteen quarter-note beats. Delay capacity selects a prepared 6-, 24- or 96-second stereo buffer; the default is six seconds. Actual delay is capped and reported beside the meters. Changing capacity clears delay history; longer buffers use more memory, shown at the current sample rate. This wet-return delay leaves dry timing unchanged. Spatial input-feedback delays have separate per-type capacities.

Vintage hall/random Colour & motion adds Converter > Legacy/Resampled, remembered separately by each type. Legacy keeps the old host-rate quantization. Resampled gives Early digital a 24 kHz companded 12-bit wet return and Later digital an up-to-48 kHz companded 16-bit return; the rate never exceeds the host rate. Modern stays at the floating host rate. Prepared input/output filters and causal reconstruction add a few milliseconds to the converted wet path, with 50 ms switching fades; dry timing is unchanged. With Tank rate set to Host, the tank stays at host rate and existing colour filters remain active. This is an original converter effect, not a measured vintage unit. Old projects restore Legacy; outgoing Vintage spillover retains its converter setting.

Convolution retains its original eighth position in the type selector. It works immediately with one original generated room IR; Load IR accepts non-silent mono, stereo or four-channel WAV, AIFF or FLAC, 8-384 kHz, up to ten seconds. Four channels provide true stereo: LL/LR/RL/RR, or LL/RL/LR/RR, selected explicitly in Channel order. The first letter is input and the second is output. Stereo files keep independent left/right paths; they do not contain cross-channel measurements. Original samples stay embedded in projects, presets, Compare and undo, so moving or deleting the file does not break recall.

The Convolution **Shape** view offers Start, End, Attack, Size (0.5-2x) and Reverse. Processing crops the original IR, applies a 10 ms end fade when shortened, reverses if selected, then resizes with antialias filtering and applies the envelope. Size changes both timing and pitch; it is not an independent decay control. The processed IR can reach twenty seconds. **Balance** adjusts Direct, Early and Tail from -60 dB (mute) to +12 dB using user-defined time boundaries and 2 ms transitions. Boundaries are relative to the cropped/reversed response and scale with Size; these are time windows, not automatic acoustic event detection. Attack is measured after resizing. Normalize is on by default, preserves relative path balance, and can compensate overall gain changes; turn it off for absolute IR amplitudes. The graph shows the actual processed amplitude envelope, normalized for display, rather than frequency response or perceived loudness.

Convolution source import, Apply IR edits and Default room show preparation stages and a Cancel preparation button. The previous response stays active until publication. Successful cancellation retains the prior IR and creates no undo entry; unapplied shape edits remain available. Reading, validation and size conversion check cancellation during their work; decay analysis and playback-kernel preparation may finish the current stage first. Cancellation becomes unavailable once publication starts. Progress indicates stages rather than estimated completion time. Project/preset/full-state recall is not cancellable through this dialog.

Convolution Tail enhancement adds an original synthetic wet tail. Amount defaults to 0 (unchanged); Low/Mid/High decay set nominal 0.1-20 s losses in three separate feedback networks. Tail bands sets the input splits; the effective high split is at least twice low and below Nyquist. Width also applies to the added tail. Decay describes the added network, not the measured combined room response. The source IR, shape/decay graphs and isolated audition exclude this outer synthesis. Tail enhancement can lengthen the audible return, but cannot reconstruct missing room detail or frequencies. It retains settings through type changes and outgoing Spillover, and participates in Undo, Compare and project/preset storage.

Convolution **Bright** adds a prepared synthetic high-frequency response following the applied early/tail energy. Brightness (x) is 0-1 and defaults to 0 (unchanged). It starts after Direct end scaled by Size, follows a causal 10 ms energy envelope and fades at the response end; it does not extend the IR. At 1, the added noise response has half the original early/tail RMS before Normalize. The fixed high-pass corner is 3 kHz or 20% of source rate, whichever is lower. This is an original synthetic addition, not reconstruction of missing venue detail. It cannot produce frequencies absent from the incoming audio. Apply prepares the combined response; its waveform, decay diagnostics, normalization and isolated audition include Bright. Original source samples remain embedded unchanged.

Four-channel IRs also expose **Sources**. Left/Right source blend each range from 0 (recorded left source) to 1 (recorded right source); defaults 0/1 retain the original true-stereo matrix. Each input interpolates the two recorded source columns while retaining both output microphones. This supports both Channel order choices. Cross terms acts on the blended matrix and Normalize acts on its combined response; opposed measurements can cancel. These controls require Apply and share cancellation, Undo/Redo/Compare and portable state with other IR shaping. They do not calculate a new geometric location or work as a stage positioner. Mono/stereo IRs ignore saved source blends.

Convolution Decay offers optional Analyze octave bands: ten separate base-10 octave filters, nominal 31.5 Hz to 16 kHz. Each reports diagnostic T20/RT60, its filter method, or a reason it cannot estimate reliably. Bands beyond the source rate, insufficient decay/noise margin, and decay shorter than filter ringing are unavailable. Analysis runs during preparation and does not change the audio. It is not a certified room measurement. Four-path IRs also have Position: enter measured XY coordinates for the recorded sources and microphones, then requested source coordinates (metres). Defaults are illustrative. Direct placement changes only the Direct interval using distance-dependent delay and bounded gain; measured reflections stay in place. A displayed common causal delay preserves relative arrivals when a requested path would be earlier. Size must be 1 and Reverse off; source-column blends are inactive while placement is enabled. Drag or arrow-key requested markers, or type coordinates, then Apply. Coordinates, analysis preference and embedded source audio share Undo/Redo, Compare and portable state. This is an original direct-path approximation, not a new measured room position.

Convolution > Balance > Output layout defaults to Stereo sum. With a four-channel IR, Four outputs sends LL to left to Main L and RR to right to Main R, with RL to right and LR to left on auxiliary 3/4. Route that pair using a track send. Cross terms scales the cross pair. Adding the pairs recovers the existing true-stereo matrix, before independent destination processing and send gain/pan. The four-path IR channel-order selector is unchanged. This is a declared matrix-path split, not an arbitrary surround or 2-input/4-speaker room renderer. Mono/stereo IRs retain stereo-sum behavior. Long IRs use non-uniform FFT tail partitions without adding output latency.

Convolution **Damping** adds independent Low/Mid/High tail attenuation. Each value is 0 (unchanged) or 0.1-20 seconds for an additional 60 dB decay envelope; smaller values damp more strongly. This is additional damping of the recorded tail, not a measured room decay or a way to lengthen missing audio. For example, a clean exponential 2 s tail with an additional 2 s envelope has a 1 s combined decay. It begins at Early end after Size scaling, preserving samples before that boundary. Low/High split set the three frequency regions; High split must be at least twice Low split. Splits are limited below the source IR's Nyquist frequency. Offline complementary zero-phase bands can redistribute reflection transients after the boundary. The waveform includes damping. Normalize can change overall gain after damping; disable it to preserve absolute amplitudes.

Convolution **EQ** contains a low shelf, two bells and a high shelf, each with frequency and +/-12 dB gain. Bells also offer Q (0.3-6). **EQ On/Off** bypasses all four bands without losing values; **Flat EQ** clears their gains in the draft. These are standard minimum-phase peak/shelf filters, not a circuit emulation. Frequency clamps below playback Nyquist; the graph is calculated from the actual applied coefficients at the displayed playback rate. It shows these four EQ bands only, excluding the IR spectrum and separate wet Low/High Cut controls. EQ runs after convolution/IR normalization, on wet audio only; boosting EQ therefore remains audible with Normalize on. The IR waveform does not include this downstream EQ. Its filter ring-out is included in the reported processor tail. EQ-only edits preserve the sounding convolution tail and crossfade prepared filter banks over 50 ms. They do not rebuild the IR or interpolate coefficients on the callback.

Edits remain a draft until **Apply IR edits** (or Enter); one Apply makes one undo step. Escape or **Revert edits** discards the draft. These prepared-IR edits belong to full state, not scalar parameter automation. FFT preparation runs off the audio callback, and all four paths switch together over 50 ms; existing tails crossfade rather than spilling over for their full duration. Invalid files/settings leave the current response intact. Older states restore neutral shaping and their existing end trim. Pre-delay, Low/High Cut and Width remain available. **Default room** restores the one supplied response; no sample pack is required.

**Ambient reverb modes:** Rising space uses a 0.01-5 s Rise on the wet return, or on both input and dry audio. A 50 ms quiet gap rearms the next swell; the existing tail continues during that gap. The linear rise has a 3 ms smoothing stage. Bloom field sends an eight-stage build-up section into a separate reverb tank: Bloom length sets its 0.02-2 s length scale, and Bloom feedback independently extends that section. This scale is not an exact onset or overall decay time. Cloud field uses a longer input-diffusion cascade and tank, with 1-50 s nominal tank decay and motion focused on the input diffusion. Vowel hall adds three resonant bands with AH/OH/OO, paired sweeps or deterministic random morphs, plus Mild/Medium/High resonance. It is an original filtered reverb, not a sampled or synthesized choir.

All four have independent memories, Size/Diffusion, motion depth/rate, bass-decay ratio, damping and wet cuts. Infinite removes tank decay while allowing new excitation; Freeze also blocks excitation and stops delay modulation after its fade. Stored tank states are bounded during accumulation. Neither hold mode promises a mathematically unchanging waveform, and changing size can retune a held tail. With Spillover Off, a 50 ms type fade ends the previous mode. Spillover retains the wet return and releases outgoing Hold to its stored decay. Nominal tank decay excludes build-up/diffuser tails and is frequency-dependent when bass/damping/motion are active. Host tail reports are capped at 120 seconds. Legacy types and their stored settings retain their previous paths.

Magnetic Heads adds Hold with Freeze or Infinite input policy. It preserves the echo history through a single integer-length lossless return while the multi-head output and output tone remain active. Time, head-count and spacing edits wait for release; normal feedback and motion return on release. Infinite retains the existing bounded overload clamp. This is an original looping policy, not a tape-machine model.

**Magnetic heads and Positioned room:** Magnetic heads offers three, four or six playback taps. Last head time sets the last repeat (200-1500 ms); Even spacing divides that time equally and Uneven uses an original nonuniform pattern. Feedback, limited to 98%, comes from the last head or the final two in Uneven mode. Diffusion softens the taps and Wow and flutter adds two speeds of motion. Damping/filters progressively shape feedback and the wet output; zero Damping bypasses that tone stage. A +/-2 internal feedback bound controls overload, without claiming magnetic saturation.

Positioned Room Hold circulates the captured excitation through the current reflection pattern. Freeze rejects new wet excitation; Infinite adds it. Room size, shape, source position and damping changes wait for release. Output cuts and width stay active, and the positioned dry signal stays live. Releasing Hold restores finite decay; Spillover releases outgoing Hold before draining. This repeats an original finite reflection pattern, not a measured room response.

Positioned room is a finite geometric reflection model with Square/Wide/Long shapes, approximately 9.3-92.9 square metres of area and independent source left/right/front/back controls. The diagram shows the source and fixed listener; moving the source also changes dry panning and distance attenuation. It computes 124 image paths per channel with distance/order attenuation. Stereo input stays separate; this is not binaural/HRTF processing or a measured venue. Damping reduces wall reflection strength and darkens the return. There is no tank Decay control. Geometry glides over 100 ms, which can shift pitch during movement. Both types retain existing timing/ducking, independent memories, Send, Mix Lock, Undo and Compare. Manual predelay feeds the effect; shared tempo sync delays its wet return. Type changes crossfade over 50 ms with Spillover Off; enabling it retains the outgoing wet tail. Long echo tail estimates are capped at 120 seconds.

**Plate colour and chorus:** Studio plate adds Input, Motion and Wet EQ views. Input high pass is a 12 dB/octave filter before Input drive; its 20 Hz endpoint bypasses it. The original asymmetric colour stage affects both the dry and wet signals and compensates by the inverse drive gain; it is not measured loudness matching or a tube-circuit model. Set Wet to zero to use the input stage alone. Drive zero is a colour bypass. Chorus applies only to the wet branch, before or after the plate; Chorus amount blends up to 50% delayed signal with independent stereo motion. Plate Modulation still moves the tank delays independently. Wet EQ provides low/high shelves, +/-24 dB with 20-2000 Hz and 200-20000 Hz frequencies. Its switch bypasses both shelves. Neutral/off defaults preserve older plate audio. Input/chorus/EQ controls are hidden in Legacy and inactive in other reverb types. Parameter changes smooth and full-state Undo/Compare/presets retain these settings. The optional Modal engine below adds original physical dispersion. Measured character/transducer responses, native-rate drive aliasing and listening acceptance remain open.

**Modal plate (development):** Plate engine > Modal selects an original simply-supported rectangular tensioned plate. Geometry sets Length, Aspect ratio, Tension speed, Bending coefficient and a 256/512/1024 mode budget. Exciters positions mirrored left/right inputs; Pickups moves independent left/right velocity pickups. Position controls range from 0.02 to 0.98 of each dimension, with Y measured down the diagram. These preparation controls clear this plate's tail and are not automatable. Decay/Damping, wet filters, Width, preamp, chorus, shelves, Hold and Spillover remain available; Studio-only Character/Diffusion/Modulation are hidden. Freeze excludes new input, Infinite accepts bounded new energy. The finite bank runs at up to 24 kHz and can contain fewer modes when geometry pushes resonances above its limit; higher budgets use more CPU and add upper resonances. It can sound tonal and is not a calibrated EMT/material model. Existing projects and new-instance Studio defaults remain unchanged. Project/preset/Compare/Undo retain the new engine and geometry.

**Spatial reverb types:** Contour room and Open hall use distinct feedback networks with early taps inside their delay lines; Dense changes the scattering, and Freeze holds the network. Diffuse loop places six modulated allpasses per channel inside an echo-feedback loop: each repeat becomes more diffuse, and Feedback sets its repeating tail. It has no separate Decay, Dense or Freeze control. These are original designs, not NI Raum emulations. Each type remembers its own input-delay, feedback, sync, division, density, modulation/rate and Reverb amount controls, as well as its standard space settings.

Input echoes provides 0-2000 ms manual delay or tempo subdivisions through four bars. The prepared synchronized limit is **6000 ms**; slower/longer requests show the effective delay and an explicit cap notice. Integer taps avoid interpolation loss at steady times, with 50 ms crossfades when the time changes. Low Cut and High Cut filter incoming audio and feedback repetitions; their 20 Hz / 20 kHz endpoints bypass the respective filter. Room/hall echoes can repeat unchanged at 100% feedback below the feedback limiter when both filters are bypassed. Diffuse loop retains its diffusion and damping inside the loop. Reverb amount blends direct echoes and space output. The shared Ducking controls remain available. Switching types gives a 50 ms crossfade; it does not retain a full-length tail from the previous type. Inactive modes suspend and invalidate history without clearing their full buffers on the audio thread. Infinite/very long tail estimates use a finite 120-second horizon; extend or trim exported tails deliberately. Subjective density/colour and hardware matching remain unverified.

Spatial Input echoes adds Input delay capacity, saved independently for Contour room, Open hall and Diffuse loop. Choose 6, 24 or 96 seconds; old projects keep six. Changing capacity clears only that space's tail. Existing synced divisions through sixteen quarter-note beats use the selected capacity; the diagram shows actual delay and any cap. Manual Input delay retains its 0-2000 ms range. Larger capacities use more memory, and the diagram estimates all three prepared delay buffers together (up to about 442 MB with all three at 96 seconds/192 kHz). This capacity is separate from shared wet-return Delay capacity. Configuration changes are not automatable; project/preset/Compare/Undo and type memory retain them. Feedback tails remain conservatively bounded at 120 seconds for host reporting and outgoing spillover.

Dispersive Spring adds a dedicated Hold tab. Freeze sustains the stored sound and excludes new input; Infinite keeps adding input. Hold suspends propagation loss, damping and motion. Saved spring-count, Tension and Dispersion edits take effect on release. Output tone stays active. Outgoing Hold releases to the stored decay when Spillover is enabled. Legacy Spring retains its existing behavior.

**Dispersive Spring (development):** Spring engine selects Legacy or the opt-in Dispersive model. Existing projects and current defaults retain Legacy. Dispersive provides one/two/three parallel bidirectional springs, Clean/Combo/Tube/Overdrive input dwell, 0.8-10 s nominal Decay, Tension, Dispersion, Motion and +/-10 dB Low end. Tone retains damping and wet cuts; Timing & ducking retains predelay and ducking. Size/Diffusion and the old generic Freeze control are hidden because they do not control this model. Tension changes propagation time and resonance spacing; Dispersion changes arrival time by frequency. Parameter transitions can retune the tail. Dwell is applied before the tank; Tube/Overdrive use original native-rate saturation, not a calibrated valve circuit. Nominal decay includes allpass group delay at 1 kHz before additional damping; decay at other frequencies differs. This is an original digital model, not a measured spring or commercial emulation. Switching engines/types crossfades for 50 ms with Spillover Off. With it enabled, Dispersive Spring retains its saved settings and drains before suspension.

**Vintage low-band decay (development):** Vintage hall and Vintage random add Bass decay (0.25-4x) and Bass crossover (100 Hz-10 kHz) in Tone. Each mode remembers its own values. The multiplier sets the asymptotic low-frequency decay target; damping, crossover, interpolation and motion can shorten or reshape measured band decay. Default 1x retains the previous signal arithmetic. Longer bass tails extend the host-tail estimate and dormant engine draining. This does not add converter emulation or establish commercial sonic equivalence.

Inactive Spring, Shimmer, Nonlinear and Convolution processing drains before suspension. Returning after suspension starts without replaying input received while the type was inactive. IR and EQ edits made while Convolution is inactive are ready when it is selected again. All these prepared engines can retain their outgoing wet tails with Spillover. IR replacements still use their own kernel crossfade.

The development checkout adds **Vintage hall** and **Vintage random**, among standalone Reverb's 41 types. Both use an original nested-allpass stereo tank: Hall uses continuously moving chorus taps, while Random crossfades stationary randomized taps and uses longer diffusion sections. Space controls Size, Diffusion and nominal Decay. Colour & motion provides Early digital, Bright digital and Clean, Motion depth (0-1) and Motion rate (0.05-2 Hz). Early digital combines an 8 kHz bandwidth limit, coarse modulation resolution and companded output quantization; Bright digital uses 16 kHz and finer resolution; Clean removes quantization. The actual wet bandwidth is also limited by High Cut and the playback sample rate. Colour bandwidth/output changes fade over 50 ms. These treatments do not reproduce any commercial converter or internally downsample the tank. Tone provides Damping and wet cuts. Each type remembers its own controls; Timing & ducking and wet/dry routing remain shared. Freeze and Early are not available for these types. Size and motion changes can shift pitch. Inactive tanks drain on silence and suspend; Spillover can retain the outgoing wet tail through type changes. Older projects retain their existing type. The other reference modes and listening acceptance remain open.

**IR audition (development):** Convolution's **Audition** tab offers Audition IR with Impulse or an 80 ms Noise burst, sent to Both, Left or Right inputs. It plays a snapshot of the applied IR, shape/damping/normalization and wet EQ through the Master level/pan/mono, bypassing FX chains and outer reverb Mix/predelay/cuts/ducking. Apply or Revert pending edits first. One audition plays at a time; Stop cancels queued preparation or fades playback over 10 ms. Closing/changing the editor, window blur, device changes, source removal and expired editor heartbeat stop it. Preparation progress is shown between stages; an in-progress FFT preparation finishes before cancellation is observed. Preview peak is capped at 0.25 (-12.04 dBFS) without boosting quiet responses; any attenuation is reported. Tails are capped at 24 seconds with an end fade. The preview is output-only and is not part of track processing or offline export. Device-level routing and subjective quality still need audition acceptance.

**True-stereo cross terms (development):** Four-channel IRs expose Cross terms (x) in Balance. 1 retains the full true-stereo matrix; 0 removes Left-to-Right and Right-to-Left paths while preserving Left-to-Left/Right-to-Right paths and their normalization. Apply smooths the gain over 50 ms without resetting the convolution tail. Undo, Compare, presets and embedded portable state retain it; older states use 1. Mono/stereo IRs ignore it. The displayed source envelope excludes this downstream gain; IR audition includes it. This is crossfeed control, not acoustic source positioning.

Convolution's read-only **Decay** view displays the applied IR's backward-integrated broadband energy after Early end. When the tail passes conservative checks, Estimated RT60 extrapolates a -5 to -25 dB line fit; the shaded region is that fit interval. Silence, short tails, high endpoint energy and inconsistent decay show an unavailable reason. This diagnostic sums channel energies and excludes wet EQ, cross-term gain and outer Reverb controls. It does not certify an acoustic measurement or synthesize a longer tail; edits still happen in the other IR views.

Convolution **Decay > Band** selects Broadband, Low, Mid or High. Low/Mid/High use the applied Damping splits (the displayed limits account for source sample rate), with separate curves, fits and rejection reasons. These overlapping broad filters are not octave-band measurement filters. Leakage, ringing, noise and trimming can bias the diagnostic. **Audition** is now a separate IR tab; leaving it stops the preview. The IR tabs wrap within the checked 620x720 and 980x580 layouts.

#### Limiter, gate and saturation

**Saturation engines:** Legacy retains the earlier Tape/Tube/Transistor/Clip/Crush/Console/Transformer/Foldback voices. Flux, Valve sag, Iron memory, Console slew and Push-pull are original frequency- and history-dependent voices, not calibrated commercial or hardware emulations. Dynamics controls their memory contribution. Input trim and Boost (+20 dB) feed Drive; Estimated compensation applies an explicit -0.42 dB per positive driven dB estimate, not measured loudness matching. The nominal reference is a -18 dBFS peak sine. New engines put Low cut and Tilt before saturation, offer a Corner bump at the cut frequency and a post-saturation High cut with 6/30 dB slopes. Input, output and driven-peak readouts distinguish level positions. Quality retains Off/2x/4x and delay-aligned Mix; changing quality can change reported latency. Engine changes fade through aligned dry. Legacy restores the old post-filter and compensation behavior and hides new controls; NAM embedded processing does not consume these additions.

**Limiter response:** Classic preserves the previous processing. Swift, Balanced and Sustain are original two-stage responses, with separate fast peak handling and slower recovery. Recovery exposes Slow attack, Release and Auto recovery; Channel links controls transient/safety linking separately from the slower envelope. Both links at zero allow independent channels, while 100% shares the strongest reduction. Auto recovery lengthens release after sustained reduction. These are not emulations of commercial limiter styles. Maximize off in the new responses applies no makeup gain; Maximize on scales toward Ceiling. True Peak remains independently protective per channel. Response changes blend over 10 ms; Off quality retains 20 ms latency, while oversampling adds conversion and output-guard delay. Older states recall Classic. Measurement pause/reset does not alter the audio response.

**Limiter gain workflow:** Gain workflow offers Link threshold & ceiling and Unity audition. Link moves both controls by the same dB amount in one undo gesture, stopping when either reaches its existing range limit. It links editor gestures; host automation remains independent. Unity audition smoothly removes the applied makeup gain while keeping limiting active, for judging reduction without the level boost. It does not match perceived loudness. Both controls are stored in presets/projects/Compare and default off for older states.

**Limiter measurement:** Integrated loudness and Loudness Range accumulate complete K-weighted windows while Measuring is active. Pause/Resume excludes paused audio from I/LRA; current momentary, short-term and peak readings continue. Reset clears the measurement, its maxima and recent output/reduction display. LRA is marked provisional during the first 60 measured seconds. These measurements are temporary and are not restored by project/preset/Compare. The fixed 0.01 LU histogram approximates gate boundaries and percentiles; full EBU certification is not claimed. This addition does not change limiter gain processing or add final-export dither.

**Gate and Expander (development):** Gate retains the existing binary open/hold/close behavior. Mode > Expander selects continuous downward expansion with Ratio 1-10, Knee 0-12 dB and reduction limited by Range. Attack/Release smooth applied gain; Hold/Hysteresis are Gate-only. Detector retains Peak/RMS/Auto, HPF/LPF and rate-correct timing. Detector Listen outputs that filtered stereo signal exclusively, independent of Mix, with a 20 ms transition. The main view shows the actual detector level and envelope stage. All new settings support automation, Undo, Compare and project/preset recall; older states choose Gate with Listen off. Detector integration adds to the displayed gain timing. External keys are selected separately as described above; upward expansion is not part of this mode.

#### Preamp, graphic EQ and alignment

**Align tracks (development):** Add Gain Phase to two to eight related tracks, open Align tracks, choose a reference and select the group. Play a continuous section with looping off, then Analyze inputs. Review the L/R delay and polarity proposals before Apply group. Hear before/Hear aligned auditions the whole group; editor Undo/Redo restores all members together. Analysis captures the selected duration at each utility input, before its own controls but after upstream FX. All members are delayed to the latest arrival, so the reference can receive delay. Apply replaces timing/polarity, enables processing and uses the accepted optional all-pass fit, otherwise turning manual phase rotation off; gain stays unchanged. Weak/repetitive signals, changed controls, missing members and excessive delay spread reject the operation. Match is a correlation heuristic, not confidence in acoustic correctness. Independent L/R can change stereo arrival differences; Stereo linked applies one common offset/polarity and preserves the captured input timing relation. Downstream FX/PDC are excluded; the separate Spectral FIR option is described below. Capture/group selection is temporary; applied controls retain ordinary project/preset/Compare storage. Live-device and listening qualification remain open.

Align tracks Capture offers Short (up to 0.5 s), 2 s or 4 s. Longer captures compare beginning, middle and end windows, each limited to 65,536 samples. All three must be measurable, agree in polarity and have lags within one sample; individual lags appear in the result. This catches changing offsets and inconsistent sections. Short capture retains its 65,536-sample limit, so it is shorter than 0.5 s at high sample rates; the actual duration is shown. At least 4,096 samples are required: at an 8 kHz device rate, choose 2 s or longer because the half-second option is rejected before capture. Capture buffers are prepared before recording and retained for reuse. Changing duration invalidates a proposal; changing sample rate during analysis or before initial Apply rejects it. Undo/Redo clears stale proposal/audition status. Group selection and analysis preferences are temporary; applied controls keep normal project storage.

Gain Phase > Align tracks adds optional Fit all-pass phase. After a timing estimate passes its existing confidence checks, it searches the existing one-corner filter (one to four first-order stages) and a small timing adjustment. Broadband coherent evidence must improve in both capture halves; Stereo linked applies a common filter and rejects a fit that worsens either measurable channel. The result shows the corner/stages and phase agreement, or why time-only was retained. This percentage is a heuristic, not a probability of acoustic correctness. Analysis leaves audio unchanged; Apply group replaces manual phase settings with the fit or Off, and before/aligned audition and Undo/Redo restore the complete group. This bounded original fit is not arbitrary spectral correction or proprietary reference emulation. Downstream FX/PDC and listening/device qualification remain outside the analysis.

**Saved spectral phase alignment (development checkout)**

In Gain Phase > Align tracks, Phase correction offers Timing only, All-pass fit and Spectral FIR. Select related existing instances, choose the reference and play an uninterrupted section with looping off. Spectral FIR learns a frequency-dependent correction from one capture half and checks its rendered response against both halves. Weak, inconsistent or narrowband evidence keeps a unity curve; the accepted timing/polarity proposal remains available. The displayed phase agreement and ripple describe measured evidence, not acoustic correctness. Listen before accepting the result.

Apply group saves the curve in every selected instance, disables the previous manual all-pass rotation and enables spectral processing. The reference receives a unity curve. Editor Undo and Hear before/Hear aligned restore the whole group. Each enabled instance reports 2,304 samples of latency to the host, including when bypassed. Spectral > Correction scales the saved phase curve; Spectral phase switches the FIR on/off while retaining the curve. The graph shows requested phase, which the finite FIR approximates. Copy L to R / R to L includes the saved curve. Presets, Compare and project state retain it; older sessions default Off. Downstream effects, changed routing and whole-song group discovery are not analyzed.

**Long alignment spans (development):** Gain Phase > Align tracks > Capture offers 30/60/120 s in addition to the short 0.5/2/4 s choices. Long spans retain three native-rate windows at the beginning/middle/end, each up to 65,536 samples; stereo storage is at most 1.5 MiB per instance, or 12 MiB for eight. Playback must remain uninterrupted through the gaps. Every measured section must agree in polarity and within one sample; silence or ambiguity can reject the proposal. These modes use timing/polarity only; choose up to 4 s for an all-pass or Spectral FIR fit. The result distinguishes elapsed span from retained audio. Cancel analysis or leave the panel to abort without changing audio; native progress and a six-second editor heartbeat protect abandoned captures. Unmeasured gaps are not evidence of agreement.

**Find related groups (development):** Check two to eight existing Gain Phase instances, or use Select available to check up to eight, then play and choose Find related groups. This timing/polarity scan uses the captured audio, not track names. Every pair and lag/polarity cycle must qualify, so unrelated sources, silence, inconsistent timing or weak bleed can remain unmatched. Choose a discovered group to review its member/channel results, then Apply group; only that group changes. Undo/Redo restores the whole applied group. Unmatched inputs retain their settings. Use group for analysis checks its exact members and reference for a subsequent phase fit. The selected reference is preferred when part of a group; others use the strongest measured aggregate relationship. Discovery proposals are temporary and invalidate after input settings or history changes. This conservative workflow does not analyze a whole song, infer unmeasured bleed relationships or create DAW track groups.

**Separate utilities:** Preamp provides oversampled input drive, colour and output trim using an original nonlinear transfer. Graphic EQ provides independent ten-octave and 31-third-octave gain banks, selectable Stereo/Left/Right/Mid/Side targets, optional 12 dB/octave low/high cuts, output trim and a Flat bank action. The 31-band bank uses Low/Mid/High pages. Select frequency labels to group bands; dragging a selected fader or applying an Offset changes the group with one Undo step. Flat bank resets only the active bank. The response graph uses the native filter coefficients for the selected target and includes output trim; pre/post spectra use stereo energy in dBFS, so opposite-polarity channels do not cancel. Analyzer Off hides the spectrum. Both banks and cuts survive presets, Compare and project recall; old projects keep the ten-band bank with cuts off. The display offers 6/12 dB ranges. The display automatically expands to show gains outside the smaller range; changing the display range does not alter audio. Gain Phase provides gain/boost, polarity, integer Delay plus Fine (0-0.999 sample) for each channel, independent all-pass Phase L/R and live output stereo correlation. Timing L/R tabs keep deliberate delay separate from phase rotation; Phase tabs expose an enable, Corner and 1-4 stages. Each stage rotates 90 degrees at its corner with unity settled magnitude. Copy L to R / Copy R to L copies timing, polarity and phase as one Undo action. Fine uses causal cubic interpolation: upper-band magnitude/phase differs from an ideal delay. All controls retain existing state/Compare behavior; old states restore Fine zero and Phase off. Manual-view stereo correlation is not reference-track confidence. These are independent FX-chain entries.

Preamp also offers a **Tone EQ** switch, defaulting off in new and older states. Low & high contains a low shelf (Off/35/60/110/220 Hz, +/-16 dB) and a fixed 12 kHz high shelf (+/-16 dB). Mid & filter contains a bell (Off/360/700/1600/3200/4800/7200 Hz, +/-18 dB) and an 18 dB/octave high-pass filter (Off/50/80/160/300 Hz). Switching a band Off hides its unused gain control and retains the value. Tone EQ bypasses all four sections while retaining settings. These original digital filters run after colour and before output trim, with 10 ms control transitions and unchanged oversampling latency. They approximate the stepped workflow, not measured analogue circuit curves; Legacy retains the existing colour model; Original stages is a separate opt-in choice.

Preamp's **Saturation reference** shifts the digital level at which its colour curve acts, from -24 to 0 dBFS peak. Zero preserves older projects. Lower values add colour sooner while keeping small-signal Drive/Output gain; Colour zero stays linear. Input/output readouts show sample peaks and sine-peak-calibrated averages before Input drive and after Output trim. Driven peak is measured relative to Saturation reference. This reference is neither a hard clip ceiling nor an interface dBu setting; the preamp is an original approximation.

Gain Phase **Align tracks > Channels** defaults to Independent L/R. **Stereo linked** proposes one delay and polarity for both channels of each instance. Both measurable channels must agree in polarity and within one sample; a silent/insufficient partner uses the disclosed usable channel, while conflicting or ambiguous estimates disable Apply. This retains the captured input's L/R timing. Apply replaces existing manual timing/polarity, and editor Undo or Hear before restores the complete prior group.

#### Delay and modulation

**Delay Multi/Dual (development):** Mode offers Digital, Tape, Analog, Multi and Dual. Multi alternates four weighted heads between channels; Topology changes their spacing and Head feedback controls the shared loop. Dual runs A and B in parallel with independent feedback. B timing sets its time ratio (0.5-1), motion and Topology (B blend and stereo spread); B tone controls its feedback filters/saturation. The diagram shows target timing ratios, not a measured echo response. Motion exposes optional Custom wow plus flutter; leaving Custom wow off retains mode-dependent wow. Ducking adds attack, release and maximum reduction. Diffusion blends a four-stage wet diffuser after the main repeats; Span sets its total delay from 5 to 200 ms. It adds smear after the displayed repeat time and does not compensate the main delay or change its feedback. Amount zero is the default and preserves the earlier audio. Amount/Span changes are smoothed; turning Amount fully off discards the diffusion tail after the fade. Sync keeps the existing note divisions. New controls support Undo, Compare and preset/project recall. Older states keep their three-mode interpretation and defaults. The extended lines are prepared even in the three old modes; those modes retain exact tested output. These are original delay topologies, not commercial emulations.

**Modulation sync and modes (development):** Chorus/Flanger/Phaser now keep manual Rate in Hz separate from Sync Cycle length (straight, triplet and dotted choices). Old synced states map to their previous duration. The running-rate readout uses the actual smoothed LFO rate; the drawn wave is schematic. Flanger exposes Voices; Phaser exposes Stage pairs (2-12 stages, with fractional pairs blending adjacent even counts) and hides unused Spread. Last valid tempo is retained when the host supplies none, initially 120 BPM. Existing unsynced defaults and audio remain unchanged.

#### Instruments and pitch

Choose **Default** in **Preset** for the original instrument controls below.
The Studio voices have a separate playing guide. Among them, Concert grand
responds to CC66.

The audition keys and pads use separate instrument voices in the live monitor/master route. They do not enter track MIDI recording or offline export. The clone follows the instrument controls without sharing its note ownership. Hold with the pointer or **Enter**, then release; blur/close fades out the preview. Four editor leases can coexist; a five-second heartbeat timeout recovers interrupted sessions. Preview does not include the track's FX chain.

**Synth independent filter envelope (development):** In a non-Legacy Filter mode, Envelope source selects Amp or Independent. Independent adds Filter attack (0.1-5000 ms), decay (1-5000 ms), sustain (0-100%), release (1-10000 ms), and velocity depth. These five settings latch on the next note; the source selector blends over 20 ms. Envelope amount remains +/-4 octaves. MIDI sustain delays filter release, which starts from the current level; the amplitude envelope still determines when the voice becomes silent. Older states retain Amp. All settings participate in Undo, Compare, presets and isolated audition.

**Project-span alignment and routing (development):** Alignment Capture > To project end continuously analyzes the audio from the current playback position to the last project clip, with 8 seconds to 30 minutes remaining. Start playback near the beginning to cover the arrangement. Every captured sample reaches a bounded worker queue; its audio storage is independent of arrangement length (up to 3.5 MiB per stereo member), with small worker windows and summary evidence. Queue overflow, missing chunks, cancellation, seek or changed routing invalidates the result. The 30/60/120-second choices retain their explicitly sparse capture. At least six windows and 75% of measurable windows must qualify; contradictory qualified delays or polarities reject the proposal. Allow weak shared signal uses repeated timing evidence and stronger peak separation. Routing defaults to captured inputs only. Direct master requires Gain Phase last in track FX, master enabled, matching output ranges and no enabled sends. Fixed-latency master allows downstream track FX and accounts for their reported latency and track polarity. It requires the same direct master path, with no send/feedback route. Changes in route, FX order, bypass or reported latency invalidate capture or stale Apply; Apply and Undo retain route guards. Downstream frequency-dependent phase, nonlinear effects and unreported plugin latency remain outside this timing correction.

**Expanded Synth destinations (development):** The Synth Matrix now offers 28 destinations on every route, including pan/brightness, both envelope stages, filter envelope depth/key tracking, LFO rate/depth, separate oscillator tuning/shape and pulse widths. Timing and rate offsets are multiplicative; waveform positions crossfade adjacent shapes. Pulse-width modulation affects the square component. Envelope/LFO timing routes use the previous sample to avoid a same-sample feedback cycle. Existing automation lanes retain their old ranges; the editor uses appended full-range destination lanes.

**Live guitar strings (development):** Play > Performance shows the processor's current string voices, latched articulations and held, pedal-held or releasing state. Assigned marks the voice currently assigned to that string; previous releases can appear alongside it. Next notes shows the panel selection and per-channel keyswitch overrides. Idle means no current voice in the snapshot. Note names precede bend/slide, and coupled-body resonance tails are separate. Unavailable feedback is shown explicitly rather than retaining old voices. These live performance values are not preset state.

**Guitar articulations (development):** Guitar Articulation (Plucked loop only) offers Sustain, Palm mute, Harmonic, Hammer/pull, Legato slide, Slide in, Slide out, Dead note and Pop. Harmonic node chooses divisions 2-6; Slide time controls slides. Hammer and legato reuse the vibrating history of an overlapping note on the same string; releasing the source note does not stop the destination. Without an eligible source they pluck normally. Optional keyswitches MIDI 24-32 latch these choices per channel and take precedence over the menu until CC121 or transport reset. Legacy does not consume keyswitch notes. Slide-out key 30 also starts the exit slide on sounding strings. These are original synthesized articulations.

**Secondary coupled instrument bodies (development):** Piano and Guitar have an optional Coupled body panel. The existing voice drives a secondary network of string and body modes: Piano has 88 string fundamentals plus eight body modes; Guitar has 24 open-string partials plus eight body modes. String coupling exchanges energy inside that network; it does not feed back into the primary voice engine. Body decay is the nominal open-damper time to -60 dB (0.2-8 seconds). Piano held keys, CC64 and captured CC66 notes control string damping. Each MIDI channel owns its tail and level/pan; CC120 clears only that channel. Coupled body defaults to zero, preserving the original response. This is an original linear model with unmeasured body frequencies, not a measured physical instrument or sampled library.

**Guitar plucked loop and chorus (development):** String > Engine selects Legacy additive synthesis or Plucked loop for new notes. Nominal decay spans 0.2-8 s before damping and palm-mute losses. Pick position and hardness shape each new excitation; pickup position, damping, Body and palm mute stay live. Body adds two original resonances, not a measured guitar body. Existing string-channel routing and bends apply to both engines. Chorus adds an independent stereo delay modulation (12 ms base, 0-6 ms depth, 0.05-5 Hz); Stereo motion remains the earlier pan modulation. Old states retain Legacy and zero delay-chorus mix. Undo, Compare, presets/projects and isolated keyboard audition include all controls. Prepared string memory is about 2.5 MB at 48 kHz and 9.8 MB at 192 kHz. Sampled instruments, coupled strings, hardware qualification and listening acceptance remain open.

**Independent plugin outputs (development, October 3):** Drums > Kit > Selected piece > Output, or the Outputs page, assigns each of eight pieces exclusively to Main 1/2 or an auxiliary stereo pair from 3/4 through 17/18. Select a pad or Drum piece first. In Track routing, create a send to a destination track and choose the matching Source channels. The destination can have its own FX and stem render. An unassigned pair is silent. Following stereo FX process the main pair while retaining auxiliaries; track gain, pan and pre/post-fader send choices apply to their selected pair. Old states restore every piece to Main 1/2. Project save/reopen, full plugin state, Undo and Compare retain routing. Isolated keyboard/pad audition intentionally folds the audition clone back to stereo without changing project routing. Stereo Freeze rejects tracks with enabled auxiliary sends; render the destination buses as stems instead.

**Drums piece controls and mapping (development):** Select a pad or Drum piece to edit its level, tuning and pan offset. Tuning spans +/-12 semitones for pitched components (including kick sweep); noise is unchanged. Pan offset is added to the existing piece position, clamped left/right, then scaled by Width. Tune/pan transitions take 20 ms. The mapping guide reports the native MIDI input-to-voice translation for the selected piece and current GM/Roland TD subset. It also identifies same-channel hat closure and supported poly-pressure chokes. Other notes retain synthesized fallback percussion. Pointer and Enter audition select the piece. All pieces survive Undo, Compare, automation and project/preset recall; old states default tune/pan to zero. The historical Velocity Curve is preserved: positive values soften response, negative values harden it, and zero retains exponent 1.135. These are synthesized drums; recorded articulations and sampled room ambience are not included. Custom input maps are described below.

Drums keeps Legacy voices by default. Performance > Voice engine > Articulated enables original synthesized side-stick/rim/centre drums, tip/edge and graduated hats, bow/bell/edge/muted cymbals, tom rims and auxiliary percussion. Extended studio is an additional input map; it is not a sampled library. The eight mixer groups share Level, Tuning, Pan offset and 0.1-4x Decay in the Piece tab. Decay scales envelopes and pitch fall. Articulation pads switches between two pages of eight isolated audition pads. Edit MIDI map remaps any of 128 incoming notes before the chosen map, or ignores it. Learn input selects a new incoming note; it does not save a change. Apply map saves the complete draft as one Undo step. Closed/pedal hats and poly-pressure chokes remain channel-local, and remapping does not change a ringing voice's input ownership. Extended studio leaves unassigned notes silent; GM/TD retain fallback percussion.

**Piano expressive performance (development):** Strike > Performance > Expressive applies to new notes; Legacy remains the default and older-state route. Velocity curve changes touch response, Strike colour changes upper partials/hammer transients with strike velocity, and Release velocity changes damping speed from note-off velocity. The performance choice and strike colour are retained by each sounding note. CC64 progressively lifts dampers; Damper curve controls the partial-pedal release law. CC66 captures notes already held on that MIDI channel, while later notes release normally. CC67 softens the sound by Soft pedal depth. Pedal values smooth over 10 ms, and accumulated natural decay avoids retrospectively increasing tail gain when a pedal moves. Re-pedalling can slow a surviving release but cannot revive a dead voice. Resonance remains synthesized; the separate Coupled body panel adds an optional secondary string/body network. All six settings support Undo, Compare, automation and project/preset recall.

**Synth filter and LFO (development):** Filter defaults to Legacy brightness processing. Low pass, High pass and Band pass select an original 12 dB/octave voice filter with Cutoff 20 Hz-20 kHz, Resonance Q 0.5-12, Key track rooted at MIDI 60, and Envelope up to +/-4 octaves from the amplitude ADSR. Cutoff is limited to 45% of sample rate and the internal 10 Hz-20 kHz range after modulation. Key track at 100% follows one octave per octave of notes. LFO offers Sine/Triangle/Saw/Square, 0.05-20 Hz, depth and Off/Cutoff/Pitch/Amplitude routing. Each note resets its LFO phase; full depth reaches +/-4 octaves of cutoff, +/-2 semitones of pitch, or amplitude down to silence. Cutoff routing needs a non-Legacy filter. Mod-wheel vibrato remains separate. Independent filter ADSR and the eight-route Matrix are described in this section. New settings support Undo, Compare, automation and project/preset recall; older states retain Legacy with LFO off.

**Pitch detection source/confidence (development):** Detection > Detect from selects Left, Right or Mid (L+R)/2; older states retain Left. Mono always uses its only input. Mid can cancel opposed stereo channels. Detection remains monophonic and correction stays linked across stereo. The confidence meter and brighter/dimmer history strip display the detector estimate, not a probability of musical correctness or a rating of correction quality. Changing source resets detection and releases generated MIDI notes while retaining the audio delay. PitchDetector now uses fixed analysis scratch storage and atomic history publication; it no longer allocates each analysis frame or blocks audio processing on the history reader.

MIDI seek retains bank/program, registered parameters, controllers, pitch bend and channel pressure set by earlier clips, even after those clips end. Reset and pedal ordering are preserved. Only notes belonging to a clip containing the seek position are restarted; ended pedal-held notes are excluded. Imported paired releases extending beyond the clip are cropped to its end, and note-offs on an exact clip/block boundary still play. Seeking reconstructs bounded controller/note state, not prior voice envelope age.

Basic Synth, Piano, Clean Guitar and Drums respond to channel CC7 Volume, CC10 Pan and CC11 Expression with 5 ms smoothing. Volume and expression multiply as linear amplitude controls before bus protection. Defaults retain unity volume/expression and centered pan. Pan biases each instrument's existing stereo position toward the selected edge; Synth uses unity-center equal-power stereo gains and ignores pan in mono. Guitar's stereo delay chorus follows this voice pan. CC121 restores expression while preserving volume and pan; processor reset or state recall restores defaults. Synth MPE multiplies manager/member levels and applies manager pan to member positions; a manager reset restores its zone's expression. These transient performance values are excluded from presets and Compare. High-resolution controller pairs and master-volume SysEx are not implemented.

Basic Synth and Clean Guitar support MIDI CC66 sostenuto alongside CC64 sustain. Sostenuto captures keys held when the pedal goes down; later notes are not captured, and repeating Down does not capture them. Either pedal can hold a released note until both relevant holds end. Synth MPE retains manager and member pedal ownership separately. CC121 resets pedal control and releases unprotected notes; All Sound Off silences voices immediately. A stolen/reused voice does not inherit an earlier latch. Guitar string reassignment still damps the previous string voice. Piano keeps its existing Expressive sostenuto behavior.

MIDI seeking restores overlapping notes on the same key in first-in, first-out order, including sustain/sostenuto-held notes and original release velocity. Channel state persists from earlier clips, but ended clips do not restart their notes. The activity display remains active until the last held instance of a repeated key is released. Notes restart their envelopes when chased; old voice age and receiver-specific allocation cannot be reconstructed from MIDI 1.0 channel/key events alone.

**Pitch Correct:** dry and wet paths use the full streaming delay, processor bypass retains that delay, zero strength does not retain pitch smoothing, and formant controls reach the shifter. Select Custom scale to enable individual target notes. MIDI generation releases its previous note on disable, bypass or channel change. Basic Synth, Piano, Clean Guitar and Drums now allocate independent repeated-note voices, with sixteen voices per MIDI channel, deterministic stealing and channel-local All Sound Off. Synth, Piano and Guitar support sustain and FIFO matching of repeated-note releases. Guitar retains its string-channel allocation. Closed/pedal hi-hats and cymbal aftertouch choke drum tails over 4 ms. Reset clears voices and controllers. Basic Synth adds an ADSR envelope and A / B oscillator blend; old states without Sustain retain full sustain. Drums provides eight piece-level controls selected from the pads or Drum piece selector. Guitar's existing pan modulation is labeled Stereo motion. These remain synthesized instruments and require no sample packs. Subjective sound quality and commercial-reference fidelity are not established by the deterministic checks.

Synth Matrix now offers eight routes on two pages and four smoothed global macros. Source/Destination/Amount controls support Undo, Redo, Compare and project/preset recall. Destinations include Cutoff, Pitch, Level, Oscillator blend, Detune, Sub, Air and Resonance. Added destinations sum within +/-35 ct, +/-0.8 sub, +/-0.25 air and +/-4 octaves of Q, then clamp to safe voice ranges; Cutoff and Resonance require a non-Legacy filter. Macro 1-4 values run from 0 to 1 and can feed multiple routes. Each macro also supports Off or CC0-119 and Any or one MIDI channel in MIDI learn. Learn controller observes the next new CC and saves its number/channel together with one Undo step; Cancel or leaving the tab stops capture. Incoming values temporarily override the saved knob with matrix smoothing, and do not consume the CC's other functions. The MIDI target readout distinguishes this live position from the saved base value. Manual knob edits, relevant CC121 and processor reset return to that base. Presets, project state and Compare retain mappings/base values, never live controller positions. New routes/macros default Off/zero. Original route automation ranges remain unchanged; expanded selectors use appended automation IDs. Source/destination/controller/macro changes smooth over 20 ms. Arbitrary parameter routing remains open. Matrix LFO uses Shape/Rate and its own Amount even when the direct LFO Destination is Off. Shared free run is independent of transport; Per note remains the default. Matrix only disables legacy wheel vibrato/brightness. LFO and MPE slide are bipolar; the other sources are unipolar.

Basic Synth Oscillators adds independent Saw, Square, Triangle and Sine selectors for A and B. Shapes crossfade over 20 ms without resetting phase. Old states retain Saw A and Square B. A / B blend keeps the original gain recipe, and Sub & noise retains the sine sub oscillator and transient air controls.

MIDI playback and seek chase use one stable timeline across overlapping clips. Later controller, pitch and pressure values take precedence by event time; equal timestamps retain clip/event insertion order. This also preserves MPE configuration ordering before chased expression and notes. Known-baseline relative RPN and the per-channel seek behavior below are supported; repeated same-key voices remain unqualified.

MIDI seek restores independent per-note pressure, orders bank selection before its program, and applies controller reset before later expression. Sustain-held notes and the sostenuto capture set are reconstructed, including released keys; pedal release, All Notes Off, All Sound Off and controller reset clear the corresponding ownership. Channel/controller history persists from earlier clips, while note lifetimes stay bounded by their clips. This restores MIDI state rather than elapsed voice envelopes. Physical receiver behavior, half-pedal acoustics, device-specific Omni behavior and MPE manager-wide custom pedal/reset behavior remain unqualified.

Synth MPE accepts RPN 0 Data Increment/Decrement (CC96/97) in one-cent steps within the 0-96 semitone range. MIDI seek can reconstruct relative RPN 0-4 changes after explicit absolute values; include zone configuration before those starting values. Sequences without a known baseline and manufacturer-specific NRPN increments remain unsupported. Runtime RPN values are replayed from MIDI, while presets retain the editor configuration.

**Synth MPE (development):** MIDI expression defaults to Legacy MIDI. Select MPE zones to enable lower (master channel 1) and upper (master channel 16) zones; their member channels extend inward. Changing either member count shrinks the other zone when necessary. Bend ranges separately set each zone's note/master spans, 0-96 semitones, default 48/2. Configuration edits stop current voices and are not automatable. Keep the track MIDI channel on All. Member bend adds to master bend; pressure adds and clamps to 0-1, and CC74 slide adds around center 64 and clamps to -1/+1. Select Channel pressure or MPE slide in Matrix and set Amount/Destination to hear those dimensions. Master CC1 and sustain apply across the zone. Member reuse starts with neutral dimensions unless new expression arrives before the note; release tails retain the prior member values. RPN 6 changes zones and RPN 0 changes bend range, including cents; these runtime messages are replayed from MIDI while presets/Undo/Compare retain the explicit editor settings. Seeking reconstructs the 64 most recently changed absolute RPN/NRPN values before expression/notes. Relative RPN 0-4 requires the explicit baseline described above; conflicting overlapping parameter clips and hardware-controller compliance are not qualified. The isolated audition keyboard chooses a member channel when a zone is active.

### 9.4 Plugin Hosting

The development checkout hosts 64-bit VST3, CLAP and LV2 effects and instruments
on Windows, macOS and Linux. Install a plugin built for your operating system
and processor. Check **Folders** in the Plugin Browser for the active formats
and search locations.

**Moving an older Mac project.** OpenStudio 0.1.09 on Mac included Audio Unit
hosting. The development build after `b553971` removes AU and AUv3 hosting.
Back up the project and media first. In the earlier build, render affected
tracks with effects and save any vendor presets you may need. Open a copy in
the new build. Unavailable FX retain their saved identity, state and automation.
Install the vendor's VST3, CLAP or LV2 version and add it separately. Check its
settings and automation by ear before replacing the original. OpenStudio cannot
automatically translate an AU preset or its parameter assignments to another format.

**CLAP routing and export (development):** the adapter uses declared audio ports
and one compatible MIDI 1/MPE note port in each direction. MIDI output replaces
the input stream for an output-capable plugin, so an echo does not double notes
and a filter can return no notes. SysEx and event offsets have bounded handling.
Reset and realtime/offline preparation reach the plugin; plugins that require
realtime processing cannot be exported offline. Preparation or processing
failures reject the affected render instead of accepting silent substitute
audio, and live settings are restored. Native CLAP note IDs/expression,
native-note-only input, MIDI 2 and independent multiple note-port routing remain
unsupported. Changed audio topology requires a reload. Use an explicit export
tail for CLAP effects; automatic tail reporting remains open. See
[MIDI/CLAP review and limits](midi-clap-review.md).

**MIDI cleanup (development):** stop, seek, static mute and solo transitions
release held notes/pedals, retire older queued live input and restore the
current arrangement notes when a route becomes audible again. Input overflow
discards the compromised burst and issues cleanup. Device timing, hot-plug,
vendor-specific panic handling and listening still require qualification.
Scheduled events and seek boundaries use a common sample clock, so changing the
render block size does not move an event by a sample. Live hardware keys,
on-screen keys and mapped CC input are excluded while export or freeze owns
the processors.

**Scanning for plugins**
1. Select an audio track for effects or an instrument track for instruments. Choose **Track > Open Plug-in Browser for Selected Track**.
2. For a custom path, choose **Folders > Add Folder** and select the folder containing the plugin.
3. Click **Scan**. OpenStudio reuses unchanged entries. Choose **Deep Scan** to inspect every candidate again.
4. Find the plugin by name, manufacturer or category.

On Mac, install the entire `.clap` bundle in a CLAP search folder, such as
`~/Library/Audio/Plug-Ins/CLAP`. The development scanner reads the bundle's
`Info.plist` to find the executable and lists each plugin the bundle provides.
Keep the bundle together with its resources. For an invalid or missing executable
in **Scan details**, reinstall the complete plugin from its vendor.

In a compact window, scroll **Folders** separately from the results. Expand
**Scan details** to inspect reported paths and reasons. A Linux CLAP plugin
can report a missing shared library here. Check the plugin's requirements
before retrying. A missing library and a crash need different remedies.

If the saved plugin list becomes unreadable, OpenStudio tries the previous
readable list. A recovered list can be one scan behind. Run **Scan** to
refresh it. Closing a window without scanning leaves the on-disk list alone.
In high contrast, look for the filled dot beside the selected NAM Rack
oversampling factor and the underline on the current section.

On Linux, LV2 bundles containing multiple plugins list each plugin separately.
Rescan after installing a compatible plugin or changing its search folder.

**Adding a plugin**
1. Select a track and choose **Track > Open Plug-in Browser for Selected Track**.
2. Search by name, manufacturer or category.
3. Decide whether to enable **Separate process (crash protection)** before loading the plugin.
4. Click **Add** beside the plugin. Use the editor button on the loaded effect to show its controls.

For another chain, save the hosting preference in the full browser, close
it, then use **Add** in the intended FX chain's **Available Plugins** list.

**Plugin editor windows:**
- Native plugin editors open in separate native windows when the hosted plugin exposes an editor.
- Parameters can be adjusted in the native editor or via the FX Chain Panel's parameter list.

**Separate process (crash protection)**

In version 0.1.09 this option is available on Windows. The development build
adds it on Mac and Linux. Each isolated instance runs in its own worker so a
failed plugin can stop without taking down the whole project. The worker runs
with your account's access to files. Use plugins you trust.

Select the checkbox beside an external plugin in the Plugin Browser. It saves
your preference for that plugin on this computer. It applies the next time you
load the plugin, including when you reopen a project. Running instances keep
their current mode. Open the effect's editor and choose **Open isolated native
editor** to use the vendor's controls.

The browser shows the added processing delay. This mode supports up to 32 active
audio channels, 16 buses per direction and 8,192 parameters. Reload after changing
the bus layout. For ARA or a larger layout, clear the checkbox before loading
the plugin. OpenStudio leaves a failed isolated load unavailable until you
choose what to do. The previously tested Kontakt 7 and 8 layouts exceeded the
channel limit. Check the layout offered by your installed version.

An **Audio fault** indicator means processing stopped after an error. For an
isolated plugin, open its editor and choose **Restart worker**. This restores
the last state the worker confirmed. More recent editor changes may be lost.
For a processor running inside the app, bypass and re-enable it to retry.
If the fault returns, review the crash diagnostics before reloading the plugin.

### 9.5 Plugin Presets

**Saving presets:**
1. Open the FX Chain Panel.
2. Adjust the plugin parameters to the desired settings.
3. Click the preset save icon.
4. Enter a preset name.

**Loading presets:**
1. Open the preset browser for the plugin.
2. Select a previously saved preset.
3. The plugin parameters are restored.

### 9.6 A/B Comparison

For VST3 plugins, OpenStudio supports A/B comparison:

1. Set up your "A" settings.
2. Switch to the "B" slot.
3. Adjust parameters independently.
4. Toggle between A and B to compare settings by ear.

### 9.7 FX Bypass

Bypass all effects on a track without removing them:

- Click the **FX Bypass** button on the track header.
- The FX button indicator changes from green (active) to red (bypassed).
- Individual plugins can also be bypassed within the FX Chain Panel.

### 9.8 FX Chain Reordering

Drag an effect's grip handle onto another loaded row within a track, input or
master FX chain to change its order. Signal flows from top to bottom, and the
same order is applied to native audio processing. Dropping outside the chain or
cancelling leaves the order unchanged. Hold the pointer near a list edge to
scroll through a longer chain. Focus the grip handle and press **Up** or
**Down** to move an effect one position with the keyboard. Reorder, Undo and Redo
retain the plugin's envelopes; master FX use their persistent instance identity.
MIDI Learn mappings follow track/input reorders. Removing a mapped FX retires
its mappings; removal Undo restores them along with the saved plugin.

### 9.9 Safe Mode (Bypass FX on Load)

If a project with heavy or problematic plugins is slow to load, open it in Safe Mode:

- **File > Open Project (Safe Mode)...** (`Ctrl+Shift+O`)
- All FX plugins are bypassed on load, allowing the project to open quickly.
- You can then selectively enable plugins as needed.

### 9.10 NAM Rack

In a short rack window, scroll the device area to reach the full faceplate.
The main rack keeps the utility row with the tuner, calibration and signal
chain within reach. The source browser has its own layout.

Open **Signal chain** and select a stage to move directly to its controls.
For example, **PRE EQ** brings the 1 kHz slider into view and **Octaver
Fuzz** takes you to Clean. Gate, Pedal Capture, Room, Mod and Delay open
**Device controls**. Press Escape there to return to the button that
opened the panel. Selecting a stage leaves power and parameter values
unchanged. Use the separate power button to enable or bypass a stage.

**OpenStudio NAM Rack** is the built-in Guitar/Bass workspace for NAM A1/A2
pedal, amp, and full-rig captures.

**Multicore monitoring, development checkout:** independent audio tracks whose
FX chains contain only NAM Rack can share work across CPU cores without adding
another audio buffer. Each Rack keeps its effect order, tone settings and
oversampling. At least two independent NAM tracks are needed. A track with
another effect type, MIDI/instrument processing, a send or a sidechain retains
serial processing; unrelated NAM tracks can still share work across cores.
The development scheduler prioritizes longer NAM-only chains while retaining
track mixing order. There is no four-track limit, but available cores do not
guarantee stability at very small buffers. The 96 kHz/16-sample deadline
qualification is still open, including startup and occasional worker stalls.

If NAM Rack shows **Overload**, track processing recently missed a deadline or
skipped work, even if the CPU or callback meter looks low. Use **Buffer** to
open Audio Settings, try the next larger supported buffer and disable unused
effects if needed. Audio Settings reports the same condition. Raw recording
is kept separate from this monitoring overload recovery, but check the saved
recording as well as what you hear. The four-track/16-sample target and the
reported eight-sample crackling remain under qualification; see the
[NAM performance guide](nam-rack.md#four-track-live-monitoring-acceptance-target).

When monitoring guitar and bass together, check the master meter with both
playing. Two Rack outputs can add up to more than full scale. Lower the track
faders to leave headroom while keeping the same amp drive. For a comparison,
try 128 samples at 48 kHz, confirm the active settings and listen to the same
passage. Switch off Pad first, then Reverb, allowing each tail to fade. These
comparisons help separate overloads from distortion already in the mix.

**Output peaks reduced recently** means NAM Rack softened loud output peaks.
Lower **Output** to reduce that compression. After three seconds without new
activity, the message becomes neutral **Earlier output peaks were reduced**
history. It does not mean the CPU ran out of time; **Overload** reports that
separate problem. Emergency safety muting retains its own explanation.

**Octaver Fuzz, development checkout, October 23, 2026:** the wider olive
pedal has Down, Up and Direct octave controls, plus Fuzz, Tone and Level.
Choose Vintage (asymmetric, dynamic clipping), Sustain (symmetric clipping
with a scooped tone), or Gated (biased clipping with an envelope gate).
Separate **Octave** and **Fuzz** switches allow either section to work alone.
Fuzz processes the octave/direct mix before PRE EQ. Direct is the unshifted
octave input and passes through fuzz when enabled. Turn **Clean** on the pedal,
beside **Voice**, to blend that incoming Direct/Down/Up mixture with the fuzz
sound. Select the stage in **Signal chain** to focus the Clean control.
Press Enter or right-click it for exact percentage entry. Escape
cancels the entry; double-click resets the blend. Arrow keys, fine adjustment
and Undo are supported. While Fuzz is off, the blend is saved for when you
engage it.

**Level** controls the entire blend before PRE EQ → Drive → Distortion →
Pedal Capture → Amp; increasing it pushes the following gain stages harder.
At 100% Clean and 0 dB Level, Fuzz passes its incoming mixture unchanged.
Clean therefore retains any active octave voices; it does not bypass the later
drive stages. The header's **OS / DRIVE** setting applies to Precision Drive
and Distortion across all NAM Rack instances, not to Fuzz or NAM captures.

Vintage and Sustain now offer less gain in the lower and middle part of Fuzz's
travel, retaining their full-gain endpoint. This reduces amplification of quiet
input noise at moderate settings; it also reduces late-note sustain at those
settings. Gated retains its previous gain range. For a sustained, scooped fuzz
in the direction of the Swollen Pickle reference, start with **Sustain** and
adjust Fuzz and Tone through your amp and cabinet. These are original voices,
not a model of that pedal's circuit or matching knob positions.

When stacking gain stages, set Fuzz **Level** for how hard it should drive the
next pedal. The rack's **Gate** detects the clean input and attenuates the signal
after the pedals and NAM models, before cabinet and time effects. Set its
threshold above the measured idle input noise, then adjust **Release** in
Device Controls so quiet notes decay as intended. A threshold below the noise
floor leaves the gate open. Fuzz does not add a hidden noise gate; combining
high Fuzz, Drive and Distortion gains can still amplify hiss strongly.

Sustain retains a 15% low-frequency contribution at the bright end of Tone.
It also receives fixed level makeup around the centre of Tone, tapering to
zero at both ends; the amount follows Fuzz and Tone. A shared trim reserves
headroom in all three wet voices before Clean blend, preserving the clean
contribution. Voice levels still depend on the source material and Tone
position, so use Level when comparing sounds, especially at the Tone extremes.
Combining Direct, Down and Up applies an internal headroom pad only to the
fuzz clipping cells and sag response. The pad follows the octave mix controls;
the clean contribution and gate detector keep the incoming mix level. Octave
tracking still happens before fuzz.

In **Bass** mode, Gated uses a separate detector with 1 ms attack/120 ms release,
a closing threshold 6 dB below its opening threshold, a 65 ms hold, and a
3 ms attack/30 ms release for the gate gain. Guitar retains its previous gate
behavior and sag timing. These changes use the existing controls.

Fuzz defaults off for older projects, presets and Compare snapshots; bypass
preserves the exact incoming octave/direct mix. The same parameter IDs and
controls are retained in project/preset recall, A/B Compare and Undo. Saved
active fuzz tones from earlier development builds may sound different with
the revised processing. These are unreleased original fuzz algorithms rather
than measured replicas of commercial pedals; listening quality remains
unconfirmed until user audition.

1. Add **OpenStudio NAM Rack** from the built-in effects list and select the
   live instrument input.
2. Choose **Guitar** or **Bass**. The profile changes appropriate hidden
   tracking/frequency voicing and library filtering without replacing the
   current capture, IR, or visible control values.
3. Load a local `.nam` file, or connect TONE3000 and open a tone pack.
4. If a pack contains multiple captures, choose **View Captures**, select the
   exact child capture, and check its topology badge. **RAW / AMP ONLY** needs
   an external cabinet IR; **CAB EMBEDDED** is a full rig and bypasses the
   external cabinet stage while preserving the selected IR for later.
5. **Selecting** a row changes only the pending choice. **Audition** temporarily
   routes that capture through live input. Audition another child to compare,
   or choose **Stop**/Cancel to restore the previous rack state.
6. Choose **Use** to commit that exact capture. Reopen the capture selector and
   use another child to replace it.
7. Use the Amp power control to bypass/enable the capture without unloading it,
   or use **Unload** to clear the slot. The immediate rack recovery card handles
   missing Amp/Cab assets with Locate, Replace, and Bypass. Project-open
   missing-media recovery also covers Pedal NAM assets and can offer Search in
   Folder, a library copy, Locate, and supported TONE3000 Re-download.
8. Save a rack tone or project to recall the complete creative state. Device
   calibration remains local playback-environment state rather than silently
   travelling as part of a tone.

Factory effect templates contain control settings only: they do not include a
NAM capture or cabinet IR and use the Amp/Full-Rig that is already loaded.
Exported rack presets reference local NAM/IR files instead of embedding those
binaries, so another machine may require Locate, Search, or supported
Re-download recovery.

**Reviewing an older preset's instrument profile, development checkout,
October 22, 2026:** open **Preset Library** from the current preset name. A
**Profile review** collection appears when a preset's instrument label disagrees
with its saved Guitar/Bass profile. It is available in either instrument mode;
each affected row shows both the label and the saved sound. Loading the original
uses its saved profile.

If the label was intended, select the preset and choose **Create Bass copy…**
or **Create Guitar copy…** in its details or its row's **Actions** menu. The
Actions menu remains available in compact windows. Review the explanation,
choose a unique name, and confirm **Create copy**. This saves an independent
library copy with the chosen active profile and matching label, preserving the
other saved settings. Changing profile changes voicing and EQ frequencies;
it is not a guarantee of the intended tone. The original preset and current rack
remain unchanged, and the copy is not loaded automatically. Select its instrument
mode in the rack, find the new preset, and load it when ready to compare by ear.
Existing names are not overwritten; a failed copy is reported in the library.

Local `.nam` loading works without TONE3000. Public-build TONE3000 availability
depends on the partner-approved integration and release configuration. On
Linux, sign-in also requires `secret-tool` (usually installed by the
`libsecret-tools` package) and an available Secret Service/keyring.
Closing a detached window cancels its pending credential requests, including
when another window is waiting for a slow or unavailable keyring. A credential
error still needs the keyring service to be restored before sign-in can succeed.

**TONE3000 presentation, development checkout, October 8, 2026:** the capture/IR
library displays the official logo, connected account identity, creator avatars,
artwork and NAM/IR format. The compact **Browse** button followed by the T3K logo
stays available in the library header; its accessible name is **Browse TONE3000**.
The account avatar uses initials when no image is available: a circle such as
**AD** identifies the signed-in account. The header and controls adapt to the
window size, leaving more height for the scrolling tone list. Creator, license,
instrument and character filters still apply to loaded results.
In compact library views, open **Selected · details & actions** to reach the
selected tone's capture controls; loading captures opens it automatically. The
library tabs scroll horizontally when the host is narrow.
Signed-out users choose **Continue** in the community introduction, then
sign in and select a tone on TONE3000. The returned pack opens for capture
selection; **Audition** and **Use** still control the rack change. **Favorites**,
**Created**, and **Downloaded** are online account collections. **Installed** and
**Local Favorites** are local views, and result stars save local favorites.
Loaded tones show a T3K source mark and retained artwork when available; clicking
the attribution reopens details. This update describes the development checkout
and is not a released-feature or partner-approval claim.

The mixer's **Monitor FX** picker includes built-in effects such as EQ, Gain Phase,
Reverb and NAM Rack, together with installed effect plugins. Instruments are
excluded from this output-only chain. Use it for a listening
or practice rig: monitoring effects are excluded from rendered exports. Put the
rack on a track FX chain when you want its processing in that track's render.

Audition and Use/Cancel are transactional, and prepared model swaps reject
stale requests. Perceived click/noise behavior on a real interface is still a
release audition item, especially at small buffers; automation alone is not a
substitute for listening to the exact build.

**Returning from TONE3000**

Choose **Browse** or **Connect TONE3000** in the amp, pedal or cabinet IR library.
If prompted, choose **Continue**. After signing in, select a tone in the browser
or click **× in TONE3000’s toolbar** to connect without one. Keep the tab open
until **Connected to OpenStudio** appears, then switch back to NAM Rack. Closing
the browser tab early prevents the return. Choose **Cancel request** if still
waiting, then **Browse** again.

See the [NAM Rack guide](nam-rack.md) for the complete signal chain,
Guitar/Bass mapping, state migration, TONE3000 connection, and QA contract.

---

### 9.11 FX Rack: containers, layers and macros (development)

Open a track's FX chain, find **OpenStudio FX Rack** in the Built-in list and
choose **Add**. Open its editor button to reach **FX Rack · Routing, layers &
macros**. The Rack is one ordinary FX slot; its complete document is retained
by project save/load, FX-chain presets and A/B comparison. Effect-only Racks
also work in Input FX and Master FX. The monitor-chain picker does not offer
this initial Rack workflow.

1. Select a node in the routing tree. **Serial** runs children in their listed
   order. **Parallel** copies its input to each branch and sums their outputs,
   aligning the branches to their longest reported latency. Adjust branch gain
   to control summed level. Add nested containers or devices, rename nodes,
   move siblings up/down or remove a subtree.
2. Choose from Gain Phase, Graphic EQ, Compressor, Saturator, Delay, Reverb,
   Chorus, Basic Synth, Piano and Drums. The editor exposes a bounded selection
   of each device's controls, using a fresh stock device rather than importing
   an existing plugin instance's full editor state. Reverb uses its embedded
   core; advanced algorithms, IR/model assets and private editor banks are not
   Rack controls in this workflow.
3. On a MIDI or Instrument track's **Track FX** chain, place instruments in
   parallel branches for layers. Lowest/highest MIDI note, velocity and channel
   apply to the selected node and its descendants. Overlapping ranges layer
   sounds; separate ranges split the keyboard or velocity response. Channel 0
   accepts every channel. Controllers and accepted note releases follow the
   range routing. Instruments replace their branch's incoming audio. A Rack
   containing an instrument suppresses that track's default fallback synth.
4. Select a node and choose an **Assignment macro** and **Assignment target**.
   Set minimum/maximum and curve, then choose **Assign macro target**. A macro
   may control multiple targets; each target has one macro owner. Reversed
   minimum/maximum values invert the movement. Curve 1 is linear; higher values
   concentrate movement near the upper end. Gain Phase delay configuration is
   excluded from macros because it changes reported latency.
5. Routing, names, device controls, ranges and assignments remain drafts until
   **Apply rack**, while playback/recording is stopped. Each Apply is one Undo
   step and resets device voices/tails. Routing Undo/Redo stops playback before
   restoring its graph; live macro Undo does not stop it. **Revert draft / refresh** reloads the
   applied Rack. Closing discards unapplied drafts.
6. The live macro section shows current values. Enter a value from 0 to 1 and
   choose **Set**; this changes the applied Rack without rebuilding it, including
   during playback, and has its own Undo step. **Automate** adds the existing
   automation lane with stable Macro 1–8 identities. Custom names are editor
   labels. Applying a structural draft preserves the current live macro values.
7. **Export applied rack preset** writes the applied document and current macro
   values as `.osrack` JSON. **Import rack preset** validates and applies a full
   preset, including its macro values, while stopped; it is undoable. The editor
   follows its native instance when slots are reordered and rejects deleted or
   replaced instances. Recording, freeze and global locks prevent mutations.

Bounds are 32 nodes, 16 devices, five levels, eight children per container,
eight macros and 64 assignments, with up to 65,536 samples of path latency.
Routing is a tree; duplicate node identities and cycles are rejected. MIDI input
is bounded to 4096 short events per block and 16 overlapping note starts per
channel/key at each split; overflow clears the affected voices. SysEx is not
processed by child devices. Child MIDI output stays local, so parallel branches
do not duplicate messages on a downstream hardware MIDI route.

Third-party/ARA/JSFX nesting, frequency crossovers, arbitrary child editors and
full child preset import remain follow-ups. Macro changes use the host's normal
block-based parameter delivery. Hardware, native WebView and subjective sound
acceptance remain unasserted; this is development-checkout behavior.

---

## 10. Automation

### 10.1 Automation Overview

Automation allows parameter values to change over time. OpenStudio supports automation for:

- Track volume, pan, stereo width, mute and trim volume.
- Pre-FX volume, pan and width on instrument and bus tracks.
- MIDI velocity, pitch bend, channel pressure and CC envelopes on MIDI/instrument tracks.
- Master volume, pan, mute and trim volume.
- Send level, pan and mute, addressed by destination track.
- Eligible master and monitor FX parameters in the master's envelope panel. Monitor FX affect listening only and are excluded from export.
- Host-exposed parameters of track FX, input FX and the dedicated instrument plugin.
- Eligible controls in EQ, Graphic EQ, Compressor, Gate, Limiter, Preamp, Saturator, Reverb, Delay, Chorus, Gain Phase, realtime Pitch Correct, Basic Synth, Piano, Clean Guitar, Drums and NAM Rack. The fallback instrument exposes 12 scalar/choice controls. Model/IR file selection, instrument type, calibration, presets, MIDI mapping and processing configuration are not automation parameters. The graphical Pitch Editor edits a clip's working audio copy and does not use parameter envelopes.

This describes unshipped development-checkout behavior. Native VST3 editor gestures feed the same writer as the generic FX sliders, including plugins running in isolation. Eligible JSFX numeric/choice sliders have stable slider IDs; file selectors remain excluded. Scripts must use `slider_automate()` to report an edit for recording. CLAP values, gestures and active/inactive flush are integrated; protocol fixtures and selected vendor editor-window cycles pass; broader CLAP compatibility remains plugin-specific. Parameter rescans refresh names, choices and eligible targets. Compatible JSFX/CLAP targets retain their lanes; removed targets or changed meanings retain their points as unavailable lanes. An isolated plugin that changes parameter IDs, automation meaning or audio-bus layout requires a worker reload. Display-name changes within an unchanged contract refresh without faulting the worker. A control must be exposed to the host: Kontakt libraries such as One Kit Wonder may need a Kontakt host-automation assignment. Komplete Kontrol exposes its mapped controls, not necessarily every nested instrument control.

AmpliTube 5 exposes sixteen assignable DAW parameter slots plus bypass. Assign the desired amp or pedal knob to a DAW slot in AmpliTube's Automation panel, then choose that slot in OpenStudio's envelope panel. The host cannot automatically turn every internal AmpliTube control into a separate envelope.

### 10.2 Showing Automation Lanes

1. Click the automation disclosure triangle on a track header, or right-click and select "Show Automation".
2. Automation lanes appear below the track in the timeline.
3. Select which parameter to display from the lane dropdown.

In the envelope panel, **Visible** shows a lane without enabling **Read**. **Show last touched** reveals the last eligible control edited in a plugin. Plugin lanes retain their parameter name, native range, units and choices; compatible older generic labels refresh without replacing custom labels. Master/monitor FX use persistent instance identities across reorder, undo and project reopening.

### 10.3 Drawing Automation

1. Show the automation lane for the desired parameter.
2. Click on the automation lane to add a point.
3. Click and drag to draw multiple points.
4. Drag existing points to adjust their position and value.
5. Delete points by selecting them and pressing Delete.

Continuous automation points use straight segments matching native interpolation. Eligible switches and choices use stair steps and hold their previous value until the next point. Manual points snap to known choices. Plugin point tooltips request host-formatted values; unavailable formatting falls back to an explicitly normalized percentage. VST3 and CLAP Read delivery uses SDK sample offsets where supported, including isolated VST3 transport. Native plugin output events retain SDK offsets when supplied. Ordinary GUI edits use an estimated native transport timestamp, and other controls retain their block/control-rate path; every mouse gesture is not sample accurate. Capture uses a bounded ordered queue. Stop halts audio immediately, then drains pending built-in editor writes before committing the pass and moving the playhead. The native drain waits at most 1.5 seconds; a stalled editor reports a warning to check the final envelope value.

### 10.4 Automation Modes

Use the track's **R** and **W** buttons for Read and Write. They also work before any lanes exist. Enabling Write enables Read; disabling Write leaves Read enabled. Read can be disabled independently. With Write enabled and playback or recording running, moving an eligible control creates its lane and records points. Stopped edits change the saved plugin state without creating automation.

| Mode      | Description                                                                  |
|-----------|------------------------------------------------------------------------------|
| **Read**  | Automation plays back. Manual parameter changes are temporary.               |
| **Write** | Arms controls for recording while the transport runs, using the project's write behavior below. |
| **Touch** | Records automation only while the user is actively touching a control. Reverts to existing automation on release. |
| **Latch** | Like Touch, but after release, continues writing the last value until transport stops. |
| **Touch/Latch** | Track or master volume follows Touch; other eligible controls follow Latch. |
| **Cross-Over** | After release, keeps writing; retouch and cross the original curve to return to Read. |
| **Overwrite** | Writes armed lanes continuously while the transport runs, replacing the traversed data. |

Choose a behavior in the envelope panel's **Write** selector. This setting applies to the project; track and master R/W gates remain independent. An empty plugin lane does not reset its knob. Read reclaims a manually changed knob when a populated curve plays. Explicit editor gestures and generic FX sliders remain touched until release; a slider's native value echo cannot end its held gesture. Value-only edits without gesture notifications use a short inactivity timeout for Touch. Cross-Over uses the original curve from the start of the write pass. It latches after release; retouch and move through that original curve to stop writing. Without that second-touch crossing it continues until Stop. A complete write pass is one undoable edit.

With the **Cubase keyboard profile**, **F6** opens the envelope panel for the selected track (first track or master as fallback), **Alt+R** toggles Read for all tracks and **Alt+W** toggles Write for all tracks. On macOS use **Option**. A mixed selection of on/off states is switched uniformly off before the next press enables all. Master R/W has its own controls. Custom overrides and active editor scopes can change the effective shortcuts; see **Options > Keyboard, Mouse & Trackpad**.

Save the project after changing plugin knobs. Saving obtains fresh native state for input FX, track FX and instruments; reopening restores it into the corresponding plugin instance. Missing plugin identities stop a save instead of shifting saved states onto another slot. A failed plugin load or rejected state is reported. Removing an FX closes its open editor and removes its automation; undo restores the FX and its saved state/lanes. Reordering FX keeps lanes with their plugin.

Failed loads retain the plugin identity, saved state and automation. Stop transport and use the unavailable-FX retry controls after making the plugin available. Successful restoration reattaches compatible lanes and is undoable; incompatible targets keep their points without controlling another parameter. If a CLAP plugin explicitly clears a parameter's host references, the old lane is archived as unavailable and requires a new lane. Undo cannot silently reattach those cleared references. A clear-all request also removes matching MIDI Learn references.

In the November 13 development checkout, Undo/Redo of a recovered FX waits for
native completion. A rejected removal or reload retains its history position
and reports the error. Stop playback before retrying these structural edits.
Automation suspension and restoration must also succeed. A failed Undo restores
the active routes or reinstalls the removed processor before returning failure.
If that compensation fails, Save is blocked until the project is reopened;
do not treat the displayed chain as confirmation of its native state.

Drag a loaded FX row's grip handle to another row in a track, input or master chain to reorder native audio processing. Cancelling or dropping outside the chain leaves the order unchanged. Reorder, Undo and Redo retain the plugin's envelopes and track/input MIDI Learn references.

Master/monitor FX Undo and Redo suspend old envelope routes and resolve saved SDK parameter identities against the restored plugin before Read resumes. A rollback resolves the current stage's identities again too. Changed or removed controls retain inactive envelopes. If plugin state or Automation Safe protection cannot be established during rollback, Save is blocked until the original project is reopened; the displayed chain cannot establish the native state after that failure.

If a master/monitor chain edit succeeds but its resulting state cannot be captured for Undo, OpenStudio restores the previous chain, envelopes and Safe protection and reports the failed edit. A failed restoration blocks Save. Native FX changes requested during an offline export or Freeze wait for that transaction to finish while the window continues processing input.

Saved MIDI Learn controls follow their original track/input FX when missing plugins compress the live chain. Unavailable controls stay with the retained FX settings across Save/reopen. Retry restores compatible controls without replacing CC assignments made while that FX was unavailable; reassigned controls must be relearned. New saves include the host parameter identity and meaning when available. Older mappings fall back to their saved parameter index. Rapid track-FX Undo/Redo finishes each native operation in order, and queued work from a replaced project is discarded.

**Touch return** selects an immediate return or a 100 ms–5 s ramp back to the original continuous curve after release during playback. It requires an existing curve; discrete controls and stopped edits return immediately. The complete pass, including its ramp, is undoable. **Automation Safe** on a plugin section prevents recording for all its eligible parameters; existing Read playback and manual editing remain available. Both settings are saved in the project. Monitor FX state is saved with the project too.

### 10.5 Automation and Clip Movement

The **Move Envelopes with Items** option (Options menu) determines whether automation points move when their associated clips are moved:

- **Enabled**: Automation points follow clip movement.
- **Disabled**: Automation points stay in their original time positions.

### 10.6 Automation Value Ranges

| Parameter | Frontend Range | Backend Range          |
|-----------|---------------|------------------------|
| Volume    | 0.0 - 1.0    | -60 dB to +12 dB      |
| Pan       | 0.0 - 1.0    | -1.0 (L) to +1.0 (R)  |
| Mute      | 0.0 / 1.0    | Off / On               |

The frontend stores normalized values (0-1) which are converted to native units when sent to the backend.

### 10.7 Clearing Automation

- Delete individual points by selecting and pressing Delete.
- Clear all automation for a parameter: right-click the lane > "Clear Automation".
- Via Lua: `openstudio.clearAutomation(trackId, parameterId)`.

### 10.8 Envelope Range Tools

Select a lane in the current track or master envelope panel and stop transport, then expand **Envelope range tools**. **Trim range** offsets points in normalized parameter space; **Fill range** sets a value over the timeline time selection; **Thin lane** reduces continuous points across the lane with a chosen maximum vertical error (0–5% of range). Boundary guards preserve the curve outside a range, including the initial manual value when filling an empty lane. Stepped controls support Fill with known choices. **Preview edit** displays the original and proposed curves without changing playback. **Apply edit** commits one undoable change and rejects a stale preview.

### 10.9 Realtime Trim

Expand **Realtime Trim** in the track or master envelope panel. The Trim control adds −60 to +12 dB after the main volume control while preserving the main volume curve. Stopped edits adjust the saved manual offset with one Undo per gesture. **Arm Trim** enables recording of the separate Trim Volume lane during playback or recording; other lanes on that owner remain in Read. The selected write behavior applies to Trim, except that Touch/Latch treats Trim as a Latch control. Stop completes one undoable pass and restores the saved manual offset. Recorded Trim plays through its own Read lane.

**Freeze Trim** is available with transport stopped and Read enabled on both populated lanes. During Read, a populated Trim curve replaces the manual offset. Freeze combines volume with the Trim curve, or the manual offset when Trim is empty, into the volume lane, clears Trim and returns its manual offset to 0 dB, as one undoable edit. Freeze rejects a result outside the volume range rather than clipping it.

The October 6 development checkout also offers a **Trim target** selector for track volume and each send destination. Send Trim applies a separate −60 to +12 dB offset after the send's linear level, including pre-fader sends. Destination IDs keep its lane attached when sends are reordered. Coalescing approximates the product of linear level and dB Trim within 0.00001 linear gain, and rejects overload or excessive point counts while retaining the separate curves.

Choose the project-wide **Coalesce Trim** policy while stopped: **Manually** retains the separate curve; **After each pass** merges changed Trim lanes at Stop as part of the pass's single Undo; **On leaving Trim** merges when disarming Trim while stopped. Safe controls, disabled Read, a missing base curve or an out-of-range result prevent that merge and retain the offset. The policy and manual send offsets are saved in the project; older projects default to manual coalescing and 0 dB send Trim.

New saves retain stable parameter IDs and meaning for track/input FX, dedicated instruments, and master/monitor FX Automation Safe controls, including controls without an envelope. Compatible parameter reordering preserves protection. Incompatible protected track/input effects remain unavailable for review; incompatible protected instruments or restored stages stop project restoration and block Save, so they cannot protect a different control. Retry FX recovery also preserves protection through Undo/Redo. Legacy projects without a contract use the saved index unless an existing envelope supplies a stable ID. MIDI Learn restoration verifies native readback, and a failed snapshot or incomplete restore prevents saving over the previous project.

Windows development checks on October 6 found that exporting AmpliTube could reset an exposed normalized parameter; the host now retains that value across export. A separate cold-instance issue remains: the first AmpliTube guitar export differs from later exports despite preserved controls. Repeated wet output for that installed plugin is not qualified. This does not establish the behavior of every vendor plugin or preset.

### 10.10 Audible Preview and Capture

Select an eligible audio or FX lane, disarm Write/Trim, and expand **Audible Preview & Capture**. **Audition selected envelope** holds its current native value independently of its curve. Adjust the Preview control to hear a candidate value; adding another selected lane on the same owner can audition a group. Points remain unchanged. **Capture values** copies the held values for later use. Select a timeline time range, stop transport, and choose **Commit captured range** to fill that range, preserve the curve outside it and commit all captured lanes as one undoable edit.

**Cancel Preview** restores Read or the original manual value while retaining captured values. **Discard capture** clears that temporary copy. Closing the dialog, saving, taking plugin-state snapshots and exporting cancel the live audition. Preview and capture are not saved in the project. Safe, unavailable, locked or MIDI-controller lanes cannot enter Preview; changing a target or its curve invalidates a stale capture. One owner can preview up to 64 parameters at a time.

During playback, **Punch Preview** starts writing only the auditioned controls, holding them until **End Punch** or Stop. It leaves the owner's ordinary Write arm unchanged. Knob/fader changes update the held value. The whole pass, including boundary fills, has one Undo. Safe, Read, target-meaning and lock changes end an invalid Punch. Punch cannot begin during audio recording.

Eligible native and detached plugin-editor controls also update a Punched or AutoJoined parameter when ordinary Write is off. Other parameters remain in Read. Stop retains the final queued built-in editor value even if Read has already resumed.

Expand **Writing & AutoJoin** for **Write to start**, **Write to end** and **AutoJoin latched controls**. Boundary commands require transport running and fill only controls already writing: from zero to the current playhead, or from the playhead to the last clip/envelope point in the project. They preserve the other side of the curve and join the current pass's Undo.

Enable **AutoJoin** while stopped. After stopping a Latch/Touch-Latch or Punch pass, start playback or recording before its actual stop point to read existing curves until that point, then resume the previous held values. The native engine schedules the join within the audio block; the frontend records its exact timeline boundary. Touch controls do not rejoin. A touched pending control is removed from the join. Changed curves, Safe/Read changes, changed targets or a new project invalidate stale entries. A loop must contain the remembered join point; joined controls remain held through later iterations. AutoJoin supports up to 128 controls. Its enabled setting is saved, but the remembered pass and held values are temporary.

The November 13 development changes also retain a prepared AutoJoin from its
scheduled boundary through the native Stop position when the interface missed
the intervening animation frames. It remains one undoable pass. This coverage
uses a forward interval; suspended-interface loop/recording passes and the older
native Preview timeout remain unqualified. Core curve evaluation now shares the
same sample-boundary rule in playback and export. Supported SDK offsets retain
their precision; ordinary fallback FX still update once per processing block.
See [automation review and limits](automation-review.md).
The effective **Close Active Dialog** key (Escape in the default profile) now
also closes Envelope Manager from its automation controls and releases Preview.

If an FX cannot load, its settings and envelopes remain unavailable and later FX retain their own targets. Stop transport and use **Retry** after making the plugin available. Compatible targets can recover on reopening or retry; changed parameter meanings remain unavailable for review. Explicitly cleared CLAP references require a new lane.

---

## 11. Markers and Regions

### 11.1 Markers

Markers are named position indicators on the timeline:

**Adding markers:**
- Press `M` to add a marker at the playhead position.
- Press `Shift+M` to add a marker with a custom name.
- Use **Insert > Marker at Playhead** from the menu.

**Navigating markers:**
- Double-click a marker in the Region/Marker Manager to jump to that position.
- Navigate between markers using the marker controls or via Lua scripting.

**Managing markers:**
- Open the **Region/Marker Manager** (View menu) to see all markers in a list.
- Delete, rename, or reposition markers from the manager.

### 11.2 Regions

Regions define named time ranges on the timeline:

**Adding regions:**
- Make a time selection, then press `Shift+R` or use **Insert > Region from selection**.
- The region is created covering the time selection.

**Region properties:**
- Name
- Start time
- End time
- Color

**Region uses:**
- Define sections of your project (verse, chorus, bridge).
- Use as render bounds (render individual regions to separate files).
- Navigate quickly between sections.

### 11.3 Region/Marker Manager

Open via **View > Region/Marker Manager**. This panel displays:

- All markers and regions in the project, sorted by time.
- Name, position, and duration for each item.
- Controls to edit, delete, and navigate to items.

---

## 12. Rendering and Exporting

### 12.1 Opening the Render Dialog

Open the Render dialog via **File > Render...** or press `Ctrl+Alt+R`.

Choose **Cancel render** during clip preparation or while audio renders. Wait
for the dialog to return to its editable state before starting another export.
Completed outputs stay on disk. The current output stays unmodified until its
replacement is ready. If it has already started publishing, that file can
finish. Cancellation skips the remaining files and the automatic
**Add to project** step.

Hosted plugins receive an advancing export playhead at the selected output sample rate, including tempo changes and integrated quarter-note position. Track Freeze uses the same project-time behavior. The live playhead stays in place. During normal playback, quarter-note position also integrates tempo changes rather than jumping when BPM changes. These clock corrections do not establish cold-start or sound-quality parity for every plugin.

### 12.2 Render Source

Choose the required source. Selected-item rendering passes the selected audio
clip IDs to the backend, which filters the source snapshot before rendering.
MIDI items are excluded from these two choices:

| Source | Current status |
|---|---|
| **Master mix** | Full mix of all tracks through the master bus |
| **Selected tracks (stems)** | Individual stems for selected tracks |
| **Master mix + all stems** | Master mix plus a stem for every track |
| **Selected audio items** | Renders the selected audio items using the direct item-output route |
| **Selected audio items via master** | Renders the selection through the master at the same processing rate as the full mix. In mixed-rate projects this keeps an isolated voice on the master mix clock. |
| **Razor edit areas** | Renders each razor-area time range as a separate stem from the track that owns the area |

### 12.3 Render Bounds

Choose the time range to render:

| Bounds             | Description                                    |
|--------------------|------------------------------------------------|
| **Entire project** | From the first clip start to the last clip end |
| **Custom range**   | Manually specified start and end times         |
| **Time selection**  | Uses the current time selection               |
| **Project regions** | Renders each region as a separate file        |
| **Selected regions** | Renders each selected region separately      |

### 12.4 Output Settings

**Directory**: Browse to select the output folder.

**File name**: Enter a filename. Supports wildcard variables:

| Wildcard   | Replacement                       |
|------------|-----------------------------------|
| `$project` | Project name                      |
| `$track`   | Track name (for stem renders)     |
| `$region`  | Region name (for region renders)  |
| `$date`    | Current date (YYYY-MM-DD)         |
| `$time`    | Current time (HH-MM-SS)           |
| `$index`   | Sequential index (zero-padded)    |

Resolved names replace invalid filename characters and reserved Windows names.
Outputs within one manual batch or queue run receive distinct names when their
expanded paths collide; this is not a new existing-file overwrite policy.
Text inside a project, track or region name is inserted literally: `$&` and
wildcard-looking text in the name are not expanded a second time.

If you replace the project while a native output is finishing, the completed
file is still reported and the remaining batch stops. A plugin state capture,
render-pass reset or final restoration failure rejects the export without
replacing an existing destination. A failed final restoration leaves transport
stopped; review or reload the affected plugin before resuming. Freeze reports
the failure and removes its unsuccessful temporary output. These safeguards
cover caught processor exceptions, not arbitrary vendor crashes or hangs.

**Tail**: Enable a tail (in milliseconds) after the end time. The renderer uses
the longer of this duration and finite plugin-declared tails, including CLAP in
the November 13 development checkout. An infinite plugin tail uses your explicit
finite duration. Choose enough time for effects whose settings change during
the render; the tail plan is captured before processing.

### 12.5 Format Options

**Primary output format:**

| Format | Current status |
|---|---|
| **WAV** | Uncompressed output with the available bit-depth selection |
| **AIFF** | Uncompressed output with the available bit-depth selection |
| **FLAC** | Lossless compressed output with the available bit-depth selection |
| **MP3** | FFmpeg-encoded output using the selected bitrate; FFmpeg is bundled on Windows and must be installed on `PATH` on macOS/Linux |
| **OGG Vorbis** | Built-in Vorbis encoding using the selected quality (0–10), including when system FFmpeg lacks a Vorbis encoder. Final sample-rate conversion may still use FFmpeg. |

**Sample rate**: Select the target render rate. The offline engine renders at
that rate while the playback path converts source files as required.

**Channels**: Stereo or Mono.

**Effective export precision (development):** Primary and secondary PCM exports offer 18-, 20- and 22-bit precision stored in standard 24-bit files. Unused low bits are zero. Quantization happens after normalization, channel conversion and final sample-rate conversion, even with Dither off. Dither modes use the selected effective precision. Queue entries retain each output setting; float output and lossy codec quality settings are unchanged. This does not change recording bit depth.

### 12.6 Processing Options

| Option          | Description                                                      |
|-----------------|------------------------------------------------------------------|
| **Normalize**   | Peak-normalizes the output to 0 dBFS                             |
| **Dither**      | Final integer quantization: flat TPDF, first/second-order shaped TPDF, or lower-noise RPDF |
| **Output sample rate** | Converts the rendered output to the selected target rate |

Dither is applied once, after normalization, channel conversion and final sample-rate conversion, for 16/24-bit integer output. TPDF is the general-purpose choice. Shaped TPDF moves noise toward high frequencies; second order does so more strongly. RPDF has lower noise but its noise level varies with the signal. These are original quantizers, not a proprietary IDR emulation. Floating-point and lossy output disable dither. Queue jobs retain their selected mode, including secondary integer outputs. The limiter does not add a second dither stage. Near full scale, integer saturation can clip the dither; allow output headroom when this matters.

### 12.7 Secondary Output

Enable **Secondary output** to run a second render pass in another format after
each primary file. Select its format and bit depth/codec quality independently.
This processes the project again rather than converting the primary file;
randomized or stateful plugins can produce different audio on the second pass.

### 12.8 Metadata

**November 16 development checkout:** enable **Embed file metadata** in
**File > Render…**, then enter Title, Artist, Album, Genre, Year, ISRC and Comment.
WAV and MP3 write all seven fields; Ogg writes all except ISRC. FLAC, AIFF and RAW
omit these tags, as explained in the dialog. Each secondary output uses its own
format's supported fields. Add to Queue copies the current metadata into the job.

Metadata and the opt-in checkbox are saved with the project. Older projects keep
their existing text with embedding off until you enable it. Output presets do not
carry artist/project metadata. Blank fields are omitted; Year requires four
digits. ISRC accepts a hyphenated code such as `GB-AAA-26-12345` and writes its
canonical uppercase form. Short fields allow up to 1,024 UTF-8 bytes and Comment
up to 4,096; invalid entries report an error before rendering. The dialog limits
short text entry to 256 characters. Tags do not imply broadcast/CD certification;
artwork, track numbers, BWF fields and other container tags are outside this slice.

### 12.9 Post-Render Options

| Option                        | Description                                         |
|-------------------------------|-----------------------------------------------------|
| **Online render (1x speed)**  | Not currently implemented or offered in the render dialog |
| **Add to project after render** | Automatically import rendered files as new clips in the project |

### 12.9.1 Output Presets

**Output presets (November 14 development checkout):** In **File > Render…**,
use **Save preset…** to name the current output settings. Choose a saved entry
under **Output preset** to recall it. **Apply preset** restores the selected
entry after you edit settings; **Delete preset** removes it after confirmation.
Saving an existing name asks before replacing it.

Presets retain format, sample rate, bit depth/channels, codec quality, tail,
normalization, dither mode and secondary output. The current project's source,
selections, range, directory and filename stay as shown. The library holds up to
64 presets with names of up to 80 characters in this app/browser profile;
projects do not carry it to another computer. Unreadable libraries are retained
until you explicitly reset them, and failed saves report an error.

### 12.10 Render Queue

Give exports their own filenames. Direct audio rendering refuses to replace
the active project's known clip media, including muted tracks and originals
used by pitch correction. A different project or plug-in can still depend
on a file, so keep source media separate from exports.

Instead of rendering immediately, click **Add to Queue** to add the render job to the Render Queue. Open the Render Queue via **View > Render Queue** to manage and batch-process multiple render jobs.

**November 16 development checkout:** Add to Queue captures the current project,
complete available FX state, tempo/routing, selected items/tracks/regions, resolved
filenames and known media copies. Later edits, closing the project or activating
another project do not change that job. The queue belongs to this computer/app,
independently of project files and tab sessions. Capture requires stopped transport
and no conflicting editor/media job; it may take time to copy large sources.

Open **View > Render Queue** and choose **Render N Jobs**. Editing/playback pauses
while each captured graph renders, then your active document, view and executable
Undo/Redo return. A recovery copy precedes replacement. A failed active-document
restore leaves processing and saving blocked; reopen that recovery copy.

Jobs retain pending, rendering, done, error, interrupted or cancelled status on disk.
Recovered work never runs automatically. **Retry** validates dependencies and puts
an error/interrupted/cancelled job back into pending; then choose Render. **Cancel
job** or **Cancel queued render** on the progress screen cooperatively stops work.
Completed files stay on disk, including when later encoding fails. Expand the
saved count to read or copy paths. Open **External resources** for dependency
warnings and check the job's error message before retrying. Remove/Clear All removes retained job snapshots/media, not exports.

Primary/secondary queue encodings use the same float master per source/range, with
separate format metadata, precision and dither. Manual Render still performs its
existing second render pass. WAV/MP3/Ogg metadata support remains as in 12.8.
Existing destination files are never overwritten: move/rename a conflicting file
or create a new job with another filename. Queue publication currently requires a
local filesystem supporting hard links (Windows NTFS is the qualified path).

Use a folder outside OpenStudio's render queue storage. If a link to that
folder changes after capture, restore it or add a new job. Queued filenames
that differ only by letter case can conflict even on a case-sensitive disk.

Bounds: eight retained jobs, 16 MiB project JSON, 2 GiB collected media per job,
8 GiB aggregate retained media, 64 ranges / 128 outputs per job, at most one hour
per range and a 2 GiB transient float master. These are not total disk/heap caps.
Snapshots, copied media, plugin binaries, known NAM/IR references and the app/encoder
identity are checked before execution/retry. An app update requires creating new
jobs with the new build. Opaque plugin-owned libraries/licences remain external;
review the displayed warnings before running. Unavailable FX/unidentifiable
resources fail closed. No automatic dependency substitution or silent bypass occurs.

See [durable render queues](durable-render-queues.md) for recovery and limits.
User listening, third-party parity and installed platform acceptance remain open;
96 kHz/16-sample deadline qualification remains pending.

### 12.11 Region Render Matrix

For complex multi-region, multi-format rendering, use **File > Region Render Matrix...**. This provides a grid interface to configure which regions render in which formats.

### 12.12 DDP Export

For CD mastering, use **File > DDP Disc Image Export...** to create a DDP (Disc Description Protocol) disc image suitable for CD replication.

Supply a rendered 44.1 kHz, 16-bit stereo WAV and project regions for the track
markers. The current source checkout filters the source picker to WAV and asks
for an output **folder** when exporting; these picker corrections are in the
unpublished Linux revision 8 candidate. Cancelling folder selection cancels the
export. Validate the resulting disc image before delivery.

---

### 12.13 Session Interchange (development)

Use **File > Import > AAF session…** or **File > Export AAF Session…**.
The Command Palette also exposes **Import AAF Audio Session** and **Export AAF
Audio Session**. These open the same review window. **Check AAF adapter** checks
Python 3.10+ and the bundled adapter. It installs no AI models or pip
packages. If Python is missing on Mac or Linux, check that the app can
find `python3` on its own `PATH`, then restart it. A Finder launch may use
a different search path from Terminal. If the bundled adapter is missing,
repair the app installation. Browser-only mode cannot read or write an AAF.

For import, choose an AAF and composition, review unsupported tracks, relink
missing local files, select supported audio lanes and map them to new or existing
unfrozen audio/AI tracks. A nonnegative timeline offset shifts all selected clips.
Acknowledge the compatibility report, then **Import selected audio**. Media is
probed before publication; one Undo/Redo command covers the complete insertion.
Existing destination mixer/FX remain active and overlapping clips mix together.
Project tempo, meter and sample rate are retained. Re-read an AAF after replacing
the project. The window's **Undo AAF import / Redo AAF import** controls operate
only when the matching import is at the top of history.

Export selects tracks, whether muted audio becomes audible, a common 44.1/48/96
kHz rate and a new folder under an existing parent. Review the omissions before
**Export new AAF package**. The folder contains session.aaf with embedded PCM24,
media WAV files and compatibility.json. Visible clip gain, fades and gain
envelopes are baked with zero trim handles. Stereo channels and overlapping clips
become separate mono lanes: assign L/R pan in the receiving app. Finish pitch
rendering or render/glue transformed clips first. Existing folders are never
overwritten.

Track/master FX, instruments, mixer gain/pan, routing, automation, MIDI, musical
maps and timecode are omitted. Import supports plain audio sequences and direct
PCM source chains; transitions/effects/selectors/nested timelines and nonzero
origins are reported as unsupported entire tracks. Local linked audio can be
relinked; embedded PCM is extracted into retained per-request app data. Save a
collected audio copy through Project Manager when moving the imported project.
Closing the window keeps an owned worker running; reopen it for **Recheck worker**
or **Cancel worker**. A lost reply does not establish whether a package was
published. See [the interchange guide](session-interchange.md) for exact limits,
existing MIDI/audio exchange paths and qualification scope. Recipient-DAW,
listening and other-platform acceptance remain unasserted.

## 13. Project Management

### 13.1 Saving Projects

| Action              | Shortcut         | Description                              |
|---------------------|------------------|------------------------------------------|
| Save                | `Ctrl+S`         | Save to current file (or Save As if new) |
| Save As             | `Ctrl+Shift+S`   | Save to a new file location              |
| Save New Version    | File menu        | Save an incrementally versioned copy     |

**Save New Version** stops if the next numbered copy already exists. Use
**Save As** to choose another filename. If an older tab session has several
copies of the same project, the first keeps the file path. Save the other
copies under distinct names. This check includes links to the same file.

If **New** or **Open** stops partway through removing the previous session,
OpenStudio blocks saving from the incomplete session. Reopen the last saved
project or recovery copy and check your tracks and effects before saving.

### 13.2 Opening Projects

| Action              | Shortcut         | Description                              |
|---------------------|------------------|------------------------------------------|
| Open                | `Ctrl+O`         | Browse and open a `.osproj` project file |
| Open (Safe Mode)    | `Ctrl+Shift+O`   | Open with all FX plugins bypassed        |
| Open Recent         | File menu        | Quick access to recently opened projects |

### 13.3 New Project

Press `Ctrl+N` or use **File > New Project**. You will be asked to confirm if there are unsaved changes.

### 13.4 Close Project

Use **File > Close Project** (`Ctrl+F4`). If changes exist, you will be prompted to save.

### 13.5 Project Templates

Templates save the project layout (tracks, routing, FX chains, settings) without media for reuse:

**Saving a template:**
1. Set up your project with the desired tracks, routing, and FX.
2. Go to **File > Save as Template...**
3. Enter a template name.

**Using a template:**
1. Go to **File > New from Template...**
2. Select from the list of saved templates.
3. The template's structure is loaded as a new project.

**Development checkout, November 12, 2026:** New templates capture actual native
instrument and input/track/master/monitor FX state, including per-slot bypass and
precision settings. They omit arrangement audio/MIDI, takes and project-scoped
articulation assignments. Folder, send and sidechain destinations receive the
new layout's track IDs. Legacy templates still load the layout they actually
contain; old templates without saved plugin state cannot recover those settings.

Loading first retains a recovery copy of the current document. It then replaces
the session through the ordinary project restoration path, with one awaited
**Load template** Undo entry. Undo restores the previous document, media
references, instruments, FX, routing and project settings; Redo uses the same
prepared layout IDs. Playback is stopped and editor windows close during
replacement. A rejected apply attempts rollback and retains the backup; an
incomplete rollback blocks Save until the original/recovery project is reopened.

Template replacement starts a new document history. Earlier entries remain
display-only; their executable callbacks cannot be resumed. Undoing the template
also retires later resource-edit Redo entries. The template's full-document Redo
remains available. This is not an unlimited history spanning project replacements.

**Managing templates:**
- Delete templates via the **New from Template** submenu.

### 13.6 Project Tabs

**Development checkout, November 16:** the tab bar now retains up to eight
independent documents, with one active native audio graph. Use **File > Project
Tabs > New Project Tab / Open Project in New Tab…**, or the tab-bar buttons.
Stop transport and finish conflicting jobs before switching. Each document keeps
its project data, path/dirty state, project Undo/Redo, selection/view and recovery
identity. Inactive plugin/track graphs unload; devices and preferences stay shared.
Required restore failures return to the previous tab; failed rollback blocks
processing/saving until recovery. Dirty closing and Quit check the affected tabs.

**Save Tab Session / Restore Tab Session** checkpoint documents and views on this
computer. Restore requires a single empty workspace and marks recalled snapshots
modified. Across restart, history is archived metadata rather than executable
Undo. These checkpoints supplement ordinary recovery; they are not continuous
backups. The aggregate snapshot bound is 64 MiB, not an application heap limit.
See [independent project tabs](independent-project-tabs.md) for resource checks,
retained-state closing, editor-local history and remaining qualification limits.

### 13.7 Session Archive

**File > Archive Session...** saves
the current session, then asks for a new ZIP filename. Existing ZIPs are retained;
choose another filename when one already exists. The background job collects
known audio and linked video files into `media/`, rewrites project paths relative to
`session.osproj`, and includes `collection-report.json`. Extract into a new folder
and open `session.osproj`. There is no in-app Unarchive command.

Wait for **Archive created** before transferring your copy. OpenStudio reopens
the ZIP and verifies its contents before reporting success. If your ZIP utility
rounds a linked video's timestamp, OpenStudio checks its contents when you open
the extracted session. A different recording still needs to be relinked.
For large sessions that exceed the classic ZIP format, open Project Manager
and choose **Collect audio copy…**.

The archive includes arrangement audio, retained takes/comps, original pitch and
warp sources, frozen audio, sampler files, custom metronome samples and launcher
audio. Missing files stop collection and require relinking. Install plugins on
the receiving machine and separately transfer their external resources, including
NAM models and IRs. Opaque plugin state cannot prove every dependency was found;
this is a portable **audio** copy, not a self-contained plugin installation.

### 13.8 Media Pool

**Development checkout, November 12, 2026:** Open **File > Project Manager / Media
Pool…**, or search its name in the Command Palette. The mounted manager provides:

- **Tracks:** search track names/types/notes and audio/MIDI clip names. Select
  search results, rename or color the selection, delete with an explicit second
  click, or create a linked group. Bulk edits reuse ordinary Undo. **Reveal track**
  selects the track, expands its parent folders with Undo and scrolls to its row.
- **Media:** inspect full paths and reference counts, including retained and
  hidden sources. **Check files** marks missing paths. **Search folder…** searches
  recursively for matching filenames; choose a candidate even when only one is
  found. Duplicate names are never silently accepted. **Locate…** chooses a
  replacement directly. Review pending replacements and **Apply relinks** with
  stopped transport and unlocked editing. It verifies readable audio and source
  window length, updates file sample-rate metadata and waits for native sync.
  One Undo/Redo restores the whole relink. A failed apply restores previous paths;
  an incomplete rollback blocks Save until the saved project is reopened.
- **Groups:** edit name, membership, leader and linked volume/pan/mute/solo/record
  arm/FX bypass controls. A track has one linked group; moving members updates
  both groups in one Undo. Groups with fewer than two members are removed or
  refused. Removing a group keeps its tracks. Select group tracks to navigate.
- **FX & windows:** search input/track/master FX and instruments, open the existing
  chain manager, navigate to monitoring FX in the mixer, and refresh floating
  editors. **Focus window** and **Close window** address the listed native or
  built-in editor by its window identity. Closing an editor retains its FX.
  Existing master FX reordering remains available in the chain manager.

**Collect audio copy…** captures current native state and writes a new uniquely
named folder inside the chosen destination. It does not change the active
project path or delete/move sources. Move the whole folder, then open its
`session.osproj` in an updated desktop build; comp/warp edit fingerprints are rebased without promoting
already stale edits. Exact repeated paths share one copy; differently spelled
aliases can produce extra copies to preserve their original edit identity.
Plugin state is retained, with dependency limitations in `collection-report.json`.
Search is bounded to 100,000 files and 128 candidates per filename; choose a
narrower folder if the search reports its limit. Collection supports 10,000
referenced path identities. Manual/native-window and platform acceptance remain
separate from automated checks.

**Media Explorer audition (11 November development checkout):** Open
**View > Media Explorer** and use the Play button beside an audio file to listen
before importing it. The preview footer shows loading, playing, finished or an
actionable error. Use Stop, Replay, the position slider and Level (−60 dB is mute,
0 dB is unity). The initial level is −12 dB; preview level is a temporary audition
setting, not a project edit. Keyboard users can Tab to the named buttons and
sliders and use the standard arrow keys on sliders.

Audition uses the first active output pair (folded to mono for a single output),
follows final master level/pan/mono/mute controls, and bypasses track, master and
monitor FX. It can play beside the project without moving its transport or adding
clips. It is excluded from the internal recording and offline-render paths.
Closing the panel, changing folders, importing a file, starting export, replacing the project or
losing the audio device stops it; a lost browser connection also expires the
preview. Starting another audition replaces the previous one. Recovery-copy
previews share this player and stop when their dialog closes.

Supported preview files are readable mono/stereo audio at 8–384 kHz using the
native decoders available on the platform. Unsupported/corrupt files and missing
outputs report errors. The frontend-only browser does not pretend to play local
audio: it reports that the desktop app is required. Tempo/key matching, waveform
scrubbing and library indexing are not part of this initial audition workflow.
These development changes are not a claim about an already released installer.

### 13.9 Missing Media Resolver

When a project references audio files that cannot be found at their stored paths:

1. OpenStudio displays a warning on project load.
2. The Missing Media dialog allows you to browse for moved files or point to new locations.
3. Resolved paths are saved with the project.

### 13.10 Auto-Save / Auto-Backup

Configure automatic backups via **Options > Preferences > Backup**:

| Setting             | Description                                          |
|---------------------|------------------------------------------------------|
| Enable Auto-Backup  | Toggle periodic recovery snapshots (off by default)  |
| Backup Interval     | Time between backups (1-60 minutes, default 5 min)   |

Auto-backup writes rotating recovery snapshots when changes are detected,
including for an untitled project. It does not overwrite your saved project or
mark current edits as saved. Use **Save** or **Save As** for a normal project save.
See [interrupted-session recovery](#1316-interrupted-session-recovery) to restore
a snapshot.

### 13.11 Project Compare

Compare the current project state with the last saved version:

- Go to **File > Compare with Saved Version**.
- A comparison view shows what has changed since the last save.

### 13.12 Clean Project Directory

**Development checkout:** **File > Clean Project Directory...** scans known audio
and peak-cache extensions. Save and reopen first to retire live Undo/Redo file
references, then stop playback. The scanner protects the shared media inventory,
its peak sidecars and known NAM/IR references captured from native state. It does
not offer arbitrary plugin binaries or unrelated file types.

Nothing is selected initially. Review full paths, select individual files, choose
**Delete selected**, then **Permanently delete**. The dialog rechecks references
and file sizes before deleting and refuses a changed project/scan. Deletion is
permanent: other projects, backups and opaque third-party plugin resources may
still reference an offered file. A scan cannot establish that such files are
safe to delete. No real user files were deleted in automated qualification.

### 13.13 Export MIDI

Export all MIDI data in the project:

- Go to **File > Export Project MIDI...**
- A standard MIDI file is created containing all MIDI clips.

In the development checkout, project export writes the current project tempo,
time signature and tempo changes with the events. Clip context-menu **Export This
MIDI Clip...** and external MIDI file dragging export the visible source window,
including looped content and controller/channel data, starting at file time zero;
the project's tempo map is rebased to that window. The track's MIDI processing is
applied once. Source MIDI tempo metadata is retained for detection; exporting uses
the current project timing rather than silently reverting to that imported tempo.
Project and context-menu exports use 9,600 ticks per quarter note to retain closely
spaced controller changes, with standard quarter-note and notation metadata.
The receiving DAW can still quantize or combine controller events during its own export.

To export several clips into one `.mid` file, Ctrl/Command+click the clips,
right-click one of the selected MIDI clips and choose **Export Selected MIDI
Clips (N)...** near the top of the menu. This command is also available by searching
the Command Palette; it has no default dedicated shortcut. Assign one in
**Keyboard, Mouse & Trackpad** if desired. Export keeps each source track as a MIDI
track in that file, retains gaps, and places the earliest selected clip at file
time zero. Muted clips and muted notes are excluded, matching playback. Audio
clips in a mixed selection are ignored. The blue time selection does not crop
this export. The clips, track MIDI effects and tempo map are captured together
before the save dialog opens. Export does not join or edit the arrangement.

To join MIDI items, select two or more unlocked MIDI clips on one track and choose
**Join Selected MIDI Clips** from their context menu, or press `Ctrl+J` with the
OpenStudio Timeline profile active. This produces one finite clip spanning their
combined range and preserves event timing and gaps. Source loops are materialized
within the selected items' boundaries. Joining and restoring the original items
take one Undo step; this joins MIDI data rather than rendering an instrument.
The menu shows the selected count and explains unavailable joins (mixed media,
different tracks, locks or a frozen track). Overlapping same-pitch notes retain
their individual note-off, channel, release velocity and mute identity, including
after saving and reopening the project.

### 13.14 Batch File Converter

Convert multiple audio files between formats:

- Go to **File > Batch File Converter...**
- Select input files and configure the output format.
- Convert in batch.

### 13.15 Capture Output

Live capture is an experimental plumbing path in the current build. The menu action exists, but production-ready real-time master-output capture is not part of the stable user workflow yet:

- Go to **File > Capture Output** to toggle live capture.
- Treat this as a development/diagnostic feature until the backend capture path is fully enabled.

### 13.16 Interrupted-Session Recovery

After an interruption, **Recover an interrupted session** offers available
project snapshots, recordings, and AI work. When both kinds are available,
use **Project copies** or **Recordings & AI work** to switch between them.
Recovery depends on what reached disk and can only restore audio that was written.

The November 14 development checkout saves recording recovery checkpoints on a
separate background worker, so a slow checkpoint does not hold up the audio-file
writer. The first accepted input records the take's actual timeline origin.
Shutdown waits for final checkpoint publication; if it fails, the last durable
entry remains eligible for recovery instead of being hidden as a clean session.
This does not remove stalls in the audio drive itself or guarantee uninterrupted
hardware recording at small buffers.

In the November 13 development checkout, a failed **Restore copy** keeps the
entry and an error visible so you can retry. Discovery replies cannot reopen a
dismissed reminder or replace a newer list. While restoration or other recovery
work is waiting, the dialog keeps its current operation. Malformed snapshot JSON
is skipped in favor of an older valid generation when one is available; linked
recovery directories/files are not followed. Originals remain on disk.

- **Restore copy** opens a project snapshot as an unsaved copy. Use **Save As**
  after checking it. **Open without plugins for troubleshooting** avoids loading
  instruments and effects; their saved states remain in the original recovery file.
- For an interrupted recording, **Preview copy** repairs complete samples into
  a separate file. **Import recovered audio** adds it to a new or chosen track
  with undo support. Original files are retained; incomplete trailing bytes and
  known dropped samples are reported.
- For completed AI audio, preview/import it or use **Resume original import**
  when the original target is still valid. **Restart generation** starts an
  unfinished request again with its saved settings and seed; it does not resume
  from a sampling checkpoint.
- **Later** postpones recovery. **Dismiss reminder** dismisses the entry while
  retaining files. Recovered recording/AI reminders remain recoverable until an
  explicit project save containing the imported work or dismissal.

If **Recording storage failed** appears during recording, affected takes stop
accepting audio while other tracks and monitoring continue. Stop recording to
finalize the available samples, then check free space and the recording
destination before starting another take.
The development checkout also treats a full recording buffer as a failed take:
it preserves and finishes the audio accepted before the overflow, warns once,
and stops accepting that take's input. It does not resume after a gap and move
later audio earlier in the file. Recovery retains the known dropped-frame count;
those missing samples cannot be reconstructed. Other tracks and monitoring
continue. This protection does not establish uninterrupted recording under
storage pressure or qualify the remaining 96 kHz/16-sample deadline target.

---

## 14. Scripting

### 14.1 Overview

OpenStudio includes a Lua scripting engine that provides programmatic access to nearly all DAW functions. Scripts can automate repetitive tasks, create custom workflows, and extend OpenStudio's capabilities.

### 14.2 Script Editor

Open the Script Editor via **View > Script Editor**:

- Write Lua in the code pane. Long lines scroll horizontally. Tab inserts two spaces and Shift+Tab moves focus back.
- **Save** prompts for a name. **My Scripts** lists saved entries. Select an entry to load its code. Deleting an entry requires confirmation.
- In a narrow window, use **Scripts** to show or hide the library. **Lua Files** lists files you can run directly.
- Click **Run** to execute the script.
- Output appears in the console pane below.
- Use `openstudio.print(...)` to output messages to the console.

### 14.3 Scripting API Overview

All scripting functions are currently accessed through the legacy `openstudio.*` namespace. Key categories include:

**Track Operations:**
```lua
local id = openstudio.addTrack("Vocals")        -- Create a new track
openstudio.setTrackVolume(id, -6.0)             -- Set volume in dB
openstudio.setTrackPan(id, -0.5)               -- Pan left 50%
openstudio.setTrackMute(id, true)              -- Mute the track
openstudio.setTrackSolo(id, true)              -- Solo the track
openstudio.setTrackArm(id, true)               -- Arm for recording
openstudio.removeTrack(id)                      -- Delete a track
openstudio.reorderTrack(0, 3)                  -- Move track from index 0 to index 3
```

**Transport Control:**
```lua
openstudio.play()                               -- Start playback
openstudio.stop()                               -- Stop
openstudio.record()                             -- Start recording
openstudio.setPlayhead(10.5)                    -- Jump to 10.5 seconds
openstudio.setTempo(120)                        -- Set BPM
openstudio.setTimeSignature(3, 4)              -- Set 3/4 time
openstudio.setLoop(true, 4, 12)               -- Enable loop from 4s to 12s
```

**FX Chain:**
```lua
openstudio.addTrackFX(trackId, pluginId)        -- Add VST3 plugin
openstudio.addTrackJSFX(trackId, "OpenStudio EQ") -- Add built-in effect
openstudio.removeTrackFX(trackId, 0)           -- Remove first FX
openstudio.bypassTrackFX(trackId, 0, true)     -- Bypass first FX
local fx = openstudio.getAvailableJSFX()       -- List built-in effects
```

**Master Bus:**
```lua
openstudio.setMasterVolume(1.0)                -- Set master volume (linear)
openstudio.setMasterPan(0.0)                   -- Set master pan (center)
```

**Sends:**
```lua
local idx = openstudio.addTrackSend(trackId, busId)  -- Add send
openstudio.setTrackSendLevel(trackId, idx, 0.7)      -- Set send level
openstudio.removeTrackSend(trackId, idx)              -- Remove send
```

**Automation:**
```lua
openstudio.setAutomationPoints(trackId, "volume", {
    { time = 0, value = 0.5 },
    { time = 4, value = 1.0 },
    { time = 8, value = 0.3 },
})
openstudio.setAutomationMode(trackId, "volume", "read")
openstudio.clearAutomation(trackId, "volume")
```

**Audio Analysis:**
```lua
local stats = openstudio.measureLUFS("C:/audio/mix.wav")
openstudio.print("Integrated: " .. stats.integrated .. " LUFS")
openstudio.print("True Peak: " .. stats.truePeak .. " dBTP")

local transients = openstudio.detectTransients("C:/audio/drums.wav", 0.3)
openstudio.print("Found " .. #transients .. " transients")

local silences = openstudio.detectSilentRegions("C:/audio/take.wav", -50, 0.5)
```

**Track Freeze:**
```lua
openstudio.freezeTrack(trackId)                -- Freeze (render FX offline)
openstudio.unfreezeTrack(trackId)              -- Unfreeze (restore)
```

**Rendering:**
```lua
openstudio.renderProject("C:/output/mix.wav", "wav", 24, 44100, 0, 60)
```

**Utility:**
```lua
openstudio.print("Hello from OpenStudio!")      -- Console output
local ver = openstudio.getAppVersion()          -- Get version string
openstudio.showMessage("Alert", "Processing complete!")  -- Dialog
local file = openstudio.fileDialog("Open Audio", "*.wav;*.aiff")  -- File picker
```

For the complete API reference, see [API.md](API.md).

### 14.4 Example Scripts

**Set up a recording template:**
```lua
-- Create tracks for a band recording
local drums = openstudio.addTrack("Drums OH")
local bass = openstudio.addTrack("Bass DI")
local guitar = openstudio.addTrack("Guitar")
local vocal = openstudio.addTrack("Vocal")

-- Set levels
openstudio.setTrackVolume(drums, -3.0)
openstudio.setTrackVolume(bass, -6.0)
openstudio.setTrackVolume(guitar, -6.0)
openstudio.setTrackVolume(vocal, 0.0)

-- Pan instruments
openstudio.setTrackPan(guitar, -0.3)

-- Add EQ to all tracks
for _, id in ipairs({ drums, bass, guitar, vocal }) do
    openstudio.addTrackJSFX(id, "OpenStudio EQ")
end

openstudio.setTempo(120)
openstudio.print("Band template ready!")
```

**Analyze and report loudness for all audio files:**
```lua
local files = { "C:/audio/verse.wav", "C:/audio/chorus.wav", "C:/audio/bridge.wav" }
for _, file in ipairs(files) do
    local stats = openstudio.measureLUFS(file)
    openstudio.print(file .. ": " .. stats.integrated .. " LUFS, peak " .. stats.truePeak .. " dBTP")
end
```

---

## 15. Customization

### 15.1 Themes

OpenStudio includes several built-in themes:

| Theme           | Description                            |
|-----------------|----------------------------------------|
| **Dark**        | Default dark theme (dark grays/blues)  |
| **Light**       | Light theme for bright environments    |
| **Midnight**    | Deep dark blue theme                   |
| **High Contrast** | Maximum contrast for accessibility  |

Change theme via **Options > Theme** or the Command Palette.

### 15.2 Theme Editor

For custom theming, open **View > Theme Editor...**. The Theme Editor allows you to customize individual color tokens and create your own theme presets.

### 15.3 Keyboard Shortcuts

Open **Help > Keyboard, Mouse & Trackpad** to browse the searchable action reference,
print a cheat sheet for the current platform, choose input profiles, and rebind
supported actions.

Press `F1` for the **Help Reference**, which is separate from the Keyboard, Mouse & Trackpad window.

Use **Help > Getting Started Guide** for resumable recording, audio-import and MIDI task checklists. Its **Feature tour** retains navigation gestures, effective hotkeys and feature references. See the first-session guide above for the development workflow.

Keyboard and **Mouse & scroll** profiles are selected independently. The 19
built-in profile families are OpenStudio, Pro Tools, Cubase/Nuendo, REAPER,
Audacity, Logic Pro, FL Studio, Ableton Live, Studio One, Bitwig Studio,
Reason, Cakewalk/Sonar, GarageBand, Digital Performer, Ardour, Adobe Audition,
Mixcraft, Waveform, and Renoise.

Create named custom keyboard profiles to add multiple bindings, set separate
macOS/Windows/Linux/fallback overrides, intentionally unassign an action,
inherit its base mapping again, and import/export the profile as JSON. Conflict
checks run before an overlapping key is accepted.

Bindings can be scoped to global, Timeline/ruler, track controls, Mixer, Piano
Roll, Pitch Editor, automation, browser, plug-in, modal, and contextual
surfaces. Custom shortcut editing lives in the Keyboard, Mouse & Trackpad window, not
in Preferences. See [Keyboard, Hotkey, Mouse, and Scroll
Profiles](input-profiles.md) for the full behavior and safety rules.

### 15.4 Preferences

Open **Options > Preferences** (`Ctrl+,`) to access the full preferences dialog:

**General tab:**
- Snap to Grid enable/disable
- Default grid size (Bar, 1/2 Bar, 1/4 Bar, 1/8 Bar, Beat, Half Beat, Quarter Beat, Second, Minute)
- Project defaults

**Editing tab:**
- Auto-Crossfade enable/disable
- Default crossfade length (in milliseconds)
- Record mode (Normal / Overdub / Replace)
- Ripple editing mode (Off / Per Track / All Tracks)

**Display tab:**
- Timecode mode (Time / Beats / SMPTE)
- SMPTE frame rate (24, 25, 29.97, 30 fps)
- UI Font Scale (75% to 150%, retained locally in the development checkout)
- Interface motion: follow system, reduce or full
- Larger toolbar and navigation controls
- Panel visibility settings

In the development checkout, toolbar and transport groups wrap when larger fonts
need more room. Track controls scroll inside their lane when they exceed its
height; the track name remains at the top. This change still requires release
packaging before it is available in downloaded installers.

**Mouse tab:**
- Choose the active **Mouse & scroll profile** independently from the keyboard map.
- Configure what happens when you click with different modifier keys in various contexts:
  - Clip Drag, Clip Resize, Timeline Click, Track Header, Automation Point, Fade Handle, Ruler Click
  - Each context exposes all 16 combinations of semantic Primary, Secondary, Alt/Option, and Shift
- **Clear Custom Overrides** removes the persisted fine-grained overrides and returns to the selected base profile.
- The selected mouse/scroll base profile and validated per-gesture overrides persist and are shared with detached windows.

**Backup tab:**
- Enable/disable auto-backup
- Backup interval (1-60 minutes)

### 15.5 Grid Size

The grid determines snap positions and visual gridlines. Available sizes:

| Grid Size      | Description                          |
|----------------|--------------------------------------|
| Bar            | Full bar (e.g., 4 beats in 4/4)     |
| 1/2 Bar        | Half a bar                          |
| 1/4 Bar        | Quarter bar                         |
| 1/8 Bar        | Eighth bar                          |
| Beat           | Single beat                          |
| Half Beat      | Half a beat                          |
| Quarter Beat   | Quarter beat (16th note in 4/4)     |
| Second         | One second                           |
| Minute         | One minute                           |

Set the grid size via **View > Grid Size** submenu or the Preferences dialog.

### 15.6 Screensets

Screensets save and recall window layouts:

| Action            | Shortcut           |
|-------------------|--------------------|
| Save Screenset 1  | `Ctrl+Shift+1`     |
| Save Screenset 2  | `Ctrl+Shift+2`     |
| Save Screenset 3  | `Ctrl+Shift+3`     |
| Load Screenset 1  | `Ctrl+1`           |
| Load Screenset 2  | `Ctrl+2`           |
| Load Screenset 3  | `Ctrl+3`           |

Screensets save which panels are visible and their layout, allowing quick switching between editing, mixing, and mastering views.

### 15.7 Toolbar Customization

Choose **View > Toolbar Editor...** and click **New Toolbar**. Type over
the selected name and confirm. The new toolbar is selected automatically.

- Choose an **Action** and click **Add**. Buttons appear in the order you add them.
- Use the trash icon beside a button to remove just that button.
- **Show** and **Hide** control visibility. Visible toolbars with buttons appear below the main toolbar. Scroll horizontally to reach more buttons.
- The trash icon beside **Show** or **Hide** asks before deleting the entire toolbar. **Cancel** keeps the toolbar and its buttons.

If the main toolbar wraps, open **Grid** and scroll inside its panel to
reach the quantize preset commands. Escape returns focus to **Grid** under
the default shortcut profile.

### 15.8 Command Palette

In the OpenStudio default profile, press `Ctrl+Shift+P` (`Cmd+Shift+P` on macOS)
to open the Command Palette. Search names, categories, descriptions, keywords or
effective shortcuts; multiple words must all match. Recent commands appear first.
Arrow keys follow the displayed row order; Enter runs the highlighted command.
Unavailable commands remain inspectable with a reason, and do not execute.
Profiles and custom bindings can change these keys.

**Development checkout, November 12, 2026:** Fixed menu commands and the palette
use the registry's content, lock and mode checks. Opening them retains the
originating editor: pitch Undo uses pitch history, and Piano Roll clipboard
commands target its originating instance. Template/recent-file/theme/grid entries
use the same registry checks with their explicit parameters. Recent files must
still be listed, toolbars retain their IDs, and template selection survives index
changes and the unsaved-changes dialog. Removed/replaced templates cannot silently
target a different layout. Modal close follows the configured binding. Custom
toolbar buttons also use current availability and effective shortcut labels.

Native history operations finish before Undo/Redo advances. While one is pending,
the session shows **Finishing edit…** and blocks overlapping interaction. A failed
operation keeps its history position and reports an error. **View > Undo History**
can undo or redo several steps in order; it stops at a failure. History saved in a
project contains descriptions, not replayable callbacks. Reopened descriptions
appear under **Previous document/session — display only** and do not enable Undo.

#### Custom actions (development checkout)

Open **Options > Custom Actions...** to create a named sequence of 1–32 arrangement
edits. Add commands, move them up/down or remove steps, then **Save custom action**.
Choose **Run saved action** to apply it to the current arrangement selection.
Save a changed draft before running it. Up to 128 sequences are stored in local
preferences; they are not project documents.

The initial catalog supports duplicate, split, group/ungroup, clip mute/unmute,
nudge and quantise-to-grid. Playback must be stopped. Scripts, dialogs, project
replacement, transport commands and nested custom actions are excluded. Each step
checks current locks/content again. A later unavailable/failed step rolls back
completed edits. If that rollback fails, **Incomplete: [name]** retains the
completed commands in History for recovery. Compound Undo/Redo also compensates
completed children when a later child rejects replay; a rollback failure is
reported, never treated as a completed history move.

A successful sequence has one Undo entry; Redo replays its prepared edits.
Renaming or changing a saved sequence retains its command ID and key assignment.
Saved sequences appear in the Command Palette, Toolbar Editor and **Keyboard,
Mouse & Trackpad**, where a shortcut can be assigned. The initial execution path
is in the main window. Saving/deleting a sequence changes preferences; Undo applies
to the resulting project edits. Unsupported steps from older saved sequences stay
visible for repair and cannot run. Existing toolbar references to a deleted
sequence become unavailable.

### 15.9 Plugin Bridge (32-bit)

If you have 32-bit VST plugins that need to run in the 64-bit OpenStudio environment:

- Toggle via **Options > Toggle 32-bit Plugin Bridge**.
- This control is currently experimental. OpenStudio's stable plugin hosting path is 64-bit native plugin hosting.

---

## 16. Keyboard Shortcuts

The tables below show the **OpenStudio default keyboard profile**. Other
built-in profiles, platform-specific bindings, custom overrides, and active
editor scopes can change or intentionally unassign these keys. Use **Help >
Keyboard, Mouse & Trackpad** for the effective map.

In these keyboard tables, `Ctrl` becomes `Cmd` on macOS. The legacy keyboard
`Alt` token becomes physical `Ctrl` on macOS: for example, Render is
`Ctrl+Alt+R` on Windows/Linux and `Cmd+Ctrl+R` on macOS. Mouse `Alt/Option`
gestures use physical Option on macOS. The shortcut window prints the effective
platform keys without this portable notation.

### 16.1 Transport

| Action                | Shortcut                |
|-----------------------|-------------------------|
| Play / Stop           | `Space`                 |
| Stop                  | No separate default    |
| Record / Finish Recording | `R` (also `Ctrl+R`, numpad `*`) |
| Go to Absolute Start  | `1` / `Home` (seek to zero and reveal beginning) |
| Toggle Loop           | `L`                     |
| Toggle Metronome Enable | `K`                   |
| Start / Stop Click-Only Metronome | `Ctrl+Shift+Space` (macOS: `Cmd+Shift+Space`) |
| Set Loop to Selection | `Ctrl+L`                |
| Tap Tempo             | `T`                     |

### 16.2 File

| Action                | Shortcut          |
|-----------------------|-------------------|
| New Project           | `Ctrl+N`          |
| Open Project          | `Ctrl+O`          |
| Open (Safe Mode)      | `Ctrl+Shift+O`    |
| Save Project          | `Ctrl+S`          |
| Save As               | `Ctrl+Shift+S`    |
| Close Project         | `Ctrl+F4`         |
| Render / Export       | `Ctrl+Alt+R`      |
| Project Settings      | `Alt+Enter`       |
| Quit                  | `Ctrl+Q`          |

### 16.3 Edit

| Action                     | Shortcut          |
|----------------------------|--------------------|
| Undo                       | `Ctrl+Z`           |
| Redo                       | `Ctrl+Shift+Z`     |
| Cut                        | `Ctrl+X`           |
| Copy                       | `Ctrl+C`           |
| Paste                      | `Ctrl+V`           |
| Delete Selected            | `Delete`            |
| Select All Tracks          | `Ctrl+A`           |
| Select All Clips           | `Ctrl+Shift+A`     |
| Deselect All               | `Esc`              |
| Split at Cursor            | `S`                |
| Group Selected Clips       | `Ctrl+G`           |
| Ungroup Selected Clips     | `Ctrl+Shift+G`     |
| Toggle Clip Mute           | `U`                |
| Duplicate Selected Clips   | `Ctrl+D` (shared group offset) |
| Join Selected MIDI Clips   | `Ctrl+J` (OpenStudio Timeline scope; development) |
| Crossfade Selected Audio Clips | `Shift+X` (OpenStudio Timeline scope; development) |
| Nudge Left                 | `Left`             |
| Nudge Right                | `Right`            |
| Nudge Left (Fine)          | `Ctrl+Left`        |
| Nudge Right (Fine)         | `Ctrl+Right`       |

### 16.4 Tools

| Tool          | Shortcut |
|---------------|----------|
| Select Tool   | `V`      |
| Split Tool    | `B`      |
| Mute Tool     | `X`      |
| Smart Tool    | `Y`      |

Pitch Editor Select also uses `V`. The selected track's Record Arm command
uses `Ctrl+Shift+R` in track controls; Piano Roll Select Range uses the same
combination in its own editor scope. `R` is reserved for global Record.

### 16.5 Insert

| Action                     | Shortcut           |
|----------------------------|---------------------|
| New Audio Track            | `Ctrl+T`            |
| New MIDI Track             | `Ctrl+Shift+T`      |
| Quick Add Instrument Track | `Ctrl+Shift+I`      |
| Import Media File          | `Insert`            |
| Add Marker                 | `M`                 |
| Add Named Marker           | `Shift+M`           |
| Add Region from Selection  | `Shift+R`           |

### 16.6 View

| Action                          | Shortcut             |
|---------------------------------|----------------------|
| Toggle Mixer                    | `Ctrl+M`             |
| Toggle Virtual MIDI Keyboard    | `Alt+B`              |
| Toggle Undo History             | `Ctrl+Alt+Z`         |
| Clip Properties                 | `F2`                 |
| Help Reference                  | `F1`                 |
| Keyboard, Mouse & Trackpad      | Help menu            |
| Zoom to Time Selection          | `Ctrl+Shift+E`       |
| Zoom In                         | `+` / `=` / numpad `+` (also `Ctrl++`) |
| Zoom Out                        | `-` / numpad `-` (also `Ctrl+-`) |
| Zoom to Full Project            | `Ctrl+0`             |
| Save Screenset 1                | `Ctrl+Shift+1`       |
| Save Screenset 2                | `Ctrl+Shift+2`       |
| Save Screenset 3                | `Ctrl+Shift+3`       |
| Load Screenset 1                | `Ctrl+1`             |
| Load Screenset 2                | `Ctrl+2`             |
| Load Screenset 3                | `Ctrl+3`             |
| Command Palette                 | `Ctrl+Shift+P`       |

### 16.7 Navigation

| Action              | Shortcut     |
|---------------------|--------------|
| Next Transient      | `Tab`        |
| Previous Transient  | `Shift+Tab`  |

### 16.8 Options

| Action          | Shortcut  |
|-----------------|-----------|
| Preferences     | `Ctrl+,`  |
| Tap Tempo       | `T`       |

### 16.9 MIDI

| Action                     | Shortcut |
|----------------------------|----------|
| Quantize Notes Using Last Settings | `Q` |
| Transpose +1 Semitone      | (via menu/command palette) |
| Transpose -1 Semitone      | (via menu/command palette) |
| Transpose Octave Up (+12)  | (via menu/command palette) |
| Transpose Octave Down (-12)| (via menu/command palette) |
| Velocity +10%              | (via menu/command palette) |
| Velocity -10%              | (via menu/command palette) |
| Reverse MIDI Notes         | (via menu/command palette) |
| Invert MIDI Note Pitches   | (via menu/command palette) |
| Select All Notes           | `Ctrl+A` |

### 16.10 Mouse Shortcuts (OpenStudio Profile)

`Primary` means Ctrl on Windows/Linux and Command on macOS.

| Surface / action | OpenStudio mouse gesture |
|---|---|
| Vertical workspace scroll | Scroll |
| Timeline zoom | Primary+Scroll |
| Horizontal timeline scroll | Shift+Scroll |
| Resize track height | Alt/Option+Scroll |
| Zoom waveform height | Primary+Shift+Scroll |
| Move / copy clip | Drag / Primary+Drag |
| Slip-edit clip contents | Primary+Shift+Drag |
| Axis-lock clip move | Shift+Drag; locks to the first axis that crosses the threshold |
| Move clip without snap | Alt/Option+Drag |
| Resize / fine resize clip edge | Drag / Primary+Drag edge |
| Symmetric resize / stretch clip | Shift+Drag / Alt/Option+Drag edge |
| Seek on empty timeline | Click |
| Select range / extend selection | Primary+Click-drag / Shift+Click-drag |
| Create a razor edit | Alt/Option+Drag empty timeline |
| Select / toggle / range-select track | Click / Primary+Click / Shift+Click track header |
| Solo track | Alt/Option+Click track header |
| Move / fine-move automation point | Drag / Primary+Drag |
| Constrain automation point vertically / delete | Shift+Drag / Alt/Option+Click point |
| Adjust / fine-adjust fade handle | Drag / Primary+Drag |
| Symmetric fade / cycle fade shape | Shift+Drag / Alt/Option+Click handle |
| Seek from ruler | Click ruler |
| Set project/loop range | Plain horizontal drag or Primary+Drag ruler |
| Set/extend edit time selection / fit zoom range | Shift+Drag / Alt/Option+Drag ruler |
| Zoom time around drag start | Plain vertical ruler drag (up: out, down: in) |
| Context menu | Right-click |

---

## 17. Troubleshooting

### 17.1 No Audio Output

**Symptoms**: Playback shows "Playing" but no sound is heard.

**Solutions**:
1. Check **Audio Settings** (View > Audio Settings...) and verify the correct output device is selected.
2. Make sure your audio interface is powered on and connected.
3. Check that tracks are not muted and the master volume is up.
4. Verify no tracks are soloed that should not be (solo mutes all other tracks).
5. If using ASIO, ensure no other application is using the ASIO driver exclusively.

### 17.2 High Latency

**Symptoms**: Noticeable delay between playing and hearing sound.

**Solutions**:
1. Switch to **ASIO** drivers (lowest latency).
2. Reduce the **Buffer Size** in Audio Settings. Try 128 or 256 samples.
3. Close other audio applications that may be competing for the audio device.
4. If you hear crackling, increase the buffer size slightly until stable.

### 17.3 Audio Crackling or Glitches

**Symptoms**: Pops, clicks, or crackling during playback or recording.

**Solutions**:
1. Increase the **Buffer Size** in Audio Settings (try 512 or 1024 samples).
2. Freeze CPU-heavy tracks (right-click > Freeze Track).
3. Reduce the number of active plugins.
4. Close unnecessary background applications.
5. Check your audio interface drivers are up to date.

In the development checkout, NAM Rack's **Overload** warning can appear even
when its callback meter is low: processing may have skipped track work to
contain a missed deadline. Audio Settings distinguishes this from device-path
interruptions and callback overruns. Increase the buffer and retest the same
tracks; a low average CPU reading alone does not establish dropout-free audio.

### 17.4 Plugin Not Showing Up

**Symptoms**: A VST3 plugin you installed is not appearing in the plugin list.

**Solutions**:
1. Ensure the plugin is installed in a standard VST3 directory.
2. Open the FX Chain Panel and click **Scan** to rescan for plugins.
3. Verify the plugin is a supported 64-bit plugin. VST3 is the most mature path; CLAP/LV2 compatibility may vary by plugin and build.
4. Check that the plugin file is not corrupted.

### 17.5 Plugin Causing Crashes or Noise

**Symptoms**: A specific plugin causes OpenStudio to crash, hang, or produce unexpected noise.

**Solutions**:
1. Open the project in **Safe Mode** (`Ctrl+Shift+O`) to bypass all plugins on load.
2. Selectively enable plugins one at a time to identify the problematic one.
3. Some plugins require specific channel configurations. Check the plugin's documentation.
4. Update the plugin to its latest version.
5. Remove the plugin and re-add it to reset its state.

### 17.6 Missing Media Files

**Symptoms**: Project loads but some clips show as empty or display a missing file warning.

**Solutions**:
1. When prompted, use the Missing Media dialog to browse for the moved files.
2. If files were moved, point to their new location.
3. Use the Missing Media dialog or **File > Project Manager / Media Pool...**
   and its **Media** tab to check paths and review replacement candidates.
4. If original files are lost, re-record or re-import the audio.

### 17.7 Recording Issues

**Symptoms**: Record button is disabled, or recording produces empty clips.

**Solutions**:
1. Ensure at least one track is **armed for recording** (Record Arm button is active).
2. Check that the correct **Input Device** is selected in Audio Settings.
3. Verify the input channel assignment on the armed track's Track Header.
4. Confirm audio signal is reaching the track (check the activity meter on the Track Header).
5. Check **Record Safe** is not enabled on the track (prevents recording).

#### macOS microphone permission recovery

macOS uses the **Microphone** privacy permission for every audio input,
including built-in microphones and USB/Thunderbolt audio interfaces. A device
can appear in Audio Settings while its captured samples remain silent if access
was denied.

1. Quit OpenStudio.
2. Open **System Settings > Privacy & Security > Microphone** and enable
   OpenStudio.
3. Reopen OpenStudio, select the input device again, arm a track, and verify the
   input meter.

If OpenStudio is missing from that list or the stored decision appears stuck,
you can optionally reset permission for only the installed OpenStudio bundle:

```bash
bundle_id="$(defaults read /Applications/OpenStudio.app/Contents/Info CFBundleIdentifier)"
tccutil reset Microphone "$bundle_id"
```

If the app is installed elsewhere, adjust the path in the first command. Then
relaunch OpenStudio and choose **Allow** when macOS asks. Avoid the broader
`tccutil reset Microphone` command unless you intentionally want to reset
microphone permission for every application.

### 17.8 Project Won't Save

**Symptoms**: Save fails or project file appears empty.

**Solutions**:
1. Verify the target directory is writable.
2. Try **Save As** to a different location.
3. Check available disk space.
4. Ensure no antivirus software is blocking write access.

### 17.9 MIDI Controller Not Recognized

**Symptoms**: MIDI device does not appear in the input selector.

**Solutions**:
1. Ensure the MIDI controller is connected and powered on before launching OpenStudio.
2. Check that the MIDI driver is installed (if required by the device).
3. Restart OpenStudio after connecting the device.
4. Verify the device appears in Windows Device Manager under Sound, video, and game controllers.

### 17.10 Waveform Not Displaying

**Symptoms**: Audio clips appear as empty blocks without waveform visualization.

**Solutions**:
1. This may occur on first load as the peak cache is being built. Wait a moment.
2. OpenStudio uses `.ospeaks` sidecar files for waveform display. Legacy `.ospeaks` files are still supported and will be regenerated automatically if needed.
3. Ensure the referenced audio file exists and is readable.
4. Try zooming in or out to trigger a waveform refresh.

### 17.11 Render Produces Silence

**Unreleased support companion:** after closing OpenStudio, open
**OpenStudio Support** from the Windows Start menu, macOS Finder (install both apps
from the DMG), or Linux application menu/companion AppImage. Collect existing evidence or inspect
an audio/MIDI export, and use **Open output folder** to review the report. Choose
**Create reviewed ZIP** to prepare an attachment for support. No Python or terminal
is needed in packaged builds. Nothing is uploaded automatically.
Collection preserves plugin scan failure reasons while hiding private paths.
On Linux it finds localized and relocated diagnostic folders. If the recorder
saved a recovery record, Support can show the type of write, flush or seek
failure and the number of dropped samples. These records are read after the DAW
closes. Historical CPU or RAM pressure can still be unknown. Optional
fields accept the app executable, an existing OS crash report, and a developer's
matching symbol archive. Incident debug IDs remain separate from the currently
installed build; later settings cannot establish conditions at an earlier glitch.
Ordinary builds omit ARA callback logging and periodic hang monitoring. Crash
capture and final-Quit protection remain; a running-session freeze does not
automatically start Support or a timed hang dump.
Close the support window before reopening the DAW. This adds no work to normal
recording, playback or exports; the explicitly opened tool uses CPU, RAM and disk.
Dumps are optional and unredacted. See [Offline support and export inspection](offline-support.md)
for platform launch instructions, source-tool setup, comparisons and limits. A valid file or
matching duration alone does not prove that every track was rendered.

Ordinary 0.1.09 candidate builds do not collect callback timing profiles. Timing
readouts may therefore be unavailable rather than zero. Existing device, plugin
and recording failure information can still help, but a later support bundle
cannot reconstruct unmeasured CPU scheduling or RAM pressure at a past glitch.

**Symptoms**: Rendered file is silent or contains only silence.

**Solutions**:
1. Verify the render time range covers the section where clips exist. Check the Start and End times in the Render dialog.
2. Ensure the Source is set correctly (Master mix for full mix, specific tracks for stems).
3. Check that tracks are not muted and clips are not muted.
4. Verify the project plays back correctly before rendering.
5. Try rendering with "Entire project" bounds to confirm the issue.

### 17.12 High CPU Usage

**Symptoms**: CPU usage is consistently high, causing performance issues.

**Solutions**:
1. **Freeze tracks** with heavy plugins (right-click > Freeze Track).
2. Increase the audio buffer size.
3. Remove or bypass plugins you are not actively using.
4. Reduce the number of simultaneous tracks.
5. Close the Mixer Panel, Spectrum Analyzer, and Loudness Meter when not needed (they use CPU for real-time display).

### 17.13 Keyboard Shortcuts Not Working

**Symptoms**: Keyboard shortcuts do not trigger their expected actions.

**Solutions**:
1. Ensure the main OpenStudio window has focus (click on the timeline or a panel).
2. If a text input field is focused (e.g., renaming a track), keyboard shortcuts are temporarily disabled. Press `Esc` to defocus.
3. Open **Help > Keyboard, Mouse & Trackpad**. `F1` opens the separate Help Reference,
   not the active key map.
4. Confirm the selected keyboard profile, the current platform override, and
   whether the action is intentionally unassigned.
5. Check the action's scope. Timeline, Piano Roll, Pitch Editor, Mixer,
   automation, browser, plug-in, track-control, and modal bindings run only in
   their matching context.
6. If a custom profile is active, choose **Inherit** for one target or reset the
   profile to compare against its built-in base map.

---

## 18. AI Music and Assisted Audio

OpenStudio includes AI-assisted workflows that live inside the normal DAW session. The small Basic Pitch model is bundled, with audio-to-MIDI inference enabled in current ONNX-enabled Windows/Linux releases. Generation and stem workflows use optional AI Tools runtimes and large model assets installed on demand.

### 18.1 AI Tools Setup

In the development checkout after `b553971`, choose **AI** at the top right
to open **AI Tools Setup**. Setup buttons in the editor open this same window
with the relevant model selected. Opening it leaves your project in place.
Review the model, terms and storage requirements, then confirm the download.
If you close setup during installation, click **AI** again to return to the
active installer. Opening setup from an editor still selects the model that
editor needs. Once the model is ready, close setup and resume the task.

| What you want to do | Where to look in AI Tools Setup |
|---|---|
| Separate drums, bass and guitar | **Stem separation → BS-RoFormer SW → Install BS-RoFormer SW** |
| Generate music | **Music generation** for ACE-Step, ACE Music V1 Flash, Stable Audio or MiniMax |
| Separate acoustic and electric guitar, or choose other instrument groups | **Stem separation → DeFormer** |
| Turn lyrics and a style into a song | **Music generation → YuE2** |
| Rewrite a line, translate it, or draft lyrics and music prompts | **Language → Qwen4** |
| Record a voice reference or use a stock voice | **Speech & voices** for Stock voices, Qwen3-TTS, IndicF5, BanglaBox or VoiceDesign |
| Transcribe or time words | **Language** for Whisper in English or the shared Spanish and German model |
| Translate dialogue | **Language** for OPUS from English to Spanish or M2M100 for other supported languages |

Check **This computer** before downloading. Each model explains what it needs,
which hardware OpenStudio detected and what may be slow. **GPU unverified**
means OpenStudio could not confirm a graphics device. CPU processing still
works for many tools. Available memory can change as other apps run.

When Flash composes a song, the percentage refers to the current stage.
A rising token count means Flash is still writing the music. Audio rendering
and the first playable preview can come later.

DeFormer, YuE2 and Qwen4 are optional downloads. Open the model
card in setup, review the terms and confirm the download. **YuE2 and DeFormer
are for noncommercial use only** under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
For commercial use, obtain separate permission from the rights holder.

Use **Verify and repair** on a model card if you change graphics drivers or
need to repair a damaged installation. OpenStudio prepares a separate copy
of the runtime and switches to it after verification. If you cancel before
that switch, the previous installation remains selected. Keep enough free
space for both runtimes. Some external drives also need space for a second
copy of the weights during repair.

- **DeFormer**. Select a clip, choose **Separate Stems**, switch to DeFormer,
  select the instruments and click **Separate and add tracks**. Solo the new
  tracks to avoid hearing the original mix twice. Undo removes the group.
  Try a short clip first. Even a few seconds can take minutes on CPU.
  If you installed the CPU version on a Linux machine with AMD gfx1151,
  choose **Verify and repair DeFormer** in setup to install and test ROCm 7.2.
- **YuE2**. On an AI track, open **AI Generation** and choose **YuE2 · Songs**.
  Describe a style and optionally enter lyrics. Leave **Processing device** on
  **Automatic** or select **CPU** if graphics memory runs out. CPU generation
  can take longer. **Score and seed** lets you supply your own
  ABC notation or change how the melody is planned. Choose **Generate song**,
  preview it and add the result at the playhead.
  If you previously installed YuE2 on Linux with a Radeon 8060S, open
  **AI Tools Setup → Music generation → YuE2** and choose **Verify and
  repair YuE2** to install and test ROCm 7.2. Leave **Processing device** on
  **Automatic**. When you see **AMD ROCm · CPU decoding**, the GPU generated
  the music and the CPU turned it into stereo audio. The whole job uses CPU
  if the GPU test fails or GPU memory is low at startup.
- **Qwen4**. Open **View → Dialogue & Dubbing → Speakers & translation**.
  Select a saved original line and expand **Rewrite or translate this line with
  Qwen4**. Choose your task, then **Generate Qwen4 draft**. Edit and review
  the text, then choose **Use rewrite**
  and **Save cue** or **Create translated alternative**. In YuE2, you can review
  a draft and choose **Use lyrics** or **Use style**. Generating text does not
  synthesize a voice or replace your saved recording.

VoiceDesign, Whisper, OPUS and M2M100 share the Qwen3-TTS environment. If
prompted, choose **Set up Qwen3-TTS**, complete that installation, then select
the original model again. Each additional model needs its own approval.
See [local AI setup](local-ai-setup.md) for storage guidance.

- The installer prepares optional local runtime assets instead of making the base DAW download huge.
- Installation can be cancelled, reset, or retried from the setup modal.
- Development checkout: Windows and Linux prepare a separate runtime candidate and select it only after validation. A failed setup leaves the previous runtime selected. Windows stem setup prefers CUDA on NVIDIA hardware and uses the CPU recipe when CUDA is unavailable; the current RoFormer model cannot execute on DirectML.
- The downloadable managed macOS AI runtime requires Apple Silicon and macOS 14 or later because of its bundled numerical-library wheels. The base app targets macOS 12 or later; the managed AI archive is not qualified for macOS 12/13.
- Generated audio is imported back into the project as normal clips/tracks.
- Development checkout: **Release idle AI memory** unloads a retained generation worker. Active generation, separation and setup must finish or be cancelled first. The next generation reloads its model.
- After a Windows or Linux app update, the first ordinary launch offers to check installed stem tools. **Open DAW** skips the offer for this version. **Check and repair** starts maintenance before opening the DAW. If another OpenStudio session is using the runtime, it can keep recording and the repair request is saved for a later launch.
- To revisit repair, select **AI Tools Setup → Maintenance and diagnostics → Repair Stem Separation** while stopped. Save your projects, close all OpenStudio windows, then reopen OpenStudio. Choose **Check and repair** to replace an incompatible runtime, **Rebuild** to retry or rebuild a compatible installation, or **Open DAW** to skip the request. The optional compiler also runs its setup in a maintenance session.
- The maintenance window opens before audio devices. Other OpenStudio sessions must close before it can check or install anything, and a new recording session can open once its workers exit. Downloaded models and the CPU-only setup preference are kept. Failed validation leaves the previous runtime selected. The regular DAW does not schedule maintenance on its status timer.

**Audio generation runtime update on Windows (development)**

Open **AI Tools Setup**, select **Stable Audio 3 Medium** or **MiniMax Music 3**
and choose **Original**. If you have the earlier shared runtime, choose
**Update audio generation runtime** to install the new packages for both models.
Allow several GB for a second environment. The previous runtime stays selected
until the new one passes validation. The update keeps your models and projects
and needs no Hugging Face token. Save any takes you want to keep because the
same seed can sound different after the update.

**Audio generation setup on Mac (development)**

MiniMax Music 3 and Stable Audio 3 Medium share one audio runtime for their
Original versions. New installations require Apple Silicon and macOS 14 or
later. OpenStudio checks existing environments first and downloads its own
Python only when you confirm setup. You can leave your Mac's Python unchanged.

For a local MiniMax or Stable Audio snapshot, use ordinary component folders.
The importer follows links to individual weight files and copies their data.
It rejects nested folder links to avoid copying unrelated folders or looping
back into the model library. Check the snapshot layout before trying again.

Check **Hardware check** in the generation window before starting a song.
On supported Apple Metal systems, Stable Audio uses the original BF16 weights
when all four components support that format. Automatic can keep the model on
Metal between takes or move one component at a time when memory is tight.
The hardware estimate assumes a cold start. A warm worker rechecks what it
can reuse. The separate ACE-Step runtime can stream the reviewed XL Turbo
Original weights from the model volume. Keep that volume connected. Repeated
reads can slow generation. Both models completed a 195-second worker test on
a 16 GiB Mac mini. Available memory also depends on the other apps running.

MiniMax Music 3 Original currently
needs about **46.7 GiB of available unified memory** on Metal, even for a
five-second song. A shorter song cannot make those weights fit. If the
hardware check shows this shortage, choose Stable Audio for instrumental
generation or run MiniMax on a machine with enough memory. Reinstalling the
runtime will not increase available memory.

If setup previously stopped at **Installing Hugging Face downloader** with
Python 3.9.6, update OpenStudio and click **AI** in the toolbar. In **AI Tools
Setup**, select the affected model and wait for the runtime check.

- If model files are missing, review the model terms and choose **Retry setup**.
  A fresh installation shows **Download and Set Up**.
- If the model files are present, choose **Repair audio generation runtime**.
  This keeps your model files and projects in place and needs no access token.
  The repaired runtime serves both models.

Keep the app open until verification finishes. You do not need **Reset AI Tools**
or **Repair Stem Separation** for this error. Stable Audio model downloads still
require separate Hugging Face approval.

In **AI Tools Setup**, choose **Install BS-RoFormer SW** for BS-RoFormer SW or **Install ACE-Step** for ACE-Step Original. Each installation includes the selected model. For Stable Audio 3 Medium or MiniMax Music 3, select the model, review and accept its license, then choose **Download and Set Up**. OpenStudio downloads the required files from Hugging Face into managed storage. Stable Audio is converted automatically to Diffusers format; MiniMax downloads its Diffusers components without the duplicate legacy weights. Allow extra disk space and time for downloads and Stable Audio conversion.

On Apple silicon, **Install ACE-Step** checks for macOS 14 or later and at
least 16 GiB of unified memory. Choose **Original**. The installer checks
Metal support in the Python runtime before downloading the model.

In **Estimated Windows SSD space**, check the model and runtime destinations
separately. Each path shows the last known free space. Two paths on one drive
share the same free space. Use **Recheck local AI** to refresh. The download
assumes a fresh install and excludes shared runtime dependencies. Suggested
free space includes temporary setup files and cached weights. Actual space
needed depends on the files already present.

**Storage location.** For Stable Audio and MiniMax, **Import Local Model**
copies the selected files into managed storage. Windows uses
`%LOCALAPPDATA%/OpenStudio` for runtimes and most models. ACE-Step uses a
separate cache under your home folder. In the development checkout,
[ACE Music V1 Flash](#182-ai-tracks) has its own **Choose folder** button
for installation on a drive you select.

**Generation execution (development checkout):** AI Tools Setup offers a local
setting for the selected model, separate from **Model version**. **Automatic —
standard precision** keeps the normal inference precision and plans placement
from available memory. The qualified Windows RTX 4080 controls also offer
**Lower memory — temporary disk** for ACE-Step and **Lower GPU memory — FP8
storage** for Stable Audio. FP8 keeps selected transformer weights at reduced
storage precision and uses normal BF16 computation; original model files remain
available. Audition each output.
For the reviewed Linux Radeon 8060S (`gfx1151`) setup, ACE-Step also offers
**Faster startup — qualified AMD**. It changes convolution selection while
retaining standard precision. Hardware check verifies the exact runtime and
cached model snapshot before loading; the recipe currently requires resident
placement. Generated audio can differ. The paired previews passed listening
review, which does not establish quality for every output. Other hardware keeps
Automatic until qualified.
The choice applies to the next request, is not stored in projects, and does not
change the separately saved INT8 execution policy. Hardware check uses the same
local choice.

For the qualified Windows RTX 4080 setup, Stable Audio Original also offers
**Prepare optional compilation**. This installs a separate compiler runtime,
checks its dependencies, and validates two real generations before enabling
**Compile repeated blocks — optional setup**. Allow 20 GiB of free space and
keep OpenStudio open. **Repair compiler setup** stages and validates a replacement;
failed setup retains the previous selection and standard runtime. The first
compiled generation takes longer; repeated requests can be faster. The exact
paired preview passed listening review, which does not establish quality for
every result. Compilation keeps standard computation precision. See
[November qualification](ai-optimization-qualification-2026-11-06.md).

**Automatic memory management (development):** ACE-Step, Stable Audio and
MiniMax keep the selected model, precision and song settings while choosing
where to keep model weights. Stable Audio switches between keeping the model
on the GPU and moving components between RAM and GPU. ACE-Step also supports
layer offloading and the qualified temporary-disk path. MiniMax checks song
length and lyrics before loading; when RAM is limited it loads in stages and
uses temporary disk storage, keeping as many language-model layers on the GPU
as the available budget permits. The remaining layers still compute on the GPU.
Original MiniMax can need about 22 GiB of temporary disk space. Offloading can
be very slow. A larger song or lyrics budget triggers another memory check;
insufficient stage memory produces an error instead of silently reducing
precision or changing the song. Hardware-check estimates remain advisory and
can include an already cached model's memory. See the qualification report for
the configurations actually tested.

**Model versions (development checkout).** For ACE-Step, Stable Audio and MiniMax, choose **Original** or **INT8** in **Model version**. The suggestion above the selector explains when INT8 may help. AI Tools Setup lists both versions for these models, with separate installed status. Choose INT8 and **Download and Prepare INT8** to install it; select that same version in the generation dialog. The choice is saved with the AI track, supports undo/redo, and is retained when changing workflows within the same model.

INT8 currently requires an NVIDIA CUDA GPU. ACE-Step and Stable Audio quantize the diffusion transformer; MiniMax quantizes its language model, including the output projection. Other audio components keep their normal inference precision. Setup reuses installed original weights when possible, otherwise downloads the official original weights and prepares a separate serialized INT8 copy once. **The initial download is not smaller.** An already prepared OpenStudio INT8 folder can also be imported. Original and INT8 installations coexist; generation stays offline and does not silently fall back to Original if INT8 fails.

INT8 can change audio quality. MiniMax can still take minutes per song on a 16 GB GPU. Other GPUs and CPU-only systems should use Original. See [local quantization test evidence](ai-quantization-2026-09-16.md) for hardware limits.

**MiniMax INT8 startup (development checkout).** On compatible NVIDIA GPUs, setup prepares the audio transformer at the BF16 precision used during generation. The worker reads compatible saved weights directly. Earlier compatible INT8 copies can still run with audio weights converted at load time. Other layouts can require about 15 GiB of temporary disk cache. Check the message under **Hardware check**.

**Original model startup (development checkout).** On Windows with a compatible NVIDIA GPU and standard optimization, ACE-Step XL Turbo and Stable Audio 3 Medium can read their existing BF16 files directly. MiniMax Music 3 Original keeps its original files and can use an extra 4.86 GB prepared copy of its audio transformer for staged loading. Setup skips preparation when less than 8 GiB is free. An older installation without this copy can still use standard loading. Transfers can dominate generation time when the model does not fit in GPU memory.

With prepared MiniMax Music 3 Original weights and a compatible Windows CUDA 12.8 runtime, **lossless BF16 packing** in the progress display means the worker stores language-model weights more compactly in memory. It verifies each packed matrix against the original before use. **BF16 matrix staging** means it can instead move individual matrices at full precision. The number of resident blocks depends on available GPU memory when generation starts. Both paths use Original weights and require no extra download.

When **Preload Original after the hardware check** or **Preload INT8 after the hardware check** is on, a successful check can start loading the selected model while you edit the song. The worker checks placement again for your actual request. Preloading uses local memory and produces no audio. **Release after** sets an idle limit of 2, 10 or 30 minutes for the next load or generation. The default is 2 minutes. Low memory can cause earlier release. Use **Release idle AI memory** to free the worker immediately. These preferences stay on this device.

Stable Audio requires access approval on its Hugging Face model page, including acceptance of the Stability AI and Gemma terms. Enter a read token from the approved account in setup, or leave it blank to use an existing Hugging Face login or `HF_TOKEN`. The token entered in the app is used only for that setup and is not saved. The app's license checkbox does not grant access to a gated repository. MiniMax's public download does not require a token.

**Setup progress:** the panel above the model list stays visible while you scroll or select another tool. It shows the active model, current step and elapsed time. Hugging Face model setup checks the full download size first, then shows **Downloaded**, **Remaining**, **Download size**, and the percentage. Downloaded bytes include completed cache files, with the reused amount shown separately. Dependency installation, conversion and validation show an active indicator when no byte total is available. Use **Show details** or **Open Install Log** for diagnostics. Closing the panel lets setup continue; keep OpenStudio running and reopen it with the **AI** button. **Cancel Setup** stops the job.

**Import Local Model** remains available for existing downloads. A failed or cancelled setup leaves the previous installed model in place. Retrying a download reuses completed Hugging Face cache files. Generation uses the installed model locally; it does not upload your audio to Hugging Face.

**Stem model download recovery (development checkout):** setup retries empty
checkpoint or configuration files and rejects empty or truncated downloads.
Healthy cached files remain available. If the install log reports a directory
where a model file should be, move that directory out of the reported model path
and retry setup; OpenStudio preserves it instead of deleting it automatically.
These checks establish file/download completeness, not model quality or a
checksum guarantee for every existing cache file.


**Linux qualification status (2026-10-01 development checkout):** installed
Basic Pitch conversion passes on Ubuntu 22.04, 24.04 and 26.04 in the local
candidate. Setup navigation and download-time reporting have also been corrected.
The separate Linux CPU runtime 0.0.14 is published with Python 3.11.15; the app
fixes remain unpublished. Native ACE-Step generation/import/undo/redo passes on
the Ubuntu 26.04 Radeon 8060S host using ROCm and shared GPU memory. This does not
qualify NVIDIA INT8, every model, other GPU/OS combinations or subjective quality.
See [the dated Ubuntu AI report](ai-ubuntu-qualification-2026-10-01.md).

**Integrated PR 26 qualification (2026-10-07):** fresh CPU runtime/stem-model
setup, real download cancellation/retry, six-stem inference and native ROCm
generation/import/undo/redo passed on the recorded Linux candidates. Native
seven-track save/open/resave also passed. See the
[integration report](linux-pr26-qualification.md) for exact artifacts, source,
remaining platform/model checks and the limits of these results. This remains
an unpublished application candidate.

### 18.2 AI Tracks

AI tracks generate audio from a description and optional musical direction.

| Workflow | Description |
|----------|-------------|
| **Text to Music** | Generates a fresh music clip using ACE-Step from style/arrangement prompt, optional lyrics, BPM, duration, time signature, language, key/scale, seed, and generation controls. |
| **Instrumental** | Uses ACE Music V1 Flash to create a song without lyrics in the development checkout. |
| **Lyrics + Style** | Uses ACE-Step, MiniMax Music 3 or the development Flash integration with lyrics and a musical prompt. |
| **Song Sections** | Uses MiniMax Music 3 with separate verse, chorus, bridge, vocal-direction, and arrangement fields. |
| **Text to Audio** | Generates audio from a prompt using Stable Audio 3 Medium when that runtime/model is installed. |

Create an AI track from the Insert menu, the command palette, or the `Ctrl+Alt+T` shortcut if it is still bound to its default.

#### ACE Music V1 Flash · development checkout

ACE-Step 1.5 XL Turbo remains the default. **ACE Music V1 Flash** is an optional
song generator powered by [ACE Music](https://acemusic.ai). The unreleased
Windows integration was tested with the official 0.3.0 service. Flash offers
two AI track workflows. Use ACE-Step or Stable Audio for clip variations,
inpainting and continuation.

**Set up Flash**

Managed setup looks for a compatible NVIDIA GPU on x64 Windows or Linux,
AMD ROCm on x64 Linux, or an Apple silicon Mac. ACE Music checks the device
before downloading the model. See the [tested configuration and results](ace-music-flash.md).

On Linux with a single Radeon 8060S (gfx1151), the GPU shares system memory.
OpenStudio checks how much memory the GPU can use and runs a short calculation
with ROCm 7.2. A small dedicated video memory reading alone won't block setup.
Flash creates the music on the GPU and uses the CPU for the final conversion
to stereo audio. Allow several minutes for startup, even for a short clip.
If free memory is low, close other GPU jobs and retry. Longer songs can need
more memory than the initial check.

1. Open **AI Tools Setup** and select **ACE Music V1 Flash**. Review the
   [Community License and Acceptable Use Policy](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)
   and confirm acceptance on this device. This choice stays in your local
   profile. On x64 Windows, setup can download a private Python connector
   (13 MB) if no suitable OpenStudio AI runtime is available. On other
   systems, if prompted, install the OpenStudio AI runtime or Python 3.10
   or later and click **Recheck**.
2. Check **Flash storage**. Use **Choose folder** to select an existing
   `ACE-Music` folder or the parent folder where OpenStudio should create it.
   For a fresh install, allow 25 GB free. On Linux with AMD ROCm, allow
   34 GB, or 39 GB on gfx1151. Leave extra room for songs. The estimates
   include temporary setup files.
3. Choose **Install and start**. Setup checks the GPU, prepares the official
   runtime and verifies the model files. If OpenStudio finds a compatible
   copy, choose **Use existing installation** to verify and reuse it.
   Keep OpenStudio open. First startup can take several minutes. If you
   choose **Cancel setup**, **Retry setup** will check the completed files
   and reuse valid ones. If startup fails, use **Verify and repair** when
   offered.

**Already running the separate app?** Skip steps 2 and 3.
Select V1 Flash in [ACE Music](https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest)
on the same computer, keep it open and choose
**Recheck** in OpenStudio. If another song is active, let it finish first.
OpenStudio checks again while the model loads and leaves that app running
when you close the DAW.

**Make a song**

1. Choose **Insert → New AI Track**, then **Open AI generation parameters**
   on the track header. Set **Model** to **ACE Music V1 Flash**. Choose
   **Instrumental** and describe the sound, or choose **Lyrics + Style** and
   add lyrics. The section buttons insert headings at the caret. For Hindi,
   select **Hindi** under **Vocal language**. If words sound unclear, try the
   same lines in Latin letters, such as “nadee ke us paar”, with Hindi still
   selected. If Flash skips a section, try **Compose a score before rendering**
   under **Melody & chords**. A short take can contain only the intro.
   Ask for vocals on the first beat or allow more time.
2. Set **Length** to 1–600 seconds and leave **Seed** blank for a fresh take.
   Under **Generate for**, keep the cursor or target a time selection or
   section. You can use the arrangement's musical context or set tempo, key
   and meter yourself. The description, lyrics and arrangement guidance share
   a 4,075-character limit.
3. Optionally expand **Melody & chords**. Ask Flash to compose a score first,
   or paste **ABC notation** with a `K:` key header and at least one complete
   bar ending in `|`. A supplied score sets tempo, key and meter.
   **Transpose score** shifts it by up to 12 semitones in either direction.
4. Click **Generate**. OpenStudio starts the installed service automatically
   if needed. To load the model in advance, choose **Start Flash**.
   When **Preview opening** appears, audition the first few seconds while
   rendering continues. Short jobs can finish before the preview is ready.
   **Cancel** requests a stop. The editor waits up to two minutes for
   confirmation while ACE Music finishes its current step. If the stop
   cannot be confirmed, check the song in ACE Music before submitting
   another request. Only a completed take enters the timeline.

The finished WAV is 48 kHz stereo. **Length** is a target. For example, a
35-second request produced 34.32 seconds in a December 16 Windows test.
OpenStudio uses the actual audio length at the captured cursor, limits placement
to a selected range and places overlapping material on an alternative track.
Use **Alternatives & history** to audition the complete result. Undo and Redo
apply to the insertion.

**Free GPU memory.** In **AI Tools Setup**, use **Stop Flash** when the
service is idle. OpenStudio stops the service it started after ten idle
minutes, before loading another music model or when you close OpenStudio.

**Local files.** ACE Music retains the description, lyrics, score, audio and
any partial song in its own library. For managed setup, look in
`ACE-Music/songs`. Undo leaves that library intact. Keep project files,
recovery data and local logs private too. They can contain generation
settings or song text.

### 18.3 Clip AI Workflows

Right-click an audio clip and open **AI Generation** for source-conditioned
workflows using ACE-Step or Stable Audio 3. MiniMax Music 3 and Flash offer
song generation on AI tracks.

| Workflow | Description |
|----------|-------------|
| **Create Variation** | Generates a related version of the selected clip while preserving source identity according to the source/variation controls. |
| **Inpaint Selection** | Regenerates the time selection that overlaps the clip while matching the surrounding audio. Create a time selection first. |
| **Continue Clip** | Generates a continuation tail from the selected clip using the prompt and tail-length/source controls. |

### 18.4 Stem Separation

Stem separation splits a source clip into component tracks for remixing, cleanup, practice, or arrangement work:

- Vocals
- Drums
- Bass
- Guitar
- Piano
- Other

In the November 12 development checkout, completed stems are retained in project
history for preview and explicit insertion. Open **View > Stem Results &
History…** or the Command Palette without selecting an audio clip to browse
saved requests. Closing the separation dialog keeps an owned job running.

**Preview source interval** and each stem preview use the captured trim offset
and duration. Audition is isolated and does not loudness-match or synchronize a
multi-stem mix. **Insert selected stems** creates aligned editable clips on new
tracks, retains clip gain/fades/envelopes, and mutes only the source clip. Other
clips on its track remain audible. Source/stems share editing groups; remaining
stems can be inserted later. New tracks do not copy source track FX or routing.

Choose an earlier set under **Destination** to replace selected stems while
retaining its track/clip IDs, mixer settings, FX and clip controls. Edited or
mismatched destinations are rejected. Each complete set is one native-confirmed
Undo step; the dialog's **Undo stem edit / Redo stem edit** cannot undo unrelated
project commands. Failed publication rolls back earlier steps and retains results.

Save the project to retain its requests and results. Interrupted jobs reopen
without automatically inserting or restarting. **Recheck request/worker** can
reconnect to the exact native job; **Restart separation** starts again using
saved options. Cancellation waits for native confirmation, with uncertain
ownership retained after a lost reply. **Recover stem history** and the work
recovery dialog restore supported project-scoped journals, including completed
file sets. Portable collection includes uninserted results and source files.
**Remove request (keep files)** is undoable and does not delete audio. See the
[stem workflow guide](stem-workflow.md) for bounds and qualification limits.

**Development changes (not yet released):** In **Separate Stems**, choose
**Automatic (use GPU when available)** or **CPU only** under **Processing device**.
CPU only also disables accelerated model execution when a GPU is installed.
The pinned BS-RoFormer model runs on CPU when only DirectML acceleration is
available: that DirectML runtime aborts on the model's complex STFT operations.
The progress panel explains this automatic fallback. CUDA and ROCm retain their
accelerated paths when available.
In the development build, BS-RoFormer SW can separate mono or stereo PCM
WAV recordings without FFmpeg. If a compressed file fails to open, try a
PCM WAV copy. Other formats may need the FFmpeg runtime.

Enable **Process in 30-second sections to reduce memory use** for long recordings
that use too much host memory. This keeps the model on the selected device;
it does not offload model layers, and results may differ at section boundaries.
Automatic processing selects rolling output buffers when RAM is limited and
the reviewed Windows/Linux runtime, model, source metadata and temporary disk
budget are supported. Enable **Use rolling output buffers** to request that
path explicitly. It preserves the model's window boundaries; its temporary
disk use grows with recording length. Other automatic configurations retain
30-second sections. If measured free GPU memory cannot hold the model
and its activation reserve, processing selects CPU and explains the reason.
Short final sections and silent sections retain their duration.
Development section processing splits and joins supported source formats at exact
sample positions, including tails shorter than one millisecond. **Processing
details** shows the selected device and memory-policy reason. If a worker reports
a GPU out-of-memory error in Automatic mode, OpenStudio retires that worker and
retries once on CPU with bounded output memory. Other errors keep their diagnostics;
they do not trigger repeated retries. Cancellation and unreadable or incomplete
output do not add stem tracks. A complete import remains one undoable action.
Imported stem clips keep the selected source clip's trim offset, timeline start
and length. Undo removes only the group created by that separation, including
when another group has the same display name.

On Linux AMD systems, **AMD performance → Faster when qualified (FP16)** requests
the opt-in gfx1151/ROCm 7.2 FP16/AOTriton recipe. Its exact runtime, architecture,
checkpoint and configuration must match; other configurations keep standard
precision and explain why. Standard precision remains the default. These are
development controls, not released-platform or universal quality promises.
See [November qualification](ai-optimization-qualification-2026-11-06.md).

If separation fails, the dialog shows the worker's error or its exit code
and last reported phase. Re-run with **CPU only** to help isolate a
GPU-specific failure. Full worker logs and periodic memory measurements are
available only in an explicitly launched qualification run.

### 18.5 Audio to MIDI

The audio-to-MIDI workflow uses Basic Pitch / ONNX plumbing where available to extract MIDI note data from audio. Use it when you want to turn a recorded or imported performance into MIDI material for editing, layering, or replacement.

**Development correction:** Basic Pitch uses fixed inference windows and named
model outputs. Invalid input or inference failures report an error; no-note
results do not create empty MIDI tracks. Installed conversion, undo/redo and
saved MIDI reopening pass for the synthetic test on Ubuntu 22.04/24.04/26.04.
These changes are not yet in a public application release. Transcription accuracy
on arbitrary music still needs musical evaluation.

### 18.6 Model Controls, Progress, and Memory

Choose the model before the workflow; available workflows and controls depend
on that model. ACE-Step has dedicated musical and diffusion controls. MiniMax
uses a music description and tagged lyrics or **Song Sections**, a seed, and
diffusion steps per chunk. Its **Maximum length (seconds)** caps generation;
the song can finish earlier, and longer requests need more time and memory.
Stable Audio 3 Medium exposes a sound description, duration, seed, and steps;
the current distilled workflow uses fixed guidance rather than editable CFG,
negative-prompt, or LoRA controls.

Generation shows the current stage and elapsed time. Sampling progress uses
reported denoising steps or MiniMax audio frames; loading, preparation, and
decoding can remain indeterminate. A stage percentage is not an estimate of
the entire job's remaining time. Closing and reopening a generation panel
preserves its active job while the app remains running; use cancellation to
stop a request.

The current checkout's **Hardware check** estimates available memory for the
request. Refresh after closing other applications; an unavailable or favorable
estimate does not guarantee success. The worker makes the final decision.
Supported workers adapt model placement/offloading to memory availability and
release idle model caches after about two minutes by default. Offloading can trade speed
for memory and does not make every model practical on every GPU or CPU.
These mechanisms do not establish audio quality or hardware qualification.

### 18.7 AI Alternatives, Takes and History (development)

Open **File / View > AI Alternatives & History…**, use the palette, or choose
**Alternatives & history** in a generation dialog. Requests retain their resolved
seed, parameters, source/destination identities and reported runtime details.
Completed audio is retained before automatic insertion; failed imports,
cancellations and interrupted attempts remain discoverable.

Name, annotate, favorite and search candidates. Assign two results to A/B and
audition them through the existing preview output, with shared level, Stop and
seek. Each starts at the beginning; comparison does not synchronize files or
match loudness. Closing, loading another project or recording stops audition.

**Insert candidate at cursor** reuses audio on a new or chosen audio/AI track.
**Add to selected clip's takes** keeps active audio and attaches an alternate
bounded to that clip's length, without stretching. **Resume original placement**
requires the unchanged source/destination and avoids an already visible import.
Native insertion, Undo and Redo now await acceptance. Use **Undo AI edit / Redo
AI edit** inside the window, or close it for ordinary project-history shortcuts;
text fields keep text editing. Removing a record is undoable and keeps its file.

**Generate again — same seed** and **Generate a new-seed alternative** retain the
previous candidate and create separate attempts. Same-seed replay requires a
known seed; rerunning requires the original project/source and a supported
workflow. Seeds and reported runtime information do not guarantee identical
audio across hardware, model versions or execution choices.

Project save/reopen retains history and marks unfinished jobs interrupted.
**Recover journal entries** merges native request evidence for this project,
including acknowledged and cancelled attempts, while excluding another live
instance. Explicit successful saves can retire candidate recovery reminders
without deleting history. Project Manager includes candidate-only audio and
request sources in media collection, relinking and archives. History is bounded
to 1,000 records; the bounded journal scan reports truncation.

The [workflow and recovery details](ai-history.md) describe supported operations
and limits. Real model inference, hardware, native-window and listening acceptance
remain deferred for this extension.

---

### 18.8 Arrangement-aware generation (development)

AI track generation adds **Generate for**: cursor, edit time selection or a named
timeline section. **Use arrangement tempo, meter, key and chords** captures the
target's tempo map, Composition key/chords, meter, sections and length as model
guidance. ACE receives supported musical fields; Stable Audio and MiniMax receive
prompt context. Context guides the model; exact key/chord adherence and tempo
changes are not guaranteed. Unsupported ACE combinations and oversized ranges
are explained before submission.

Targets freeze when you generate. Selection/cursor movement does not retarget a
running job. Source edits, changed musical context or a moved/deleted target
section invalidate the appropriate request. History and recovery retain its
captured boundaries. Track settings support project recall and Undo.

Inpaint now inserts only the selected part of the generated file on an alternative
track, keeping the full original source intact. Variation remains a bounded
alternative; continuation begins at the captured clip end. Overlapping track or
continuation output uses a separate track. Compare or mute alternatives before
playback. Placement trims to the target end, keeps early output short and never
stretches or adds silent padding. All insertion paths await native acceptance and
support Undo/Redo. Render or glue source speed/reverse/pitch edits first; source
conditioning uses the file window before track FX. See the
[scope, model limits and recovery rules](arrangement-generation.md).

---

### 18.9 Predictable local AI setup (development)

**Local AI readiness** in setup and generation dialogs separates the selected
model/version's device, runtime and file status. **Recheck local AI** refreshes it;
an unavailable status read keeps the last known state and explains that running
setup may still be active. Opening setup and progress preserves Original/INT8
selection. Completion is checked for the requested model, and an open setup
window remains open until **Continue** or **Close**.

**Cancel Setup** waits for confirmation. **Retry selected setup** rechecks cached
files after failure/cancellation and retains a local import folder while the
window stays open. Reopening requires choosing it and accepting the license again.
Read tokens are cleared after accepted setup starts. **Maintenance and
diagnostics** contains memory release, installer details, stem repair and the
existing full reset; use **Open Install Log** for reported diagnostics.

Memory estimates remain advisory. A shortfall report explains options and offers
**Release idle AI memory**, followed by a new request check. Generation errors
explain whether to recheck setup, reduce the request, create a fresh request from
changed arrangement context, or reuse retained audio through history. Failed
history attempts can open **Set up request model** for their saved version.
See [workflow and limits](local-ai-setup.md). Real download/model/device/listening
acceptance remains deferred; readiness does not establish output quality.

---

### 18.10 Optional Local Assistant (development)

Open **View > Local Assistant…** or use the palette. Enable it explicitly and
choose **Check local models**. Install/start Ollama and a local GGUF text model
separately; this feature does not download models. It connects only to
127.0.0.1:11434 and rejects advertised remote/cloud models.

Select 1–8 tracks with at most 16 clips total, then **Capture selected tracks**.
Review the shown context before sending it. Only names, track types/colors,
item times, tempo/meter and cursor/edit range are sent; media-path fields,
audio, plugins, project notes and lyrics are excluded. Enter a request and
**Generate proposal**.

This initial scope renames tracks/clips, colors tracks and their clips, and adds
named markers/sections. Review every proposed change before **Apply reviewed
changes**. Stale or locked targets are rejected. Changes use existing commands
as one Undo/Redo batch. The window's **Undo assistant edit / Redo assistant edit**
buttons cannot undo unrelated workspace edits.

Closing leaves planning running; reopen to cancel or review. Uncertain requests
require **Recheck owned request**. The last ten local recovery receipts are scoped
to their project; **Restore proposal** revalidates rather than applying anything.
**Reuse request** requires fresh context and explicit generation. The external
service controls actual resources; CPU/context/output/unload limits are requested.
Real model/device/native-window acceptance remains deferred. See
[setup, contract and limits](local-assistant.md).

---

## Appendix A: Project File Location

OpenStudio project files (`.osproj`) are saved to the location you choose when saving. Recorded audio files are stored in a subdirectory alongside the project file.

## Appendix B: Audio Format Support

**Import formats**: WAV, AIFF, FLAC, MP3, OGG Vorbis, MIDI, and linked video import where FFmpeg and FFprobe are available (development; see the Video & Export workflow below). The checksum-pinned Windows runtime bundles both tools. macOS/Linux require system media tools on `PATH`.

**Export formats**: WAV, AIFF, FLAC, MP3, OGG Vorbis, MIDI, DDP, and bounded linked-video MP4/Matroska delivery (development; codec limits below). OGG encoding uses the built-in Vorbis codec. MP3 and final FFmpeg conversions require the bundled Windows executable or a system `ffmpeg` on macOS/Linux.

**Plugin formats**: VST3 is the stable primary path. CLAP and LV2 code paths are present where available. Experimental 32-bit bridging controls are not part of the stable plugin-hosting path.

## Appendix C: Supported Audio Interfaces

OpenStudio supports any audio interface that provides:
- ASIO drivers (recommended for professional use)
- WASAPI drivers (built into Windows)
- DirectSound drivers (legacy support)

ASIO is strongly recommended for recording and low-latency monitoring.

---

## Appendix D: Signal Flow

Understanding OpenStudio's signal flow helps with troubleshooting and advanced mixing:

```text
Audio Input (Device Channel)
    |
    v
[Input FX Chain]  -- Applied pre-fader
    |
    v
[Track Volume Fader]  -- Controlled by automation in Read mode
    |
    v
[Track Pan]  -- Equal-power panning (cos/sin law)
    |
    v
[Track FX Chain]  -- Insert effects applied post-fader
    |                \
    v                 \---> [Send] ---> Bus Track ---> [Bus FX] ---> Master
    |
    v
[Track Output]
    |
    v
[Master Bus]
    |
    v
[Master FX Chain]
    |
    v
[Master Volume & Pan]
    |
    v
Audio Output (Device)
```

Key points:
- Input FX are applied before the track fader, so they are not affected by fader automation.
- Track FX are applied after the fader.
- Sends can be pre-fader (level independent of track fader) or post-fader (follows the fader).
- Automation can control volume, pan, and plugin parameters at any point in the chain.
- The master bus receives the sum of all track outputs and send bus outputs.

## Appendix E: File Formats and Technical Specifications

### Peak Cache Files (.ospeaks)

OpenStudio generates `.ospeaks` sidecar files alongside audio files for efficient waveform display:

- These files cache multi-resolution peak data at 4 mipmap levels (64, 256, 1024, 4096 samples per peak).
- They are automatically generated on first load and regenerated if the source audio changes.
- Deleting `.ospeaks` files is safe; they will be regenerated automatically.
- Peak cache files are typically much smaller than their source audio files.

### Sample Rate Handling

- By default, import keeps each source file at its original sample rate. A 48 kHz file in a
  44.1 kHz session is read using its own rate and converted during playback; the
  original file is not rewritten to 44.1 kHz. Changing sample rate alone should
  preserve duration and pitch, but it does not promise bit-identical samples.
- Cubic interpolation is used for real-time sample rate conversion during playback.
- Offline rendering supports the selected target sample rate.
- **Create [project rate] kHz Project-Rate Copy** in an audio clip's context menu
  prepares a cached, band-limited 32-bit float WAV at the current project rate.
  The original file remains available; the clip keeps its position, source offset,
  musical duration, gain, fades and pitch-original source. A completed source
  replacement is one Undo step, and Redo reuses the prepared file.
- Muted clips can also be converted without becoming audible. Unmuting uses the
  converted file; Undo/Redo restores the selected source while retaining mute.
  Tempo detection and explicit source audition also work on muted clips without
  changing the timeline mute state.
- **File > Project Settings > Audio import sample rate** chooses between keeping
  source rates and creating high-quality project-rate copies for new imports.
  Existing projects and new projects default to keeping source files. The import
  and any prepared copy share one Undo step. Cancelled or unavailable optional
  conversion imports the original instead and reports that choice.
- Conversion progress offers Cancel while preparation is running. Once the atomic
  source replacement begins, it finishes before the progress entry closes. The
  former inactive Resample Quality dropdown is no longer shown; source-copy
  conversion and the selected render output rate are separate controls.

### Audio Thread Safety

OpenStudio uses the following audio-thread safety patterns:
- Non-blocking locks on the audio thread (try-lock pattern) reduce the risk of callback stalls.
- Pre-allocated audio buffers avoid heap allocations during audio processing.
- Pre-loaded audio file readers prevent disk I/O on the audio thread.
- Atomic operations for parameter updates (volume, pan) avoid mutex contention.

## Appendix F: Tips and Best Practices

### Recording

1. Always set your buffer size before recording. Lower buffers reduce monitoring latency but increase CPU load.
2. Record at the native sample rate of your audio interface for best quality.
3. Leave headroom when setting input levels. Aim for peaks around -12 to -6 dB.
4. Use auto-backup to protect against data loss during long recording sessions.

### Mixing

1. Start mixing with all faders at unity (0 dB) and bring down the loudest elements first.
2. Use bus tracks for grouping related instruments (drums, guitars, vocals).
3. Save mixer snapshots before making major changes so you can compare.
4. Use the Loudness Meter to ensure your mix targets the correct loudness standard (e.g., -14 LUFS for streaming).

### Performance

1. Freeze tracks with heavy plugins when you are done editing them.
2. Close panels you are not using (Spectrum Analyzer, Loudness Meter, Phase Correlation).
3. Use ASIO drivers for the best audio performance.
4. If your project has many tracks, consider increasing the buffer size to 512 or 1024 samples.

### Organization

1. Name tracks descriptively as you add them. Renaming later is easy, but naming from the start saves time.
2. Use track colors to visually group related instruments.
3. Use folder tracks to organize large sessions (e.g., a "Drums" folder containing kick, snare, toms, overheads).
4. Add markers at song sections (intro, verse, chorus) for quick navigation.
5. Use regions to define render boundaries for individual sections.

### Scripting

1. Use Lua scripts to automate repetitive tasks (e.g., adding the same FX chain to every vocal track).
2. The `openstudio.print()` function is useful for debugging scripts.
3. Scripts can access all track, transport, FX, and automation functions.
4. Save commonly used scripts as files for reuse across projects.

---

## Appendix G: Glossary

| Term                | Definition                                                                |
|---------------------|---------------------------------------------------------------------------|
| **ASIO**            | Audio Stream Input/Output. A low-latency audio driver protocol.          |
| **Automation**      | Time-varying parameter changes recorded or drawn on the timeline.         |
| **Buffer Size**     | Number of audio samples processed per callback. Lower = less latency.    |
| **Bus**             | A track that receives audio from sends, used for submixing or FX returns.|
| **CC**              | MIDI Continuous Controller. Messages for parameters like mod wheel, sustain. |
| **Clip**            | A block of audio or MIDI data placed on the timeline.                     |
| **Comping**         | Assembling the best parts from multiple recording takes.                  |
| **Crossfade**       | A smooth transition between two overlapping clips.                        |
| **DAW**             | Digital Audio Workstation. Software for recording, editing, and mixing.   |
| **dB (Decibel)**    | Unit of measurement for audio level.                                      |
| **dBFS**            | Decibels relative to full scale. 0 dBFS is the maximum digital level.    |
| **Dither**          | Low-level noise added when reducing bit depth to mask quantization.       |
| **Fade In/Out**     | Gradual volume increase at clip start / decrease at clip end.             |
| **Fader**           | Volume control slider in the mixer.                                       |
| **Freeze**          | Render a track's FX chain to audio to save CPU.                          |
| **Grid**            | Visual and snap alignment points on the timeline.                         |
| **Input Monitoring**| Hearing the live input signal through the track's processing chain.       |
| **Latency**         | Delay between input and output, primarily determined by buffer size.      |
| **Loop**            | Repeating playback of a specific time range.                              |
| **LUFS**            | Loudness Units Full Scale. Standardized loudness measurement.             |
| **MIDI**            | Musical Instrument Digital Interface. Protocol for note/control data.     |
| **Normalize**       | Adjusting audio level so the peak reaches a target (usually 0 dBFS).     |
| **Nudge**           | Moving a clip by a small, precise amount.                                |
| **Offline Render**  | Bouncing/exporting audio faster than real-time.                          |
| **Pan**             | Stereo positioning of a signal between left and right.                    |
| **Peak Cache**      | Pre-computed waveform data stored in `.ospeaks` files.                    |
| **Playhead**        | The vertical line indicating the current position in time.                |
| **Punch In/Out**    | Recording only within a specific time range.                              |
| **Quantize**        | Aligning MIDI notes or clips to the grid.                                |
| **Razor Edit**      | Selecting a time range on specific tracks for precise editing.            |
| **Region**          | A named time range on the timeline.                                       |
| **Render**          | Exporting the project (or portions) to an audio file.                     |
| **Ripple Edit**     | Automatic shifting of subsequent clips when content is inserted/removed.  |
| **Sample Rate**     | Number of audio samples per second (e.g., 44100 Hz, 48000 Hz).          |
| **Screenset**       | A saved window layout configuration.                                      |
| **Send**            | A signal routing from a track to a bus, used for effects returns.        |
| **Slip Edit**       | Moving audio content within a clip without moving the clip itself.        |
| **SMPTE**           | Society of Motion Picture and Television Engineers. Timecode format.      |
| **Snap**            | Automatic alignment of clips and edits to grid positions.                |
| **Solo**            | Isolating one or more tracks by muting all others.                        |
| **Stem**            | An individual track or group of tracks rendered as a separate file.       |
| **Take**            | One recording pass. Multiple takes can be stored and comped.              |
| **TCP**             | Track Control Panel. The area showing track headers on the left.         |
| **Tempo Map**       | A series of tempo changes over time (variable BPM).                      |
| **Transient**       | A sharp, short-lived peak in an audio signal (e.g., drum hit).           |
| **VCA**             | Voltage Controlled Amplifier. A fader that controls linked track volumes.|
| **VST3**            | Virtual Studio Technology 3. A plugin format for audio effects and instruments. |
| **WASAPI**          | Windows Audio Session API. Windows built-in audio driver system.          |

---

*OpenStudio -- User Manual*
*For the latest documentation and updates, refer to the project repository.*

## In-app updates

This section describes the current implementation. The signed-download and
macOS/Linux automatic-replacement changes are not in the published v0.1.01
application. Existing users need a release containing the new updater first;
see [migration and qualification](updater-security-and-migration.md).

### Microsoft Store installations

Store MSIX installations retain the in-app check, download, progress, cancellation
and save-before-install interface. Package identity selects Microsoft's Store
APIs; they never launch the direct EXE updater. Each new version must be submitted
to Partner Center. Microsoft may request confirmation and close the app during
installation. OpenStudio's automatic-check preference does not change Windows'
own Store automatic-update settings. See [Store qualification](release-runbook.md#microsoft-store-distribution)
for the implementation, tests and outstanding Store-flight upgrade check.

### Direct-download installations

Debug development builds do not check for, download, or launch release installers.
The update panel identifies the running development version and explains that the
checkout must be rebuilt. A separately installed app does not change the version
of a running development executable.

Release builds offer an update only when its numeric version is strictly newer
than the running application. Leading zeroes are equivalent (`0.1.01` equals
`0.1.1`); stale same/older offers are rejected again before download and install.

Release builds check for updates shortly after startup and periodically while the app is
open, skipping scheduled checks during playback or recording. Successful checks
are normally limited to once per 24 hours. An available update appears in a
non-blocking banner. **Help > Check for Updates** opens the update panel and
checks immediately. The panel also lets users disable automatic checks.

Users choose when to download and install. Downloads run in the background with
progress and cancellation. The updater verifies Ed25519-signed release metadata,
checks architecture and minimum OS/glibc requirements, and requires HTTPS, the
declared size, and a matching SHA-256 checksum. It verifies the staged package
again before installation. Invalid downloads are rejected. Manifest signatures
authenticate the update offer; they do not replace platform code signing or
notarization.

Before installation, playback and recording must stop. Modified projects must
save successfully; cancelling the save postpones installation. If the project
changes while saving or preparing the installer, installation is also postponed.
Cancelling normal app shutdown cancels the pending replacement.

The November 13 development checkout also postpones installation while a project
is loading, FX recovery or native Undo/Redo is pending, or project restoration
is incomplete. Finish or resolve that work and retry; the verified download is
retained. Staged-update metadata uses checked atomic writes. These safeguards
do not qualify an installed upgrade or replace the platform acceptance checks.

| Platform | Final installation step |
| --- | --- |
| Windows | Opens the installer and requests normal app shutdown. Follow the installer and reopen OpenStudio. The installer is explicitly prevented from force-closing the app. |
| macOS | **Install update & restart** prepares the verified DMG, replaces an eligible user-owned app bundle after shutdown, and relaunches through macOS. Protected/root-owned installations require manual replacement. |
| Linux | **Install update & restart** replaces an eligible user-owned type-2 AppImage after shutdown and relaunches it. Package-manager or protected installations require their normal manual update path. |

Downloads are staged under the user's OpenStudio application-data `updates`
directory. A completed staged download and its signed offer persist across
restart. The app checks them again before restoring **ready to install**, even
when automatic network checks are off. A partial download is not a ready update.
The automatic-check preference is saved in the embedded browser's local storage.

### macOS/Linux safeguards and recovery

The helper prepares the replacement before closing the app, verifies the package
and installed application again, and requires normal save-aware shutdown and
exclusive access to the installation. It refuses unsafe links/permissions,
insufficient disk space, unsupported filesystems, root execution, and concurrent
installers. Use a trusted user-owned location, such as `~/Applications` on macOS;
do not change system-directory permissions to force an update.

The previous application is retained beside the installation in a private
`.OpenStudio-update-<transaction-id>` directory. The restarted app must confirm
that its main interface is ready. An early exit triggers verified rollback and
relaunch of the previous version. If the process stays alive but confirmation
does not arrive within two minutes, both versions are retained; the helper
does not kill a potentially active session. Interrupted transactions retain
recovery information and do not trigger a blind rollback on the next launch.
The update panel reports transaction status, package and backup paths. Retained
files consume disk space; remove them manually only after confirming the new
version works and no recovery is needed. Project files are not replaced by the
installer.

**Mac first launch and updates**

Verify the SHA-256 checksum against the official release. Drag both apps into
the same Applications folder and eject the DMG. Open the installed OpenStudio.
On a build without notarization, macOS may be unable to verify the developer.
If you trust the verified download, choose **Done** and go to
**System Settings > Privacy & Security**. Scroll to Security, select
**Open Anyway** beside OpenStudio, then confirm **Open**. On Monterey use
**System Preferences > Security & Privacy > General**.
Stop if the checksum differs or macOS reports
malware or damage. See [Apple's guidance](https://support.apple.com/en-us/102445).

After quitting OpenStudio, the optional Support app may need its own approval.
It contains its own diagnostics. The in-app updater replaces OpenStudio only.
To update Support, copy it from the matching version's DMG.
Microphone, folder and external drive access are separate decisions for the app
named in the prompt. A new version may require approval again. The updater
preserves quarantine and normal macOS security checks.
Use the manual package path if replacement is refused. Native helper fixtures
have passed on Linux and both Mac architectures, but real downloaded packages,
Gatekeeper, AppImage/FUSE, and old-to-new project upgrades still require release
qualification.

**Upgrading from v0.1.01:** metadata corrections cannot change the installed
updater code. For the first macOS upgrade, quit the old app and install the new
DMG manually. For Linux, make the downloaded AppImage executable (file manager
permissions or `chmod +x` on that exact file), quit the old app, replace it, and
launch the new one. Preserve projects and user settings. Subsequent releases
can use the new flow once it is included in the installed application.

## File formats and upgrade compatibility

Current projects use `.osproj`; rack preset exports use `.ospreset`, themes use
`.ostheme`, and waveform caches use `.ospeaks`. Scripted effects use standard
`.jsfx` files and the Lua application API uses `openstudio.*`.

Older product identifiers and file formats are unsupported by the current loader.
Renaming a file or folder does not convert its serialized processor state. Back up
projects, recordings and presets before updating; retain the older application if
you still need to open unconverted sessions. A maintainer's one-time conversion of
individual NAM presets does not establish automatic project/preset migration for
other installations. Model and cabinet IR files must remain available separately.
Waveform caches can be regenerated from the original audio.


## Pitch session recall and restoration (12 November 2026 development)

Committed graphical pitch edits are saved with each clip when you save the
project. Reopening recalls notes and committed scale/snap settings immediately;
refreshing the source contour preserves accepted edits. Unfinished drags are
excluded. If rendering was interrupted or failed, use **Reapply saved pitch
edits**; analysis failures offer **Retry pitch analysis**.

**Restore original audio** returns to the pre-correction source and original trim
offset. It removes the clip's saved pitch edits in one project Undo step. Undo
brings back its previous corrected file and notes. Missing media leaves history
in place with an error. A/B now auditions the actual original/corrected sources;
it does not loudness-match them. Return to A before editing notes.

Moving a clip keeps its relative edits. Changed trims, source windows or takes
require undoing the source change or restoring original audio. Render/glue
reversed, stretched or transposed clips before graphical editing. Valid session
identities follow media relinking and collection. Same-path external file
overwrites are not content-hashed. Correction remains monophonic and pitch-only;
polyphonic resynthesis, formant editing and dedicated denoise/de-click/de-clip
repair are not added. See [Pitch editing and restoration](pitch-editing.md) for
save limits, recovery and qualification scope. User audition remains deferred.
The [bounded polyphonic research](polyphonic-pitch-research.md) is a separate
offline experiment and ends with no production promotion; it adds no chord-editing
mode to this app. Detection/Audio to MIDI does not imply polyphonic audio correction.

## Development workflows (September 29, 2026)

These working-tree additions follow app commit `52cbd7c`; they are not a released
or fully platform-qualified feature set.

- **Active audio status:** at the right of the File/Edit menu row, `48 kHz · 16 spl` reports the
  running device's accepted rate and buffer. Pending dialog edits do not alter
  this display. Click it to open Audio Settings. A stopped/missing device shows
  Audio unavailable.
- **USB/webcam microphones:** on Windows select WASAPI and its Input Device;
  on macOS select the microphone through CoreAudio and grant microphone access.
  Select the matching mono input on an audio track, arm it, then record. An
  Audient ASIO driver exposes Audient inputs, not an unrelated USB microphone.
  Combining an unrelated WASAPI input with an ASIO output is not supported by a
  single selected backend. macOS device aggregation is configured in Audio MIDI
  Setup. Test the actual input/output pair; enumeration is not a recording test.
- **Timed practice:** expand **Practice timer** in Metronome Settings and choose Countdown (seconds) or
  Stopwatch, then Start timer. The timer uses project BPM, supports Pause/Resume
  and Reset, and remains visible in the transport when the dialog closes. A
  countdown stops the practice click when time expires. Play/Record interrupts
  timed practice; the timer never stops a recording. Device loss also interrupts
  it. Timing is driven by processed audio samples, not browser timers.
- **Metronome sounds:** expand **Click sounds** to select Electronic (original),
  Woodblock, 808-style cowbell or Mechanical tick independently for Regular and
  Accent. Use **Choose file...** for a custom WAV, AIFF, FLAC or Ogg; selecting
  Electronic (original) restores the original tone. The first 2 seconds of a
  custom file are inspected; the strongest channel's sharp attack is aligned,
  peak-matched and faded to at most 100 ms. Unusable samples are rejected while
  keeping the previous choice. Prepared copies are stored locally and converted
  to the active device rate; include these files when transferring projects.
  Highlighted beat buttons use the accent sound; beat 1 is always accented.
- **Menus:** dropdowns and submenus are capped at 80% of the viewport height
  and scroll internally. Windows app-owned native title bars use a consistent
  dark appearance; operating-system high-contrast colours remain available.
- **Solo Safe:** right-click a track's Solo button, use the track context menu,
  or the Toggle Solo Safe on Selected Tracks action. The slashed Solo indicator
  marks safety. A safe track remains eligible to play when other tracks are
  soloed; it does not activate solo by itself, and explicit Mute still wins.
  It is saved with the project and supports Undo/Redo. For a bus/return to stay
  audible, enable Solo Safe on that bus/return too; this does not unmute upstream
  source tracks. Master render follows these flags; isolated stems retain their
  existing isolation policy.
- **Native windows:** main, mixer, detached MIDI, graphical pitch and built-in plugin editors use
  OS title bars and normal move/resize/minimize/maximize controls. Startup layout
  refreshes do not change their outer bounds. Detached windows retain the monitor
  containing their saved bounds, constrained to its work area.
- **Detached pitch editing:** choose **Detach** in the graphical pitch editor.
  **Focus** brings its native window forward; **Dock** returns it to the main
  window. Closing the native window hides the editor and retains committed edits
  for reopening the same clip. Notes, selection, analysis, history and pitch zoom
  survive docking. Pitch zoom/scroll are independent of the arrangement. Each
  committed gesture shares the project's Undo/Redo; unfinished drags are cancelled
  when the view loses focus or closes. Only one graphical pitch session is open
  at a time. Changing the source clip invalidates its edit session.
- **Interrupted pitch view:** a detached view that stops responding returns to
  the main editor. Loss of the main session's heartbeat stops transient audition
  and retains accepted notes in a local recovery checkpoint. After reopening the
  matching saved project/source clip and completing analysis, **Recover pitch
  edits from interrupted session** restores those notes as an undoable edit.
  Recovery checks the original file's size/modification time and clip region;
  it does not recreate unsaved projects or the old process's entire undo history.
- **Microphone interruption:** if the audio device stops during a take, the
  app stops recording and finalizes the available audio. Check the input device
  and channel selection before starting a new take; recording does not silently
  continue through a replacement device.

Platform and hardware qualification is recorded in the
[detached pitch and desktop qualification notes](testing.md#desktop-and-recording-acceptance).
Injected Windows input and browser scaling tests do not establish macOS/Linux,

mixed-monitor DPI, sustained microphone capture or subjective audio quality.


<a id="21-production-tools-development"></a>

## 21. Project editors (development)

**November 13 review:** AAF and Production Tools retain request-specific results
for the last 16 completed native tasks until app exit. Recheck an uncertain task
before repeating it. MusicXML rejects invalid fractional meter/channel fields;
locking the project while a score is being prepared prevents its insertion.
Launcher capture now waits for native arrangement audio acceptance before
discarding the captured performance; a failed insertion restores previous clips
and retains capture for retry. Low-latency playback prepares pitch audition
outside the audio callback and bounds source-rate conversion scratch. These are
development changes; real-interface and listening acceptance remain separate.

**View** and Command Palette expose **Dialogue & Dubbing…**, **Speech & Voices…**, **Project Versions &
Review…**, **Score Exchange…** and **Video & Export…**. Editor headers name
the selected task; the generic Production Tools caption is retired. **Undo / Redo** operate on a
matching edit at the top of history; close for ordinary project-history shortcuts.

**November 17 interface review:** dialogue cues and the selected script sit side
by side on desktop and stack at smaller widths. Selection survives switching editors.
**Help** contains detailed guidance. Timing, takes, subtitles and preparation are
named disclosures; installed speech and voice-reference generation are separate
choices. Video & Export puts picture first, then clip editing/export options.
Linked video timeline clips show cached start/end source frames, respecting trim and
crop. Narrow clips show the frames that fit; when both ends are off-screen a
representative frame appears after scrolling settles. Zooming reuses cached endpoints.
No continuous filmstrip mode is added. See [scope](video-dubbing-plan.md#november-17-interface-and-timeline-review).

- **Missing audio when reopening.** Available tracks still play if a source WAV is offline. Dismissing Missing Media retains the missing-file inventory. An export that needs the file stops before writing the mix. Restoring the WAV at its saved path lets the next synchronization recover it. You can export an unaffected stem separately.

- **Switch cues on a narrow screen.** Selecting a cue collapses the list. Use **Choose cue** in Dialogue or **Choose or edit cue** in Speech to reopen it. On wider screens the cue list stays beside the editor while you scroll. The selected script stays with the cue as you move between the editors.
- **Find cues that need attention.** Use **Dialogue status filter** to find lines missing a voice, needing translation review or generation, ready for take review, too long for their slot, or out of date on the timeline. Combine the filter with a search for dialogue text, character or language. A line can match several filters.
- **Direct a line in a scene.** Choose **Speech & Voices → Dub to picture → Direct line**. Start with a mood and edit the direction. **Save direction** stores a project note for the actor. Anyone receiving the project can read it. Stock and cloned speech do not speak this note. For Hindi, Bengali or another cloned voice, save permitted performances of the same actor under different names. Select one in **Voice library** and choose **This line** on an unlocked line. **Use for character** sets a default. **Clear line override** restores the default for future takes. Listen for missing words and check the timing against picture. [Direct one line](speech-synthesis.md#direct-one-line-against-picture)
- **Original-voice cue takes.** For short scripts in the ten supported languages, choose **Design a new voice** inside **Direct line**. The speaker can change with the direction. Choose **Generate preview**, play it, confirm review and **Keep as take**. This saves the acting note and a separate performance together. Existing approval and timeline audio stay in place. The detailed editor under **••• → Timed lyrics & speech history → Voice reference → Design an original voice** also offers setup, protected references and preview management.

- **Dialogue delivery.** Choose a caption language in the dialogue SRT exporter or **Video & Export**. Choose additional sidecar languages or lyrics separately. **Target-language dub** renders the approved placements and an optional dedicated audio bed. Camera dialogue stays on the original track. **Original**, **Dub only** and **Full mix** audition up to 60 seconds of the selected range. Review missing lines before export or explicitly choose a partial preview. Use direct audio tracks feeding the master for this mode.
- **Draft cues from picture.** In **Dialogue & Dubbing**, open **Draft cues from picture** and choose an imported picture with source audio. Set the start and end in timeline seconds (0.25 seconds to five minutes per pass). Choose English, Spanish or German and use **Check transcription model** to check local setup. Choose **Isolated left and right microphones** when each channel holds a different speaker. Their lines can overlap. **Mixed soundtrack** leaves the speaker field empty for assignment by ear.
- **Review before importing.** After transcription, select a draft line to correct its text, times and speaker. Use **Show line start**, **Show line end** or **Play line with picture** to check the cut against the arrangement. **Split at playhead** divides the text approximately at the playhead position. Adjacent lines with the same speaker and input channel can be merged. **Import reviewed cues** adds the reviewed lines and any new speakers together. Undo removes the entire import. You can leave the editor or visit another open project tab and return to the same line, text, speaker and timing. Import the draft to save these cues in the project file. Closing a project with unimported draft lines asks whether to discard them.
- **Recover a reading that will not fit.** From the timing result, choose **Rewrite cue text**. After editing, **Save and return to generation** takes you back to the voice controls. For a different performance of the same text, use **Change stock delivery** or **Choose another voice reference**. **Extend cue and retain reading** keeps an overlong reading and moves the cue end in one Undo step. Review the take before replacing its timeline placement.
- **Keyboard review.** Tab to **Jump to speech generation** or **Jump to retained takes** and press Enter. After generating a reading, use the focused preview control to audition it. From placement, **Return to generation controls** lets you change delivery or generate another reading. Your configured Undo and Redo shortcuts operate on editor changes. A focused text field keeps its normal text-editing shortcuts.
- **Casting and revisions.** A translation retains its speaker and the source text and timing you reviewed. **Review and select for delivery** chooses one translation for a speaker's line and language. Editing the source flags dependent translations. Character voices can be assigned by language or overridden for one line. **Import dialogue CSV** previews speaker names, time in seconds, and optional target text before a single undoable import.
- **Check the voice before generating.** The voice selector shows the voice source and **Ready** or the next requirement. Open it to choose an available voice for the language or complete setup.
- **Use one saved voice in English and Hindi.** In **Narrate**, choose English and Qwen3-TTS. When adding a permitted voice, you can supply and verify the exact English words in the excerpt. Create the English take, add another paragraph and choose Hindi. Check that the same name appears with IndicF5. Enter the Hindi script yourself. Use **Review words** to listen and load the transcript, or **Add words** to provide the required text. See [using one voice in English and Hindi](speech-synthesis.md#use-one-permitted-voice-in-english-and-hindi) for model and version requirements.
- **Compare dialogue takes.** Check the duration beside each reading. **Approved** shows the chosen take and **On timeline** shows the placed take. If these differ, review the replacement against picture before confirming it. **Approve & next** stays in the selected language. A reading made with earlier text, a different speaker or another language must match the current line before approval.
- **Narrate a script.** Choose **Insert > Text to Speech…** or **View > Speech & Voices…**. You can also choose **Turn text into a voiceover** in Getting Started. Search Help Reference for “TTS” to open Narrate or “subtitles” to open Dub to picture. In **Narrate**, type or paste your script. A blank line starts a new paragraph. Choose a language and a voice. **Generate speech** creates a take and previews it when the transport is idle. Use **Play preview** to hear the saved file again. Select **Insert at playhead** to place it on a new or existing audio track. **Play in mix** auditions the placed clip through the timeline with track effects. **View timeline** reveals the selected clip. Undo removes the clip and any track created with it. Redo restores the same take.
- **Try a stock voice without recording.** These speech changes are in development after `b553971` and have not shipped. On Windows, Mac or Linux, open **AI Tools Setup → Stock voices → Offline stock voices**. The optional eSpeak NG pack needs 64-bit Python 3.10 or later and 64 MiB free. Use **Choose stock voice folder** to select a drive, confirm the approximately 10 MB download from PyPI and select **Install stock voices**. In **Voice library**, pick Studio A or Studio B for the script language. Generate and listen offline. Projects retain earlier Microsoft voice IDs and existing takes. To make a new reading, select a current stock voice and update the character assignment if needed.
- **Set up Qwen3-TTS for your voice.** In **Narrate**, choose English and **Qwen3-TTS**, then open **AI Tools Setup**. To use an external drive, choose **Install to…** before downloading. Check the destination, approve the download and choose **Set up local cloning**. Keep that drive connected. See [platform requirements and recording tips](speech-synthesis.md#experimental-local-voice-cloning).
- **Use a sentence already on a track.** After Qwen3-TTS setup, you can use an existing recording without exporting or re-importing it.

  1. Select one WAV clip with a clear spoken sentence and no music or other voices. Optionally make a 3–15 second time selection around the sentence inside the clip.
  2. Open **View > Speech & Voices…** and choose **Add my voice** in **Narrate**. OpenStudio preselects **Timeline selection** for a usable clip. As a shortcut, right-click the clip and choose **Use as voice reference…**.
  3. Check the track name and choose **Play preview**. Adjust the start and duration to keep 3–15 seconds with the whole sentence. You hear the original recording before track effects. The clip stays unchanged.
  4. Choose **Review excerpt**. For English, type the exact words you heard in **Reference words** and confirm you checked them, or leave the field blank to use audio alone.
  5. Choose **Continue to save**, name the voice, choose **My own voice**, describe the **Allowed use** and confirm permission. For another speaker, provide evidence of their permission. Choose **Save voice**.
  6. In **Narrate**, select the saved voice and type a new sentence, such as “Welcome to the second scene.” Choose **Generate speech** and listen.
  7. Set the playhead where the new line should start. Choose **New audio track** and **Insert at playhead**. Mute the original track with **M** so you hear only the new reading when you play that section.

- **If Qwen3-TTS stops before the end of a line.** In the candidate after
  `b553971`, voice cloning tries once more only when it reaches the generation
  limit without an end-of-speech signal. Both attempts use the same words,
  voice and 250-token limit. The second attempt changes the sampling seed
  from 42 to 43 and lowers the sampling temperature. If neither attempt finishes, OpenStudio saves no partial
  take. Split the line into shorter sentences and try again. Listen to the
  finished take to check that every word is there.

- **If Timeline selection is missing**, select just one original WAV clip recorded at 8–48 kHz. Clear any time selection that leaves under three seconds inside the clip. You can also choose **Microphone** or **Import WAV** in **Add my voice**. **Voice library** lets you audition, rename, replace or delete the saved reference. The recording guides new readings without training a personal model.
- **Compare and correct.** Play an existing take to hear it again. **New take** keeps the earlier reading. Select a letter to compare takes and use **Match levels** for preview only. **Reproduce** reuses a compatible Indian take’s seed. To guarantee the exact audio, replay the saved take. Lock a finished paragraph to protect it. **Generate drafts** skips locked and previously generated paragraphs. **Generate drafts & listen** starts playing as the paragraphs finish. **Generate missing or changed** skips unchanged or locked readings. **Play script** follows generated readings in order.
- **Check spoken numbers and initials.** Use **Pronunciation** to keep the visible text and try a different reading on one line. For Bengali, try **আটটা পঁয়তাল্লিশ** for **৮:৪৫**. For USB, try **ইউ এস বি** in Bengali or **यू एस बी** in Hindi. Check **Spoken as**, generate a new take and listen through the next pause and the final word. Pay special attention to a short **না** or **नहीं**.
- **Repair a sentence.** Use **Flag for review** to mark a position on a take. With the original voice selected, choose **Replace a sentence** on a plain-text paragraph with several sentences. Select the sentence, mark and audition the exact interval, then confirm it. Choose **Generate sentence**, compare the complete paragraph and choose **Use new paragraph**. Undo restores the earlier version. Regenerate the full paragraph if it uses pronunciation overrides.
- **Dub to picture.** Use **View > Dialogue & Dubbing…**, or switch from Narrate. Use **+ Line** at the playhead or **Import or edit cues** for timed dialogue, recording and translation. Select an existing line to inspect its speaker, source, target words and available time. The cue lane shows overlaps and measured overruns after generation. Shorten the text, extend the line or use **Fit to cue** when available. **Approve & next** reviews a line without inserting audio. Insert an approved line at its cue time or insert an entirely approved language scene on a new track.
- **Replace and deliver.** Choose **Reopen line**, make a **New take**, listen and approve it. Choose **Replace on timeline** and **Confirm replacement**. Undo restores the earlier placement. To export only the approved language, choose **Export**, expand **Export video**, select the language under **Audio delivery** and leave the bed set to **Dub only**. Enable **Include timed cues as SRT sidecar** for a separate subtitle file. Select the destination and use **Export video package**.
- **More speech tools.** The **•••** menu opens timed lyrics and speech history, advanced dialogue, video export, project versions and score exchange. **Voice workspace** returns to the simple editor. Use these advanced editors for the detailed workflows below.
- **Translation and delivery.** Open **Reviewed translation alternative** and select a model. Choose **Translation setup in AI Tools** to open the compact English-to-Spanish pack (114 MiB) or M2M100 multilingual pack (609 MiB). Allow downloads and choose **Download and install model**. Close setup to return to the same line. The saved cue supplies the source language. Choose the target language and generate a draft offline. Review before creating the timed alternative. For an installed English (United States) voice, **Word pronunciation & pauses** lets you give up to eight individual word occurrences an IPA pronunciation, a pause, or both. Choose **Apply word controls** for each word and generate the take. The optional VoiceDesign model accepts written delivery direction for original synthetic takes in ten languages. [Speech controls and bounds](speech-synthesis.md).

- **Conversational word timing.** In **Dialogue & Dubbing → Recording takes → Word timing**, choose **Review conversational timing**. Seek to a suggested word to check it against picture. Use **Next unmarked word** and **Mark at playhead** to complete missing starts. **Apply word timings** saves the marks with the take and supports Undo.
- **Overlapping speakers.** Assign the overlapping cues to two characters, choose their isolated takes, then select **Review speaker timings**. A stereo recording with a different microphone on each channel can supply both takes. Enter the picture time at which that recording starts and assign the channels. Review both sets of words on the picture clock. A partially recognized or unrecognized line leaves the other speaker’s timings available. **Apply both timings** saves both characters’ markers in one undoable edit. [Step-by-step guide](speech-synthesis.md#align-two-speakers-against-picture)

- **Dialogue & Dubbing (development):** create speech cues or import SRT with a
  timeline offset and character/language defaults. Search and filter by review
  status, then edit and save the cue. Open the recording controls, choose an
  ordinary input track, arm it, set the count-in and confirm the recording permission.
  **Record cue** punches the interval and adds the finalized recording as a take.
  You can also attach a selected clip, file or existing vocal source. Selected clips preserve the source window, not gain/fades/FX;
  bounce processed material first. Audition, then explicitly Accept a take.
  Alternatives and generated speech do not replace acceptance. Script, timing or
  assignment changes retain the accepted audio but require review and re-acceptance.
  **Place on timeline** links the approved take to one clip. After approving a different reading, compare the approved take with the take currently on the named track. Choose **Replace placed take** when you want playback to use the newly approved reading. Undo restores its earlier source window. **Insert independent copy** creates another clip. Manually trimmed or processed placements can be detached. For a longer take, use
  **Extend cue to accepted take** and accept again. Character/take data survive
  save/reopen and collection; speech SRT contains only timing/text. Avoid older
  builds, which do not preserve this optional metadata.
  **Rehearse saved cue** plays the arrangement once, with 0–10 seconds of pre/post-roll,
  a cue up to ten minutes, its saved script and picture viewer. Insert the take
  first to hear it in the mix. Turn Loop off; Stop or close/change this tab to end
  rehearsal. Rehearsal uses a UI-scheduled stop. **Record cue** uses the native
  audio clock and accounts for the driver's reported input latency. Physical
  picture/sound calibration and repeated ADR passes need separate checks. See [dubbing scope](video-dubbing-plan.md#p11-implementation-and-bounds).
- **Speech & Voices > ••• > Timed lyrics & speech history** lets you edit saved timed cues, stamp boundaries, follow current text,
  and locate individual words in newly generated stock takes with word timing. In **Dialogue
  & Dubbing → Recording takes → Word timing**, pick a recorded word and use
  **Locate word** to seek against picture. Edit **Start in take (seconds)**,
  then **Save word start**. Each take keeps its own reviewed timings with Undo.
  **Restore voice timing** restores the start measured at generation.
  For short English, Spanish or German WAV/FLAC recordings or retained clones, choose **Align words
  to recording** to estimate word starts with the optional local model. Review any
  words marked **Review**. Save the reviewed script before aligning. A changed
  recording or a script mismatch requires review before its timings can be used.
  You can also
  append SRT/LRC and export SRT. Pass saved lyric text to an AI track whose current
  model/workflow supports lyrics. Register an authorised recording with provenance,
  link it to a cue, then insert audio on a new/existing track with native-confirmed
  Undo. Speech must fit completely; extend its cue first when necessary. Lyrics
  still use source zero bounded to cue/file length, without stretching.
  **Local stock speech** uses the installed eSpeak NG catalogue. Choose a
  matching language and voice, set the rate and generate a preview. Adopt the
  reading on the saved cue before insertion. **Hide from speech history** frees a
  history slot. The audio and request details stay on this computer so saved
  narration and Undo still work. A project can show up to 2,048 entries. The limits per reading
  are 1,000 characters, 60 seconds and 16 MiB. After the initial pack download,
  synthesis runs offline without credentials.
  **Speech language filter** lists actual installed languages. A conflicting cue
  language rejects; selection does not translate text. Stock speech adds a relative
  **Pitch** control (0.8–1.2, not semitones). Inspect a result for measured cue fit;
  **Use estimated stock rate** prepares a new explicit generation, while **Create
  timing-fit alternative** renders a separate float WAV with unchanged requested
  pitch. Targets are 0.5–30 seconds, source at most 30 seconds, and 80–125% of the
  original duration; cloned output stays under 20 seconds. Pauses scale too.
  Original audio is retained. Fit only an original result; adopt, audition and
  explicitly accept the new take before insertion. This is not word alignment or
  lip sync, and stretch artifacts require listening. Keep both sources if both
  should travel with project collection. See [controls/fit bounds](speech-synthesis.md#bounded-controls-and-timing-fit--november-17).
  **Character voice (development):** assign/save a speech cue to a character in
  Dialogue & Dubbing, then open its speech generation. Choose stock controls and
  **Save stock controls for character**, or select a permitted cloning reference and
  **Save reference for character**. Other cues assigned to that character reuse the
  saved identity with **Check character voice > Generate with character voice**.
  **Load character stock controls** only fills the controls; it does not generate.
  Save/replace/**Clear character voice** support Undo and preserve accepted takes.
  Character renaming keeps the binding. Conflicting character/cue language labels,
  unavailable voices or changed reference permissions require explicit correction;
  no replacement voice is selected automatically. One binding per project character
  survives save/reopen/collection; installed voices and private protected references
  are not bundled. Clone bindings keep identity/fingerprint, the selected output language
  and normal controls. See [reusing voices](speech-synthesis.md#reuse-a-character-voice--november-17).
  **Hindi and Bengali own-voice speech (experimental).** On supported Windows, Mac and Linux desktops, install 64-bit Python 3.10 or 3.11. Open **AI Tools Setup** to install IndicF5 or BanglaBox separately. Choose CPU or, where available, NVIDIA CUDA. For a direct IndicF5 download, use your approved Hugging Face account with `hf auth login` on this computer. To use an existing snapshot, choose **Choose local model folder** and include its `vocos` folder. Choose **Insert > Text to Speech…**. In **Narrate**, choose Hindi or Bengali, then **Add my voice**. Record or import 3–15 seconds of clear speech. For IndicF5, start with a recording in the language you want to generate and review the exact words in the trimmed interval. BanglaBox reads Bengali and needs only the recording. Confirm permission, choose **Save voice**, then enter the new text in a paragraph and select **Generate speech**. Listen for extra sounds, altered names or numbers, and missing endings before inserting. The saved voice is reusable for dialogue cues and characters. See [setup, storage and recording](speech-synthesis.md#record-your-voice-for-hindi-or-bengali-speech).

  If an IndicF5 or BanglaBox update stops unexpectedly, reconnect the same
  drive and retry setup. OpenStudio restores the previous pack if the swap
  left its normal folder missing. It clears recognized unfinished setup
  folders before checking free space. If the retry still needs more space,
  check the model status again before removing anything.

  **Qwen local voice cloning (experimental).** The CPU model needs 16 GiB RAM
  and 12 GiB free for setup. Windows x64 uses 64-bit Python 3.13. Apple silicon
  and Linux x86-64 use Python 3.11–3.13. Unlock your login keychain on Mac.
  Linux needs glibc 2.28 or newer, libsecret and an unlocked default Secret
  Service keyring. Setup downloads about 2.52 GB of model files plus Python
  packages. Speech generation runs locally.

  For a dub, open **View → Dialogue & Dubbing…**. Select a saved line and
  choose your voice in **Voice library**. Choose **This line** for a single
  cue or **Use for character** for that speaker's other lines. Choose
  **Generate speech**. Keep each cue to 160 characters or fewer and allow
  the whole reading to finish in under 20 seconds. If the take runs long,
  shorten the script or give the cue more time before approval.

  Qwen reads English, Chinese, Japanese, Korean, German, French, Russian,
  Portuguese, Spanish and Italian at normal rate. Match the output language
  to your script and cue. Changing the selection does not translate the words.
  Check pronunciation, voice and timing by ear. Collect approved audio with
  the project before moving it. The encrypted reference stays with your local
  account. Deleting it leaves existing takes and the original recording intact.
  The same Qwen environment hosts optional model downloads for voice design,
  translation drafts, automatic transcription and word alignment across the
  three supported desktops. For picture drafts or word timing, select English,
  German or Spanish and install the model for that language. Review recognized
  words against the audio. If a number prevents alignment, spell it out.
  **Dubbing preparation (development):** in **View > Dialogue & Dubbing…**, save
  `language | written text | spoken spelling` dictionary entries (up to 64), plan
  and review phrase cues for an unrecorded long script, paste a reviewed translation
  alternative, or prepare a resumable 1–16-cue batch using saved character voices.
  Dictionary, phrase and translation edits support Undo; original recordings and
  accepted audio remain intact. Generated attribution retains both original script
  and actual spoken text/substitutions. Regional dictionary entries override primary
  language, which overrides `und`. Review the spoken preview before generation.
  Stock suggestions use catalogue voice names and language. Stock emphasis
  and 0–2,000 ms pauses between lines save/load with character bindings. These are
  app-authored SSML controls; individual installed voices can reject them. Cloning
  supports the dictionary but keeps normal generation controls.
  Batches run sequentially from exact retained cue/voice/dictionary snapshots and
  resume after app restart. Changed unfinished cues reject; errors stop the batch.
  Use Cancel/Recheck, inspect, and explicitly prepare retries. Completed requests
  are verified and skipped. Adopt/audition/accept results before insertion. Batch
  journals remain local; adopted audio travels with collection. Forgetting a journal
  retains audio/history. Browse in pages of 32 or filter history to the selected line.
  Review phrase timing against picture. Supply reviewed translations or request
  an offline draft with the compact English-to-Spanish or multilingual model. Stock suggestions
  select an installed voice. The app can reuse a cloned voice within a bounded
  batch. See [speech workflows and provider limits](speech-synthesis.md#dubbing-preparation-and-batches--november-17).
  **Original voice design (optional, development):** under **Voice reference**, expand
  **Design an original voice (optional)**. Explicit setup adds a pinned 4.52 GB
  Apache-2.0 Qwen VoiceDesign checkpoint to the existing speech environment.
  Allow 12 GiB free for setup. CPU inference works best with 24 GiB RAM or more. Enter an original voice
  description and choose **Use saved cue as script** to generate a short performance
  in the cue's supported language. Describe the delivery in your own words, audition
  the result, confirm the review and choose **Retain performance as cue take**.
  Alternatively, review a 3–15-second excerpt and save it as a protected reference
  with allowed use for later character cloning. Private descriptions are encrypted; projects
  carry hashes/model identity. Deleting the preview keeps protected references and
  accepted speech. **Load protected reference design** restores private words even
  after preview deletion/restart. Delete the protected reference separately. Generation
  can take minutes; 16 previews maximum. Written direction does not set exact
  time-coded emotions, breaths or gestures. See [supported languages and workflow](speech-synthesis.md#original-voice-design--november-17).

  **If your voice library is locked**, unlock your login Keychain on Mac or the
  default Secret Service keyring on Linux. On Windows, use the original user
  account. OpenStudio needs its local key to open saved voices and verify Indian
  model installations. A Keychain prompt can appear during setup even before
  you save a voice. Allow access only for a copy of OpenStudio you trust.
  Reopen **Speech & Voices** after restoring access. Keep your original key,
  model folder and recordings. The Hugging Face sign-in is separate.

  To edit a **protected reference transcript** in the development build, select
  a permitted voice and **Load saved reference transcript**. Enter up to 1,000 characters
  matching its exact English source interval, review and tick the checkbox, then
  **Save protected transcript**. Saved words enable Qwen reference-text conditioning.
  **Discard transcript draft** restores loaded words; unsaved text is not used.
  **Clear saved reference transcript** restores speaker-only generation and preserves
  reference audio. These edit the shared encrypted vault, outside project Undo;
  earlier transcript text is not retained. Stale edits reject. Recheck and save any
  character binding again after a transcript revision. Accepted audio stays unchanged.
  Projects/history contain only revision/hash, not private reference words. Existing
  generation limits still apply. **Check local transcription** exposes optional
  English reference recognition. Explicitly install the 155 MB Whisper tiny.en
  model into the existing speech environment, then **Transcribe reference into
  draft**. Save/discard unfinished edits first. Check and correct every word before
  ticking the review checkbox and saving; recognition can omit or invent words.
  Automatic drafts do not change the saved reference/project. Shared task history
  keeps only an encrypted result. Cancel/Recheck remain available; no audio/text
  upload, translation or automatic save occurs. Closing discards the visible draft.
  See [speech workflow](speech-synthesis.md).
- **Project Versions & Review** lets you name a version with its media, compare
  it with your current project and restore it. OpenStudio writes a recovery copy
  first. After **Save As**, Undo and Redo keep the new destination. A picture
  dialogue draft stays in the same tab through a version restore. Import the
  draft before closing the project if you want to keep it in the saved file.
  Collect a portable copy to move it. Exchange .osreview comments,
  inspect project/base identity and choose conflicts before merging. Nothing
  uploads automatically or merges audio/project edits.
  On Windows, macOS and Linux, **Shared placement session · local prototype** hosts a
  two-member marker/audio-clip planning board on this computer. Consent to the
  selected metadata, exchange a private invitation, review conflicts/roles and
  share supported WAVs explicitly. Network edits stay on the board until **Apply
  reviewed placements locally** succeeds with stopped transport and one Undo/Redo.
  The app starts its own TLS service using Python 3.11+. Mac and Linux hosts also
  need /usr/bin/openssl and access to the account keyring. Local plugin,
  routing and transport state remain independent. Cross-machine co-editing and live
  remote audio are not provided. See [scope and privacy](realtime-collaboration.md).
- **Score Exchange:** select MIDI/instrument tracks and export concert-pitch
  MusicXML. Review a partwise import before creating MIDI tracks. Source tempo
  maps beats to performance seconds. Explicit tempo/meter adoption replaces the
  project map with the same Undo and requires offset zero. Unsupported structures
  reject before mutation. Assign instruments/hardware and use Articulation Maps
  afterward. The preview is a timing/pitch reference, not engraving.
- **Video & Export (development):** **Import linked video** creates a video
  header and an adjacent linked-audio header. Existing P0.1 projects show the same
  pair automatically. Both use the standard track styling; the audio header has
  normal gain/pan/mute/solo/FX controls. They share name, colour and clip timing.
  Drag either timeline body to move both. Picture edge handles trim both on the
  source frame grid. The split tool/normal split command splits one selected
  linked segment. These edits require stopped transport.
  If you moved the movie, use **Locate** in Missing Media, or open **Edit
  selected video clip > Source files > Locate original picture**. A copy with
  identical bytes can have a different modification time. **Rebuild linked
  audio** recovers the prepared WAV from the original movie. To intentionally
  change picture and source sound together, use **Replace footage**, inspect
  the candidate, then confirm. The source frame rate, picture dimensions,
  audio presence and each retained time window must be compatible. Undo and
  Redo cover all affected segments together.
  The November 17 actual-file pass verified live playback/navigation and edited
  1080p60 MP4/Matroska export, plus unchanged H.264 picture copy with the DAW mix.
  It also corrected a preview catch-up stall on real H.264 footage. This is a
  bounded software check; audition and physical display/audio sync remain separate.
  Select its audio body and press Delete to remove only that segment's source
  audio. Selecting the linked-audio header and pressing Delete removes all its
  source-audio segments; the audio row/header disappears when empty. Picture and
  original files remain, and Undo/Restore brings audio back. Delete on a selected
  picture segment deletes that linked segment. Mixed/multi-segment linked edits,
  cross-track unlinking, ripple/roll/slip/stretch and audio-only time edits are
  outside this slice. Recording/type conversion/freeze remain blocked on the
  source owner; record dialogue on a separate track.
  **Edit video** opens numeric linked start/trim/duration, split-at-cursor,
  picture enable, deletion and source-audio remove/restore controls. **Picture
  crop** takes left/top/right/bottom percentages; Apply/Reset are undoable, change
  only the retained picture rectangle and survive split, save/reopen/collection.
  Linked preview retains a native decoder and follows native audio transport,
  up to 30 fps at 640×360. When stopped, the viewer shows the picture at the
  actual audio sample under the cursor, including changes between nominal frame
  boundaries in variable-rate footage. Previous frame / Next frame work while stopped. Slow
  decoding may hold a frame; Retry video restarts the viewer. Physical
  display/interface latency remains unmeasured. See the [tested source formats](video-dubbing-plan.md#sdr-source-geometry-and-delivery-plan)
  for variable-rate, high-resolution and rotated examples. View > Video Window floats the same linked preview.
  FFmpeg and FFprobe are required (beside FFmpeg or on PATH); the published,
  checksum-pinned Windows runtime bundles both.
  Import bounds remain local files
  up to 8 GiB and one hour, with mono/stereo audio, 1–240 fps and at most 8192 pixels per dimension.
  See the [dubbing plan](video-dubbing-plan.md). Do not edit linked projects in
  older builds.
  **Export video delivery** creates a new folder with actual DAW stereo mix plus
  picture, `mix.wav`, delivery report, optional track stems and SRT sidecar cues.
  Allow about 659 MiB per 30-minute stereo WAV, plus space for the movie and
  temporary picture files. OpenStudio checks the destination and its usual
  temporary workspace. When the system drive is short of space, selecting a
  drive with room for the entire export also places the temporary pictures there.
  A delivery stops if a drive in use runs low.
  Set start/end, frame rate and canvas; crop fits with black bars, top enabled
  picture wins overlaps, gaps/tail picture are black. End rounds up to a whole
  output frame and audio stops there; extend the range explicitly for FX tails.
  MP4 initially selects **H.264/AAC** when the detected FFmpeg supports it.
  On any desktop, check that FFmpeg and FFprobe are available to the app.
  If encoding fails, the app reports the encoder and keeps your codec choice. **MPEG-4 Part 2/AAC** is an
  explicit alternative; Matroska uses FFV1/float PCM. Player compatibility varies.
  Unchanged-picture MP4 copy accepts only one
  full uncropped compatible source at zero source PTS and original rate, with no
  cuts or tail. Copy can deliver up to one hour. Edited timelines allow up to 256
  enabled segments and 30 minutes at Full HD or smaller, up to 60 fps. Larger
  canvases up to 3840×2160 in either orientation support 60 seconds at up to 30 fps.
  Audio is stereo 48 kHz with up to 16 optional stems. Common right-angle rotation,
  anamorphic pixels and declared interlaced SDR sources are supported. Static HDR10
  HEVC appears in color through an SDR tone-mapped preview. For an edited HDR10
  delivery, choose **Encode edited picture** with a continuous range of
  progressive, unrotated, square-pixel segments from one source. The dialog
  selects 10-bit PQ Matroska with lossless FFV1 and float PCM. Up to Full HD,
  30 fps and 60 seconds are supported. Crop edges snap to even pixels.
  **Copy unchanged full picture** keeps an eligible complete original HEVC
  stream in MP4. Preview and delivery both use the full clip range. Subtitles
  are delivered as an SRT sidecar.
  When you move or edit a source line, review its translation again. A strict
  dub export stops for an outdated translation even when its old timing falls
  outside the selected range. Partial preview lists the omitted lines in the
  editor. The shared delivery report includes only their count. If a take
  with a saved fingerprint has changed on disk, restore the original file or
  review and place a replacement before previewing or exporting the dub.
  Only linked pictures participate in the delivery. Stop transport and leave
  the project/plugins unchanged. Cancel task stops the owned job; failure/cancel
  discards incomplete staging and existing destination folders are preserved.
  Hardware/listening and broad codec/platform acceptance remain pending. See
  [the exact contract](video-dubbing-plan.md#p03-implementation-and-bounds).
  The legacy **Link video reference** is independent and retains its approximate
  four-still-frames/second path when there are no linked owners. Full-file audio
  delivery inspection can still save source-identified loudness/layout reports;
  those reports do not process audio or certify compliance. Physical sync, LTC
  output and immersive/object delivery remain separate qualification/work.

Optional production data persists in the existing project format. Known
voice/video files participate in collection/relinking/versions. Long tasks retain
ownership outside the window: reopen for **Recheck task / Cancel task**. A lost
reply does not establish cancellation; published versions/files remain retained.
See [scope, bounds and acceptance](production-workflows.md). Manual listening,
recipient apps, installed Release, native WebView and other platforms remain open.
