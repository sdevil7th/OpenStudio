# MIDI Learn in the portable mixer

**Private development · 31 December 2026**

## Connect and assign

1. Open **Mixer and recording settings → MIDI Learn → Find MIDI inputs**. Allow MIDI input in the browser. The editor requests no system-exclusive or software device access. On a browser without Web MIDI, the touch controls remain available.
2. Choose the input, select **Connect mixer**, then set a channel or leave **All mapped channels** selected. Each assignment remembers the exact incoming channel. The channel selector filters both learning and performance.
3. Select a strip and control. For a regular fader or knob choose **Input mode → Absolute CC** and **Learn control**, then move it. For an endless encoder, follow [the relative setup](#relative-encoders). For buttons, press and release a momentary CC switch or a note pad after **Learn control**. Wait briefly after learning so the learning gesture ends.
4. On an absolute control, match the position shown by **Pickup**. Crossing that value also engages the control. Moving a knob from an unrelated position cannot instantly replace the current value. Change the mix using the screen or Undo and pickup starts again.
5. Keep MIDI Learn open to play. Stop playback to change assignments. An existing target may be reassigned. Remove an occupied input before using it for another target. Close MIDI Learn or the inspector to release the port.

Assignments include channel volume, balance, mute, solo, polarity, main output, stereo width, saturation, mix and bypass. Configured sends offer level, balance, mute and polarity. Assigned buses offer level, balance, mute and solo. The master offers level, mute and mono. Transport offers Play / pause and Stop. Some browsers require starting playback once by touch. A track binding follows its ID through a reorder. Missing sends and tracks stay inactive until restored or reassigned.

## Relative encoders

Use this mode when a knob sends increments and decrements. A knob that sends a steadily increasing sequence as it turns from left to right usually needs **Absolute CC**.

1. Select a continuous mixer control such as volume, balance or send level. Choose **Input mode → Relative encoder** and **Learn control**. Turn the knob slowly. The first available CC and channel are held until you assign or cancel. If a CC is already bound, remove that assignment or choose another knob.
2. Turn one click each way and watch the raw **Value** and signed change. Change **Format** until the displayed numbers match your device. Turn on **Reverse direction** for opposite polarity. Changes during calibration leave the mixer untouched.
3. **Step** sets the change per message in mixer percentage points, from 0.1 through 5. By default, any nonzero movement counts as one step. Enable **Use device acceleration** only when the knob reports how many steps it travelled. For example, binary offset value 68 with a 2% step adds eight percentage points with acceleration and two without it. A neutral message does nothing.
4. Confirm with **Assign encoder** and pause for 300 ms. Existing assignments stay active after **Cancel learn**. To adjust settings later, choose the same target and learn the knob again. The assigned format, step, reversal and acceleration appear under **Assignments**.
5. Each turn starts at the current mixer value, including after Undo, snapshot recall or a manual change. The control stops at either end of its range. Turning back takes effect immediately. The confirmation readout shows the requested step before clamping.

| Format | One step up | One step down | Neutral |
|---|---:|---:|---|
| Binary offset | 65 | 63 | 64 |
| Two’s complement | 1 | 127 | 0 |
| Sign-magnitude | 1 | 65 | 0 or 64 |
| One’s complement | 1 | 126 | 0 or 127 |

The table shows normal direction. The conventions follow [Novation’s binary offset examples](https://support.novationmusic.com/hc/en-gb/articles/38440851693458-Using-Relative-Encoders) and [Apple’s relative CC formats](https://support.apple.com/en-gu/guide/logicpro-ipad/lpip9f6084ee/ipados). Some devices use different names for these formats. OpenStudio leaves the choice explicit because one value can mean different things on different hardware.

## History and privacy

- Simultaneous mapped controls share one draft. While playing, the mixer previews it at most once per display frame. After 350 ms without further changes the normal project save and Undo path records the gesture. The strip readouts reflect committed settings. **Cancel move** drops the unfinished draft. Stop on the controller finishes a live move first. Mapped controls change mixer values and leave automation points alone.
- Closing MIDI Learn, leaving Studio, opening an editor, recording or disconnecting the device ends the connection. A pending draft can be lost. Manual slider drags and Latch passes take priority over MIDI. Studio drops late input and disconnects on overload.
- A reconnected controller can appear under the same name and ID. If the browser replaces the input, Studio drops the old connection and releases held sampler notes. Use **Find MIDI inputs** again, check the port and choose **Connect mixer**. For instrument notes, use **Instruments & drums → MIDI**. For mapped samples, use **Sample pads → Sample keyboard → Play sample keyboard**. In either view choose **Find MIDI inputs**, select the port and choose **Connect input**.
- Up to 64 bindings are stored locally per project and input, for the eight most recently edited profiles. Connect explicitly each time. Clearing site data clears these profiles. They are excluded from ZIP, sync and renders. Use a new profile if your browser assigns a new device ID.
- Continuous controls use 7-bit CC values. In absolute mode, balance maps 0, 64 and 127 to hard left, center and hard right. Momentary CC switches trigger at 64 or above. Use ordinary CC numbers from 1 to 119, excluding 32 and 96–101. Relative mode applies to continuous controls only. MIDI Learn does not bind MPE, 14-bit CC or RPN/NRPN and cannot discover control surfaces automatically. Record MPE in the [instrument editor](hardware-routing.md#play-and-edit-mpe). Older builds can ignore profiles containing new encoder bindings.

## Fader feedback

Learn a supported absolute control and use **Find feedback outputs**. Keep motorized faders clear, disable hardware echo and choose the dedicated control surface. **Send fader positions** can move physical controls. Feedback stops on disconnect or closing the panel. For the controller numbers, timing, echo limits and separate instrument outputs, see [hardware routing](hardware-routing.md#send-positions-to-a-control-surface).

## Android input

The [Android host](../../apps/android/README.md#usb-midi-input-in-the-editor--28-december-2026) can discover USB MIDI inputs when Web MIDI is unavailable. Open the port from **Instruments & drums → MIDI** for notes or **Mixer and recording settings → MIDI Learn** for mappings. The foreground editor owns one input. Reconnect after leaving the app. The input path adds no Android permissions. Browsers with no MIDI API still have the touch keyboard and file import.

The Android host tests cover byte framing, split messages, running status, disconnection and different API levels. Browser checks simulate host messages. Neither establishes physical USB compatibility or controller latency.

## Original absolute CC and pad checks

First web type check reported unrelated effects files being edited concurrently. A later full web type check and an isolated Vite build passed. Vite reported the existing chunk-size warning. Nine tests in [mapping.test.ts](../../frontend/web/midiLearn/mapping.test.ts) covered input filtering, profile validation and bounds, pickup, scaling, routing targets, grouped gestures, command transitions, Stop and overload. Six [browser cases](../../frontend/web/e2e/midi-learn.spec.ts) passed in Chromium, Firefox and WebKit at 320 and 1190 CSS pixels. They exercised synthetic port selection, permission options, duplicate protection, simultaneous messages, Undo/Redo, recall, unplug, transport and live bus level. Results are under `Developer/Builds/OpenStudio/platform-qa/routing-ebfafd3/learn` on the external SSD.

**pass** for the above scripted behavior with simulated MIDI. Meter readings are **diagnostic_only** for sound quality. Actual browser MIDI availability, device timing, hardware control and listening are **not_asserted**. These checks use local software and synthetic input with no subscriptions, deployment or cloud processing.

## Relative encoder work log · 28 December 2026

- Added four 7-bit CC formats, per-binding sensitivity, reverse and optional hardware acceleration. The [mapper](../../frontend/web/midiLearn/MixerInput.ts) follows mixer values in the current project and reuses the existing preview, save and Undo route. The [profile reader](../../frontend/web/midiLearn/mapping.ts) accepts earlier mappings and rejects invalid encoder settings, switches and non-CC sources for relative bindings.
- Added a calibration readout and confirmation before changing a binding. Reviewing the first 320 px captures showed confirmation could fall below the visible area. The panel now reveals the buttons on capture and leaves scrolling alone during subsequent turns. A regression checks both buttons in the viewport.
- The first unit run had one test failure because the spy expected an explicit undefined argument on probe reset. Reset calls the callback without arguments. Corrected the expectation and rechecked cancellation before display. All 30 focused checks then passed across mapping, instrument input and the Android adapter. Tests include a gesture combining an absolute master, a relative send and a bus.
- The portable TypeScript check and isolated static build passed with the existing large-chunk warning. Evidence lives under `Developer/Builds/OpenStudio/platform-qa/meter-7162cc1/control` on the external SSD. No new permissions, desktop source changes, external processing or recurring services.
- **pass** · 12 browser checks across Chromium, WebKit and Firefox. The [MIDI Learn tests](../../frontend/web/e2e/midi-learn.spec.ts) covered calibration, cancel, profile recall, reversals, acceleration, live mixer levels and history. The [simulated Android bridge](../../frontend/web/e2e/android-midi.spec.ts) handled an encoder turn, Undo, a pad and instrument note input on the same foreground host. **diagnostic_only** · Synthetic meter levels. **not_asserted** · Physical USB or Web MIDI devices, timing, hardware compatibility and listening quality.
