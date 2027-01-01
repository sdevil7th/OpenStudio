package org.openstudio.recorder;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/** Only the signed-in account's Studio files. The WebView cannot supply scopes,
 * a client ID, a callback URL, or an arbitrary intent. No credentials on disk. */
final class DriveAuthorization {
    // All callbacks run on the activity thread. Never match a result from
    // a retired dialog to the next attempt, even after activity recreation.
    private static int nextRequest = 10000;
    private int activeRequest = -1;
    private static final String FILE = "https://www.googleapis.com/auth/drive.file";
    private final Activity activity;
    private JavaScriptReplyProxy pending;
    private String id;

    DriveAuthorization(Activity owner) { activity = owner; }

    void begin(String message, JavaScriptReplyProxy reply, boolean available) {
        if (message == null || !message.matches("[a-f0-9-]{36}:(connect|recover|cancel)")) return;
        String request = message.substring(0,36);
        if (message.endsWith(":cancel")) {
            if (request.equals(id)) close();
            return;
        }
        if (pending != null || !available) {
            respond(reply, request + ":busy");
            return;
        }
        pending = reply;
        id = request;
        try {
            AuthorizationRequest options = AuthorizationRequest.builder()
                .setRequestedScopes(Collections.singletonList(new Scope(FILE)))
                .requestOfflineAccess(activity.getString(R.string.drive_server_client),message.endsWith(":recover"))
                .build();
            Identity.getAuthorizationClient(activity).authorize(options)
                .addOnSuccessListener(auth -> {
                    if (!request.equals(id)) return;
                    if (!auth.hasResolution()) {
                        finish(auth);
                        return;
                    }
                    try {
                        if (auth.getPendingIntent() == null || activity.isFinishing() || !activity.hasWindowFocus()) {
                            send("cancelled");
                            return;
                        }
                        activeRequest = nextRequest++;
                        if (nextRequest > 65534) nextRequest = 10000;
                        activity.startIntentSenderForResult(auth.getPendingIntent().getIntentSender(),
                                activeRequest, null, 0, 0, 0);
                    } catch (IntentSender.SendIntentException | RuntimeException error) { send("failed"); }
                })
                .addOnFailureListener(error -> { if (request.equals(id)) send("failed"); })
                .addOnCanceledListener(() -> { if (request.equals(id)) send("cancelled"); });
        } catch (RuntimeException | LinkageError unavailable) { send("failed"); }
    }

    boolean result(int request, int result, Intent data) {
        if (request < 10000 || request > 65534) return false;
        if (pending == null || request != activeRequest) return true;
        if (result != Activity.RESULT_OK || data == null) send("cancelled");
        else try {
            finish(Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data));
        } catch (ApiException | RuntimeException error) { send("failed"); }
        return true;
    }

    private void finish(AuthorizationResult auth) {
        String code = auth.getServerAuthCode();
        if (code == null || code.length() > 2048 || !code.matches("[!-~]+") ||
            !auth.getGrantedScopes().contains(FILE)) send("failed");
        else send("code:" + code);
    }

    private void send(String message) {
        JavaScriptReplyProxy reply = pending;
        String request = id;
        close();
        if (reply != null) respond(reply, request + ":" + message);
    }

    // A sign-in dialog can outlive the WebView that requested it. Retire the
    // attempt before delivery, and never replay a code on a replacement view.
    private void respond(JavaScriptReplyProxy channel, String message) {
        if (activity.isDestroyed() || activity.isFinishing()) return;
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
                channel.postMessage(message);
        } catch (RuntimeException | LinkageError unavailable) {
            // The caller's existing deadline handles a detached bridge.
        }
    }

    void close() { activeRequest = -1; pending = null; id = null; }
}
