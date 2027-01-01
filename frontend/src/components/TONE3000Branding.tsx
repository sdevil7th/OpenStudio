import { type ReactNode, useEffect, useState } from "react";
import type { TONE3000User } from "../services/NativeBridge";
import { Modal, Button } from "./ui";
import logo from "../assets/tone3000/tone3000-logo.svg";
import mark from "../assets/tone3000/t3k-mark.svg";

const logoSizes = {
  default: "h-6 w-[158px]",
  small: "h-[18px] w-28 @max-[360px]/tone3000:h-3.5 @max-[360px]/tone3000:w-[88px]",
  source: "h-5 w-[126px]",
  introduction: "h-8 w-[210px]",
} as const;

export function TONE3000Logo({ compact = false, size = "default" }: { compact?: boolean; size?: keyof typeof logoSizes }) {
  return <img className={`block max-w-full flex-none object-contain ${compact ? `t3k-mark ${size === "small" ? "h-3 w-9" : "h-4 w-[47px]"}` : `tone3000-logo ${logoSizes[size]}`}`} src={compact ? mark : logo} alt="TONE3000" />;
}

export function TONE3000Avatar({ username, url }: { username: string; url?: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  return <span className="tone3000-avatar inline-flex size-6 flex-none items-center justify-center overflow-hidden rounded-full bg-[#343c48] text-[10px] text-white" aria-hidden="true">
    {url && !failed ? <img className="size-full object-cover" src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : username.replace(/^@/, "").slice(0, 2).toUpperCase() || "?"}
  </span>;
}

export function TONE3000Creator({ username, avatarUrl, account = false }: { username: string; avatarUrl?: string | null; account?: boolean }) {
  const handle = `@${username.replace(/^@/, "")}`;
  const label = account ? `Signed in to TONE3000 as ${handle}` : handle;
  return <span className={`tone3000-creator inline-flex min-w-0 items-center gap-1.5 text-[11px] text-[#c9d0db] ${account ? "tone3000-account rounded-full border border-white/10 bg-white/5 py-1 pl-1 pr-2.5" : ""}`} role={account ? "group" : undefined} aria-label={account ? label : undefined} title={label}><TONE3000Avatar username={username} url={avatarUrl} /><span className="min-w-0 truncate">{handle}</span></span>;
}

export function TONE3000LibraryHeader({ user, connected, busy, onBrowse, notice, embedded = false }: {
  user?: TONE3000User | null; connected: boolean; busy: boolean; onBrowse: () => void; notice?: ReactNode; embedded?: boolean;
}) {
  return <section className={`tone3000-library-header @container/tone3000 flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md text-[#f1f1f1] ${embedded ? "ml-auto max-w-[28rem] flex-1 basis-[20rem] py-1.5" : "border border-[#303741] bg-[#11151b] p-3"}`} aria-label="TONE3000 community library">
    <div className="tone3000-library-identity flex min-w-0 flex-1 basis-[12rem] items-center gap-2.5">
      <TONE3000Logo size="small" />
      {connected && user ? <TONE3000Creator account username={user.username} avatarUrl={user.avatar_url} /> : <span className="min-w-0 truncate text-[11px] text-neutral-400">{connected ? "Connected account" : "Community captures & IRs"}</span>}
    </div>
    <button type="button" className="tone3000-browse-button ml-auto flex min-h-8 flex-none items-center justify-center gap-2 rounded border border-[#525d69] bg-[#222a34] px-2 py-1 text-[11px] text-white enabled:cursor-pointer enabled:hover:bg-[#303a47] disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#80bdff]" onClick={onBrowse} disabled={busy} aria-busy={busy || undefined} aria-label="Browse TONE3000" title={busy ? "Opening TONE3000 library…" : "Browse TONE3000"}>
      <span>Browse</span><TONE3000Logo compact size="small" />
    </button>
    {notice}
  </section>;
}

function PickerInstructions() {
  return <>
    <p>Sign in to open the tone picker. <strong>Select a tone</strong> to bring it back. To connect without a tone, click <strong>× in TONE3000’s toolbar</strong> after sign-in.</p>
    <p>Keep the browser tab open until you see <strong>Connected to OpenStudio</strong>, then switch back to NAM Rack.</p>
  </>;
}

export function TONE3000PickerNotice({ picker, message, onCancel, onDismiss }: {
  picker?: "waiting" | "canceling";
  message: string;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  const stopping = picker === "canceling";
  return <div className="tone3000-picker-notice flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 rounded border border-sky-300/25 bg-sky-400/10 px-3 py-2 text-xs leading-relaxed text-neutral-200">
    <div className="min-w-0 flex-1 basis-72 space-y-1 [overflow-wrap:anywhere]" role="status" aria-atomic="true">
      {stopping ? <p>Stopping the TONE3000 request…</p> : picker ? <>
        <PickerInstructions />
        <p>Closed the tab? <strong>Cancel request</strong> here, then <strong>Browse</strong> again.</p>
        {message && <p>{message}</p>}
      </> : <p>{message}</p>}
    </div>
    <Button size="sm" variant="ghost" className="ml-auto" disabled={stopping} onClick={picker ? onCancel : onDismiss}>
      {picker ? "Cancel request" : "Dismiss"}
    </Button>
  </div>;
}

export function TONE3000Introduction({ open, onClose, onContinue }: { open: boolean; onClose: () => void; onContinue: () => void }) {
  return <Modal isOpen={open} onClose={onClose} title="Explore the TONE3000 community" size="md"
    footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={onContinue}>Continue</Button></>}>
    <div className="tone3000-introduction flex flex-col gap-4 text-sm leading-relaxed text-neutral-300">
      <div className="flex flex-wrap items-center justify-center gap-4">
        <img className="size-12 object-contain" src="/icon.png" alt="OpenStudio" />
        <TONE3000Logo size="introduction" />
      </div>
      <p>Explore Neural Amp Modeler (NAM) captures and cabinet impulse responses shared by musicians on TONE3000.</p>
      <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-3">
        <h3 className="font-semibold text-white">In your browser</h3>
        <PickerInstructions />
        <p className="text-xs text-neutral-300">Closing the browser tab won’t send your choice or sign-in back to OpenStudio.</p>
      </div>
    </div>
  </Modal>;
}

export type TONE3000ToneOrigin = { title: string; toneId?: number; imageUrl?: string; creator?: string; gear?: string; format: string };

export function TONE3000LoadedTone({ tone, onDetails }: { tone: TONE3000ToneOrigin; onDetails?: () => void }) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [tone.imageUrl]);
  return <button type="button" className="tone3000-loaded-tone flex w-full min-w-0 items-center gap-2.5 rounded border border-[#343e4b] bg-[#131921] px-2.5 py-2 text-left text-[#eee] enabled:cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#80bdff]" onClick={onDetails} disabled={!onDetails} aria-label={`Open ${tone.title} tone details`}>
    {tone.imageUrl && !imageFailed ? <img className="tone3000-loaded-art size-10 flex-none rounded-[3px] object-cover" src={tone.imageUrl} alt="" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} /> : <span className="tone3000-loaded-art flex size-10 flex-none items-center justify-center rounded-[3px] bg-[#303a48]" aria-hidden="true">♪</span>}
    <span className="tone3000-loaded-copy flex min-w-0 flex-1 flex-col gap-1"><strong className="truncate text-xs" title={tone.title}>{tone.title}</strong><small className="break-words text-[10px] text-[#a4b0bf]">{[tone.gear, tone.format, tone.creator ? `@${tone.creator.replace(/^@/, "")}` : ""].filter(Boolean).join(" · ")}</small></span>
    <TONE3000Logo compact />
  </button>;
}
