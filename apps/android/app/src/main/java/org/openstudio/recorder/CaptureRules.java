package org.openstudio.recorder;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.text.DateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.Map;
import java.util.Comparator;
import java.util.function.Predicate;

/** No platform calls in this model. The channel indices mirror CaptureChannels.h. */
final class CaptureRules {
    static final int MONO = 0, LEFT = 1, RIGHT = 2, STEREO = 3;
    static final long RESERVE = 16L * 1024 * 1024;
    static final int UNPUBLISHED = Integer.MIN_VALUE;

    // The native worker reports 1 for a cancelled start. A failed seal
    // leaves the sentinel intact, even if another WAV occupies the path.
    static boolean published(int fault) { return fault >= -5 && fault <= 0; }

    // Record PCM16 on the selected pins only. A left/right extraction on a
    // stereo interface writes one channel. Leave the reserve untouched plus
    // one complete pressure polling interval and a second for final drain.
    static long remainingMillis(long free, int rate, int layout, long frames) {
        if (free < 0 || rate < 8000 || rate > 384000 || layout < MONO || layout > STEREO || frames < 0) return -1;
        int frameBytes = layout == STEREO ? 4 : 2;
        long capacity = (0xffffffffL - 36) / frameBytes;
        if (frames >= capacity) return 0;
        long disk = (free - RESERVE - 44) / frameBytes;
        long writable = Math.min(disk, capacity - frames) - rate * 3L;
        return Math.max(0, writable) * 1000 / rate;
    }

    static boolean atWaveLimit(int rate, int layout, long frames) {
        return remainingMillis(Long.MAX_VALUE, rate, layout, frames) == 0;
    }

    // Empty means the route advertises arbitrary counts. The native open must
    // still verify every requested channel and the pinned device before use.
    static boolean supports(int[] counts, int requested) {
        if (counts.length == 0) return true;
        for (int count : counts) if (count == requested) return true;
        return false;
    }

    static boolean allowed(int device, int layout, int[] counts) {
        if (device == 0) return layout == MONO;
        if (device < 0 || layout < MONO || layout > STEREO) return false;
        return supports(counts, layout == MONO ? 1 : 2);
    }

    // Android PowerManager thermal status 3 is severe, 4 is critical.
    // Avoid needless loss of a dry take due to severe throttling alone.
    static String pressure(int status, boolean lowMemory, long free, boolean monitoring) {
        if (status >= 4) return "hot";
        if (monitoring && status == 3) return "warm";
        if (lowMemory) return "memory";
        if (free < 0) return "unknown";
        return free <= RESERVE ? "space" : null;
    }

    static int pinnedOutput(int availableWired, int predictedCount, int predictedDevice) {
        return availableWired > 0 && predictedCount == 1 && predictedDevice == availableWired
                ? availableWired : 0;
    }

    // Only for the recorder's own sealed 44-byte PCM16 WAVs. Reject torn
    // or foreign headers rather than showing a duration guessed from bytes.
    static final class TakeInfo {
        final long durationMillis, frames;
        final int rate, channels;
        final boolean fitsTimeline;

        TakeInfo(long frames, int rate, int channels) {
            this.frames = frames;
            this.rate = rate;
            this.channels = channels;
            durationMillis = frames * 1000 / rate;
            // Compare frames directly. The first frame beyond thirty minutes
            // can still display as exactly 30:00.0 at normal sample rates.
            fitsTimeline = frames <= 1800L * rate;
        }
    }

