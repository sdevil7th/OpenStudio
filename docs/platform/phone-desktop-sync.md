# Move a song between phone and desktop

Private development workflow on 29 December 2026. Use the same approved Google Drive or personal Free Hugging Face account on both devices. Each project links to one provider at a time. OpenStudio uses your private storage. The pilot authorization service handles sign-in. It does not receive project audio.

## Direct sync in the Mac Debug build

1. On the phone or web, open **Project library & backup → Google Drive & Hugging Face**. Connect one provider, sync the project and store the recovery code somewhere private outside your project. Keep an editable local archive before your first desktop mix. Wait for **Synced**. Enable **Open verified updates on a clean restart** if you want a verified new mix on return.
2. On the Mac open **File → Project Manager / Media Pool… → Cloud sync**. Select the provider, click **Connect**, enter the eight digits on the OpenStudio authorization page in your browser and approve the account. Return to the app and click **Check sign-in**. Do not paste the recovery code on the authorization page.
3. Choose the existing project. Match the provider's folder or bucket label because the title is encrypted. Enter the recovery code once, agree to sync this copy and choose a private folder with room for the WAVs. The new `.osproj` opens locally. If the open dialog was cancelled after downloading, use **Open cloud project… → Open linked copy**.
4. Play the reference track to hear the phone mix once. Its supporting sources start muted. Mute the reference before remixing those sources. You can apply the full desktop tools to this project. Preserve it and the media folder. Untrimmed audio may exist in the sources. To retain editable phone MIDI, patterns and mixer state, also keep the phone version.
5. Make a normal **Save**, then stop playback, recording and the practice click. Keep the song active until Studio verifies the upload. The app waits for edits to settle, renders the stereo master and sends the mix and supported timing. It omits the click, desktop files, plug-in state and private local paths. A recovery backup or Save As does not link a new path automatically.
6. Reopen a clean linked phone session or check its cloud versions. The new desktop mix is a locked stereo track. Add an overdub and let Studio sync. On the Mac the active linked song checks periodically while idle. For an immediate check choose **Check for updates**. **Open phone update** moves the link to a fresh local project. The previous desktop mix and native plug-in chain stay in the old folder. Review any waiting local save before switching. There is no automatic merge into that chain.

To start on Mac, save locally, connect the provider and choose **Sync this project…**. Keep the new code, confirm and select **Enable automatic sync**. Use **Sync mix now** to retry. If a render was interrupted, ensure no other window is rendering before clearing it. A lost code prevents opening an encrypted copy on another device. Keep independent backups. **Stop project sync…** unlinks one file. **Disconnect** removes the account and all its links on this Mac. Neither removes cloud projects.

### Choose how the phone update opens

Use **Open phone update** for the phone sound. The helper creates a new collected copy with the stereo reference active and the supporting sources muted. Mute that reference before remixing the sources.

When the phone adds audio over a matching desktop print, **Open with desktop tracks** can preserve the desktop arrangement. This option requires the same saved, collected desktop project with project-relative media, a descriptor up to 8 MiB, no intervening local save, and audio on each added track. It downloads that phone revision again. Keep space for the new tracks alongside the original project.

- Studio checks the saved descriptor and the reviewed phone version. If either changes, review the update again. Confirming an unsent desktop save applies only to that pair of versions.
- The new sibling keeps the original tracks and serialized plug-in state. It adds muted audio tracks at their phone positions. Unmute them as needed. The old desktop print is excluded. Mobile instruments, sends, automation and routing do not become native plug-ins.
- Both projects use the original collected media. Keep it in place. A missing, empty or symbolically linked dependency blocks this route. This check does not detect edits inside an existing source file. Plug-in availability and playback still depend on the local installation.
- The selected project becomes the linked copy. The original file stays intact. A later desktop save sends a fresh stereo mix to the phone. Keep both editable originals and check the result before retiring any copy.

### History on Drive

Creating a link on Mac defaults to permanent history. **Manage Drive history automatically** selects the managed format. In that format, the Mac only moves eligible files from its own verified saves to Drive trash, after confirming the latest mix. The initial version, recent saves and other writers’ files are protected. The choice for an existing managed project affects this Mac. Other writers can still maintain their own history. A failed cleanup can resume after a later verified save. The mix stays uploaded. Allow space for at least 29 versions before the first retirement and a delay before unused audio pages qualify. The 1,152 MiB project cap can be reached sooner. Trash counts toward Drive storage. Hugging Face remains append-only.

