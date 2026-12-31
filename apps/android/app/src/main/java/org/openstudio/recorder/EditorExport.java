package org.openstudio.recorder;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;

import androidx.core.content.FileProvider;
import android.content.ClipData;
import java.io.File;
import java.io.FileOutputStream;
import java.util.UUID;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One Android document picker and a bounded writer. The page never selects
 * a device path. Final success includes flushing and closing the destination. */
final class EditorExport {
    static final int CREATE = 3;
    private final Activity activity;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    // The main thread owns requests. Only the worker touches the sink.
    private Request waiting;
    private boolean choosing, active, closed;
    private long expected;
    private ExportSink sink;

    // Outgoing files live in their own FileProvider root. Neither recordings
    // nor projects are reachable through it. Grant read access for one URI.
    private final File outgoing;
    private File staged;

    EditorExport(Activity activity) {
        this.activity = activity;
        outgoing = new File(activity.getCacheDir(), "outgoing");
        worker.execute(this::prune);
    }

    private void prune() {
        File[] dirs = outgoing.listFiles();
        if (dirs == null) return;
        long expire = System.currentTimeMillis() - 86400000L;
        for (File dir : dirs) {
            if (!dir.isDirectory() || dir.lastModified() >= expire) continue;
            File[] files = dir.listFiles();
            if (files == null) continue;
            for (File f : files) if (!f.delete()) f.deleteOnExit();
            if (!dir.delete()) dir.deleteOnExit();
        }
    }

    private void stage(Request request, String name, long size) {
        try {
            prune();
            File folder = new File(outgoing, UUID.randomUUID().toString());
            if (!folder.mkdirs()) throw new IOException();
            staged = new File(folder, name);
            sink = new ExportSink(new FileOutputStream(staged), size);
            request.finish("ok", false);
        } catch (IOException | RuntimeException ex) { request.fail(); }
    }

    private void send(Request request, File file) {
        activity.runOnUiThread(() -> {
            if (closed || waiting != request || activity.isFinishing()) return;
            try {
                Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".outgoing", file);
                Intent intent = new Intent(Intent.ACTION_SEND)
                        .setType(TransferPolicy.exportMime(file.getName()))
                        .putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.setClipData(ClipData.newRawUri("OpenStudio", uri));
                activity.startActivity(Intent.createChooser(intent, "Share file"));
                request.finish("ok", true);
            } catch (RuntimeException unavailable) { request.finish("error", true); }
        });
    }

    // Two commands can share a JavaScriptReplyProxy. Tie a completion to
    // one command so a late provider result cannot acknowledge a later write.
    private final class Request {
        final JavaScriptReplyProxy reply;
        Request(JavaScriptReplyProxy reply) { this.reply = reply; }

        void finish(String result, boolean last) {
            activity.runOnUiThread(() -> {
                if (closed || waiting != this) return;
                waiting = null;
                if (last) active = false;
                if (!respond(reply, result) && !last) {
                    active = false;
                    worker.execute(EditorExport.this::closeStream);
                }
            });
        }

        void fail() {
            closeStream();
            finish("error", true);
        }
    }

    private static boolean respond(JavaScriptReplyProxy reply, String message) {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false;
            reply.postMessage(message);
            return true;
        } catch (RuntimeException detached) {
            // A picker or write can outlive the originating WebView.
            return false;
        }
    }

    void receive(String command, JavaScriptReplyProxy reply) {
        if (closed) return;
        if ("abort".equals(command)) {
            active = false;
            waiting = null;
            worker.execute(this::closeStream);
            return;
        }
        if (waiting != null || choosing || command == null) {
            respond(reply, "error");
            return;
        }
        Request request = waiting = new Request(reply);
        boolean share = command.startsWith("share:");
        if (!active && (share || command.startsWith("begin:")) && command.length() <= 200) {
            String[] parts = command.split(":", 3);
            String mime = parts.length == 3 ? TransferPolicy.exportMime(parts[2]) : null;
            if (mime != null && (!share || TransferPolicy.shareable(parts[2]))) {
                expected = TransferPolicy.parseBytes(parts[1]);
                if (expected > 0) {
                    if (share) {
                        active = true;
                        long size = expected;
                        worker.execute(() -> stage(request, parts[2], size));
                        return;
                    }
                    Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(mime)
                            .putExtra(Intent.EXTRA_TITLE, parts[2]);
                    try {
                        activity.startActivityForResult(create, CREATE);
                        choosing = active = true;
                        return;
                    } catch (ActivityNotFoundException ignored) {
                        // No document provider is available.
                    }
                }
            }
        } else if (active && command.startsWith("data:") && command.length() <= 5 + TransferPolicy.CHUNK * 4 / 3) {
            worker.execute(() -> {
                try {
                    if (sink == null) throw new IOException();
                    sink.write(Base64.decode(command.substring(5), Base64.NO_WRAP));
                    request.finish("ok", false);
                } catch (IOException | RuntimeException ex) { request.fail(); }
            });
            return;
        } else if (active && "finish".equals(command)) {
            worker.execute(() -> {
                File file = staged;
                staged = null;
                if (!closeStream()) {
                    if (file != null && !file.delete()) file.deleteOnExit();
                    request.finish("error", true);
                } else if (file != null) send(request, file);
                else request.finish("ok", true);
            });
            return;
        }
        worker.execute(request::fail);
    }

    void destination(Uri uri) {
        if (!choosing || closed) return;
        choosing = false;
        Request request = waiting;
        if (request == null) return; // Picker result after a cancelled export.
        if (uri == null || !active) {
            request.finish("cancel", true);
            return;
        }
        long size = expected;
        worker.execute(() -> {
            try {
                OutputStream file = activity.getContentResolver().openOutputStream(uri, "wt");
                if (file == null) throw new IOException();
                sink = new ExportSink(file, size);
                request.finish("ok", false);
            } catch (IOException | RuntimeException ex) { request.fail(); }
        });
    }

    private boolean closeStream() {
        ExportSink file = sink;
        sink = null;
        boolean complete = file != null && file.finish();
        if (staged != null && !staged.delete()) staged.deleteOnExit();
        staged = null;
        return complete;
    }

    void close() {
        closed = true;
        waiting = null;
        worker.execute(this::closeStream);
        worker.shutdown();
    }
}
