import { useEffect, useRef, useState } from "react";
import { studioKitBanks, studioKitNames } from "../../data/studioKit";
import { studioVoices, type StudioVoice } from "../../data/studioVoices";
import { createEffectParameterRenderer, type ApprovedEffectEditorProps } from "./ApprovedEffectEditor";
import { useInstrumentPresets } from "./EQToolbar";
import {
  AuditionVelocity, InstrumentControls, InstrumentHelp, InstrumentKeyboard, InstrumentSection,
  InstrumentShell, InstrumentSlider, instrumentNoteName, instrumentValue, useInstrumentPage,
  useInstrumentPerformance, useInstrumentPreview,
} from "./InstrumentEditorParts";
import { StudioGlide } from "./StudioGlide";
import "./StudioVoiceEditor.css";

// Keep descriptive desktop names where a compact pad label could be ambiguous.
const kitNames: Record<number, string> = {
  ...studioKitNames, 37: "Side stick", 42: "Closed hat", 44: "Pedal hat", 45: "Low-mid tom", 46: "Open hat", 53: "Ride bell",
};
const kitAccent: Partial<Record<number, number>> = {
  35: 0, 36: 0, 37: 1, 38: 1, 39: 1, 40: 1, 22: 2, 26: 3, 42: 2, 44: 2, 46: 3,
  41: 4, 43: 4, 45: 5, 47: 5, 48: 5, 50: 5,
};

// Only offer presets native to this processor. This is a full preset recall,
// never a write to the read-only model marker or a change to another slot.
function StudioVoicePicker({ voice, props }: { voice: StudioVoice; props: ApprovedEffectEditorProps }) {
  const { recall, busy } = useInstrumentPresets(props);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    // Native recall temporarily makes the editor inert. Restore keyboard
    // focus only if the browser dropped it and the user hasn't moved on.
    if (busy || !returnFocus.current) return;
    const button = returnFocus.current;
    returnFocus.current = null;
    if (document.activeElement === document.body && button.isConnected) button.focus({ preventScroll: true });
  }, [busy]);
  const sounds = studioVoices.filter(sound => sound.family === voice.family);
  if (sounds.length < 2) return null;
  const categories = [...new Set(sounds.map(sound => sound.category))];
  return <div className="studio-voice-picker" role="group" aria-label="Factory voices" aria-busy={busy}>
    {categories.map(category => <div key={category} className="studio-voice-family"
      data-family={category} role="group" aria-label={category}>
      <span aria-hidden="true">{category}</span>
      <div>{sounds.filter(sound => sound.category === category).map(sound => {
        const selected = voice.model === sound.model;
        return <button type="button" key={sound.model} aria-pressed={selected} aria-disabled={selected || busy}
          title={selected ? sound.description : `${sound.description}. Load preset. Undo restores your edits.`}
          aria-description={selected ? sound.description : "Loads the complete preset. Undo restores your edits."}
          onClick={event => {
            if (selected || busy) return;
            if (!event.detail) returnFocus.current = event.currentTarget;
            recall(`Factory - Starter ${sound.name}`);
          }}>
          {sound.name}
        </button>;
      })}</div>
    </div>)}
  </div>;
}

// Only this readout subscribes to the native performance feed.
function PlayingInput({ drums, grand }: { drums: boolean; grand: boolean }) {
  const performance = useInstrumentPerformance()?.instrumentPerformance;
  if (!performance) return null;
  const notes = performance.notes.filter(note => note.held);
  const damper = Math.round(127 * Math.max(0, ...performance.sustain));
  const sustain = damper >= 64;
  const sostenuto = performance.sostenuto.some(value => value >= .5);
  const soft = performance.soft.some(value => value >= .5);
  return <div className="studio-playing-input" role="group" aria-label="MIDI input">
    <span>{notes.length ? notes.slice(0, 5).map(note => drums
      ? kitNames[note.note] ?? `MIDI ${note.note}`
      : instrumentNoteName(note.note)).join(" · ") + (notes.length > 5 ? ` +${notes.length - 5}` : "") : "No keys held"}</span>
    {grand ? <div className="studio-pedals" role="group" aria-label="Piano pedals">
      <span data-active={soft}>Soft {soft ? "on" : "off"}</span>
      <span data-active={sostenuto}>Sostenuto {sostenuto ? "on" : "off"}</span>
      <span data-active={damper > 0}>Damper {sustain ? "held" : damper ? "partial" : "off"} · {damper}</span>
    </div> : !drums && <span data-active={sustain}>Sustain {sustain ? "on" : "off"}</span>}
    <span>Peak velocity {notes.length ? Math.round(notes.reduce((peak, note) => Math.max(peak, note.velocity), 0) * 127) : "—"}</span>
  </div>;
}

