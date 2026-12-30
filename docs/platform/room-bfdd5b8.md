# Private room checkpoint on bfdd5b8

Development work on the web and mobile branch, 29 December 2026. All tests used disposable metadata under the external QA folder. The service remained on 127.0.0.1. No account, live room, external media or deployed service was used. No hosting or recurring cost was added.

## Changes and review

- The local operator can move a room between private database paths on the same volume. Both files use SQLite rollback journals. A single transaction activates the new room and retires the previous one. Existing paths, linked files, unknown tables, WAL mode and invalid foreign keys are rejected. See the [operator instructions](../../services/community/README.md#move-a-private-room-to-a-second-local-host).
- The room checks the active host and the current session within the write transaction. Recovery invalidates saved roster actions and ownership offers involving the recovering member. A move preserves accepted roles, rejects outstanding invitations and requires fresh sign-in.
- Independent staff review identified an initially active empty destination during initialization and an exception path that could have committed the first of several moderation changes. The implementation now stages a disabled schema in memory before writing it out, and aborts the enclosing transaction on moderation failure. A second review accepted both corrections. The status command reports retired or incomplete rooms with a fixed message.
- The first new moderation test expected HTTP 200 for creation of a report. The service correctly returned 201. The assertion was corrected. Simulated failures during retirement and moderation verify that neither database nor the cases are partially changed.

## Evidence

| Check | Result |
| --- | --- |
| Node 24 community service suite | 33 passed, including seven recovery and move checks |
| Chromium, WebKit and Firefox with the verified local Studio bundle | All three passed two restarts, a second host on a distinct port, refusal by the old host, account recovery, appeal history and deletion |
| Separate operator process | Passed explicit move, old-host refusal, private status, stable feed sequence and a second move |
| Actual separate computers, abrupt power loss, physical phones and live accounts | Not tested in this checkpoint |

Run `node --test services/community/*.test.mjs` and `node services/community/check-room.mjs frontend/dist-web --handoff` from the app root. Logs are in `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/auth-bfdd5b8/` as `room-handoff` and `room-web`. The browser run used the existing verified build. No UI change was required for the operator command.

## Workflow scope

| Workflow | Verified here | Still outside this checkpoint |
| --- | --- | --- |
| 85, 90 | Accepted memberships, block visibility, ownership offer cancellation, duplicate session retirement, operator move and revision refusal | Separate computers, concurrent independent hosts and offline replay |
| 86 | Account recovery and revocation of old access | Peer media transport, physical device interruption and remote NAT traversal |
| 88, 91 | Search by credits, private links and expiry after a move | Public feed, hosting, external recommendations and open invitations |
| 92, 94 | Read receipts, idempotent reply retry, follower and visible comment counts | Push notifications, external listener counts |
| 93 | Moderation rollback, appeal state and account erasure verified across hosts | Independent operational staffing and removal from third-party sites |
| 95, 96 | Private entries, curator access, featured state, expiry and removal | Public verification, external contracts and paid opportunities |

The retired source is deliberately retained. Its historical records and any independent backups remain the operator's responsibility under their retention and erasure policy. Never restart an old host binary against it. The browser checks use separate loopback host instances on this Mac. This checkpoint does not establish general remote service readiness.
