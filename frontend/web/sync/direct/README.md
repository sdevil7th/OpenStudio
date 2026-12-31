# Direct automatic sync

Development build · 31 December 2026. This editor path runs on web, the iPhone and iPad Home Screen app, and Android phones and tablets. The private web pilot at [Studio](https://studio.openstudio.org.in/) is restricted to the approved Google and Hugging Face testers. The private sign-in service also admits the [registered Android debug build](../../../../apps/android/README.md#google-drive-authorization-builds). Drive uses native consent through Google Play services. Hugging Face opens the account in the external browser. The ordinary APK has no Google authorization client. Keep the iPhone and iPad Home Screen app open for transfers. Public sign-in is inactive. Enabling a provider requires the [operator setup and release checks](../../../../services/authorization/README.md). Until then, keep using local saves, private files or a configured [desktop companion](../../../../tools/platform/sync-guide.md).

## Connect one working project

1. Open **Session options → Project library & backup → Google Drive & Hugging Face**. If an existing folder connection hides this choice, first verify delivery, export a private copy and disconnect the folder.
2. Choose **Connect Google Drive**, or select **Hugging Face** and choose **Connect Hugging Face**. Open sign-in from Studio. Verify `auth.openstudio.org.in` in the browser. In the same browser you can normally confirm the connection to either service without typing a code. If asked, enter the eight digits from Studio within ten minutes. Use **Need a sign-in code?** if they are hidden. Ignore codes or links sent by someone else. Review permissions and enter your password only on the provider's site. Return to Studio.
3. With a track in the project, choose **Sync this project**. Save the **project recovery code** outside Studio in a secure place before continuing. It protects the whole project, including original recordings hidden by trims. Studio cannot reset it. Choose whether to open verified updates on a clean restart. Select **Start automatic sync**.
4. Leave the editor open and idle until the panel confirms delivery. For longer saves, **verified parts** counts the pieces checked so far, including unchanged pieces Studio can reuse. Even at **final checks**, wait for **synced** before switching devices. On another device connect the same provider account, select the destination under **Open from**, enter the project recovery code and choose a verified version. Check the audio before relying on sync. Use **Browse other projects** to switch. Existing projects use individual consent. Only the active project syncs.
5. To move from the optional companion, open the verified project and connect a fresh destination. Keep the original until you have restored and checked the new copy. Drive access can differ between OAuth clients. Hugging Face direct and companion layouts differ. Never point two sync methods at the same location.

## Choose a default for future sessions

After signing in, choose **Use Google Drive for new sessions** or **Use Hugging Face for new sessions**. Save the separate library recovery code securely. It opens every new project made with that setting. Do not share it with collaborators. Existing project codes remain valid. The per-project encryption key is derived from this code, the provider, owner and destination identifier. The setting belongs to one login on this device.

Choose **New session** to use the default or **New local session** to make an exception. The first track queues setup. Empty sessions do not create cloud storage. Ordinary imports into an enrolled session sync with that session. Opening another ZIP, a restored workspace or an existing project never enrolls it by itself. Check for a synced status before switching. Use **Keep future sessions local** to remove the default. **Stop syncing this project** disconnects only this project. Signing out clears that account’s default. Keep old codes after switching accounts.

**Manage Drive history automatically** is optional for new projects. The updated reader is required. Ordinary projects keep their complete history. Hugging Face keeps its remote history and clears only disposable local manifest cache entries. Storage caps still apply.

## What runs automatically

- Edits save locally first. The editor batches changes, checks for remote versions while visible and idle, and resumes on reconnect or reopen. Keep it in the foreground for transfers on iPhone and iPad. Playback, recording, device sleep, a closed browser or a full account can delay sync. Choose **Sync now** for an immediate retry when idle.
- The [Android editor](../../../../apps/android/README.md#direct-personal-project-sync) also requests background work for queued edits. Android decides when a suitable unmetered network, battery and storage are available. Only the periodic schedule persists across reboot. The one-time catch-up does not. After force stop, reopen Studio. A scheduled job does not prove a transfer succeeded. The native Quick recorder is separate.
- On a clean restart, the optional update setting can adopt a single verified successor on the current branch. The prior workspace stays recoverable. Pending edits, a recovered take, older versions and independent edits require review. New versions never replace an open session automatically.
- In the [development preview](../../../../docs/platform/instrument-sync-checkpoint.md#personal-cloud-accounts), the startup check waits up to two minutes for a direct provider. When the launch screen can offer a local fallback, each newly downloaded, decrypted and verified project part renews that two-minute wait. The total limit is 30 minutes. The progress count covers distinct parts. Studio checks the cloud head again before accepting the result. Repeated messages and metadata do not extend the wait. Choose **Open local copy now** to cancel the check before Studio commits an update. If the check times out or is cancelled, review cloud versions before editing locally. A transfer can take longer to finish on the sending device. Wait for its synced status before reopening elsewhere.
- Review competing versions before choosing **Use current mix for everyone**. This selects one mix and retains earlier versions. It cannot combine the audio. A disconnected device can create a new branch later.
- Sync pauses at 512 versions, 1,152 MiB or an earlier provider limit. A missing or changed file, a revoked grant, or an unavailable authorization service can also pause it. Check the status, keep a private export and resolve the cause before reconnecting. Studio never buys capacity. Managed Drive cleanup is restricted to eligible superseded history.

## If two devices fill the project at the same time

Two devices can each save a different mix into the last available slot. Studio can still list and open both versions if the files pass verification and stay within the recovery limits. Choosing a mix also takes space because Studio saves the choice as a new version.

1. Keep both local projects and the original project or library recovery code. On each device with unsynced edits, choose **Project library → Export private copy**. Store the new **Recovery code** separately before choosing **Save encrypted file**.
2. Verify each export with **Open private copy** in an empty browser profile or an empty workspace on another device. Check that your latest edits and audio are there. Keep the originals if verification fails.
3. Pending edits prevent switching versions, even after export. If **Sync now** still cannot finish, use **Stop syncing this project** in the library only after verifying your backups. In the provider panel choose the original destination under **Open from**, enter the original project or library code and choose **Find cloud versions**.
4. Compare and export the verified versions you want to keep. Check each file before starting a fresh sync destination for the chosen mix. Leave the old folder or bucket intact. Deleting individual files there can break several versions.

## Privacy and free usage

Google Drive uses the limited `drive.file` scope for private working projects. The operator must keep the OAuth project on an unbilled Standard Tier. This feature provides no general Drive backup service. [Hugging Face](huggingface.md) requires a private personal Storage Bucket, permission to store the material and confirmed free payment status. Review the billing information permission, which can extend to your organizations. A paid or unverifiable account cannot start transferring.

The authorization service handles OAuth grants and renewals. The device sends encrypted project data directly to the storage provider. The provider can observe account, file identifiers, sizes and activity. The app remembers the device session and project keys locally. Clearing browser or app storage can lose unsent music and remembered access. Keep independent copies and use a trusted device. Local recordings remain ordinary app data.

**Stop syncing this project** stops the current connection. **Sign out** in the provider panel removes that device's sign-in. Both preserve previously stored music. If sign-out is interrupted or a device is lost, revoke access through the provider. Google account revocation can affect other devices. See [authorization and retention](../../../../services/authorization/README.md) for details.

## Foreground save recovery · 38c7a82

Studio saves locally first. A direct cloud save with no worker activity for ten minutes pauses that worker. Token requests count as progress. Studio waits for an in-flight checkpoint before scheduling recovery from the durable grant and revision. A stalled save waits at least one minute before automatic retry. Existing provider holds, authorization failures and offline status still apply. This timer cannot run while the browser suspends the page. Reopen Studio in the foreground and check the sync status before moving to another device.

The recovery timer never authorizes deletion. Keep the recovery code off-device. The same project may have conflicting versions after devices edit offline. Review the versions before resolving a conflict.

## Testing a stalled foreground save

After building the web editor, run `OPENSTUDIO_CHECK_SYNC_STALL=1 OPENSTUDIO_CHECK_ARRANGEMENT=1 node --test tools/platform/check_direct.test.mjs` from the repository root. This uses a synthetic mixed project, isolated credentials and intercepted provider endpoints. The test suppresses delivery to a save worker and shortens its inactivity alarm to 200 ms. It waits for the real persisted retry interval after a reload. The second browser checks the resulting split. The normal test without the stall option still covers Android delegated work. The accelerated month test uses `OPENSTUDIO_CHECK_SYNC_MONTH=1`. Neither test requires a live account or simulates seven elapsed days on physical devices.
