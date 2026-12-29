<p align="center"><img src="../frontend/public/icon.png" width="80" height="80" alt="OpenStudio logo" /></p>

# OpenStudio Documentation

OpenStudio keeps documentation task-oriented and close to the code. The goal is
the same pattern used by mature open-source libraries: a small navigation page,
stable guides by subject, executable examples, and one short roadmap instead of
date-stamped implementation diaries.

## Start here

Guides describe this source checkout. Consult the [release notes](releases/)
for shipped behavior; candidate notes and working-tree features are not evidence
that an existing installer contains those changes.

- [User manual](USER_MANUAL.md) — install, configure, record, edit, mix, and export.
- [In-app updates](USER_MANUAL.md#in-app-updates) — installation, unsigned macOS behavior, and recovery.
- [Updater security and migration](updater-security-and-migration.md) — signed metadata, replacement safeguards, older clients, and qualification limits.
- [Implemented features](implemented_features.md) — current feature inventory and caveats.
- [Built-in effects and instruments](free-plugins.md) - architecture, compatibility, reference research and remaining qualification.
- [Automation and plugin state](automation-host-review.md) - supported targets, writing/history, persistence, recovery and remaining native qualification.
- [Runtime hardening](runtime-hardening.md) - audio-device, window/session, recording and failure-recovery contracts.
- [NAM Rack](nam-rack.md) — Guitar/Bass capture workflow, multi-capture selection, DSP/state contract, TONE3000 integration, and release acceptance.
- [NAM optimization history](nam-optimization-history.md) — Prior crackle investigations, retained changes, rejected approaches and the [live test index](nam-monitoring-runs.csv).
- [Keyboard and mouse profiles](input-profiles.md) — built-in DAW profiles, independent keyboard/mouse selection, scoped bindings, and custom profile import/export.
- [MIDI editor](midi-editor.md) — supported editing contract and manual acceptance.
- [Local collaboration prototype](realtime-collaboration.md) — two-member shared placement board, explicit native application, retained conflicts/queues, roles, TLS and production no-go scope.
- [Local speech and experimental cloning](speech-synthesis.md) — Windows installed voices, one pinned local cloning model, protected permitted references, retained requests/audio and cue insertion.
- [Polyphonic pitch research](polyphonic-pitch-research.md) — earlier attempts, bounded ownership probe and no-promotion decision.
- [Audio and runtime QA](testing.md) — deterministic checks and manual release acceptance.
- [Release roadmap](roadmap.md) — only work that is still open or deliberately deferred.
- [Release runbook](release-runbook.md) — packaging and publication.
- [Release smoke checklist](release-smoke-checklist.md) — final build acceptance.
- [Runtime dependency contract](runtime-dependency-contract.md) — optional runtimes and models.
- [Lua API](API.md) — scripting reference.
- [Frontend component map](frontend-components.md) — component ownership, dependencies, styling, and website extraction guidance.

## Documentation rules

1. Document the current product, not the history of how it was reached.
2. Put user workflows before implementation detail.
3. Keep runnable commands beside the behavior they verify.
4. Mark audio evidence as `pass`, `fail`, `diagnostic_only`, or
   `not_asserted`.
5. Never claim subjective tone, naturalness, or commercial-product parity from
   automated metrics.
6. Keep dated investigations in Git history or an issue tracker after their
   decisions have been folded into a stable guide.
7. Prefer links to authoritative source files over copied code.
8. Update the guide and test in the same change when a public contract changes.

Detailed research that remains useful for pitch rendering is consolidated in
`pitch_renderer_research_notes.md`. It is technical reference material, not an
active release plan.

## Branding

[Logo sources and icon generation](branding.md) lists the master image and every app icon consumer.
