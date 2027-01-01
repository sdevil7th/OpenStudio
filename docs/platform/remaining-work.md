# Remaining work across the 99 workflows

For the current state of the 21 workflows reviewed after this snapshot, see the [development and field checks](delivery-b9515eeb.md) and [live register](parity-99.md).

**Planning snapshot · 29 December 2026 · Private branch after 0b68105 · Desktop bb76fd1**

The [current parity plan](desktop-parity-plan.md) includes missing work on checked rows as well. The [delivery checklist](editor-delivery.md) is the source of truth for implementation status and code links. This plan assigns a next step and acceptance evidence to **every unchecked row**. The 42 Partial items remain active. The five Desktop entries require compatible handoff. The six Deferred entries retain their approval or feasibility conditions. The 46 Local entries remain regression obligations. These counts describe the current baseline. The rows marked Local below reached their scoped development checks. Keep them as regression tests. Read the [current gap per workflow](editor-delivery.md) alongside the original acceptance targets below. The [phone and desktop guide](phone-desktop-sync.md) covers two-way transfer, its recovery path and desktop-only limits.

Read the [tempo and Mix & Master design](tempo-mix-master-plan.md) with this list. It expands existing workflows 08, 22, 44–47, 49–52, 71–72, 78 and 83. The 29 December private build adds automatic detection with opt-in adoption, nine new master presets and a reviewed balance pass. See the implementation checkpoint in the design. Workflow 71 now covers sampled audio, independent per-track EQ and compression, matched comparison and bounded repeat passes. Additional send suggestions and iterative whole-song optimization remain extensions. Preserve the older Local baselines and all deferrals.

See the [latest verification record](verification-0b68105.md) for current evidence. Acceptance targets below include both remaining work and regression cases.

## Sequencing

- First finish storage reliability and device recovery evidence. Continue independent local implementation in order while real elapsed time, permission or physical device evidence is pending. Log unresolved checks individually.
- Put the tempo work after workspace navigation and ahead of advanced edits. Build master processing with routing and export. Complete assisted mix proposals once the master can be measured and bypassed independently. Use the same project schema across desktop, browser, Android phone and tablet, iPhone and iPad.
- Keep the [recording review](bandlab-recordings.md) in scope, including adjacent metronome and Click only controls, short monitoring access, backing-track duplication, FX comparisons, device sharing and private library discovery. Keep public feed, Open Mic, unrestricted edit links, Voice Trainer, camera Video Mix, AI Video and Music Quiz deferred as requested. Those decisions overlap existing workflows and do not add to the count.
- Run locally with no new recurring fees. Existing private, user-connected storage stays optional. Decline or pause exhausted services without billing escalation. No new public operations, relay, GPU hosting, subscription or publishing. Public distribution remains a separate final decision.

## 1 · Storage and recovery

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 84 | Cloud library | Both live Mac providers restored a synthetic stereo print. Verify repeated mobile edits with real accounts and restart the linked app between writes. Continue a seven-day real-account trial including offline divergence, quota, restart and revocation. Qualify other desktop builds. | Restore exact media and revision lineage on both devices. Conflicts create recoverable versions. Prune only proven unreferenced app-owned data after a verified commit and retention window. Never remove foreign files or the last usable copy. |

