# Independent project tabs — November 16 development checkout

The tab bar now retains independent documents. **File > Project Tabs** and the
tab-bar buttons provide New Project Tab, Open Project in New Tab, Close Project
Tab, Save Tab Session and Restore Tab Session. The bar remains available with one
tab. Arrow keys/Home/End select tabs; names and unsaved indicators are accessible.

## Supported workflow

Stop playback, recording and click-only practice before switching. Finish or
cancel render batches, recording preparation, pitch/warp/comp/conversion work,
generation/separation and interchange/production jobs. Insert or discard launcher
capture first. A running native edit must drain before the switch can proceed.

Each document owns its project data, path and dirty state, project Undo/Redo,
selection, timeline view/playhead/loop settings, clipboards, pending in-memory
render queue, plugin Compare state and recovery identity. Device configuration,
preferences, plugin catalogue and recent files remain shared. New Project and
ordinary Open Project still replace the active document; Open Project in New Tab
retains it. Opening an already retained path selects that tab. Save As cannot
overwrite the path owned by another open tab.

Only one native audio graph is active. The departing document's complete available
instrument/input/track/master/monitor FX state is captured. Native edits and editor
writes drain, document editor windows retire (including hidden/prewarmed views),
and graph processing is silenced while the target is rebuilt. Inactive tabs retain
serialized state and media paths rather than running plugin/track graphs. Existing
shared media caches retain their own budgets.

A required media/plugin/native restore failure returns to the previous document
before processing resumes. Its path, dirty state, history and view are retained.
If rollback also fails, processing remains paused and saving/playback are blocked;
restart and open the retained recovery copy or a saved project before saving.
No device settings or plugin installations are changed by switching.

## History, closing and quitting

Project Undo/Redo remains executable while a document is retained in this app
process. Resource history follows verified restored FX identities; matching
requires the retained track, chain, index, plugin path and type. Removing or
replacing a processor cannot rebind its older commands to an unrelated effect.
Alias retention follows live history and is pruned on suspension. Rack and host
bypass replay await native acceptance and retain failed history positions.
Editor-local parameter histories close with their editor; they are not executable
project history or part of a saved tab session. Changed parameter meanings still
use the existing unavailable-reference safeguards.

Closing a dirty inactive tab selects it before Save / Don't Save / Cancel. If its
resources can no longer load, the prompt names the retained tab instead; Save
writes its last complete retained snapshot, without changing the active graph.
Cancel keeps it. A checked checkpoint must succeed before this fallback removes
the tab. Closing the final document creates a blank tab. Quit checks every dirty
tab; Cancel stops quitting. Explicitly discarded tabs are excluded from recall.
Once tabs/session saving have been used, Quit checkpoints the remaining documents
even after closing back to one tab. Update exit requires all tabs clean and a
successful session checkpoint.

## Session recall and recovery

**Save Tab Session** writes a checked application session file on this computer.
Successful switches also checkpoint the retained documents. **Restore Tab Session**
requires one empty, unsaved, unmodified workspace; it never replaces open work
implicitly. It restores snapshots, tab order, active document and saved views.
Recalled snapshots are marked modified because a checkpoint does not prove that
the separate project file is still current. Review before saving over that file.
Project files retain their existing schema.

Executable Undo closures, editor windows, clipboards and Compare slots are not
persisted in tab checkpoints. Saved history is archived metadata, as in ordinary
project files. Insert launcher capture and finish conflicting jobs before changing
documents. The later [durable queue](durable-render-queues.md) persists its own
application-wide snapshots/status, separately from these tab checkpoints.

Session checkpoints are not continuous backups. The active document's ordinary
autosave/recovery still applies; a crash can leave a newer recovery copy than its
last tab checkpoint. Review recovery before overwriting a saved project. Each
retained document keeps a distinct recovery identity; saving one does not dismiss
another's recovery copy. Native checked file replacement retains the previous
session if a write fails. A checkpoint failure after a successful switch is
reported while the documents stay in memory; retry Save Tab Session before exit.

## Bounds and qualification

At most eight documents and 64 MiB of aggregate serialized tab snapshots are
accepted. Undo retains the existing 50-command manager limit per document. These
are ownership/capacity bounds, not a total heap cap, instant-switch promise or
audio-deadline guarantee. Plugin reload can take time and requires installed
plugins and available media. Simultaneous-project playback, automatic plugin
installation, continuous session journalling and background render graphs remain separate work. The application-wide
[durable queue](durable-render-queues.md) now captures jobs independently of tab
ownership; queue jobs do not live inside a tab-session checkpoint.

See [verification](testing.md#independent-project-tabs-november-16-2026).
Listening, third-party plugin qualification, physical recording/device-loss and
installed macOS/Linux acceptance remain **not_asserted**. **96 kHz/16-sample
deadline qualification remains pending.**
