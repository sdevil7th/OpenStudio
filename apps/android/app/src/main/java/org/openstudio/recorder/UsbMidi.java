package org.openstudio.recorder;

import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.IOException;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;

/** Exactly one foreground reader or writer per instance. Device and WebView ownership lives on
 * the main looper. Only MidiStream sees Android's incoming byte buffers. */
final class UsbMidi {
    private final MidiManager manager;
    private final Handler main = new Handler(Looper.getMainLooper());
    private Session active;

    private final boolean output;

    UsbMidi(MidiManager manager) { this(manager, false); }
    UsbMidi(MidiManager manager, boolean output) {
        this.manager = manager;
        this.output = output;
    }

    void receive(String request, JavaScriptReplyProxy reply, boolean foreground) {
        receive(request, reply, foreground, false);
    }

    // While the packaged editor captures its mic, only the bounded realtime
    // clock parser may attach. Never reopen an earlier performance session.
    void receive(String request, JavaScriptReplyProxy reply, boolean foreground, boolean capture) {
        if (request == null || request.length() > 256) return;
        try {
            JSONObject action = new JSONObject(request);
            String id = action.getString("id");
            if (!id.matches("[a-f0-9]{32}")) return;
            String op = action.getString("op");
            boolean clock = !output && "clock".equals(op);
            if ((clock || "list".equals(op)) && action.length() == 2) {
                pause();
                active = new Session(id, reply, clock);
                if (!foreground || manager == null || (capture && !clock)) pause();
                else active.list();
            } else if (active != null && id.equals(active.id)) {
                if (foreground && (!capture || active.clock) && "open".equals(op) && action.length() == 3) {
                    active.open(action.getString("port"));
                } else if (foreground && output && "write".equals(op) && action.length() == 3
                        && active.writer != null) {
                    if (!active.writer.accept(action.getString("packet"))) pause();
                } else pause();
            } else if ("open".equals(op)) {
                send(reply, "{\"id\":\"" + id + "\",\"type\":\"closed\"}");
            }
        } catch (JSONException ignored) {
            // Unaddressed requests cannot open or replace a port.
        } catch (RuntimeException unavailable) {
            pause();
        }
    }

    void pause() {
        if (active == null) return;
        Session retiring = active;
        active = null;
        retiring.close();
    }

