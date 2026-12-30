"""Run the production JobService and WebView request interceptor on a host JVM.

A temporary set of Android API doubles only supplies the framework callbacks,
looper, scheduler and WebView. No emulator, real account or network is used.
SDK compilation and the actual Android lifecycle are separate checks.
"""
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
from urllib.parse import urlencode


API = {
    "android.content.Context": """
        public android.app.job.JobScheduler scheduler = new android.app.job.JobScheduler();
        public <T> T getSystemService(Class<T> c) { return c.cast(scheduler); }
        public Context getApplicationContext() { return this; }
        public Assets getAssets() { return new Assets(); }
        public static class Assets {
            public java.io.InputStream open(String path) throws java.io.IOException {
                throw new java.io.FileNotFoundException();
            }
        }
    """,
    "android.content.ComponentName": "public ComponentName(Context c, Class<?> service) {}",
    "android.app.job.JobInfo": """
        public static final int NETWORK_TYPE_UNMETERED=2, BACKOFF_POLICY_EXPONENTIAL=1;
        public int id, network, policy;
        public long latency, interval, backoff;
        public boolean persisted, battery, storage;
        public boolean isPersisted() { return persisted; }
        public boolean isPeriodic() { return interval > 0; }
        public static class Builder {
            final JobInfo j = new JobInfo();
            public Builder(int id, android.content.ComponentName component) { j.id=id; }
            public Builder setRequiredNetworkType(int n) { j.network=n; return this; }
            public Builder setRequiresBatteryNotLow(boolean b) { j.battery=b; return this; }
            public Builder setRequiresStorageNotLow(boolean b) { j.storage=b; return this; }
            public Builder setPeriodic(long n) { j.interval=n; return this; }
            public Builder setPersisted(boolean b) { j.persisted=b; return this; }
            public Builder setBackoffCriteria(long n,int p) { j.backoff=n; j.policy=p; return this; }
            public Builder setMinimumLatency(long n) { j.latency=n; return this; }
            public JobInfo build() { return j; }
        }
    """,
    "android.app.job.JobScheduler": """
        public final java.util.Map<Integer,JobInfo> jobs=new java.util.HashMap<>();
        public static final int RESULT_SUCCESS=1;
        public boolean restricted, reject, lose;
        public int submissions;
        public JobInfo getPendingJob(int id) { return jobs.get(id); }
        public int schedule(JobInfo info) {
            if (restricted) throw new SecurityException();
            submissions++;
            if (reject) return 0;
            if (!lose) jobs.put(info.id,info);
            return 1;
        }
        public void cancel(int id) { jobs.remove(id); }
    """,
    "android.app.job.JobParameters": """
        private final int id;
        public JobParameters(int id) { this.id=id; }
        public int getJobId() { return id; }
    """,
    "android.app.job.JobService extends android.content.Context": """
        public int finished;
        public boolean retry;
        public void jobFinished(JobParameters p,boolean more) { finished++; retry=more; }
        public boolean onStartJob(JobParameters p) { throw new AssertionError(); }
        public boolean onStopJob(JobParameters p) { throw new AssertionError(); }
        public void onDestroy() {}
    """,
    "android.os.Looper": "public static Looper getMainLooper(){return new Looper();}",
    "android.os.Handler": """
        static final java.util.Queue<Runnable> tasks=new java.util.ArrayDeque<>();
        static Runnable watchdog;
        public Handler(Looper looper) {}
        public boolean post(Runnable job) { return tasks.add(job); }
        public boolean postDelayed(Runnable job,long delay) {
            if (delay!=180000) throw new AssertionError();
            watchdog=job;
            return true;
        }
        public void removeCallbacksAndMessages(Object token) { tasks.clear(); watchdog=null; }
        public static void drain() { while (!tasks.isEmpty()) tasks.remove().run(); }
        public static void timeout() { watchdog.run(); }
    """,
    "android.net.Uri": """
        private final java.net.URI uri;
        public Uri(String value) { uri=java.net.URI.create(value); }
        public String toString() { return uri.toString(); }
        public String getScheme() { return uri.getScheme(); }
        public String getEncodedAuthority() { return uri.getRawAuthority(); }
        public String getEncodedPath() { return uri.getRawPath(); }
        public String getEncodedQuery() { return uri.getRawQuery(); }
    """,
    "android.webkit.WebResourceRequest": """
        public String method;
        public java.util.Map<String,String> headers = new java.util.HashMap<>();
        public java.util.Map<String,String> getRequestHeaders() { return headers; }
        public android.net.Uri url;
        public boolean main;
        public String getMethod() { return method; }
        public android.net.Uri getUrl() { return url; }
        public boolean isForMainFrame() { return main; }
    """,
    "android.webkit.WebResourceResponse": """
        public int status;
        public java.util.Map<String,String> headers;
        public java.io.InputStream stream;
        public WebResourceResponse(String mime,String encoding,int status,String reason,
                 java.util.Map<String,String> headers,java.io.InputStream stream) {
            if (status!=404 && !(status==200 && "application/octet-stream".equals(mime)))
                throw new AssertionError("unexpected native network response");
            this.status=status; this.headers=headers; this.stream=stream;
        }
    """,
    "android.webkit.WebResourceError": "",
    "android.webkit.RenderProcessGoneDetail": "",
    "android.webkit.WebViewClient": """
        public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) { return false; }
        public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r) { return null; }
        public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e) {}
        public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d) { return false; }
    """,
    "android.webkit.WebSettings": """
        public static final int MIXED_CONTENT_NEVER_ALLOW=1, LOAD_NO_CACHE=2;
        public void setMixedContentMode(int v) {}
        public void setCacheMode(int v) {}
    """ + "".join(f"public void set{name}(boolean b) {{}}\n" for name in (
        "AllowFileAccess", "AllowContentAccess", "GeolocationEnabled", "BlockNetworkLoads",
        "JavaScriptEnabled", "DomStorageEnabled")),
    "android.webkit.WebChromeClient": "public void onPermissionRequest(PermissionRequest p) {}",
    "android.webkit.PermissionRequest": "public boolean denied; public void deny(){denied=true;}",
    "android.webkit.WebView": """
        public static boolean available=true;
        public static WebView last;
        public static Object getCurrentWebViewPackage() { return available ? new Object() : null; }
        public WebView(android.content.Context ctx) { last=this; }
        public WebSettings getSettings() { return new WebSettings(); }
        public WebViewClient client;
        public WebChromeClient chrome;
        public androidx.webkit.WebViewCompat.Listener listener;
        public boolean destroyed;
        public String url;
        public void setWebChromeClient(WebChromeClient c) { chrome=c; }
        public void setWebViewClient(WebViewClient c) { client=c; }
        public void loadUrl(String value) { url=value; }
        public void stopLoading() {}
        public void destroy() { if(destroyed) throw new AssertionError(); destroyed=true; }
    """,
    "androidx.webkit.WebViewFeature": """
        public static final String WEB_MESSAGE_LISTENER="bridge";
        public static boolean supported=true;
        public static boolean isFeatureSupported(String feature) { return supported; }
    """,
    "androidx.webkit.WebViewCompat": """
        public interface Message { String getData(); }
        public interface Listener {
            void reply(android.webkit.WebView v,Message m,android.net.Uri u,boolean main,Object proxy);
        }
        public static void addWebMessageListener(android.webkit.WebView v,String name,
                                                java.util.Set<String> origins,Listener listener) {
            if (!name.equals("OpenStudioCloudJob") ||
                !origins.equals(java.util.Set.of("https://appassets.androidplatform.net"))) throw new AssertionError();
            v.listener=listener;
        }
    """,
}


