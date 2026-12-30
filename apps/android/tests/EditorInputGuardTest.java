package org.openstudio.recorder;

import android.app.Activity;
import android.media.AudioDeviceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.StatFs;
import android.webkit.PermissionRequest;
import androidx.webkit.JavaScriptReplyProxy;

import java.util.ArrayDeque;
import java.util.List;

/** Plain JVM tests for the production main-thread gates. See test_input_guard.py. */
public final class EditorInputGuardTest {
    private static final String ID="12345678-1234-1234-1234-123456789abc:";

    private static void permissions() {
        EditorMicrophone mic=new EditorMicrophone();
        PermissionRequest hidden=new PermissionRequest(), wrong=new PermissionRequest(), mixed=new PermissionRequest();
        wrong.origin="https://untrusted.invalid";
        mixed.resources=new String[]{"mic","camera"};
        assert !mic.request(hidden,false,true) && hidden.denied==1;
        assert !mic.request(wrong,true,true) && wrong.denied==1;
        assert !mic.request(mixed,true,true) && mixed.denied==1;
        PermissionRequest first=new PermissionRequest();
        assert mic.request(first,true,false);
        mic.resume(true); // No permission result yet.
        assert mic.pending() && first.granted==0;
        mic.result(true); // Activity still paused for the dialog.
        assert first.granted==0;
        mic.resume(true);
        assert !mic.pending() && first.granted==1;
        PermissionRequest second=new PermissionRequest(), blocked=new PermissionRequest();
        assert mic.request(second,true,false);
        mic.cancel(second);
        assert !mic.request(blocked,true,true) && blocked.denied==1;
        mic.result(true);
        mic.resume(true);
        assert second.granted==0 && !mic.pending();
        PermissionRequest left=new PermissionRequest();
        assert mic.request(left,true,false);
        mic.stop();
        mic.result(true);
        mic.resume(true);
        assert left.denied==1 && left.granted==0;
        PermissionRequest denied=new PermissionRequest();
        assert mic.request(denied,true,false);
        mic.result(false);
        assert denied.denied==1;
        PermissionRequest revoked=new PermissionRequest();
        assert mic.request(revoked,true,false);
        mic.result(true);
        mic.resume(false);
        assert revoked.denied==1;
        PermissionRequest authorized=new PermissionRequest();
        assert !mic.request(authorized,true,true) && authorized.granted==1;
    }

    private final Activity app=new Activity();
    private final EditorInputGuard guard=new EditorInputGuard(app,Runnable::run);
    private final JavaScriptReplyProxy reply=new JavaScriptReplyProxy();

    private void begin(String action,String outcome) {
        reply.values.clear();
        guard.receive(ID+action,reply,true);
        assert reply.values.equals(List.of(ID+outcome)) : reply.values;
    }

    private void ended(String reason) {
        assert reply.values.get(reply.values.size()-1).equals(ID+reason) : reply.values;
        assert app.audio.callback==null && app.receiver==null && Handler.scheduled.isEmpty();
    }

    private void routes() {
        Build.VERSION.SDK_INT=32;
        begin("monitor","older");
        begin("dry","ok");
        app.audio.callback.onAudioDevicesAdded(app.audio.inputs);
        Handler.tick(2000);
        assert reply.values.size()==2;
        app.audio.callback.onAudioDevicesAdded(new AudioDeviceInfo[]{new AudioDeviceInfo(3,0)});
        ended("route");
        Build.VERSION.SDK_INT=33;
        AudioDeviceInfo[] wired=app.audio.outputs;
        app.audio.outputs=new AudioDeviceInfo[]{wired[0],new AudioDeviceInfo(3,3)};
        begin("monitor","headphones");
        app.audio.outputs=new AudioDeviceInfo[]{new AudioDeviceInfo(4,10)};
        begin("monitor","headphones");
        app.audio.outputs=wired;
        begin("monitor","ok");
        app.audio.predicted=List.of(new AudioDeviceInfo(4,10));
        Handler.tick(750);
        ended("route");
        app.audio.predicted=List.of(wired);
        begin("monitor","ok");
        app.audio.failUnregister=true;
        app.receiver.onReceive(app,null);
        ended("route");
        app.audio.failUnregister=false;
        begin("dry","ok");
        app.audio.callback.onAudioDevicesRemoved(app.audio.inputs);
        ended("route");
        begin("monitor","ok");
        app.permitted=false;
        Handler.tick(750);
        ended("inactive");
        begin("dry","inactive");
        app.permitted=true;
        AudioDeviceInfo[] initial=app.audio.inputs;
        begin("dry","ok");
        app.audio.inputs=new AudioDeviceInfo[]{new AudioDeviceInfo(9,0)};
        Handler.tick(2000); // OEM missed a source replacement event.
        ended("route");
        app.audio.inputs=initial;
        begin("dry","ok");
        app.audio.failInputs=true;
        Handler.tick(2000);
        ended("route");
        app.audio.failInputs=false;
        begin("dry","ok");
        guard.pause();
        ended("inactive");
    }

