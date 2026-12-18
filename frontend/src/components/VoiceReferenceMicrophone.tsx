import { useEffect, useRef, useState } from "react";
import { productionLibrary } from "../services/productionJobs";
import { Button, NativeSelect } from "./ui";

type Phase = "recording" | "stopped" | "preview" | "interrupted";
export interface MicrophoneTake { session: string; phase: Phase; seconds: number }
interface Status extends MicrophoneTake { level: number;peaks?:number[] }
interface Channel { index: number; name: string }

export const passages = {
  en: "This morning I opened the window and heard the birds outside. I am recording a short sample of my own voice.",
  hi: "आज सुबह मैंने खिड़की खोली और बाहर पक्षियों की आवाज़ सुनी। यह मेरी अपनी आवाज़ का एक छोटा सा नमूना है।",
  bn: "আজ সকালে জানলা খুলে বাইরে পাখির ডাক শুনলাম। আমি নিজের কণ্ঠে কয়েকটি কথা বলছি, যাতে পরে এই কণ্ঠ ব্যবহার করতে পারি।",
};

export function parseMicrophoneStatus(raw: Record<string, unknown>, session: string): Status {
  if (raw.session !== session || !["recording", "stopped", "preview", "interrupted"].includes(String(raw.phase)) ||
      typeof raw.seconds !== "number" || !Number.isFinite(raw.seconds) || raw.seconds < 0 || raw.seconds > 20.001 ||
      typeof raw.level !== "number" || !Number.isFinite(raw.level))
    throw new Error("The microphone returned an invalid recording status.");
  const peaks=Array.isArray(raw.peaks)&&raw.peaks.length>0&&raw.peaks.length<=240&&raw.peaks.every(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0)?raw.peaks as number[]:undefined;
  return { ...(peaks?{peaks}:{}),session, phase: raw.phase as Phase, seconds: raw.seconds, level: Math.max(0, Math.min(1, raw.level)) };
}

export function microphoneIntervalFits(seconds: number, start: number, duration: number) {
  return Number.isFinite(seconds) && Number.isFinite(start) && Number.isFinite(duration) &&
    start >= 0 && duration >= 3 && duration <= 15 && start + duration <= seconds + 0.000001;
}

interface Props {
  review?:boolean;
  onPrompt?: (language: keyof typeof passages) => void;
  blocked: boolean;
  start: number;
  duration: number;
  language: string;
  onStart: () => void;
  onChange: (take: MicrophoneTake | null, firstStop: boolean) => void;
}

