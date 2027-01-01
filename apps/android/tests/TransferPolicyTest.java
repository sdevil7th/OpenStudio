package org.openstudio.recorder;

import java.io.IOException;
import java.io.OutputStream;

public final class TransferPolicyTest {
    private static final class Counter extends OutputStream {
        boolean failWrite, failClose;
        long count;
        public void write(int b) { throw new AssertionError("unbuffered"); }
        public void write(byte[] b, int off, int n) throws IOException {
            if (failWrite) throw new IOException();
            count += n;
        }
        public void close() throws IOException {
            if (failClose) throw new IOException();
        }
    }

    private static void reject(ExportSink sink, int bytes) {
        try {
            sink.write(new byte[bytes]);
            throw new AssertionError("invalid chunk accepted");
        } catch (IOException expected) {}
    }

    public static void main(String[] args) throws IOException {
        for (String value : new String[]{null, "", "-1", "0", "00", "1.1", " 8", "10000000000",
                "4294967297", "2147483648", "1207959553", "9999999999", "01", "1:2"}) {
            if (TransferPolicy.parseBytes(value) != 0) throw new AssertionError(value);
        }
        for (String[] pair : new String[][]{
                {"release.html", "text/html"}, {"song.mid", "audio/midi"}, {"captions.srt", "application/x-subrip"}, {"song.wav", "audio/wav"}, {"song.zip", "application/zip"},
                {"song.flac", "audio/flac"}, {"mix.aiff", "audio/aiff"}, {"song.csv", "text/csv"}, {"song.json", "application/json"}, {"song.osprivate", "application/octet-stream"},
                {"task-001.osjob", "application/octet-stream"}})
            if (!pair[1].equals(TransferPolicy.exportMime(pair[0]))) throw new AssertionError(pair[0]);
        for (String name : new String[]{null, ".wav", "song.sh", "../song.mid", "file:/song.mid", "ok.zip.exe",
                "../mix.aiff", "mix.aiff.exe", ".aiff", "mix.aif", "../song.flac", "song.flac.exe", ".flac", "task.osjob.exe", "../task.osjob", ".osjob"})
            if (TransferPolicy.exportMime(name) != null) throw new AssertionError(name);
        for (String name : new String[]{"song.wav", "cover.png", "cover.mp4", "song.m4a", "song.flac", "mix.aiff"})
            if (!TransferPolicy.shareable(name)) throw new AssertionError(name);
        for (String name : new String[]{"song.zip", "page.html", "../cover.mp4", "raw.osprivate", ".png", "../song.flac", "song.flac.zip", "../mix.aiff", "mix.aiff.zip"})
            if (TransferPolicy.shareable(name)) throw new AssertionError(name);
        long fifteen = 48000L * 900 * 2 + 44;
        long thirty = 48000L * 1800 * 2 + 44;
        for (long bytes : new long[]{46, fifteen, thirty, 1207959552L}) {
            if (TransferPolicy.parseBytes(Long.toString(bytes)) != bytes) throw new AssertionError("size");
            if (!TransferPolicy.insertable(bytes)) throw new AssertionError("staged WAV");
        }
        for (long bytes : new long[]{-1, 44, fifteen + 1, 1207959554L}) {
            if (TransferPolicy.insertable(bytes)) throw new AssertionError("unsafe size");
        }
        if (TransferPolicy.CHUNK != 96 * 1024) throw new AssertionError("unexpected bridge chunk");

        Counter counter = new Counter();
        byte[] chunk = new byte[TransferPolicy.CHUNK];
        ExportSink max = new ExportSink(counter, TransferPolicy.LIMIT);
        reject(max, 0);
        reject(max, chunk.length + 1);
        for (long remaining = TransferPolicy.LIMIT; remaining > 0; remaining -= chunk.length)
            max.write(chunk);
        reject(max, 1);
        if (!max.finish() || max.finish() || counter.count != TransferPolicy.LIMIT)
            throw new AssertionError("complete export");
        reject(max, 1);
        ExportSink truncated = new ExportSink(new Counter(), chunk.length + 1);
        truncated.write(chunk);
        reject(truncated, 2);
        if (truncated.finish()) throw new AssertionError("truncated export");
        for (int failure = 0; failure < 2; failure++) {
            Counter destination = new Counter();
            destination.failWrite = failure == 0;
            destination.failClose = failure == 1;
            ExportSink copy = new ExportSink(destination, chunk.length);
            copy.write(chunk);
            if (copy.finish()) throw new AssertionError("provider failure");
        }
    }
}
