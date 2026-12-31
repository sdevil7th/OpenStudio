package org.openstudio.recorder;

/**
 * Bounded handoff from a USB MIDI 1.0 byte stream to the WebView thread.
 * Preserve channel running status across packets, including fragmented
 * events. Real-time bytes may occur anywhere. System common and SysEx
 * cancel running status. Only clock mode accepts Song Position Pointer.
 */
final class MidiStream {
    static final int FAILED = -1, EMPTY = 0, EVENT = 1;
    private static final int CAPACITY = 256;
    private final int[] words = new int[CAPACITY];
    private final long[] timestamps = new long[CAPACITY];
    private int read, count, status, first = -1, events, bytes;
    private long window, firstTime;
    private boolean failed, scheduled;
    private final boolean clockOnly;

    MidiStream() { this(false); }
    MidiStream(boolean clockOnly) { this.clockOnly = clockOnly; }

    static final class Message {
        int status, key, value;
        long timestamp;

        double age(long now) {
            return timestamp == 0 ? 0 : Math.max(0, now - timestamp) / 1_000_000.0;
        }
    }

    // True requests a single wakeup. If a drain is already scheduled, it
    // also observes a later failure before publishing another queued event.
    synchronized boolean offer(byte[] data, int offset, int length, long timestamp, long now) {
        if (failed) return false;
        if (now - window >= 1_000_000_000L || now < window) {
            window = now;
            events = bytes = 0;
        }
        if (data == null || offset < 0 || length < 0 || offset > data.length - length ||
                length > 65536 - bytes) return fail();
        bytes += length;
        int end = offset + length;
        for (int i = offset; i < end; i++) {
            int b = data[i] & 255;
            // System Reset retires both kinds of input lease in Studio.
            // Never complete a partial note, F1 or F2 across this boundary.
            if (b == 0xff) {
                if (count == CAPACITY || ++events > (clockOnly ? 512 : 2048)) return fail();
                int index = (read + count++) % CAPACITY;
                words[index] = b << 16;
                timestamps[index] = timestamp == 0 ? now : timestamp;
                status = 0;
                first = -1;
                continue;
            }
            if (clockOnly) {
                // Separate opt-in mode. No note or SysEx content is emitted.
                if (b == 248 || b == 250 || b == 251 || b == 252) {
                    if (count == CAPACITY || ++events > 512) return fail();
                    int index = (read + count++) % CAPACITY;
                    words[index] = b << 16;
                    timestamps[index] = timestamp == 0 ? now : timestamp;
                } else if (b < 0xf8) {
                    // Real-time messages may split F1 or F2 across USB packets.
                    // Neither system message allows running status.
                    if (b >= 128) {
                        status = b == 241 || b == 242 ? b : 0;
                        first = -1;
                    } else if (status == 241) {
                        if (count == CAPACITY || ++events > 512) return fail();
                        int index = (read + count++) % CAPACITY;
                        words[index] = 241 << 16 | b << 8;
                        timestamps[index] = timestamp == 0 ? now : timestamp;
                        status = 0;
                    } else if (status == 242) {
                        if (first < 0) first = b;
                        else {
                            if (count == CAPACITY || ++events > 512) return fail();
                            int index = (read + count++) % CAPACITY;
                            words[index] = 242 << 16 | first << 8 | b;
                            timestamps[index] = timestamp == 0 ? now : timestamp;
                            status = 0;
                            first = -1;
                        }
                    }
                }
                continue;
            }
            if (b >= 0xf8) continue;
            if (b >= 0x80) {
                int kind = b >> 4;
                status = kind == 8 || kind == 9 || kind == 10 || kind == 11 || kind == 13 || kind == 14 ? b : 0;
                first = -1;
            } else if (status != 0) {
                if ((status >> 4) == 13) {
                    if (count == CAPACITY || ++events > 2048) return fail();
                    int index = (read + count++) % CAPACITY;
                    words[index] = status << 16 | b << 8;
                    timestamps[index] = timestamp;
                } else if (first < 0) {
                    first = b;
                    firstTime = timestamp;
                } else {
                    if (count == CAPACITY || ++events > 2048) return fail();
                    int index = (read + count++) % CAPACITY;
                    words[index] = status << 16 | first << 8 | b;
                    timestamps[index] = firstTime;
                    first = -1;
                }
            }
        }
        return count > 0 && schedule();
    }

    private boolean schedule() {
        if (scheduled) return false;
        scheduled = true;
        return true;
    }

    synchronized boolean fail() {
        failed = true;
        return schedule();
    }

    synchronized int poll(Message out) {
        if (failed) return FAILED;
        if (count == 0) {
            scheduled = false;
            return EMPTY;
        }
        int word = words[read];
        out.status = word >>> 16;
        out.key = (word >>> 8) & 127;
        out.value = word & 127;
        out.timestamp = timestamps[read];
        read = (read + 1) % CAPACITY;
        --count;
        return EVENT;
    }
}
