# Five-input Windows band check · December 16, 2026

Development checkout based on `e989f7af`. This case uses two NAM Racks at
8× embedded Drive oversampling. The [four-rack 4× stress test](nam-qualification-2026-12-15.md)
remains a separate workload. No changes to the oversampler, DSP, presets,
Windows services or saved device configuration were required.

## Monitoring after the session check

The measurements below used a build that required explicit monitoring.
The subsequent revert restores automatic monitoring on armed audio tracks.
The [December 17 follow-up](recording-review-2026-12-17.md) also adds
optional Manual and Direct modes. Select Direct if the interface handles
the entire live mix and you want recorded clips to keep playing. The
following description applies to Automatic.
In both session projects, the linked Arm button now sends **all four**
tracks through the mixer, including drums and vocal. Use headphones for a
live mic. When listening directly through the interface, mute the corresponding
tracks in OpenStudio before arming. This also mutes their clips during playback.
The recorded inputs stay dry. The timings below do not qualify the new mix.

**pass** · The separate Windows CMake Debug build passed 564/564 offline
render/export checks, the realtime track self-test and 519/519 runtime safety
checks. Synthetic inputs reached the master on arm while stopped, in playback,
and when recording from 0 and 17.25 seconds. Stereo polarity and mono centring
were preserved. Arm plus explicit monitoring matched the gain of arm alone.
Disarming silenced the input unless explicit monitoring remained enabled.
Mute suppressed the return while the recorder retained the dry input.
Reports in the evidence directory are `regrarm.json`, `rtarm.json` and
`safetyarm/result.json`.

**not_asserted** · These checks opened no live audio device. They do not
establish the sound at the speakers or deadline performance after the revert.

## Setup during measurement

The Windows Debug probe opens the real Audient USB Audio ASIO driver at
48 kHz with five inputs and two outputs. In the callback, separate synthetic
signals replace the physical inputs. The engine computes the monitor mix
and the harness silences the hardware outputs. The recorder writes four
16-bit WAVs. The verifier reads every frame of every channel and compares it
to its assigned input within two PCM steps, including both drum channels.
The callback timing excludes the surrounding ASIO wrapper and probe signal
generation. The probe has no WebView.

| Track | ASIO channels | File | Software monitor |
| --- | --- | --- | --- |
| Guitar | 1 · Analogue 1 | Mono | Guitar NAM Rack |
| Bass | 2 · Analogue 2 | Mono | Bass NAM Rack |
| Drums | 3 and 4 · SPDIF-1/ADAT-1 and SPDIF-2/ADAT-2 | Stereo | Off |
| Vocal | 5 · ADAT-3 | Mono | Off |

The session projects start unarmed. The Arm link covers all four tracks.
The NAM project uses the saved clean guitar and bass presets as track FX.
The dry alternative had no racks or software returns during these tests. Track faders
start near −12 dB. Input gain determines recorded levels.

## Timings and capture

The [run index](nam-monitoring-runs.csv) includes each attempt under
`session-20261216`. The counts below are engine deadline misses, worker
misses and host overruns. Counts can overlap. Worker and host diagnostics
include the two-second warmup. Engine timings exclude it. Missing rack
calls compare each rack's actual invocations against all processed blocks,
including warmup. A successful process exit alone cannot establish capacity.

| Run | Samples | Measured seconds | Engine / worker / host | Missing guitar / bass calls | Dry WAVs |
| --- | ---: | ---: | ---: | ---: | --- |
| Two-channel control | 8 | 16 | 8 / 84 / 10 | 0 / 23 | pass |
| Two-channel control | 32 | 16 | 0 / 0 / 0 | 0 / 0 | pass |
| Two-channel control | 64 | 16 | 0 / 0 / 0 | 0 / 0 | pass |
| Five inputs before reserve change | 8 | 25 | 22 / 100 / 26 | 2 / 25 | pass |
| Five inputs before reserve change | 16 | 25 | 0 / 0 / 0 | 0 / 0 | pass |
| Five inputs before reserve change | 32 | 25 | 0 / 0 / 0 | 0 / 0 | pass |
| Five inputs before reserve change | 64 | 25 | 0 / 0 / 0 | 0 / 0 | fail |
| Five inputs before reserve change | 128 | 25 | 0 / 0 / 0 | 0 / 0 | pass |
| Rebuilt | 8 | 20 | 11 / 41 / 14 | 0 / 15 | pass |
| Rebuilt | 16 | 20 | 0 / 2 / 1 | 1 / 1 | pass |
| Rebuilt | 32 | 20 | 0 / 0 / 0 | 0 / 0 | pass |
| Rebuilt | 64 | 20 | 0 / 0 / 0 | 0 / 0 | pass |
| Rebuilt | 128 | 20 | 0 / 0 / 0 | 0 / 0 | pass |
| Four backing tracks and meter polling | 64 | 1,200 | 4 / 4 / 4 | 0 / 1 | pass |
| Four backing tracks and meter polling | 128 | 420 | 1 / 1 / 1 | 0 / 0 | pass |
| Four backing tracks and meter polling | 256 | 100 | 0 / 0 / 0 | 0 / 0 | pass |
| Four backing tracks and meter polling | 16 | 1,800 | 12 / 14 / 13 | 3 / 3 | pass |

