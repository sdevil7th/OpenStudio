package org.openstudio.recorder;

import java.io.File;
import java.nio.file.Files;

public class CaptureRulesTest {
    static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }
    private static void durations() throws Exception {
        java.io.File file = new java.io.File("recording.wav");
        check(CaptureRules.inspect(file) == null);
        for (int channels : new int[]{1, 2}) {
            int rate = 44100;
            int data = rate * channels * 3;
            java.nio.ByteBuffer wav = java.nio.ByteBuffer.allocate(44 + data).order(java.nio.ByteOrder.LITTLE_ENDIAN);
            wav.put("RIFF".getBytes("US-ASCII")).putInt(36 + data).put("WAVEfmt ".getBytes("US-ASCII"));
            wav.putInt(16).putShort((short) 1).putShort((short) channels).putInt(rate).putInt(rate * 2 * channels);
            wav.putShort((short) (channels * 2)).putShort((short) 16).put("data".getBytes("US-ASCII")).putInt(data);
            java.nio.file.Files.write(file.toPath(), wav.array());
            CaptureRules.TakeInfo info = CaptureRules.inspect(file);
            check(info.durationMillis == 1500 && info.frames == 66150 && info.channels == channels && info.rate == rate);
            // A SIGKILL can leave both names linked to the same sealed WAV.
            File folder = new File("published-" + channels);
            check(folder.mkdir());
            File saved = new File(folder, "take-example.wav");
            File pending = new File(folder, "take-example.wav.part");
            Files.copy(file.toPath(), saved.toPath());
            Files.createLink(pending.toPath(), saved.toPath());
            CaptureRules.TakeList scan = CaptureRules.scan(folder, null,
                    take -> { throw new AssertionError("Cannot recover a published take twice"); });
            check(!scan.retry && !scan.incomplete && scan.recovered == 0 && scan.files.length == 1);
            check(scan.selection(true, false) == 0 && Files.isSameFile(saved.toPath(), pending.toPath()));
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            int layout = channels == 2 ? CaptureRules.STEREO : CaptureRules.RIGHT;
            new TakeReceipt("partial_focus", 124, 12, layout).write(bytes, file);
            byte[] sealed = bytes.toByteArray();
            TakeReceipt recalled = TakeReceipt.read(new java.io.ByteArrayInputStream(sealed), file);
            check(recalled != null && recalled.blocks == 124 && recalled.reason.equals("partial_focus"));
            check(recalled.device == 12 && recalled.layout == layout);
            java.io.File other = new java.io.File("other.wav");
            java.nio.file.Files.copy(file.toPath(), other.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            check(other.setLastModified(file.lastModified()));
            check(!TakeReceipt.sidecar(other).equals(TakeReceipt.sidecar(file)));
            try (java.io.OutputStream original = new java.io.FileOutputStream(TakeReceipt.sidecar(file));
                 java.io.OutputStream recovery = new java.io.FileOutputStream(TakeReceipt.sidecar(other))) {
                original.write(sealed);
                new TakeReceipt("restored", 0).write(recovery, other);
            }
            try (java.io.InputStream original = new java.io.FileInputStream(TakeReceipt.sidecar(file));
                 java.io.InputStream recovery = new java.io.FileInputStream(TakeReceipt.sidecar(other))) {
                check(TakeReceipt.read(original, file).reason.equals("partial_focus"));
                TakeReceipt restored = TakeReceipt.read(recovery, other);
                check(restored.layout == TakeReceipt.UNKNOWN_LAYOUT && restored.device == 0 && restored.blocks == 0);
            }
            // The previous latest-only receipt remains readable. Neither the
            // selected device nor the individual input pin is inferred.
            int legacyLength = sealed.length - 16;
            byte[] legacy = java.util.Arrays.copyOf(sealed, legacyLength);
            java.nio.ByteBuffer.wrap(legacy).putInt(1);
            TakeReceipt previous = TakeReceipt.read(new java.io.ByteArrayInputStream(legacy), file);
            check(previous.layout == TakeReceipt.UNKNOWN_LAYOUT && previous.blocks == 124);
            byte[] corrupt = sealed.clone();
            java.nio.ByteBuffer metadata = java.nio.ByteBuffer.wrap(corrupt);
            metadata.putInt(legacyLength, 48000);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(corrupt), file) == null);
            metadata.putInt(legacyLength, rate);
            metadata.putInt(legacyLength + 12, channels == 2 ? CaptureRules.LEFT : CaptureRules.STEREO);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(corrupt), file) == null);
            metadata.putInt(legacyLength + 12, layout);
            metadata.putInt(legacyLength + 8, -1);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(corrupt), file) == null);
            metadata.putInt(legacyLength + 8, 12);
            metadata.putInt(legacyLength - 4, Integer.MAX_VALUE);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(corrupt), file) == null);
            // A valid take at the same path with updated metadata must not
            // inherit the earlier process-local interruption reason or count.
            long original = file.lastModified();
            check(file.setLastModified(original - 30000));
            check(CaptureRules.inspect(file) != null);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(sealed), file) == null);
            check(file.setLastModified(original));
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(sealed), file) != null);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(sealed, 0, sealed.length-1), file) == null);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(sealed), new java.io.File("other.wav")) == null);
            bytes.reset();
            try {
                new TakeReceipt("saved", Integer.MAX_VALUE).write(bytes, file);
                throw new AssertionError("Invalid block count was written");
            } catch (java.io.IOException expected) { check(bytes.size() == 0); }
            wav.putShort(22, (short) 0);
            java.nio.file.Files.write(file.toPath(), wav.array());
            check(CaptureRules.inspect(file) == null);
            check(TakeReceipt.read(new java.io.ByteArrayInputStream(sealed), file) == null);
            java.nio.file.Files.write(file.toPath(), new byte[17]);
            check(CaptureRules.inspect(file) == null);
        }
    }

    private static void recoveryScan() throws Exception {
        File directory = new File("takes");
        check(CaptureRules.scan(directory, null, null).unavailable);
        check(directory.mkdir());
        File first = new File(directory, "take-1.wav"), second = new File(directory, "take-2.wav");
        File part1 = new File(directory, "take-1.wav.part"), part2 = new File(directory, "take-2.wav.part");
        // Both simulated interruptions have enough bytes for a stereo frame.
        Files.write(part1.toPath(), java.util.Arrays.copyOf(new byte[]{1}, 48));
        Files.write(part2.toPath(), java.util.Arrays.copyOf(new byte[]{2}, 48));
        Files.write(new File(directory, "untouched.wav.part").toPath(), new byte[]{3});
        CaptureRules.TakeList waiting = CaptureRules.scan(directory, "../outside.wav", null);
        check(waiting.retry && waiting.selected == -1 && waiting.files.length == 0);
        CaptureRules.TakeList partial = CaptureRules.scan(directory, null,
                take -> take.equals(first) && part1.renameTo(take));
        check(partial.retry && partial.recovered == 1 && partial.files.length == 1 && partial.selected == 0);
        check(part2.exists() && !part1.exists());
        CaptureRules.TakeList retry = CaptureRules.scan(directory, first.getName(), part2::renameTo);
        check(!retry.retry && retry.recovered == 1 && retry.files.length == 2);
        check(retry.files[retry.selected].equals(second));
        check(retry.labels.length == 2 && retry.labels[0].startsWith("1 ") && retry.labels[1].startsWith("2 "));
        check(first.setLastModified(second.lastModified()));
        CaptureRules.TakeList reopened = CaptureRules.scan(directory, first.getName(), take -> {
            throw new AssertionError("Unexpected duplicate recovery");
        });
        check(!reopened.retry && reopened.recovered == 0 && reopened.files[reopened.selected].equals(first));
        Files.write(part1.toPath(), java.util.Arrays.copyOf(new byte[]{99}, 48));
        CaptureRules.TakeList collision = CaptureRules.scan(directory, "../outside.wav", take -> {
            throw new AssertionError("Cannot overwrite a sealed take");
        });
        check(collision.retry && collision.files.length == 2 && collision.files[1].equals(second));
        check(collision.selected == -1 && collision.selection(true, false) == -1);
        check(Files.readAllBytes(part1.toPath())[0] == 99 && Files.readAllBytes(first.toPath())[0] == 1);
        Files.write(part1.toPath(), new byte[44]);
        CaptureRules.TakeList emptySibling = CaptureRules.scan(directory, null, take -> {
            throw new AssertionError("Cannot touch a sealed take, even with an empty sibling");
        });
        check(emptySibling.incomplete && !emptySibling.retry && emptySibling.selection(true, false) == -1);
        check(part1.length() == 44 && Files.readAllBytes(first.toPath())[0] == 1);
    }

    private static void interruptedSelection() throws Exception {
        File directory = new File("interrupted");
        check(directory.mkdir());
        File previous = new File(directory, "take-previous.wav");
        byte[] old = new byte[]{3, 4, 5};
        Files.write(previous.toPath(), old);
        File interrupted = new File(directory, "take-failed.wav.part");
        Files.write(interrupted.toPath(), new byte[128]);
        CaptureRules.TakeList failed = CaptureRules.scan(directory, previous.getName(), null);
        check(failed.retry && failed.files.length == 1 && failed.selection(false, true) == -1);
        check(failed.selection(false, false) == 0); // a successful explicit selection still works
        CaptureRules.TakeList cancelled = CaptureRules.scan(directory, null, null);
        check(cancelled.files.length == 1 && cancelled.selection(false, false) == -1);
        CaptureRules.TakeList retry = CaptureRules.scan(directory, previous.getName(), take -> false);
        check(retry.retry && !retry.incomplete && retry.selection(true, false) == -1);
        check(CaptureRules.scan(directory, "take-missing.wav", null).selection(false, false) == -1);

        File empty = new File(directory, "take-empty.wav.part");
        for (int length : new int[]{0, 22, 44, 45, 46, 47}) {
            byte[] bytes = new byte[length];
            if (length > 22) bytes[22] = 2; // stereo needs four complete data bytes
            Files.write(empty.toPath(), bytes);
            CaptureRules.TakeList mixed = CaptureRules.scan(directory, null, take -> false);
            check(mixed.retry && mixed.incomplete && mixed.selection(true, false) == -1);
            check(java.util.Arrays.equals(bytes, Files.readAllBytes(empty.toPath())));
        }
        // A real retry leaves the header-only file private and the older
        // recording alone. Only the newly recovered take is selected.
        CaptureRules.TakeList repaired = CaptureRules.scan(directory, previous.getName(), take ->
                take.getName().equals("take-failed.wav") && interrupted.renameTo(take));
        check(repaired.recovered == 1 && !repaired.retry && repaired.incomplete);
        check(repaired.files[repaired.selection(true, false)].getName().equals("take-failed.wav"));
        CaptureRules.TakeList reopened = CaptureRules.scan(directory, null, take -> false);
        check(!reopened.retry && reopened.incomplete && reopened.selection(true, false) == -1);
        CaptureRules.TakeList afterSave = CaptureRules.scan(directory, previous.getName(), null);
        check(!afterSave.retry && afterSave.incomplete && afterSave.selection(false, false) == afterSave.selected);
        byte[] mono = new byte[46];
        mono[22] = 1;
        Files.write(empty.toPath(), mono);
        CaptureRules.TakeList oneFrame = CaptureRules.scan(directory, null, take -> false);
        check(oneFrame.retry && !oneFrame.incomplete);
        check(java.util.Arrays.equals(old, Files.readAllBytes(previous.toPath())));
    }

    public static void main(String[] args) throws Exception {
        check(!CaptureRules.published(CaptureRules.UNPUBLISHED));
        check(!CaptureRules.published(1));
        for (int fault = -5; fault <= 0; ++fault) check(CaptureRules.published(fault));
        interruptedSelection();
        durations();
        recoveryScan();
        for (int hz : new int[]{8000, 44100, 48000, 192000, 384000}) {
            long limit = 1800L * hz;
            check(new CaptureRules.TakeInfo(limit, hz, 1).fitsTimeline);
            CaptureRules.TakeInfo over = new CaptureRules.TakeInfo(limit + 1, hz, 2);
            check(!over.fitsTimeline && over.durationMillis == 1800000);
        }
        long rate = 48000;
        long reserve = CaptureRules.RESERVE + 44;
        long tenSeconds = reserve + 13 * rate * 2;
        check(CaptureRules.remainingMillis(tenSeconds, 48000, CaptureRules.MONO, 0) == 10000);
        check(CaptureRules.remainingMillis(tenSeconds, 48000, CaptureRules.LEFT, 0) == 10000);
        check(CaptureRules.remainingMillis(tenSeconds, 48000, CaptureRules.RIGHT, 0) == 10000);
        check(CaptureRules.remainingMillis(tenSeconds, 48000, CaptureRules.STEREO, 0) == 3500);
        check(CaptureRules.remainingMillis(tenSeconds, 192000, CaptureRules.STEREO, 0) == 0);
        check(CaptureRules.remainingMillis(reserve + 3 * rate * 4, 48000, CaptureRules.STEREO, 0) == 0);
        check(CaptureRules.remainingMillis(-1, 48000, CaptureRules.MONO, 0) == -1);
        check(CaptureRules.remainingMillis(Long.MAX_VALUE, 48000, CaptureRules.MONO, 0) > 0);
        long waveEnd = (0xffffffffL - 36) / 4;
        check(CaptureRules.atWaveLimit(48000, CaptureRules.STEREO, waveEnd - 3 * rate));
        check(!CaptureRules.atWaveLimit(48000, CaptureRules.STEREO, waveEnd - 4 * rate));
        check(!CaptureRules.atWaveLimit(48000, CaptureRules.MONO, waveEnd));
        int[] mono = {1}, stereo = {2}, both = {1,2}, unknown = {};
        check(CaptureRules.allowed(0, CaptureRules.MONO, unknown));
        check(!CaptureRules.allowed(0, CaptureRules.LEFT, stereo));
        check(!CaptureRules.allowed(-1, CaptureRules.STEREO, both));
        check(!CaptureRules.allowed(15, CaptureRules.STEREO, mono));
        check(!CaptureRules.allowed(15, CaptureRules.RIGHT, mono));
        check(!CaptureRules.allowed(15, CaptureRules.MONO, stereo));
        check(!CaptureRules.allowed(15, 4, unknown));
        for (int layout = 0; layout < 4; layout++) {
            check(CaptureRules.allowed(25, layout, both));
            check(CaptureRules.allowed(25, layout, unknown));
        }
        check(CaptureRules.pinnedOutput(12,1,12) == 12);
        check(CaptureRules.pinnedOutput(0,1,12) == 0);
        check(CaptureRules.pinnedOutput(12,1,42) == 0);
        check(CaptureRules.pinnedOutput(12,2,12) == 0);
        check(CaptureRules.pinnedOutput(12,0,0) == 0);
        long enough = CaptureRules.RESERVE + 1;
        for (boolean monitor : new boolean[]{false,true}) {
            check("space".equals(CaptureRules.pressure(0,false,enough-1,monitor)));
            check("unknown".equals(CaptureRules.pressure(0,false,-1,monitor)));
            check("memory".equals(CaptureRules.pressure(0,true,enough,monitor)));
            check("hot".equals(CaptureRules.pressure(4,false,enough,monitor)));
            check("hot".equals(CaptureRules.pressure(6,false,enough,monitor)));
            check(CaptureRules.pressure(2,false,enough,monitor) == null);
        }
        check(CaptureRules.pressure(3,false,enough,false) == null);
        check("warm".equals(CaptureRules.pressure(3,false,enough,true)));
    }
}
