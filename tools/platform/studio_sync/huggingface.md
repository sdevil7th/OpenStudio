# Personal Hugging Face Storage Bucket

The optional [desktop companion](../sync.py) transfers one encrypted Studio project between a local **Synced folder** and an existing private [Storage Bucket](https://huggingface.co/docs/hub/en/storage-buckets). Leave it running on each participating computer for automatic transfer. The browser keeps saving locally if the companion is closed. Opening a conflicting version is a review action. No OpenStudio server, AWS account, hosted worker or public repository participates.

## Before connecting

1. Use a dedicated private bucket in your own free user namespace. Disable CDN prewarming. Do not use an organization, shared bucket or paid storage. Keep all other sync programs out of this directory. Use this connector only for content you have permission to store and that is allowed by the [Hub content policy](https://huggingface.co/content-policy).
2. Check your remaining account storage in [Hugging Face settings](https://huggingface.co/settings/billing). The published [free allowance](https://huggingface.co/docs/hub/en/storage-limits) is shared across your private Hub storage. The scoped token cannot show reliable account-wide remaining space. Studio stops at the local project limits of 1,152 MiB and 512 revisions, or earlier on a provider limit. It has no upgrade, credit purchase or billing path. Only pass `--confirm-private-free` after verifying the account, quota and permission for the project.
3. In [Access Tokens](https://huggingface.co/settings/tokens), create a separate **fine-grained** personal token for this device. Give it read and write access to only that bucket. Leave unrelated permissions off. The [token guide](https://huggingface.co/docs/hub/en/security-tokens) describes the single-bucket selection. On that exact token, use **Generate S3 credentials**. Keep the HF token, HFAK access key ID and one-time secret private and together in a password manager. The [gateway guide](https://huggingface.co/docs/hub/en/storage-buckets-s3) explains how these credentials inherit the grant.
4. Use the companion Python environment with [its requirements](../sync-requirements.txt) installed. Unlock the supported OS credential store. Use a private terminal, without recording or debug logging. Never put the recovery code, token or secret in a command, a shared folder, a support log or a project.

The companion checks the [Hub account response](https://huggingface.co/.well-known/openapi.json) before transferring project files. Both `isPro` and `canPay` must be explicitly false. If the account reports a billing mode it must be `prepaid`. A free account can still be refused if the Hub omits payment status. Keep saving locally in that case. Do not add a payment method or grant broader token access.

## Connect, resume and disconnect

Use the app repository root and the companion's Python interpreter. Replace the example paths with the actual dedicated local directories. The first path must be the Studio-created subfolder containing `OpenStudio.osmirror`. Keep its recovery code separately. The companion asks for it and the three Hugging Face credentials through hidden prompts.

```sh
python tools/platform/sync.py huggingface --folder "/path/to/OpenStudio Sync" --setup --bucket artist/project --confirm-private-free
```

To bring the same project onto a second computer, create an empty local directory. Set up a second device token for the same bucket and use the original project recovery code.

```sh
python tools/platform/sync.py huggingface --folder "/path/to/empty-directory" --setup --join --bucket artist/project --confirm-private-free
```

After verification, open that directory in Studio's existing-project folder flow. Allow delivery to complete before selecting a revision. Check the device status and versions on both computers. The companion can run without an open editor, but it sees only edits already saved to the local folder. Ctrl+C stops this process. Resume with the same path and no setup flags. Add `--once` for one pass.

```sh
python tools/platform/sync.py huggingface --folder "/path/to/OpenStudio Sync"
```

After stopping the running process, remove local authorization with the following command. Revoke the device's dedicated token in Hugging Face settings to withdraw access at the provider. Keep the separate project recovery code and check your local copy before deleting anything yourself.

```sh
python tools/platform/sync.py huggingface --folder "/path/to/OpenStudio Sync" --disconnect
```

A lost device, expired grant, changed account or replaced bucket requires review. Revoke the old token. After local disconnect, re-enroll with `--setup --join` only when the existing remote project matches. Disconnect preserves local and remote project files.

## Transfer boundaries

- The [Hub OpenAPI schema](https://huggingface.co/.well-known/openapi.json) supplies the identity, private visibility, account and scoped-grant fields. The companion pins the account ID, owner, bucket ID and fixed `openstudio/v1/` prefix. A changed grant, payment capability, Pro account, public bucket, extra permissions, unavailable identity, unexpected object or failed readback stops sync. The bucket's private flag and grant are checked at each pass and again during long transfers. Do not change visibility or permissions while syncing.
- A matching account and bucket are checked with the user token. The object requests are independently authorized with the S3 pair. The client cannot independently prove that the pair was generated from that same token. Supply credentials from one exact grant. Missing or changed API fields can prevent verification. Actual live responses, permission renewal and service limits require an authorized trial.
- The adapter allows the fixed Hub metadata endpoint and HF gateway only. S3 requests use the installed SDK. Pages use conditional creation to prevent overwrite. List and download versions, byte limits and encrypted project readback are checked before publishing a dependent revision. Filenames, counts, sizes, transfer times and access patterns can be visible to the provider. The recovery code and transfer ledger remain local.
- A local rate budget slows large transfers. A [Hub rate limit](https://huggingface.co/docs/hub/en/rate-limits) triggers a delayed retry. Interrupted transfers reconcile existing objects before sending missing parts. No automatic remote delete is issued. Preserve shared history and start another project directory when capped. Existing copies still count toward your account quota.

## Development log

27 December 2026 · Implemented the scoped private-bucket transport and OS vault enrollment. The first ambient AWS profile test prevented client initialization. Isolated ambient config and credentials, then verified the fixed endpoint with an intercepted signed request. Added request pacing, bounded reads, conditional publication, failed-acknowledgment recovery, two-computer transfer and restart checks. All 14 offline tests passed with Python 3.12 and botocore 1.45.8 in the external QA environment. No account credentials, public upload, hosted service or paid resources were used. Evidence lives under `platform-qa/hf_storage/tests.log` on the external SSD. Real bucket access, multi-day delivery and independent account-side revocation are unverified.

```sh
python -B -m unittest discover -s tools/platform -p test_sync_huggingface.py -v
```

27 December 2026 · A follow-up audit found that omitted payment capability passed the original account check. Reproduced the omission and postpaid cases with synthetic account responses. Added a strict payment check and confirmed that failed revalidation also blocks the next object request. All 15 adapter tests and 46 companion tests passed. Local evidence is in `platform-qa/hf_storage/{billing-red,billing-green,all}.log`.
