import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { StudioMotionPad, restPad, type PadPosition } from "./StudioMotionPad";
import { auditionVelocities } from "../../data/studioVoices";
import { nativeBridge, type BuiltInPluginAddress, type BuiltInPluginSchema } from "../../services/NativeBridge";
import { findBuiltInParameter } from "../../utils/builtInExpandedSelectors";
import { EQToolbar } from "./EQToolbar";
import { useApprovedEffectMeters, type ApprovedEffectEditorProps } from "./ApprovedEffectEditor";
import "./InstrumentEditorParts.css";
import { ProfiledRangeInput } from "../ui/ProfiledRangeInput";
import { instrumentTabSummary } from "./instrumentTabSummary";
import { usePluginFeatureReveal, type PluginFeatureRevealRequest } from "../../utils/pluginFeatureNavigation";
import { parseSuiteParameterDraft } from "../../utils/suiteParameterGesture";

const InstrumentMeters = createContext<BuiltInPluginSchema["visualization"]>(undefined);
function InstrumentMeterBoundary({ props, children }: { props: ApprovedEffectEditorProps; children: ReactNode }) {
  const meters = useApprovedEffectMeters(props);
  return <InstrumentMeters.Provider value={meters}>{children}</InstrumentMeters.Provider>;
}
export const useInstrumentPerformance = () => useContext(InstrumentMeters);

export function useInstrumentPage(defaultPage: string) {
  const [tab, setTab] = useState(defaultPage), [wide, setWide] = useState(false);
  return { tab, setTab, wide, onOverviewChange: (next: boolean) => {
    setWide(next);
    setTab(previous => next && previous === defaultPage ? "Overview" : !next && previous === "Overview" ? defaultPage : previous);
  } };
}

