# Hindi and Bengali voice qualification

## First real synthesis on Windows

From the OpenStudio checkout, this command sets up each missing pack and runs
three technical checks using a synthetic eSpeak reference. Use an unused output
directory for each run. The separate QA pack directory can be reused.

```powershell
python tools/smoke_indic_speech.py --install-missing --device cuda --pack-root build/indic-speech-qa/packs --output build/indic-speech-qa/first-real-audio
```

To finish just the IndicF5 Hindi and Bengali checks on a second drive, run this
in PowerShell from the checkout. Set both paths to the drive with free space.
The model and its Python environment stay under `--pack-root`. The installer
and inference workers use the output volume for temporary files and model
caches. The test reuses the current user's Hugging Face login.

If the offline load check fails after setup has finished downloading and
installing dependencies, the runner keeps the candidate beside the pack as
`<provider>.qa-pending`. Rerun with the same pack root and a new output folder
after correcting the reported issue. The runner verifies the protected receipt,
checks the model files and loads the model before publishing that candidate.
For an IndicF5 candidate with NumPy 1.26.4 and PyArrow 26, keep
`--install-missing` on the retry. It replaces just PyArrow with 19.0.1,
checks that the binary imports against NumPy, and updates the recorded
runtime versions before repeating the offline model load.

```powershell
python -B tools/smoke_indic_speech.py --provider indicf5-local --install-missing --device cuda --pack-root D:\OpenStudio-QA\indic-speech\packs --output "D:\OpenStudio-QA\indic-speech\run-$(Get-Date -Format yyyyMMdd-HHmmss)"
```

Choose `--device cpu` for a CPU run. To compare CPU and CUDA, use separate
pack directories for the two installations. First-time setup requires access to
Hugging Face, PyPI and PyTorch. For IndicF5, use a Hugging Face account with
access granted to the model. Subsequent runs can omit `--install-missing`.
The technical smoke test uses the checkout's known synthetic QA recording. On
a fresh checkout use `--espeak` with an installed eSpeak executable to generate
the test utterance locally.

The three requested outputs are Hindi and Bengali from IndicF5 and the same
Bengali line from BanglaBox. Review the per-provider result if either install or
render fails. Audio qualifies for inspection once the worker identifies the
expected engine, language, revision and generation policy, and the complete
24 kHz mono PCM24 file can be read. A completed run measures the machine that
produced it. Evaluating a person's voice or regional pronunciation requires the
separate enrolled-speaker and listener workflow below.

## Human listening panel

## Microphone and enrollment

The Windows `--voice-cloning-regression-headless` test opens an isolated JUCE test device. It records a four-second known signal, auditions the three-second selection, saves it to a temporary encrypted reference vault, compares the decrypted sample interval, and deletes the enrolled reference. No physical input is opened.

For physical input qualification, run `python tools/verify-voice-microphone.py` to list endpoints and query their supported PCM formats. With the speaker present, pass `--capture --device "exact name from the list"`. The probe starts after a five-second countdown, records eight seconds in memory, then reports signal level and sample count and clears the recording. It leaves Windows device defaults and OpenStudio's audio configuration unchanged. For a listening test, use **Record my voice** in the application to audition and consent to saving the actual excerpt separately.

## Model qualification

Run the harness on the Windows machine with each required OpenStudio voice pack installed. It drives the packaged worker protocol using enrolled references and the same provider, model revision and reference permission metadata as the app. The controller needs Python with NumPy, SciPy and SoundFile for the listening copies. Installing psutil enables host and worker memory measurements. Each model runs in its own installed Python environment.

```powershell
python tools/qualify_indic_speech.py preflight
python tools/qualify_indic_speech.py run --speakers D:/voice-qa/speakers.json --output D:/voice-qa/run-01
python tools/qualify_indic_speech.py score --key D:/voice-qa/run-01/private-key.json --ratings D:/voice-qa/rater-01.csv D:/voice-qa/rater-02.csv
```

For an isolated qualification vault, place `--voice-root D:/voice-qa/vault` before the subcommand. Use a new output directory for each run. Preflight reports receipts/interpreters present, pack logical sizes and machine data. A completed inference run verifies the pinned model through its worker.

