package org.openstudio.recorder;

import android.app.Activity;
import android.net.Uri;
import androidx.webkit.JavaScriptReplyProxy;
import java.util.List;
import java.util.concurrent.TimeUnit;

public final class EditorExportTest {
    public static void main(String[] args) throws Exception {
        Activity activity = new Activity();
        EditorExport writer = new EditorExport(activity);
        JavaScriptReplyProxy old = new JavaScriptReplyProxy();
        JavaScriptReplyProxy current = new JavaScriptReplyProxy();
        String begin = "begin:3:Test.wav";
        try {
            writer.receive(begin, old);
            old.detached = true;
            writer.receive(begin, old); // The immediate busy reply also lost its page.
            writer.destination(new Uri());
            activity.next();
            assert activity.sink.closed.await(5, TimeUnit.SECONDS);
            assert old.messages.isEmpty();

            writer.receive(begin, current);
            writer.destination(null);
            activity.next();
            assert current.messages.equals(List.of("cancel"));

            writer.receive(begin, current);
            writer.destination(new Uri());
            activity.next();
            writer.receive("data:AQID", current);
            activity.next();
            writer.receive("finish", current);
            activity.next();
            assert current.messages.equals(List.of("cancel", "ok", "ok", "ok"));
            assert activity.sink.closed.getCount() == 0;
            assert java.util.Arrays.equals(activity.sink.toByteArray(), new byte[] {1, 2, 3});
        } finally {
            writer.close();
        }
    }
}
