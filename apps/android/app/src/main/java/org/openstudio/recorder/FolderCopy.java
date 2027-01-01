package org.openstudio.recorder;

import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** OSPRIV01 / OSPRIV02 envelope and ledger used by web/sync/private.ts.
 * Only the Web Crypto worker has the key. This verifies ciphertext bytes. */
final class FolderCopy {
    static final long LIMIT = 256L * 1024 * 1024;
    static final int COUNT = 128;
    private static final int PAGE = 4 * 1024 * 1024;
    private static final String ID = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
    final String name;
    final long size;
    private final String[] pages;

    static boolean validId(String value) {
        return value != null && value.length() == 36 && value.matches(ID);
    }

    FolderCopy(String descriptor) {
        if (descriptor == null || descriptor.length() > 4300) throw new IllegalArgumentException();
        String[] parts = descriptor.split(":", 4);
        if (parts.length != 4 || !parts[0].matches("copy-" + ID + "\\.osprivate")
                || !"pages".equals(parts[2])) throw new IllegalArgumentException();
        name = parts[0];
        size = TransferPolicy.parseBytes(parts[1]);
        if (size <= 36 || size > LIMIT) throw new IllegalArgumentException();
        pages = parts[3].split(",", -1);
        if (pages.length != (size + PAGE - 1) / PAGE) throw new IllegalArgumentException();
        for (String page : pages) if (!page.matches("[a-f0-9]{64}")) throw new IllegalArgumentException();
    }

    boolean admitted(long reserved, int count) {
        return reserved >= 0 && reserved <= LIMIT - size && count >= 0 && count < COUNT;
    }

    private boolean envelope(byte[] first) {
        String header = new String(first, 0, 8, java.nio.charset.StandardCharsets.US_ASCII);
        if (header.equals("OSPRIV01")) return size <= 4L * PAGE + 36;
        if (!header.equals("OSPRIV02")) return false;
        long plain = 0;
        for (int i = 27; i >= 24; --i) plain = plain * 256 + (first[i] & 0xff);
        return plain > 4L * PAGE && size == 28L + plain + 28 * ((plain + PAGE - 1) / PAGE);
    }

    boolean matches(InputStream source) throws IOException {
        MessageDigest digest;
        try { digest = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
        byte[] block = new byte[64 * 1024];
        long remaining = size;
        for (String page : pages) {
            int left = (int) Math.min(remaining, PAGE);
            boolean first = remaining == size;
            remaining -= left;
            while (left > 0) {
                int need = Math.min(left, block.length), at = 0;
                while (at < need) {
                    int n = source.read(block, at, need - at);
                    if (n <= 0 || n > need - at) return false;
                    at += n;
                }
                if (first && !envelope(block)) return false;
                first = false;
                digest.update(block, 0, need);
                left -= need;
            }
            byte[] bytes = digest.digest();
            for (int i = 0; i < bytes.length; ++i) {
                int expected = Character.digit(page.charAt(2 * i), 16) * 16
                        + Character.digit(page.charAt(2 * i + 1), 16);
                if ((bytes[i] & 0xff) != expected) return false;
            }
        }
        return source.read() == -1;
    }
}
