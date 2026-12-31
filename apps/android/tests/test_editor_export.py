"""Exercise the production document writer with a host UI queue and memory sink."""
from pathlib import Path
import subprocess
import tempfile
import unittest


API = {
    "android.net.Uri": "",
    "android.content.ActivityNotFoundException extends RuntimeException": "",
    "android.content.ClipData": """
        public static ClipData newRawUri(String label, android.net.Uri uri) { return new ClipData(); }
    """,
    "android.content.Intent": """
        public static final String ACTION_SEND="send", ACTION_CREATE_DOCUMENT="create",
            EXTRA_STREAM="stream", CATEGORY_OPENABLE="open", EXTRA_TITLE="title";
        public static final int FLAG_GRANT_READ_URI_PERMISSION=1;
        public Intent(String action) {}
        public Intent setType(String type) { return this; }
        public Intent putExtra(String key, Object value) { return this; }
        public Intent addFlags(int flags) { return this; }
        public Intent addCategory(String category) { return this; }
        public void setClipData(ClipData data) {}
        public static Intent createChooser(Intent intent, String title) { return intent; }
    """,
    "androidx.core.content.FileProvider": """
        public static android.net.Uri getUriForFile(android.app.Activity activity, String name, java.io.File file) {
            throw new AssertionError("Unexpected share");
        }
    """,
    "android.util.Base64": """
        public static final int NO_WRAP=2;
        public static byte[] decode(String data, int flags) { return java.util.Base64.getDecoder().decode(data); }
    """,
    "androidx.webkit.WebViewFeature": """
        public static final String WEB_MESSAGE_LISTENER="message";
        public static boolean isFeatureSupported(String name) { return true; }
    """,
    "androidx.webkit.JavaScriptReplyProxy": """
        public boolean detached;
        public final java.util.List<String> messages = new java.util.ArrayList<>();
        public void postMessage(String value) {
            if (detached) throw new IllegalStateException("Detached");
            messages.add(value);
        }
    """,
    "android.app.Activity": """
        public static class Sink extends java.io.ByteArrayOutputStream {
            public final java.util.concurrent.CountDownLatch closed = new java.util.concurrent.CountDownLatch(1);
            public void close() { closed.countDown(); }
        }
        private final java.util.concurrent.BlockingQueue<Runnable> main = new java.util.concurrent.LinkedBlockingQueue<>();
        public volatile Sink sink;
        public void runOnUiThread(Runnable task) { main.add(task); }
        public void next() throws Exception {
            Runnable task = main.poll(5, java.util.concurrent.TimeUnit.SECONDS);
            if (task == null) throw new AssertionError("Missing completion");
            task.run();
        }
        public java.io.File getCacheDir() { return new java.io.File("."); }
        public boolean isFinishing() { return false; }
        public String getPackageName() { return "fixture"; }
        public void startActivity(android.content.Intent i) { throw new AssertionError("Unexpected send"); }
        public void startActivityForResult(android.content.Intent i, int code) {}
        public Activity getContentResolver() { return this; }
        public java.io.OutputStream openOutputStream(android.net.Uri uri, String mode) {
            sink = new Sink();
            return sink;
        }
    """,
}


class EditorExportTests(unittest.TestCase):
    def test_detachment_and_retry(self):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/main/java/org/openstudio/recorder"
        with tempfile.TemporaryDirectory() as folder:
            files = []
            for signature, methods in API.items():
                package, declaration = signature.rsplit(".", 1)
                path = Path(folder, *package.split("."), declaration.split()[0] + ".java")
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(f"package {package}; public class {declaration} {{ {methods} }}")
                files.append(path)
            files.extend(source / f"{name}.java" for name in ("EditorExport", "ExportSink", "TransferPolicy"))
            subprocess.run(["javac", "-d", folder, *files, tests / "EditorExportTest.java"], check=True)
            subprocess.run(["java", "-ea", "-cp", folder, "org.openstudio.recorder.EditorExportTest"],
                           check=True, cwd=folder, timeout=30)
