# Private Studio room

Development-only multi-user service. The normal Studio bundle and the public website make no room requests. This separate local host binds only to 127.0.0.1. It enables **Artist preview → Room** only on its own copy of the verified web build. The local **My release**, **Discover** and **Safety** workflows remain separate. No public posting, cloud deployment, paid provider, external email, shared music storage or link playback service.

## Development changes · 29 December 2026

- **Private bands** supports one owner and a roster of up to eight people. Invitations expire after a day. A transfer requires a matching offer and acceptance. An editor can change the shared phase. Membership grants no project access, publication or moderation rights. Blocks, owner erasure and stale actions are checked at the host.
- Private shares can expire after 1, 7 or 30 days. The next authenticated operation processes due removals. A stopped local server runs no timer. Removing a room link cannot remove external audio, prior downloads or another person's copy.
- Discovery includes credits. Reply counts cover visible comments only. Marking an item read uses a receipt tied to that reply. Removal and a later reply cannot revive an old receipt. Reviews also bind to one showcase submission. The counts are private room activity, with no outside listener tracking.
- Run `node --test services/community/*.test.mjs` at the repository root. The isolated browser and restart checks use `node services/community/check-room.mjs frontend/dist-web --restart`. Independent hosts do not federate or share accounts.

## Operating the private host

Use Node 26 LTS and the existing web build. Choose a dedicated absolute path ending in `.sqlite` on a private disk and keep that database out of the code and the web build. Protect it like any local account database. In this Mac workspace use a private folder on the verified the external SSD volume.

```sh
node services/community/server.mjs invite "$ROOM_DB" moderator
node services/community/server.mjs invite "$ROOM_DB" member
node services/community/server.mjs serve "$ROOM_DB" frontend/dist-web
```

The invitation command prints a single-use code to a private terminal. Do not collect invitations or recovery codes in logs. Open the printed loopback address with separate browser profiles for each participant. Use synthetic details and disposable links during development. Do not forward the port. Ctrl+C stops the server.

- **Join** with the invitation, a unique handle and an artist name. Save the new recovery code privately before submitting. Invitations expire after 24 hours. Members cannot set their role. Sign-in uses the current recovery code and a freshly saved replacement. It rotates the code and retires the previous session. The new code is generated locally before the request so loss of a successful response does not lock out the user. A session expires after 24 hours or on sign-out. Losing the last recovery code prevents re-entry.
- **Share** requires a saved preview with a matching artist name, reviewed metadata and a fresh rights confirmation. Only an approved external listening link, title, artist name, credits and tags can cross from a preview. Never include private file endpoints, project identifiers or media. A stale preview is refused. Nothing is resubmitted automatically.
- **Browse** chronological links, search by handle, name, title or tag, follow artists, save playlist links, react and comment. Blocking hides both parties from each other and removes follows and matching playlist entries. Refresh to see changes. Links are copied out explicitly. The host never fetches them.
- **Report** a track or comment with a category. The moderator queue excludes reporter identity. Moderators cannot decide cases about their own content or anything they reported, even through another person’s report. The queue excludes these items before it fills a page. A removal suppresses the content on following reads and prevents resubmission of the same recording link, even after deleting the account. An independent moderator can reverse a removal while the item still exists. Unpublishing removes the local listing and its comments. It cannot remove the original on an external host or recall earlier copies.
- **Profile, data and account** edits the profile, exports the member's own data and removes the room account after handle confirmation. Erasure revokes access and cascades to releases, comments, follows, blocks, reactions and saved links. Anonymous case records and digests of removed links remain to preserve takedowns. Device projects, cloud storage and local release sheets are unaffected.

## Removal appeals

**My removals and appeals** shows a member's own removed tracks and comments with the reason categories. The member may submit one explanation up to 500 characters per removal. This text goes into the local room database. Avoid putting private contact information there. No notification, email or external link request is sent.

**Review appeals** shows eligible cases only. The content owner, reporters and anyone who previously decided a report on the item are excluded. The host checks this at decision time. **Restore item** dismisses the removal reports and lifts the track link restriction in one transaction. **Uphold removal** keeps it hidden. Restoring a comment does not restore a removed parent track or override a block. Members can check the outcome by reopening their removals and can export their own appeal records. Removing a track, deleting a comment or erasing the creator account retires the corresponding text.

The updated host creates the appeals table when opening the room. Earlier databases remain readable by the status tool. The aggregate `appeals` field counts pending, overdue and missing independent reviewers. Cases opened before yesterday UTC hold new posts. Regular request limits cover submission. Moderator review uses the room's reserved capacity. A staffed, independent moderator is still needed to resolve cases. These local checks do not enable a public service.

## Check capacity locally

