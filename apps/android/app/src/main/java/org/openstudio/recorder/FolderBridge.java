package org.openstudio.recorder;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Private, single-workspace SAF capability. Never expose a provider URI or
 * error string to JavaScript. All provider operations run off the UI thread. */
final class FolderBridge {
    static final int PICK = 5;
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Activity activity;
    private final AtomicBoolean foreground = new AtomicBoolean();
    private FolderStorage storage;
    private Request choosing;
    private int queued;
    private boolean closed;

    FolderBridge(Activity activity) {
        this.activity = activity;
        worker.execute(() -> {
            storage = new FolderStorage(activity.getApplicationContext());
            storage.abort(); // Clean up an interrupted local ciphertext spool.
        });
    }

    private final class Request {
        final String id, token;
        final JavaScriptReplyProxy reply;

        Request(String id, String token, JavaScriptReplyProxy reply) {
            this.id = id;
            this.token = token;
            this.reply = reply;
        }

        void respond(String status) {
            activity.runOnUiThread(() -> {
                if (closed) return;
                --queued;
                if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
                    reply.postMessage(id + ":" + status);
            });
        }

        void run(Operation operation) {
            worker.execute(() -> {
                try { respond(operation.execute()); }
                catch (SecurityException unavailable) { storage.abort(); respond("access"); }
                catch (IOException | RuntimeException failure) {
                    storage.abort();
                    Throwable cause = failure;
                    for (int i = 0; i < 8 && cause != null; ++i, cause = cause.getCause()) {
                        if (cause instanceof android.system.ErrnoException
                                && ((android.system.ErrnoException) cause).errno == android.system.OsConstants.ENOSPC) {
                            respond("quota");
                            return;
                        }
                    }
                    respond("error");
                }
            });
        }
    }

    private interface Operation { String execute() throws IOException; }

    void receive(String message, JavaScriptReplyProxy reply) {
        if (closed || message == null || message.length() < 75 || message.charAt(36) != ':'
                || message.charAt(73) != ':') return;
        String id = message.substring(0, 36), token = message.substring(37, 73);
        if (!FolderCopy.validId(id) || !FolderCopy.validId(token)) return;
        Request request = new Request(id, token, reply);
        if (++queued > 4 || message.length() > 79 + TransferPolicy.CHUNK * 4 / 3) {
            request.respond("error");
            return;
        }
        String command = message.substring(74);
        if ("pick".equals(command)) {
            if (choosing != null || !foreground.get() || queued > 1) {
                request.respond("error");
                return;
            }
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                    .addFlags(FolderStorage.ACCESS | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                            | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
                    .putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            try {
                activity.startActivityForResult(intent, PICK);
                choosing = request;
            } catch (ActivityNotFoundException | SecurityException unavailable) {
                request.respond("access");
            }
            return;
        }
        if (choosing != null && "disconnect".equals(command) && token.equals(choosing.token)) {
            choosing.respond("cancel");
            choosing = null;
        }
        request.run(() -> storage.command(token, command, foreground));
    }

    void destination(Uri uri, int flags) {
        Request request = choosing;
        choosing = null;
        if (request != null && !closed) request.run(() -> storage.connect(request.token, uri, flags));
    }

    void resume() { foreground.set(true); }

    void pause() {
        foreground.set(false);
        worker.execute(() -> storage.abort());
    }

    void close() {
        closed = true;
        choosing = null;
        pause();
    }
}
