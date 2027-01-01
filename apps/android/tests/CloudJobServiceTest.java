package org.openstudio.recorder;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.net.Uri;
import android.os.Handler;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewFeature;
import java.util.concurrent.atomic.AtomicReference;

/** Host-only callbacks and assertions. See test_cloud_job.py for the deterministic framework. */
public final class CloudJobServiceTest {
    private static final int PERIODIC = 8021, CATCH_UP = 8022;
    private static final String AUTH = "https://auth.openstudio.org.in/v1/";
    private static final String DRIVE = "https://www.googleapis.com/drive/v3/files/";
    private static final Uri ORIGIN = new Uri("https://appassets.androidplatform.net");

    private static boolean allows(WebViewClient client, String method, String url, boolean navigation) {
        WebResourceRequest request = new WebResourceRequest();
        request.method = method;
        request.url = new Uri(url);
        request.main = navigation;
        return client.shouldInterceptRequest(null, request) == null;
    }

    private static void intercept(CloudJobService service, WebView job, String query) {
        WebViewClient editor = new PackagedStudio(service, new AtomicReference<>());
        for (WebViewClient client : new WebViewClient[]{job.client,editor}) {
            boolean foreground = client == editor;
            for (String method : new String[]{"POST","OPTIONS"}) {
                for (String endpoint : new String[]{"android","start","disconnect"}) {
                    assert allows(client,method,AUTH + endpoint,false) == foreground;
                    assert !allows(client,method,AUTH + endpoint,true);
                }
                assert allows(client,method,AUTH + "token",false);
            }
            String item = DRIVE + "item_3?" + query;
            assert allows(client,"PATCH",item,false);
            assert allows(client,"OPTIONS",item,false);
            assert !allows(client,"PATCH",item,true);
            assert !allows(client,"PATCH",item + "&addParents=foreign",false);
            assert !allows(client,"DELETE",item,false);
            assert !allows(client,"PATCH",DRIVE + "item_3/permissions?" + query,false);
            assert !allows(client,"PATCH",DRIVE + "item_3%2Fpermissions?" + query,false);
            assert !allows(client,"PATCH","https://huggingface.co/" + query,false);
            assert !allows(client,"POST",AUTH + "android?redirect=other",false);
            assert !allows(client,"GET","https://unrelated.example/",false);
        }
        assert !allows(job.client,"GET",ORIGIN + "/selected.wav",false);
        PermissionRequest request = new PermissionRequest();
        job.chrome.onPermissionRequest(request);
        assert request.denied;
    }

    private static WebView launch(CloudJobService service, int id) {
        assert service.onStartJob(new JobParameters(id));
        Handler.drain();
        WebView view = WebView.last;
        assert !view.destroyed && view.url.equals(ORIGIN + "/#cloud-job");
        return view;
    }

    private static void constraints(JobInfo job) {
        assert job.network == JobInfo.NETWORK_TYPE_UNMETERED && job.battery && job.storage;
        assert job.backoff == 120000 && job.policy == JobInfo.BACKOFF_POLICY_EXPONENTIAL;
    }

    private static void reply(WebView view, String value) {
        view.listener.reply(view, () -> value, ORIGIN, true, null);
        Handler.drain();
    }

