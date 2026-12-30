package org.openstudio.recorder;

import android.app.Activity;
import android.content.Intent;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewFeature;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import java.util.List;

/** Host-only regression. Neither the activity nor the auth server is real. */
public final class DriveAuthorizationTest {
    public static void main(String[] args) {
        Activity activity=new Activity();
        DriveAuthorization drive=new DriveAuthorization(activity);
        JavaScriptReplyProxy channel=new JavaScriptReplyProxy();
        String a="10000000-0000-4000-8000-000000000001";
        String b="20000000-0000-4000-8000-000000000002";
        drive.begin(a+":connect",channel,false);
        drive.begin(a+":connect:https://invalid.example",channel,true);
        assert channel.replies.equals(List.of(a+":busy")) && Identity.latest==null;
        channel.replies.clear();

        drive.begin(a+":connect",channel,true);
        Identity old=Identity.latest;
        assert !old.request.recovery;
        old.success.accept(new AuthorizationResult());
        int retired=activity.request;
        drive.begin(b+":cancel",channel,true);
        drive.begin(b+":connect",channel,true);
        assert channel.replies.equals(List.of(b+":busy"));
        channel.replies.clear();
        drive.begin(a+":cancel",channel,false);
        drive.begin(b+":recover",channel,true);
        assert Identity.latest.request.recovery;
        Identity.latest.success.accept(new AuthorizationResult());
        int current=activity.request;
        assert current!=retired;
        old.failure.accept(new Exception());
        old.cancelled.run();
        old.success.accept(new AuthorizationResult());
        assert drive.result(retired,Activity.RESULT_OK,new Intent());
        assert !drive.result(4,Activity.RESULT_OK,new Intent());
        assert channel.replies.isEmpty();
        assert drive.result(current,Activity.RESULT_OK,new Intent());
        assert drive.result(current,Activity.RESULT_OK,new Intent());
        assert channel.replies.equals(List.of(b+":code:test-code"));

        channel.replies.clear();
        AuthorizationResult immediate=new AuthorizationResult();
        immediate.needsDialog=false;
        immediate.granted=false;
        drive.begin(a+":connect",channel,true);
        Identity.latest.success.accept(immediate);
        immediate.granted=true;
        immediate.code="two words";
        drive.begin(b+":connect",channel,true);
        Identity.latest.success.accept(immediate);
        assert channel.replies.equals(List.of(a+":failed",b+":failed"));

        channel.replies.clear();
        activity.focused=false;
        drive.begin(a+":connect",channel,true);
        Identity.latest.success.accept(new AuthorizationResult());
        activity.focused=true;
        drive.begin(b+":connect",channel,true);
        Identity.latest.success.accept(new AuthorizationResult());
        assert drive.result(activity.request,0,null);
        assert channel.replies.equals(List.of(a+":cancelled",b+":cancelled"));
        channel.replies.clear();
        drive.begin(a+":connect",channel,true);
        WebViewFeature.available=false;
        drive.begin(b+":connect",channel,true);
        Identity.latest.cancelled.run();
        assert channel.replies.isEmpty();
        WebViewFeature.available=true;
        drive.begin(a+":connect",channel,true);
        channel.detached=true;
        Identity.latest.success.accept(new AuthorizationResult());
        assert drive.result(activity.request,Activity.RESULT_OK,new Intent());
        channel.detached=false;
        assert channel.replies.isEmpty();
        drive.begin(b+":connect",channel,true);
        Identity.latest.cancelled.run();
        assert channel.replies.equals(List.of(b+":cancelled"));
        channel.replies.clear();

        drive.begin(a+":connect",channel,true);
        activity.dead=true;
        Identity.latest.cancelled.run();
        assert channel.replies.isEmpty();
    }
}
