package org.openstudio.recorder;

import java.util.Arrays;

/** No Android framework or real MIDI device required. */
public final class MidiStreamTest {
    private static final MidiStream.Message packet = new MidiStream.Message();

    private static byte[] bytes(int... values) {
        byte[] data = new byte[values.length];
        for (int i = 0; i < values.length; i++) data[i] = (byte) values[i];
        return data;
    }

    private static void verify(MidiStream input, int status, int key, int value) {
        assert input.poll(packet) == MidiStream.EVENT;
        assert packet.status == status && packet.key == key && packet.value == value;
    }

    public static void main(String[] args) {
        assert MidiStreamTest.class.desiredAssertionStatus();
        MidiStream clock = new MidiStream(true);
        byte[] cycle = bytes(144,60,127,160,60,88,250,248,240,1,2,248,247,251,255,254,252);
        assert clock.offer(cycle,0,cycle.length,112,222);
        for(int code : new int[]{250,248,248,251,255,252}) {
            verify(clock,code,0,0);
            assert packet.timestamp == 112;
        }
        assert clock.poll(packet) == MidiStream.EMPTY;
        assert !clock.offer(bytes(241),0,1,221,225);
        assert clock.offer(bytes(248, 117, 99),0,3,222,226);
        verify(clock,248,0,0);
        verify(clock,241,117,0);
        assert clock.poll(packet) == MidiStream.EMPTY;
        assert !clock.offer(bytes(242, 125),0,2,221,225);
        byte[] songPosition = bytes(248, 69, 1, 2, 242, 7, 144, 60, 90, 248);
        assert clock.offer(songPosition,0,songPosition.length,222,226);
        verify(clock,248,0,0);
        verify(clock,242,125,69);
        verify(clock,248,0,0);
        assert clock.poll(packet) == MidiStream.EMPTY;
        for (int status : new int[]{241, 242}) {
            byte[] partial = status == 241 ? bytes(241) : bytes(242, 12);
            assert !clock.offer(partial, 0, partial.length, 0, 300);
            assert clock.offer(bytes(255, 11, 248), 0, 3, 0, 301);
            verify(clock,255,0,0);
            assert packet.timestamp == 301;
            verify(clock,248,0,0);
            assert clock.poll(packet) == MidiStream.EMPTY;
        }
        byte[] burst = bytes(
            7, 64,                        // No status yet
            0x91, 55, 0xf8, 120, 57, 0,  // Realtime byte inside a Note On, running Note On
            0x81, 55, 50,
            0xf0, 126, 1, 2, 3, 0xfe, 4, 0xf7, 77, 127,  // SysEx, reset status
            0xaf, 19, 20, 21, 22, 0xc1, 7, 8, 0xd1, 23, 0xf8, 90, // Pressure and running status
            0xbf, 7, 95, 64, 0xfa, 127, 120, 0,           // Controller and panic
            0xf2, 44, 55, 7, 127,                         // System common cancels status
            0xe2, 10, 65, 0xff, 0, 64,                  // No running status after reset
            0x90, 44, 0xff, 99, 60, 100,                // No stale attack either
            0x90, 80, 0x8a, 88, 127                       // Truncated Note On
        );
        for (int split = 0; split <= burst.length; ++split) {
            MidiStream parser = new MidiStream();
            int wake = parser.offer(burst, 0, split, 11, 12) ? 1 : 0;
            if (parser.offer(burst, split, burst.length - split, 22, 24)) ++wake;
            assert wake == 1;
            verify(parser, 0x91, 55, 120);
            assert packet.timestamp == (split > 3 ? 11 : 22);
            verify(parser, 0x91, 57, 0);
            verify(parser, 0x81, 55, 50);
            verify(parser, 0xaf, 19, 20);
            verify(parser, 0xaf, 21, 22);
            verify(parser, 0xd1, 23, 0);
            verify(parser, 0xd1, 90, 0);
            verify(parser, 0xbf, 7, 95);
            verify(parser, 0xbf, 64, 127);
            verify(parser, 0xbf, 120, 0);
            verify(parser, 0xe2, 10, 65);
            verify(parser, 0xff, 0, 0);
            verify(parser, 0xff, 0, 0);
            verify(parser, 0x8a, 88, 127);
            assert parser.poll(packet) == MidiStream.EMPTY;
            assert parser.offer(bytes(80, 127), 0, 2, 12_000_000, 12_100_000);
            verify(parser, 0x8a, 80, 127);
            assert packet.age(13_250_000) == 1.25 && packet.age(0) == 0;
        }

        MidiStream queue = new MidiStream();
        byte[] on = bytes(0x90, 60, 100);
        for (int i = 0; i < 256; ++i) assert queue.offer(on, 0, 3, 0, 0) == (i == 0);
        assert !queue.offer(on, 0, 3, 0, 0); // already scheduled
        assert queue.poll(packet) == MidiStream.FAILED;
        assert !queue.offer(on, 0, 3, 0, 0);

        MidiStream budget = new MidiStream();
        for (int i = 0; i < 4096; ++i) {
            assert budget.offer(on, 0, 3, 0, (i / 2048) * 1_000_000_000L);
            verify(budget, 0x90, 60, 100);
            assert packet.age(1000) == 0;
            assert budget.poll(packet) == MidiStream.EMPTY;
        }
        assert budget.offer(on, 0, 3, 0, 1_000_000_001L);
        assert budget.poll(packet) == MidiStream.FAILED;

        MidiStream bad = new MidiStream();
        assert bad.offer(on, Integer.MAX_VALUE, 3, 0, 0);
        assert bad.poll(packet) == MidiStream.FAILED;
        MidiStream flood = new MidiStream();
        byte[] clocks = new byte[65536];
        Arrays.fill(clocks, (byte) 0xf8);
        assert !flood.offer(clocks, 0, clocks.length, 0, 0);
        assert flood.offer(clocks, 0, 1, 0, 0);
        assert flood.poll(packet) == MidiStream.FAILED;
    }
}