    private static void quickTransfer(CloudJobService service, WebView job) throws Exception {
        var slot = new AtomicReference<QuickTransfer>();
        var client = new PackagedStudio(service,slot);
        var request = new WebResourceRequest();
        request.method = "GET";
        request.url = new Uri(ORIGIN + "/selected.wav");
        var path = java.nio.file.Files.createTempFile(java.nio.file.Path.of("."), "quick-", ".wav");
        int total = QuickTransfer.PAGE + 46;
        var wav = java.nio.ByteBuffer.allocate(total).order(java.nio.ByteOrder.LITTLE_ENDIAN);
        wav.putInt(0x46464952).putInt(total-8).putInt(0x45564157).putInt(0x20746d66).putInt(16)
           .putShort((short)1).putShort((short)1).putInt(48000).putInt(96000)
           .putShort((short)2).putShort((short)16).putInt(0x61746164).putInt(total-44);
        wav.put(total-1,(byte)99);
        java.nio.file.Files.write(path,wav.array());
        String id = java.util.UUID.randomUUID().toString(), other = java.util.UUID.randomUUID().toString();
        slot.set(new QuickTransfer(id,path.toFile()));
        assert client.shouldInterceptRequest(null,request).status==404;
        request.headers.put("x-openstudio-ticket",other);
        request.headers.put("X-OpenStudio-Offset","0");
        assert client.shouldInterceptRequest(null,request).status==404;
        request.headers.put("x-openstudio-ticket",id);
        assert job.client.shouldInterceptRequest(null,request).status==404;
        for (int i=0;i<2;i++) {
            var first = client.shouldInterceptRequest(null,request);
            assert first.status==200 && first.stream.readAllBytes().length==QuickTransfer.PAGE;
            assert id.equals(first.headers.get("X-OpenStudio-Ticket"));
            assert Integer.toString(total).equals(first.headers.get("X-OpenStudio-Total"));
            assert "no-store".equals(first.headers.get("Cache-Control"));
        }
        for(String offset:new String[]{"-1","1","99999999999",Integer.toString(QuickTransfer.PAGE*2)}) {
            request.headers.put("X-OpenStudio-Offset",offset);
            assert client.shouldInterceptRequest(null,request).status==404;
        }
        request.headers.put("X-OpenStudio-Offset",Integer.toString(QuickTransfer.PAGE));
        QuickTransfer.acknowledge(slot,other);
        var last = client.shouldInterceptRequest(null,request);
        assert last.status==200 && last.stream.readAllBytes()[45]==99;
        assert "46".equals(last.headers.get("Content-Length"));
        QuickTransfer.acknowledge(slot,id);
        assert slot.get()==null && java.nio.file.Files.size(path)==total;
        assert client.shouldInterceptRequest(null,request).status==404;
        slot.set(new QuickTransfer(other,path.toFile()));
        QuickTransfer.acknowledge(slot,id);
        assert slot.get()!=null && client.shouldInterceptRequest(null,request).status==404;
        request.headers.put("x-openstudio-ticket",other);
        request.headers.put("X-OpenStudio-Offset","0");
        assert client.shouldInterceptRequest(null,request).status==200;
        java.nio.file.Files.write(path,new byte[12]);
        assert client.shouldInterceptRequest(null,request).status==404;
    }