export function InstrumentShell({ props, kind, tabs, tab, onTab, onReveal, wide, onOverviewChange, children, footer }: {
  props: ApprovedEffectEditorProps; kind: string; tabs: string[]; tab: string; onTab: (tab: string) => void;
  onReveal?: (request: PluginFeatureRevealRequest) => void; wide?: boolean; onOverviewChange?: (wide: boolean) => void;
  children: ReactNode; footer?: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  const overviewChange = useRef(onOverviewChange); overviewChange.current = onOverviewChange;
  usePluginFeatureReveal(element, props.schema.pluginId ?? kind, request => onReveal?.(request));
  useEffect(() => {
    const root = element.current; if (!root) return;
    let previous = false;
    const observer = new ResizeObserver(entries => {
      const bounds = entries[0]?.contentRect; if (!bounds) return;
      const next = bounds.width >= 1600 && bounds.height >= 900;
      if (next !== previous) { previous = next; overviewChange.current?.(next); }
    });
    observer.observe(root); return () => observer.disconnect();
  }, []);
  return <InstrumentMeterBoundary props={props}><div ref={element} className={`approved-effect-editor approved-instrument-editor instrument-${kind} flex min-h-0 min-w-0 flex-1 flex-col`} data-suite-kind={kind} data-instrument-page={tab}>
    <EQToolbar {...props} />
    <nav className="instrument-tabs flex shrink-0 gap-1 overflow-x-auto px-4" aria-label={`${props.schema.name} pages`}>
      {(wide ? ["Overview", ...tabs] : tabs).map(name => {
        const summary = instrumentTabSummary(props.schema, kind, name);
        return <button key={name} type="button" aria-label={name} aria-description={summary || undefined} title={summary || name} aria-pressed={name === tab} onClick={() => onTab(name)}>{name}{summary && <span className="instrument-tab-indicator" aria-hidden="true" />}</button>;
      })}
    </nav>
    <div className="instrument-workspace min-h-0 min-w-0 flex-1 overflow-y-auto p-4" data-overview={tab === "Overview"}>{children}</div>
    {footer}
  </div></InstrumentMeterBoundary>;
}

/** Compact views retain the same controls and gestures as the expanded layout. */
export function InstrumentFocusTabs({ sections, selected, onSelect, label = "Compact view" }: {
  sections: string[]; selected: string; onSelect: (section: string) => void; label?: string;
}) {
  return <nav className="instrument-focus-tabs mb-2 flex gap-1" aria-label={label}>{sections.map(section => <button key={section} type="button" aria-pressed={selected === section} onClick={() => onSelect(section)}>{section}</button>)}</nav>;
}

export function InstrumentSection({ title, detail, children, className = "", feature }: { title: string; detail?: string; children: ReactNode; className?: string; feature?: string }) {
  return <section className={`instrument-section min-w-0 ${className} p-[14px]`} aria-label={title} data-instrument-section={title} data-feature={feature}>
    <header className="mb-3 flex items-baseline justify-between gap-2"><h3>{title}</h3>{detail && <span>{detail}</span>}</header>{children}
  </section>;
}
export function InstrumentControls({ children }: { children: ReactNode }) {
  return <div className="instrument-controls flex flex-wrap items-start justify-around gap-x-3 gap-y-4">{children}</div>;
}
export function InstrumentHelp({ children }: { children: ReactNode }) {
  return <p className="instrument-help mt-3 text-xs leading-relaxed">{children}</p>;
}
export const instrumentValue = (schema: BuiltInPluginSchema, id: string, fallback = 0) => findBuiltInParameter(schema, id)?.value ?? fallback;

export function InstrumentSlider({ props, id, label, disabled = false }: { props: ApprovedEffectEditorProps; id: string; label?: string; disabled?: boolean }) {
  const parameter = findBuiltInParameter(props.schema, id);
  const percent = parameter?.min === 0 && parameter.max > 0 && parameter.max <= 1 && !parameter.unit;
  const factor = percent ? 100 : 1;
  const displayValue = Number(((parameter?.value ?? 0) * factor).toFixed(3));
  const [draft, setDraft] = useState(String(displayValue));
  const editing = useRef(false), cancelled = useRef(false), dirtyDraft = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(String(displayValue)); }, [displayValue]);
  useEffect(() => {
    // A disabled focused input need not blur. Discard the draft so enabling it
    // later cannot apply an edit from the previously active configuration.
    if (disabled) {
      editing.current = false; cancelled.current = false; dirtyDraft.current = false;
      setDraft(String(displayValue));
    }
  }, [disabled, displayValue]);
  if (!parameter) return null;
  const set = (value: number) => props.onChange(parameter, Math.max(parameter.min, Math.min(parameter.max, value)));
  const commit = () => {
    editing.current = false;
    const next = disabled || cancelled.current || !dirtyDraft.current ? null : parseSuiteParameterDraft(draft, factor, parameter);
    cancelled.current = false; dirtyDraft.current = false;
    if (next !== null && next !== parameter.value) {
      props.onGestureStart(parameter.id);
      try { set(next); } finally { props.onGestureEnd(); }
    }
    setDraft(String(next === null ? displayValue : Number((next * factor).toFixed(3))));
  };
  return <div className="instrument-slider flex min-w-0 flex-col gap-2" data-param={parameter.id}><label className="flex items-center justify-between gap-2 text-xs"><span>{label ?? parameter.label}</span><span className="instrument-slider-number inline-flex items-center gap-1">
    <input type="number" disabled={disabled} aria-label={`${label ?? parameter.label} value`} className="suite-value" min={parameter.min * factor} max={parameter.max * factor} step="any" value={draft}
      onFocus={event => { editing.current = true; cancelled.current = false; dirtyDraft.current = false; event.currentTarget.select(); }} onChange={event => { dirtyDraft.current = true; setDraft(event.currentTarget.value); }} onBlur={commit}
      onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); if (event.key === "Escape") { event.stopPropagation(); cancelled.current = true; event.currentTarget.blur(); } }} />{percent && <span className="instrument-subtle">%</span>}</span></label>
    <ProfiledRangeInput disabled={disabled} aria-label={label ?? parameter.label} min={parameter.min} max={parameter.max} step={(parameter.max - parameter.min) / 1000} value={parameter.value}
      onValueChange={set} onBeginEdit={() => props.onGestureStart(parameter.id)} onCommitEdit={props.onGestureEnd}
      onDoubleClick={() => { props.onGestureStart(parameter.id); set(parameter.defaultValue); props.onGestureEnd(); }} /></div>;
}


