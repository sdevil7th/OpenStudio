package org.openstudio.recorder;

import android.Manifest;
import android.util.AtomicFile;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.text.format.Formatter;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/** Foreground recorder with a separate opt-in dry continuation service. All native control and WAV writes are serialized
 *  across Activity recreation. Monitoring is an explicit, single-take opt-in. */
public final class RecorderActivity extends Activity {
    private static final int MIC = 11, EXPORT = 12, NOTIFY = 13;
    static final Handler io;
    static {
        System.loadLibrary("studio_recorder");
        HandlerThread thread = new HandlerThread("OpenStudio recorder");
        thread.start();
        io = new Handler(thread.getLooper());
    }

    static final int STREAM_VALUES = 14;
    static native void consent(int token, boolean active, boolean monitor);
    static native int begin(String destination, int inputDevice, int channels,
                                    int monitorDevice, int token, boolean filter);
    static native void readStreamValues(int[] values);
    static native long pump();
    static native boolean finishTake(int[] receipt);
    static native boolean recover(String destination);

    private enum State { BUSY, READY, RECORDING, PLAYING, BACKGROUND }

    private State state = State.BUSY;
    private File directory, selected, exporting;
    private boolean canInsert, playable, recoveryPending;
    private int inspection;
    private File[] takes = {};
    private String[] takeLabels = {};
    private TextView status, clock, selection, format, headphones, journal;
    private String readyDetails = "";
    private ProgressBar meter;
    private CheckBox monitor, lowCut, background;
    private QuickRecordingService.Session continued;
    private final Runnable refreshContinued = this::checkContinued;
    private int offeredDevice;
    private Button inputButton;
    private RecorderInput source = RecorderInput.DEFAULT;
    private boolean inputLost;
    private CaptureEnvironment environment;
    private boolean foreground;
    private int interruptions;
    private Button record, play, choose, export, openStudio, addTake, retry;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private MediaPlayer player;
    private volatile boolean running;
    private Recording recording;
    private final AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();