function StudioKitPreview({ props }: { props: ApprovedEffectEditorProps }) {
  const preview = useInstrumentPreview(props.address, instrumentValue(props.schema, "studioModel"));
  const [bank, setBank] = useState(studioKitBanks[0]);
  return <div className="instrument-keyboard-section shrink-0 px-4 py-2">
    <div className="studio-kit-preview flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="studio-kit-banks" role="group" aria-label="Kit bank">
          {studioKitBanks.map(choice => <button type="button" key={choice.name} aria-pressed={choice === bank}
            onClick={() => {
              if (choice === bank) return;
              // Released cymbals keep ringing when the player changes banks.
              if (preview.pressed.size) preview.stopAll();
              setBank(choice);
            }}>{choice.name}</button>)}
        </div>
        <div className="studio-kit-pads grid grid-cols-4 gap-1.5" role="group" aria-label="Audition kit"
          data-count={bank.pitches.length}>
          {bank.pitches.map(note => {
            const name = kitNames[note];
            const piece = kitAccent[note] ?? (note < 60 ? 6 : note < 67 ? 4 : 1);
            const lift = (event: React.PointerEvent) => preview.stop(note, event.pointerId);
            return <button key={note} type="button" className="drums-pad touch-none" data-piece={piece}
              disabled={!props.address.trackId} aria-pressed={preview.pressed.has(note)}
              aria-label={`Audition ${name}, MIDI input ${note}`}
              onPointerDown={event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
                event.currentTarget.setPointerCapture(event.pointerId);
                preview.start(note, event.pointerId);
              }}
              onPointerUp={lift} onPointerCancel={lift} onLostPointerCapture={lift} onBlur={() => preview.stop(note)}
              onClick={event => preview.click(note, event.detail)}
              onKeyDown={event => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                if (!event.repeat) preview.start(note);
              }}
              onKeyUp={event => { if (event.key === "Enter" || event.key === " ") preview.stop(note); }}>
              {name} <span className="instrument-subtle">{note}</span>
            </button>;
          })}
        </div>
      </div>
      <div className="instrument-output-control shrink-0">
        <AuditionVelocity preview={preview} />
        <label className="instrument-audition-velocity">
          Audition hat · CC4
          <select aria-label="Audition hi-hat pedal" value={preview.hatPedal} disabled={!props.address.trackId}
            title="Try Open hat, then close the pedal while it rings. This only affects the preview."
            onChange={event => preview.setHatPedal(Number(event.currentTarget.value))}>
            <option value={0}>Open · 0</option>
            <option value={64}>Half · 64</option>
            <option value={96}>Tight · 96</option>
            <option value={127}>Closed · 127</option>
          </select>
        </label>
        <InstrumentSlider props={props} id="outputGain" label="Output · dB" />
      </div>
    </div>
    {preview.error && <p role="status" className="mt-1 text-xs">{preview.error}</p>}
  </div>;
}