    private void loopback() {
        Build.VERSION.SDK_INT=32;
        begin("loopback","loopback-older");
        Build.VERSION.SDK_INT=33;
        AudioDeviceInfo[] wired=app.audio.outputs;
        AudioDeviceInfo usb=new AudioDeviceInfo(6,AudioDeviceInfo.TYPE_USB_DEVICE);
        AudioDeviceInfo line=new AudioDeviceInfo(7,AudioDeviceInfo.TYPE_LINE_ANALOG);
        AudioDeviceInfo speaker=new AudioDeviceInfo(8,10);
        app.audio.outputs=new AudioDeviceInfo[]{speaker};
        app.audio.predicted=List.of(speaker);
        begin("loopback","loopback-unavailable");
        app.audio.outputs=new AudioDeviceInfo[]{usb,line,speaker};
        app.audio.predicted=List.of(usb);
        begin("loopback","loopback-unavailable");
        app.audio.outputs=new AudioDeviceInfo[]{usb,speaker};
        app.audio.predicted=List.of(usb,speaker);
        begin("loopback","loopback-unavailable");
        app.audio.predicted=List.of(usb);
        begin("monitor","headphones");
        begin("loopback","ok");
        Handler.tick(200);
        assert reply.values.size()==2;
        app.audio.predicted=List.of(speaker); // Output-only fallback, no device callback.
        Handler.tick(200);
        ended("route");
        app.audio.outputs=new AudioDeviceInfo[]{line,speaker};
        app.audio.predicted=List.of(line);
        begin("loopback","ok");
        app.audio.callback.onAudioDevicesRemoved(new AudioDeviceInfo[]{line});
        ended("route");
        begin("loopback","ok");
        app.receiver.onReceive(app,null);
        ended("route");
        begin("loopback","ok");
        guard.receive(ID+"done",reply,true);
        ended("ok");
        app.audio.outputs=wired;
        app.audio.predicted=List.of(wired);
        begin("monitor","ok");
        guard.pause();
        ended("inactive");
    }

    private void pressure() {
        StatFs.free=-1;
        begin("dry","unknown");
        StatFs.free=CaptureRules.RESERVE;
        begin("monitor","space");
        StatFs.free=Long.MAX_VALUE;
        app.power.thermal=3;
        begin("monitor","warm");
        begin("dry","ok");
        app.power.thermal=4;
        Handler.tick(2000);
        ended("hot");
        app.power.thermal=0;
        begin("dry","ok");
        app.memory.low=true;
        Handler.tick(2000);
        ended("memory");
    }

    private void lateChecks() {
        var queue=new ArrayDeque<Runnable>();
        var gate=new EditorInputGuard(app,queue::add);
        app.memory.low=false;
        reply.values.clear();
        AudioDeviceInfo[] initial=app.audio.inputs;
        gate.receive(ID+"dry",reply,true);
        app.audio.inputs=new AudioDeviceInfo[0]; // unplug during registration
        queue.remove().run();
        ended("route");
        app.audio.inputs=initial;
        reply.values.clear();
        gate.receive(ID+"monitor",reply,true);
        Handler.tick(5000);
        ended("timeout");
        gate.receive(ID+"dry",reply,true);
        queue.remove().run(); // Old monitor result must not activate a dry lease.
        assert reply.values.size()==1;
        queue.remove().run();
        assert reply.values.size()==2;
        Handler.tick(2000);
        reply.closed=true;
        queue.remove().run();
        assert app.audio.callback==null && Handler.scheduled.isEmpty();
    }

    public static void main(String[] args) {
        permissions();
        var test=new EditorInputGuardTest();
        test.routes();
        test.loopback();
        test.pressure();
        test.lateChecks();
        System.out.println("PASS foreground permission, input lease, headphone route, pressure and interruption");
    }
}
