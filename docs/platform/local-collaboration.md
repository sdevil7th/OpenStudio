# Local collaboration transfer

## Stable review controls in build `929691c`

When two people send review notes at the same time, the first incoming note can add navigation controls. Those controls, incoming playback positions and delivery messages now appear below the draft. A browser regression holds the Send note button down while the other profile sends the first note. On release the control must still be under the pointer, and both people must get a receipt. This uses phone dimensions and real browser data channels.

## Recovery in build `5896dbf`

[Transfer steps](../../frontend/web/collaboration/README.md#send-over-a-local-network) cover a new offer after a connection loss. Only one encrypted prefix can be held in the receiving sheet. A three-minute wall-clock check covers background timer suspension. Resumption requires an exact sealed-file match and new approval from each person. Offset requests are bounded to complete 16 KiB frames strictly before the end of the file. A total mismatch or corrupt prefix fails the ordinary full-file verification. No names, exchange keys or extra cloud copies are saved.

## 28 December 2026 · development log

Added an optional one-file WebRTC path to [Private collaboration](../../frontend/web/collaboration/README.md). It reuses the existing encrypted invitation and proposed takes format. The regular file path stays available. All development checks used synthetic audio. There is no hosted rendezvous, STUN or TURN service configuration, account, messaging system, upload to a storage provider or recurring infrastructure charge.

### Consent and limits

- The sender chooses exactly what to include. Offer and answer texts travel through a private channel selected by participants. The texts can disclose local network information. The app shares one ordered data channel with local host UDP candidates, blocks media descriptions, and requests no microphone or camera access.
- Both devices display an eight-character check computed from the same offer and answer. Users compare it independently. The recipient accepts or declines the advertised byte count and the sender makes a separate send decision. Names and the pairing check provide no proof of real-world identity.
- Peer transport handles an encrypted blob only. It sends the encrypted length and content digest first. The exchange code, filenames, names and notes stay out of the protocol metadata. The receiver verifies the sealed-file header, exact length and a SHA-256 digest over the ordered ciphertext page hashes before acknowledging receipt.
- The existing limits remain 128 MiB of selected audio and 132 MiB for the sealed file. Ordered 16 KiB chunks pause at 256 KiB buffered and resume at 128 KiB. Address gathering is bounded to 12 seconds. Manual pairing and decisions have three-minute timeouts. Once sending starts the idle timeout is 30 seconds and the transfer limit is ten minutes.
- Cancelling, unmounting or receiving an invalid sequence closes the channel and drops incomplete data. An interrupted transfer requires a new offer. A complete file can be saved before review. Opening still requires the separately supplied exchange code, authenticated decryption, project validation and an explicit project action. Delivery never inserts or overwrites tracks.

### Checks

- `npm run test:web -- web/collaboration/` passed 21 tests across three files in `frontend`. The web TypeScript check passed. Fault tests cover malformed connection descriptions, wrong signal types, oversized files, invalid envelopes, cancellation while blocked by buffer pressure, decline, premature data, wrong chunk size, duplicate data, corruption and silent peers.
- `node frontend/web/collaboration/nearby.smoke.mjs` passed Chromium 151, Firefox 153 and WebKit 26.5. Each run used two separate browser profiles at 320 and 1,024 pixels, real local data channels and in-memory pages with the application's security headers. Each declined an offer, then transferred an invitation, rejected a wrong code, opened a separate copy, returned a synthetic track and accepted it explicitly. Both packages exceeded the configured send buffer threshold.
- Early runs found ambiguous labels on prefilled text areas and one WebKit offer timeout. Explicit accessible labels fixed the first issue. A separate WebKit run showed local candidates available and subsequent full runs passed. Network or browser policy can still prevent pairing. Test logs are in `platform-qa/priority-5f2508b/peer-transfer` on the external SSD and omit the exchange code and setup text.
- The initial checks used same-engine profiles on one machine. Later mixed-engine results appear below. This work does not implement realtime co-editing or automatic remote access.

## Mixed browser transfers · 28 December 2026

Use `node frontend/web/collaboration/nearby.smoke.mjs --matrix` for all nine ordered pairings. To choose a single direction, pass two engine names, for example `chromium webkit`. The first creates the invitation and the second sends a take back. The tests run on one computer using two isolated profiles and local data channels. They retain no invitation text, connection description or exchange code in the log.

- **pass** · Each ordered pair of Chromium 151, Firefox 153 and WebKit 26.5 declined one transfer, exchanged an encrypted invitation, rejected a wrong code, opened an editable copy and sent a new take back. The receiving musician must accept the take explicitly. No paid relay, account or network service was used.
- **pass** · With `OPENSTUDIO_CHECK_MAX_TRANSFER=1`, Chromium to WebKit and Firefox to Chromium each sent 128 MiB of selected audio in each direction, plus envelope overhead. The harness checked each sample of the accepted take and source, using a distinct level in each of 128 blocks and opposite signs for the two sources. The sealed packages stayed within the 132 MiB limit.
- **not_asserted** · Two physical devices, OS background suspension, crowded Wi-Fi, network traversal and listening quality. A local transfer can still require the file fallback.

Evidence on the external SSD is in `Developer/Builds/OpenStudio/platform-qa/separator-2650f36/nearby-*.log`.