export function StudioVoiceEditor(props: ApprovedEffectEditorProps) {
  const { schema } = props;
  const { tab, setTab, wide, onOverviewChange } = useInstrumentPage("Sound");
  const control = createEffectParameterRenderer(props);
  const model = instrumentValue(schema, "studioModel");
  const voice = studioVoices.find(item => item.model === model);
  const name = voice?.name ?? schema.parameters.find(p => p.id === "studioModel")?.enumOptions
    ?.find(option => option.value === model)?.label ?? schema.name;
  const drums = schema.pluginId === "drums";
  const ambient = schema.parameters.some(parameter => parameter.id === "studioAttack");
  const [motionTarget, setMotionTarget] = useState<HTMLDivElement | null>(null);
  // Keep the open E strings in reach for both tunings, E1 (28) and E2 (40).
  const baseNote = voice?.role === "bass" ? 24 : voice?.family === "Clean Guitar" ? 36 : 48;
  const travel = instrumentValue(schema, "studioGlide");
  const glide = travel > 0;
  const glideControl = schema.parameters.find(parameter => parameter.id === "studioGlide");
  const fretted = voice?.family === "Clean Guitar";
  const mode = drums ? "General MIDI" : glide ? "Mono per channel" : "Polyphonic";
  const guide = tab === "Playing guide";
  const overview = tab === "Overview";
  return <InstrumentShell props={props} kind={schema.pluginId ?? "studio"} tabs={["Sound", "Playing guide"]}
    tab={tab} onTab={setTab} wide={wide} onOverviewChange={onOverviewChange}
    onReveal={({ parameterId }) => { if (!overview && parameterId !== "outputGain") setTab("Sound"); }}
    footer={drums ? <StudioKitPreview props={props} /> :
      <InstrumentKeyboard address={props.address} piano={schema.pluginId === "piano"} baseNote={baseNote} model={model}
        motionTarget={model >= 16 && model <= 18 ? motionTarget : null} output={<InstrumentSlider props={props} id="outputGain" label="Output · dB" />} />}>
    {!guide && <InstrumentSection title={name} detail={mode} className={drums ? "studio-voice studio-kit-sound" : "studio-voice"}>
      {voice && <StudioVoicePicker voice={voice} props={props} />}
      {voice && <p className="studio-voice-summary">{voice.description}</p>}
      <InstrumentControls>
        {control("studioColour", true, "Colour")}
        {!drums && <>
          {control("studioVibrato", true, ambient ? "Motion" : "Vibrato")}
          {control("studioGlide", true, "Glide")}
          {ambient && control("studioAttack", true, "Rise")}
          {control("studioRelease", true, "Release")}
        </>}
      </InstrumentControls>
      {fretted && glideControl && <StudioGlide value={travel} change={ms => {
        props.onGestureStart(glideControl.id);
        try { props.onChange(glideControl, ms); } finally { props.onGestureEnd(); }
      }} />}
      <PlayingInput drums={drums} grand={model === 12} />
      <p className="studio-voice-mode" role="status">
        {drums ? "Use the pads to audition all five banks. Choose Default in Preset for drum controls and routing."
          : fretted && glide && travel <= 25 ? "Overlap notes to hammer on going up or pull off going down. Raise Glide above 25 ms for slides."
          : glide ? "Overlap notes to glide. Leave a gap for a new attack. Set Glide to zero for chords."
          : fretted ? "Play chords freely. Use 1–25 ms for hammer-ons and pull-offs or raise Glide above 25 ms to slide."
          : "Play chords freely. Raise Glide for single-note slides on each MIDI channel."}
      </p>
      {voice && !overview && <InstrumentHelp>{voice.tip}</InstrumentHelp>}
    </InstrumentSection>}
    {(guide || overview) && <InstrumentSection title={overview ? "Playing guide" : name}
      detail={voice?.category} className="studio-voice">
      {voice && <p className="studio-voice-summary">{voice.tip}</p>}
      <dl className="studio-voice-guide">
        {drums ? <>
          <dt>Kit</dt><dd>General MIDI notes 35–81</dd>
          <dt>Hi-hats</dt><dd>Closed 42 · Pedal 44 · Open 46 · Edge 22 / 26</dd>
          <dt>Foot control</dt><dd>CC4 moves from open (0) to closed (127). Close it while 46 or 26 rings to choke the hat. Use 44 for a foot strike.</dd>
          <dt>Velocity</dt><dd>Strike harder for a stronger attack.</dd>
        </> : <>
          <dt>Pitch bend</dt><dd>Up or down two semitones</dd>
          {fretted && <><dt>Legato</dt><dd>Glide at 1–25 ms plays hammer-ons and pull-offs. Use 26 ms or more to slide.</dd></>}
          <dt>Mod wheel</dt><dd>{ambient ? "CC1 adds motion" : "CC1 adds vibrato"}</dd>
          {ambient && <><dt>Rise</dt><dd>Turn up for a slower swell. Hold notes to hear the full chord.</dd></>}
          <dt>Expression</dt><dd>CC11 shapes the level of held notes</dd>
          <dt>Sustain</dt><dd>{model===12
            ? "CC64 at 1–63 eases damping. At 64 and up it holds or catches a fading note."
            : "CC64 holds notes after key release"}</dd>
          {model===12 && <><dt>Sostenuto</dt><dd>CC66 holds only the keys down when you press the pedal.</dd></>}
          <dt>Colour</dt><dd>{fretted ? "Low values pluck near the neck, high values near the bridge. CC74 also shapes a ringing note." : "CC74 changes the tone"}</dd>
        </>}
      </dl>
      <InstrumentHelp>Choose a Factory - Starter voice from Preset. Select Default to return to the original controls.</InstrumentHelp>
    </InstrumentSection>}
    {model >= 16 && model <= 18 && <div className="studio-pad-preview">
      <div>
        <strong>Audition motion</strong>
        <p>Turn on Hold keys. Tap keys to hold or release them as you drag.</p>
        <p>Reset returns Colour (CC74) and Motion (CC1) to the dial settings.</p>
      </div>
      <div ref={setMotionTarget} />
    </div>}
  </InstrumentShell>;
}
