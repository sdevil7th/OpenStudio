# Private collaboration

Private client `3c71a34` · 28 December 2026. The [exchange](../../frontend/web/collaboration/Exchange.tsx) uses separate encrypted Studio files. No account, API, relay, uploader or paid service is needed. Send each file through your own private channel. Send its code separately. A name or address in the note cannot verify identity. Access to an exported copy cannot be revoked.

## Share tracks

1. In **Session options → Private collaboration**, choose **Invite a collaborator**. Enter the names, a note and the tracks the recipient should edit. Check permissions, including muted clips. Choose **Save encrypted invitation**. Keep the original project, invitation and code for the reply.
2. The collaborator chooses **Open an invitation or review takes**, selects the .osjob and enters the separate exchange code. Review the sender, note and clip previews. **Open editable copy** switches to an independent local project. Preserve existing work before switching.
3. Record, import or edit a take. While the editable copy is open, select the same invitation file and code. Choose **Prepare a reply**. Select only the tracks to send, enter a note and use **Save proposed takes**.
4. Back in the original project, open the proposed takes file with the same code. Inspect the comparison, listen to individual clips and check which tracks to accept. **Add selected takes** creates aligned tracks in one Undo step. A changed project offers **Keep as muted alternatives**. A different project is refused. Neither workflow overwrites an existing track.

By default an invitation copies approved tracks, names, start frames, visible mono or stereo clip spans, starting tempo, channel levels, pan and mute. Each span becomes separately editable audio. Dry recordings, hidden trim regions, patterns, effect recipes, desktop paths, mixer groups and automation stay behind. The sender's base fingerprint covers the full editable archive, including source audio, but no full project is sent in its place. Transfers are capped at 128 MiB of clip audio before container overhead. Preview plays up to 12 seconds per clip at reduced level. Adding approved takes to an already synced project follows that project's ordinary storage settings.

## Invite a private remix

Choose **Invite a private remix** on the invitation form. Enter the source title and credit, check both names and confirm that you can authorize this private use of the selected tracks. Both editors must read exchange version 4. The named participant may send a remix back to the owner. Publication and onward sharing require separate permission. A participant can retain and copy audio once they have the file and code. Confirm names and permissions independently.

The invitation and take reply carry the original revision and participant names. The editable copy receives a credit in **Project Settings → Project notes**. Accepting the returned tracks adds that credit to the owner's notes once. If the notes would exceed the project limit, the editor leaves the project unchanged. Original project notes, including any previous credits, are excluded from an ordinary new invitation. Keep acknowledgements separately when preparing a release.

## Share instrument patterns

1. Select a track in an invitation or reply. **Sending audio only** is the default for tracks with complete patterns. Expand **Review available patterns** to check clip names, positions, instrument voices, tempo, note counts and any MPE or control data.
2. Choose **Include editable patterns** for each track that should carry notes. This sends the complete eligible patterns on that track, including instrument settings, velocities, per-note expression and controller changes. Clear the track to reset consent. Split, trimmed or processed patterns transfer only the included audio span. Fades and mutes do not redact that audio.
3. Check **Sending audio and editable patterns** before saving the encrypted file or using **Send over local network**. Both people need the updated editor. Pattern sharing uses exchange format 3. Keeping it off retains the original format or format 2 for selected cues and grid settings.
4. In **Review received patterns**, check the list before opening or accepting the tracks. Select the clip and choose **More edits → Edit pattern** to work on the returned notes. After changing a pattern, reopen the invitation to reply and choose what to share again. Accepted takes are separate tracks. Undo or Redo applies to the entire acceptance.

