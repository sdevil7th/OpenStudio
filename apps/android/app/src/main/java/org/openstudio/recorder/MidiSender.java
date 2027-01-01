package org.openstudio.recorder;

import android.media.midi.MidiInputPort;

import java.io.IOException;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** One peripheral input. Never send blocking MIDI writes from the UI or
 * recording callback. A peripheral may ignore future timestamps, so hold
 * each packet here until its deadline. Only the worker owns the wire. */
final class MidiSender {
    private final ScheduledThreadPoolExecutor queue = new ScheduledThreadPoolExecutor(1);
    private final AtomicInteger epoch = new AtomicInteger();
    private final MidiInputPort port;
    private final Runnable failed;
    private volatile long heartbeat;
    private volatile boolean closed;
    private boolean transport;
    private int channels;
    private static final int MODULATION=1, DAMPER=2, SOFT=4, COLOUR=8, PRESSURE=16, HI_HAT=32;
    private final int[] controllers = new int[16];
    private final boolean[] held = new boolean[16 * 128];

    MidiSender(MidiInputPort port, Runnable failed) {
        this.port = port;
        this.failed = failed;
        queue.setRemoveOnCancelPolicy(true);
        queue.setExecuteExistingDelayedTasksAfterShutdownPolicy(false);
        queue.scheduleWithFixedDelay(() -> {
            long last = heartbeat;
            if (last != 0 && System.nanoTime() - last > 1_000_000_000L) fail();
        }, 250, 250, TimeUnit.MILLISECONDS);
    }

    // Strict allowlist. No running status, system exclusive, device reset,
    // arbitrary control changes or indefinite future events from a WebView.
    static boolean valid(int s, int a, int b, int length) {
        if (s == 248 || s == 250 || s == 251 || s == 252) return length == 1;
        if (s < 128 || s > 242 || a < 0 || a > 127) return false;
        if ((s >> 4) == 12 || (s >> 4) == 13) return length == 2;
        if (length != 3 || b < 0 || b > 127) return false;
        if ((s >> 4) == 11) return a == 11 || control(s, a) != 0 || (b == 0 && (a == 120 || a == 123));
        return (s >> 4) == 8 || (s >> 4) == 9 || (s >> 4) == 10 || (s >> 4) == 14 || s == 242;
    }

    // Only continuous controls with an explicit neutral state may travel
    // from a performance. Feedback uses a separate restricted packet type.
    private static int control(int status, int a) {
        if ((status >> 4) == 13) return PRESSURE;
        if ((status >> 4) != 11) return 0;
        switch (a) {
            case 1: return MODULATION;
            case 4: return HI_HAT;
            case 64: return DAMPER;
            case 67: return SOFT;
            case 74: return COLOUR;
            default: return 0;
        }
    }

    // Absolute control surface feedback only, never banks, pedals, RPN,
    // data entry or channel mode. Keep in sync with midiLearn/feedback.ts.
    private static boolean feedback(int s, int a, int b) {
        return s >= 176 && s <= 191 && b >= 0 && b <= 127
            && (a == 7 || a == 10 || (a >= 16 && a <= 31)
                || (a >= 70 && a <= 83) || (a >= 102 && a <= 119));
    }

