# Private project file compatibility

One `.osprivate` file protects a complete Studio ZIP. The recovery code is generated from 32 random bytes. The importer uses a non-extractable AES-256 key with [Web Crypto](https://www.w3.org/TR/webcrypto/#aes-gcm). Keep the code separate from the file. Anyone with both can read it. There is no account restore or independent sender verification. The browser's active workspace remains separate and unencrypted by this feature.

## Layout

All integers are little-endian. The format uses the browser's [AES-GCM implementation](https://developer.mozilla.org/en-US/docs/Web/API/AesGcmParams) with a fresh random 12-byte IV and a 16-byte authentication tag on each encryption. Only ZIP payloads above 16 MiB use the new record format. Earlier builds cannot open these new files.

| Signature | Body |
|---|---|
| `OSPRIV01` | Legacy message. The eight signature bytes are authenticated as additional data. A 12-byte IV precedes the encrypted ZIP and tag. Previously exported files up to 72 MiB remain readable in a single operation. |
| `OSPRIV02` | The signature, 16-byte random file identifier and uint32 ZIP length form a 28-byte header. Records follow sequentially. Each holds the IV, up to 4 MiB of encrypted ZIP data and the authentication tag. The final record uses the exact remaining byte count. |

A record's additional authenticated data is the complete header followed by its zero-based uint32 ordinal. The reader verifies the expected enclosing size before decryption and releases a ZIP only after all records authenticate. It then uses the normal project parser and audio validation. The overall file must fit within 1,152 MiB. The project reader separately limits the WAV source payload and metadata.

## Folder backups

The folder worker checks the 256 MiB capacity before creating a backup. A project too large for the folder can still be exported independently to a chosen destination. Folder delivery to any other device is unverified.

New folder ledger entries record a `pages:` prefix followed by the ordered SHA-256 hex digests of consecutive 4 MiB ciphertext slices, separated by commas. A readback must match the original byte count and every digest. The worker also checks the private file's authentication tags before marking a backup complete or relying on it during pruning. Legacy whole-file hashes are supported only for the earlier file-size range.

## Development checks · 27 December 2026

Run `npm --prefix frontend run test:web -- web/sync web/longfiles` for compatibility, malformed records, missing bytes, reordered records, changed metadata, cancelled file decoding and retention checks. `node frontend/web/longfiles/smoke.mjs --private` exercised a 23,041,413-byte ZIP through private export, ledger readback, verification, reopening and sample comparison on Chromium, WebKit and Firefox. All 5,760,000 samples matched on each browser. Largest individual Blob read was 4,194,332 bytes. This limit describes individual reads, not the memory consumed by the browser's Blob storage or the complete editor. The same command accepts `--full` for a separate 15-minute run.

The automated checks cover local browser behavior only. The format has no external security audit or physical-device qualification.

The folder worker tests in `web/longfiles/folder.test.ts` passed both capacity cases. An oversized source stops before the first audio read. A ZIP that fits while its encrypted envelope would exceed the allowance by one byte stops before writing or pruning. Both checks emitted a blocked status for the scheduler.