The [private test results](instrument-sync-checkpoint.md#collaboration) cover two browser profiles on a single Mac. A received pattern is portable Studio data. It does not include the sender's native plug-in state.

## Development log

Four unit cases in [transfer.test.ts](../../frontend/web/collaboration/transfer.test.ts) verified edit boundaries, base and source comparisons, exact frame placement, durable IDs, damage and wrong keys. [Two-profile tests](../../frontend/web/e2e/collaboration.spec.ts) passed Chromium, WebKit and Firefox, including the 320 px dialog, an editable copy, reply after restart, Undo, Redo, reload and refusal to add a duplicate. The first Chromium test reloaded before Redo's local transaction completed. It now waits for the updated timeline. Logs on the external SSD under Developer/Builds/OpenStudio/platform-qa/collaboration. Physical devices and audible quality remain unverified.

## 28 December 2026 · Mixer rounds in client a34379b

[Multiple review rounds](../../frontend/web/collaboration/README.md#continue-a-mixer-review) are opt-in when creating a local invitation. The versioned invitation and matching confirmation distinguish this from the original review flow. Each request still needs permission. A locally saved batch can retire the current proposal with a receipt containing only its ID, after which either editor can request another round. The receiver chooses whether to continue. Each batch has a separate Undo action. A lost receipt cannot reverse a saved edit.

## 28 December 2026 · Live review

[Two people on a local network](../../frontend/web/collaboration/README.md#live-review-on-a-local-network) can now exchange selected cues and timestamped notes while listening separately to the same editable project. This uses a direct WebRTC data channel with manual signaling, no server or account. Pairing expires after three minutes and a session after two hours. The peer must opt in to compare the timeline digest. Incoming text is bounded, checked and rendered as text. Only confirmed local saves produce receipts. Temporary cue positions and pairing data stay out of storage. Disconnecting or closing the panel ends the link. A separate local review survives until cleared. Applying selected markers makes one undoable project edit.

Pass on the development branch includes the portable type check and isolated build, 27 collaboration unit checks and nine browser cases across Chromium, WebKit and Firefox. Two independent browser profiles on one machine negotiated real connections, rejected mismatched timelines, exchanged one-shot positions and simultaneous notes, disconnected, reopened saved notes, applied markers, undid and cleared local notes. Evidence is under `Developer/Builds/OpenStudio/platform-qa/editing-de9f3e7/collab` on the external SSD. Separate physical devices, restrictive networks, background suspension and subjective listening remain unverified. Nothing was deployed.

## Share the grid and selected cues

In **Invite a collaborator**, enable **Include tempo changes, time signatures and accents** to send the full musical grid. The recipient gets the opening signature and accents plus tempo and meter changes at their original sample positions. Click volume, custom click samples and printed-track references stay private. The new grid is offered automatically in a reply to an invitation that included one. Turn it off before sending to omit it.

Open **Markers and regions** to choose which names, colors and time boundaries to include. This is optional even with the grid enabled. Project notes, other markers and original marker IDs stay on the sending device. These options use the second exchange format. For older clients, leave both options off. Earlier files remain readable.

A collaborator can return **Save marker reply** with no audio by selecting one or more markers and leaving all tracks unchecked. The original invitation and code are required. The receiving musician reviews each proposed marker independently and can select **Add selected markers** without accepting any takes. A mixed reply can be applied in one project edit. Existing identical cues cannot be added twice.

Studio keeps the owner's tempo and meter when accepting a reply. Changed timing in a shared grid offers muted alternate takes. Marker times stay absolute, so review them against the latest project. Undo restores the entire selection. Applied markers travel with project saves and connected sync.

In a paired live review, select notes while stopped and choose **Add markers and continue review**. Each batch has its own Undo step. The other person can continue sending notes and has independent control over what to keep.

## Verify a private return through direct storage

With a current web build, run `OPENSTUDIO_CHECK_REMIX_SYNC=1 OPENSTUDIO_CHECK_ARRANGEMENT=1 node --test tools/platform/check_direct.test.mjs`. The fixture uses local authorization and intercepted Google Drive and Hugging Face storage. Two owner profiles share a synthetic session. A third isolated guest has no cloud credentials. After the guest returns an editable instrument track, the test compares the invitation credit, participants, terms and source revision on all three copies. It checks that the credit omits the code and both returned notes remain editable after the second owner reopens the project. This does not transmit a real invitation.