    private final BroadcastReceiver noisy = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { routeChanged(); }
    };

    private final AudioDeviceCallback routes = new AudioDeviceCallback() {
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added) { refreshRoutes(); }
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            for (AudioDeviceInfo device : removed) {
                if (source.id != 0 && device.getId() == source.id) inputLost = true;
                if (state == State.RECORDING && recording != null
                        && (inputLost || device.getId() == recording.device
                            || (source.id == 0 && device.isSource()))) routeChanged();
            }
            refreshRoutes();
        }
    };

    private int findHeadphones() {
        return foreground ? CaptureEnvironment.wiredDevice(audio) : 0;
    }

    private void chooseInput() {
        if (state != State.READY || !foreground) return;
        List<RecorderInput> choices = RecorderInput.choices(audio);
        String[] labels = new String[choices.size()];
        int selectedIndex = -1;
        for (int i = 0; i < labels.length; i++) {
            RecorderInput choice = choices.get(i);
            if (!inputLost && source.matches(choice)) selectedIndex = i;
            labels[i] = choice.label(this);
        }
        new AlertDialog.Builder(this).setTitle(R.string.pick_input)
                .setSingleChoiceItems(labels, selectedIndex, (dialog, index) -> {
                    dialog.dismiss();
                    if (state != State.READY || !foreground) return;
                    source = choices.get(index);
                    select(Arrays.asList(takes).indexOf(selected), false);
                    inputLost = !source.available(audio);
                    monitor.setChecked(false);
                    format.setText(R.string.format);
                    status.setText(inputLost ? R.string.input_fail : R.string.ready);
                    refreshRoutes();
                })
                .setNegativeButton(android.R.string.cancel, null).show();
    }

    private void routeChanged() {
        if (state == State.RECORDING && recording != null) recording.routeChanged = true;
        interrupt(R.string.partial_route);
    }

    private void refreshRoutes() {
        if (foreground && !source.available(audio)) inputLost = true;
        boolean ready = state == State.READY;
        inputButton.setEnabled(ready);
        inputButton.setText(inputLost ? getString(R.string.unavailable_input)
                : getString(R.string.input_title, source.label(this)));
        background.setEnabled(ready && !inputLost && !monitor.isChecked());
        record.setEnabled((ready && !inputLost) || state == State.RECORDING ||
                (state == State.BACKGROUND && continued != null && !continued.owner.stopping()));
        record.setAlpha(record.isEnabled() ? 1f : 0.42f);
        int id = findHeadphones();
        if (id != offeredDevice || !foreground || inputLost) {
            offeredDevice = id;
            monitor.setChecked(false);
        }
        boolean live = state == State.RECORDING && recording != null && recording.device != 0;
        if ((live && recording.device != id) || (state == State.RECORDING && inputLost)) {
            routeChanged();
            return;
        }
        monitor.setEnabled(ready && !background.isChecked() && !inputLost && id > 0);
        lowCut.setEnabled(monitor.isEnabled());
        headphones.setText(live ? R.string.monitor_active :
                id > 0 ? R.string.monitor_available : R.string.headphones);
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        setContentView(R.layout.recorder);
        status = findViewById(R.id.status);
        clock = findViewById(R.id.clock);
        monitor = findViewById(R.id.monitor);
        lowCut = findViewById(R.id.low_cut);
        background = findViewById(R.id.background_take);
        if (Build.VERSION.SDK_INT >= 33) background.setVisibility(View.VISIBLE);
        background.setOnCheckedChangeListener((checkbox, enabled) -> {
            if (enabled) monitor.setChecked(false);
            if (state == State.READY) {
                showReadyJournal();
                if (foreground) {
                    refreshRoutes();
                    status.setText(R.string.ready);
                }
            }
        });
        monitor.setOnCheckedChangeListener((checkbox, enabled) -> {
            background.setEnabled(!enabled && state == State.READY && !inputLost);
            if (!enabled) lowCut.setChecked(false);
            lowCut.setVisibility(enabled ? View.VISIBLE : View.GONE);
        });
        meter = findViewById(R.id.level);
        journal = findViewById(R.id.journal);
        format = findViewById(R.id.format);
        headphones = findViewById(R.id.headphones);
        inputButton = findViewById(R.id.input);
        inputButton.setOnClickListener(v -> chooseInput());
        record = findViewById(R.id.record);
        play = findViewById(R.id.play);
        export = findViewById(R.id.export);
        choose = findViewById(R.id.takes);
        retry = findViewById(R.id.retry);
        retry.setOnClickListener(v -> {
            if (!foreground || state != State.READY || !recoveryPending) return;
            String previous = selected == null ? null : selected.getName();
            show(State.BUSY, R.string.recovering);
            continued = QuickRecordingService.current();
            if (continued == null) io.post(() -> loadTakes(R.string.ready, true, previous));
            else checkContinued();
        });
        selection = findViewById(R.id.selected);
        openStudio = findViewById(R.id.studio);
        addTake = findViewById(R.id.add_take);
        if (getCallingActivity() != null) {
            openStudio.setOnClickListener(v -> finish());
            addTake.setOnClickListener(v -> returnTake());
        } else {
            openStudio.setVisibility(View.GONE);
            addTake.setVisibility(View.GONE);
        }
        directory = getNoBackupFilesDir();
        audio = getSystemService(AudioManager.class);
        environment = new CaptureEnvironment(this);
        if (saved != null && saved.containsKey("inputId")) {
            source = new RecorderInput(saved.getInt("inputId"), saved.getInt("inputType"),
                                       saved.getInt("inputLayout"));
            inputLost = saved.getBoolean("inputLost");
        }
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(attributes)
                .setOnAudioFocusChangeListener(change -> { if (change < 0) interrupt(R.string.partial_focus); })
                .build();
        record.setOnClickListener(v -> {
            if (state == State.BACKGROUND && continued != null) continued.stop(false, 0);
            else if (state == State.RECORDING) stopRecording(0);
            else if (state == State.READY) startRecording();
        });
        play.setOnClickListener(v -> {
            if (state == State.PLAYING) stopPlayback(R.string.ready);
            else if (state == State.READY) startPlayback();
        });
        choose.setOnClickListener(v -> chooseTake());
        export.setOnClickListener(v -> exportTake());
        if (saved != null && saved.getString("export") != null) {
            exporting = new File(directory, saved.getString("export"));
        }
        showTime(0);
        show(State.BUSY, R.string.ready);
        String previous = saved != null ? saved.getString("selectedTake") : null;
        continued = QuickRecordingService.current();
        if (continued == null) io.post(() -> loadTakes(R.string.ready, true, previous));
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        if (exporting != null) out.putString("export", exporting.getName());
        if (selected != null && (state == State.READY || state == State.PLAYING))
            out.putString("selectedTake", selected.getName());
        out.putInt("inputId", source.id);
        out.putInt("inputType", source.type);
        out.putInt("inputLayout", source.layout);
        out.putBoolean("inputLost", inputLost);
        super.onSaveInstanceState(out);
    }

    @Override protected void onResume() {
        super.onResume();
        foreground = true;
        if (continued == null) continued = QuickRecordingService.current();
        if (continued != null) checkContinued();
        audio.registerAudioDeviceCallback(routes, null);
        refreshRoutes();
        IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(noisy, filter);
    }

    @Override protected void onPause() {
        foreground = false;
        clock.removeCallbacks(refreshContinued);
        if (continued != null) continued.stop(true, R.string.partial_hidden);
        background.setChecked(false);
        interrupt(R.string.partial_hidden);
        audio.unregisterAudioDeviceCallback(routes);
        refreshRoutes();
        unregisterReceiver(noisy);
        super.onPause();
    }

    private void interrupt(int reason) {
        interruptions++;
        monitor.setChecked(false);
        if (state == State.PLAYING) stopPlayback(R.string.ready);
        if (state == State.RECORDING) stopRecording(reason);
    }

    private void returnTake() {
        if (state != State.READY || selected == null) return;
        if (!canInsert) {
            status.setText(R.string.too_large);
            return;
        }
        setResult(RESULT_OK, new Intent().putExtra(StudioActivity.TAKE, selected.getName()));
        finish();
    }

    private void show(State next, int message) {
        state = next;
        boolean ready = state == State.READY;
        record.setText(state == State.RECORDING || state == State.BACKGROUND ? R.string.stop : R.string.record);
        play.setText(state == State.PLAYING ? R.string.stop : R.string.play);
        play.setEnabled((ready && playable) || state == State.PLAYING);
        retry.setVisibility(recoveryPending ? View.VISIBLE : View.GONE);
        retry.setEnabled(ready && recoveryPending);
        choose.setEnabled(ready && (takes.length > 1 || takes.length == 1 && selected == null));
        export.setEnabled(ready && selected != null);
        openStudio.setEnabled(ready);
        addTake.setEnabled(ready && canInsert);
        for (Button action : new Button[]{play, choose, export, openStudio, addTake}) {
            action.setAlpha(action.isEnabled() ? 1f : 0.42f);
        }
        status.setText(message);
        clock.setKeepScreenOn(next == State.RECORDING);
        if (next != State.RECORDING) meter.setProgress(0);
        refreshRoutes();
    }

    private String time(long millis) {
        if (millis >= 3600000) return getString(R.string.long_time, millis / 3600000, millis / 60000 % 60, millis / 1000 % 60);
        return getString(R.string.time, millis / 60000, millis / 1000 % 60, millis / 100 % 10);
    }

    private static void showChanged(TextView view, String text) {
        if (!text.contentEquals(view.getText())) view.setText(text);
    }

    private void showTime(long millis) { showChanged(clock, time(millis)); }

    private String twoLines(String first, String second) {
        return getString(R.string.recorder_details, first, second);
    }

    private String savedThrough(int blocks, int frames, int rate) {
        if (blocks <= 0) return getString(R.string.pending_sync);
        return getResources().getQuantityString(R.plurals.journal, blocks, time(frames * 1000L / rate), blocks);
    }

    private String space(long bytes) {
        return bytes < 0 ? getString(R.string.unreadable_space)
                : getString(R.string.free_space, Formatter.formatShortFileSize(this, bytes));
    }

    private String remaining(long bytes, int rate, int layout, long frames) {
        long millis = CaptureRules.remainingMillis(bytes, rate, layout, frames);
        if (millis < 0) return getString(R.string.unreadable_space);
        if (millis == 0) return getString(R.string.low_space);
        String estimate = getString(R.string.estimate, space(bytes), time(millis));
        return millis < 60_000 ? getString(R.string.reserve_warning, estimate) : estimate;
    }

    private boolean acquireAudio() {
        if (audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return true;
        status.setText(R.string.busy);
        return false;
    }

    static int pressureMessage(String reason, boolean partial) {
        switch (reason) {
            case "unknown": return partial ? R.string.partial_unknown : R.string.unreadable_space;
            case "hot": return partial ? R.string.partial_hot : R.string.hot;
            case "warm": return partial ? R.string.partial_warm : R.string.warm;
            case "memory": return partial ? R.string.partial_memory : R.string.memory;
            default: return partial ? R.string.partial_space : R.string.low_space;
        }
    }

    private void startRecording() {
        if (!foreground) return;
        final int before = interruptions;
        final int headphonesAtStart = monitor.isChecked() ? offeredDevice : 0;
        final int layout = source.layout;
        show(State.BUSY, R.string.checking_space);
        io.post(() -> {
            long bytes = environment.availableBytes();
            long left = CaptureRules.remainingMillis(bytes, 48000, layout, 0);
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                show(State.READY, left < 0 ? R.string.unreadable_space : left == 0 ? R.string.low_space : R.string.ready);
                if (left <= 0 || !foreground || before != interruptions) return;
                if (headphonesAtStart != 0 && (!monitor.isChecked() || offeredDevice != headphonesAtStart)) {
                    status.setText(R.string.monitor_fail);
                    return;
                }
                openRecording();
            });
        });
    }

    private void openRecording() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC);
            return;
        }
        if (inputLost || !source.available(audio)) {
            inputLost = true;
            refreshRoutes();
            status.setText(R.string.input_fail);
            return;
        }
        final int device = monitor.isChecked() ? offeredDevice : 0;
        if (device != 0 && device != findHeadphones()) {
            refreshRoutes();
            status.setText(R.string.monitor_fail);
            return;
        }
        if (!foreground || isFinishing() || isDestroyed()) return;
        if (background.isChecked() && Build.VERSION.SDK_INT >= 33) {
            if (device != 0) return;
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFY);
                return;
            }
            continued = QuickRecordingService.request(this, source);
            if (continued == null) {
                background.setChecked(false);
                status.setText(R.string.background_failed);
            } else checkContinued();
            return;
        }
        QuickOwner owner = QuickOwner.reserve(false);
        if (owner == null) { status.setText(R.string.busy); return; }
        if (!acquireAudio()) { owner.release(); return; }
        showTime(0);
        format.setText(R.string.format);
        journal.setText(R.string.pending_sync);
        running = true;
        recording = new Recording(owner, new File(directory, "take-" + UUID.randomUUID() + ".wav"), device, lowCut.isChecked());
        consent(recording.generation, true, device != 0);
        show(State.RECORDING, R.string.starting);
        if (running) io.post(recording);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == NOTIFY) {
            background.setChecked(false);
            status.setText(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED
                    ? R.string.background_granted : R.string.background_failed);
        }
        if (code == MIC) {
            boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            status.setText(granted ? R.string.permission_granted : R.string.permission);
        }
    }

    // No Activity reference is held by the service. A recreated Quick UI
    // observes the same take instead of opening a second stream or repairing
    // its still-active .part file.
    private void checkContinued() {
        clock.removeCallbacks(refreshContinued);
        QuickRecordingService.Session take = continued;
        if (take == null || !foreground || isDestroyed()) return;
        if (take.result != 0) {
            continued = null;
            background.setChecked(false);
            show(State.BUSY, R.string.saving);
            String previous = selected == null ? null : selected.getName();
            io.post(() -> loadTakes(take.result, false, take.file.exists() ? take.file.getName() : previous));
            return;
        }
        background.setChecked(true);
        if (state != State.BACKGROUND) {
            ++inspection;
            source = take.input;
            show(State.BACKGROUND, R.string.starting);
            showTime(0);
            journal.setText(R.string.pending_sync);
            format.setText(R.string.background_ready);
        }
        if (take.owner.stopping()) {
            record.setEnabled(false);
            showChanged(status, getString(R.string.saving));
            showChanged(format, getString(R.string.format));
        } else if (take.owner.live() && take.rate > 0) {
            showChanged(status, getString(R.string.background_active));
            showChanged(format, getString(R.string.background_live_hint));
            showTime(take.frames * 1000L / take.rate);
            meter.setProgress(take.peak);
            String progress = savedThrough(take.blocks, take.saved, take.rate);
            showChanged(journal, twoLines(progress, remaining(take.free, take.rate, source.layout, take.frames)));
        }
        clock.postDelayed(refreshContinued, 200);
    }

    private void stopRecording(int interrupted) {
        recording.interrupted = interrupted;
        recording.stopRequested = true;
        recording.revoke();
        monitor.setChecked(false);
        running = false;
        show(State.BUSY, R.string.saving);
        // Finish before the next Activity scans the same directory on rotation.
        io.post(recording::stop);
    }

    private final class Recording implements Runnable {
        final QuickOwner owner;
        final File file;
        final int device, generation;
        final RecorderInput input = source;
        final String previous = selected == null ? null : selected.getName();
        final boolean filter;
        final int[] values = new int[STREAM_VALUES];
        final AtomicBoolean updating = new AtomicBoolean();
        int rate;
        long lastUpdate, lastProgress, lastPressureCheck, previousFrames;
        volatile int interrupted;
        volatile boolean routeChanged, stopRequested;
        int savedBlocks = -1;
        String available, journalLine;
        long pressureInterval = 2000;
        boolean finished;
        Recording(QuickOwner owner, File file, int device, boolean lowCut) {
            this.owner = owner;
            this.filter = lowCut;
            this.file = file;
            this.device = device;
            this.generation = owner.generation;
        }

        void revoke() {
            consent(generation, false, false);
        }

        String mode(int lowLatency) {
            return getString(lowLatency == 1 ? R.string.low_latency : R.string.normal_latency);
        }

        String count(int value) {
            return value < 0 ? "—" : Integer.toString(value);
        }

        void updateDisplay(long frames) {
            if (!updating.compareAndSet(false, true)) return;
            readStreamValues(values);
            int level = values[0];
            // Keep byte queries off the UI thread and format only on fsync
            // or a fresh pressure reading, never at the input callback rate.
            if (savedBlocks != values[12]) {
                savedBlocks = values[12];
                journalLine = twoLines(savedThrough(savedBlocks, values[11], rate), available);
            }
            String progress = journalLine;
            String name = values[13] > 0 ? getString(R.string.record_input, values[13]) : getString(R.string.default_input);
            String details = getString(R.string.input_stats, mode(values[9]), values[1], values[2], count(values[3]), name);
            if (device != 0) details = twoLines(details, getString(R.string.record_output, device,
                    getString(R.string.output_stats, mode(values[10]), values[4], values[5],
                            count(values[6]), values[7], values[8])));
            String display = details;
            runOnUiThread(() -> {
                updating.set(false);
                if (running && recording == this && !isDestroyed()) {
                    showTime(frames * 1000 / rate);
                    meter.setProgress(level);
                    showChanged(journal, progress);
                    showChanged(format, display);
                }
            });
        }

        void stop() {
            io.removeCallbacks(this);
            if (!finished) run();
        }

        String pressure() {
            long bytes = environment.availableBytes();
            int hz = rate > 0 ? rate : 48000;
            long left = CaptureRules.remainingMillis(bytes, hz, input.layout, previousFrames);
            pressureInterval = left < 30_000 ? 500 : 2000;
            available = remaining(bytes, hz, input.layout, previousFrames);
            savedBlocks = -1;
            if (left < 0) return "unknown";
            String pressure = environment.pressure(device != 0, bytes);
            return pressure == null && left <= 0 ? "space" : pressure;
        }

        @Override public void run() {
            if (finished) return;
            if (rate == 0) {
                String pressure = pressure();
                if (!running || pressure != null || (rate = begin(file.getPath(), input.id, input.layout,
                                                                   device, generation, filter)) <= 0) {
                    revoke();
                    finished = true;
                    owner.release();
                    loadTakes(stopRequested ? R.string.cancelled_start :
                            pressure != null ? pressureMessage(pressure, false) :
                            rate == -2 || routeChanged ? R.string.input_fail :
                            rate == -1 ? R.string.monitor_fail : R.string.failed, false, previous);
                    return;
                }
                // The actual stream can have a higher rate than the 48 kHz preview.
                lastProgress = SystemClock.elapsedRealtime();
                lastPressureCheck = lastProgress - pressureInterval;
                runOnUiThread(() -> {
                    if (running && recording == this && !isDestroyed()) status.setText(getString(R.string.recording, rate));
                });
            }
            long frames = pump();
            long now = SystemClock.elapsedRealtime();
            if (frames > previousFrames) {
                previousFrames = frames;
                lastProgress = now;
            }
            boolean failed = frames < 0 || now - lastProgress > 3000;
            String pressure = null;
            if (now - lastPressureCheck >= pressureInterval) {
                pressure = pressure();
                lastPressureCheck = now;
            }
            if (running && !failed && pressure == null) {
                if (now - lastUpdate >= 100) {
                    lastUpdate = now;
                    updateDisplay(frames);
                }
                io.postDelayed(this, 16);
                return;
            }
            finished = true;
            revoke();
            int message = seal(RecorderActivity.this, file, input.layout, rate, previousFrames, frames, failed,
                    pressure, routeChanged, stopRequested, interrupted);
            owner.release();
            loadTakes(message, false, file.exists() ? file.getName() : previous);
        }
    }

    static int seal(Context context, File file, int layout, int rate, long previousFrames, long frames,
                    boolean failed, String pressure, boolean routeChanged, boolean stopRequested, int interrupted) {
        // Native sealed append count, last fault before close and actual input ID.
        // Only successful publication writes a fault code in the range -5..0.
        // A pre-existing file by this name is never evidence of a new take.
        int[] receipt = {0, CaptureRules.UNPUBLISHED, 0};
        boolean complete = finishTake(receipt);
        boolean writeFault = frames == -3 || receipt[1] == -3;
        int message = stopRequested && receipt[1] == 1 ? R.string.cancelled_start
                : !CaptureRules.published(receipt[1]) || !file.exists() ? R.string.failed_save
                : writeFault ? R.string.partial_write
                : "space".equals(pressure) && CaptureRules.atWaveLimit(rate, layout, previousFrames) ? R.string.wave_limit
                : pressure != null ? pressureMessage(pressure, true)
                : frames == -5 || receipt[1] == -5 ? R.string.partial_queue
                : routeChanged || frames == -2 || receipt[1] == -2 ? R.string.partial_route
                : frames == -4 || receipt[1] == -4 ? R.string.partial_overrun
                : interrupted != 0 ? interrupted
                : frames >= 0 && failed ? R.string.partial_stall
                : failed || !complete ? R.string.partial : R.string.saved;
        boolean sealed = message != R.string.failed_save && message != R.string.cancelled_start;
        if (sealed) remember(context, file, message, writeFault ? 0 : receipt[0], receipt[2], layout);
        return message;
    }

    private static void remember(Context context, File take, int reason, int blocks, int device, int layout) {
        AtomicFile store = new AtomicFile(TakeReceipt.sidecar(take));
        FileOutputStream stream = null;
        try {
            stream = store.startWrite();
            new TakeReceipt(context.getResources().getResourceEntryName(reason), blocks, device, layout).write(stream, take);
            store.finishWrite(stream);
        } catch (IOException | SecurityException unavailable) {
            if (stream != null) store.failWrite(stream);
            // The sealed WAV is already durable. Metadata cannot veto playback.
        }
    }

    // Never cache by path. A recovered or replaced WAV can have a different
    // header, duration or modification time even during this process.
    private TakeReceipt receiptFor(File take) {
        File own = TakeReceipt.sidecar(take);
        File source = own.exists() ? own : new File(directory, "last-sealed-receipt");
        try (FileInputStream stream = new AtomicFile(source).openRead()) {
            return TakeReceipt.read(stream, take);
        } catch (IOException | SecurityException unavailable) {
            return null; // Older or interrupted takes may lack a receipt.
        }
    }

    private int recalledReason(TakeReceipt value) {
        if (value == null) return R.string.ready;
        // Resource IDs can change between builds. Only accept stop reasons.
        for (int reason : new int[]{R.string.saved, R.string.restored, R.string.partial,
                R.string.wave_limit, R.string.partial_route, R.string.partial_write,
                R.string.partial_hidden, R.string.partial_focus, R.string.partial_stall,
                R.string.partial_queue, R.string.partial_overrun, R.string.partial_permission, R.string.partial_notification,
                R.string.partial_unknown, R.string.partial_space, R.string.partial_memory,
                R.string.partial_warm, R.string.partial_hot}) {
            if (value.reason.equals(getResources().getResourceEntryName(reason))) return reason;
        }
        return R.string.ready;
    }

    // The recorded/recovered take wins even when two files have identical
    // timestamps. Restoration matches a basename against this private list,
    // never opens a path supplied by saved state.
    private void loadTakes(int message, boolean restore, String preferred) {
        CaptureRules.TakeList scan = CaptureRules.scan(directory, preferred, !restore ? null : take -> {
            if (!recover(take.getPath())) return false;
            remember(this, take, R.string.restored, 0, 0, TakeReceipt.UNKNOWN_LAYOUT);
            return true;
        });
        int result = scan.unavailable ? R.string.library_error
                : restore && scan.retry ? R.string.unrecovered
                : scan.recovered > 0 ? R.string.restored
                : restore && scan.incomplete ? R.string.no_complete_frame : message;
        runOnUiThread(() -> {
            if (!restore && recording != null) {
                running = false;
                recording = null;
                audio.abandonAudioFocusRequest(focus);
            }
            if (isDestroyed()) return;
            if (continued != null) return;
            if (!restore) monitor.setChecked(false);
            takes = scan.files;
            takeLabels = scan.labels;
            recoveryPending = scan.retry;
            select(scan.selection(restore, message == R.string.failed_save), result == R.string.ready);
            show(State.READY, result);
        });
    }

    private void showReadyJournal() {
        String hint = getString(background.isChecked() ? R.string.background_ready : R.string.foreground_hint);
        showChanged(journal, readyDetails.isEmpty() ? hint : twoLines(hint, readyDetails));
    }

    private void select(int index, boolean announce) {
        final int request = ++inspection;
        canInsert = playable = false;
        play.setEnabled(false);
        play.setAlpha(0.42f);
        format.setText(R.string.format);
        addTake.setEnabled(false);
        addTake.setAlpha(0.42f);
        selected = index < 0 ? null : takes[index];
        File take = selected;
        String label = take == null ? getString(takes.length == 0 ? R.string.empty : R.string.choose_saved_take)
                : getString(R.string.selected, index + 1, takes.length);
        selection.setText(label);
        showTime(0);
        readyDetails = "";
        showReadyJournal();
        final RecorderInput requested = source;
        io.post(() -> {
            CaptureRules.TakeInfo info = take == null ? null : CaptureRules.inspect(take);
            boolean fits = info != null && info.fitsTimeline && TransferPolicy.insertable(take.length());
            TakeReceipt receipt = info == null ? null : receiptFor(take);
            int blocks = receipt == null ? 0 : receipt.blocks;
            long bytes = environment.availableBytes();
            String preview = remaining(bytes, 48000, requested.layout, 0);
            String estimate = CaptureRules.remainingMillis(bytes, 48000, requested.layout, 0) > 0
                    ? getString(R.string.before_take, preview) : preview;
            String guidance = info != null && !fits ? twoLines(estimate, getString(R.string.too_large)) : estimate;
            runOnUiThread(() -> {
                if (isDestroyed() || request != inspection || selected != take || running || requested != source) return;
                readyDetails = guidance;
                showReadyJournal();
                if (take != null && info == null) {
                    selection.setText(twoLines(label, getString(R.string.invalid_take)));
                } else if (info != null) {
                    playable = true;
                    play.setEnabled(state == State.READY);
                    play.setAlpha(play.isEnabled() ? 1f : 0.42f);
                    canInsert = fits;
                    addTake.setEnabled(state == State.READY && fits);
                    addTake.setAlpha(addTake.isEnabled() ? 1f : 0.42f);
                    long duration = info.durationMillis;
                    String length = getString(R.string.take_length, label, time(duration));
                    String receiptLine = blocks <= 0 ? length
                            : getResources().getQuantityString(R.plurals.receipt, blocks, length, blocks);
                    int shape = info.channels == 2 ? R.string.stereo :
                            receipt != null && receipt.layout == CaptureRules.LEFT ? R.string.left :
                            receipt != null && receipt.layout == CaptureRules.RIGHT ? R.string.right : R.string.mono;
                    // Even the largest valid mono PCM16 RIFF has fewer than 2^31 frames.
                    String summary = getResources().getQuantityString(R.plurals.take_summary, (int) info.frames,
                            info.rate, getString(shape), info.frames);
                    if (receipt != null && receipt.device > 0)
                        summary = getString(R.string.take_input, summary, getString(R.string.record_input, receipt.device));
                    int reason = recalledReason(receipt);
                    if (reason != R.string.ready && reason != R.string.saved)
                        summary = twoLines(summary, getString(reason));
                    selection.setText(twoLines(receiptLine, summary));
                    if (state == State.READY) {
                        if (announce && status.getText().toString().equals(getString(R.string.ready))) status.setText(reason);
                        showTime(duration);
                    }
                }
            });
        });
    }

    private void chooseTake() {
        new AlertDialog.Builder(this).setTitle(R.string.takes)
                .setSingleChoiceItems(takeLabels, Arrays.asList(takes).indexOf(selected), (dialog, index) -> {
                    dialog.dismiss();
                    if (!foreground || state != State.READY) return;
                    select(index, true);
                    // Re-enable WAV export after an explicit choice, even for
                    // a damaged take. Playback and insertion await inspection.
                    show(State.READY, R.string.ready);
                })
                .setNegativeButton(android.R.string.cancel, null).show();
    }

    private void startPlayback() {
        if (!playable || selected == null || !acquireAudio()) return;
        show(State.PLAYING, R.string.playing);
        player = new MediaPlayer();
        player.setAudioAttributes(attributes);
        player.setOnPreparedListener(p -> {
            if (p == player) { p.start(); clock.post(progress); }
        });
        player.setOnCompletionListener(p -> { if (p == player) stopPlayback(R.string.ready); });
        player.setOnErrorListener((p, what, extra) -> {
            if (p == player) stopPlayback(R.string.failed_play);
            return true;
        });
        try {
            player.setDataSource(selected.getPath());
            player.prepareAsync();
        } catch (IOException | IllegalArgumentException e) {
            stopPlayback(R.string.failed_play);
        }
    }

    private final Runnable progress = new Runnable() {
        @Override public void run() {
            if (player != null) {
                showTime(player.getCurrentPosition());
                clock.postDelayed(this, 100);
            }
        }
    };

    private void stopPlayback(int message) {
        clock.removeCallbacks(progress);
        player.release();
        player = null;
        audio.abandonAudioFocusRequest(focus);
        show(State.READY, message);
    }

    private void exportTake() {
        exporting = selected;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("audio/wav")
                .putExtra(Intent.EXTRA_TITLE, selected.getName());
        try {
            startActivityForResult(intent, EXPORT);
        } catch (ActivityNotFoundException e) {
            exporting = null;
            status.setText(R.string.failed_export);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != EXPORT) return;
        File source = exporting;
        exporting = null;
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || source == null || uri == null || !"content".equals(uri.getScheme())) return;
        show(State.BUSY, R.string.exporting);
        io.post(() -> {
            boolean ok = false;
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException();
                Files.copy(source.toPath(), out);
                ok = true;
            } catch (IOException | SecurityException e) {
                ok = false;
            }
            int message = ok ? R.string.exported : R.string.failed_export;
            runOnUiThread(() -> { if (!isDestroyed()) show(State.READY, message); });
        });
    }
}