### Thirty minutes at 16 samples

**fail** · The extended five-input run (`band-long16`) had **17 distinct
measured callbacks with engine or parallel failures out of 5,400,000**.
Twelve ran past 333.33 µs. Fifteen had parallel failure flags, including
ten of those twelve. The remaining five parallel failures occurred inside
the outer callback budget. No warmup failure or truncated failure trace
affected that count. The 14 worker misses and 13 host overruns are separate
counters that can overlap these events. Six jobs were cancelled and one
block was quarantined. Each rack processed 5,405,997 of the 5,406,000
expected blocks including warmup.

**diagnostic_only** · The engine averaged 59.78 µs with p99 at 85.94 µs
and p99.9 at 121.09 µs. The first failure occurred 9 min 22.54 s into
measurement. Thirteen of the 17 failures fell between 26 min 11.69 s and
27 min 35.95 s. The slowest callback took 752.6 µs at 26 min 39.28 s.
Average load therefore misses the problem. This run did not collect
scheduler events or per-job cycles. It cannot distinguish a scheduling
delay from a DSP spike or identify an individual effect as the cause.

**pass** · Both racks retained 8× embedded Drive and all 146 settings per
rack matched the 64-sample run. An independent libsndfile decode checked
all 432,480,000 channel samples, including the two-second warmup. All four
files contained 86,496,000 frames, each channel within one PCM16 step of its
synthetic source. All two-second windows matched exactly within each file.
The recorder counted zero dropped samples, input gaps, lock misses and FIFO
overflows. Playback reported zero read-ahead underruns or concealment.
The device returned to 48 kHz and 16 samples and the saved configuration
was byte-identical. The interface was released without a 32-sample retest.

**not_asserted** · ASIO reported no usable xrun count. These files contain
dry inputs. Their continuity cannot establish the sound of a live monitor
return or rule out audible clicks. The 32-sample case still has only short
coverage for this band setup.

### Short checks and earlier extended runs

**pass** · Start the soundcheck at 256 samples. In the available 100 seconds
the engine met all 18,750 deadlines. Peak callback time reached 2,002.7 µs
against 5,333.33 µs. Both racks processed 19,125 blocks each including
warmup. All 4,896,000 frames per file matched. This short check cannot
exclude intermittent long-session stalls. The saved 16-sample preference
and driver readback were preserved.

**fail** · Monitoring at 8 and 16 samples. At 16 samples on the rebuilt
binary a worker failure during warmup was followed by two flagged blocks
in the measured window at frames 1,024,400 and 1,024,416. Both measured
callbacks returned within the outer block budget. Counting only that timer
would hide missing work.

**fail** · On the first 64-sample run, a stereo WAV write took 6,016.28 ms.
The shared writer exhausted all four old queues after about 7.45 seconds.
The drum file retained 357,440 frames of the expected 1,296,000. No recording
lock miss or input-clock gap was counted. The journal measures elapsed time
inside a write. It cannot separate filesystem, device or thread scheduling.

**pass** · Small recording batches now try 16 seconds of queue space, about
14.65 MiB for these five inputs. If the group exceeds 32 MiB or cannot be
admitted, the entire batch retries at four seconds. Prepared, active and
draining writers continue to share the 512 MiB cap. The per-visit drain
limit and periodic checkpoint policy are unchanged. Ten seconds of queued
audio survived injected blocked writes and flushes, and a stopped-consumer
stereo test checked the final WAV sample by sample. All five rebuilt buffer
cases retained 1,056,000 frames per file with no writer overflow or lock
miss. Storage stalls can still outlast the queue.

**fail** · At 64 samples with four backing tracks, 4 of 900,000 measured
callbacks exceeded 1,333.33 µs. The peak was 1,701.7 µs and p99 was
390.63 µs. The four worker failures coincided with the engine misses.
One following block was quarantined. Guitar processed 901,500 blocks
including warmup and bass processed 901,499. The first miss came about
344 seconds after capture began. The other three came around 531, 919
and 1,070 seconds. These timings do not establish a periodic cause.