## Inputs

Register real consenting speakers via OpenStudio. Use the enrollment ID from the chosen protected reference. Recordings and reference words stay in the local vault. For IndicF5, review and save the exact spoken words and their language on each reference. In the private JSON below, replace the example ID with that enrollment ID and set `localListeningConsent` to true only if the speaker has agreed to synthesis and local listening by the intended evaluators. The harness decrypts only listed enrollments. The local listening directory contains audible reference excerpts and generated speech. Keep it within the scope of that consent.

```json
{
  "speakers": [
    {
      "referenceId": "00000000000000000000000000000000",
      "locale": "bn-IN",
      "localListeningConsent": false,
      "realTakes": {"1": "anchors/kolkata-01.wav"}
    }
  ]
}
```

Use `hi-IN` for Hindi, `bn-IN` for Kolkata Bengali, and `bn-BD` for Dhaka Bengali. The reference language may differ for an explicitly planned cross-language trial. The locale describes the intended listening group. The optional `realTakes` object maps a one-based prompt position to a held-out recording of the same speaker reading that target. Avoid using the model-conditioning excerpt as the held-out human anchor. Keep separate enrollment rows for distinct speaker/reference/locale combinations. The `prompts.json` file supplies 24 target lines per group, including ordinary conversation, amounts, times, names, native-script conjuncts, mixed English and longer lines. Arrange a speaker/locale-specific panel before declaring a default engine.

## Cold and warm runs

The default renders all 24 lines for each speaker. Use `--takes-per-speaker 1` for smoke, `10` for a short warm batch or `50` for a longer run. The production worker accepts 16 jobs per process. The harness rotates processes at that boundary and records every cold start. It tests Hindi with IndicF5 and both Bengali locales with both providers. To exercise a single installed pack, pass `--providers indicf5-local` or `--providers banglabox-local --locales bn-IN bn-BD`. Paired Bengali scores require both providers' takes. Both providers use the same target and source recording. The output is the natural-duration engine result. Test time fitting and export separately in the app.

The private measurements include end-to-end time until the worker publishes a playable WAV, audio duration, real-time factor, process-cold status, conditioning reuse and available memory metrics. Working set is the process high-water mark where the platform supplies one. Private memory is sampled. CUDA allocator figures require worker instrumentation. Null means unavailable. The minimum free bytes on the output volume are a sampled volume observation affected by other activity. Run on clean physical hardware for minimum requirements, record download bytes and peak installation space during an actual installation, and repeat with realistic DAW load. Worker results alone do not qualify app playback or a machine with a different RAM/VRAM capacity.

## Blind listening

The controller retains untouched generated WAVs in `raw/` and publishes `listening/` only after the selected renders finish. Each trial has its target text, a source-speaker reference and anonymously named candidates. The comparison copies use mono 24 kHz PCM16 with a constant per-file gain to match active-speech RMS, limited to prevent clipping. Candidate order within a trial and trial order in the CSV are randomized. Listener copies of the scorecard should travel with the matching listening WAVs only. Keep `private-key.json`, `measurements.json` and `raw/` with the operator.

Give each listener one copy of their region's card (`ratings-hi-IN.csv`, `ratings-bn-IN.csv` or `ratings-bn-BD.csv`) and the matching Hindi or Bengali listener guide. A combined English card is available as `ratings.csv`. Each row uses the same blind sample ID across its translations. Submit only one scored copy per listener per region. The scorer accepts 1–5, १–५ and ১–৫.

Higher scores indicate more natural speech, closer resemblance to the reference speaker, closer pronunciation to the specified region and greater intelligibility. Use notes for missing words, repeats, names, numbers or abrupt endings. Leave unjudged cells blank. Keep Hindi, Kolkata and Dhaka results separate. Reports show per-provider means and coverage in speakers, listeners, trials and distinct prompts. Each paired Bengali dimension gives speaker/listener cells equal weight. The indicative 95% interval resamples both speakers and listeners and is suppressed with fewer than two of either. Small panels remain exploratory. Confirm results by listening to the exact accepted takes.
