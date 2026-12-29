import type { useDAWStore, Track } from "../store/useDAWStore";

type DAWState = ReturnType<typeof useDAWStore.getState>;

/** Per-mounted-meter selection; unrelated scroll/launcher ticks allocate nothing.
 * Keep this owner across visibility/track changes: recreating an equal-valued
 * result makes useShallow keep its old object and compare on every later tick. */
export function createTrackMeterSelector() {
  let selected = { level: 0, midi: 0, clipping: false };
  return (state: Pick<DAWState, "meterLevels" | "midiInputLevels" | "clippingStates">,
    trackId: string, visible: boolean, includeClipping = true) => {
    const level = visible ? state.meterLevels[trackId] ?? 0 : 0;
    const midi = visible ? state.midiInputLevels[trackId] ?? 0 : 0;
    const clipping = visible && includeClipping ? state.clippingStates[trackId] ?? false : false;
    if (!Object.is(level, selected.level) || !Object.is(midi, selected.midi) || clipping !== selected.clipping) {
      selected = { level, midi, clipping };
    }
    return selected;
  };
}

/** Retain only the selected track/action, never a second document-wide index. */
export function createTrackMIDISelector(trackId: string) {
  let selected: { track: Track | undefined; setTrackMIDIOutput: DAWState["setTrackMIDIOutput"] } | undefined;
  return (state: Pick<DAWState, "tracks" | "setTrackMIDIOutput">) => {
    let track: Track | undefined;
    for (const candidate of state.tracks) if (candidate.id === trackId) { track = candidate; break; }
    if (!selected || track !== selected.track || state.setTrackMIDIOutput !== selected.setTrackMIDIOutput) {
      selected = { track, setTrackMIDIOutput: state.setTrackMIDIOutput };
    }
    return selected;
  };
}