export function VoiceReferenceMicrophone({blocked, start, duration, language, onStart, onChange,onPrompt,review=false}: Props) {
  const [inputs, setInputs] = useState<{device: string; channels: Channel[]}>();
  const [channel, setChannel] = useState("");
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [sampleLanguage, setSampleLanguage] = useState<keyof typeof passages>(language === "bn" || language === "hi" ? language : "en");
  const mounted = useRef(false), owner = useRef(""), busy = useRef(false), hasStopped = useRef(false);
  const callbacks = useRef({onStart, onChange});
  callbacks.current = {onStart, onChange};
  const commandVersion = useRef(0);
  const phase = status?.phase;

  useEffect(() => {
    mounted.current = true;
    void act(discover);
    return () => {
      mounted.current = false;
      const session = owner.current;
      owner.current = "";
      if (session) void productionLibrary("voiceMicDiscard", {session}).catch(() => {});
    };
  }, []);

  function accept(raw: Record<string, unknown>, session: string) {
    if (!mounted.current || owner.current !== session) return;
    const next = parseMicrophoneStatus(raw, session);
    setStatus(next);
    const firstStop = next.phase === "stopped" && !hasStopped.current;
    if (firstStop) hasStopped.current = true;
    callbacks.current.onChange(next, firstStop);
  }

  useEffect(() => {
    const session = owner.current;
    if (!session || !phase || phase === "interrupted") return;
    let disposed = false, reading = false;
    const timer = window.setInterval(async () => {
      if (busy.current || reading) return;
      const version = commandVersion.current;
      reading = true;
      try {
        const raw = await productionLibrary("voiceMicStatus", {session});
        if (!disposed && version === commandVersion.current) accept(raw, session);
      } catch (err) {
        if (!disposed && owner.current === session && version === commandVersion.current) {
          setError(String(err)); setStatus(undefined); callbacks.current.onChange(null, false);
          owner.current = "";
          void productionLibrary("voiceMicDiscard", {session}).catch(() => {});
        }
      } finally { reading = false; }
    }, phase === "stopped" ? 10000 : 200);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [phase, status?.session]);

  async function act(action: () => Promise<void>) {
    if (busy.current) return;
    ++commandVersion.current;
    busy.current = true; setPending(true); setError("");
    try { await action(); }
    catch (err) { if (mounted.current) setError(String(err)); }
    finally { busy.current = false; if (mounted.current) setPending(false); }
  }
  async function discover() {
    const result = await productionLibrary("voiceMicInputs", {});
    if (!mounted.current) return;
    const channels = Array.isArray(result.channels) ? result.channels.filter((x): x is Channel =>
      x && typeof x.index === "number" && Number.isInteger(x.index) && x.index >= 0 && typeof x.name === "string") : [];
    setInputs({device: String(result.device ?? ""), channels});
    setChannel(channels.length ? String(channels[0].index) : "");
  }
  async function discard() {
    const session = owner.current;
    if (session) await productionLibrary("voiceMicDiscard", {session});
    if (!mounted.current) return;
    owner.current = ""; hasStopped.current = false; setStatus(undefined);
    callbacks.current.onChange(null, false);
  }
  async function record() {
    if (!inputs || channel === "") return;
    await discard();
    if (!mounted.current) return;
    const session = crypto.randomUUID();
    owner.current = session;
    callbacks.current.onStart();
    try {
      const raw = await productionLibrary("voiceMicStart", {session, device: inputs.device, channel: Number(channel)});
      if (!mounted.current || owner.current !== session) { await productionLibrary("voiceMicDiscard", {session}); return; }
      accept(raw, session);
    } catch (err) {
      await productionLibrary("voiceMicDiscard", {session}).catch(() => {});
      if (owner.current === session) owner.current = "";
      throw err;
    }
  }
  async function update(action: "voiceMicStop" | "voiceMicPreview") {
    const session = owner.current;
    if (session) accept(await productionLibrary(action, {session, start, duration}), session);
  }
  return <fieldset className="space-y-2 rounded border border-daw-border p-2">
    <legend className="px-1 text-sm">Record my voice</legend>
    {!review&&<div className="flex flex-wrap items-end gap-2">
      {!!inputs?.channels.length && <NativeSelect label="Microphone input" value={channel} disabled={pending || !!status}
        onChange={v => setChannel(String(v))} options={inputs.channels.map(c => ({value: String(c.index), label: c.name}))}/>}
      <Button size="sm" variant="ghost" disabled={pending || blocked || !!status} onClick={() => void act(discover)}>Refresh microphone inputs</Button>
    </div>}
    {inputs && !inputs.channels.length && <p className="text-xs">Enable a microphone input in Audio Settings, then refresh inputs.</p>}
    {!!inputs?.channels.length && <>{!review&&<><NativeSelect label="Reading prompt language" value={sampleLanguage}
      options={[{value:"en",label:"English"},{value:"hi",label:"Hindi"},{value:"bn",label:"Bengali"}]}
      onChange={v => { setSampleLanguage(v as keyof typeof passages); onPrompt?.(v as keyof typeof passages); }}/>
      <p className="text-xs text-daw-text-secondary">Read this passage or speak your own words for 3–15 seconds.</p>
      <p lang={sampleLanguage} className="text-sm">{passages[sampleLanguage]}</p></>}
      <div className="flex flex-wrap gap-2">
        {!review && phase !== "recording" && phase !== "preview" && <Button disabled={pending || blocked || !channel} onClick={() => void act(record)}>{status ? "Retake" : "Start microphone recording"}</Button>}
        {(phase === "recording" || phase === "preview") && <Button disabled={pending} onClick={() => void act(() => update("voiceMicStop"))}>{phase === "recording" ? "Stop recording" : "Stop audition"}</Button>}
        {phase === "stopped" && <Button disabled={pending || !microphoneIntervalFits(status!.seconds, start, duration)} onClick={() => void act(() => update("voiceMicPreview"))}>Audition selected excerpt</Button>}
        {status && !review && <Button disabled={pending || blocked} onClick={() => void act(discard)}>Discard microphone take</Button>}
      </div></>}
    {status && <p className="text-xs"><span role="status">{phase === "recording" ? "Recording" : phase === "interrupted" ? "Audio input changed. Record a new take." : phase === "preview" ? "Auditioning selected excerpt" : "Recorded take"}</span> · {status.seconds.toFixed(1)} s</p>}
    {phase==="stopped"&&status?.peaks&&<>
      <svg role="img" aria-label="Recorded microphone waveform and selected interval" className="h-14 w-full rounded bg-daw-dark" viewBox={"0 0 "+status.peaks.length*3+" 60"} preserveAspectRatio="none">
        {status.peaks.map((v,i)=>{
          const time=status.seconds*(i+.5)/status.peaks!.length,h=58*Math.min(1,v);
          return <rect key={i} x={i*3} y={30-h/2} width="2" height={Math.max(h,.5)} fill={time>=start&&time<start+duration?"#76afff":"#616875"}/>;
        })}
      </svg>
      {Math.max(...status.peaks)>.99&&<p className="text-xs text-amber-300">Recording near clipping. Try a lower input gain and retake.</p>}
      {Math.max(...status.peaks)<.02&&<p className="text-xs text-amber-300">Very quiet recording. Check the input channel or move closer to the microphone.</p>}
    </>}
    {phase === "recording" && <meter aria-label="Microphone level" min={0} max={1} value={status!.level}/>}
    {phase==="recording"&&status!.level>.98&&<p role="status" className="text-xs text-amber-300">Level near clipping. Lower the input gain.</p>}
    {phase==="recording"&&status!.seconds>2&&status!.level<.01&&<p className="text-xs text-amber-300">Very low input. Check the microphone and input channel.</p>}
    {phase === "stopped" && status!.seconds < 3 && <p className="text-xs">Record at least three seconds to save a reference.</p>}
    {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
  </fieldset>;
}
