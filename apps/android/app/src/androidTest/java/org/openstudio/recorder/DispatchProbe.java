package org.openstudio.recorder;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.Context;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;

import java.io.File;

/**
 * Seed only the Studio scheduler, never a login or recording. The host then
 * restarts the disposable emulator and asks Android to run the persisted job.
 * A cold, signed-out WebView must retire the schedule by itself.
 */
public final class DispatchProbe extends Instrumentation {
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        Context app = getTargetContext();
        JobScheduler jobs = app.getSystemService(JobScheduler.class);
        Bundle result = new Bundle();
        try {
            if (Build.VERSION.SDK_INT != 36 || arguments == null || !"fresh-offline-avd".equals(arguments.getString("fixture"))
                    || !(Build.HARDWARE.startsWith("ranchu") || Build.HARDWARE.startsWith("goldfish"))
                    || Settings.Global.getInt(app.getContentResolver(), Settings.Global.AIRPLANE_MODE_ON, 0) != 1
                    || Settings.Global.getInt(app.getContentResolver(), Settings.Global.WIFI_ON, 1) != 0
                    || jobs == null || !jobs.getAllPendingJobs().isEmpty())
                throw new IllegalStateException("Requires a fresh offline test emulator with no Studio data or jobs");
            if (new File(app.getDataDir(), "app_webview").exists())
                throw new IllegalStateException("Requires a fresh WebView profile");
            CloudJobService.configure(app, true);
            CloudJobService.afterStop(app);
            JobInfo periodic = jobs.getPendingJob(8021);
            JobInfo once = jobs.getPendingJob(8022);
            if (periodic == null || !periodic.isPeriodic() || !periodic.isPersisted()
                    || periodic.getIntervalMillis() != 900_000L
                    || once == null || once.isPeriodic() || once.isPersisted())
                throw new IllegalStateException("Registration or persistence mismatch");
            for (JobInfo job : new JobInfo[]{periodic, once}) {
                if (job.getRequiredNetwork() == null
                        || !job.getRequiredNetwork().hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
                        || !job.isRequireBatteryNotLow() || !job.isRequireStorageNotLow()
                        || !job.getExtras().isEmpty()
                        || !CloudJobService.class.getName().equals(job.getService().getClassName()))
                    throw new IllegalStateException("Job requirements mismatch");
            }
            result.putString("stream", "PASS registered constrained periodic and one-shot jobs\n");
            finish(Activity.RESULT_OK, result);
        } catch (RuntimeException failure) {
            result.putString("stream", "FAIL " + failure.getMessage() + "\n");
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
