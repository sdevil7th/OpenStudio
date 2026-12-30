import { useEffect, useRef, useState } from "react";
import { nativeBridge } from "../services/NativeBridge";
import { MediaPreviewController, emptyMediaPreview } from "../services/mediaPreview";
import { getProjectEpoch } from "../utils/projectLifetime";
import { useDAWStore } from "../store/useDAWStore";
import { libraryTags, type LibraryEntry, type LibraryRequest, type LibrarySnapshot } from "../utils/userLibrary";
import { MediaPreviewControls } from "./MediaPreviewControls";
import { Button, Input } from "./ui";

export function UserLibraryBrowser({ onClose }: { onClose: () => void }) {
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null), [query, setQuery] = useState("");
  const [favoritesOnly, setFavorites] = useState(false), [offset, setOffset] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [selected, setSelected] = useState<LibraryEntry | null>(null), [tags, setTags] = useState("");
  const [preview, setPreview] = useState({ ...emptyMediaPreview });
  const alive = useRef(false), revision = useRef(0), ownsScan = useRef(false), controller = useRef<MediaPreviewController | null>(null);
  const filters = useRef({ query, favoritesOnly, offset }); filters.current = { query, favoritesOnly, offset };
  const refresh = async (input: LibraryRequest = { action: "query" }) => {
    const ticket = ++revision.current;
    try {
      const result = await nativeBridge.userLibraryRequest({ ...filters.current, ...input });
      if (alive.current && ticket === revision.current) { setSnapshot(result); setError(""); }
      return result;
    } catch (error) { if (alive.current && ticket === revision.current) setError(String(error)); return null; }
  };
  useEffect(() => {
    alive.current = true;
    const player = new MediaPreviewController(nativeBridge, setPreview); controller.current = player;
    let epoch = getProjectEpoch();
    const timer = window.setInterval(() => {
      if (getProjectEpoch() !== epoch) { epoch = getProjectEpoch(); void player.stop(); }
      else void player.poll();
    }, 250);
    const stop = () => { void player.stop(); if (ownsScan.current) void nativeBridge.cancelUserLibraryScan(); };
    window.addEventListener("pagehide", stop);
    return () => { alive.current = false; ++revision.current; clearInterval(timer); window.removeEventListener("pagehide", stop); player.dispose(); controller.current = null; if (ownsScan.current) void nativeBridge.cancelUserLibraryScan(); };
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => { void refresh(); }, 150); return () => clearTimeout(timer); }, [query, favoritesOnly, offset]);
  useEffect(() => {
    if (!snapshot?.scanning) return;
    const timer = window.setInterval(() => { void refresh(); }, 600);
    return () => clearInterval(timer);
  }, [snapshot?.scanning]);
  const mutate = async (input: LibraryRequest) => {
    if (busy) return; setBusy(true); setError("");
    if (input.action === "scan") ownsScan.current = true;
    await refresh(input); if (alive.current) setBusy(false);
  };
  const add = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const path = await nativeBridge.browseForFolder("Choose a local audio library folder");
      if (path && alive.current) await refresh({ action: "addRoot", path });
    } catch (error) { if (alive.current) setError(String(error)); }
    finally { if (alive.current) setBusy(false); }
  };
  const select = (entry: LibraryEntry) => { setSelected(entry); setTags(entry.tags.join(", ")); };
  const check = async (path: string) => {
    const result = await nativeBridge.userLibraryRequest({ action: "query", path });
    const fresh = result.entries.find(item => item.path === path);
    if (!fresh || fresh.status !== "ready") throw new Error("This file is missing or changed. Rescan its folder before previewing.");
  };
  const audition = async (path: string) => {
    const epoch = getProjectEpoch();
    try { await check(path); if (alive.current && epoch === getProjectEpoch()) await controller.current?.start(path); }
    catch (error) { if (alive.current) setError(String(error)); }
  };
  const selectedLive = selected && snapshot?.entries.find(item => item.path === selected.path);
  return <section className="space-y-4" aria-label="User audio library">
    <p className="text-sm text-daw-text-muted">Index chosen audio folders. Scanning reads file names and dates; it does not load audio. Favourites and tags belong to this computer, separate from project Undo.</p>
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || snapshot?.scanning} onClick={() => void add()}>Add folder…</Button>
      <Button disabled={busy || snapshot?.scanning || !snapshot?.roots.length} onClick={() => void mutate({ action: "scan" })}>Rescan folders</Button>
      <Button disabled={!snapshot?.scanning} onClick={() => { void nativeBridge.cancelUserLibraryScan().then(() => refresh()).catch(error => setError(String(error))); }}>Cancel scan</Button>
    </div>
    <ul aria-label="Indexed folders" className="space-y-1 text-xs">{snapshot?.roots.map(root => <li key={root.path} className="flex flex-wrap items-center gap-2 rounded border border-daw-border p-2">
      <span className="min-w-0 flex-1 break-all">{root.path}{!root.available && " · folder unavailable"}</span>
      <Button variant="ghost" disabled={busy || snapshot.scanning} onClick={() => { setSelected(null); void mutate({ action: "removeRoot", path: root.path }); }}>Remove folder</Button>
    </li>)}</ul>
    <p role="status" className="text-xs text-daw-text-muted">{snapshot ? `${snapshot.indexedCount} indexed files · ${snapshot.scanMessage || "Add a folder, then rescan."}` : "Loading local library…"}</p>
    <div className="flex flex-wrap items-end gap-3">
      <Input fullWidth label="Search your audio library" value={query} maxLength={256} onChange={event => { setQuery(event.target.value); setOffset(0); setSelected(null); }} placeholder="File, folder or tag" />
      <Button aria-pressed={favoritesOnly} onClick={() => { setFavorites(!favoritesOnly); setOffset(0); setSelected(null); }}>Favourites only</Button>
    </div>
    <div className="max-h-64 space-y-1 overflow-y-auto" aria-label="Indexed audio results">
      {snapshot?.entries.map(entry => <button key={entry.path} type="button" aria-pressed={selected?.path === entry.path} onClick={() => select(entry)}
        className="block w-full rounded border border-daw-border p-2 text-left text-sm aria-pressed:border-daw-accent focus-visible:outline-2 focus-visible:outline-daw-accent">
        <span className="block break-words">{entry.favorite ? "★ " : ""}{entry.name} · {entry.status}</span><span className="block break-all text-xs text-daw-text-muted">{entry.path} {entry.tags.length ? `· ${entry.tags.join(" · ")}` : ""}</span>
      </button>)}
      {snapshot && !snapshot.entries.length && <p className="text-sm">No matching files. Add a folder and rescan, or change the search.</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={offset === 0} onClick={() => { setOffset(Math.max(0, offset - 100)); setSelected(null); }}>Previous results</Button>
      <span className="text-xs">{snapshot?.total ?? 0} matches · {snapshot?.entries.length ? `${offset + 1}–${offset + snapshot.entries.length}` : "0"}</span>
      <Button disabled={!snapshot || offset + 100 >= snapshot.total} onClick={() => { setOffset(offset + 100); setSelected(null); }}>Next results</Button>
    </div>
    {selectedLive && <section aria-label="Selected library file" className="space-y-3 rounded border border-daw-border p-3">
      <p className="break-all text-sm">{selectedLive.name} · {selectedLive.status}</p>
      <Input fullWidth label="File tags (comma separated)" value={tags} maxLength={263} onChange={event => setTags(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || snapshot?.scanning} onClick={() => {
          try { void mutate({ action: "annotate", path: selectedLive.path, favorite: selectedLive.favorite, tags: libraryTags(tags) }); } catch (error) { setError(String(error)); }
        }}>Save tags</Button>
        <Button aria-pressed={selectedLive.favorite} disabled={busy || snapshot?.scanning} onClick={() => void mutate({ action: "annotate", path: selectedLive.path, favorite: !selectedLive.favorite, tags: selectedLive.tags })}>{selectedLive.favorite ? "Remove favourite" : "Add favourite"}</Button>
        <Button disabled={selectedLive.status !== "ready"} onClick={() => void audition(selectedLive.path)}>Preview selected audio</Button>
        <Button disabled={selectedLive.status === "missing"} onClick={() => {
          void controller.current?.stop(); useDAWStore.setState({ showMediaExplorer: true, mediaExplorerPath: selectedLive.path.replace(/[/\\][^/\\]*$/, "") }); onClose();
        }}>Open folder in Media Explorer</Button>
      </div>
    </section>}
    <MediaPreviewControls key={preview.path} preview={preview} onPlay={() => { if (preview.path) void audition(preview.path); }}
      onStop={() => { void controller.current?.stop(); }} onSeek={seconds => { void controller.current?.seek(seconds); }} onVolume={db => { void controller.current?.volume(db); }} />
    <p className="text-xs text-daw-text-muted">WAV, AIFF, FLAC, Ogg and MP3. Missing files remain listed; changed files need a rescan. Preview is separate from import; open the folder in Media Explorer to import normally. Choose narrower folders if the scan limit is reached.</p>
    {error && <p role="alert" className="break-words text-sm text-orange-300">{error}</p>}
  </section>;
}
