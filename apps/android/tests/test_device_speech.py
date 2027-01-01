"""Exercise the real Android speech adapter against deterministic service callbacks."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest


class DeviceSpeechTests(unittest.TestCase):
    def test_offline_filter_engine_changes_stop_and_limits(self):
        adapter = Path(__file__).resolve().parents[1] / 'app/src/main/java/org/openstudio/recorder/DeviceSpeech.java'
        with TemporaryDirectory() as tmp:
            sources = [adapter]
            for cls, body in STUBS.items():
                package, name = cls.rsplit('.', 1)
                source = Path(tmp, name + '.java')
                source.write_text(f'package {package};\n' + body)
                sources.append(source)
            subprocess.run(['javac', '-d', tmp, *sources], cwd=tmp, check=True)
            subprocess.run(['java', '-cp', tmp, 'org.openstudio.recorder.Test'],
                           cwd=tmp, check=True, timeout=10)


STUBS = {
    'android.content.Context': 'public class Context { public Context getApplicationContext(){return this;} }',
    'android.os.Bundle': 'public class Bundle { public void putString(String a,String b){} }',
    'android.os.SystemClock': 'public class SystemClock { public static long elapsedRealtime(){return 0;} }',
    'org.json.JSONObject': '''
public class JSONObject {
    private final java.util.Map<String,Object> fields=new java.util.HashMap<>();
    public JSONObject put(String k,Object v){ fields.put(k,v); return this; }
    public String getString(String k){ return (String)fields.get(k); }
    public String optString(String k){ return (String)fields.getOrDefault(k,""); }
    public double getDouble(String k){ return (Double)fields.get(k); }
}
''',
    'org.json.JSONArray': '''
public class JSONArray {
    public final java.util.List<JSONObject> data=new java.util.ArrayList<>();
    public void put(JSONObject v){data.add(v);}
    public int length(){return data.size();}
}
''',
    'android.speech.tts.Voice': '''
import java.util.*;
public record Voice(String getName,Locale getLocale,boolean isNetworkConnectionRequired,Set<String> getFeatures) {}
''',
    'android.speech.tts.UtteranceProgressListener': '''
public abstract class UtteranceProgressListener {
    public abstract void onStart(String id);
    public abstract void onDone(String id);
    public abstract void onStop(String id,boolean interrupted);
    public abstract void onError(String id);
}
''',
    'android.speech.tts.TextToSpeech': '''
import java.util.*;
public class TextToSpeech {
    public static final int SUCCESS=0;
    public static int calls, closed;
    public static String mode="normal", pkg="first";
    public static class Engine {
        public static final String KEY_FEATURE_NOT_INSTALLED="missing",KEY_FEATURE_EMBEDDED_SYNTHESIS="local";
    }
    UtteranceProgressListener listener;
    Voice selected;
    public TextToSpeech(android.content.Context c,java.util.function.IntConsumer init){ init.accept(SUCCESS); }
    public static int getMaxSpeechInputLength(){return 1000;}
    public String getDefaultEngine(){return pkg;}
    public Set<Voice> getVoices(){
        if(mode.equals("swap"))pkg="second";
        return Set.of(new Voice("ok",Locale.US,false,Set.of()),
            new Voice("remote",Locale.US,true,Set.of()),
            new Voice("uninstalled",Locale.US,false,Set.of("missing")),
            new Voice("other",Locale.FRANCE,false,Set.of()),
            new Voice("duplicate",Locale.US,false,Set.of()),
            new Voice("duplicate",Locale.US,true,Set.of()));
    }
    public int setVoice(Voice v){selected=v;return SUCCESS;}
    public Voice getVoice(){return selected;}
    public int setSpeechRate(float rate){return SUCCESS;}
    public int setOnUtteranceProgressListener(UtteranceProgressListener l){ listener=l; return SUCCESS; }
    public int synthesizeToFile(String s,android.os.Bundle b,java.io.File dest,String id){
        calls++;
        listener.onDone("stale");
        if(mode.equals("stop"))listener.onStop(id,true);
        else if(mode.equals("big")){
            try(var out=new java.io.RandomAccessFile(dest,"rw")){out.setLength(1025);}
            catch(java.io.IOException e){throw new AssertionError(e);}
        }else listener.onDone(id);
        return SUCCESS;
    }
    public void stop(){}
    public void shutdown(){closed++;}
}
''',
    'org.openstudio.recorder.Test': '''
import java.io.*;
import org.json.*;
import static android.speech.tts.TextToSpeech.*;
class AcePack { static void check() throws InterruptedIOException {} }
class DeviceRender { static final int MAX=1024; }
public class Test {
    interface Action {void run() throws Exception;}
    static void rejects(String reason,Action task)throws Exception{
        try{task.run();throw new AssertionError(reason);}
        catch(IOException e){if(!reason.equals(e.getMessage()))throw e;}
    }
    public static void main(String[] args)throws Exception{
        File output=new File(".");
        try(var speech=new DeviceSpeech(new android.content.Context())){
            JSONArray voices=speech.list("en");
            if(voices.length()!=1)throw new AssertionError();
            JSONObject request=voices.data.get(0).put("language","en").put("speed",1.0).put("text","Test");
            if(!request.getString("name").equals("ok"))throw new AssertionError();
            mode="swap";
            rejects("voices",()->speech.list("en"));
            rejects("voice",()->speech.synthesize(request,output));
            pkg="first";
            rejects("voice",()->speech.synthesize(request,output));
            if(calls!=0)throw new AssertionError();
            pkg="first";
            mode="normal";
            speech.synthesize(request,output);
            mode="stop";
            rejects("voice",()->speech.synthesize(request,output));
            mode="big";
            rejects("storage",()->speech.synthesize(request,output));
        }
        if(closed!=1||calls!=3)throw new AssertionError();
    }
}
'''
}