**pass** · The 64-sample extended run produced 57,696,000 frames per file
including warmup. All five input channels matched. No recording lock
miss, overflow, playback read-ahead underrun, playback lock failure or
playback continuity concealment was observed. The separate monitoring
failure still matters for playing through a live rack.

**fail** · The seven-minute 128-sample run missed one deadline in 157,500
measured callbacks. The engine, worker and host flags refer to the same
event at frame 7,093,248. The callback took 2,704 µs against 2,666.67 µs
and p99 was 812.5 µs. **pass** · Both racks completed all 158,250 calls
including warmup. All 20,256,000 frames per file matched the input fixtures,
with no capture or playback errors. No listener assessment was made.

## App checks

**pass** · Packaged Windows WebView2 and JUCE opened both projects from an
isolated copy of the saved four-input configuration. Opening the project
activated channels 1 through 5. Native routing, grouped arm and disarm,
profile selection and running 8× racks were read back from JUCE. Physical
outputs were silenced during review. The loader now defers live switches
until routing and FX restoration. The transport sets channels before arming.
The live recorder rejects an inactive or partly active input range before
preparation and again before publication. The UI identifies known missing
channels. The input-only meter in that build was removed when monitoring on
arm was restored.

**pass** · A separate local copy of the NAM project in packaged WebView2
used the guarded synthetic input for a stereo punch on 3/4. The review
removed the arm link and armed only that test track. Audio Settings changed
the isolated configuration from 16 to 128 samples and back, retaining all
five active inputs. Record rolled from 2 s and punched from 3 to 9 s.
Stop created one six-second clip. The independent decoder checked 288,000
stereo frames with zero timeline mismatches and zero device-counter gaps.
The saved project reopened with the same file, duration and compensated
position of 2.995833 s (200 input samples). The two loaded racks each
matched all 146 probe state fields on opening and again after recall,
using 1e−6 numeric tolerance. The template holds the original preset
bytes. Existing version and legacy calibration handling still apply.

The frontend passed 241 focused checks across 11 suites and both isolated
template reloads. The pre-revert Debug build passed 559 native render/export
checks, the realtime track self-test and 519 runtime safety checks.
All 186 packaged web files and 43 copied Python workers matched the source
build. Raw logs, presets and recordings stay local.

**diagnostic_only** · At 48 kHz the driver reports 88 input and 168 output
samples at 16, and 136 input and 168 output samples at 64. Their sums are
about 5.33 and 6.33 ms. At 128 the reported 200 input and 264 output
samples total 9.67 ms. At 256, 328 input plus 408 output samples total
15.33 ms. These figures exclude any additional analog and
signal processing delays. Driver callback arrival intervals reflect batching.

**not_asserted** · ASIO returned −1 for device xruns. Physical clock lock,
optical signal, individual microphones, analog gain, headphone routing,
acoustic feedback, round-trip latency and subjective sound require an actual
line check. The synthetic recordings use the QA SSD. Recording to the user's
normal Documents folder under sync activity needs a separate test.

## Reproduction

Use the pre-revert Debug executable and the same local presets to reproduce
the original monitoring load. The two-channel
control omits `--probe-band-session` and requests two tracks. Each report
needs a fresh output directory. Keep the device free of other clients.

```text
OpenStudio.exe --nam-live-callback-probe Audient --guitar-preset <guitar> --bass-preset <bass> --output-dir <new-directory> --probe-oversampling 8 --probe-rate 48000 --probe-buffers 8,16,32,64,128 --probe-warmup-seconds 2 --probe-seconds 20 --probe-tracks 4 --probe-recording --probe-mix-headroom --probe-band-session
```

For the 16-sample check, set 1,800 measured seconds (1,200 at 64,
420 at 128 or 100 at 256) and append
`--probe-session-load` for four backing tracks and meter polling. Repeat
after a change in driver, host scheduling, presets, input mapping or storage
conditions. Use actual physical sources for listening acceptance.

Local evidence is under `E:/OpenStudio-QA/session-20261216`. Use
`control8`, `band-sweep`, `sweep64-disk-timing.json`, `final-sweep` and
`band-long64`, `band-128`, `band-256` and `band-long16` for native evidence.
See `band-long16-timing-16.json` for the frame join and
`band-long16-wave-verify-16.json` for the second decoder. The packaged reviews are under
`output/playwright/{nam1,nam2,dry1,take1}`. The pre-revert Debug executable
SHA-256 is `c8936a71f45ea32a5175ff4da6992b77192055ceb0b3aadc72ca08b0c887ce2a`.
