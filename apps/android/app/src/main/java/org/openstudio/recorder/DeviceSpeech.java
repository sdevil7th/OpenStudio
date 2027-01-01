package org.openstudio.recorder;

import android.content.Context;
import android.os.Bundle;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.io.File;
import java.io.IOException;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/** Offline-capable installed voices only. Never call speak(), silently fall
 * back to a system voice or request that a language pack be installed. */
final class DeviceSpeech implements AutoCloseable {
    private final TextToSpeech engine;
    private final CountDownLatch initialized=new CountDownLatch(1);
    private final AtomicBoolean ready=new AtomicBoolean();

    DeviceSpeech(Context context) {
        engine=new TextToSpeech(context.getApplicationContext(),status->{
            ready.set(status==TextToSpeech.SUCCESS);
            initialized.countDown();
        });
    }

    private String defaultPackage() throws Exception {
        if (!initialized.await(12,TimeUnit.SECONDS) || !ready.get()) throw new IOException("voices");
        String configured=engine.getDefaultEngine();
        if (configured==null || configured.isEmpty() || configured.length()>160) throw new IOException("voices");
        return configured;
    }

    private Map<String,Voice> voices(String language) throws Exception {
        Map<String,Voice> options=new TreeMap<>();
        Set<String> seen=new HashSet<>();
        Set<Voice> all=engine.getVoices();
        if (all==null) throw new IOException("voices");
        for (Voice voice:all) {
            String name=voice.getName();
            if (name==null || name.isEmpty() || name.length()>160) continue;
            if (!seen.add(name)) { options.remove(name); continue; }
            if (voice.isNetworkConnectionRequired() || voice.getLocale()==null || voice.getFeatures()==null
                    || voice.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
                    || (!language.isEmpty() && !language.equals(voice.getLocale().getLanguage()))) continue;
            options.put(name,voice);
        }
        return options;
    }

    JSONArray list(String language) throws Exception {
        String configured=defaultPackage();
        JSONArray entries=new JSONArray();
        for (Voice voice:voices(language).values()) {
            entries.put(new JSONObject().put("name",voice.getName())
                    .put("tag",voice.getLocale().toLanguageTag()).put("engine",configured));
            if (entries.length()>=512) break;
        }
        if (!configured.equals(defaultPackage())) throw new IOException("voices");
        return entries;
    }

    File synthesize(JSONObject request,File work) throws Exception {
        String text=request.getString("text");
        if (text.length()>TextToSpeech.getMaxSpeechInputLength() || text.contains("<") || text.contains(">"))
            throw new IOException("text");
        String configured=request.getString("engine");
        if (!configured.equals(defaultPackage())) throw new IOException("voice");
        Voice voice=voices(request.optString("language")).get(request.getString("name"));
        double speed=request.getDouble("speed");
        if (voice==null || !request.getString("tag").equals(voice.getLocale().toLanguageTag())
                || !(speed>=0.5 && speed<=2) || engine.setVoice(voice)!=TextToSpeech.SUCCESS
                || !voice.equals(engine.getVoice()) || engine.setSpeechRate((float)speed)!=TextToSpeech.SUCCESS)
            throw new IOException("voice");
        CountDownLatch finished=new CountDownLatch(1);
        AtomicBoolean ok=new AtomicBoolean();
        String id=UUID.randomUUID().toString();
        if (engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String task) {}
            @Override public void onDone(String task) {
                if (id.equals(task)) { ok.set(true); finished.countDown(); }
            }
            @Override public void onStop(String task,boolean interrupted) {
                if (id.equals(task)) finished.countDown();
            }
            @Override public void onError(String task) {
                if (id.equals(task)) finished.countDown();
            }
        })!=TextToSpeech.SUCCESS) throw new IOException("voices");
        File audio=new File(work,"speech.wav");
        Bundle options=new Bundle();
        options.putString(TextToSpeech.Engine.KEY_FEATURE_EMBEDDED_SYNTHESIS,"true");
        checkStorage(work,audio);
        if (!configured.equals(defaultPackage()) || engine.synthesizeToFile(text,options,audio,id)!=TextToSpeech.SUCCESS)
            throw new IOException("voice");
        long until=SystemClock.elapsedRealtime()+90_000L;
        while (!finished.await(200,TimeUnit.MILLISECONDS)) {
            checkStorage(work,audio);
            if (SystemClock.elapsedRealtime()>=until) throw new IOException("voice");
        }
        checkStorage(work,audio);
        if (!ok.get() || !voice.equals(engine.getVoice())
                || !configured.equals(defaultPackage()))
            throw new IOException("voice");
        return audio;
    }

    private static void checkStorage(File work,File audio) throws IOException {
        AcePack.check();
        // Keep a real free-space reserve without reclaiming other apps’ caches.
        if (work.getUsableSpace()<64L*1024*1024 || audio.length()>DeviceRender.MAX)
            throw new IOException("storage");
    }

    @Override public void close() {
        try { engine.stop(); }
        finally { engine.shutdown(); }
    }
}
