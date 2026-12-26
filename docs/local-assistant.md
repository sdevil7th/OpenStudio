# Optional local assistant (development)

Item 23's initial implementation is in the November 12, 2026 working tree after
e989f7af0371e445be88fe5af112bf433fc7d640. There was no assistant implementation
to extend. Existing AI resource ownership, bounded requests, metadata commands,
async batches, project lifetime and undo were inspected first.

## Supported first scope

Open **View > Local Assistant…** or find **Local Assistant** in the command
palette. It is off by default. **Enable optional local assistant** is a local
device preference. This project organizer supports five operations:

- Rename a captured track.
- Rename a captured audio or MIDI clip.
- Color a captured track and all its clips, using the existing track-color command.
- Add a named marker at an absolute time.
- Add a named timeline section (region) over an absolute interval.

The model proposes a plan; it never invokes application functions directly.
Plans have at most eight actions. Names are limited to 80 characters, colors to
six-digit hex and times to the captured permitted range within the first 24 hours.
Unsupported operations, unknown fields, invented targets, unchanged names/colors,
conflicting target actions and malformed output reject the plan. Invalid actions
are not silently removed from partly valid plans.

## Local service and context

Install/start Ollama and a local GGUF text model separately, following the
[official setup guide](https://docs.ollama.com/quickstart). OpenStudio does not
install models or start that service. **Check local models** reads the model list
at 127.0.0.1:11434; choose an installed entry. No custom host, redirect, cloud
fallback or automatic model download is supported. Before each request, native
code rechecks the tag and model details, rejecting advertised remote/cloud
models and entries without local GGUF metadata.

Select **1–8 tracks containing at most 16 clips in total**, then **Capture selected
tracks**. Review the exact JSON in **Context sent to the local model**. It contains
aliases such as T1/C1, names, track types/colors, clip times, tempo, meter, cursor,
edit range and permitted end time. It does not read/send media-path fields,
audio, plugin state, project notes, lyrics or project titles. Identifiers and
validation fingerprints stay in the application. Item names and user requests
are intentionally sent as text.

Enter a request using the aliases, such as “Rename T1 to Lead vocal and add a
Chorus section from 16 to 32 seconds.” **Generate proposal** sends one stateless
request through the [Ollama chat API](https://docs.ollama.com/api/chat). There is no
arbitrary tool, script, shell, URL, filesystem, plugin or transport access. The
app validates JSON against its allowlist regardless of model instructions or
text embedded in item names.

Requests ask for CPU-only execution, 4,096 context tokens, up to 1,024 output
tokens, zero temperature and unload after completion. These are server options,
not measured memory guarantees. The external service manages its own process,
models and configuration. Native HTTP responses are bounded to 512 KiB; proposal
text to 16,000 characters; sent context to 12 KiB and user text to 2,000 characters.
Discovery/model checks have five-second limits and inference a two-minute limit.
Large, slow or incompatible models can fail; no particular model/hardware pair
has been qualified here.

OpenStudio serializes assistant inference with generation, separation, setup and
memory-management jobs. A retained idle music worker is retired before planning.
This runs off the audio thread. Start while playback/recording/export are stopped.
Starting playback, recording or project replacement cancels pending frontend work.

## Review, apply and undo

**Review proposed changes** lists exact names, before/after values and absolute
times. Nothing changes until **Apply reviewed changes**. Empty plans are shown
as no supported edits. Moving the selection cannot redirect captured targets.
Changes to captured metadata, timing context, ruler/composition data, missing
items or project identity reject stale proposals. Locked/frozen targets,
clip/marker locks and busy/recording state prevent the relevant edits.

Accepted edits run through existing ordinary metadata commands as one
ASSISTANT_EDIT batch. A later rejected step rolls back completed commands; the
existing batch manager retains incomplete rollback evidence if rollback fails.
**Undo assistant edit / Redo assistant edit** affect only the next assistant batch,
preserving marker/region IDs on replay. Close the window for ordinary global
history shortcuts; text fields retain text editing. Supported metadata changes
use normal project persistence. Device preferences/proposals are not added to
the portable project schema.

## Cancellation and recovery

Closing leaves its application-owned request running. Reopen to review progress
or **Cancel planning**. Cancellation uses the exact request ID; cancelled, late
or foreign replies cannot become applied edits. Disabling also cancels. The
external service may continue briefly after its HTTP connection closes;
OpenStudio does not kill an independently managed server.

After repeated lost replies, an uncertain state blocks new dispatch.
**Recheck owned request** polls that request without cancelling another.
A matching terminal reply or native confirmation that no request is running
releases frontend ownership. There are no automatic generation retries.

**Local recovery receipts** keep the last ten attempts across projects on this
device, bounded to 256,000 serialized characters. They retain model, prompt, target IDs, fingerprint,
validated proposal, outcome and errors, without audio/media-path fields. The UI
shows only the current project's records. Pending attempts load as **interrupted**
without automatic inference/edits. **Restore proposal** reconstructs current
targets and revalidates fingerprint and actions before review. **Reuse request**
restores text/model only; capture current context and generate explicitly.
Receipts are not sampling checkpoints, portable history or executable Undo across
restarts. Cache-write failure warns without discarding the current in-memory
proposal or normal project Undo.

This scope does not mix, change audio/MIDI content, create/remove tracks, move or
delete clips, load plugins, render, change tempo or promise general chat quality.
On November 25, the Windows Debug WebView completed a real local Qwen2.5 1.5B
GGUF request through Ollama. A disposable track kept its original name until
**Apply reviewed changes** and recovered it with **Undo assistant edit**. This
was one model and one rename workflow. Wider hardware and model acceptance
remain unasserted. Native/provider contracts, transactions and mocked-browser
evidence are separate in [dated qualification](testing.md#optional-local-assistant-november-12-2026).
