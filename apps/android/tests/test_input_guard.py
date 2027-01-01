"""Run production editor microphone and route checks without a device or audio.

Minimal framework doubles control the permission callback, predicted output,
resource pressure and timer order. This does not measure a physical route.
"""
from pathlib import Path
import subprocess
import tempfile
import unittest


API = {
    "android.Manifest": """
        public static class permission { public static final String RECORD_AUDIO="mic"; }
    """,
    "android.content.pm.PackageManager": "public static final int PERMISSION_GRANTED=0;",
    "android.content.Intent": "",
    "android.content.IntentFilter": "public IntentFilter(String name) {}",
    "android.content.BroadcastReceiver": "public void onReceive(Context context, Intent intent) {}",
    "android.content.Context": """
        public static final int RECEIVER_NOT_EXPORTED=4;
        public final android.media.AudioManager audio = new android.media.AudioManager();
        public final android.app.ActivityManager memory = new android.app.ActivityManager();
        public final android.os.PowerManager power = new android.os.PowerManager();
        public <T> T getSystemService(Class<T> type) {
            return type.cast(type.isInstance(audio)?audio:type.isInstance(memory)?memory:power);
        }
        public java.io.File getNoBackupFilesDir() { return new java.io.File("."); }
    """,
    "android.app.Activity extends android.content.Context": """
        public boolean permitted=true;
        public android.content.BroadcastReceiver receiver;
        public int checkSelfPermission(String permission) { return permitted ? 0 : -1; }
        public void registerReceiver(android.content.BroadcastReceiver r, android.content.IntentFilter filter, int flags) {
            if(flags != RECEIVER_NOT_EXPORTED || receiver!=null) throw new AssertionError();
            receiver=r;
        }
        public void registerReceiver(android.content.BroadcastReceiver r, android.content.IntentFilter filter) {
            throw new AssertionError("no monitors below API 33");
        }
        public void unregisterReceiver(android.content.BroadcastReceiver r) {
            if (receiver != r) throw new AssertionError();
            receiver=null;
        }
    """,
    "android.app.ActivityManager": """
        public boolean low;
        public static class MemoryInfo { public boolean lowMemory; }
        public void getMemoryInfo(MemoryInfo info) { info.lowMemory=low; }
    """,
    "android.os.PowerManager": """
        public int thermal;
        public int getCurrentThermalStatus() { return thermal; }
    """,
    "android.os.StatFs": """
        public static long free=Long.MAX_VALUE;
        public StatFs(String path) {}
        public long getAvailableBytes() {
            if (free<0) throw new IllegalStateException("unavailable storage");
            return free;
        }
    """,
    "android.os.Build": "public static class VERSION { public static int SDK_INT=33; }",
    "android.os.Looper": "public static Looper getMainLooper(){return new Looper();}",
    "android.os.Handler": """
        public static java.util.Map<Runnable,Long> scheduled=new java.util.HashMap<>();
        public Handler(Looper ignored) {}
        public boolean post(Runnable callback) { callback.run(); return true; }
        public boolean postDelayed(Runnable callback,long ms) { scheduled.put(callback,ms);return true; }
        public void removeCallbacks(Runnable callback) { scheduled.remove(callback); }
        public static void tick(long ms) {
            if(scheduled.size()!=1 || !scheduled.containsValue(ms)) throw new AssertionError();
            Runnable task=scheduled.keySet().iterator().next();
            scheduled.remove(task);
            task.run();
        }
    """,
    "android.media.AudioAttributes": """
        public static final int USAGE_MEDIA=1, CONTENT_TYPE_MUSIC=2;
        public static class Builder {
            public Builder setUsage(int ignored) {return this;}
            public Builder setContentType(int ignored) {return this;}
            public AudioAttributes build() {return new AudioAttributes();}
        }
    """,
    "android.media.AudioDeviceInfo": """
        public static final int TYPE_WIRED_HEADPHONES=1, TYPE_WIRED_HEADSET=2, TYPE_USB_HEADSET=3;
        public static final int TYPE_USB_DEVICE=4, TYPE_USB_ACCESSORY=5, TYPE_LINE_ANALOG=6, TYPE_LINE_DIGITAL=7;
        private final int id, type;
        public AudioDeviceInfo(int id, int type){this.id=id;this.type=type;}
        public int getId(){return id;}
        public int getType(){return type;}
        public boolean isSource(){return type==0;}
        public boolean isSink(){return type!=0;}
    """,
    "android.media.AudioDeviceCallback": """
        public void onAudioDevicesAdded(AudioDeviceInfo[] devices) {}
        public void onAudioDevicesRemoved(AudioDeviceInfo[] devices) {}
    """,
    "android.media.AudioManager": """
        public static final int GET_DEVICES_OUTPUTS=1, GET_DEVICES_INPUTS=2;
        public static final String ACTION_AUDIO_BECOMING_NOISY="noisy";
        public AudioDeviceCallback callback;
        public AudioDeviceInfo[] inputs={new AudioDeviceInfo(1,0)};
        public AudioDeviceInfo[] outputs={new AudioDeviceInfo(2,1)};
        public java.util.List<AudioDeviceInfo> predicted=java.util.List.of(outputs);
        public boolean failUnregister, failInputs;
        public AudioDeviceInfo[] getDevices(int from){
            if(from==GET_DEVICES_INPUTS && failInputs) throw new IllegalStateException();
            return from==GET_DEVICES_INPUTS?inputs:outputs;
        }
        public java.util.List<AudioDeviceInfo> getAudioDevicesForAttributes(AudioAttributes media){return predicted;}
        public void registerAudioDeviceCallback(AudioDeviceCallback c, android.os.Handler handler) {
            if (callback!=null) throw new AssertionError();
            callback=c;
        }
        public void unregisterAudioDeviceCallback(AudioDeviceCallback c) {
            if (callback!=c) throw new AssertionError();
            callback=null;
            if (failUnregister) throw new IllegalStateException();
        }
    """,
    "android.webkit.PermissionRequest": """
        public static final String RESOURCE_AUDIO_CAPTURE="mic";
        public String origin="https://appassets.androidplatform.net";
        public String[] resources={"mic"};
        public int granted, denied;
        public String getOrigin(){return origin;}
        public String[] getResources(){return resources;}
        public void grant(String[] value){
            if(value.length!=1 || !value[0].equals("mic") || granted+denied!=0) throw new AssertionError();
            granted++;
        }
        public void deny(){if(granted+denied!=0) throw new AssertionError(); denied++;}
    """,
    "androidx.webkit.JavaScriptReplyProxy": """
        public final java.util.List<String> values=new java.util.ArrayList<>();
        public boolean closed;
        public void postMessage(String message){
            if(closed) throw new IllegalStateException();
            values.add(message);
        }
    """,
    "androidx.webkit.WebViewFeature": """
        public static final String WEB_MESSAGE_LISTENER="bridge";
        public static boolean isFeatureSupported(String feature){return true;}
    """
}


class InputGuardTest(unittest.TestCase):
    def test_editor_microphone_interruption(self):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/main/java/org/openstudio/recorder"
        with tempfile.TemporaryDirectory(prefix="studio-input-") as temp:
            folder = Path(temp)
            for name, body in API.items():
                qualified = name.split()[0]
                package, short = qualified.rsplit(".", 1)
                declaration = name[len(package) + 1:]
                (folder / f"{short}.java").write_text(
                    f"package {package};\npublic class {declaration} {{\n{body}\n}}\n")
            production = ("EditorInputGuard", "EditorMicrophone", "CaptureEnvironment", "CaptureRules", "CloudPolicy")
            subprocess.run(["javac", "-d", temp, *folder.glob("*.java"),
                            *[source / f"{name}.java" for name in production], tests / "EditorInputGuardTest.java"],
                           cwd=temp, check=True, timeout=30)
            subprocess.run(["java", "-ea", "-cp", temp, "org.openstudio.recorder.EditorInputGuardTest"],
                           cwd=temp, check=True, timeout=15)
