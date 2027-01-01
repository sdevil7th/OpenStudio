package org.openstudio.recorder;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/** Same local origin for the visible editor and the optional sync job. Only
 * packaged resources supply executable code. Provider traffic keeps normal
 * WebView TLS and CORS checks. No JavaScript request receives native HTTP. */
class PackagedStudio extends WebViewClient {
    private final Context context;
    private final AtomicReference<QuickTransfer> pending;

    PackagedStudio(Context context, AtomicReference<QuickTransfer> pending) {
        this.context = context.getApplicationContext();
        this.pending = pending;
    }

    static void configure(WebView web) {
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setBlockNetworkLoads(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    }

    private static WebResourceResponse denied() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return true;
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        String path = uri.getEncodedPath();
        // Only the visible editor owns the pending-take handoff. The scheduled
        // WebView may refresh existing credentials but never create a new login.
        if (CloudPolicy.fetch(request.isForMainFrame(), uri.getScheme(), uri.getEncodedAuthority(),
                request.getMethod(), path, uri.getEncodedQuery(), pending != null)) return null;
        if (!"GET".equals(request.getMethod()) || !"https".equals(uri.getScheme())
                || !"appassets.androidplatform.net".equals(uri.getEncodedAuthority())
                || uri.getEncodedQuery() != null || path == null) return denied();
        if (request.isForMainFrame() && !path.equals("/")) return denied();
        String mime;
        InputStream stream;
        Map<String, String> headers = new HashMap<>();
        try {
            if (path.equals("/selected.wav")) {
                if (pending == null) return denied();
                QuickTransfer offer = pending.get();
                if (offer == null) return denied();
                byte[] page = offer.read(request.getRequestHeaders(), headers);
                if (page == null || pending.get() != offer) return denied();
                headers.put("Content-Length", Integer.toString(page.length));
                stream = new ByteArrayInputStream(page);
                mime = "application/octet-stream";
            } else {
                if (path.equals("/")) path = "/index.html";
                if (path.equals("/index.html")) mime = "text/html";
                else if (path.equals("/manifest.webmanifest")) mime = "application/manifest+json";
                else if (path.matches("/[a-zA-Z0-9_-]+\\.png")) mime = "image/png";
                else if (path.matches("/assets/[a-zA-Z0-9_.-]+\\.(js|css|wasm|onnx)")) {
                    mime = path.endsWith(".wasm") ? "application/wasm"
                            : path.endsWith(".onnx") ? "application/octet-stream"
                            : path.endsWith(".css") ? "text/css" : "text/javascript";
                } else return denied();
                stream = context.getAssets().open(path.substring(1));
            }
        } catch (IOException | SecurityException ex) {
            return denied();
        }
        headers.put("Content-Security-Policy", CloudPolicy.CSP);
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse(mime, null, 200, "OK", headers, stream);
    }
}