/** An audition clone owns its model for the lifetime of the native session. */
export function useInstrumentPreview(address: BuiltInPluginAddress, model?: number) {
  const [velocity, setVelocity] = useState<number>(auditionVelocities.Firm);
  const [hatPedal, selectHat] = useState(0);
  const kit = model === 14;
  const ambient = model !== undefined && model >= 16 && model <= 18;
  const position = useRef(restPad);
  const pendingMotion = useRef<PadPosition | null>(null);
  const [hold, setHold] = useState(false);
  const [pressed, setPressed] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState("");
  type Owner = number | "key" | "click" | "latch";
  const active = useRef(new Map<number, Set<Owner>>()), queue = useRef(Promise.resolve());
  const session = useRef("");
  const generation = useRef(0);
  const clickTimers = useRef(new Map<number, number>());
  const clearContacts = () => {
    ++generation.current;
    pendingMotion.current = null;
    active.current.clear();
    for (const timer of clickTimers.current.values()) window.clearTimeout(timer);
    clickTimers.current.clear();
  };
  const send = (note: number, on: boolean, owner: Owner = "key") => {
    if (!address.trackId) return;
    // A captured finger keeps playing when another key gains focus. Share
    // one native strike until the last contact on that pitch is released.
    const contacts = active.current.get(note);
    if (on) {
      if (contacts) { contacts.add(owner); return; }
      active.current.set(note, new Set([owner]));
    } else {
      if (!contacts?.delete(owner) || contacts.size) return;
      active.current.delete(note);
    }
    setPressed(new Set(active.current.keys()));
    const token = session.current, epoch = generation.current;
    const motion = on && ambient ? [position.current.x, position.current.y] as const : undefined;
    // Never coalesce a controller move across an intervening key event.
    pendingMotion.current = null;
    queue.current = queue.current.then(async () => {
      if (on && (session.current !== token || generation.current !== epoch)) return;
      // Capture the strength at key-down, even if the bridge is still
      // delivering the previous strike. Never retrigger held notes.
      const accepted = await nativeBridge.sendBuiltInPreview(address, token, note, on,
        on && model !== undefined ? velocity : undefined, on && kit ? hatPedal : undefined, motion);
      if (!accepted && session.current === token) setError("Audition unavailable for this instance.");
    }).catch(() => { if (session.current === token) setError("Audition unavailable for this instance."); });
  };
  const stopAll = () => {
    clearContacts(); setPressed(new Set()); setHold(false);
    const token = session.current;
    queue.current = queue.current.then(() => nativeBridge.sendBuiltInPreview(address, token, -1, false)).then(() => undefined).catch(() => undefined);
  };
  useLayoutEffect(() => {
    // Even two presets covering the same keyboard range need distinct
    // sessions. Retire the old clone before queuing the next audition.
    const notes = active.current, token = crypto.randomUUID();
    session.current = token;
    selectHat(0);
    setHold(false);
    position.current = restPad;
    setPressed(previous => previous.size ? new Set<number>() : previous);
    setError("");
    const stop = () => {
      clearContacts();
      if (session.current === token) { setPressed(new Set()); setHold(false); }
      queue.current = queue.current.then(() => nativeBridge.sendBuiltInPreview(address, token, -1, false)).then(() => undefined).catch(() => undefined);
    };
    const visibility = () => { if (document.hidden) stop(); };
    const heartbeat = window.setInterval(() => { if (notes.size) void nativeBridge.sendBuiltInPreview(address, token, -2, false).catch(() => undefined); }, 1000);
    window.addEventListener("blur", stop); document.addEventListener("visibilitychange", visibility);
    return () => { session.current = ""; window.clearInterval(heartbeat); window.removeEventListener("blur", stop); document.removeEventListener("visibilitychange", visibility); stop(); };
  }, [address.trackId, address.chain, address.fxIndex, address.instanceId, model]);
  const toggleLatch = (note: number) => send(note, !active.current.get(note)?.has("latch"), "latch");
  return {
    pressed, error, stopAll, velocity, setVelocity,
    hold, toggleHold: () => {
      if (!ambient || !address.trackId) return;
      if (hold) {
        // Let go of latched notes only. A live finger still owns its gate.
        for (const note of active.current.keys()) send(note, false, "latch");
      } else for (const contacts of active.current.values()) contacts.add("latch");
      setHold(!hold);
    },
    setMotion: (x: number, y: number) => {
      if (!ambient || !address.trackId) return;
      position.current = { x, y };
      // Bound an uninterrupted drag to one in-flight request and one
      // pending position, even when the host bridge is busy.
      if (pendingMotion.current) {
        pendingMotion.current.x = x;
        pendingMotion.current.y = y;
        return;
      }
      const point = pendingMotion.current = { x, y };
      const token = session.current, epoch = generation.current;
      const report = () => {
        if (session.current === token && generation.current === epoch) setError("Motion preview unavailable.");
      };
      queue.current = queue.current.then(async () => {
        if (pendingMotion.current === point) pendingMotion.current = null;
        if (session.current !== token || generation.current !== epoch) return;
        if (!await nativeBridge.setBuiltInPreviewMotion(token, point.x, point.y)) report();
      }).catch(report);
    },
    hatPedal, setHatPedal: (value: number) => {
      if (!kit || !address.trackId) return;
      selectHat(value);
      // The open hat keeps ringing after pointer-up. Deliver changes to
      // that lease in strike order without creating a new audition voice.
      const token = session.current, epoch = generation.current;
      queue.current = queue.current.then(async () => {
        if (session.current !== token || generation.current !== epoch) return;
        const ok = await nativeBridge.setBuiltInPreviewHat(token, value);
        if (!ok && session.current === token) setError("Hi-hat pedal preview unavailable.");
      }).catch(() => { if (session.current === token) setError("Hi-hat pedal preview unavailable."); });
    },
    // Assistive activation can dispatch just a click, with no corresponding
    // pointer or keyboard release. Give that contact a short bounded hold.
    click: (note: number, detail: number) => {
      if (detail || clickTimers.current.has(note) || !address.trackId) return;
      if (hold) return toggleLatch(note);
      send(note, true, "click");
      clickTimers.current.set(note, window.setTimeout(() => {
        clickTimers.current.delete(note);
        send(note, false, "click");
      }, 750));
    },
    start: (note: number, pointerId?: number) => hold ? toggleLatch(note) : send(note, true, pointerId),
    stop: (note: number, pointerId?: number) => send(note, false, pointerId),
  };
}

