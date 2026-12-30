package org.openstudio.recorder;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;

public class QuickServiceTest {
    private static final RecorderActivity ui = new RecorderActivity();
    private static final RecorderInput input = new RecorderInput();

    private static void tick(long delay) {
        Runnable job = Handler.scheduled.entrySet().stream().filter(e -> e.getValue() == delay)
                .findFirst().orElseThrow().getKey();
        Handler.scheduled.remove(job);
        job.run();
    }

    public static void main(String[] args) {
        Build.VERSION.SDK_INT = 32;
        assert QuickRecordingService.request(ui, input) == null;
        Build.VERSION.SDK_INT = 33;
        ui.granted = false;
        assert QuickRecordingService.request(ui, input) == null;
        ui.granted = true;
        ui.failDirectory = true;
        assert QuickRecordingService.request(ui, input) == null;
        assert !QuickOwner.busy();
        ui.failDirectory = false;
        var service = new QuickRecordingService();
        var pending = QuickRecordingService.request(ui, input);
        Intent stale = ui.launch;
        pending.stop(true, R.string.partial_hidden);
        assert !QuickOwner.busy();
        assert service.onStartCommand(stale, 0, 1) == 2;
        assert service.onStartCommand(null, 0, 2) == 2;
        assert RecorderActivity.begun == 0;
        Intent oldStop = null;
        android.app.Notification previous = null;
        for (int n = 0; n < 9; n++) {
            Handler.scheduled.clear();
            Context.notes.posted = n != 0;
            service = new QuickRecordingService();
            if (n == 3) Context.notes.stale = previous;
            if (n == 1) service.getSystemService(android.media.AudioManager.class).grant = false;
            var take = QuickRecordingService.request(ui, input);
            assert take != null && QuickOwner.busy();
            assert QuickRecordingService.request(ui, input) == null;
            assert service.onStartCommand(ui.launch, 0, n + 1) == 2;
            if (n == 0) {
                tick(150);
                assert !take.owner.live() && RecorderActivity.begun == 0;
                take.stop(true, R.string.partial_hidden);
                assert take.result == R.string.cancelled_start;
            } else if (n == 1) {
                assert take.result == R.string.busy && RecorderActivity.begun == 0;
            } else {
                if (n == 3) {
                    assert !take.owner.live() && RecorderActivity.token == 0;
                    Context.notes.stale = null;
                    tick(150);
                }
                assert take.owner.live() && RecorderActivity.token != 0;
                take.stop(true, R.string.partial_hidden);
                assert take.owner.live();
                assert QuickOwner.reserve(false) == null;
                if (oldStop != null) {
                    service.onStartCommand(oldStop, 0, 100);
                    assert take.owner.live();
                }
                previous = Context.notes.notice;
                oldStop = previous.actions[0].actionIntent.intent;
                switch (n) {
                    case 2:
                        service.onStartCommand(oldStop, 0, 101);
                        assert take.result == 100;
                        break;
                    case 3:
                        service.getSystemService(android.media.AudioManager.class).focus.listener.accept(-1);
                        assert take.result == R.string.partial_focus;
                        break;
                    case 4:
                        Context.notes.posted = false;
                        tick(750);
                        assert take.result == R.string.partial_notification;
                        break;
                    case 5:
                        service.granted = false;
                        tick(750);
                        assert take.result == R.string.partial_permission;
                        break;
                    case 6:
                        service.onDestroy();
                        assert take.result == R.string.partial_hidden;
                        break;
                    case 7:
                        service.onTaskRemoved(null);
                        assert take.result == R.string.partial_hidden;
                        break;
                    case 8:
                        service.getSystemService(android.media.AudioManager.class).callback.onAudioDevicesRemoved(new android.media.AudioDeviceInfo[]{
                            new android.media.AudioDeviceInfo(input.id, 0)});
                        assert take.result == R.string.partial_route;
                        break;
                }
                assert RecorderActivity.begun == n - 1;
                assert RecorderActivity.completed == RecorderActivity.begun;
            }
            assert !QuickOwner.busy() && Context.notes.notice == null && RecorderActivity.token == 0;
            assert service.getSystemService(android.media.AudioManager.class).callback == null;
        }
    }
}
