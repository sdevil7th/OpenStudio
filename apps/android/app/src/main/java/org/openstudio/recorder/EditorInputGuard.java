package org.openstudio.recorder;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * One revocable lease for the WebView's microphone. Android supplies route
 * notifications and OS resource signals, never a second capture or sample clock.
 * No device identifiers or timing data leave the APK.
 */
final class EditorInputGuard {
    private final Activity activity;
    private final AudioManager audio;
    private final CaptureEnvironment environment;
    private final Handler main = new Handler(Looper.getMainLooper());
    private static final Executor defaultWorker = Executors.newSingleThreadExecutor();
    private final Executor worker;
    private static final AudioAttributes media = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build();
    private Session current;

    EditorInputGuard(Activity activity) { this(activity, defaultWorker); }

    EditorInputGuard(Activity activity, Executor worker) {
        this.worker = worker;
        this.activity = activity;
        audio = activity.getSystemService(AudioManager.class);
        environment = new CaptureEnvironment(activity);
    }

    private static boolean send(JavaScriptReplyProxy recipient, String message) {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false;
            recipient.postMessage(message);
            return true;
        } catch (RuntimeException unavailable) { return false; }
    }

    void receive(String value, JavaScriptReplyProxy reply, boolean active) {
        if (value == null || !value.matches("[0-9a-f-]{36}:(dry|monitor|loopback|done)")) return;
        String prefix = value.substring(0, 37);
        String action = value.substring(37);
        if (action.equals("done")) {
            if (current != null && current.prefix.equals(prefix)) current.end(null);
            return;
        }
        if (!active || !permitted()) {
            send(reply, prefix + "inactive");
            return;
        }
        if (current != null) {
            send(reply, prefix + "busy");
            return;
        }
        current = new Session(prefix, reply, action);
        current.start();
    }

    void pause() {
        if (current != null) current.end("inactive");
    }

    private boolean permitted() {
        return activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    // Only the wired measurement can target a line/USB interface. These
    // are not evidence of headphones and cannot qualify live monitoring.
    private int loopbackDevice() {
        int candidate = 0;
        for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (!device.isSink()) continue;
            switch (device.getType()) {
                case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
                case AudioDeviceInfo.TYPE_WIRED_HEADSET:
                case AudioDeviceInfo.TYPE_USB_HEADSET:
                case AudioDeviceInfo.TYPE_USB_DEVICE:
                case AudioDeviceInfo.TYPE_USB_ACCESSORY:
                case AudioDeviceInfo.TYPE_LINE_ANALOG:
                case AudioDeviceInfo.TYPE_LINE_DIGITAL:
                    if (candidate != 0) return 0;
                    candidate = device.getId();
                    break;
                default:
                    break;
            }
        }
        return candidate;
    }

    // This is Android's *predicted* media route. It is not an assertion
    // that the running WebView audio sink is pinned. Keep the headphones
    // warning and the worklet's local mute control in all cases.
    private int predictedOutput(boolean loopback) {
        if (Build.VERSION.SDK_INT < 33) return 0;
        try {
            List<AudioDeviceInfo> devices = audio.getAudioDevicesForAttributes(media);
            int candidate = loopback ? loopbackDevice() : CaptureEnvironment.wiredDevice(audio);
            return CaptureRules.pinnedOutput(candidate, devices.size(),
                    devices.isEmpty() ? 0 : devices.get(0).getId());
        } catch (RuntimeException unavailable) {
            return 0;
        }
    }

    private final class Session extends AudioDeviceCallback implements Runnable {
        final String prefix;
        final JavaScriptReplyProxy reply;
        final boolean guardOutput, loopback;
        int output;
        boolean registered, receiving;
        final Set<Integer> inputs = new HashSet<>();
        final Runnable deadline = () -> end("timeout");
        final BroadcastReceiver noisy = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) { end("route"); }
        };

        Session(String prefix, JavaScriptReplyProxy reply, String action) {
            this.prefix = prefix;
            this.reply = reply;
            guardOutput = !action.equals("dry");
            loopback = action.equals("loopback");
        }

        Set<Integer> inputIds() {
            Set<Integer> ids = new HashSet<>();
            for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_INPUTS))
                if (device.isSource()) ids.add(device.getId());
            return ids;
        }

        String check() {
            String reason = environment.pressure(guardOutput);
            if (reason != null) return reason;
            // A hot-unplug between inventory and callback registration can
            // be absent from the initial callback. Also catch missed events.
            try { return inputs.equals(inputIds()) ? null : "route"; }
            catch (RuntimeException unavailable) { return "route"; }
        }

        void start() {
            if (guardOutput) {
                if (Build.VERSION.SDK_INT < 33) { end(loopback ? "loopback-older" : "older"); return; }
                output = predictedOutput(loopback);
                if (output == 0) { end(loopback ? "loopback-unavailable" : "headphones"); return; }
            }
            try {
                inputs.addAll(inputIds());
                if (inputs.isEmpty()) { end("route"); return; }
                audio.registerAudioDeviceCallback(this, main);
                registered = true;
                if (guardOutput) {
                    IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
                    if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED);
                    else activity.registerReceiver(noisy, filter);
                    receiving = true;
                }
            } catch (RuntimeException unavailable) {
                end("route");
                return;
            }
            run();
        }

        // The first callback contains the existing inventory. A new input can
        // silently reroute the WebView's default mic, even during a dry take.
        @Override public void onAudioDevicesAdded(AudioDeviceInfo[] devices) {
            if (current != this) return;
            for (AudioDeviceInfo device : devices) {
                if (device.isSource() && !inputs.contains(device.getId())) {
                    end("route");
                    return;
                }
            }
            if (guardOutput && predictedOutput(loopback) != output) end("route");
        }

        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] devices) {
            if (current != this) return;
            for (AudioDeviceInfo device : devices) {
                if (device.isSource() || (guardOutput && device.getId() == output)) {
                    end("route");
                    return;
                }
            }
        }

        @Override public void run() {
            if (current != this) return;
            main.postDelayed(deadline, 5000);
            worker.execute(() -> {
                String reason = check();
                main.post(() -> {
                    if (current != this) return;
                    main.removeCallbacks(deadline);
                    if (reason != null) { end(reason); return; }
                    if (!permitted()) { end("inactive"); return; }
                    if (guardOutput && output != predictedOutput(loopback)) { end("route"); return; }
                    // Renew the editor lease only after a fresh native check.
                    if (!send(reply, prefix + "ok")) { end(null); return; }
                    main.postDelayed(this, loopback ? 200 : guardOutput ? 750 : 2000);
                });
            });
        }

        void end(String reason) {
            if (current != this) return;
            current = null;
            main.removeCallbacks(this);
            main.removeCallbacks(deadline);
            try { if (registered) audio.unregisterAudioDeviceCallback(this); }
            catch (RuntimeException ignored) { /* Continue revoking on a failing audio service. */ }
            try { if (receiving) activity.unregisterReceiver(noisy); }
            catch (IllegalArgumentException ignored) { /* Receiver already gone. */ }
            if (reason != null) send(reply, prefix + reason);
        }
    }
}