    static TakeInfo inspect(File file) {
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            byte[] bytes = new byte[44];
            input.readFully(bytes);
            ByteBuffer h = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
            int rate = h.getInt(24), channels = h.getShort(22);
            long data = Integer.toUnsignedLong(h.getInt(40));
            if (h.getInt(0) != 0x46464952 || h.getInt(8) != 0x45564157 ||
                    h.getInt(12) != 0x20746d66 || h.getInt(16) != 16 || h.getShort(20) != 1 ||
                    h.getInt(36) != 0x61746164 || h.getShort(34) != 16 ||
                    (channels != 1 && channels != 2) || rate < 8000 || rate > 384000 ||
                    h.getShort(32) != 2 * channels || h.getInt(28) != rate * 2 * channels ||
                    data == 0 || data % (2 * channels) != 0 || input.length() != 44 + data ||
                    Integer.toUnsignedLong(h.getInt(4)) != data + 36) return null;
            return new TakeInfo(data / (2 * channels), rate, channels);
        } catch (IOException | SecurityException unreadable) {
            return null;
        }
    }

    static final class TakeList {
        final File[] files;
        final String[] labels;
        final int selected, recovered;
        final boolean retry, unavailable, incomplete;

        TakeList(File[] files, Map<File, Long> dates, int selected, int recovered,
                 boolean retry, boolean unavailable, boolean incomplete) {
            this.files = files;
            labels = new String[files.length];
            DateFormat format = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.MEDIUM);
            for (int i = 0; i < files.length; i++) {
                labels[i] = (i + 1) + "  ·  " + format.format(new Date(dates.get(files[i])));
            }
            this.selected = selected;
            this.recovered = recovered;
            this.retry = retry;
            this.unavailable = unavailable;
            this.incomplete = incomplete;
        }

        // After a failed seal, the newest *available* file can be an older
        // recording. Require an explicit choice before playback or transfer.
        int selection(boolean restoring, boolean failedSave) {
            if (failedSave || unavailable || restoring && (retry || incomplete && recovered == 0)) return -1;
            return selected;
        }
    }

    // Empty files, torn headers and incomplete first frames have no PCM16
    // frame to seal. Leave them untouched and
    // distinguish them from an I/O error that a later retry could resolve.
    private static boolean noCompleteFrame(File part) {
        try {
            BasicFileAttributes info = Files.readAttributes(part.toPath(),
                    BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            if (!info.isRegularFile()) return false;
            if (info.size() < 46) return true;
            if (info.size() >= 48) return false;
            try (RandomAccessFile input = new RandomAccessFile(part, "r")) {
                input.seek(22);
                return input.readUnsignedByte() == 2 && input.readUnsignedByte() == 0;
            }
        } catch (IOException | SecurityException unavailable) {
            return false;
        }
    }

    // A process can stop after the final no-replace link becomes visible
    // but before its .part name is removed. Only an actual, sealed hard link
    // is already accounted for. Leave both names alone on every scan.
    private static boolean alreadyPublished(File part, File take) {
        try {
            return Files.isRegularFile(part.toPath(), LinkOption.NOFOLLOW_LINKS)
                    && Files.isRegularFile(take.toPath(), LinkOption.NOFOLLOW_LINKS)
                    && Files.isSameFile(part.toPath(), take.toPath()) && inspect(take) != null;
        } catch (IOException | SecurityException unreadable) {
            return false;
        }
    }

    // One stat per file instead of comparing timestamps on disk while
    // sorting. The chooser displays the same snapshot without any UI I/O.
    private static Map<File, Long> sortByDate(File[] files) {
        Map<File, Long> dates = new HashMap<>();
        for (File file : files) dates.put(file, file.lastModified());
        Arrays.sort(files, Comparator.<File>comparingLong(dates::get).thenComparing(File::getName));
        return dates;
    }

    // Run only on the serial recorder worker. A null repair callback lists
    // pending files without attempting recovery against an active writer.
    // Restored UI state selects a basename only, never a path to open.
    static TakeList scan(File directory, String preferred, Predicate<File> repair) {
        int recovered = 0;
        boolean incomplete = false;
        try {
            File[] parts = directory.listFiles((dir, name) ->
                    name.startsWith("take-") && name.endsWith(".wav.part"));
            boolean pending = parts == null;
            if (parts != null) {
                if (repair != null) sortByDate(parts);
                for (File part : parts) {
                    String name = part.getName();
                    File take = new File(directory, name.substring(0, name.length() - 5));
                    boolean exists = take.exists();
                    if (exists && alreadyPublished(part, take)) continue;
                    if (exists || repair == null || !repair.test(take)) {
                        if (noCompleteFrame(part)) incomplete = true;
                        else pending = true;
                    } else {
                        recovered++;
                        preferred = take.getName();
                    }
                }
            }
            File[] files = directory.listFiles((dir, name) -> name.startsWith("take-") && name.endsWith(".wav"));
            if (files != null) {
                Map<File, Long> dates = sortByDate(files);
                // Only a fresh recovery scan without a requested file can
                // default to the latest. A cancelled second start must retain
                // "no selection" after a failed first recording.
                int selected = preferred == null && repair != null ? files.length - 1 : -1;
                for (int i = 0; i < files.length; ++i) {
                    if (files[i].getName().equals(preferred)) { selected = i; break; }
                }
                return new TakeList(files, dates, selected, recovered, pending, parts == null, incomplete);
            }
        } catch (SecurityException unavailable) {
            // Retry remains available. Never report an unreadable directory as empty.
        }
        return new TakeList(new File[0], new HashMap<>(), -1, recovered, true, true, incomplete);
    }

    private CaptureRules() {}
}