Use `node services/community/status.mjs "$ROOM_DB"` on the host with an existing private room database, including while the server is stopped. It opens SQLite read-only and prints aggregate JSON. It never starts the server or creates a room. A missing database, incompatible schema or clock earlier than a recorded budget day fails the check.

- `postingHolds` lists missing moderation coverage, overdue reviews and exhausted request or reporting capacity. `daily-report-limit` lasts through the current UTC day. `report-storage-limit` means the retained cases have reached the room ceiling. Reviewing or dismissing a case preserves its record, so the storage hold persists. Do not erase records to resume posting. Check item limits, account limits and permissions separately.
- `capacity` counts current artists, unexpired invitations, releases, comments and recorded cases. `moderation` counts moderators, pending cases and cases opened before yesterday UTC. `needsIndependentReviewer` counts distinct pending tracks or comments where all current moderators are authors or reporters, or no moderator is registered. If it is nonzero, arrange independent coverage through a separate moderator invitation. The count does not reveal the affected accounts or content.
- `daily` shows the shared request counters against their ordinary and reserved ceilings. The ordinary and total ceilings share a counter, as do reports and moderation. Do not add their remaining values. Daily counters reset at UTC midnight. This reports the local room's limits only and does not read any hosting account.

## Technical boundaries

The [host](server.mjs) accepts same-origin JSON POSTs up to 8 KiB with an exact origin and host check, no CORS and no shared sync cookies. The browser keeps the opaque session in session storage. The [room](room.mjs) stores digests of high-entropy credentials, binds roles and ownership server-side, and uses bounded parameterized SQLite commands. It shares the [release parser](../../frontend/web/creator/releases.ts) with Studio and uses the [moderation queue](moderation.mjs) for reports. New shares and comments pause without a moderator account, with an overdue moderation case or when the room cannot take new reports. The check runs during the write. Existing successful submissions can be confirmed again. The hold leaves review, withdrawal and account controls available within their own limits. A deleted comment ID with a retained case cannot be reused. A moderator account alone does not prove human coverage.

Capacity is 25 artists, 50 outstanding invites, 500 active tracks, 20 comments per track and 2,000 total comments. Daily limits include 128 unauthenticated requests, 350 ordinary requests per artist and 2,000 ordinary requests overall. Safety and account controls can use the remaining room allowance up to 2,500 requests per UTC day. The moderation module also has independent limits of 500 retained cases, five new reports per reporter per UTC day, 1,000 authenticated daily moderation commands and 50 commands reserved for reviewers. SQLite has a 4,096-page database ceiling. These limits cannot reserve resources through every failure.

The loopback host is suitable for development on one computer. It has no Internet or LAN deployment, verified public identity, passkey login, external account portal, staffed appeals process or hosted audio. Public enrollment, new sites, public moderation and publication require separate review.

## Development log · 28 December 2026

```sh
node --test services/community/*.test.mjs
node services/community/check-room.mjs frontend/dist-web
node services/community/check-room.mjs frontend/dist-web --restart
```

Fifteen server tests passed across the moderation store and authenticated service. Three browser checks used real local HTTP and a transient SQLite database with isolated artist, listener and moderator profiles. Chromium, WebKit and Firefox verified the invitation flow, approved sharing, comments, follows, playlists, reports, moderator removal, a compact listener layout and deletion. The harness rejects non-loopback requests. Initial WebKit and Firefox POSTs carried a null Origin and were rejected. The client now sends only the local origin as referrer, preserving exact server validation. Vite retained its existing chunk-size warning. The browser and server were stopped after the checks. Logs on the external SSD under Developer/Builds/OpenStudio/platform-qa/community. Physical device behavior, external service operation and public launch remain unverified.

## Room showcases

A moderator can open one 14-day showcase for original tracks, instrumentals or works in progress. Members choose one of their already shared links and explicitly submit it. The curator cannot enter. Submissions appear only to the submitter and curator until selected. The shared track itself retains its existing room visibility. Selections are room-only and carry no badge, payment or rights transfer.

The curator can remove selections and the artist can withdraw a submission. Closing the call, deleting the curator, removing a shared link or blocking the curator clears the applicable entries. Expiry is reconciled on the next authenticated feed, showcase or data export request. The existing moderation, blocking and account limits apply. Running `node services/community/check-room.mjs` uses an isolated in-memory room. No public service or outbound delivery is required.

## My links

Refresh the private room to see your visible releases, follower count, likes and replies from other members. The activity list shows at most ten recent visible comments. The service queries current rows at read time, applying reciprocal blocks, removals and visibility before displaying activity. Private playlists and self-reactions are excluded. This view does not collect playback events or create an independent message archive. The service remains invitation-only and has no push or public analytics dependency.

