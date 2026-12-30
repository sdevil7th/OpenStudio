package org.openstudio.recorder;

import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiReceiver;
import android.os.Build;
import android.os.Handler;
import androidx.webkit.JavaScriptReplyProxy;

/** Simulated Android host, using the application's actual bridge and parser. */
public final class UsbMidiTest {
    private static final String A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private static final String B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    private static final String PORT = "usb-12-1-" + Integer.toHexString("Test Device".hashCode());
    private final MidiManager manager = new MidiManager();
    private final MidiDeviceInfo info = new MidiDeviceInfo(12, 1, 2);
    private final JavaScriptReplyProxy reply = new JavaScriptReplyProxy();
    private final UsbMidi bridge = new UsbMidi(manager);

    private static String command(String id, String op) {
        return "{\"id\":\"" + id + "\",\"op\":\"" + op + "\"" +
                (op.equals("open") ? ",\"port\":\"" + PORT + "\"" : "") + "}";
    }
    private void send(String id, String op) { bridge.receive(command(id, op), reply, true); }
    private String last() { return reply.messages.get(reply.messages.size() - 1); }
    private void released(MidiDevice d) {
        assert d.closed && d.port.closed && manager.callback == null;
        assert last().contains("\"closed\"");
    }
    private MidiDevice begin() {
        send(A, "list");
        send(A, "open");
        MidiDevice d = new MidiDevice(info);
        manager.opening.onDeviceOpened(d);
        assert last().contains("\"ready\"");
        return d;
    }

    private void run() {
        manager.devices.add(info);
        manager.devices.add(new MidiDeviceInfo(23, 2, 1));
        manager.devices.add(new MidiDeviceInfo(24, 3, 1));
        manager.devices.add(new MidiDeviceInfo(999, 1, 2));
        manager.devices.add(new MidiDeviceInfo(61, 1, 0));
        bridge.receive(command(A, "list"), reply, false);
        assert last().contains("\"closed\"");
        send(A, "list");
        assert last().contains(PORT) && last().contains("Port 2");
        assert last().split("usb-", -1).length == 3;
        send(A, "open");
        MidiManager.OnDeviceOpenedListener retired = manager.opening;
        send(B, "list");
        MidiDevice stale = new MidiDevice(info);
        retired.onDeviceOpened(stale);
        assert stale.closed && manager.callback == null;
        int size = reply.messages.size();
        send(A, "close");
        assert reply.messages.size() == size;
        manager.devices.remove(info);
        send(B, "open");
        assert last().contains("\"closed\"") && manager.callback == null;

        manager.devices.add(info);
        MidiDevice d = begin();
        send(B, "close");
        assert !d.closed;
        MidiReceiver receiver = d.port.receiver;
        byte[] notes = {(byte) 0x91, 70, 100, 70, 0};
        receiver.onSend(notes, 0, 5, 0);
        notes[2] = 71;
        Handler.drain();
        assert reply.messages.get(reply.messages.size()-2).contains("[145,70,100],\"age\":0.0");
        assert last().contains("[145,70,0]");
        receiver.onSend(new byte[]{(byte) 0xff, 71, 70}, 0, 3, 0);
        Handler.drain();
        assert last().contains("\"type\":\"data\",\"bytes\":[255],\"age\":");
        receiver.onSend(notes, 0, 5, 0);
        manager.callback.onDeviceRemoved(info);
        receiver.onSend(notes, 0, 5, 0);
        Handler.drain();
        released(d);

        bridge.receive(command(A, "list"), reply, true, true);
        assert last().contains("\"closed\"");
        bridge.receive(command(B, "clock"), reply, true, true);
        assert last().contains(PORT);
        bridge.receive(command(B, "open"), reply, true, true);
        MidiDevice clock = new MidiDevice(info);
        manager.opening.onDeviceOpened(clock);
        assert last().contains("\"ready\"");
        int before = reply.messages.size();
        clock.port.receiver.onSend(notes, 0, 5, 0);
        Handler.drain();
        assert reply.messages.size() == before;
        clock.port.receiver.onSend(new byte[]{(byte) 0xf8}, 0, 1, 0);
        Handler.drain();
        assert last().contains("\"status\":248");
        clock.port.receiver.onSend(new byte[]{(byte) 0xf1, 0x74}, 0, 2, 0);
        Handler.drain();
        assert last().contains("\"status\":241,\"quarter\":116");
        clock.port.receiver.onSend(new byte[]{(byte) 0xff}, 0, 1, 0);
        Handler.drain();
        assert last().contains("\"type\":\"clock\",\"status\":255,\"elapsed\":");
        bridge.pause();
        released(clock);

        MidiDevice fresh = begin();
        fresh.port.receiver.onSend(notes, 0, 5, System.nanoTime() - 3_000_000_000L);
        Handler.drain();
        released(fresh);
        MidiDevice paused = begin();
        bridge.pause();
        bridge.pause();
        released(paused);
        MidiDevice overload = begin();
        for (int i = 0; i < 129; i++) overload.port.receiver.onSend(notes, 0, 5, 0);
        Handler.drain();
        released(overload);
        MidiDevice flush = begin();
        flush.port.receiver.onFlush();
        Handler.drain();
        released(flush);
        MidiDevice closed = begin();
        send(A, "close");
        released(closed);

        manager.devices.add(new MidiDeviceInfo(42, 1, 500));
        send(B, "list");
        assert last().split("usb-", -1).length == 65;
        bridge.pause();
    }
    public static void main(String[] args) {
        assert UsbMidiTest.class.desiredAssertionStatus();
        for (int sdk : new int[] {27, 32, 33, 36}) {
            Build.VERSION.SDK_INT = sdk;
            new UsbMidiTest().run();
        }
    }
}
