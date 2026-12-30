import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { History, ShieldAlert } from "lucide-react";
import { nativeBridge, type ProjectRecoveryCandidate, type WorkRecoveryEntry } from "../services/NativeBridge";
import { WorkRecoveryItems } from "./WorkRecoveryItems";
import { normalizeWorkRecovery } from "../utils/workRecoveryValidation";
import { useDAWStore } from "../store/useDAWStore";
import { Button, Checkbox, Modal, ModalContent, ModalFooter } from "./ui";

export function ProjectRecoveryDialog() {
  const [candidates, setCandidates] = useState<ProjectRecoveryCandidate[]>([]);
  const [work, setWork] = useState<WorkRecoveryEntry[]>([]);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"projects" | "work">("work");
  const [withoutPlugins, setWithoutPlugins] = useState(false);
  const [busy, setBusyState] = useState(false);
  const [error, setError] = useState("");
  const errorSummary = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && !busy) errorSummary.current?.focus();
  }, [error, busy]);
  const discoveryRequest = useRef(0);
  const busyRef = useRef(false);
  const setBusy = (value: boolean) => {
    busyRef.current = value;
    if (value) ++discoveryRequest.current;
    setBusyState(value);
  };
  const { requestOpenProject } = useDAWStore(useShallow(state => ({ requestOpenProject: state.requestOpenProject })));

  useEffect(() => {
    let alive = true;
    const discover = () => {
      if (busyRef.current) return;
      const request = ++discoveryRequest.current;
      void Promise.all([nativeBridge.discoverProjectRecovery(), nativeBridge.workRecovery("discover")]).then(([entries, unfinished]) => {
        if (!alive || request !== discoveryRequest.current) return;
        const pending = normalizeWorkRecovery(unfinished);
        setWork(pending);
        setCandidates(entries.sort((a, b) => b.savedAt - a.savedAt));
        setView(pending.length ? "work" : "projects");
        setOpen(entries.length + pending.length > 0);
      }).catch(error => {
        if (alive && request === discoveryRequest.current) useDAWStore.getState().showToast(`Could not check project recovery: ${String(error)}`, "error");
      });
    };
    discover();
    window.addEventListener("openstudio:discover-recovery", discover);
    return () => { alive = false; window.removeEventListener("openstudio:discover-recovery", discover); };
  }, []);

  const dismiss = async (entry: ProjectRecoveryCandidate) => {
    setBusy(true); setError("");
    try {
      if (!await nativeBridge.dismissProjectRecovery(entry.id)) throw new Error("Could not acknowledge this recovery copy.");
      setCandidates(current => current.filter(item => item.id !== entry.id));
    } catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  };

  const restore = async (entry: ProjectRecoveryCandidate) => {
    setBusy(true); setError("");
    try {
      if (!await requestOpenProject(entry.path, { recoveryCopy: true, bypassFX: withoutPlugins }))
        throw new Error("Recovery could not be opened. The recovery file was retained; try again or open without plugins.");
      setOpen(false);
    } catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  };
  const close = () => { if (!busyRef.current) { ++discoveryRequest.current; setOpen(false); } };
  const showWork = work.length > 0 && (view === "work" || candidates.length === 0);
  return <Modal title="Recover an interrupted session" isOpen={open && candidates.length + work.length > 0} onClose={close} size="xl">
    <ModalContent>
      <div className="space-y-4">
        {candidates.length > 0 && work.length > 0 && (
          <div role="group" aria-label="Recovery type" className="flex flex-wrap gap-2 border-b border-daw-border pb-3">
            <Button size="sm" variant={showWork ? "secondary" : "primary"} disabled={busy} aria-pressed={!showWork}
              onClick={() => setView("projects")}>Project copies ({candidates.length})</Button>
            <Button size="sm" variant={showWork ? "primary" : "secondary"} disabled={busy} aria-pressed={showWork}
              onClick={() => setView("work")}>Recordings &amp; AI work ({work.length})</Button>
          </div>
        )}
        {error && <p ref={errorSummary} tabIndex={-1} role="alert" className="sticky top-0 z-10 break-words rounded-md bg-red-950 p-3 text-sm text-red-100">{error}</p>}
        {showWork ? (
          <WorkRecoveryItems entries={work} busy={busy} setBusy={setBusy}
            remove={id => setWork(current => current.filter(entry => entry.id !== id))} />
        ) : (
          <>
            <p className="flex items-center gap-2 text-sm text-daw-text-secondary">
              <History className="shrink-0 text-daw-accent" size={18} />
              Restore opens an unsaved copy. Choose Save As when you are ready.
            </p>
            <label className="flex items-center gap-3 text-sm text-daw-text">
              <Checkbox checked={withoutPlugins} disabled={busy} onChange={() => setWithoutPlugins(value => !value)} />
              Open without plugins for troubleshooting
            </label>
            {withoutPlugins && <p className="flex gap-2 rounded-md bg-amber-950 p-3 text-xs leading-5 text-amber-100"><ShieldAlert size={16} className="shrink-0" />Instruments and FX will not be loaded in this copy. The recovery file retains the saved instrument and FX state.</p>}
            <div className="space-y-3">
              {candidates.map(entry => <section key={entry.id} className="min-w-0 rounded-lg border border-daw-border bg-daw-dark p-4">
                <p className="truncate text-sm font-semibold text-daw-text" title={entry.projectName}>{entry.projectName}</p>
                <p className="mt-1 break-all text-xs leading-5 text-daw-text-muted">{entry.sourcePath || "Untitled — never saved to a project file"}</p>
                <p className="mt-1 text-xs text-daw-text-secondary">Recovery snapshot: {new Date(entry.savedAt).toLocaleString()}</p>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void dismiss(entry)}>Dismiss reminder</Button>
                  <Button variant="primary" size="sm" disabled={busy} onClick={() => void restore(entry)}>Restore copy</Button>
                </div>
              </section>)}
            </div>
          </>
        )}
      </div>
    </ModalContent>
    <ModalFooter><span className="mr-auto text-xs text-daw-text-muted">Recovery files are retained, including after dismissing a reminder.</span><Button variant="ghost" disabled={busy} onClick={close}>Later</Button></ModalFooter>
  </Modal>;
}
