package org.openstudio.recorder;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/** Worker-owned stream with a declared size and one bounded chunk per acknowledgement. */
final class ExportSink {
    private final OutputStream out;
    private long remaining;
    private boolean closed;

    ExportSink(OutputStream file, long size) {
        if (file == null || size < 1 || size > TransferPolicy.LIMIT) throw new IllegalArgumentException();
        out = new BufferedOutputStream(file, 2 * TransferPolicy.CHUNK);
        remaining = size;
    }

    void write(byte[] bytes) throws IOException {
        if (closed || bytes.length == 0 || bytes.length > TransferPolicy.CHUNK || bytes.length > remaining)
            throw new IOException("Invalid export chunk");
        out.write(bytes);
        remaining -= bytes.length;
    }

    boolean finish() {
        if (closed) return false;
        closed = true;
        try {
            out.close(); // Final acknowledgement includes provider flush and close.
            return remaining == 0;
        } catch (IOException | RuntimeException ex) {
            return false;
        }
    }
}