class CloudJobTest(unittest.TestCase):
    def test_scheduling_lifecycle_and_interception(self):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/main/java/org/openstudio/recorder"
        direct = tests.parents[2] / "frontend/web/sync/direct"
        # Exercise the encoded PATCH field set actually requested by the web worker.
        drive = (direct / "drive.ts").read_text()
        query = re.search(r"meta\(path,\{fields:'([^']+)'\},\s*\{trash:true", drive)
        self.assertIsNotNone(query)
        with tempfile.TemporaryDirectory(prefix="studio-job-") as temp:
            folder = Path(temp)
            for name, body in API.items():
                qualified = name.split()[0]
                package, short = qualified.rsplit(".", 1)
                declaration = name[len(package) + 1:]
                (folder / f"{short}.java").write_text(
                    f"package {package};\npublic class {declaration} {{\n{body}\n}}\n")
            subprocess.run(["javac", "-d", temp, *folder.glob("*.java"),
                            *[source / f"{name}.java" for name in (
                                "CloudJobService", "PackagedStudio", "CloudPolicy", "TransferPolicy",
                                "QuickTransfer", "CaptureRules")],
                            tests / "CloudJobServiceTest.java"], cwd=temp, check=True, timeout=30)
            subprocess.run(["java", "-ea", "-cp", temp, "org.openstudio.recorder.CloudJobServiceTest",
                            urlencode({"fields": query[1]})], cwd=temp, check=True, timeout=15)
