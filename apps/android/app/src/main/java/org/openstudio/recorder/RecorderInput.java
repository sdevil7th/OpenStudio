package org.openstudio.recorder;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;

import java.util.ArrayList;
import java.util.List;

/** A route is a session-local choice. No product names, hardware addresses or
 *  serial numbers are needed to disambiguate connected sources. */
final class RecorderInput {
    static final RecorderInput DEFAULT = new RecorderInput(0, 0, CaptureRules.MONO);
    final int id, type, layout;

    RecorderInput(int id, int type, int layout) {
        this.id = id;
        this.type = type;
        this.layout = layout;
    }

    private static int labelForType(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_BUILTIN_MIC: return R.string.built_in;
            case AudioDeviceInfo.TYPE_WIRED_HEADSET: return R.string.headset_mic;
            case AudioDeviceInfo.TYPE_USB_DEVICE:
            case AudioDeviceInfo.TYPE_USB_ACCESSORY:
            case AudioDeviceInfo.TYPE_USB_HEADSET: return R.string.usb_input;
            case AudioDeviceInfo.TYPE_LINE_ANALOG:
            case AudioDeviceInfo.TYPE_LINE_DIGITAL: return R.string.line_input;
            default: return 0;
        }
    }

    String label(Context context) {
        if (id == 0) return context.getString(R.string.default_input);
        int label = labelForType(type);
        if (label == 0) return context.getString(R.string.unavailable_input);
        int shape = layout == CaptureRules.STEREO ? R.string.stereo :
                layout == CaptureRules.LEFT ? R.string.left :
                layout == CaptureRules.RIGHT ? R.string.right : R.string.mono;
        return context.getString(R.string.named_input, context.getString(label), id, context.getString(shape));
    }

    boolean matches(RecorderInput other) {
        return id == other.id && type == other.type && layout == other.layout;
    }

    static List<RecorderInput> choices(AudioManager manager) {
        List<RecorderInput> result = new ArrayList<>();
        result.add(DEFAULT);
        for (AudioDeviceInfo device : manager.getDevices(AudioManager.GET_DEVICES_INPUTS)) {
            int type = device.getType(), id = device.getId();
            if (!device.isSource() || id <= 0 || labelForType(type) == 0) continue;
            int[] counts = device.getChannelCounts();
            for (int choice = CaptureRules.MONO; choice <= CaptureRules.STEREO; ++choice) {
                if (CaptureRules.allowed(id, choice, counts)) result.add(new RecorderInput(id, type, choice));
            }
        }
        return result;
    }

    boolean available(AudioManager manager) {
        if (id == 0) return matches(DEFAULT);
        for (RecorderInput input : choices(manager)) if (matches(input)) return true;
        return false;
    }
}
