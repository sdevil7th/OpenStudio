package org.openstudio.recorder;

/** These sizes mirror frontend/web/android.ts. Only a single chunk crosses
 * the message bridge before the writer acknowledges it. */
final class TransferPolicy {
    static final int CHUNK = 96 * 1024;
    static final long LIMIT = 1152L * 1024 * 1024;

    private TransferPolicy() {}

    static String exportMime(String name) {
        if (name == null || !name.matches("[a-zA-Z0-9 _.-]{1,150}\\.(wav|mp4|m4a|png|flac|aiff|mid|srt|html|zip|json|csv|osprivate|osjob)")) return null;
        if (name.endsWith(".m4a")) return "audio/mp4";
        if (name.endsWith(".mp4")) return "video/mp4";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".html")) return "text/html";
        if (name.endsWith(".flac")) return "audio/flac";
        if (name.endsWith(".aiff")) return "audio/aiff";
        if (name.endsWith(".srt")) return "application/x-subrip";
        if (name.endsWith(".mid")) return "audio/midi";
        if (name.endsWith(".zip")) return "application/zip";
        if (name.endsWith(".csv")) return "text/csv";
        if (name.endsWith(".json")) return "application/json";
        if (name.endsWith(".osprivate") || name.endsWith(".osjob")) return "application/octet-stream";
        return "audio/wav";
    }

    static boolean shareable(String name) {
        return exportMime(name) != null && name.matches(".*\\.(wav|flac|aiff|m4a|png|mp4)");
    }

    static long parseBytes(String decimal) {
        // Parse as long before the limit check. Ten digits can exceed MAX_INT.
        if (decimal == null || !decimal.matches("[1-9][0-9]{0,9}")) return 0;
        long value = Long.parseLong(decimal);
        return value <= LIMIT ? value : 0;
    }

    static boolean insertable(long bytes) {
        return bytes >= 46 && bytes <= LIMIT && (bytes & 1) == 0;
    }
}
