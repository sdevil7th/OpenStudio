"""Build a fixed, name-checked local NAM/Nolly comparison manifest.

No settings/presets are written. Inventory is produced by the opt-in native
review; all case state changes affect newly constructed diagnostic instances.
"""
import argparse
import json
from pathlib import Path


def prepare(inventory: Path, preset: Path, output: Path) -> dict:
    evidence = json.loads(inventory.read_text(encoding="utf-8-sig"))
    if evidence.get("objectiveGateStatus") != "pass" or not preset.is_file():
        raise ValueError("Require a passing inventory and an existing NAM preset.")
    parameters = {entry["name"]: entry for entry in evidence["factoryParameters"]}
    description = evidence["pluginDescription"]
    if 'name="Archetype Nolly X"' not in description:
        raise ValueError("This manifest maps Archetype Nolly X controls only.")
    base_nam = dict.fromkeys([
        "compressorEnabled", "octaverEnabled", "fuzzEnabled", "preEqEnabled",
        "precisionDriveEnabled", "chaosEnabled", "ampEnabled", "cabEnabled",
        "cabRequestedEnabled", "cabRoomEnabled", "cabDoublerEnabled", "eqEnabled",
        "modulatorEnabled", "delayEnabled", "reverbEnabled", "pedalMix"], 0.0)
    base_nam.update(inputTrimDb=0.0, outputTrimDb=0.0, gateThresholdDb=-100.0, ampMix=1.0)
    base_nolly = dict.fromkeys([
        "Gate Active", "Doubler Active", "Compressor Active", "Overdrive-1 Active",
        "Overdrive-2 Active", "Delay-1 Active", "Active Amp Section", "Active Cab Section",
        "Room L Active", "Room R Active", "Active EQ Section", "Delay-2 Active",
        "Reverb Active", "Cab R Active", "Bypass"], 0.0)
    base_nolly.update({"Input Gain": .5, "Output Gain": .5, "Transpose": .5,
                       "Cab L Active": 1.0, "Active Pre FX Section": 1.0,
                       "Active Post FX Section": 1.0})
    amp = {"ampEnabled": 1.0}
    cab = {"cabEnabled": 1.0, "cabRequestedEnabled": 1.0}
    common_nam = {**amp, **cab, **dict.fromkeys([
        "compressorEnabled", "precisionDriveEnabled", "chaosEnabled", "eqEnabled",
        "delayEnabled", "reverbEnabled"], 1.0)}
    common_nolly = dict.fromkeys([
        "Active Amp Section", "Active Cab Section", "Compressor Active",
        "Overdrive-1 Active", "Overdrive-2 Active", "Active EQ Section",
        "Delay-2 Active", "Reverb Active"], 1.0)
    all_nam = {**dict.fromkeys(base_nam, 1.0), "pedalMix": 0.0, "inputTrimDb": 0.0,
               "outputTrimDb": 0.0, "gateThresholdDb": -100.0, "ampMix": 1.0}
    # Unmatched extras are explicitly separate from the common-rig comparison.
    all_nolly = {**common_nolly, **dict.fromkeys([
        "Delay-1 Active", "Doubler Active", "Cab R Active", "Room L Active", "Room R Active"], 1.0)}
    cases = []

    def add_nam(name, changes, rate=48000, block=128, route=1):
        cases.append(dict(id=f"nam-{name}-{int(rate)}-{block}-r{route}", processor="nam",
                          sampleRate=rate, blockSize=block, routedInputChannels=route,
                          overrides={**base_nam, **changes}))

    def add_nolly(name, changes, rate=48000, block=128):
        settings = []
        for key, value in {**base_nolly, **changes}.items():
            entry = parameters[key]  # Missing/renamed controls fail before a run.
            settings.append(dict(index=entry["index"], name=key, value=value))
        cases.append(dict(id=f"nolly-{name}-{int(rate)}-{block}", processor="nolly",
                          sampleRate=rate, blockSize=block, parameters=settings))

    profiles = [
        ("sections-off", {}, {}),
        ("amp-only", amp, {"Active Amp Section": 1.0}),
        ("amp-cab", {**amp, **cab}, {"Active Amp Section": 1.0, "Active Cab Section": 1.0}),
        ("common-full", common_nam, common_nolly),
        ("all-effects", all_nam, all_nolly),
    ]
    for rate, block in [(48000, 128), (48000, 64), (96000, 128)]:
        for name, nam, nolly in profiles:
            add_nam(name, nam, rate, block)
            add_nolly(name, nolly, rate, block)
    add_nam("cab-only", cab)
    for name, key in [
        ("compressor", "compressorEnabled"), ("octaver", "octaverEnabled"),
        ("fuzz", "fuzzEnabled"), ("pre-eq", "preEqEnabled"),
        ("drive", "precisionDriveEnabled"), ("distortion", "chaosEnabled"),
        ("post-eq", "eqEnabled"),
        ("modulation", "modulatorEnabled"), ("delay", "delayEnabled"), ("reverb", "reverbEnabled")]:
        add_nam("only-" + name, {key: 1.0})
    add_nam("amp-cab-room", {**amp, **cab, "cabRoomEnabled": 1.0})
    add_nam("amp-cab-doubler", {**amp, **cab, "cabDoublerEnabled": 1.0})
    for name, nam, _ in profiles:
        add_nam(name, nam, route=2)
    config = dict(schemaVersion=1, mode="measure", pluginPath="C:/Program Files/Common Files/VST3/Archetype Nolly X.vst3",
                  presetPath=str(preset.resolve()), repeats=3, cases=cases,
                  interpretation="Dual-mono input in two-channel buses; NAM mono and separately stereo routing. All-effects enables all native pedals, not an empty captured-pedal slot. Nolly factory internal input mode is not exposed by its parameter list. Do not infer identical algorithms, sound quality, memory, UI cost or hardware capacity.")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    return config


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", type=Path, required=True)
    parser.add_argument("--preset", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    config = prepare(args.inventory, args.preset, args.output)
    print(f"Prepared {len(config['cases'])} cases x {config['repeats']} repeats; no 16-sample qualification.")