## 2 · Recording and devices

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 01 | Quick recording | Verify durable block counts and WAV-specific headroom on other physical Android versions after an interruption. | Run long takes with real permission refusal, focus loss and route changes. Recover a playable take with measured duration and a truthful stop reason. |
| 02 | Simultaneous inputs | Expand the two-track path to additional pins on a single supported interface with explicit per-pin mapping, capacity checks and one grouped edit. | Use distinct test signals on every pin, confirm alignment, no crosstalk, layer/replace and Undo. Decline unsupported widths or unsynchronized devices before recording. |
| 03 | Input monitoring | Expose monitoring beside the recording lane, allow same-passage dry/FX comparison and default to mute after device changes. | Validate wired headphone monitoring, dry saves, speaker disconnect and explicit re-enable without unexpected output. Log hardware latency. |
| 04 | Latency compensation | Store calibrated latency by confirmed route and sample rate. Invalidate stale shifts on reconnect or route loss. | Measure repeated wired loopback placement before and after swapping interfaces and rates. Report residual samples and reject invalid calibrations. |
| 05 | Audio hardware | Make actual input and output pins, device labels, route loss and fallback visible on every supported host. | Check hot plug, permission changes, unsupported sink selection and OS fallback. Confirm channel identity with a physical interface and no silent remap. |
| 06 | Interrupted take | Exercise the committed-prefix journal and recovery lock on device. Verify rescue export before retry and test a true low-space failure. | Force OS termination, storage exhaustion, tab loss and restart. Recover each committed block once and preserve paired track alignment. |
| 13 | Background capture | Exercise long Quick takes, screen locking, interruption and restart. Verify that the editor makes its foreground requirement clear. | Test lock, incoming interruption, backgrounding and process loss per OS. Verify a durable stop or supported continuation and an accurate recovery prompt. |

## 3a · Workspace

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 14 | Arrange | Reconcile pointer, touch and stylus navigation, edge scrolling, zoom anchor and capture follow with desktop. Keep recording controls within reach. | On physical phone and tablet, rotate and pinch during playback, drag loops and cancel edits. Verify selection, cursor, focus and Undo remain correct. |
| 27 | Keyboard and accessibility | Audit the desktop shortcut profiles and reachable actions. Add focus order, accessible labels, announced states and non-gesture alternatives. | Complete import, tempo review, recording, mixing and export using keyboard, VoiceOver and TalkBack without trapped focus or hidden actions. |
| 28 | Multi-window | Persist project layouts, active document and panel state. Support wide split views and safe document switching before optional detached browser windows. | Switch two edited projects during asynchronous work. Verify per-document Undo, focus, exclusive device ownership and no cross-project publication. |

## 3b · Metronome and tempo

The existing local 08 baseline remains checked. Implement [first-import tempo](tempo-mix-master-plan.md) as an extension. Cover deliberate 120 BPM, batch import, half-time ambiguity, canceled analyses, loop audition and undoable changes. Regress 07–10 and 22 with dry captures, tempo and meter changes, click-only playback, synced hardware, narrow screens and real devices. The old baseline alone cannot close this extension.

## 3c · Editing

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 11 | Comp playlists | Check a bounced comp against native take-bank IDs, transitions and layered handoffs. | Reopen two comps sharing sources, edit boundaries and bounce before FX. Undo after switching playlists and compare selected source ranges. |
| 19 | Razor, ripple and ranges | Qualify linked ripple edits across native lanes and automation with locks and named sources. | Test insert/delete with locked and unrelated tracks, then undo and reopen. Compare exact positions, envelopes and unmodified global markers. |
| 21 | Pitch and duration | Check steady-loop warp handoff against desktop tempo markers, duration, stretch intent and grooves. | Check length, offsets, transients, repeated edits, explicit relative pitch and Undo on both engines. Mark unsupported algorithms and request listening approval separately. |

## Master processing extension

Keep 44, 45, 46, 49, 50, 52, 72 and 78 covered while adding the [master library and comparison controls](tempo-mix-master-plan.md). Keep the processing path under test alongside 47, 51 and 71. Existing tone presets and RMS or sample-peak measurements cannot establish this extension.