export function AuditionVelocity({ preview }: { preview: ReturnType<typeof useInstrumentPreview> }) {
  return <label className="instrument-audition-velocity">
    Audition velocity
    <select value={preview.velocity} onChange={event => preview.setVelocity(Number(event.currentTarget.value))}
      aria-label="Audition velocity" title="Sets the strength of the next preview. Recorded notes are unchanged.">
      {Object.entries(auditionVelocities).map(([name, value]) =>
        <option key={value} value={value}>{name} · {value}</option>)}
    </select>
  </label>;
}

const noteNames = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const instrumentNoteName = (note: number) => `${noteNames[note % 12]}${Math.floor(note / 12) - 1}`;

// Keep pointer-rate updates local to this component. The keyboard and
// parameter controls should not redraw for every pixel of a pad gesture.
function MotionAudition({ change, disabled }: { change(x: number, y: number): void; disabled: boolean }) {
  const [point, setPoint] = useState(restPad);
  return <StudioMotionPad RangeInput={ProfiledRangeInput} {...point} disabled={disabled} change={(x, y) => {
    setPoint({ x, y });
    change(x, y);
  }} />;
}

export function InstrumentKeyboard({ address, piano = false, baseNote = 48, model, output, motionTarget }: {
  address: BuiltInPluginAddress; piano?: boolean; baseNote?: 24 | 36 | 48; model?: number; output?: ReactNode;
  motionTarget?: HTMLElement | null;
}) {
  const preview = useInstrumentPreview(address, model);
  const [hidden, setHidden] = useState(false);
  const cells: { white: number; black?: number }[] = [];
  let note: number = baseNote;
  for (let index = 0; index < (piano ? 29 : 22); ++index) {
    while (noteNames[note % 12].includes("♯")) ++note;
    cells.push({ white: note, black: noteNames[(note + 1) % 12].includes("♯") && index < (piano ? 28 : 21) ? note + 1 : undefined });
    ++note;
  }
  const key = (midi: number, black: boolean) => <button key={midi} type="button" className={black ? "instrument-key instrument-black-key touch-none" : "instrument-key instrument-white-key touch-none"}
    aria-label={`Audition ${instrumentNoteName(midi)}, MIDI ${midi}`} aria-pressed={preview.pressed.has(midi)} disabled={!address.trackId}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      preview.start(midi, event.pointerId);
    }}
    onPointerUp={event => preview.stop(midi, event.pointerId)} onPointerCancel={event => preview.stop(midi, event.pointerId)}
    onLostPointerCapture={event => preview.stop(midi, event.pointerId)} onBlur={() => preview.stop(midi)}
    onClick={event => preview.click(midi, event.detail)}
    onKeyDown={event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); if (!event.repeat) preview.start(midi); } }}
    onKeyUp={event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); preview.stop(midi); } }}>
    {!black && midi % 12 === 0 ? instrumentNoteName(midi) : ""}</button>;
  return <div className="instrument-keyboard-section shrink-0 px-4 py-2">
    <div className="instrument-keyboard-bar flex min-w-0 items-center gap-3" data-studio={model !== undefined}>
      <div className="instrument-keyboard-actions flex shrink-0 flex-col gap-1 text-xs">
        {model !== undefined && !hidden ? <AuditionVelocity preview={preview} /> : <span>Audition</span>}
        <div className={motionTarget && !hidden ? "flex items-center justify-between gap-3" : "contents"}>
          {motionTarget && !hidden && <button type="button" className="instrument-text-button studio-pad-latch"
            disabled={!address.trackId} aria-pressed={preview.hold} title="Keep audition keys sounding while you move the pad"
            onClick={() => {
              if (!preview.hold) motionTarget.scrollIntoView({ block: "nearest" });
              preview.toggleHold();
            }}>Hold keys</button>}
          <button className="instrument-text-button" type="button" aria-expanded={!hidden} onClick={() => { preview.stopAll(); setHidden(!hidden); }}>{hidden ? "Show keys" : "Hide keys"}</button>
        </div>
      </div>
      {!hidden && <div className="instrument-keyboard flex min-w-0 flex-1" aria-label="Audition keyboard">{cells.map(cell => <div key={cell.white} className="instrument-key-cell relative min-w-0 flex-1">{key(cell.white, false)}{cell.black !== undefined && key(cell.black, true)}</div>)}</div>}
      {output && <div className="instrument-output-control ml-auto shrink-0">{output}</div>}
    </div>
    {motionTarget && createPortal(
      <MotionAudition change={preview.setMotion} disabled={!address.trackId} />, motionTarget,
      JSON.stringify([model, address.trackId, address.chain, address.fxIndex, address.instanceId]))}
    {preview.error && <p role="status" className="mt-1 text-xs">{preview.error}</p>}
  </div>;
}

