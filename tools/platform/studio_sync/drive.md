# Google Drive working projects

This optional desktop companion exchanges one selected, editable OpenStudio project between computers while it is running. The editor continuously saves the project into an encrypted local folder. The companion sends new content and receives other devices’ changes. Independent edits can create several versions. Review them in Studio. Stopping the companion leaves local editing available. This does not require a hosted relay, an OpenStudio account or an App Store subscription.

## Eligibility

- Use your own private My Drive folder created during setup. Use this connector only when choosing Drive as the working home of the project. Google requires express prior written consent for API backup of app or user content. The companion has no Drive backup, library mirroring, publishing or public sharing mode. Keep ordinary backups local. Confirm the use case with Google before a broader launch. [Google Drive API terms](https://developers.google.com/workspace/drive/api/terms)
- Use your own Google Cloud project with the Drive API enabled on the free Standard Tier. Do not connect a Scaled Tier or metered project. Google documents that Standard Tier usage cannot generate Cloud charges. The Drive file scope cannot inspect API billing enrollment, so the companion requires explicit confirmation. It checks the account’s reported storage limit and current usage, refuses unknown capacity and pauses on quota errors. It never enrolls you in billing, changes storage plans or pays for additional quota. [Drive API usage limits](https://developers.google.com/workspace/drive/api/guides/limits) · [Drive storage quota](https://developers.google.com/workspace/drive/api/reference/rest/v3/about)
- Register a dedicated **Desktop app** OAuth client and download its JSON to a private folder outside the project. Choose only `https://www.googleapis.com/auth/drive.file`. Use this same client and Google account on each computer. Sign-in uses your normal browser and a short-lived 127.0.0.1 callback, a one-time state value and PKCE. The app checks the Google account ID and project folder on subsequent syncs. [Desktop OAuth instructions](https://developers.google.com/identity/protocols/oauth2/native-app) · [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
- Keep the code, OAuth client and Google tokens out of the project folder, public issues and logs. The code and refresh credential live in the native OS credential store. The adapter never sends these credentials to the editor. Google can observe the random object names, sizes, timestamps and account activity. Keep the folder private. Do not move, share, rename or delete individual objects in Drive.
- This is a development build. Live Google sign-in, a multi-day renewal trial and provider approval are outstanding. Google limits refresh tokens for external OAuth apps in **Testing** status to seven days for this scope. Plan a reconnect after expiry or revoked consent. [Google token lifetimes](https://developers.google.com/identity/protocols/oauth2#expiration)

## Set up

Use a supported desktop browser with directory access. Use the companion’s own Python 3.12 virtual environment and install its optional dependencies there. On the development Mac, keep private scratch, test data, dependencies and caches on the verified the external SSD volume. Run commands from the OpenStudio application checkout.

1. Choose Google Drive under **Project library & backup**. Set up the selected working project in a local directory outside any other file-sync service. Keep the 43-character recovery code separately. Wait for the editor to finish writing the initial version.
2. Replace the paths below. Select the exact project folder containing `OpenStudio.osmirror`. The command asks for the code privately and opens Google sign-in. Only use these flags if the eligibility conditions above hold.

```sh
python3 -m pip install -r tools/platform/sync-requirements.txt
python3 tools/platform/sync.py google --folder "PROJECT_FOLDER" --setup --primary-workspace --standard-tier --client-json "CLIENT_JSON"
```

3. Keep the displayed Drive working folder ID. Wait for the companion to report a verified version. On a second computer, start with a dedicated empty folder, the same recovery code, client and account, and this folder ID.

```sh
python3 tools/platform/sync.py google --folder "SECOND_FOLDER" --setup --join --drive-id "FOLDER_ID" --primary-workspace --standard-tier --client-json "CLIENT_JSON"
```

4. After verification, connect the downloaded existing project folder from Studio. Allow time for delivery before editing on another computer. Each companion watches local edits and checks for changes while running. Stop with Ctrl+C. Resume without `--setup` on each computer. Adding `--once` runs a single pass.

```sh
python3 tools/platform/sync.py google --folder "PROJECT_FOLDER"
```

5. Disconnect the editor folder in Studio and stop its companion before forgetting a connection. Remove this local profile only with the command below. Existing files remain on both sides. To reauthorize a project, use the second computer command with the original local folder, original recovery code and existing Drive ID.

```sh
python3 tools/platform/sync.py google --folder "PROJECT_FOLDER" --disconnect
```

To revoke Google access across devices, add `--revoke-google` to the disconnect command **before** removing the local profile, or remove the OAuth app in Google Account settings. Revocation can invalidate other devices using this Google project. If the revocation request fails, retry it or disconnect locally and use Google Account settings. [Google revocation behavior](https://developers.google.com/identity/protocols/oauth2/native-app#tokenrevoke)

## Reliability and scope

The adapter uses [pre-generated IDs](https://developers.google.com/workspace/drive/api/guides/create-file#use_a_pre-generated_id_to_upload_files) and [multipart uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads) for bounded encrypted objects up to about 4 MiB. It records the ID before sending and checks an independent listing after the reply. Interrupted transfers resume at object boundaries. A stale response or lost acknowledgment retains the reservation. Four unresolved reservations pause further new writes until reconciled. Drive allows duplicate file names. An ambiguous listing stops sync and retains both copies. No application code tries to overwrite or delete an existing Drive file.

The companion checks private ownership, edit capability, app-specific metadata, parent membership and the [Drive file version and SHA-256](https://developers.google.com/workspace/drive/api/reference/rest/v3/files). It rechecks content bytes before publishing a dependent revision. It does not follow authentication redirects or expose a permanent network listener. Credential revocation, full storage, a missing file or changed visibility can require intervention. Review both versions after conflicts. Keep a local copy before changing the account or working directory.

## Development log

27 December 2026 · Added Google Drive working-file authorization, delivery, local disconnection and optional grant revocation. No personal media, cloud authorization, real Google API request or billing changes. The first early-expiry test found that an account lookup did not refresh the bearer. Added one controlled refresh on HTTP 401 and reran the suite successfully. Added a delayed-listing check to retain the reserved ID until the server indexes the upload.

Run `python3 -B -m unittest discover -s tools/platform -p test_sync_drive.py -v` in the companion environment. Ten cases passed, including a real loopback callback with an invalid state followed by a valid one, a synthetic HTTP transport for Google, two independent working directories through the CLI, reconnect, non-overwrite, changed visibility, changed owner, quota, stale listings, damaged data, dropped acknowledgments and local versus provider revocation. The test uses isolated credential-store fixtures. It does not qualify Google interoperability or OS keyring behavior.
