package org.openstudio.recorder;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/** One privately selected, sealed Quick recording. The ticket is independent
 * of both the native filename and the editor's durable media ID. */
final class QuickTransfer {
    static final int PAGE = 1024 * 1024;
    final String ticket;
    final File file;
    private long size, modified;

    QuickTransfer(String ticket, File file) {
        if (!valid(ticket)) throw new IllegalArgumentException();
        this.ticket = ticket;
        this.file = file;
    }

    static boolean valid(String id) {
        return id != null && id.matches("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    }

    static void acknowledge(AtomicReference<QuickTransfer> slot, String id) {
        QuickTransfer offer = slot.get();
        if (offer != null && offer.ticket.equals(id)) slot.compareAndSet(offer, null);
    }

    private static String header(Map<String,String> headers, String key) {
        for (Map.Entry<String,String> entry : headers.entrySet())
            if (key.equalsIgnoreCase(entry.getKey())) return entry.getValue();
        return null;
    }

    // Called by shouldInterceptRequest, off the UI thread. Repeated reads are
    // safe until the editor acknowledges a committed import. Never delete a WAV.
    synchronized byte[] read(Map<String,String> request, Map<String,String> response) throws IOException {
        if (request == null || !ticket.equals(header(request, "X-OpenStudio-Ticket"))) return null;
        String start = header(request, "X-OpenStudio-Offset");
        if (start == null || !start.matches("0|[1-9][0-9]{0,9}")) return null;
        long offset = Long.parseLong(start);
        if (offset % PAGE != 0) return null;
        if (size == 0) {
            long length = file.length(), time = file.lastModified();
            if (offset != 0 || !TransferPolicy.insertable(length)) return null;
            CaptureRules.TakeInfo info = CaptureRules.inspect(file);
            if (info == null || !info.fitsTimeline) return null;
            size = length;
            modified = time;
        }
        if (offset >= size || file.length() != size || file.lastModified() != modified) return null;
        byte[] data = new byte[(int)Math.min(PAGE, size - offset)];
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            input.seek(offset);
            input.readFully(data);
        }
        if (file.length() != size || file.lastModified() != modified) return null;
        response.put("X-OpenStudio-Total", Long.toString(size));
        response.put("X-OpenStudio-Offset", start);
        response.put("X-OpenStudio-Ticket", ticket);
        return data;
    }
}