// Isolate the 20 Hz native snapshot from all parameter controls.
export function InstrumentPerformanceReadout({ piano = false }: { props: ApprovedEffectEditorProps; piano?: boolean }) {
  const meters = useInstrumentPerformance();
  const performance = meters?.instrumentPerformance;
  const event = meters?.midiNoteEvent;
  const validEvent = event && event.length >= 3 && event[0] > 0 && event[1] >= 0 && event[1] < 128;
  const notes = performance?.notes.filter(item => item.held);
  const maximum = (values?: number[]) => values?.length ? Math.max(...values) : null;
  return <div className="instrument-performance flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 px-4 py-2 text-xs" aria-label="Native instrument performance">
    <span>{notes ? notes.length ? `Held input keys: ${notes.slice(0, 8).map(item => `${instrumentNoteName(item.note)} · ch ${item.channel}`).join(", ")}${notes.length > 8 ? ` · +${notes.length - 8} more` : ""}` : "No held input keys" : validEvent ? `Last input: ${instrumentNoteName(event[1])} · ch ${event[2]}` : "Live input key state unavailable"}</span>
    {piano && <div className="flex gap-4">{([["Soft", "soft"], ["Sostenuto", "sostenuto"], ["Sustain", "sustain"]] as const).map(([label, field]) => {
      const value = maximum(performance?.[field]); return <span key={field} className="instrument-pedal-readout inline-flex items-center gap-[6px]" data-down={value !== null && value > 0}><i aria-hidden="true" />{label} <b>{value === null ? "—" : `${Math.round(value * 100)}%`}</b></span>;
    })}</div>}
  </div>;
}

