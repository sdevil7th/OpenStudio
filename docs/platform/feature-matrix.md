# OpenStudio on web, iPhone, iPad, Android phones and tablets

**Feature comparison and proposed scope · 27 December 2026** · [Implementation checklist](editor-delivery.md#99-workflow-checklist) · [Architecture and rollout](README.md) · [AI and stem separation](ai-and-stems.md) · [Competitor research and sources](research.md)

Read across a row to see what a musician could actually do. The last three columns are **proposals**, including engineering still to be done. Web means a desktop browser. Apple means the installable iPhone and iPad web app. Android means native audio on phones and tablets. Tablets get a wide desktop-style workspace when space permits. The [delivery gates](README.md) and [online limits](creator-platform.md) govern launch. The rows describe an inventory and target, including work explicitly deferred.

| Label | Meaning |
|---|---|
| **Core** | Target for the first public product. May require a new audio implementation even if the editor exists. |
| **New** | Design from the first phase. Ship only within the budget and safety gates. OpenStudio has no equivalent service or complete workflow. |
| **Port** | A further implementation of existing functionality after the core path is proven. Preserve data from day one. |
| **Test** | Enable on qualified configurations only. Show a reason and a practical alternative elsewhere. |
| **Job** | A background operation. Prefer local, then offer a user-selected paired computer. |
| **Print** | Keep the original definition and use a rendered audio substitute where available. Flag missing substitutes. |
| **Host** | Leave execution on desktop. Another client can preserve data or request an explicitly paired operation. |
| **Later** | Deferred. No paid, ongoing or unlimited service is included. |

Combinations narrow the promise. “Core · test” means provide the workflow with measured limits. A dash in the BandLab column means I could not verify a comparable workflow. The [research notes](research.md) give the sources for that column, plan differences and conflicting claims.

OpenStudio here means [the desktop checkout](../implemented_features.md) at [b553971](https://github.com/sdevil7th/OpenStudio/commit/b553971df2a1669d7431345806410ca1662b1519) plus local changes. **Dev** identifies especially relevant unreleased work and **local** highlights examples still outside that commit. Unmarked rows are also source observations. For installed releases use [0.1.09](../releases/0.1.09.md) and the [roadmap](../roadmap.md).

## 1. Capture and timing

See [recording](../recording-review-2026-12-17.md), [device handling](../audio-device-review.md) and [playback streaming](../streaming-review.md).

| Workflow | BandLab | Current OpenStudio | Web | Apple PWA | Android |
|---|---|---|---|---|---|
| Quick recording | Add a voice, guitar or bass track | Arm, input, transport, recording modes | Core · mic | Core · foreground mic | Core · native mic |
| Simultaneous inputs | Web documents two tracks | Multitrack armed recording with channel choices | Test · exposed channels | Test · exposed channels | Test · USB interfaces |
| Input monitoring | Live monitor | Automatic, manual and direct modes | Test · browser route | Test · wired routes | Core · test each route |
| Latency compensation | Test or manual offset on web/Android, automatic placement on iOS | Driver latency, offsets and status | Core · calibration | Core · route timing | Core · calibration |
| Audio hardware | Supported devices/adapters | Drivers, sample rate, buffers, hot-plug, channel configuration | Core · browser controls | Core · browser controls | Core · audio focus and route |
| Interrupted take | Saving/troubleshooting guidance | Recorder FIFO, disk writer, journal and recovery | Core · worker journal | Core · recover on interruption | Core · recover on focus loss |
| Transport | Play, record, seek, cycle | Also punch, pause, selection loop | Core | Core | Core |
| Metronome and tempo | BPM, meter, count-in, click | Also accents, custom click, tempo markers, tap, practice | Core · custom sounds later | Core | Core |
| Punch and record-safe | Cycle/takes | Punch, safe, channel selection, modes | Port | Port | Port |
| Multiple takes | Session takes, member comping | Take selection, explode/implode, dev take lanes | Core · select | Core · swipe/select | Core · swipe/select |
| Comp playlists | Comping | Dev 16 playlists, shared source bank, ranges, bounce, restore | Port · lanes | Port · focused lanes | Port · focused lanes |
| Practice | Tuner, AudioStretch and Splitter | Tuner, click-only mode, live monitoring, stem preview | Core · tuner | Core · tuner | Core · tuner |
| Background capture | No general guarantee verified | Desktop engine independent of React | Test · foreground first | Later · foreground only | Test · microphone service |

## 2. Arrangement and project editing

See [timeline performance](../large-session-performance.md), [comping](../take-comping.md), [grooves](../groove-exchange.md) and [editing inventory](../implemented_features.md#arrangement--editing).

| Workflow | BandLab | Current OpenStudio | Web | Apple PWA | Android |
|---|---|---|---|---|---|
| Arrange | Track headers, waveforms, ruler, grid, zoom | Konva timeline, source peaks, viewport queries, snap | Core · desktop layout | Core · compact headers | Core · compact headers |
| Clip edits | Move, trim, split, extend, duplicate, loop | Audio/MIDI edits, nudge, copy/paste, split and join paths | Core | Core · action row | Core · action row |
| Multiple items | Multi-select, long press on mobile | Multi-clip and multi-track selection | Core | Core · select mode | Core · select mode |
| Gain and fades | Gain, fades, normalize | Clip gain, mute, lock, color, envelopes, crossfades | Core · basic | Core · enlarged handles | Core · enlarged handles |
| Precise positioning | Mobile shift control | Fine nudge, slip, alignment, time selection | Core | Core · numeric nudge | Core · numeric nudge |
| Razor, ripple and ranges | Standard region editing | Razor areas, ripple, free positioning, insert silence | Port | Port · range editor | Port · range editor |
| Reverse and normalize | Both | Both, with retained sources | Core · job | Core · job | Core · job |
| Pitch and duration | Transpose, key, timestretch | Pitch shift and stretch, some FFmpeg paths | Port · job | Port · job | Port · job |
| Advanced timing | Quantize and stretch | Dev transient warp markers, tempo candidates, groove exchange | Port · job | Port · focused editor | Port · focused editor |
| Markers and structure | Cycle, project key and tempo | Markers, named regions, tempo map, chords | Core · preserve map | Core · section jump | Core · section jump |
| Crossfade curves | Basic fades | Detailed curves, overlaps, envelopes | Port | Port · inspector | Port · inspector |
| Undo and redo | Both | Command history, continuous edits, async rollback | Core | Core · persistent buttons | Core · persistent buttons |
| Reusable layout | Templates/starting material | Templates, screensets, toolbar customization, themes | Core · template, port layouts | Core · template | Core · template |
| Keyboard and accessibility | Web shortcuts and touch actions | 19 keyboard families, mouse profiles, command palette, workspace navigator | Core · browser-safe bindings | Core · action search and VoiceOver | Core · action search and TalkBack |
| Multi-window | — | Detached mixer, piano roll, pitch and plug-in editors, dev project tabs | Port · tabs/docks | Port · project switcher | Port · project switcher |

## 3. MIDI, instruments, beats and the sound library

See [MIDI editor](../midi-editor.md), [clip launcher](../midi-clip-launching.md), [stock sounds](../starter-content.md), [library](../library-expansion.md) and [stock processors](../free-plugins.md).

| Workflow | BandLab | Current OpenStudio | Web | Apple PWA | Android |
|---|---|---|---|---|---|
| Piano roll | Draw, move, resize, velocity, quantize | Also CC, curves, pressure, pitch bend, step input | Core · notes/velocity | Core · full-screen | Core · full-screen |
| Play instruments | Computer typing, on-screen keys | Virtual keyboard, live MIDI record and previews | Core | Core · multi-touch | Core · multi-touch |
| Hardware MIDI | USB devices on web and mobile | Device I/O, routing, panic, chase | Test · Web MIDI | Test · Web MIDI if exposed | Test · Android MIDI |
| MIDI learn | Mapping documented on web | Parameter mapping, control surfaces | Test | Test · mapped input only | Port · native |
| File exchange | MIDI in/out, Android Type 1 import collapses tracks | Clip/project MIDI, controllers, tempo and meter | Core | Core · preserve tracks | Core · preserve tracks |
| Advanced MIDI | Web humanize/legato | Transforms, quantize presets, articulation and per-note expression baking | Port | Port · advanced sheet | Port · advanced sheet |
| Songwriting | Project key and MIDI Smart Tools | Dev chord track, progression tools, key/scale, MIDI insertion | Port | Port | Port |
| Beat patterns | Drum machine with kits, swing and velocity | Dev 4–64 steps, lane mapping, chance, gate, swing and MIDI insert | Core | Core · pads/grid | Core · pads/grid |
| Pad sampler | 16 pads, record/import, kits, AutoSlice | Fallback sampler and transient tools, no full equivalent | New · basic kit | New · record to pad | New · record to pad |
| Pitched samples | Keyboard Sampler on web | Sampler playback paths | Port · sample mapping | Port | Port |
| Scenes and loops | Mobile Looper with live effects | Dev audio/MIDI launcher, quantized scenes, follow actions, capture | Port · scenes | Core · simple pads | Core · simple pads |
| Stock instruments | Hundreds of instruments and many kits | Four instrument hosts with [18 shared Studio voices](studio-instruments.md) | Core · keys, pads and frets | Core · same presets | Core · same presets |
| Starter content | Sounds and loops | Dev 30 factory sounds and 3 MIDI sessions | Core · adapted | Core · offline | Core · offline |
| Personal samples | User samples and saved kits | Local folder scans, tags, favorites, preview, relink | Core · import/cache | Core · Files/share | Core · document picker |
| Pack and beat catalog | Search, audition, claim, beat stems and licenses | No comparable online catalog | New · original starter packs | New · offline packs | New · offline packs |

## 4. Mixing, guitar, FX and pitch

See [automation](../automation-review.md), [FX](../free-plugins.md), [NAM Rack](../nam-rack.md), [pitch editing](../pitch-editing.md) and [plug-in qualifications](../midi-clap-review.md).

| Workflow | BandLab | Current OpenStudio | Web | Apple PWA | Android |
|---|---|---|---|---|---|
| Mix | Levels, pan, mute, solo, master | Also arm, grouping, master mono, numeric dB entry | Core | Core · swipe strips | Core · swipe strips |
| Meters | Levels | Peak/RMS, clip reset, LUFS, phase, spectrum | Core · peaks | Core · peaks | Core · peaks |
| Automation | Volume, pan, FX | Read/write, touch, latch, trim, preview, punch, auto-join | Core · read/draw | Core · focused lane | Core · focused lane |
| Advanced routing | No equivalent depth verified | Buses, folders, sends, phase, pre/post, sidechains, routing matrix | Port · print unsupported | Port · send inspector | Port · send inspector |
| Multichannel | — | Channel layouts, output pairs, surround paths | Print · stereo | Print · stereo | Print · stereo |
| Snapshots and recall | FX presets | Mixer snapshots, preset import and A/B | Port | Port | Port |
| Stock processing | EQ, dynamics, ambience, FX chains | EQ, compression, gate, limiter, delay, reverb, chorus, saturation | Core · representative chain | Core · same graph | Core · same graph |
| Advanced racks | Chained effects | Input, track, master and monitor FX, dev serial/parallel containers, macros, convolution | Port · test | Port · test | Port · test |
| FX sharing | Shareable presets and chains | Local preset and chain state | New · stock only | New · stock only | New · stock only |
| Live vocal tuning | AutoPitch | Native real-time corrector | Test · latency | Test · worklet latency | Test · native |
| Graphical pitch | Retune segments | Monophonic YIN, notes, tuning, drift, vibrato, transitions, A/B and offline rendering | Port · job | Port · large note controls | Port · large note controls |
| Polyphonic correction | — | Detection and extraction only, resynthesis is stubbed | No current engine | No current engine | No current engine |
| Guitar and bass | Instrument presets and tuning | NAM A1/A2, pedals, voicing, IRs, calibration, tuner, optional TONE3000 | Test · small rig or print | Test · small WASM rig or print | Test · native or print |
| Desktop plug-ins | No native desktop host verified | VST3, CLAP, LV2 paths, native editors, ARA limitations | Print · consider WebCLAP | Print · preserve state | Print · stock devices |
| Scripting | — | Lua, JSFX, graphics, custom actions | Host · vetted actions only | Host | Host |
| Sync and surfaces | MIDI mapping | MIDI clock, MTC, OSC, MCU paths, LTC stub | Host · Web MIDI subset | Host · MIDI subset | Host · MIDI subset |

## 5. AI, speech, picture and delivery

The [execution and licensing plan](ai-and-stems.md) is part of this table. Job availability depends on model rights, device tests and the user's explicit processing choice. See [render delivery](../export-delivery-review.md), [session interchange](../session-interchange.md) and [production workflows](../production-workflows.md).

| Workflow | BandLab | Current OpenStudio | Web | Apple PWA | Android |
|---|---|---|---|---|---|
| Six-stem separation | Splitter, plan-dependent counts | **BS-RoFormer SW**, six outputs, dev preview/history/replace | Core · test local ONNX | Core · test WebGPU or pair | Core · test native |
| Twelve-stem separation | No 12-stem equivalent verified | **DeFormer-M** local development adapter | Test · S first | Test · S first | Test · [S on V2309](android-rendering.md#device-evidence), M pending |
| Audio to MIDI | Studio conversion and Splitter options | Basic Pitch ONNX in enabled desktop builds | Core · job | Core · job | Core · job |
| Ideas and loop combinations | SongStarter and Palette | Starter patterns, composition and generation tools | New · editable ideas | New | New |
| MIDI suggestions | Generate/layer, extend, recompose | MIDI transforms and harmony, no matching AI service | New · rule-based first | New | New |
| Song generation | Idea generation | ACE-Step XL Turbo, lyrics, key and tempo | Test · Diffusers.js | Job · paired option | Test · [local Turbo Q4](android-rendering.md) or desktop handoff |
| Other generation | — | Stable Audio 3, MiniMax Music 3, ACE Music Flash, local YuE2 work | Job · host | Job · host | Job · host |
| Source edits | Various AI helpers | Variation, inpaint and continuation on specific engines | Job · host | Job · host | Job · host |
| Candidates and history | Saved projects and tool histories | Dev scoped AI requests, seed, A/B, recovery, alternative takes | Core · reuse | Core | Core |
| Denoise and dereverb | Denoise, Voice Cleaner | Gates, EQ and analysis, no comparable one-tap chain verified | Later · local trial | Later · local trial | Later · local trial |
| Voice conversion/harmony | Voice Changer, AI Harmonizer | Pitch and speech tools serve different purposes | Later · local trial | Later · local trial | Later · local trial |
| Automated mix and FX | AutoMix, generate/refine FX | Meters and FX controls, no matching automatic service | New · reviewable draft | New | New |
| Mastering | Presets, intensity, EQ, reference | Limiting, loudness tools, normalization and render | New · stock presets | New | New |
| Speech and translation | No comparable dubbing suite verified | Dev stock speech, Qwen, IndicF5, BanglaBox, ASR, translation | Port · job | Port · job | Test · [Android speech](android-rendering.md#speech-on-android), desktop translation |
| Project assistance | — | Dev restricted local organizer, local Qwen4 drafts | Job · host | Job · host | Job · host |
| Lyrics and captions | Shared notes/lyrics, lyric overlay | Lyrics, SRT/LRC, dialogue and cue review | Core · text | Core · tracking overlay | Core · tracking overlay |
| Picture | Video Mix on phones, separate Android AI video | Dev linked picture edits, thumbnails, preview, movie export | Port · preview | New · camera performance | New · camera performance |
| Dubbing and post | — | Dev timed cue recording, take approvals, crop, linked edits | Port · jobs | Port · cue recording | Port · cue recording |
| Mix and stem export | Mixdown and individual tracks, platform-specific | WAV, AIFF, FLAC, MP3, OGG, ranges, stems, dither, tail | Core · WAV, MIDI | Core · share files | Core · share files |
| Other codecs and video | M4A, video, other format-specific flows | Codec-specific dependencies and FFmpeg | Port · job | Port · browser codecs | Port · native codecs |
| Freeze and consolidate | Freeze | Freeze/unfreeze, render in place and insert | Core · print | Core · print | Core · print |
| Pro delivery | — | Dev durable queue, region matrix, DDP, batch convert, bounded AAF, MusicXML paths | Host · job | Host · job | Host · job |

## 6. Projects, community, publishing and creator services

**Begin the online platform work alongside Studio development.** The architecture proposal defines the launch conditions for public, financial and rights-sensitive actions. See [project media](../../frontend/src/utils/projectMedia.ts), [project tabs](../independent-project-tabs.md), [recovery](../recovery-lifecycle-review.md) and [local collaboration limits](../realtime-collaboration.md).

| Workflow | BandLab | Current OpenStudio | Web | Apple PWA | Android |
|---|---|---|---|---|---|
| Local projects | Offline start, online save required | Local .osproj, autosaves, recovery, versions | Core · offline cache and bundle | Core · browser journal and export | Core · sandbox |
| Portable sessions | Cross-device library | Project archive, collect/relink and compare | Core · round trip | Core | Core |
| Cloud library | Sync, revisions, trash and recovery | Local projects and review only | Opt-in personal sync after qualification | Opt-in personal sync after qualification | Opt-in personal sync after qualification |
| Accounts and bands | Artist profiles, bands, member roles | No general creator identity service | New · capped profiles and credits, roles later | New · capped profiles and credits, roles later | New · capped profiles and credits, roles later |
| Collaboration | Invite, links, revisions, project chat | Local two-client placement prototype | New · private exchange and review | New · private exchange and review | New · private exchange and review |
| Live editing | Historical web Live Sessions, current scope uncertain | Same-machine reviewed edits only | Later · asynchronous first | Later · asynchronous first | Later · asynchronous first |
| Public music | Songs, albums, public/unlisted listening | Local rendering only | New · artist pages with public links | New · artist pages with public links | New · artist pages with public links |
| Remixes | Forkable project copies | Local project copies | New · permitted bundles | New · permitted bundles | New · permitted bundles |
| Community | Follow, feed, comments, likes, repost, playlists | No equivalent platform | New · capped follows, feed and reactions | New · capped follows, feed and reactions | New · capped follows, feed and reactions |
| Discovery | Media posts, tags, search, charts, challenges | Local library search | New · tags and curated links | New · tags and curated links | New · tags and curated links |
| Communications | Messages, attachments, notifications | Local review metadata | New · activity list, DMs later | New · activity list, DMs later | New · activity list, DMs later |
| Safety and rights | Reports, blocks, moderation, age and copyright flows | Desktop safety and local consent only | New · block, report and takedown | New · block, report and takedown | New · block, report and takedown |
| Artist dashboard | Audience, release and performance analytics | No audience analytics | New · own metadata and click counts | New · own metadata and click counts | New · own metadata and click counts |
| Promotion and verification | Boost, badges, artist visibility | — | New · curated showcases | New · curated showcases | New · curated showcases |
| Creative opportunities | Listings, submissions, licensing | — | New · curated external listings | New · curated external listings | New · curated external listings |
| Store distribution | Metadata, rights review, delivery, updates and takedown | Exported masters | New · local release kit and handoff | New · local release kit and handoff | New · local release kit and handoff |
| Payouts and statements | Distribution earnings and withdrawals | — | Later · external distributor only | Later · external distributor only | Later · external distributor only |
| Paid memberships/ads | Pro/Max, balances, ad credits | Free application | Keep free | Keep free | Keep free |

**The practical dividing line** is whether another device can reproduce the edit and its sound. A clip split can travel as data. A guitar take through an unavailable amp needs both its dry source and a timed rendering of the rig. A released song needs an approved master independent of either editable representation.
