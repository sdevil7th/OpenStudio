"""Check the production byte parser and the USB MIDI bridge on a host JVM.

Only the lifecycle test uses framework doubles. Android API compilation, real
USB hardware, WebView delivery and timing on a target phone remain separate.
"""
from pathlib import Path
import subprocess
import tempfile
import unittest


API = {
    "android.os.Build": "public static class VERSION { public static int SDK_INT; }",
    "android.os.Looper": "public static Looper getMainLooper() { return new Looper(); }",
    "android.os.Handler": """
        static final java.util.Queue<Runnable> queue = new java.util.ArrayDeque<>();
        public Handler(Looper l) {}
        public boolean post(Runnable job) { return queue.add(job); }
        public void removeCallbacks(Runnable job) { queue.removeIf(r -> r == job); }
        public static void drain() { while (!queue.isEmpty()) queue.remove().run(); }
    """,
    "androidx.webkit.WebViewFeature": """
        public static final String WEB_MESSAGE_LISTENER = "bridge";
        public static boolean isFeatureSupported(String feature) { return true; }
    """,
    "androidx.webkit.JavaScriptReplyProxy": """
        public java.util.List<String> messages = new java.util.ArrayList<>();
        public void postMessage(String message) { messages.add(message); }
    """,
    "org.json.JSONException extends Exception": "",
    # Only strings in the fixed list/open/close packets used by this test.
    "org.json.JSONObject": r'''
        final java.util.Map<String,String> values = new java.util.HashMap<>();
        public JSONObject(String input) throws JSONException {
            if (!input.startsWith("{") || !input.endsWith("}")) throw new JSONException();
            for (String pair : input.substring(1,input.length()-1).split(",")) {
                String[] parts = pair.replace("\"","").split(":");
                if (parts.length != 2) throw new JSONException();
                values.put(parts[0],parts[1]);
            }
        }
        public int length() { return values.size(); }
        public String getString(String key) throws JSONException {
            if (!values.containsKey(key)) throw new JSONException();
            return values.get(key);
        }
        public static String quote(String text) { return "\"" + text + "\""; }
    ''',
    "android.media.midi.MidiDeviceInfo": """
        public static final String PROPERTY_PRODUCT = "product";
        public static final int TYPE_USB = 1;
        final int id, type, ports;
        public MidiDeviceInfo(int id,int type,int ports) {
            this.id = id; this.type = type; this.ports = ports;
        }
        public int getId() { return id; }
        public int getType() { return type; }
        public boolean isPrivate() { return id == 999; }
        public int getInputPortCount() { return ports; }
        public int getOutputPortCount() { return ports; }
        public MidiDeviceInfo getProperties() { return this; }
        public String getString(String key,String fallback) {
            if (!key.equals(PROPERTY_PRODUCT)) throw new AssertionError();
            return "Test Device";
        }
    """,
    "android.media.midi.MidiManager": """
        public static final int TRANSPORT_MIDI_BYTE_STREAM = 1;
        public static class DeviceCallback { public void onDeviceRemoved(MidiDeviceInfo i) {} }
        public interface OnDeviceOpenedListener { void onDeviceOpened(MidiDevice d); }
        public final java.util.Set<MidiDeviceInfo> devices = new java.util.LinkedHashSet<>();
        public OnDeviceOpenedListener opening;
        public DeviceCallback callback;
        public MidiDeviceInfo[] getDevices() {
            assert android.os.Build.VERSION.SDK_INT < 33;
            return devices.toArray(new MidiDeviceInfo[0]);
        }
        public java.util.Set<MidiDeviceInfo> getDevicesForTransport(int t) {
            assert android.os.Build.VERSION.SDK_INT >= 33 && t == TRANSPORT_MIDI_BYTE_STREAM;
            return devices;
        }
        public void registerDeviceCallback(int t, java.util.concurrent.Executor e, DeviceCallback c) {
            assert android.os.Build.VERSION.SDK_INT >= 33 && t == TRANSPORT_MIDI_BYTE_STREAM;
            assert callback == null;
            callback = c;
        }
        public void registerDeviceCallback(DeviceCallback c, android.os.Handler h) {
            assert android.os.Build.VERSION.SDK_INT < 33 && callback == null;
            callback = c;
        }
        public void unregisterDeviceCallback(DeviceCallback c) { assert callback == c; callback = null; }
        public void openDevice(MidiDeviceInfo i, OnDeviceOpenedListener l, android.os.Handler h) {
            assert devices.contains(i) && callback != null;
            opening = l;
        }
    """,
    "android.media.midi.MidiReceiver": """
        public void onSend(byte[] b,int offset,int length,long timestamp) {}
        public void onFlush() {}
    """,
    "android.media.midi.MidiDevice implements java.io.Closeable": """
        public final MidiOutputPort port = new MidiOutputPort();
        public final MidiInputPort sink = new MidiInputPort();
        public MidiInputPort openInputPort(int portNum) { assert portNum == 1; return sink; }
        final MidiDeviceInfo info;
        public boolean closed;
        public MidiDevice(MidiDeviceInfo i) { info=i; }
        public MidiDeviceInfo getInfo() { return info; }
        public MidiOutputPort openOutputPort(int portNum) { assert portNum == 1; return port; }
        public void close() { assert !closed; closed = true; }
    """,
    "android.media.midi.MidiInputPort implements java.io.Closeable": """
        public final java.util.List<String> events = new java.util.concurrent.CopyOnWriteArrayList<>();
        public volatile boolean closed;
        public volatile boolean fail;
        public void send(byte[] data,int offset,int length,long at) throws java.io.IOException {
            assert !closed && at>0 && offset==0;
            if (fail) throw new java.io.IOException();
            String s="";
            for (int i=0;i<length;i++) s+="/"+(data[i]&255);
            events.add(s);
        }
        public void close() { closed=true; }
    """,
    "android.media.midi.MidiOutputPort implements java.io.Closeable": """
        public MidiReceiver receiver;
        public boolean closed;
        public void connect(MidiReceiver r) { receiver = r; }
        public void disconnect(MidiReceiver r) { assert receiver == r; receiver = null; }
        public void close() { assert receiver == null && !closed; closed = true; }
    """,
}


class MidiTest(unittest.TestCase):
    def run_java(self, target, sources, framework=False):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/main/java/org/openstudio/recorder"
        with tempfile.TemporaryDirectory(prefix="studio-midi-") as temp:
            folder = Path(temp)
            if framework:
                for name, body in API.items():
                    package, short = name.split()[0].rsplit(".", 1)
                    declaration = name[len(package) + 1:]
                    (folder / f"{short}.java").write_text(
                        f"package {package};\npublic class {declaration} {{\n{body}\n}}\n")
            subprocess.run(["javac", "-d", temp, *folder.glob("*.java"),
                            *[source / f"{name}.java" for name in sources],
                            tests / f"{target}.java"], cwd=temp, check=True, timeout=30)
            subprocess.run(["java", "-ea", "-cp", temp, f"org.openstudio.recorder.{target}"],
                           cwd=temp, check=True, timeout=15)

    def test_byte_stream(self):
        self.run_java("MidiStreamTest", ["MidiStream"])

    def test_device_lifecycle(self):
        self.run_java("UsbMidiTest", ["MidiStream", "MidiSender", "UsbMidi"], framework=True)

    def test_output(self):
        self.run_java("MidiSenderTest", ["MidiStream", "MidiSender", "UsbMidi"], framework=True)
