package org.openstudio.recorder;

import java.util.Arrays;
import java.util.List;

/** The packaged editor and its workers share these network boundaries. */
final class CloudPolicy {
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String AUTH = "auth.openstudio.org.in";
    private static final String DRIVE = "www.googleapis.com";
    private static final List<String> HOSTS = Arrays.asList(
            AUTH, DRIVE, "huggingface.co", "cas-server.xethub.hf.co", "cas-bridge.xethub.hf.co",
            "transfer.xethub.hf.co", "us.aws.cdn.hf.co", "us.gcp.cdn.hf.co", "cdn-lfs-us-1.hf.co");
    static final String CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; "
            + "style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; worker-src 'self'; "
            + "connect-src 'self' https://" + String.join(" https://", HOSTS)
            + "; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

    static boolean externalLogin(String url, boolean main, boolean gesture, boolean redirect, String method) {
        return main && gesture && !redirect && "GET".equals(method) && url != null
                && url.matches("https://auth\\.openstudio\\.org\\.in/connect/[a-zA-Z0-9_-]{43}");
    }

    // Match Drive.trash()'s URLSearchParams output. WebResourceRequest has no
    // request body, so ownership, receipt and payload checks stay in drive.ts.
    private static final String TRASH_QUERY = "fields=id%2CownedByMe%2Ctrashed%2Csize%2Csha256Checksum";

    static boolean fetch(boolean main, String scheme, String authority, String method, String path,
                         String query, boolean foreground) {
        if (main || !"https".equals(scheme) || !HOSTS.contains(authority) || path == null) return false;
        boolean options = "OPTIONS".equals(method);
        boolean post = "POST".equals(method);
        boolean read = "GET".equals(method);
        if (AUTH.equals(authority)) {
            return query == null && (post || options) && (path.equals("/v1/token")
                    || (foreground && (path.equals("/v1/start") || path.equals("/v1/android")
                    || path.equals("/v1/disconnect"))));
        }
        if (DRIVE.equals(authority)) {
            if ("PATCH".equals(method)) {
                return TRASH_QUERY.equals(query) && !path.equals("/drive/v3/files/generateIds")
                        && path.matches("/drive/v3/files/[a-zA-Z0-9_-]{1,190}");
            }
            return ((post || options) && (path.equals("/drive/v3/files") || path.equals("/upload/drive/v3/files")))
                    || ((read || options) && (path.equals("/drive/v3/about")
                    || path.matches("/drive/v3/files(?:/[a-zA-Z0-9_-]{1,190})?")));
        }
        return read || options || post || "HEAD".equals(method) || "PUT".equals(method);
    }

    private CloudPolicy() {}
}