### When a connection stops working

A failed or cancelled desktop render may leave a hidden `.OpenStudioMix-…wav` in the project folder. Clearing an unfinished render retires its reservation. Studio leaves unverified files alone. If an older interrupted upload lacks its saved audio identity or timing, save again to make a fresh mix. Keep the local files until you have verified the result.

- On web or mobile the first upload saves the project key and provider reservation on this device. Reopen **Google Drive & Hugging Face** and reconnect the original account to resume. Studio checks for new versions again after downloading **Open latest** or **Open branch**. If the list changed, refresh it and choose again. **Compare** reads the selected version without replacing the workspace.

- If the desktop lost confirmation of a finished upload, **Retry queued mix** checks the earlier mix and its audio before clearing it from the queue. If a newer phone version exists, use **Check for updates**. When multiple versions compete, resolve them in Studio on the phone or web. The Mac keeps later local saves and does not choose a branch for you.
- If an upload stopped partway through an already linked song, try **Retry queued mix**. When the phone has saved a newer version, use **Check for updates**. Review the named WAV and the phone version. Only tick **Stop retrying this mix** if you want **Open phone update** to move sync to the new copy. The previous desktop project and hidden `.OpenStudioMix-….wav` stay together on this Mac. The interrupted WAV may never have reached cloud storage. Already uploaded chunks can still count against your provider quota. This choice leaves them untouched. To keep the original link, leave the box unticked. Closing the panel leaves a pending review in place.
- If the staged file, downloaded audio, saved project or phone version changes during review, Studio can stop the switch. Recheck both copies. Use **Restore a separate local copy** if necessary. A missing initial upload cannot use this path until a first mix has been verified.
- If devices saved independently, review competing versions in the phone or web editor first. When the other branch wins, a linked desktop may download it for review. Check the choice in **Cloud sync** and tick **Keep this project on my Mac and sync the chosen version** before **Open chosen version**. Studio preserves the original desktop folder. The interrupted mix warning takes precedence when both apply. This path does not transfer native tracks or automatically replace your project.
- Use **Retry Drive history cleanup** after a managed upload if history was deferred. It checks the current version, writer, consent and clock before cleanup. A missing Trash permission leaves older files in place. The button cannot free space in a Hugging Face bucket.
- **Sign-in needed** keeps your link, recovery key and queued mix. Choose **Reconnect**, use the same account and click **Check sign-in**. The app refuses another owner. A temporary error setting up a folder can retry up to three times while the confirmed setup panel is open. Cancel stops a scheduled retry. Verify the status before leaving.
- **Restore a separate local copy** is available under **Open cloud project…** for a linked song. Use it if you moved the local folder or a downloaded WAV is missing. Enter the recovery code and choose a parent folder. The fresh project stays offline and the existing automatic link keeps its place. Studio checks the media for a waiting phone update before adopting it.
- **Stop project sync…** and **Disconnect** discard verified waiting temporary mixes. A changed or unverified file can remain in the project folder. A failed remote sign-out needs review in your provider's settings. Closing a panel never signs you out.
- On the phone or web, cancelling a replacement sign-in preserves the prior keys. For older installations, open a linked song first so the app can check the account. Keep your codes before explicitly signing out.

**Limits.** This client is only in the private Mac Debug bundle. Windows, Linux and release builds retain the manual route. The app needs to be open, online, idle and signed in to send. Native project descriptors must fit 64 MiB. The transfer is a stereo reference plus compatible timing, up to 30 minutes including at most three seconds of effects tail. The app will pause on silence, clipping, unsupported timing, ambiguous history or insufficient storage. A paused transfer can leave a hidden local render beside the song. The pilot uses existing Free quotas. Drive's eligible history can use reversible cleanup. Hugging Face history consumes the user's free quota and is retained. No automatic billing upgrade is available.

## Manual transfer on other builds

**Availability.** The new controls are in the private builds for app commit `343ea14`. The hosted pilot has not been updated. Direct browser sign-in is restricted to the approved Studio origin. Opening a downloaded preview or running it on localhost will not activate sign-in. While using the private APK, you can also choose the desktop ZIP on the phone, transfer it privately to the computer, then copy the collected descriptor and WAV back and choose **Bring back desktop mix** on the phone itself. This requires manual file movement. Keep the native files private. The Android picker and the combined browser flow have different test coverage.

