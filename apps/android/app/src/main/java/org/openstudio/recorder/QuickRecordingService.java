package org.openstudio.recorder;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;

import java.io.File;

/** API 33+. A dry, single-take foreground service. No persistent start intent,
 *  microphone on boot, background permission request, monitoring or upload. */
public final class QuickRecordingService extends Service {
    private static final String CHANNEL = "openstudio.quick.input";
    private static final int NOTICE = 317;
    private static Session active; // main thread, no Activity or WebView retained
    private final Handler main = new Handler(Looper.getMainLooper());
    private Session session;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private PendingIntent stopAction;
    private boolean registered, acquired, foreground, issued, destroyed;
    private int noticeAttempts;
    private CaptureEnvironment environment;

    // The Activity reads progress only while visible. Service lifetime does
    // not depend on a binder, recreation or the editor event loop.
    static final class Session {
        final QuickOwner owner;
        final RecorderInput input;
        final File file;
        private QuickRecordingService service;
        volatile int rate, peak, blocks, saved;
        volatile long frames, free = -1;
        int result;
        Session(QuickOwner owner, RecorderInput input, File directory) {
            this.owner = owner;
            this.input = input;
            file = new File(directory, "take-" + java.util.UUID.randomUUID() + ".wav");
        }

        void stop(boolean onlyIfOpening, int reason) {
            if (active != this || !owner.stop(onlyIfOpening, reason)) return;
            RecorderActivity.consent(owner.generation, false, false);
            if (service == null) complete(R.string.cancelled_start);
            else if (!service.issued) service.finish(R.string.cancelled_start);
            else RecorderActivity.io.post(service.worker);
        }

        void complete(int message) {
            if (active != this) return;
            result = message;
            service = null;
            active = null;
            owner.release();
        }
    }

    static Session current() { return active; }

