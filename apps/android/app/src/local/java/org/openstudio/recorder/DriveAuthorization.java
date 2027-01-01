package org.openstudio.recorder;

import android.app.Activity;
import android.content.Intent;
import androidx.webkit.JavaScriptReplyProxy;

/** Local builds never start a Google login against the web-only pilot. */
final class DriveAuthorization {
    DriveAuthorization(Activity unused) {}
    void begin(String value, JavaScriptReplyProxy reply, boolean available) {
        if (value != null && value.matches("[a-f0-9-]{36}:(connect|recover)"))
            reply.postMessage(value.substring(0,36) + ":disabled");
    }
    boolean result(int request, int result, Intent data) { return false; }
    void close() {}
}