    private static boolean send(JavaScriptReplyProxy reply, String message) {
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                reply.postMessage(message);
                return true;
            }
        } catch (RuntimeException ignored) {
            // The WebView may disappear while a device is opening.
        }
        return false;
    }

    private static void release(Closeable value) {
        if (value == null) return;
        try { value.close(); } catch (IOException | RuntimeException ignored) {}
    }

    private static final class Endpoint {
        final MidiDeviceInfo info;
        final int port;
        final String key, name;

        Endpoint(MidiDeviceInfo info, int port) {
            this.info = info;
            this.port = port;
            // Use model metadata only. Never request the serial number, the
            // USB descriptor or a provider's free-form connection identifier.
            String model = info.getProperties().getString(MidiDeviceInfo.PROPERTY_PRODUCT, "");
            model = model.replaceAll("[\\p{C}]", "").trim();
            if (model.isEmpty()) model = "USB MIDI";
            int max = Math.min(96, model.length());
            if (Character.isHighSurrogate(model.charAt(max - 1))) --max;
            name = model.substring(0, max) + " · Port " + (port + 1);
            key = "usb-" + info.getId() + "-" + port + "-" + Integer.toHexString(model.hashCode());
        }
    }

    @SuppressWarnings("deprecation")
    private Map<String, Endpoint> endpoints() {
        Iterable<MidiDeviceInfo> devices = Build.VERSION.SDK_INT >= 33
                ? manager.getDevicesForTransport(MidiManager.TRANSPORT_MIDI_BYTE_STREAM)
                : Arrays.asList(manager.getDevices());
        Map<String, Endpoint> ports = new LinkedHashMap<>();
        for (MidiDeviceInfo info : devices) {
            if (info.getType() != MidiDeviceInfo.TYPE_USB || info.isPrivate()) continue;
            // An output port on the peripheral is an input to Studio.
            int count = output ? info.getInputPortCount() : info.getOutputPortCount();
            for (int i = 0; i < count; ++i) {
                Endpoint item = new Endpoint(info, i);
                ports.put(item.key, item);
                if (ports.size() == 64) return ports;
            }
        }
        return ports;
    }

    private final class Session extends MidiManager.DeviceCallback {
        final String id, prefix;
        final JavaScriptReplyProxy reply;
        final MidiStream stream;
        final boolean clock;
        final long origin = System.nanoTime();
        final MidiStream.Message message = new MidiStream.Message();
        final Runnable drain = this::drain;
        final MidiReceiver receiver = new MidiReceiver() {
            @Override public void onSend(byte[] data, int offset, int count, long timestamp) {
                if (stream.offer(data, offset, count, timestamp, System.nanoTime())) main.post(drain);
            }
            @Override public void onFlush() {
                if (stream.fail()) main.post(drain);
            }
        };
        Map<String, Endpoint> offered;
        Endpoint selected;
        boolean registered;
        MidiDevice device;
        MidiOutputPort input;
        MidiSender writer;

        Session(String id, JavaScriptReplyProxy reply, boolean clock) {
            this.clock = clock;
            stream = new MidiStream(clock);
            this.id = id;
            this.reply = reply;
            prefix = "{\"id\":\"" + id + "\",\"type\":\"";
        }

        void list() {
            offered = endpoints();
            StringBuilder text = new StringBuilder(prefix).append("list\",\"ports\":[");
            for (Endpoint item : offered.values()) {
                if (text.charAt(text.length() - 1) != '[') text.append(',');
                text.append("{\"key\":\"").append(item.key)
                    .append("\",\"name\":").append(JSONObject.quote(item.name)).append('}');
            }
            if (!send(reply, text.append("]}").toString())) pause();
        }

        @SuppressWarnings("deprecation")
        void open(String key) {
            if (selected != null || !offered.containsKey(key)) { pause(); return; }
            if (Build.VERSION.SDK_INT >= 33) {
                manager.registerDeviceCallback(MidiManager.TRANSPORT_MIDI_BYTE_STREAM, main::post, this);
            } else manager.registerDeviceCallback(this, main);
            registered = true;
            selected = endpoints().get(key);
            if (selected == null || !selected.info.equals(offered.get(key).info)) { pause(); return; }
            manager.openDevice(selected.info, this::opened, main);
        }

        private void opened(MidiDevice result) {
            if (this != active) { release(result); return; }
            device = result;
            try {
                if (result == null || !selected.info.equals(result.getInfo())) { pause(); return; }
                if (output) {
                    MidiInputPort sink = result.openInputPort(selected.port);
                    if (sink == null) { pause(); return; }
                    writer = new MidiSender(sink, () -> main.post(() -> {
                        if (active == this) pause();
                    }));
                    if (!send(reply, prefix + "ready\"}")) pause();
                    return;
                }
                input = result.openOutputPort(selected.port);
                if (input == null) { pause(); return; }
                input.connect(receiver);
                if (!send(reply, prefix + "ready\"}")) pause();
            } catch (RuntimeException unavailable) {
                pause();
            }
        }

        @Override public void onDeviceRemoved(MidiDeviceInfo info) {
            if (active == this && selected != null && selected.info.equals(info)) pause();
        }

        private void drain() {
            if (this != active) return;
            for (int i = 0; i < 32; ++i) {
                int state = stream.poll(message);
                if (state == MidiStream.EMPTY) return;
                if (state == MidiStream.FAILED) { pause(); return; }
                double age = message.age(System.nanoTime());
                if (clock) {
                    double elapsed = (message.timestamp - origin) / 1_000_000.0;
                    String position = message.status == 242
                            ? ",\"position\":" + (message.key | message.value << 7)
                            : message.status == 241 ? ",\"quarter\":" + message.key : "";
                    if (age > 2000 || !send(reply, prefix + "clock\",\"status\":" +
                            message.status + position + ",\"elapsed\":" + elapsed + "}")) {
                        pause();
                        return;
                    }
                    continue;
                }
                String payload = message.status == 0xff ? "" :
                        "," + message.key + ((message.status >> 4) == 13 ? "" : "," + message.value);
                if (age > 2000 || !send(reply, prefix + "data\",\"bytes\":[" + message.status +
                        payload + "],\"age\":" + age + "}")) {
                    pause();
                    return;
                }
            }
            main.post(drain);
        }

        void close() {
            stream.fail();
            main.removeCallbacks(drain);
            if (registered) {
                try { manager.unregisterDeviceCallback(this); } catch (RuntimeException ignored) {}
            }
            if (input != null) {
                try { input.disconnect(receiver); } catch (RuntimeException ignored) {}
            }
            release(input);
            if (writer != null) writer.close(() -> release(device));
            else release(device);
            send(reply, prefix + "closed\"}");
        }
    }
}
