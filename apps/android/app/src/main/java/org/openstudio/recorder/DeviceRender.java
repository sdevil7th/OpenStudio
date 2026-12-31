package org.openstudio.recorder;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;

/** One foreground request. The editor pulls bounded chunks of the result.
 * Both WebView retirement and backgrounding invalidate pending replies. */
final class DeviceRender {
    static final int IMPORT=913;
    private static final int CHUNK=96*1024;
    static final int MAX=32*1024*1024;
    private final Activity activity;
    private final BooleanSupplier visible;
    private final AcePack pack;
    private final Handler main=new Handler(Looper.getMainLooper());
    private static final ExecutorService WORKER=Executors.newSingleThreadExecutor();
    private Job active;
    private boolean picking;
    private List<Uri> selected;
    private final Runnable expired=()->cancel("timeout");

    private static final class Job {
        final String id;
        final JavaScriptReplyProxy reply;
        final android.os.CancellationSignal cancellation=new android.os.CancellationSignal();
        Future<?> running;
        byte[] result;
        int sent;
        Job(String id,JavaScriptReplyProxy reply) { this.id=id; this.reply=reply; }
        void send(String name,Object value) {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
            try { reply.postMessage(new JSONObject().put("id",id).put(name,value).toString()); }
            catch (Exception ignored) { /* The page was retired. */ }
        }
    }

    DeviceRender(Activity activity,BooleanSupplier visible) {
        this.activity=activity;
        this.visible=visible;
        pack=new AcePack(activity.getApplicationContext());
        File parent=activity.getNoBackupFilesDir();
        WORKER.execute(()->RenderScratch.recover(parent));
    }

    void receive(String raw,JavaScriptReplyProxy reply) {
        if (raw==null || raw.length()>8192) return;
        try {
            JSONObject request=new JSONObject(raw);
            String id=request.getString("id"), op=request.getString("op");
            if (!id.matches("[a-zA-Z0-9-]{1,64}")) return;
            if ("cancel".equals(op)) {
                if (active!=null && active.id.equals(id)) cancel(null);
                return;
            }
            Job job=new Job(id,reply);
            if (!visible.getAsBoolean()) { job.send("error","background"); return; }
            if ("next".equals(op)) {
                if (active!=null && active.id.equals(id) && active.result!=null
                        && active.sent==request.getInt("offset")) sendChunk(active);
                return;
            }
            if ("status".equals(op)) {
                job.send("pack",pack.status());
                return;
            }
            if (active!=null || picking) { job.send("error","busy"); return; }
            if ("remove".equals(op)) {
                active=job;
                new android.app.AlertDialog.Builder(activity)
                        .setTitle("Remove ACE-Step models?")
                        .setMessage("Remove the three private model files from this device. Projects and rendered tracks stay here.")
                        .setNegativeButton("Keep",(dialog,which)->complete(job,"pack",pack.status()))
                        .setOnCancelListener(dialog->complete(job,"pack",pack.status()))
                        .setPositiveButton("Remove",(dialog,which)->{
                            if (active!=job || !visible.getAsBoolean()) return;
                            job.running=WORKER.submit(()->{
                                try {
                                    pack.remove();
                                    main.post(()->complete(job,"pack",pack.status()));
                                } catch (IOException error) { main.post(()->complete(job,"error","remove")); }
                            });
                        }).show();
                return;
            }
            if ("install".equals(op) && pack.supported()) {
                active=job;
                picking=true;
                try {
                    activity.startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .setType("*/*").addCategory(Intent.CATEGORY_OPENABLE)
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true)
                            .putExtra(Intent.EXTRA_LOCAL_ONLY,true),IMPORT);
                } catch (RuntimeException error) { picking=false; cancel("picker"); }
                return;
            }
            if ("voices".equals(op)) { start(job,request,null); return; }
            if (!"music".equals(op) && !"speech".equals(op)) { job.send("error","unsupported"); return; }
            String text=request.getString("text");
            if (text.trim().isEmpty() || text.length()>600 || text.indexOf(0)>=0) {
                job.send("error","text"); return;
            }
            start(job,request,null);
        } catch (Exception ignored) { /* Unknown or malformed message. */ }
    }

    void result(int result,Intent data) {
        if (!picking) return;
        picking=false;
        if (active==null) return;
        if (result!=Activity.RESULT_OK || data==null || data.getClipData()==null
                || data.getClipData().getItemCount()!=3) { cancel("selection"); return; }
        selected=new ArrayList<>();
        for (int i=0;i<3;i++)selected.add(data.getClipData().getItemAt(i).getUri());
        resume();
    }
    void resume() {
        if (active==null || selected==null || !visible.getAsBoolean()) return;
        List<Uri> items=selected;
        selected=null;
        start(active,null,items);
    }
    private static byte[] read(File file) throws IOException {
        long size=file.length();
        if (size<=44 || size>MAX) throw new IOException();
        byte[] data=new byte[(int)size];
        try (InputStream input=new FileInputStream(file)) {
            int pos=0;
            while (pos<data.length) {
                AcePack.check();
                int n=input.read(data,pos,Math.min(CHUNK,data.length-pos));
                if (n<0) throw new IOException();
                pos+=n;
            }
        }
        return data;
    }

    private void start(Job job,JSONObject request,List<Uri> items) {
        active=job;
        main.postDelayed(expired,16*60*1000);
        job.running=WORKER.submit(()->{
            File work=null;
            try {
                work=RenderScratch.create(activity.getNoBackupFilesDir());
                if (items!=null) {
                    pack.install(items,work,job.cancellation);
                    main.post(()->complete(job,"installed",true));
                } else if ("voices".equals(request.getString("op"))) {
                    try (DeviceSpeech speech=new DeviceSpeech(activity)) {
                        org.json.JSONArray entries=speech.list(request.optString("language"));
                        main.post(()->complete(job,"voices",entries));
                    }
                } else {
                    byte[] data;
                    if ("speech".equals(request.getString("op"))) {
                        try (DeviceSpeech speech=new DeviceSpeech(activity)) {
                            data=read(speech.synthesize(request,work));
                        }
                    } else {
                        data=read(pack.generate(request,work));
                    }
                    main.post(()->{
                        if (active!=job) return;
                        job.result=data;
                        sendChunk(job);
                    });
                }
            } catch (Exception error) {
                String reason=items!=null?"installation":"render";
                if (Arrays.asList("models","extra","file","digest","engine","memory","timeout","heat","voice","voices","text","storage").contains(error.getMessage()))
                    reason=error.getMessage();
                final String key=reason;
                main.post(()->complete(job,"error",key));
            } finally {
                RenderScratch.clear(work);
            }
        });
    }

    private void sendChunk(Job job) {
        if (!visible.getAsBoolean()) { cancel("background"); return; }
        int count=Math.min(CHUNK,job.result.length-job.sent);
        String bytes=Base64.encodeToString(job.result,job.sent,count,Base64.NO_WRAP);
        job.sent+=count;
        if (job.sent==job.result.length) complete(job,"last",bytes);
        else job.send("chunk",bytes);
    }
    private void complete(Job job,String name,Object value) {
        if (job!=active) return;
        main.removeCallbacks(expired);
        active=null;
        job.send(name,value);
    }
    private void cancel(String reason) {
        if (active==null) return;
        Job job=active;
        active=null;
        selected=null;
        main.removeCallbacks(expired);
        if (job.running!=null) job.running.cancel(true);
        job.cancellation.cancel();
        if (reason!=null) job.send("error",reason);
    }
    void pause() { if (!picking) cancel("background"); }
    void retire() { cancel("background"); }
    void close() { retire(); }
}