export function InstrumentWaveform({ shape, name }: { shape: number; name: string }) {
  const y = (x: number) => shape === 0 ? 49 - (x % 62) / 62 * 34 : shape === 1 ? x % 62 < 31 ? 15 : 49 : shape === 2 ? 15 + Math.abs((x % 62) / 31 - 1) * 34 : 32 - Math.sin(x / 62 * Math.PI * 2) * 17;
  return <svg className="instrument-wave w-full" viewBox="0 0 248 64" role="img" aria-label={`${name} waveform schematic`}><title>Waveform shape schematic, not a live signal</title><path className="instrument-gridline" d="M0 32H248 M62 5V59 M124 5V59 M186 5V59" /><path className="instrument-curve" d={Array.from({ length: 249 }, (_, x) => `${x ? "L" : "M"}${x} ${y(x).toFixed(2)}`).join(" ")} /></svg>;
}
export function InstrumentEnvelope({ schema, filter = false }: { schema: BuiltInPluginSchema; filter?: boolean }) {
  const ids = filter ? ["filterAttackMs", "filterDecayMs", "filterSustain", "filterReleaseMs"] : ["attackMs", "decayMs", "sustain", "releaseMs"];
  const attack = 18 + Math.sqrt(instrumentValue(schema, ids[0]) / 5000) * 65;
  const decay = attack + 20 + Math.sqrt(instrumentValue(schema, ids[1]) / 5000) * 65;
  const sustain = 76 - instrumentValue(schema, ids[2]) * 57;
  const release = Math.min(314, 235 + Math.sqrt(instrumentValue(schema, ids[3]) / (filter ? 10000 : 5000)) * 70);
  return <svg className="instrument-envelope w-full" viewBox="0 0 326 102" role="img" aria-label={`${filter ? "Filter" : "Amplifier"} envelope schematic`}><title>Control-based envelope schematic; not a time-scaled audio measurement</title><path className="instrument-gridline" d="M12 20H315 M12 48H315 M12 76H315" /><path className="instrument-envelope-fill" d={`M12 76L${attack} 19L${decay} ${sustain}H224L${release} 76Z`} /><path className="instrument-curve" d={`M12 76L${attack} 19L${decay} ${sustain}H224L${release} 76`} />{["A", "D", "S", "R"].map((label, i) => <text key={label} x={20 + i * 90} y="96">{label}</text>)}</svg>;
}