    public static void main(String[] args) throws Exception {
        CloudJobService service = new CloudJobService();
        var scheduler = service.scheduler;
        CloudJobService.afterStop(service);
        assert scheduler.jobs.isEmpty();
        assert !service.onStartJob(new JobParameters(999));

        // A previous process opted in. Android delivers an existing job before
        // the activity opens. The scheduled view has no interactive capabilities.
        WebView cold = launch(service,PERIODIC);
        intercept(service,cold,args[0]);
        quickTransfer(service,cold);
        assert !service.onStartJob(new JobParameters(CATCH_UP));
        assert !service.onStopJob(new JobParameters(CATCH_UP));
        cold.listener.reply(cold, () -> "done", ORIGIN, false, null);
        cold.listener.reply(cold, () -> "done", new Uri("https://other.example"), true, null);
        reply(cold,"unexpected");
        assert service.finished == 0 && !cold.destroyed;
        reply(cold,"done");
        assert cold.destroyed && service.finished == 1 && !service.retry;

        // A restricted start is retried once when the activity goes away.
        scheduler.restricted = true;
        CloudJobService.configure(service,true);
        assert scheduler.jobs.isEmpty();
        scheduler.restricted = false;
        CloudJobService.afterStop(service);
        JobInfo periodic = scheduler.getPendingJob(PERIODIC);
        JobInfo delayed = scheduler.getPendingJob(CATCH_UP);
        constraints(periodic);
        constraints(delayed);
        assert periodic.persisted && periodic.interval == 900000 && periodic.latency == 0;
        assert !delayed.persisted && delayed.latency == 20000 && delayed.interval == 0;
        CloudJobService.configure(service,true);
        CloudJobService.afterStop(service);
        assert scheduler.submissions == 2;
        periodic.persisted = false;
        CloudJobService.configure(service,true);
        assert scheduler.submissions == 3 && scheduler.getPendingJob(PERIODIC).persisted;

        WebView stopped = launch(service,CATCH_UP);
        assert service.onStopJob(new JobParameters(CATCH_UP));
        assert stopped.destroyed && service.finished == 1;
        WebView next = launch(service,PERIODIC);
        reply(stopped,"inactive");
        assert !next.destroyed && service.finished == 1;
        Handler.timeout();
        assert next.destroyed && service.finished == 2 && service.retry;

        WebView gone = launch(service,CATCH_UP);
        assert gone.client.onRenderProcessGone(gone,null);
        Handler.drain();
        assert gone.destroyed && service.finished == 3 && service.retry;
        WebView.available = false;
        assert service.onStartJob(new JobParameters(PERIODIC));
        Handler.drain();
        assert service.finished == 4 && service.retry && scheduler.jobs.size() == 2;
        WebView.available = true;
        WebViewFeature.supported = false;
        assert service.onStartJob(new JobParameters(PERIODIC));
        Handler.drain();
        assert service.finished == 5 && WebView.last.destroyed && scheduler.jobs.size() == 2;
        WebViewFeature.supported = true;

        // A delayed no-grant report cannot cancel a newer registration.
        WebView previous = launch(service,PERIODIC);
        CloudJobService.configure(service,true);
        reply(previous,"inactive");
        assert scheduler.jobs.size() == 2;
        reply(launch(service,PERIODIC),"inactive");
        assert scheduler.jobs.isEmpty();
        CloudJobService.afterStop(service);
        assert scheduler.jobs.isEmpty();

        // Sign-out races before setup and while running. Neither may retry.
        CloudJobService.configure(service,true);
        WebView last = WebView.last;
        assert service.onStartJob(new JobParameters(PERIODIC));
        CloudJobService.configure(service,false);
        Handler.drain();
        assert last == WebView.last && !service.retry;
        assert !service.onStartJob(new JobParameters(CATCH_UP));
        CloudJobService.configure(service,true);
        WebView running = launch(service,PERIODIC);
        CloudJobService.configure(service,false);
        assert !service.onStopJob(new JobParameters(PERIODIC));
        assert running.destroyed && scheduler.jobs.isEmpty();

        CloudJobService.configure(service,true);
        WebView destroyed = launch(service,CATCH_UP);
        service.onDestroy();
        Handler.drain();
        assert destroyed.destroyed;

        // A Binder call returning successfully does not prove JobScheduler
        // owns a persisted job. Check the return code and read the job back.
        String id = "053d3308-2cbf-4a67-8a3a-12d087901122";
        String request = "enable:" + id;
        assert CloudJobService.scheduleMessage(service,"disable") == null;
        assert CloudJobService.scheduleMessage(service,null) == null;
        assert CloudJobService.scheduleMessage(service,"enable:other") == null;
        assert CloudJobService.scheduleMessage(service,request + "0") == null;
        assert CloudJobService.scheduleMessage(service,request.replace('0','?')) == null;
        assert scheduler.jobs.isEmpty();
        scheduler.reject = true;
        assert CloudJobService.scheduleMessage(service,request).equals(id + ":deferred");
        scheduler.reject = false;
        scheduler.lose = true;
        assert CloudJobService.scheduleMessage(service,request).equals(id + ":deferred");
        scheduler.lose = false;
        scheduler.restricted = true;
        assert CloudJobService.scheduleMessage(service,request).equals(id + ":deferred");
        scheduler.restricted = false;
        assert CloudJobService.scheduleMessage(service,request).equals(id + ":scheduled");
        int submissions = scheduler.submissions;
        assert CloudJobService.scheduleMessage(service,request).equals(id + ":scheduled");
        assert scheduler.submissions == submissions && scheduler.jobs.size() == 1;
        scheduler.jobs.get(PERIODIC).interval = 0;
        assert CloudJobService.scheduleMessage(service,request).equals(id + ":scheduled");
        assert scheduler.submissions == submissions + 1;
        CloudJobService.scheduleMessage(service,"disable");
        assert scheduler.jobs.isEmpty();
        System.out.println("PASS Android opt-in, recovery, interception, cancellation and stale callbacks");
    }
}
