# Mixer and envelope editing

Development log for 28 December 2026 on the web and mobile branch. These changes use the existing local Studio command history, storage and audio renderer. No hosting, service, billing, native desktop, release or deployment changes were made.

## What changed

Open **Mixer and recording settings**, or use **More edits** → **Mixer & automation** on a phone. The previous inspector exposed channel settings one track at a time. The new bank shows tracks side by side, followed by their assigned groups, with the master always alongside the scrolling bank. Swipe across channel headings, scroll, or use the arrow buttons when the bank overflows. On wide screens the arrangement remains visible beside the mixer.

- Each track has mute, solo, balance, output destination and a vertical fader with gain in dB. Assigned groups have mute, solo, balance and a fader. The master has mute, mono and level. The shared desktop button and vertical slider styles retain desktop interactions and appearance without loading the desktop wheel handler and its native store.
- Select a strip heading or an arrangement clip and jump to **Channel** for routing, group settings, polarity, bypass and envelope editing. **Recording** jumps to the existing metronome and input settings.
- The envelope chart shows the held ends, linear segments, nodes, playhead and active time range. Drag to seek or step to the previous or next point. Write, replace, remove, move to an unoccupied playhead or clear the lane. Clearing asks for confirmation.
- Trim previews an additive shift in percentage points on either volume or balance. Apply it to the lane or to the current loop or punch range. The amber preview shows the adjusted nodes. The range runs from the start frame through the frame before its end. Additional boundary nodes keep every sample outside that span on the original curve. The editor blocks edits exceeding the 128-point limit and reports saturation at the lane bounds.

One fader gesture produces one command. Trim is a single undoable edit even when it inserts boundary nodes. Studio saves through its normal history transaction. Reload recovers the saved state. The in-memory undo stack does not survive a restart.

## Verification

- Web TypeScript checking and an isolated Vite build passed. The build reported its size warning for chunks above 500 kB.
- Ten Vitest tests passed across `mixerAutomation.test.ts`, `mixSnapshots.test.ts` and `groups.test.ts`. They cover absolute frame behavior, boundary preservation, lane limits, point conflicts, readback of project archives, group routing, snapshots and deterministic WASM sample output.
- Fifteen Playwright cases passed across Chromium, Firefox and WebKit. The two new cases in `mixer-strips.spec.ts` and the existing group, factory and tablet inspector cases exercised 320, 375, 390, 1024 and 1440 pixel layouts. Checks included an emulated Chromium touch swipe, touch selection, pointer drag, keyboard adjustment, group routing, range trim, moving and clearing points, undo, redo, reload and WAV export.
- Early checks caught an attempted key adjustment while autosave was still pending and WebKit differences in range drag and Home behavior. The tests now wait for enabled controls. The fader uses desktop rotation geometry without manual pointer capture. A concurrent instrument editor change temporarily prevented reaching the snapshot check. The integrated rerun passed.
- Evidence stays on the external SSD under `Developer/Builds/OpenStudio/platform-qa/continuity-5f2508b/mixer/` with build, type, unit, browser logs and screenshots. The isolated preview was stopped.

## Limits

The portable session supports gain from silence to unity, four groups, and volume and balance envelopes. Capture, startup and pending saves still protect project edits. Write-through loop passes and native desktop automation exchange remain out of scope for the current implementation. A fader reading is a setting in dB. The separate meters show peak contributions to the master in dBFS before final limiting. They include downstream gain, mute and solo. They cannot be used as an independent input or pre-fader meter. Physical phone and tablet latency and listening quality still require evaluation.

## Writing during playback

The [playback engine](../../frontend/web/stream/README.md) keeps the channels separate until the worklet. Each strip's level, balance, mute and solo controls can change the current sound. Assigned buses and the master respond on the same path. Changes ramp for 240 frames at 48 kHz. The audio callback reads precomputed controls and prepared buffers. It never asks the database for media. The recording path retains its stereo backing and excludes the live mix controls.

