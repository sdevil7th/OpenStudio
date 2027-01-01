import { useLayoutEffect, useRef, type ComponentType, type PointerEvent } from "react";
import { RotateCcw } from "lucide-react";
import "./StudioMotionPad.css";

export type PadPosition = { x: number; y: number };
export const restPad: PadPosition = { x: 64, y: 0 };

// Keep the shared gesture surface independent of desktop mouse profiles
// and the desktop DAW store. The host supplies its accessible range control.
export type PadRangeProps = {
  "aria-label": string;
  dir: "ltr";
  min: number;
  max: number;
  value: number;
  disabled: boolean;
  onValueChange(value: number): void;
};

type Props = PadPosition & {
  RangeInput: ComponentType<PadRangeProps>;
  disabled?: boolean;
  change(x: number, y: number): void;
};

const value = (ratio: number) => Math.max(0, Math.min(127, Math.round(127 * ratio)));

// Desktop precision arrows and page steps can be fractional. The native
// preview accepts MIDI data bytes, so one fine step still moves one unit.
function controller(next: number, current: number) {
  const delta = next - current;
  const rounded = Math.abs(delta) < 1 ? current + Math.sign(delta) : Math.round(next);
  return Number.isFinite(rounded) ? Math.max(0, Math.min(127, rounded)) : current;
}

// Live controller values only. The caller owns routing and recording. Map to
// the centre of the thumb, leaving room to reach every corner on a phone.
export function StudioMotionPad({ x, y, change, RangeInput, disabled = false }: Props) {
  const owner = useRef<number | null>(null);
  const sent = useRef({ x, y });
  useLayoutEffect(() => { sent.current = { x, y }; }, [x, y]);
  useLayoutEffect(() => {
    function clear() { owner.current = null; }
    if (disabled) clear();
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
      clear();
    };
  }, [disabled]);
  function handle(event: PointerEvent<HTMLDivElement>) {
    if (disabled || event.pointerId !== owner.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 24 || box.height <= 24) return;
    const nextX = value((event.clientX - box.left - 12) / (box.width - 24));
    const nextY = value((box.bottom - event.clientY - 12) / (box.height - 24));
    if (sent.current.x === nextX && sent.current.y === nextY) return;
    sent.current = { x: nextX, y: nextY };
    change(nextX, nextY);
  }
  function release(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId === owner.current) owner.current = null;
  }
  return <div className="studio-motion-pad" role="group" aria-label="Motion pad" aria-disabled={disabled}>
    <div className="studio-motion-field" aria-hidden="true"
      onPointerDown={event => {
        if (disabled || event.button !== 0 || owner.current !== null) return;
        event.preventDefault();
        owner.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        handle(event);
      }}
      onPointerMove={handle} onPointerCancel={release} onPointerUp={event => { handle(event); release(event); }} onLostPointerCapture={release}>
      <div className="studio-motion-grid">
        <span className="studio-motion-top">↑ Motion</span>
        <span className="studio-motion-bottom">Colour →</span>
        <span className="studio-motion-dot" style={{ left: x / 127 * 100 + "%", bottom: y / 127 * 100 + "%" }} />
      </div>
    </div>
    <div className="studio-motion-values">
      <label>Colour <b>{x}</b>
        <RangeInput aria-label="Pad colour" dir="ltr" min={0} max={127} value={x}
          disabled={disabled} onValueChange={next => change(controller(next, x), y)} />
      </label>
      <label>Motion <b>{y}</b>
        <RangeInput aria-label="Pad motion" dir="ltr" min={0} max={127} value={y}
          disabled={disabled} onValueChange={next => change(x, controller(next, y))} />
      </label>
      <button type="button" aria-label="Reset colour and motion" disabled={disabled}
        onClick={() => change(restPad.x, restPad.y)}>
        <RotateCcw size={14} aria-hidden/> Reset
      </button>
    </div>
  </div>;
}