## 3d · Mixing and export

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 47 | Advanced routing | Complete the portable subset of bus, sidechain, cue, pre/post-fader send and output mappings. Reject cycles before publishing an edit. | Run isolated impulses through nested paths. Compare live, bounce and offline routing, latency and headroom, including disconnected physical outputs. |
| 51 | Advanced racks | Extend bounded rack branches with parallel wet/dry processing, latency alignment, ordered moves and named recall. Preserve unsupported plug-in state. | Switch rack presets during playback, cancel, reopen and render. Check alignment, bypass, rollback and absence of duplicated paths. |
| 53 | Live vocal tuning | Qualify monitor tuning across supported devices, expose route latency and disable unsafe configurations. Preserve dry input. | Measure callback performance, placement and route loss. Verify dry files separately and require listening review for tuning quality. |
| 54 | Graphical pitch | Check difficult pitch attacks and long repeated glide edits with original-source recall and user audition. | Exercise repeated A/B, ±4 relative semitone requests, overlapping edits, source replacement, save and Undo. Keep subjective quality pending audition. |
| 79 | Other codecs and video | Complete device export and sharing checks for WAV, FLAC, M4A, still-cover MP4 and PNG. Surface unavailable encoders and local alternatives. | Decode output independently, check duration, delay and cover timing. Verify a recipient can open only the chosen file. Do not upload automatically. |

## 3e · Instruments and performance

35 reached Local. The [gate comparison](../../frontend/web/instruments/chordSequence.test.ts) covers native attacks and releases including a pickup, irregular meters, inversion, changes of tempo and a long hold. The [browser test](../../frontend/web/e2e/harmony.spec.ts) covers Undo, reload, ZIP and setting a whole-cell duration on a fractional gate. Existing notes are never silently retimed.

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 31 | Hardware MIDI | Unify hardware MIDI routing where supported, with a clear on-screen fallback, permission recovery and stable port selection. | Test actual USB and wireless controllers, multiple outputs, channel separation, note-off cleanup and reconnect without hanging notes. |
| 32 | MIDI learn | Qualify absolute and relative learn, pickup, feedback suppression, duplicate mappings and device removal. | Turn real encoders, reconnect and switch projects. Check saved curves, no feedback loops, correct selection and a single Undo for a gesture. |
| 34 | Advanced MIDI | Extend expressive MIDI import, edit and export with changing MPE zones, per-note events, articulation maps and unsupported-event preservation. | Round-trip overlapping identical pitches, bends, pressure, controller resets, chase and zone changes without moving expression to another note. |
| 36 | **Local** · Beat patterns | Preserve the eight-piece default, independent twelve-piece controls, 12 touch pads and shortcuts. | Check swing, probability, tempo changes, no doubled hits and saved mappings. Stress simultaneous touches and voice limits on low-memory hardware. |
| 38 | Pitched samples | Exercise continuous pitched input, velocity splits, loop markers and missing-media repair on a physical keyboard. | Check boundary notes, repeated notes, offline instruments, relative sample links, restored mappings and Undo on each client. |
| 39 | Scenes and loops | Extend the 16-bar live capture with follow actions and verify physical launch timing, rests and transition handling. | Launch across tempo and meter boundaries and loop wraps. Verify event times, no duplicate voices, cancellation and exact Undo. |
| 56 | Guitar and bass | Qualify NAM model families and cabinets by measured CPU and memory. Provide dry, live and offline choices with bypass on overload. | Use the native run history before new trials. Record thermal behavior, sustained callback misses, dry-signal integrity and independent listening on each target. |
| 57 | Desktop plug-ins | Extend trusted desktop instrument and insert round trips with explicit unavailable states and portable prints. Retain original plug-in state. | Reopen with supported vendors present and missing, restore a changed instrument and compare routing and recall. Do not promise Audio Units on an unsupported host. |
| 59 | Sync and surfaces | Extend clock follow, recording under external time, pitch-preserving playback and multiple hardware destinations. Document unsupported surfaces. | Run physical start, stop, seek, clock drift, loss, reconnect and simultaneous record tests. Measure drift and verify per-port cleanup. |

