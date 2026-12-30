package org.openstudio.recorder;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.StatFs;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.atomic.AtomicBoolean;

/** Single worker. The WebView knows the grant token and copy name only.
 * The provider never receives project titles, plaintext, key or local paths. */
final class FolderStorage {
    static final int ACCESS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private final ContentResolver resolver;
    private final SharedPreferences ledger;
    private final File staging;
    private ExportSink sink;
    private FolderCopy writing;

    FolderStorage(Context context) {
        resolver = context.getContentResolver();
        ledger = context.getSharedPreferences("private-folder-v1", Context.MODE_PRIVATE);
        staging = new File(context.getCacheDir(), "private-folder.part");
    }

    private int granted(Uri tree) {
        int flags = 0;
        for (android.content.UriPermission permission : resolver.getPersistedUriPermissions()) {
            if (!permission.getUri().equals(tree)) continue;
            if (permission.isReadPermission()) flags |= Intent.FLAG_GRANT_READ_URI_PERMISSION;
            if (permission.isWritePermission()) flags |= Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        }
        return flags;
    }

    private Uri tree() {
        Uri tree = Uri.parse(ledger.getString("tree", ""));
        if (granted(tree) != ACCESS) throw new SecurityException();
        return tree;
    }

    private static Uri root(Uri tree) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
    }

    // Never trust a returned content URI, display name or a provider which
    // silently substitutes an existing document. Require an exact identity
    // under the chosen tree and a matching private subdirectory.
    private boolean child(Uri parent, Uri uri, String name, boolean directory, long size) throws IOException {
        // A tree-canonical URI plus the descendant check below needs no
        // package visibility permission or device-wide provider inventory.
        if (Build.VERSION.SDK_INT < 29 || uri == null) return false;
        String id = DocumentsContract.getDocumentId(uri);
        if (id == null || id.isEmpty() || id.length() > 4096 || id.equals(DocumentsContract.getDocumentId(parent))
                || !DocumentsContract.buildDocumentUriUsingTree(parent, id).equals(uri)
                || !DocumentsContract.isChildDocument(resolver, parent, uri)) return false;
        String[] columns = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
                Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_FLAGS};
        try (Cursor row = resolver.query(uri, columns, null, null, null)) {
            if (row == null || !row.moveToFirst() || !id.equals(row.getString(0)) || !name.equals(row.getString(1)))
                return false;
            int flags = row.getInt(4);
            boolean valid = directory ? Document.MIME_TYPE_DIR.equals(row.getString(2))
                    && (flags & Document.FLAG_DIR_SUPPORTS_CREATE) != 0
                    : !Document.MIME_TYPE_DIR.equals(row.getString(2)) && !row.isNull(3)
                    && row.getLong(3) == size && (size > 0 || (flags & Document.FLAG_SUPPORTS_WRITE) != 0);
            return valid && !row.moveToNext();
        }
    }

    private Uri directory(String token) throws IOException {
        Uri tree = tree();
        Uri dir = Uri.parse(ledger.getString("dir", ""));
        if (!child(root(tree), dir, "OpenStudio-" + token, true, 0)) throw new SecurityException();
        return dir;
    }

    private void release() throws IOException {
        abort();
        Uri old = Uri.parse(ledger.getString("tree", ""));
        int flags = granted(old);
        if (flags != 0) resolver.releasePersistableUriPermission(old, flags);
        if (!ledger.edit().clear().commit()) throw new IOException();
    }

    String connect(String token, Uri selected, int flags) throws IOException {
        if (selected == null) return "cancel";
        if ((flags & ACCESS) != ACCESS || !"content".equals(selected.getScheme())
                || !DocumentsContract.isTreeUri(selected) || selected.getAuthority() == null || selected.toString().length() > 4096
                || !DocumentsContract.buildTreeDocumentUri(selected.getAuthority(),
                        DocumentsContract.getTreeDocumentId(selected)).equals(selected)) return "access";
        // A prior crash between the picker and the IndexedDB commit can
        // leave an unused grant. Only one workspace is active on this origin.
        release();
        if (!ledger.edit().putString("token", token).putString("tree", selected.toString()).commit())
            throw new IOException();
        try {
            resolver.takePersistableUriPermission(selected, ACCESS);
            Uri parent = root(tree());
            String name = "OpenStudio-" + token;
            Uri dir = DocumentsContract.createDocument(resolver, parent, Document.MIME_TYPE_DIR, name);
            if (!child(parent, dir, name, true, 0)) throw new SecurityException();
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(selected, DocumentsContract.getDocumentId(dir));
            try (Cursor entries = resolver.query(children, new String[]{Document.COLUMN_DOCUMENT_ID}, null, null, null)) {
                if (entries == null || entries.moveToFirst()) throw new SecurityException();
            }
            if (!ledger.edit().putString("dir", dir.toString()).commit()) throw new IOException();
            return "ok";
        } catch (IOException | RuntimeException error) {
            release();
            throw error;
        }
    }

    // Only an exact receipt created under this grant is readable. No
    // fallback by filename and no provider path supplied by the WebView.
    private String verify(String token, FolderCopy copy) throws IOException {
        Uri dir = directory(token);
        String saved = ledger.getString(copy.name, null);
        if (saved == null) return "missing";
        Uri uri = Uri.parse(saved);
        if (!child(dir, uri, copy.name, false, copy.size)) return "changed";
        try (InputStream source = resolver.openInputStream(uri)) {
            if (source == null) throw new IOException();
            return copy.matches(source) ? "ok" : "changed";
        }
    }

    private String publish(String token, AtomicBoolean foreground) throws IOException {
        if (sink == null || writing == null || !sink.finish()) return "error";
        FolderCopy copy = writing;
        try (FileInputStream source = new FileInputStream(staging)) {
            if (!copy.matches(source)) return "changed";
        }
        Uri dir = directory(token);
        long bytes = ledger.getLong("bytes", 0);
        int count = ledger.getInt("count", 0);
        if (!copy.admitted(bytes, count)) return "full";
        if (ledger.contains(copy.name)) return "changed";
        if (!foreground.get()) return "paused";
        Uri uri = DocumentsContract.createDocument(resolver, dir, "application/octet-stream", copy.name);
        if (!child(dir, uri, copy.name, false, 0) || ledger.getAll().containsValue(uri.toString())) return "changed";
        // Charge and remember this exact URI before writing. A partial
        // provider file never becomes eligible for replacement or deletion.
        if (!ledger.edit().putLong("bytes", bytes + copy.size).putInt("count", count + 1)
                .putString(copy.name, uri.toString()).commit()) throw new IOException();
        try (FileInputStream source = new FileInputStream(staging);
             OutputStream destination = resolver.openOutputStream(uri, "wa")) {
            if (destination == null) throw new IOException();
            byte[] block = new byte[64 * 1024];
            int n;
            while ((n = source.read(block)) > 0) destination.write(block, 0, n);
        }
        return verify(token, copy);
    }

    String command(String token, String command, AtomicBoolean foreground) throws IOException {
        if (!token.equals(ledger.getString("token", null)))
            return command.equals("disconnect") ? "ok" : "access";
        if (command.equals("disconnect")) { release(); return "ok"; }
        if (command.equals("abort")) { abort(); return "ok"; }
        if (!foreground.get()) return "paused";
        if (command.startsWith("verify:")) return verify(token, new FolderCopy(command.substring(7)));
        if (command.startsWith("begin:")) {
            abort();
            FolderCopy copy = new FolderCopy(command.substring(6));
            if (ledger.contains(copy.name)) return "changed";
            if (!copy.admitted(ledger.getLong("bytes", 0), ledger.getInt("count", 0))) return "full";
            directory(token);
            if (new StatFs(staging.getParent()).getAvailableBytes() < copy.size + 16L * 1024 * 1024) return "space";
            sink = new ExportSink(new FileOutputStream(staging), copy.size);
            writing = copy;
            return "ok";
        }
        if (command.startsWith("data:") && command.length() <= 5 + TransferPolicy.CHUNK * 4 / 3 && sink != null) {
            sink.write(Base64.decode(command.substring(5), Base64.NO_WRAP));
            return "ok";
        }
        if (command.equals("finish")) {
            try { return publish(token, foreground); }
            finally { abort(); }
        }
        throw new IOException();
    }

    void abort() {
        if (sink != null) sink.finish();
        sink = null;
        writing = null;
        try { java.nio.file.Files.deleteIfExists(staging.toPath()); }
        catch (IOException | SecurityException ignored) { /* Retry on next startup. */ }
    }
}
