package org.openstudio.recorder;

import android.app.ActivityManager;
import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.StatFs;

/** Worker-only pressure checks. Never invoked from an audio callback. */
final class CaptureEnvironment {
    private final ActivityManager memory;
    private final PowerManager power;
    private final String storage;

    CaptureEnvironment(Context context) {
        memory = context.getSystemService(ActivityManager.class);
        power = context.getSystemService(PowerManager.class);
        storage = context.getNoBackupFilesDir().getAbsolutePath();
    }

    long availableBytes() {
        try {
            return new StatFs(storage).getAvailableBytes();
        } catch (RuntimeException unavailable) {
            return -1;
        }
    }

    String pressure(boolean monitoring) { return pressure(monitoring, availableBytes()); }

    String pressure(boolean monitoring, long free) {
        int thermal = 0;
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        try {
            if (Build.VERSION.SDK_INT >= 29 && power != null) thermal = power.getCurrentThermalStatus();
        } catch (RuntimeException unavailable) { /* Optional sensor on vendor builds. */ }
        try {
            if (memory != null) memory.getMemoryInfo(info);
        } catch (RuntimeException unavailable) { /* Continue with storage and thermal checks. */ }
        return CaptureRules.pressure(thermal, info.lowMemory, free, monitoring);
    }

    static int wiredDevice(AudioManager manager) {
        int candidate = 0;
        for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int type = device.getType();
            if (device.isSink() && (type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_USB_HEADSET)) {
                if (candidate != 0) return 0;
                candidate = device.getId();
            }
        }
        return candidate;
    }
}