### Start on the phone

1. Save the song and connect its storage. Keep the recovery code separately. A new device needs the same account and the project or library code to decrypt the song. Never include the code in screenshots or the project folder.
2. Enable **Open verified updates on a clean restart** if you want updated versions to open on return. Wait for **Synced**. Keep any unsent local work until the project has verified. Avoid editing the same song on two devices at once.
3. Open the matching Studio web build on the computer. Sign in to the same provider, open the existing destination with its recovery code and check the song and latest edits. Save an editable Studio ZIP before any destructive remix.

### Open the full desktop DAW

1. In the browser choose **Export → Desktop mix + tracks · ZIP**. Extract the whole archive, keeping the media folder beside **OpenStudio-reference.osproj**. Open that file in the desktop app.
2. Press Play. **Studio mix reference · Mute before remixing** carries the stereo master. The other tracks start muted so the sound is heard once. Keep the reference as a comparison. Mute it before unmuting tracks for a remix. **Desktop arrangement · ZIP** skips the reference when individual tracks are the priority.
3. Use normal desktop editing, routing, instruments, plug-ins and recording. Save the desktop project and the files it uses. Keep the project identity from the export. Use a fresh export if the portable song has changed in the meantime.

The tracks are an audio arrangement. Instruments and rack effects travel as audio. Recreate any routing, native instruments, automation or effects needed for a new mix. The initial meter and tempo map can travel to the arrangement. Later meter changes stay in Studio. Keep the original portable project for its MIDI, patterns and tool settings. Archives can include source material beyond clip trims. Keep them private.

### Return to the same song

1. Stop playback, finish any edits and save in the desktop DAW. Open **Project Manager / Media Pool… → Prepare for phone…**. Choose a local destination with space for a collected copy and a stereo WAV. Wait for completion.
2. In the same linked browser project choose **Export → Bring back desktop mix**. Select **session.osproj** and **StudioMix-….wav** from the same collected folder. Keep the original filenames. Choose **Check files**, read any timing warning and confirm the destination. Only the mix and timing travel back. The collected project and plug-in state stay on the computer.
3. Wait for **Synced**, then reopen Studio on the phone with no unsent edits. If automatic opening is off, go to **Project library & backup**, open the linked provider, tap **Sync now** and choose the verified **Latest** row under **Versions**. If the update does not appear, check that both ends are linked to the same project and review any conflicting versions. Do not replace unsynced work to force a refresh.
4. The returned stereo track is locked. Add new takes and send an overdub archive back to desktop. Keep using the desktop project as the authoritative multitrack mix. To return to the earlier portable arrangement use Undo during this session or the saved copy in Project library on the importing device. Verify that copy before clearing browser data.

## Limits and recovery

- Without a direct desktop link, native Save writes locally. It does not update Drive or Hugging Face. The two browser transfer steps are explicit. Automatic sync runs for the linked Studio project after confirmation and depends on available provider quota, valid credentials and a running client. A recovery code is required even if the account is accessible.
- The return checks the project ID and filename against the saved timestamp. This catches folder mix-ups. It cannot prove a WAV was unmodified or that every edit since the original export is included. Review the current song before confirming. Resolve conflicting cloud versions first.
- The print starts at zero. It is 48 kHz stereo float without normalization or click, with up to three seconds of additional effects tail and a 30-minute total ceiling. Long reverb may end early. The collected descriptor must fit 8 MiB. Device memory, storage, decoded media and project limits can make the practical duration shorter. Silence, unavailable media, invalid audio and incompatible projects need correction before return.
- The stereo reference avoids rebuilding a potentially different signal chain on each device. Equal decoded samples do not guarantee equal speakers, Bluetooth processing, native plug-in behavior or listening quality. Keep both originals. No provider receives the native project through this action.

## Verification

Live private Google Drive covered encrypted Mac browser → Android, offline edit, reconnect, restart, earlier and current versions. Private Hugging Face covered Android → Mac browser → real headless JUCE collection and render → browser → Android. The two-second synthetic reference matched its source. After a −6 dB edit and 131.5 BPM return with three seconds of tail, both 240,000-frame channels on Android matched the native render by digest. The [work record](work-log.md) distinguishes this from interactive desktop GUI tests, real song audition and longer qualification. The [native harness](../../tools/platform/native_phone.py) runs without customer audio or cloud access.