## 4 · AI, media and assisted mixing

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 60 | Six-stem separation | Complete six-stem BS-RoFormer memory, cancellation and throughput qualification with authorized local weights. Keep weights out of distributed builds. | Run a rights-cleared full session, low-memory interruption and resume. Confirm six labeled, time-aligned outputs and private processing. Review bleed by listening. |
| 61 | Twelve-stem separation | Qualify DeFormer S and M on eligible hardware with usage restrictions visible before model selection. Block unsupported uses or devices. | Test physical WebGPU memory limits, cancel, restart and twelve aligned outputs. Record model terms separately from the app price. No remote fallback. |
| 63 | **Local** · Ideas and loop combinations | Extend ideas to editable song sections, local loop search and key/tempo-aware audition across owned libraries. | Audition several arrangements, insert only the chosen clips, preserve sources and undo. Confirm no remote catalog dependency. |
| 65 | Song generation | Run a complete authorized local ACE-Step job with cancellation, capability checks and explicit optional desktop pairing. Investigate smaller on-device runtimes separately. | Verify a real rendered file, project placement, interrupted inference, missing model refusal and no automatic network processing. Record each supported host separately. |
| 68 | **Local** · Candidates and history | Index private job requests, candidates, model version and parameters, with optional seeds, local deletion and media references. | Reopen accepted and rejected variants after restart, check project linkage and deletion safety. Disclose when deterministic regeneration is unavailable. |
| 73 | Speech and translation | Extend supported speech and translation languages with local model checks and reviewed cue alignment. Evaluate offline transcription separately. | Exercise missing languages, long dialogue, edited text and stale cues. Require language review and block insertion after a source or timing change. |
| 76 | Picture | Persist local reference-picture links and offsets, add relink and transport synchronization after edits and resume. | Measure sync on seek, loops, rate changes and missing files. Keep the muted movie out of music exports. No camera capture. |
| 77 | Dubbing and post | Add batch dialogue review, precise cue-to-take approvals and native dubbing interchange. | Change a take source, offset, duration or placement after approval. Require review again, then round-trip accepted alternates and export timing. |

## 5 · Private collaboration and creator tools

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 85 | Accounts and bands | Repeat recovery and band role changes between physical machines. Preserve the operator-only same-volume boundary on database handoff. | Verify least privilege for owner, editor and viewer across restart, lost credentials, revoked sessions, deletion and concurrent role changes. |
| 86 | Collaboration | Qualify encrypted private project handoff, selected revisions, peer review and take replies across independent networks. | Interrupt and retry transfers, introduce concurrent edits, test revocation and confirm direct connection failure falls back to a private file without a paid relay. |
| 88 | Public music | Finish private release drafts, visibility, version selection, link expiry and revocation. Limit testing to local or explicitly approved private surfaces. | Verify exported pages omit hidden project data, inaccessible links remain closed and withdrawal works. Public hosting requires a separate decision. |
| 90 | Community | Exercise offline replay and membership removal across independently running clients after a room move. | Exercise offline replay, blocking, removal, migration and restart with separate identities. Keep public rooms and unrestricted links disabled. |
| 91 | Discovery | Improve search across owned projects, packs, creator drafts and permitted room entries. Add filters and remove stale index entries. | Check permissions, offline results, deleted items and blocked users. No central directory or public feed. |
| 92 | Communications | Provide a local activity inbox with read state and refresh for authorized comments, invitations and revisions. | Deduplicate updates, persist read state, purge inaccessible entries and verify offline behavior. Keep external push and direct messaging out of scope. |
| 93 | **Local** · Safety and rights | Keep private block, report, removal, appeal and erasure checks passing. Validate historical backups and staffed moderation before broader access. | Test revoked access, abusive requests, quota exhaustion and privacy after restart. Require an operating and moderation decision before any public traffic. |
| 94 | Artist dashboard | Reconcile creator metrics with permitted project versions and room visibility, with a local export of the user's own data. | Verify counts after hiding, blocking, deletion, withdrawal and restart. Label private interactions clearly and omit external tracking. |
| 95 | Promotion and verification | Harden private showcase review with conflict checks, recorded decisions and creator withdrawal. | Test role changes, expired entries, removal and replay prevention. Keep public identity badges, paid promotion and verification services disabled. |
| 96 | Creative opportunities | Finish invited, opt-in opportunity drafts with eligibility, withdrawal, review and expiry. | Verify deadlines, permissions, rights approval and safe deletion. No external listings or paid placements. |
| 97 | **Local** · Store distribution | Validate credits, splits, audio, artwork and metadata in a local distributor handoff package. | Dry-run against a sample receiving specification. Reject incomplete rights, bad totals and missing files. Any actual submission needs separate approval. |

