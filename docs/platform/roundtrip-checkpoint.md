# Desktop returns, recovery and private collaboration

28 December 2026 · Private development client `a100816` · Portable Studio and website branch `codex/web-mobile-platform`

## Builds

These private files are under `/Volumes/External/Developer/Builds/OpenStudio`. The Android package is a signed debug pilot. The web ZIP requires a secure origin or a local server. The earlier preview is `a34379b`. Public and pilot websites, store listings, service configuration, billing and desktop source remain unchanged.

| File | SHA-256 |
|---|---|
| `Android/a100816/OpenStudio-Android-pilot-a100816.apk` | `8d53fa35cfb31b124535bf4e4a88546c3cdaf4b046126a74a52def1e5c4fc28e` |
| `Web/a100816/OpenStudio-Web-preview-a100816.zip` | `1ecbab04ef03fcb2cec04dad7a7517e76c23acce7dd5c2fd4553e0558ce06932` |

## Native plug-in return

The [collection and mapping guide](native-interchange.md) applies. Keep both the original desktop session and the editable portable ZIP. The exported ZIP contains private plug-in information. It belongs in a duplicate of the collected folder. Native effects run when opening that project on desktop.

The [test driver](../../tools/platform/native_roundtrip.py) checks the installed macOS VST3 signature, creates a private home and temp directory, and links a [separate executable](../../tools/platform/native_roundtrip.cpp) against the existing Debug objects. The desktop application and its saved-project gate are unchanged. The helper selects the same offline engine, isolated scanner, track FX state APIs, relative media resolver and render path used by desktop. The [portable transfer](../../tools/platform/native_transfer.mjs) uses the built editor with external browser requests blocked.

- **pass** · AmpliTube 5.12.0 VST3 on this Mac. Each of Chromium, WebKit and Firefox mapped a one-second synthetic signal into an empty audio track. The track retained all original fields around the new clip. All 17 exposed parameter values matched the prepared settings, including a deliberately changed control. A new process reopened each reserialized state. All twelve active and bypass renders contained 48,000 stereo frames at 24 bits. Each active render differed from its bypass counterpart.
- **diagnostic_only** · PCM comparisons, run time and reported latency. No conclusion on audible performance or repeated sample equality.
- **not_asserted** · Visible desktop project loading, the vendor editor, commercial preset licensing, actual instruments, CLAP or LV2 return, other vendors, hardware monitoring and listening quality. The helper prepares and restores a known synthetic project with the native APIs. It does not open arbitrary user projects.

Repeat from this repository root on this Mac after verifying the external volume, setting the temporary and compiler caches there and building desktop Debug with CMake Unix Makefiles. The output path must be new, private and under an existing QA folder. Keep native states and recordings outside Git.

```sh
python3 -B tools/platform/native_roundtrip.py "$QA_ROOT/new-return-check"
```

## Sync evidence

The [direct transfer tests](../../tools/platform/check_direct.test.mjs) load two independent browser profiles and a synthetic authorization broker backed by temporary SQLite. Every provider request terminates in a local fixture. The first Chromium profile simulates the Android origin, Google consent and scheduled job bridge. Other profiles use the web origin. Sessions contain a two-second synthetic audio source, a printed clip and editable pitch data.

Each simulated day advances only the broker clock. One provider rejection on each profile forces both to renew access. The first profile edits offline and reconnects. The second starts clean, adopts the next revision and checks the exact clip count. Alternating a split and Undo or Redo allows a final comparison with the original printed PCM. The suite then exercises the normal pending-edit, recovery, per-device defaults and sign-out paths. The month setting also enables managed Drive history and checks that old revisions were retired. Hugging Face never receives a trash request.

**pass** · The final 32-day check ran on Chromium, WebKit and Firefox with each provider. That gives 192 offline edits and verified adoptions across six runs, including 384 forced device renewals. Drive retired eight obsolete fixture records in each browser. Hugging Face received zero retirement requests. The final pitch edit state and stereo PCM checks passed.

The clock simulation cannot establish actual provider refresh lifetimes, weekly availability, rate limits or OS background behavior. Real elapsed time and simulated days are separate measurements. No credentials, live quotas or production records are needed. Use the existing browser environment on the external SSD with Node 26 LTS and the verified web build.

```sh
OPENSTUDIO_CHECK_SYNC_WEEK=1 OPENSTUDIO_CHECK_PITCH_SYNC=1 node --test tools/platform/check_direct.test.mjs
OPENSTUDIO_CHECK_SYNC_MONTH=1 OPENSTUDIO_CHECK_PITCH_SYNC=1 node --test tools/platform/check_direct.test.mjs
```

With the follow-up test driver, set `OPENSTUDIO_CHECK_OFFLINE_SECONDS` to hold the first pending edit offline for an actual interval of up to 86,400 seconds per case. The second profile must still show the previous revision. This exercises real idle timers. Provider responses remain simulated. For example, the following invocation holds one profile for 65 seconds before testing reconnect, refresh and recovery.

```sh
OPENSTUDIO_CHECK_OFFLINE_SECONDS=65 OPENSTUDIO_CHECK_SYNC_WEEK=1 OPENSTUDIO_CHECK_PITCH_SYNC=1 node --test --test-name-pattern='chromium google' tools/platform/check_direct.test.mjs
```

## Collaboration and creator services

- [Private exchange](private-collaboration.md#share-the-grid-and-selected-cues) can carry the musical grid and selected cues. A collaborator can return markers alone without sending audio. Accept only the desired markers or takes. Each batch is undoable. Use two updated clients for this format.
- [Live review](../../frontend/web/collaboration/README.md#live-review-on-a-local-network) can add successive local marker batches during the same pairing. Listeners remain in control of their project. There is no streamed audio or shared cursor control.
- [Removal appeals](../../services/community/README.md#removal-appeals) run on the existing, explicitly enabled loopback host. The original moderator cannot decide their own removal appeal. There is no hosted moderation team, public room or external publishing.

## Next qualification

The [work log](work-log.md) tracks actual results and failure history under `platform-qa/roundtrip-f854ff9`. A week of uninterrupted signed-in sync still requires isolated live accounts, a second device, quota checks and observation over real time. Physical Android and Apple devices, real interfaces and independent listening remain open. Public distribution stays last.
