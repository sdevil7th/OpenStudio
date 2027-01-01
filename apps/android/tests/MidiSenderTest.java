package org.openstudio.recorder;

import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import androidx.webkit.JavaScriptReplyProxy;

public final class MidiSenderTest {
    private static final String PREFIX="{\"id\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"op\":\"";
    private static final String KEY="usb-12-1-"+Integer.toHexString("Test Device".hashCode());

    private static void checkControllers() throws Exception {
        // Exhaust the performance allowlist, including the two zero-only
        // panic controls. No new bank, program setup, RPN or reset packets.
        for (int cc=0; cc<128; cc++) for (int value=0; value<128; value++) {
            boolean expected=cc==1 || cc==4 || cc==11 || cc==64 || cc==67 || cc==74 ||
                (value==0 && (cc==120 || cc==123));
            assert MidiSender.valid(176,cc,value,3)==expected;
            assert MidiSender.valid(191,cc,value,3)==expected;
            assert !MidiSender.valid(176,cc,value,2);
        }
        MidiInputPort port=new MidiInputPort();
        java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);
        MidiSender sender=new MidiSender(port,done::countDown);
        try {
            assert port.events.isEmpty();
            for (String invalid : new String[]{"cc/176/1/18","cc/176/67/1","0/176/1/128","0/176/64/-1",
                    "0/176/67","0/176/66/127","0/176/121/0"}) assert !sender.accept(invalid):invalid;
            // One controller per channel. Include a lane already neutralized
            // by its clip and an independent controller-surface display.
            for (String packet : new String[]{"0/178/1/94","0/179/64/40","0/180/67/127","0/181/74/8",
                    "0/214/104","0/183/1/45","0/183/1/0","cc/184/74/18","0/185/4/114"}) assert sender.accept(packet);
            for(int n=0;n<100 && port.events.size()<9;n++) Thread.sleep(1);
            assert port.events.size()==9:port.events;
            assert sender.accept("95000/185/67/80");
            assert sender.accept("clear");
            Thread.sleep(140);
            assert port.events.toString().equals("[/178/1/94, /179/64/40, /180/67/127, /181/74/8, /214/104, " +
                    "/183/1/45, /183/1/0, /184/74/18, /185/4/114, /178/1/0, /179/64/0, /180/67/0, /181/74/64, /214/0, /185/4/0]"):port.events;
            // A disconnected web client can lose keep-alives even before
            // its first note. The watchdog must release the damper alone.
            assert sender.accept("0/191/64/127");
            assert done.await(3,java.util.concurrent.TimeUnit.SECONDS);
            assert port.events.size()==17 && port.events.get(16).equals("/191/64/0"):port.events;
        } finally { sender.close(()->{}); }
    }

    public static void main(String[] args) throws Exception {
        checkControllers();
        MidiManager manager = new MidiManager();
        MidiDeviceInfo info = new MidiDeviceInfo(12, 1, 2);
        manager.devices.add(info);
        manager.devices.add(new MidiDeviceInfo(43, 2, 2));
        UsbMidi output = new UsbMidi(manager,true);
        JavaScriptReplyProxy reply = new JavaScriptReplyProxy();
        output.receive(PREFIX+"list\"}",reply,true);
        assert reply.messages.get(0).contains(KEY) && !reply.messages.get(0).contains("usb-43");
        output.receive(PREFIX+"open\",\"port\":\""+KEY+"\"}",reply,true);
        MidiDevice device = new MidiDevice(info);
        manager.opening.onDeviceOpened(device);
        assert reply.messages.get(1).contains("ready");
        MidiInputPort port=device.sink;
        for (String packet:new String[]{"0/250","0/248","0/194/5","0/162/60/60","0/146/60/108",
                "0/162/60/85","0/162/61/25","0/161/60/42","95000/162/60/25","95000/146/61/80"})
            output.receive(PREFIX+"write\",\"packet\":\""+packet+"\"}",reply,true);
        for(int n=0;n<50 && port.events.size()<5;n++) Thread.sleep(1);
        assert port.events.toString().equals("[/250, /248, /194/5, /146/60/108, /162/60/85]"):port.events;
        output.receive(PREFIX+"write\",\"packet\":\"clear\"}",reply,true);
        Thread.sleep(140);
        assert port.events.contains("/252") && port.events.contains("/178/123/0");
        assert port.events.contains("/130/60/0") && !port.events.contains("/130/61/0");
        assert !port.events.contains("/146/61/80");
        assert !port.events.contains("/162/60/25");
        output.receive(PREFIX+"write\",\"packet\":\"0/240/123/0\"}",reply,true);
        for(int n=0;n<100 && !port.closed;n++) Thread.sleep(5);
        assert port.closed && manager.callback==null;

        MidiInputPort second=new MidiInputPort();
        java.util.concurrent.CountDownLatch lost=new java.util.concurrent.CountDownLatch(1);
        MidiSender sender=new MidiSender(second,lost::countDown);
        for (String invalid:new String[]{"","/","-1/248","0/240","0/255","0/199/18/2","0/144/200/1",
                "100001/248","0/240/1/2","0/176/0/1","0/176/120/1","0/144/10","0/248/1","0/249","cc/144/7/1","cc/176/32/1","cc/176/64/1","cc/176/4/1","0/176/4/128",
                "cc/176/7","cc/176/120/0","cc/176/7/128","0/160/60","0/160/60/128","0/175/-1/1","cc/160/60/1"})
            assert !sender.accept(invalid):invalid;
        for (String valid:new String[]{"cc/191/7/127","0/209/92","0/177/74/80","0/242/127/127","0/251","0/248","0/176/11/105",
                "0/224/0/64","0/144/60/127"}) assert sender.accept(valid);
        assert lost.await(3,java.util.concurrent.TimeUnit.SECONDS);
        assert second.events.contains("/252") && second.events.contains("/176/123/0");
        assert second.events.contains("/128/60/0") && second.events.contains("/191/7/127");
        assert second.events.contains("/209/92") && second.events.contains("/177/74/80");
        assert second.events.contains("/209/0") && second.events.contains("/177/74/64");
        sender.close(()->{});
        assert !sender.accept("0/248");
    }
}
