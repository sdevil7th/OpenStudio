import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatMixerLevel, MIXER_LEVEL_MIN_DB, parseMixerLevel } from "../utils/mixerLevel";

interface MixerLevelInputProps {
  value: number;
  name: string;
  onBeginEdit?: () => void;
  /** Portable projects store a linear fader up to unity. */
  unityCeiling?: boolean;
  editOwner?: object;
  onChange: (value: number) => void;
  onCommitEdit?: () => void;
}

/** Typing is a local draft; applying it produces one volume undo transaction. */
export function MixerLevelInput({ value, name, onBeginEdit, onChange, onCommitEdit, unityCeiling, editOwner }: MixerLevelInputProps) {
  const helpId = useId();
  const editing = useRef(false);
  const dirty = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  // Preserve the distinction between imported sub-floor audio and silence.
  // Desktop stores the floor itself as silence, portable faders use zero gain.
  const display = unityCeiling && Number.isFinite(value) && value <= MIXER_LEVEL_MIN_DB
    ? value.toFixed(1)
    : formatMixerLevel(value);
  const origin = useRef(editOwner);
  const input = useRef<HTMLInputElement>(null);
  // A linked window can keep an old draft while the owner undoes an edit.
  useLayoutEffect(() => {
    if (editing.current && origin.current !== editOwner) {
      editing.current = false;
      dirty.current = false;
      setDraft(null);
      setInvalid(false);
      input.current?.blur();
    }
  }, [editOwner]);

  function parse(text: string) {
    const db = parseMixerLevel(text);
    return unityCeiling && db !== null && db > 0 ? null : db;
  }

  const finish = (apply: boolean) => {
    if (!editing.current) return;
    const next = draft === null ? null : parse(draft);
    const wasEdited = dirty.current;
    editing.current = false;
    dirty.current = false;
    setDraft(null);
    setInvalid(false);
    const silence = unityCeiling && next === MIXER_LEVEL_MIN_DB && Number.isFinite(value);
    if (apply && wasEdited && origin.current === editOwner && next !== null &&
        (silence || Math.abs(next - value) > 0.000001)) {
      onBeginEdit?.();
      onChange(next);
      onCommitEdit?.();
    }
  };

  return (
    <div className="flex min-h-6 items-center justify-center gap-0.5 px-0.5">
      <input
        type="text"
        ref={input}
        inputMode={unityCeiling ? "text" : "decimal"}
        title={unityCeiling ? "Enter −60 to 0 dB or -inf for silence" : undefined}
        aria-label={`Volume in decibels for ${name}`}
        aria-describedby={helpId}
        aria-invalid={invalid || undefined}
        className="min-w-0 w-full max-w-16 rounded border border-transparent bg-transparent px-0.5 py-0.5 text-center font-mono text-[10px] text-inherit outline-none hover:border-neutral-600 focus:border-daw-accent focus:bg-neutral-950 focus-visible:ring-1 focus-visible:ring-daw-accent aria-invalid:border-red-400"
        value={draft ?? display}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onFocus={(event) => {
          origin.current = editOwner;
          editing.current = true;
          dirty.current = false;
          setDraft(display);
          event.currentTarget.select();
        }}
        onChange={(event) => {
          dirty.current = true;
          setDraft(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            finish(false);
            event.currentTarget.blur();
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (parse(draft ?? "") === null) {
              setInvalid(true);
              return;
            }
            finish(true);
            event.currentTarget.blur();
          }
        }}
      />
      <span aria-hidden="true" className="text-[9px]">dB</span>
      <span id={helpId} className="sr-only">
        Enter a level from -60 to {unityCeiling ? "0" : "+12"} dB, or -inf for silence. Enter applies. Escape cancels.
      </span>
    </div>
  );
}
