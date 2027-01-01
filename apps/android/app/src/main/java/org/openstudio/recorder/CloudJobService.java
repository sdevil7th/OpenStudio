package org.openstudio.recorder;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.util.Collections;

/** Process short-lived jobs on the same appassets origin as Studio. Only a
 * completion signal crosses the bridge. The worker reads the local grant and
 * obtains the same exclusive lock as a foreground transfer before cloud I/O. */
public final class CloudJobService extends JobService {
    private static final int PERIODIC = 8021, CATCH_UP = 8022;
    private static final long LIMIT = 180_000L;
    // Main-looper state only. A fresh process can receive an existing persisted
    // job before the editor opens. The web job always rechecks the local grant.
    private static long configuration;
    private static boolean disabled;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private JobParameters active;
    private WebView web;
    private long generation;

    private static JobInfo.Builder job(Context context, int id) {
        return new JobInfo.Builder(id, new ComponentName(context, CloudJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                .setRequiresBatteryNotLow(true)
                .setRequiresStorageNotLow(true)
                .setBackoffCriteria(120_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL);
    }

    private static void cancel(JobScheduler scheduler, int id) {
        try {
            scheduler.cancel(id);
        } catch (IllegalStateException | SecurityException ignored) {
            // Still cancel the other job on a restricted profile.
        }
    }

    private static boolean accepted(JobScheduler scheduler) {
        JobInfo job = scheduler.getPendingJob(PERIODIC);
        return job != null && job.isPersisted() && job.isPeriodic();
    }

    private static boolean ensurePeriodic(Context context, JobScheduler scheduler) {
        if (!accepted(scheduler)) {
            // Upgrade earlier nonpersisted jobs only after foreground opt-in.
            // There is no application receiver or project/account data in JobInfo.
            int result = scheduler.schedule(job(context, PERIODIC)
                    .setPeriodic(15 * 60_000L).setPersisted(true).build());
            if (result != JobScheduler.RESULT_SUCCESS) return false;
            return accepted(scheduler);
        }
        return true;
    }

    // Confirm only that Android has the periodic job. Never put project,
    // account, network or transfer data on the scheduling bridge.
    static String scheduleMessage(Context context, String message) {
        if ("enable".equals(message) || "disable".equals(message)) {
            configure(context,"enable".equals(message));
            return null; // Original one-way editor, or a disconnect.
        }
        if (message == null || message.length() != 43 || !message.startsWith("enable:")) return null;
        String id = message.substring(7);
        if (!id.matches("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")) return null;
        return id + (configure(context,true) ? ":scheduled" : ":deferred");
    }

    // Called only for an opted-in direct project or to disable a missing grant.
    // A rejected schedule leaves foreground saving and transfer untouched.
    static boolean configure(Context context, boolean enabled) {
        configuration++;
        disabled = !enabled;
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return false;
            if (enabled) return ensurePeriodic(context, scheduler);
            cancel(scheduler, PERIODIC);
            cancel(scheduler, CATCH_UP);
        } catch (IllegalStateException | IllegalArgumentException | SecurityException ignored) {
            // A restricted profile can prevent background work.
        }
        return false;
    }

    static void afterStop(Context context) {
        // A process with no confirmed foreground grant cannot schedule new jobs.
        if (disabled || configuration == 0) return;
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null) return;
            ensurePeriodic(context, scheduler);
            if (scheduler.getPendingJob(CATCH_UP) == null) {
                scheduler.schedule(job(context,CATCH_UP).setMinimumLatency(20_000L).build());
            }
        } catch (IllegalStateException | IllegalArgumentException | SecurityException ignored) {
            // A later periodic or foreground pass can still resume.
        }
    }

    @Override public boolean onStartJob(JobParameters params) {
        int id = params.getJobId();
        if (disabled || active != null || (id != PERIODIC && id != CATCH_UP)) return false;
        active = params;
        generation = configuration;
        handler.postDelayed(() -> finish(params,"retry"),LIMIT);
        handler.post(() -> start(params));
        return true;
    }

    private void start(JobParameters params) {
        if (active != params) return;
        if (disabled || generation != configuration) {
            finish(params, "done");
            return;
        }
        try {
            if (WebView.getCurrentWebViewPackage() == null) {
                // A WebView update is not evidence that the grant was removed.
                finish(params,"retry");
                return;
            }
            web = new WebView(this);
            PackagedStudio.configure(web);
            web.setWebViewClient(new PackagedStudio(this,null) {
                @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request.isForMainFrame()) handler.post(() -> finish(params,"retry"));
                }

                @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    if (view == web) {
                        web = null;
                        view.destroy();
                        handler.post(() -> finish(params,"retry"));
                    }
                    return true;
                }
            });
            web.setWebChromeClient(new WebChromeClient() {
                @Override public void onPermissionRequest(PermissionRequest request) {
                    request.deny();
                }
            });
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(web,"OpenStudioCloudJob",
                        Collections.singleton(CloudPolicy.ORIGIN),(view,message,origin,main,reply) -> {
                            if (view != web || !main || !CloudPolicy.ORIGIN.equals(origin.toString())) return;
                            String state = message.getData();
                            if ("done".equals(state) || "retry".equals(state) || "inactive".equals(state))
                                handler.post(() -> finish(params,state));
                        });
                web.loadUrl(CloudPolicy.ORIGIN + "/#cloud-job");
            } else {
                // A later WebView update may restore support. Do not immediately retry.
                finish(params,"done");
            }
        } catch (RuntimeException | LinkageError unavailable) {
            finish(params,"retry");
        }
    }

    private void finish(JobParameters params, String state) {
        if (active != params) return;
        clear();
        jobFinished(params,!disabled && generation == configuration && "retry".equals(state));
        if (generation == configuration && "inactive".equals(state)) configure(this,false);
    }

    private void clear() {
        active = null;
        handler.removeCallbacksAndMessages(null);
        if (web != null) {
            WebView view = web;
            web = null;
            view.stopLoading();
            view.destroy();
        }
    }

    @Override public boolean onStopJob(JobParameters params) {
        if (active == null || params.getJobId() != active.getJobId()) return false;
        clear();
        return !disabled && generation == configuration;
    }

    @Override public void onDestroy() {
        clear();
        super.onDestroy();
    }
}