- On wide screens, the mixer opens below transport when a track exists. Drag the divider, double-click to reset or use Home, End and the arrow keys. The visible size respects the current window. On a phone use **Mixer and recording settings**. Open **Routing & automation** to switch from the dock to the detailed panel.
- A live fader previews changes while held. Release to commit one transaction. Escape or a cancelled pointer returns to the previous setting. Ordinary mix controls change a static track or bus setting. Touch writes changes to a lane at specific times in the song.
- To write, turn off looping and enable automation on the channel. Start playback, choose Volume or Balance in **Touch**, then hold and move the slider. Release before Stop. Escape discards the pass. When the gesture finishes, playback follows the saved lane again. The entire pass goes through Studio history. Undo it after stopping.
- This mode samples the displayed audio clock. It does not timestamp pointer events to individual samples. Moves within a tick keep the latest value. A shorter tap cannot insert a one-sample impulse. A steady hold followed by a movement preserves the end of the hold, even if the last tick was sampled twice.
- [TouchWrite](../../frontend/web/touchWrite.ts) keeps untouched points and inserts boundaries with up to 5 ms transitions inside the written interval. The combined lane must fit 128 points. Failed commits or moves beyond budget retain the previous lane. For detailed point work, stop and use the envelope editor.

See [the updated evidence](portable-parity.md) and [touch regression tests](../../frontend/web/touchWrite.test.ts).

## Latch, group sends and channel effects

Use **Automation write mode → Latch** with Volume or Balance during linear playback. Move the slider, release it and make further moves as needed. **End pass** returns to the underlying envelope. **Stop** uses the transport's last frame before rewinding. Both finish one edit. **Cancel pass**, Escape, leaving the channel or an interrupted transport drop the pending pass. Keep the lane visible until the pass is complete. Other mixer changes can interrupt a write.

Expand **Channel FX & sends** on the selected strip. Width runs from mono through the original image at 100% to twice the side signal at 200%. Saturation applies a bounded drive curve to each channel. Use Mix to blend the processed and dry signals. Bypass retains the settings. Processing follows the clip and precedes the fader. Playback and export share [the sample function](../../frontend/web/channels.ts). No source file is rewritten.

### Routes and receives

While stopped, open **Channel FX & sends**. Choose a main destination or disable the main output to use sends alone. Add a send to a different group. Set level, stereo balance, polarity, mute and the tap point. Pre-fader skips channel volume, balance and their automation. Post-fader follows them. Both honor channel mute, solo, phase and FX. Sending alongside a direct output can raise the mix level, especially where two paths converge.

**Group routing & receives** edits the same sends from the destination. Each of four groups can feed the master or another group. Studio rejects feedback loops and duplicate direct feeds. Soloing a group lets through paths that include it. Track solo also limits eligible tracks. Mutes still take precedence. A group WAV includes incoming paths through that group with downstream settings applied. Adding a child group WAV to its parent can count the same sound twice.

### Write a send envelope

With the transport stopped, select the send in **Automation target**. Edit Volume or Balance with the same point, trim and range tools as a channel. During linear playback with looping off, use **Write target** and Touch or Latch. Each lane allows 128 points. A committed pass is one undoable edit. Channel automation bypass applies to its send lanes too.

Lanes belong to the track and destination. Removing a send or recalling a snapshot without it keeps its lanes inactive. Reconnecting to the same group restores those curves. Clear a lane explicitly to start over. Snapshots remember static mix settings. A compatible editable ZIP preserves the routing and curves. Desktop project transfers flatten part of the main path and omit auxiliary sends. Save a stereo print to preserve the full mix.

See [route resolution](../../frontend/web/groups.ts), the [shared mixer](../../frontend/web/stream/liveMix.ts) and [browser checks](../../frontend/web/e2e/group-routing.spec.ts).

### Output analysis

Use **Master analysis** while playing to inspect left and right peaks and RMS over the last fifteen completed 20 ms windows. Correlation uses the same interval. The held sample peak and frames above full scale reset each playback. Readings precede the final clamp. They do not measure true peak or integrated loudness.
