# OpenStudio personal sync

Use this optional companion to work on one encrypted Studio project across computers. The editor saves locally even if the companion, network or storage service is unavailable. The companion runs on your computer. It never needs an OpenStudio account or a hosted relay.

## Before connecting

- Use Studio in a secure browser with a writable directory picker. Choose **Session options → Project library & backup → Desktop companion**. The normal Synced folder option is separate for users who already run Drive for desktop or another directory service. Never combine both methods in one folder.
- **[Google Drive](studio_sync/drive.md)** requires a desktop OAuth client in your own unbilled Standard Tier project. Use the same client and personal account on both computers. This path is for an actively edited working project. Google requires prior written permission for [Drive API backup](https://developers.google.com/workspace/drive/api/terms). The companion provides no such backup mode. The app cannot read your Google billing enrollment. Do not enroll in a paid tier.
- **[Hugging Face](studio_sync/huggingface.md)** requires one dedicated, private Storage Bucket on your free personal account, a fine-grained bucket-only token and the Hugging Face S3 credentials created from that token. Check permission to store the selected content and remaining personal storage before setup. The companion refuses detected paid or public configurations. It never creates an AWS account or turns on paid capacity.
- Start with a disposable project. A successful local test does not guarantee account access or multi-day renewal. Test a restore before relying on the remote copy. Export an editable ZIP independently before changing versions. A phone, iPad or browser without a supported folder picker can still exchange a private project file manually. The separate direct Google Drive & Hugging Face option on web and Android needs a configured authorization service. Use distinct destinations.

## Prepare the companion once on each computer

Extract the companion ZIP to a trusted directory, or use the OpenStudio repository root. The package contains source and instructions. You need Python 3.12, a private terminal and an unlocked native OS credential store. On the development Mac keep this directory, cache and environment on the verified the external SSD. For macOS and Linux run these commands from the package root.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r tools/platform/sync-requirements.txt
python tools/platform/sync.py --help
```

In Windows PowerShell use `py -3.12 -m venv .venv` and use `.\.venv\Scripts\python.exe` in place of `python`. On Linux the Secret Service must be available in the user's desktop session. The companion has no plaintext credential fallback.

1. Choose **Start with this project**. Keep the recovery code separate. Anyone with the code and folder can read or change the project. Your files include recordings hidden by trims. Select a local parent directory. Wait for a complete local version. The command needs the generated **OpenStudio Sync** subfolder, not its parent.
2. Follow the linked provider instructions. Use `--setup` once and enter the folder code only at the private prompt. Run without `--once` to keep watching. The companion detects local commits, polls for changes on the second computer and retries network interruptions. Inactive macOS and Linux [start-at-login exports](studio_sync/login.md) are optional. Do not run two watchers on the same directory.
3. Wait for a verified version. On a second computer run that provider's `--setup --join` command for the existing destination with a new empty local directory. Once complete, use **Connect an existing project** with that directory and the same recovery code. Subsequent runs need only the provider and the local folder.
4. An active session stays open when another device sends changes. At startup the editor can adopt a single new verified version descended from the last local one. The previous workspace becomes the recovery copy. Choose **Keep my local version** during setup to disable that behavior. Pending local edits, incomplete recordings, stale reports and conflicts prevent automatic adoption. Review diverging branches in Studio.
5. Before moving or disconnecting, wait for delivery. Stop the watcher, disable any login entry, and use the provider's `--disconnect` command. Disconnect the folder in Studio too. These are separate grants. A disconnect does not erase saved music or revoke other devices. The appropriate provider guide explains remote revocation.

## Recovery and limits

The application uses immutable encrypted audio pages of up to 4 MiB and encrypted revision manifests. It publishes audio before dependent revisions, checks provider bytes and reuses unchanged pages. It never uploads unrelated files or the companion's local ledger. The service can observe the object names, sizes, number of transfers, network and account information. The companion can decrypt the project and needs to run only on a trusted computer.

The default remote poll is 150 seconds. The local watcher coalesces changes. A report is an encrypted statement from a computer holding the recovery code, not proof of identity from a provider. It must be recent and match the current project and head. A normal watch automatically retries transient errors. A permission or storage failure can require operator action. A missing verified object pauses transfer instead of propagating a deletion. Keep every branch until you have checked the original folder.

Keep the hidden `.OpenStudio.osledger` in the working folder. Never copy it between devices. If a previously connected folder loses this record, the companion stops. Preserve all copies and export any local-only edits. Check for missing remote files before reconnecting. Use a fresh empty folder and join the checked project instead of deleting the old folder or its remaining records.

If two computers edit separately, open and review each version in Studio. To resume a single line, open your preferred current branch and choose **Use current mix for everyone**. Confirm only after every computer has updated. The new version uses that mix unchanged. Earlier versions stay recoverable. Other branches' edits are not blended into the chosen audio. Another computer on a different branch must explicitly open the chosen version. A later offline change can create another conflict. Older companions do not understand the resolution manifest.

A working directory pauses at 512 versions, 1,152 MiB or the object or metadata limits, or earlier at provider quota. Private shared history is never pruned automatically because an offline computer may still depend on it. Export and verify a project before starting a fresh folder. Deleting a clip, disconnecting, revoking an account and erasing shared data are different operations. This tool never charges for overflow or deletes cloud objects.

## Development verification

The package contains no account credentials, no music and no preconfigured provider. Source checkout checks use `python -B -m unittest discover -s tools/platform -p 'test_sync*.py'`. After building the web editor, set `STUDIO_PYTHON` to the companion interpreter and run `node tools/platform/check_sync.mjs`. The disposable browser fixture compares a complete stereo export on a second device with intercepted provider transports. Real sign-in, live storage behavior and long-term reliability still require account-specific tests.