    boolean accept(String packet) {
        if (closed || packet == null || packet.length() > 32) return false;
        if ("clear".equals(packet)) {
            epoch.incrementAndGet();
            heartbeat = 0;
            if (queue.getQueue().size() > 1024) return false;
            queue.execute(this::silence);
            return true;
        }
        if ("keep".equals(packet)) { heartbeat = System.nanoTime(); return true; }
        String[] parts = packet.split("/", -1);
        if (parts.length < 2 || parts.length > 4 || queue.getQueue().size() >= 1024) return false;
        final boolean surface = parts[0].equals("cc");
        final int delay, status, a, b;
        try {
            delay = surface ? 0 : Integer.parseInt(parts[0]);
            status = Integer.parseInt(parts[1]);
            a = parts.length >= 3 ? Integer.parseInt(parts[2]) : 0;
            b = parts.length >= 4 ? Integer.parseInt(parts[3]) : 0;
        } catch (NumberFormatException bad) { return false; }
        if (surface) {
            if (parts.length != 4 || !feedback(status, a, b)) return false;
        } else if (delay < 0 || delay > 100000 || !valid(status, a, b, parts.length - 1)) return false;
        final int lane = surface ? 0 : control(status, a);
        final boolean active = lane != 0 && (lane == PRESSURE ? a != 0 : b != (lane == COLOUR ? 64 : 0));
        // A pedal can go down before a note. A neutral cleanup packet or
        // control-surface display update must not start another watchdog.
        if (heartbeat == 0 && (active || status == 250 || status == 251 || (status >> 4) == 9))
            heartbeat = System.nanoTime();
        int expected = epoch.get();
        long due = System.nanoTime() + delay * 1000L;
        queue.schedule(() -> {
            if (closed || expected != epoch.get()) return;
            if (System.nanoTime() - due > 80_000_000L) { fail(); return; }
            if (status == 250 || status == 251) transport = true;
            if (status == 252) transport = false;
            int kind = status >> 4;
            int ch = status & 15;
            // Key pressure is meaningful only for a key this worker sent.
            // Never apply it to a receiver's own note after cancellation.
            if (kind == 10 && !held[ch * 128 + a]) return;
            // The worker owns the wire. Cancelled future events and untouched
            // channels must never create extra controller resets on Stop.
            if (active) controllers[ch] |= lane;
            if (kind == 9 || kind == 14 || (kind == 11 && a == 11)) channels |= 1 << ch;
            if (!write(status, a, b, parts.length - 1)) { fail(); return; }
            if (!active) controllers[ch] &= ~lane;
            if (kind == 8 || kind == 9) held[ch * 128 + a] = kind == 9 && b > 0;
        }, delay, TimeUnit.MICROSECONDS);
        return true;
    }

    private boolean write(int status, int a, int b, int size) {
        try {
            port.send(new byte[]{(byte)status, (byte)a, (byte)b}, 0, size, System.nanoTime());
            return true;
        } catch (IOException | RuntimeException error) { return false; }
    }

    private void silence() {
        if (transport) write(252, 0, 0, 1);
        for (int ch = 0; ch < 16; ch++) {
            int touched = controllers[ch];
            controllers[ch] = 0;
            if ((channels & (1 << ch)) != 0) {
                // Some synths ignore All Notes Off. Release notes actually written
                // to the device, including when a pending note-off was cancelled.
                for (int key = 0; key < 128; key++) if (held[ch * 128 + key]) {
                    write(128 | ch, key, 0, 3);
                    held[ch * 128 + key] = false;
                }
                write(176 | ch, 64, 0, 3);
                write(176 | ch, 123, 0, 3);
                write(224 | ch, 0, 64, 3);
                write(176 | ch, 11, 127, 3);
            } else if ((touched & DAMPER) != 0) write(176 | ch, 64, 0, 3);
            if ((touched & MODULATION) != 0) write(176 | ch, 1, 0, 3);
            if ((touched & HI_HAT) != 0) write(176 | ch, 4, 0, 3);
            if ((touched & SOFT) != 0) write(176 | ch, 67, 0, 3);
            if ((touched & COLOUR) != 0) write(176 | ch, 74, 64, 3);
            if ((touched & PRESSURE) != 0) write(208 | ch, 0, 0, 2);
        }
        channels = 0;
        transport = false;
    }

    private void fail() {
        if (closed) return;
        heartbeat = 0;
        epoch.incrementAndGet();
        silence();
        failed.run();
    }

    void close(Runnable releaseDevice) {
        if (closed) return;
        closed = true;
        epoch.incrementAndGet();
        queue.execute(() -> {
            silence();
            try { ((java.io.Closeable) port).close(); } catch (IOException | RuntimeException ignored) {}
            releaseDevice.run();
            queue.shutdown();
        });
    }
}
