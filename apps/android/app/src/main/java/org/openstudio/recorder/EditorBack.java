package org.openstudio.recorder;

/** One pending decision per document. A late WebView reply must never
 * background a newer page, a resumed task, or an interaction in progress. */
final class EditorBack {
    enum Result { CONSUMED, WAIT, BACKGROUND }
    static final class Request {
        private final long started;
        final String script;

        private Request(long elapsed, long wall) {
            started = elapsed;
            // Only a local timestamp, never an incoming URL or JS from an intent.
            script = "typeof window.OpenStudioBack==='function' && window.OpenStudioBack(" + wall + ")";
        }
        private boolean live(long elapsed) {
            return elapsed >= started && elapsed - started < 1500;
        }
    }

    private Request pending;

    Request begin(long elapsed, long wall) {
        if (pending != null && pending.live(elapsed)) return null;
        return pending = new Request(elapsed, wall);
    }

    void retire() {
        pending = null;
    }

    Result reply(Request request, long elapsed, String json) {
        if (request == null || request != pending) return Result.CONSUMED;
        pending = null;
        if (!request.live(elapsed)) return Result.WAIT;
        if ("\"root\"".equals(json)) return Result.BACKGROUND;
        if ("\"dialog\"".equals(json)) return Result.CONSUMED;
        return Result.WAIT;
    }
}
