# Development evidence for the portable editor

28 December 2026 · App `bce4d17` · Website guide `4d91277` · Branch `codex/web-mobile-platform`

This is the local web, Android and installable Apple web app source. The [audit](desktop-actions.md) compares 20 groups of workflows. The [plan](editor-delivery.md) gives the original order. The [work log](work-log.md) records failures and corrections. Public access remains on hold.

## How to use the build

1. **Create a project.** Record or import while offline. Use File on a wide screen or the session title on a phone. In a configured private web origin, connect an eligible personal account once and choose a default for future sessions. Save the library recovery code separately. Selecting **New local session** overrides the choice. Restored, imported and existing projects require separate consent. Cloud sign-in is unavailable in the ordinary local APK. See [direct sync](../../frontend/web/sync/direct/README.md).
2. **Set tempo and time.** Use the transport or mixer to open [Metronome settings](../../frontend/web/metronome/README.md). Configure volume, accents, meter, click sounds and practice timer. The monitor click stays out of the mix. A printed click is an editable audio track. The instrument grid and MIDI import still use 4/4.
3. **Edit takes.** Open the [editor controls](../../frontend/web/shell/README.md). Use multiple selection, clipboard, grid, regions and alternate takes. **Clip properties** sets gain, fades, mute and name. To crossfade, overlap the end with a later clip on another track. Switching takes affects whole channels. Both source tracks remain available for comping.
4. **Mix and render.** Store up to eight snapshots. Write volume or balance points. For an [editable printed rack](../../frontend/web/process/README.md), keep the dry source and local model and cabinet files available. Use **Export a time range** for a loop, punch, selection bounds or region. This includes all audible tracks during the interval. Preserve an editable Studio ZIP and a stereo WAV before transferring to a desktop host with different DSP.
5. **Work privately.** Send selected tracks using [invitation files](../../frontend/web/collaboration/README.md). Review proposed takes before adding them. Keep [rights and split sheets](../../frontend/web/creator/README.md) local. A [private room](../../services/community/README.md) requires an explicitly started local server on the same computer. No remote public community, distribution or payouts are enabled.

## Safety boundaries

- [Managed history](managed-history.md) is optional for new Drive destinations. Keep the root, active versions, the latest 20 in a writer's uninterrupted run, hourly and daily anchors and conflicts. Do not empty trash. Old destinations are unaffected. Both providers can age out replaceable local metadata. Remote Hugging Face objects remain intact. A provider or app limit pauses sync. No automatic paid upgrades, hosted media or inference service were added.
- The APK ships the bundled editor and native capture. A separate Gradle configuration compiles the Android Drive consent path. It needs a real registered client, signing identity, broker enablement and physical tests before use. Any hosted pilot continues using its previous build.
- Twelve [starter instruments](../../frontend/web/instruments/README.md) use the desktop parameter tables with a separate mono engine. NAM is limited to compatible A1 models. The browser cannot run desktop plug-in binaries. Preserve a desktop print with the editable original.
- Local harmonic/percussive splitting is a signal-processing tool. BS-RoFormer SW and eligible noncommercial DeFormer use [desktop exchange](../../tools/platform/stem-handoff.md). The exchange tests use synthetic data. Actual model inference, direct mobile runners and ACE-Step generation are unverified or unavailable. ACE-Step currently reports device capability only.

## Reproducible artifacts

Under `Developer/Builds/OpenStudio` on the external SSD, each directory includes a SHA-256 file. The Web ZIP is the complete static bundle, to be served at an isolated origin root. It is not a deployment.

| File | SHA-256 |
|---|---|
| `Android/bce4d17/OpenStudio-Android-debug-bce4d17.apk` | `b90a70cab7ce978d46d37718264883fca45792e9df967e4b9204d4050c69aeda` |
| `Web/bce4d17/OpenStudio-Web-preview-bce4d17.zip` | `71108c8a1dbe1648a56c9497471a1f6299793ae464dce9ca9300f1966fc6209a` |

The development evidence directory is `platform-qa/development-48d899a` on that drive. Screenshots use synthetic fixtures. The Web ZIP matched all 32 source files. Chromium verified static policy, 30 offline cache entries, a synthetic prior version, update, rollback and project recovery. The APK verifier checked its signature, alignment, permissions, native libraries for four ABIs, license assets and all 30 packaged editor files.

## Verification scope

| Check | Result and qualification |
|---|---|
| Desktop | **pass** · CMake Debug build, webui copy comparison, original JS/CSS checksums, 4,539 frontend tests and 58 focused Chromium/WebKit cases across mixer, automation, NAM and export. No source changes to `Source/`, `frontend/src/`, CMake or the desktop launcher. Native hardware and audition still need separate checks. |
| Portable editor | **pass** · 313 unit tests. The Chromium, Firefox and WebKit workflow suite passed 129 cases and skipped six. Two skips involve WebKit microphone simulation, two require Chromium directory handles and two require a controlled Chromium stream. No browser failures remained. |
| Direct accounts | **pass** · All six combinations of provider and browser tested against intercepted storage endpoints and a local broker, including offline edits, synthetic project recovery, local override, sign-out and the delayed-disconnect regression. These tests do not establish real consent or remote cleanup. |
| Storage components | **pass** · 30 authorization tests, 65 companion and transfer tests, 10 Node checks of pairing and static policy, and three simulated Drive cleanup browser tests. No real cloud file was deleted. |
| Community and website | **pass** · Eight server tests, three loopback browser checks with separate roles and four website opt-in tests. No public accounts, posts or hosted service. |
| Android | **pass** · Six host checks, offline debug assembly, lint, package verification and a separate build with a placeholder Google client. The distributed debug package uses the local configuration. |
| Android emulation | **pass** · Updated two Android 16 test images in airplane mode with a temporary writable overlay, opened the metronome dialog and restarted existing sessions. Phone screenshots matched pixel for pixel. Tablet screenshots matched above row 1,443 of 1,600, including tracks and clips. The bottom strip differed. A visual check confirmed the restarted transport and three tracks. Full screenshot equality on tablet was not established. |
| Audio | **diagnostic_only** · Synthetic samples, parameter tables, impulse responses and emulated playback establish numerical or workflow behavior. **not_asserted** · Listening quality, timing under real hardware load and plug-in equivalence. |
| Physical devices | **not_asserted** · No Android hardware or Apple mobile USB device was available. Still required on phone and tablet for both platforms are background resume, audio interface routing, mic access, interruptions, disk pressure, accessibility, thermal limits, cross-device recovery and extended provider operation. |

The next development sequence is in the [audit](desktop-actions.md#suggested-implementation-order). Keep the public website, public sign-in, remote community and store submissions out of that work.
