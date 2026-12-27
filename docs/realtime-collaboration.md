# Local shared placement-session prototype

Unreleased desktop changes after `b553971`. This is the bounded
research slice from [the expansion plan](feature-expansion-plan.md#8-realtime-collaboration).
The prototype connects **two clients on one Windows, Mac or Linux computer**.
It has no internet listener and applies edits to the arrangement only after review.

## Supported workflow

1. Open the same project in two OpenStudio instances. Stable project, marker,
   track and clip IDs must match. Save separate project copies if both users will
   save their local arrangements; do not have two instances overwrite one file.
2. In the owner instance, stop transport. Select at most 16 ordinary audio clips
   from at most eight source WAV files, and/or use the project's existing markers
   (at most 64). Open **View > Project Versions & Review…**. Under **Shared placement
   session · local prototype**, enter an author label and explicitly approve sharing
   the marker/selected-clip IDs, labels, positions and source hashes. Choose **Host
   selected placements locally**. No source audio is uploaded by this step.
3. OpenStudio starts an owned local Python TLS service. It needs an installed
   compatible Python with standard `ssl`, `sqlite3` and `wave` modules (supported
   baseline 3.11+). Mac and Linux also need `/usr/bin/openssl` to host and access
   to the login Keychain or unlocked Secret Service keyring for retained data. No Python package/model download, account,
   firewall change or certificate-store installation is introduced. The app creates
   a private seven-day localhost certificate and binds **127.0.0.1 only**. There is
   no public listener. No pre-running Vite/npm/collaboration server is required.
4. Choose an invited member label and **Viewer** or **Editor** (Viewer is the default),
   then **Save private member invitation** to a new `.oscollab` file. Share this
   access file privately with the other local user/instance. **Join private placement
   invitation** imports it. It is a bearer credential, not a public project file.
   Labels identify invitations; they are not verified personal accounts.
5. Both clients now see a live shared board, polled about once per second when no
   request is already pending. The board supports existing marker labels/times and
   existing clip start positions. It cannot add/delete objects, move clips between
   tracks, change trims, FX, routing, tempo, MIDI, recording or transport. These
   remain local. Network messages never schedule an audio callback or silently
   change the arrangement.
6. Edit a row and **Share placement edit**. The request captures that object's
   reviewed version. A peer update does not overwrite an unsent draft or silently
   advance its version: review the new accepted state, then explicitly **Reset
   draft to accepted state** before editing again. Simultaneous requests for the
   same version admit one edit and retain the other as a visible conflict. Different
   objects can advance independently. Accepted edits have one server ordering.
7. **Undo my last shared edit** submits an author-owned inverse, subject to the
   object's current version/last edit. It refuses to erase a peer's later edit.
   Shared Undo is separate from local project Undo/Redo. No shared Redo or full
   collaborative command history is claimed by this prototype.
8. Review the displayed shared revision and its local sources, tick the review
   acknowledgement and **Apply reviewed placements locally** with stopped transport.
   The matching project/object IDs, immutable source hashes and trims are checked.
   Native clip publication must succeed before the arrangement changes. A failure
   restores prior native placements; a failed rollback blocks editing with a recovery
   error. Application is one ordinary project Undo/Redo, preserving unrelated tracks,
   markers, mixer/FX state and routing. A new shared revision requires review again.
   Save/reopen uses ordinary project files; connection credentials are not saved in them.

Plain clips must be unmuted/unlocked on unfrozen Audio/AI tracks, without groups,
takes/comping, warp/stretch/pitch sessions or gain/crossfade envelopes. Existing
clip gain and fades remain local and are preserved. The prototype shares only
their placement, not a sound-equivalent plugin/project snapshot. Existing portable
project/version handoff remains the way to establish a matching local project.

## Explicit media transfer and missing sources

The board includes source content hashes, not local paths or complete project JSON.
Each selected source must be integer PCM16/24/32 mono/stereo WAV at 8–96 kHz, at
most 30 seconds / 8 MiB. Other formats and long sources need an ordinary deliberate
conversion/bounce before this prototype; no hidden transcoding occurs.

**Upload this selected WAV** is explicit. It rechecks the local bytes, then the
service checks the hash, WAV payload, channel/rate/duration bounds, source coverage
and room quota before publishing an immutable content-addressed copy. It does not
overwrite original recordings. **Retain verified audio copy** checks format/size/hash
again before retaining a local copy. Missing or changed room media is visible and
cannot silently substitute different audio. If a local project source is missing,
retain the verified copy and use Project Manager's existing relink workflow before
applying placements. This prototype does not automatically relink a document.

Limits are eight assets / 32 MiB of published room audio, including orphaned
published files from interrupted metadata writes. Temporary upload staging and
SQLite/control files are outside that published-payload quota; it is not a total
disk/RAM cap. Client download retention has its own 64-file / 256 MiB bound and
does not automatically prune files a project might use. Plugin/NAM/IR resources,
private voice references, complete project files and unrelated media are never
collected or uploaded by this workflow.

## Reconnect, permissions and deletion

- Edits enter a local queue encrypted for the signed-in user **before** any network write.
  Reconnect replays the identical operation ID; the server acknowledges a duplicate
  without applying it twice. A reused ID with different content/author rejects.
  The queue survives closing/reopening the app; accepted server state and receipts
  survive a normal process restart through SQLite transactions. This is not a
  physical power-loss/storage-endurance qualification.
- The protocol retains at most 32 queued requests per connection and flushes at
  most four per poll. The UI resolves one pending edit before submitting another.
  Stale edits are not automatically rebased. Review/recheck first; **Discard first
  retained edit** deliberately removes the request. If its reply was lost, it can
  already be accepted on the server; discarding does not undo accepted shared data.
- Closing the panel stops its polling, not the owned service. **Stop this app's
  local host** stops that process tree while retaining data. **Resume retained
  local host** reuses its port/key/database; a port in use, expired certificate or
  missing Python fails explicitly. It does not disable TLS verification, rotate
  trust silently or launch a second owner of the same host. **Recheck shared
  connection** reopens its sealed queue. **Recover owner connection** handles an
  interrupted initial create whose owner reply/connection was not retained.
- Owner/editor/viewer authorization is checked on every server request, including
  duplicate receipts. Viewers cannot edit/upload; owners control invitations,
  revocation and deletion. There are two active memberships (owner plus one guest),
  at most 16 lifetime invitation records and 1,024 accepted edits per room.
- **Revoke member** prevents future reads/writes/downloads for that credential.
  It cannot erase information/files already downloaded, cached or applied by a peer.
- **Delete owned shared room**, followed by confirmation, removes the board,
  operation log, membership records and owned uploaded media and leaves a deletion
  tombstone. It invalidates access. Local projects/original recordings/retained
  downloads are preserved. SQLite cleanup is not a guarantee of physical erasure
  from backups or storage hardware.
- After stopping a deleted host, **Forget stopped deleted host** removes its keys
  and tombstone; an empty interrupted host can also be removed. Active or non-deleted
  rooms are refused. **Forget local connection** separately removes that credential
  and its unaccepted queue, with confirmation. There are at most eight retained
  local hosts and eight retained local connections per user.

## Local security/resource boundary

The account’s OpenStudio data folder holds `CollaborationPrototype/` with `hosts/<id>/`,
`clients/<id>.secret`, `downloads/<hash>.wav`, short-lived `control/` and host leases.
Credentials and queued edits use Windows DPAPI, the macOS login Keychain or
a Linux Secret Service keyring via libsecret. Only the owner can access the host
directory. Windows stores the TLS key with DPAPI and briefly writes a temporary
key file at startup. Startup and shutdown remove that file. On macOS and Linux
the TLS loader reads the encrypted key directly. The native app supplies the
password through a private socket that closes before client requests begin.
SQLite placement metadata and uploaded WAVs have no separate encryption at rest. OS compromise, memory paging, backups and forensic erasure are not
covered. An invitation intentionally contains a portable access token/public trust
certificate, so keep it private and outside project archives/public repositories.

Windows uses ephemeral CNG keys during creation. Mac and Linux use OpenSSL.
Neither method adds a system trust entry. Clients require TLS 1.2+, the invitation's
trust certificate, matching hostname and valid dates. There is no insecure retry,
HTTP redirect, proxy route or external endpoint. Tokens are kept out of the WebView,
argv, project files and logs. Process-owned host leases work across control threads;
helper/process retirement is required before reuse. All I/O/crypto/network work is
on control processes/workers, outside the audio callback.

**The two test instances use the same local account.** That account can access
all of its retained credentials; this is not isolation against another process
running as that account. Membership authorization is a protocol property, not
verified person identity or a tenant-isolation/security certification. Separate-user,
cross-machine and hostile-client operational qualification is still required.

## Go/no-go and stopping point

**Go:** the bounded local shared-planning board, explicit stopped-project application
and its retained-state protocol can proceed to user testing. See
[dated functional evidence](testing.md#local-collaboration-prototype-november-17-2026).

**No-go for production realtime collaboration:** no funded/operated hosted service,
internet/LAN endpoint, account recovery, cross-machine qualification, automated
arrangement co-editing, operational backup/migration, certificate renewal, abuse/
rate-control program, broad commands or live remote audio/jamming is supplied.
Those require separate product/security/operations decisions. Do not start them
automatically after this prototype. No new subscription/storage charge is introduced.

**Not_asserted:** real-user acceptance, physical I/O/listening, installed Release/
Store/macOS/Linux behavior, cross-user/machine networks, sustained service capacity
and physical disk/power-loss faults. **96 kHz/16-sample deadline qualification stays
pending.** No audio-deadline or large-session optimization work was reopened here.

Implementation references: [CPython TLS context/verification](https://docs.python.org/3/library/ssl.html),
[SQLite transaction control](https://docs.python.org/3/library/sqlite3.html#transaction-control),
[Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)
and [CNG ephemeral key semantics](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.cngkey.create).
These describe primitives, not a security certification of this prototype.
