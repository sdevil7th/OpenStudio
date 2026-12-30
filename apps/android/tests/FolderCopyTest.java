package org.openstudio.recorder;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.HexFormat;
import java.security.MessageDigest;

public final class FolderCopyTest {
    static final int PAGE = 4 * 1024 * 1024;
    static final String ID = "abbc1234-aabb-4455-beef-abcdef123456";
    static final String NAME = "copy-" + ID + ".osprivate";

    static String describe(byte[] data) throws Exception {
        StringBuilder hashes = new StringBuilder();
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        for (int i = 0; i < data.length; i += PAGE) {
            if (i != 0) hashes.append(',');
            digest.update(data, i, Math.min(data.length - i, PAGE));
            hashes.append(HexFormat.of().formatHex(digest.digest()));
        }
        return NAME + ":" + data.length + ":pages:" + hashes;
    }

    static void reject(String descriptor) {
        try {
            new FolderCopy(descriptor);
            throw new AssertionError("Accepted malformed descriptor");
        } catch (IllegalArgumentException expected) {}
    }

    public static void main(String[] args) throws Exception {
        // This test covers framing and readback. Web Crypto tests cover the actual AEAD.
        byte[] input = new byte[750];
        System.arraycopy("OSPRIV01".getBytes(), 0, input, 0, 8);
        String descriptor = describe(input);
        FolderCopy copy = new FolderCopy(descriptor);
        if (!copy.matches(new ByteArrayInputStream(input) {
            @Override public int read(byte[] b, int off, int count) {
                return super.read(b, off, Math.min(3, count));
            }
        })) throw new AssertionError("Fragmented read");
        if (copy.matches(new ByteArrayInputStream(input, 0, 749))
                || copy.matches(new ByteArrayInputStream(java.util.Arrays.copyOf(input, 751))))
            throw new AssertionError("Wrong byte count");
        if (copy.matches(new InputStream() {
            public int read() { return 0; }
            @Override public int read(byte[] b, int off, int count) { return 0; }
        })) throw new AssertionError("Stalled read");
        input[0] = 0;
        if (new FolderCopy(describe(input)).matches(new ByteArrayInputStream(input)))
            throw new AssertionError("Unknown envelope");
        if (!copy.admitted(FolderCopy.LIMIT - 750, 127)
                || copy.admitted(FolderCopy.LIMIT - 749, 0) || copy.admitted(-1, 0)
                || copy.admitted(0, 128) || copy.admitted(0, -1)) throw new AssertionError("Budget");
        for (String invalid : new String[]{null, "", "../" + descriptor, descriptor.replace("750", "0"),
                descriptor.replace("750:", "268435457:"), descriptor.replace("750:", "4194305:"),
                descriptor.replace(".osprivate", ".zip"), descriptor.replace("pages:", "pages:/"),
                descriptor + ",", descriptor.replace(ID, "------------------------------------")})
            reject(invalid);

        int plain = 4 * PAGE + 1;
        byte[] paged = new byte[plain + 28 * 6];
        System.arraycopy("OSPRIV02".getBytes(), 0, paged, 0, 8);
        for (int i = 0; i < 4; ++i) paged[24 + i] = (byte) (plain >>> (i * 8));
        copy = new FolderCopy(describe(paged));
        if (!copy.matches(new ByteArrayInputStream(paged))) throw new AssertionError("Paged envelope");
        paged[paged.length - 1] ^= 1;
        if (copy.matches(new ByteArrayInputStream(paged))) throw new AssertionError("Last page changed");
        paged[24] ^= 1;
        if (new FolderCopy(describe(paged)).matches(new ByteArrayInputStream(paged)))
            throw new AssertionError("Inconsistent page header");
    }
}