## Desktop · Desktop boundaries and interchange

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 58 | Scripting | Keep arbitrary Lua and JSFX execution in desktop. Preserve opaque references and expose only reviewed portable actions. | Reopen an unknown script safely without executing it. Confirm unchanged desktop recall and clear unsupported-state messaging. |
| 66 | Other generation | Keep other generation engines desktop-only and preserve their generated media and provenance where supported. | Reopen portable sessions without the engine or models. Verify printed audio and no implied general-purpose remote execution. |
| 67 | Source edits | Keep inpainting, continuation and variation in desktop. Carry originals, edit ranges and approved renders through interchange. | Try a missing model and an unsupported edit. Confirm safe return to desktop with sources, ranges and versions intact. |
| 74 | Project assistance | Keep project-level AI organization on desktop. Preserve accepted track names and edits using ordinary project data. | Reopen an organized project and verify no assistant job starts and no project data leaves the device implicitly. |
| 81 | Pro delivery | Keep specialist delivery and native-only formats on desktop. Preserve render intent and offer portable PCM handoff. | Confirm unsupported targets are clearly marked, archive data survives and no silent substitution occurs. |

## Deferred · Deferred decisions

| ID | Workflow | Next step | Acceptance or reopening condition |
|---|---|---|---|
| 55 | Polyphonic correction | Revisit polyphonic correction only when a real resynthesis engine, rights and device budgets exist. Keep detection and MIDI extraction separate. | Require independent note control, controlled fixtures and listening approval before exposing correction. |
| 69 | Denoise and dereverb | Defer dedicated denoise and dereverb pending suitable local engines. Keep gate and dynamics labels precise. | Require bounded execution, dry comparison, real-room listening and reversible export before activation. |
| 70 | Voice conversion/harmony | Defer voice conversion and harmony pending consent, rights and a local engine with acceptable latency. | Require explicit authorized material, cancellation, safe handling and listening tests before a new scope decision. |
| 87 | Live editing | Keep simultaneous live co-editing separate from private review. Revisit after conflict semantics, authentication and no-cost connectivity are proven. | Require convergence, offline rejoin, revocation and abuse tests across independent hosts. No public edit links. |
| 98 | Payouts and statements | Keep royalty collection and payments outside the app. Continue exporting credits and split sheets. | Reconsider only with explicit authorization, a compliant operator and accepted financial terms. No transaction or billing path now. |
| 99 | Paid memberships/ads | Keep memberships, paid promotion and advertising disabled under the free-product decision. | A product and funding policy change would require fresh approval. Verify no feature here depends on payment or advertising. |

## Regression and release discipline

For each of the 46 Local workflows, retain the named [checklist test and desktop reference](editor-delivery.md). Add a focused regression before changing a shared model, transport, mixer or storage path. Require a clean legacy read, edit, Undo, Redo, reopen and supported cross-client return. Record deliberate differences in capabilities. Keep offline projects usable through network loss and never discard originals to meet a quota.

Every implementation batch should update [the work log](work-log.md) with revisions, tests, failures, evidence location and untested hardware or listening. Re-run `node tools/platform/check_workflows.mjs --desktop` and compare status changes to the previous audited commit. Mark a row Local only when its stated scope works with evidence. A private test does not authorize deployment. Keep app and website guides aligned with tested source and hold any release for the project release checks.