    private static boolean permitted(Context context) {
        if (Build.VERSION.SDK_INT < 33 ||
                context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && channel != null &&
                channel.getImportance() >= NotificationManager.IMPORTANCE_LOW;
    }

    static Session request(RecorderActivity activity, RecorderInput source) {
        if (Build.VERSION.SDK_INT < 33 || active != null || QuickOwner.busy()) return null;
        QuickOwner owner = null;
        try {
            NotificationManager manager = activity.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                    activity.getString(R.string.quick_channel), NotificationManager.IMPORTANCE_LOW));
            if (!permitted(activity)) return null;
            owner = QuickOwner.reserve(true);
            if (owner == null) return null;
            Session take = new Session(owner, source, activity.getNoBackupFilesDir());
            active = take;
            Intent start = new Intent(activity, QuickRecordingService.class).setAction(owner.ticket);
            if (activity.startForegroundService(start) == null) {
                take.complete(R.string.background_failed);
                return null;
            }
            // A delayed or lost launch never authorizes unattended recording.
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                if (active == take && !take.owner.live()) take.stop(true, R.string.cancelled_start);
            }, 4500);
            return take;
        } catch (RuntimeException unavailable) {
            if (active != null && active.owner == owner) active.complete(R.string.background_failed);
            else if (owner != null) owner.release();
            return null;
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        Session take = active;
        String action = intent == null ? null : intent.getAction();
        if (take != null && ("stop-" + take.owner.ticket).equals(action)) {
            take.stop(false, 0);
        } else if (take != null && session == null && take.owner.claim(action)) {
            session = take;
            take.service = this;
            try { advertise(take); }
            catch (RuntimeException unavailable) { finish(R.string.background_failed); }
        } else if (session == null) {
            // Includes null starts, old Stop actions and process recreation.
            stopSelfResult(startId);
        }
        return START_NOT_STICKY;
    }

    private void advertise(Session take) {
        if (Build.VERSION.SDK_INT < 33 || !permitted(this)) { finish(R.string.background_failed); return; }
        Intent end = new Intent(this, QuickRecordingService.class).setAction("stop-" + take.owner.ticket);
        stopAction = PendingIntent.getService(this, 0, end, PendingIntent.FLAG_IMMUTABLE);
        Notification notice = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle(getString(R.string.quick_channel))
                .setContentText(getString(R.string.background_notice))
                .setOnlyAlertOnce(true).setOngoing(true).setUsesChronometer(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .setDeleteIntent(stopAction)
                .addAction(new Notification.Action.Builder(null, getString(R.string.stop), stopAction).build())
                .build();
        startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        foreground = true;
        audio = getSystemService(AudioManager.class);
        environment = new CaptureEnvironment(this);
        main.post(health);
    }

    private boolean visible() {
        for (StatusBarNotification item : getSystemService(NotificationManager.class).getActiveNotifications()) {
            Notification notice = item.getNotification();
            if (item.getId() == NOTICE && CHANNEL.equals(notice.getChannelId()) &&
                    notice.actions != null && notice.actions.length == 1 && stopAction.equals(notice.actions[0].actionIntent))
                return true;
        }
        return false;
    }

    private final AudioDeviceCallback routes = new AudioDeviceCallback() {
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            if (session == null) return;
            for (AudioDeviceInfo device : removed) {
                if (device.getId() == session.input.id || (session.input.id == 0 && device.isSource())) {
                    session.stop(false, R.string.partial_route);
                    return;
                }
            }
        }
    };

    private final Runnable health = new Runnable() {
        @Override public void run() {
            Session take = session;
            if (take == null || take.owner.stopping()) return;
            try {
                if (!permitted(QuickRecordingService.this)) {
                    deny(take, R.string.partial_permission);
                    return;
                }
                // Do not open input on a hidden, delayed or blocked notification.
                if (!visible()) {
                    if (!issued && ++noticeAttempts < 10) main.postDelayed(this, 150);
                    else deny(take, R.string.partial_notification);
                    return;
                }
                if (!registered) {
                    audio.registerAudioDeviceCallback(routes, main);
                    registered = true;
                }
                if (!take.input.available(audio)) { deny(take, R.string.partial_route); return; }
                if (!issued) {
                    focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                            .setOnAudioFocusChangeListener(change -> {
                                if (change < 0) take.stop(false, R.string.partial_focus);
                            }, main).build();
                    acquired = audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
                    if (!acquired || take.owner.stopping()) { finish(R.string.busy); return; }
                    RecorderActivity.consent(take.owner.generation, true, false);
                    issued = true;
                    RecorderActivity.io.post(worker);
                }
                main.postDelayed(this, 750);
            } catch (RuntimeException unavailable) {
                deny(take, R.string.partial_permission);
            }
        }
    };

    private void deny(Session take, int reason) {
        if (issued) take.stop(false, reason);
        else finish(R.string.background_failed);
    }

    // Same single recorder worker and JNI writer as foreground Quick. Only
    // this runnable may finalize a native stream it successfully opened.
    private final Runnable worker = new Runnable() {
        private final int[] values = new int[RecorderActivity.STREAM_VALUES];
        private int rate;
        private long progress, pressureAt, displayAt;
        private boolean finished;

        @Override public void run() {
            if (finished) return;
            Session take = session;
            long now = SystemClock.elapsedRealtime();
            String pressure = null;
            if (now >= pressureAt) {
                take.free = environment.availableBytes();
                int hz = rate > 0 ? rate : 48000;
                long left = CaptureRules.remainingMillis(take.free, hz, take.input.layout, take.frames);
                pressure = environment.pressure(false, take.free);
                if (pressure == null && left <= 0) pressure = "space";
                pressureAt = now + (left < 30000 ? 500 : 2000);
            }
            if (rate == 0) {
                if (!take.owner.stopping() && pressure == null) {
                    rate = RecorderActivity.begin(take.file.getPath(), take.input.id, take.input.layout,
                            0, take.owner.generation, false);
                }
                if (rate <= 0) {
                    done(take, take.owner.stopping() ? R.string.cancelled_start :
                            pressure != null ? RecorderActivity.pressureMessage(pressure, false) :
                            rate == -2 ? R.string.input_fail : R.string.background_failed);
                    return;
                }
                take.rate = rate;
                progress = SystemClock.elapsedRealtime();
                pressureAt = 0;
            }
            long frames = RecorderActivity.pump();
            now = SystemClock.elapsedRealtime();
            if (frames > take.frames) {
                take.frames = frames;
                progress = now;
                if (!take.owner.live()) take.owner.recording();
            }
            boolean failed = frames < 0 || now - progress > 3000;
            if (!take.owner.stopping() && pressure == null && !failed) {
                if (now >= displayAt) {
                    RecorderActivity.readStreamValues(values);
                    take.peak = values[0];
                    take.saved = values[11];
                    take.blocks = values[12];
                    displayAt = now + 125;
                }
                RecorderActivity.io.postDelayed(this, 16);
                return;
            }
            take.owner.stop(false, 0);
            RecorderActivity.consent(take.owner.generation, false, false);
            int message = RecorderActivity.seal(QuickRecordingService.this, take.file, take.input.layout, rate,
                    take.frames, frames, failed, pressure, false, true, take.owner.cause());
            done(take, message);
        }

        private void done(Session take, int message) {
            finished = true;
            RecorderActivity.consent(take.owner.generation, false, false);
            RecorderActivity.io.removeCallbacks(this);
            main.post(() -> finish(message));
        }
    };

    private void finish(int message) {
        Session take = session;
        if (take == null) return;
        session = null;
        main.removeCallbacks(health);
        if (registered) try { audio.unregisterAudioDeviceCallback(routes); } catch (RuntimeException ignored) {}
        if (acquired) try { audio.abandonAudioFocusRequest(focus); } catch (RuntimeException ignored) {}
        if (foreground) stopForeground(STOP_FOREGROUND_REMOVE);
        take.complete(message);
        if (!destroyed) stopSelf();
    }

    @Override public void onTaskRemoved(Intent root) {
        if (session != null) session.stop(false, R.string.partial_hidden);
        super.onTaskRemoved(root);
    }

    @Override public void onDestroy() {
        destroyed = true;
        if (session != null) session.stop(false, R.string.partial_hidden);
        super.onDestroy();
    }
}
