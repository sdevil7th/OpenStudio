package org.openstudio.recorder;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Advisory local metadata for one sealed Quick take. Never resolve a path
 *  from this data. The caller supplies the independently enumerated WAV. */
final class TakeReceipt {
    static final int UNKNOWN_LAYOUT = -1;
    final String reason;
    final int blocks, device, layout;

    // A recovered part or v1 receipt has no verified input history.
    TakeReceipt(String reason, int blocks) {
        this(reason, blocks, 0, UNKNOWN_LAYOUT);
    }

    TakeReceipt(String reason, int blocks, int device, int layout) {
        this.reason = reason;
        this.blocks = blocks;
        this.device = device;
        this.layout = layout;
    }

    static File sidecar(File take) {
        return new File(take.getParentFile(), take.getName() + ".receipt");
    }

    private boolean matches(CaptureRules.TakeInfo info) {
        if (blocks < 0 || blocks > info.frames || !reason.matches("[a-z_]{1,40}")) return false;
        if (layout == UNKNOWN_LAYOUT) return device == 0;
        return CaptureRules.allowed(device, layout, new int[0])
                && info.channels == (layout == CaptureRules.STEREO ? 2 : 1);
    }

    void write(OutputStream stream, File take) throws IOException {
        CaptureRules.TakeInfo info = CaptureRules.inspect(take);
        if (info == null || !matches(info)) throw new IOException("Invalid recording receipt");
        DataOutputStream out = new DataOutputStream(stream);
        out.writeInt(2);
        out.writeUTF(take.getName());
        out.writeLong(take.lastModified());
        out.writeLong(take.length());
        out.writeUTF(reason);
        out.writeInt(blocks);
        out.writeInt(info.rate);
        out.writeInt(info.channels);
        out.writeInt(device);
        out.writeInt(layout);
        out.flush();
    }

    static TakeReceipt read(InputStream stream, File take) {
        try {
            DataInputStream in = new DataInputStream(stream);
            int version = in.readInt();
            if ((version != 1 && version != 2) || !in.readUTF().equals(take.getName()) ||
                    in.readLong() != take.lastModified() || in.readLong() != take.length()) return null;
            String reason = in.readUTF();
            int blocks = in.readInt();
            CaptureRules.TakeInfo info = CaptureRules.inspect(take);
            if (info == null) return null;
            TakeReceipt receipt;
            if (version == 2) {
                if (in.readInt() != info.rate || in.readInt() != info.channels) return null;
                receipt = new TakeReceipt(reason, blocks, in.readInt(), in.readInt());
            } else {
                receipt = new TakeReceipt(reason, blocks);
            }
            return in.read() == -1 && receipt.matches(info) ? receipt : null;
        } catch (IOException | SecurityException invalid) {
            return null;
        }
    }
}
