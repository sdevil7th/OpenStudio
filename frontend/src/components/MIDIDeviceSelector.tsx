import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { changeMIDIInput, reconnectMIDIInput } from "../utils/midiInput";
import { createTrackMIDISelector } from "../utils/trackStateSelectors";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { NativeSelect } from "./ui";
import { useShallow } from "zustand/react/shallow";
import { RefreshCw } from "lucide-react";

interface MIDIDeviceSelectorProps {
  trackId: string;
}

export function MIDIDeviceSelector({ trackId }: MIDIDeviceSelectorProps) {
  const [availableInputDevices, setAvailableInputDevices] = useState<string[]>([]);
  const [availableOutputDevices, setAvailableOutputDevices] = useState<string[]>([]);
  const requestId = useRef(0);
  const [reopening, setReopening] = useState(false);
  const [deviceListState, setDeviceListState] = useState<"checking" | "ready" | "unverified">("checking");
  const select = useMemo(() => createTrackMIDISelector(trackId), [trackId]);
  const { track, setTrackMIDIOutput } = useDAWStore(useShallow(select));

  const loadDevices = useCallback(async () => {
    const request = ++requestId.current;
    try {
      const [devices, outputs] = await Promise.all([
        nativeBridge.getMIDIInputDevices(), nativeBridge.getMIDIOutputDevices(),
      ]);
      if (request !== requestId.current) return;
      if (!Array.isArray(devices) || !devices.every((device) => typeof device === "string")
          || !Array.isArray(outputs) || !outputs.every((device) => typeof device === "string")) {
        throw new Error("MIDI device lists are unavailable");
      }
      setAvailableInputDevices(Array.from(new Set(devices)));
      setAvailableOutputDevices(Array.from(new Set(outputs)));
      setDeviceListState("ready");
    } catch (error) {
      if (request !== requestId.current) return;
      setDeviceListState("unverified");
      console.error("Failed to load MIDI devices:", error);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
    const unsubscribe = nativeBridge.onMIDIDevicesChanged(({ inputs, outputs }) => {
      ++requestId.current;
      setAvailableInputDevices(Array.from(new Set(inputs)));
      setAvailableOutputDevices(Array.from(new Set(outputs)));
      setDeviceListState("ready");
    });
    return () => { ++requestId.current; unsubscribe(); };
  }, [loadDevices]);

  const reconnectInput = async (deviceName: string) => {
    setReopening(true);
    try {
      await reconnectMIDIInput(deviceName);
    } finally {
      setReopening(false);
      void loadDevices();
    }
  };

  const handleOutputChange = async (deviceName: string) => {
    if (!track) return;

    try {
      await setTrackMIDIOutput(trackId, deviceName);
    } catch (error) {
      console.error("Failed to set MIDI output:", error);
    }
  };

  if (!track || (track.type !== "midi" && track.type !== "instrument")) {
    return null;
  }

  // Empty input is DAW-style omni input. The record path opens all available
  // MIDI inputs for armed tracks in this mode.
  // These bridge lists and saved routes both use the backend's device names,
  // including legacy saved names. Retain an absent name as an option so the
  // native select cannot visually fall back to All Inputs/No Out and imply a
  // route change. Only successful enumeration establishes unavailability.
  const inputName = track.midiInputDevice || "";
  const outputName = track.midiOutputDevice || "";
  const missingInput = inputName !== "" && !availableInputDevices.includes(inputName);
  const missingOutput = outputName !== "" && !availableOutputDevices.includes(outputName);
  const missingStatus = deviceListState === "ready" ? "unavailable" : deviceListState;
  const inputLabel = missingInput ? `${inputName} (${missingStatus})` : inputName;
  const outputLabel = missingOutput ? `${outputName} (${missingStatus})` : outputName;
  const deviceOptions = [
    { value: "", label: "All Inputs" },
    ...availableInputDevices.map((device) => ({ value: device, label: device })),
    ...(missingInput ? [{ value: inputName, label: inputLabel, disabled: true }] : []),
  ];
  const outputOptions = [
    { value: "", label: "No Out" },
    ...availableOutputDevices.map((device) => ({ value: device, label: device })),
    ...(missingOutput ? [{ value: outputName, label: outputLabel, disabled: true }] : []),
  ];

  // Build channel options: 0 = "All", 1-16 = "Ch 1" through "Ch 16"
  const channelOptions = [
    { value: 0, label: "All" },
    ...Array.from({ length: 16 }, (_, i) => ({
      value: i + 1,
      label: `Ch ${i + 1}`,
    })),
  ];

  return (
    <div className="grid min-w-0 w-full max-w-[330px] grid-cols-[minmax(0,1.2fr)_20px_60px_minmax(0,1fr)] items-center gap-1 rounded-md border border-neutral-700/70 bg-neutral-900/55 px-1 py-0.5 text-[10px]">
      {/* Device selector - compact */}
      <NativeSelect
        variant="compact"
        size="xs"
        options={deviceOptions}
        aria-label={`MIDI input for ${track.name}`}
        value={track.midiInputDevice || ""}
        disabled={reopening}
        onFocus={loadDevices}
        onChange={(val) => void changeMIDIInput(trackId, { midiInputDevice: String(val) })}
        title={inputLabel || "All MIDI inputs"}
        fullWidth
        className="truncate"
      />
      {inputName ? (
        <button
          type="button"
          title={`Reconnect ${inputName} for all tracks`}
          aria-label={`Reconnect MIDI input ${inputName}`}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-neutral-300 hover:bg-neutral-700 hover:text-white disabled:opacity-50"
          disabled={reopening}
          onClick={(event) => { event.stopPropagation(); void reconnectInput(inputName); }}
        >
          <RefreshCw size={12} aria-hidden="true" />
        </button>
      ) : (
        <label
          title="Reconnect a MIDI input for all tracks"
          className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded text-neutral-300 hover:bg-neutral-700 hover:text-white focus-within:ring-1 focus-within:ring-sky-400"
        >
          <RefreshCw size={12} aria-hidden="true" />
          <select
            aria-label="Reconnect a MIDI input"
            className="absolute inset-0 h-full w-full cursor-pointer bg-neutral-900 text-white opacity-0"
            value=""
            disabled={reopening}
            onFocus={loadDevices}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => void reconnectInput(event.target.value)}
          >
            <option value="" disabled>{availableInputDevices.length ? "Reconnect one input" : "No MIDI inputs available"}</option>
            {availableInputDevices.map(device => <option key={device} value={device}>{device}</option>)}
          </select>
        </label>
      )}

      {/* Channel selector - compact */}
      <NativeSelect
        variant="compact"
        size="xs"
        options={channelOptions}
        aria-label={`MIDI channel for ${track.name}`}
        value={track.midiChannel || 0}
        disabled={reopening}
        onChange={(val) => void changeMIDIInput(trackId, { midiChannel: Number(val) })}
        title={`Channel: ${track.midiChannel || "All"}`}
        fullWidth
      />

      <NativeSelect
        variant="compact"
        size="xs"
        options={outputOptions}
        aria-label={`MIDI output for ${track.name}`}
        value={track.midiOutputDevice || ""}
        onFocus={loadDevices}
        onChange={(val) => handleOutputChange(String(val))}
        title={outputLabel ? `MIDI out: ${outputLabel}` : "No MIDI output"}
        fullWidth
        className="truncate"
      />
    </div>
  );
}
