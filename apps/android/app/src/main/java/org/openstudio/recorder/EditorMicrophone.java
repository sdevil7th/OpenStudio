package org.openstudio.recorder;

import android.webkit.PermissionRequest;

/** Main-thread gate for a single WebView microphone request. The system dialog
 * can pause the Activity before returning a decision. Never grant to a paused
 * page or let a late result authorize a replacement request. */
final class EditorMicrophone {
    private PermissionRequest pending;
    private boolean waitingForSystem;

    boolean pending() { return pending != null; }

    boolean request(PermissionRequest request, boolean foreground, boolean permitted) {
        String[] resources = request.getResources();
        String origin = request.getOrigin().toString();
        if (!foreground || pending != null || waitingForSystem ||
                !(CloudPolicy.ORIGIN.equals(origin) || (CloudPolicy.ORIGIN + "/").equals(origin)) ||
                resources.length != 1 || !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resources[0])) {
            request.deny();
            return false;
        }
        if (permitted) {
            request.grant(resources);
            return false;
        }
        pending = request;
        waitingForSystem = true;
        return true;
    }

    void cancel(PermissionRequest request) {
        if (request == pending) pending = null;
    }

    void result(boolean granted) {
        if (!waitingForSystem) return;
        waitingForSystem = false;
        if (!granted) stop();
    }

    void resume(boolean permitted) {
        if (waitingForSystem || pending == null) return;
        PermissionRequest request = pending;
        pending = null;
        if (permitted) request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else request.deny();
    }

    void stop() {
        PermissionRequest request = pending;
        pending = null;
        if (request != null) request.deny();
    }
}