## Recovery after host restart

The optional `--restart` test creates an isolated SQLite file under the test temporary directory and binds the server to loopback. It closes the host and database, reopens both at the same address, and signs a synthetic listener into a fresh browser profile. The test checks that playlist and comment state survive, the former session is retired and the previous recovery code no longer works. It erases the temporary listener, restarts the host again and verifies that the replacement code cannot revive a deleted account. It checks the remaining artist's counts, SQLite integrity and references. The temporary directory is removed at the end. The test accepts no existing room database.

All three engines passed the restart checks on the `3c71a34` bundle. The service remains local to its host. These checks cover orderly restarts. An abrupt disk failure, separate computers, public identity, external moderation staffing and public uptime remain untested.

## Move a private room to a second local host

Use the matching Studio bundle and room service for showcase submissions. Start the updated service on the existing room once to add the submission table before moving it. Close older clients, stop the service and follow the steps below. An older bundle cannot submit or withdraw safely. Refresh the updated bundle before retrying.

The move preserves comment receipts and existing showcase selections. It retires artist submission permissions and replaces curator decision receipts. Review the latest listing after reconnecting. A removed, expired or re-entered listing requires a new review.

One operator can move a current room between two private SQLite paths on **one local volume**. This is an offline operator command. There is no network transfer, public address, shared project storage, federation or automatic replay. Both hosts keep the existing loopback restriction. An operator needs access to both paths and their private parent folders. Use Node 26 LTS on a Unix system with rollback journaling. Keep both folders outside the served bundle, owned by the operator and accessible only to that account.

1. Let members finish saving and confirm that each has their latest recovery code. Reopening an account rotates the code. A missing code cannot be replaced by the operator.
2. Stop the existing service. Use the updated local service on the original database before moving if the room predates this feature. Do not run an older version against the retired database. Choose a new absolute path ending in `.sqlite` inside a private folder on the same volume. Neither an existing destination nor a symlink is accepted.
3. Check the original room, perform the move once and verify both paths.

```sh
node services/community/status.mjs "$ROOM_DB"
node services/community/handoff.mjs --move-private-room "$ROOM_DB" "$NEW_ROOM_DB"
node services/community/status.mjs "$ROOM_DB"
node services/community/status.mjs "$NEW_ROOM_DB"
```

4. The old status check should explicitly report a retired or incomplete room and exit with code 1. The new status check must succeed and show the expected active counts. Start only the new host.

```sh
node services/community/server.mjs serve "$NEW_ROOM_DB" frontend/dist-web
```

Every member signs in again with a recovery code. The move retires browser sessions, unredeemed invitations, pending band invitations and ownership offers. Accepted roles, visibility, blocks, reports, appeals, private link metadata, expiry, receipts, usage limits and showcase decisions follow the room. A band member signing back in also invalidates earlier roster commands and any ownership offer involving them. Refresh before proposing a new transfer.

If a move fails, inspect both paths with the status tool. A failed preparation can leave an empty or disabled destination. If only the original is active, use that original and a new unused path for any retry. If neither status is conclusive, leave both hosts stopped. Preserve the files and any SQLite journals together for recovery. Keep the retired database private. It still contains historical account and room data. After checking the new host, retire that old copy under the operator's local retention and erasure policy. Later account deletions on the active host cannot reach old files or backups.

For isolated development checks use `node --test services/community/*.test.mjs` and `node services/community/check-room.mjs frontend/dist-web --handoff`. The latter adds two host restarts, a second loopback port and a new browser profile to the existing service tests. It accepts only the verified bundle and creates its own disposable databases.

### Private activity and expiry

**My links** shows reactions and read state per visible link. The personal export includes the same release-level counts under `releaseActivity`. These exclude the owner's own reactions, blocked people and removed content. They do not measure external plays or visits.

The feed returns a relative lifetime bounded by the session, the current showcase and visible link expirations. Going offline or leaving the page hides room details. Reopen or refresh before using them again. The browser also checks expiry on wake. Moderation views have a separate lifetime of at most five minutes. A successful moderation action still shows its confirmation if the ordinary feed reaches its quota. No automatic background refresh or hosted telemetry was added.

**Feed, activity and roster checks**. The server caps each feed view at five minutes. A shorter session, visible link or current call can end it sooner. The client also limits the band roster by visible invitation deadlines. **My links** shows when this device checked the displayed activity. Refresh after expiry or an offline interruption. These limits bound how long an old view can stay on screen. Each protected operation still checks the current permissions.

**Copy link** requests a fresh same-origin visibility check. When the browser cannot copy directly, the verified field remains available for up to 30 seconds, subject to earlier expiry. A URL already seen, opened or copied cannot be recalled. The visibility check does not record a play or a visit.
