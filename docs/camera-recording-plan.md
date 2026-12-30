# Camera recording in OpenStudio

## First release workflow

Choose a connected webcam or compatible USB capture device under **Video & Export**, preview the picture, and enable **Camera with Record**. Select the existing DAW inputs and arm the audio tracks as usual. Record starts a synchronized audio and picture take. Stop places the picture on a video track and the interface recordings on ordinary editable audio tracks. The camera microphone is off by default. Export uses the edited DAW mix with compatible picture copy or the existing edited-picture renderer.

The first slice is Windows, one camera, a continuous stopped-to-Record take, 720p30 or 1080p30 SDR, and a supported local volume. Confirm enumerated camera formats before offering them. Keep the initial mode free of seek, cycle, punch, pause, multicamera, and 4K capture. Ordinary audio-only recording keeps its existing behavior.

## Audio and camera paths

| Owner | Work during recording |
| --- | --- |
| Existing high-priority audio callback | Capture audio through the current preallocated audio recorder and FIFO. Reuse existing callback/transport clock snapshots where possible. If a timing observation is needed, publish only a fixed-size sample-position and monotonic timestamp observation through preallocated nonblocking storage. |
| Existing audio disk writer | Drain recorded PCM and keep current continuity and recovery semantics. |
| Camera capture worker or helper process | Enumerate/open the explicitly selected camera, receive video samples asynchronously, and feed preallocated bounded queues. Report device/encoder state and dropped frames. Keep the camera driver's work and encoder outside the audio callback. |
| Camera encoder and writer | Prefer camera-native compressed frames or a qualified hardware encoder when the format and timestamps allow it. Use capped buffers and bitrate. Throttle preview and retire late video frames when congested. Finalize independently of audio so a camera stall cannot block audio Stop. |
| Main thread and WebView | Choose the device and mode, show consent/armed/recording states and low-rate preview/status. Use one preview frame in flight at a time. Connect finalized, validated assets to the existing linked video/editor and normal project history. |

Windows should prototype with Media Foundation's asynchronous source reader. Retain device capture timing when available. Source-relative timestamps and delivery time have different meanings. Use the driver timing attribute or a measured fallback with quality status. Evaluate an owned helper process to isolate camera and codec hangs. Validate the installed package's camera capability and access-denied path separately from a private development build. [Media Foundation asynchronous callback](https://learn.microsoft.com/en-us/windows/win32/api/mfreadwrite/nn-mfreadwrite-imfsourcereadercallback) · [Device timestamps and QPC](https://learn.microsoft.com/en-us/windows/win32/medfound/mfsampleextension-devicetimestamp) · [Windows camera permissions](https://learn.microsoft.com/en-us/windows/apps/develop/camera/camera-privacy-setting)

JUCE provides asynchronous device open and a convenience movie writer. Prototype it against the timestamp, queue, and recovery requirements before choosing it for production. macOS can implement the same capture contract with AVFoundation on a dedicated serial capture queue and its session clock. [JUCE CameraDevice](https://docs.juce.com/master/classjuce_1_1CameraDevice.html) · [AVFoundation sample delegate queue](https://developer.apple.com/documentation/avfoundation/avcapturevideodataoutput/setsamplebufferdelegate(_:queue:)) · [AVFoundation synchronization clock](https://developer.apple.com/documentation/avfoundation/avcapturesession/synchronizationclock)

## Timing, persistence, and failure behavior

1. Prepare the camera, media writer and available-space reserve before arming. Publish a common record generation and time origin from the DAW sample clock and a host monotonic clock. Start/stop events carry sample positions. Capture frame timestamps carry that same generation after clock mapping. Fit offset and drift from valid observations on a control thread. Preserve real frame presentation times and expose a small manual picture offset for hardware latency.
2. A dropped or late video frame preserves the audio clock and the remaining picture timestamps. Keep a bounded preview and encoder queue, with no audio lock, allocation, video API call or file wait on the callback. Lower preview rate first. If capture cannot keep up, surface frame loss, end the camera leg cleanly and continue the requested audio recording. Camera work still shares CPU, USB and storage bandwidth, so qualify it under concurrent load.
3. Stage audio WAV, picture-only media and a small timebase/recovery manifest under take-owned paths. Test recoverable staging or periodically finalized fragments before treating partial video as recoverable. Finalize output with an atomic publication after validation. Retain finalized audio when the camera unplugs, permissions change, storage fills, the encoder stalls, or the session retires. Use project/generation identity to refuse late as well as duplicate publications.
4. Reuse the current audio recorder's finalization and publish the picture through the existing owned-video import path. Bare picture stays independently linked to the same take identity. The DAW tracks remain editable for comping, EQ, dynamics and noise cleanup. Undo follows the normal clip/project commands and retains media for Redo. Existing playback, repair, collection and export should consume the resulting document without custom camera-only render code.

## Qualification sequence

| Gate | Evidence |
| --- | --- |
| Device and file spike | At least one webcam and one USB camera/capture device if available. Record stable 720p30 and 1080p30 files. Verify actual decoded picture timing, camera permission denied, device busy, and app restart. |
| Synchronization | Capture a visible/audible slate at the start and end of a short pass and a 30-minute take through the intended camera/interface. Measure fixed offset and drift independently from the decoded files. Aim for under one frame of corrected error across the take, with reported losses and any manually calibrated offset. |
| Audio impact | Repeat a representative multitrack session at the same ordinarily supported sample rate/buffer with camera off, preview on, and recording on. Compare callback tail and missed deadlines, recorded samples and discontinuities, writer high-water marks, CPU/storage load and output playback. Stress disk writes, preview and CPU separately. Keep 96 kHz/16-sample deadline qualification deferred. |
| Failure and recovery | Simulate encoder stalls and exhausted queues. Unplug camera, cancel and close projects, recover partial output after interruption, and retry. Verify a complete audio timeline when the picture leg fails. Test low storage and separate destination volume. |
| Finished workflow | Record picture and interface audio, edit dialogue/music in OpenStudio, adjust picture offset, save/reopen, and export with the revised DAW mix. Compare the reopened clips, rendered picture and final sound using the same slate. |
