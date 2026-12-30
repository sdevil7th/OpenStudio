"""Exercise the real Android Quick service against local framework and JNI doubles."""
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest


TESTS = Path(__file__).resolve().parent
API = runpy.run_path(str(TESTS / "test_input_guard.py"))["API"].copy()
API["android.media.AudioManager"] += """
    public static final int AUDIOFOCUS_GAIN_TRANSIENT=2, AUDIOFOCUS_REQUEST_GRANTED=1;
    public boolean grant=true;
    public AudioFocusRequest focus;
    public int requestAudioFocus(AudioFocusRequest r) {focus=r;return grant ? 1 : 0;}
    public int abandonAudioFocusRequest(AudioFocusRequest r) {focus=null;return 1;}
"""
API.update({
    "android.R": "public static class drawable {public static final int ic_btn_speak_now=1;}",
    "android.Manifest": 'public static class permission {public static final String RECORD_AUDIO="mic",POST_NOTIFICATIONS="post";}',
    "android.content.pm.ServiceInfo": "public static final int FOREGROUND_SERVICE_TYPE_MICROPHONE=128;",
    "android.content.Intent": """
        private String action;
        public Intent(Context c, Class<?> cls) {}
        public String getAction(){return action;}
        public Intent setAction(String s){action=s;return this;}
    """,
    "android.content.Context": """
        public static final int RECEIVER_NOT_EXPORTED=4;
        public boolean granted=true,failDirectory;
        public static final android.app.NotificationManager notes=new android.app.NotificationManager();
        public final android.media.AudioManager audio=new android.media.AudioManager();
        public <T>T getSystemService(Class<T> t){return t.cast(t.isInstance(audio)?audio:notes);}
        public int checkSelfPermission(String p){return granted?0:-1;}
        public String getString(int id){return "private";}
        public java.io.File getNoBackupFilesDir(){if(failDirectory)throw new SecurityException();return new java.io.File(".");}
        public Intent launch;
        public Object startForegroundService(Intent i){return launch=i;}
    """,
    "android.os.IBinder": "",
    "android.os.SystemClock": "public static long elapsedRealtime(){return 5000;}",
    "android.media.AudioFocusRequest": """
        public java.util.function.IntConsumer listener;
        public static class Builder {
            AudioFocusRequest request=new AudioFocusRequest();
            public Builder(int flags){}
            public Builder setAudioAttributes(AudioAttributes attributes){return this;}
            public Builder setOnAudioFocusChangeListener(java.util.function.IntConsumer l,android.os.Handler h){
                request.listener=l;return this;
            }
            public AudioFocusRequest build(){return request;}
        }
    """,
    "android.app.NotificationManager": """
        public static final int IMPORTANCE_LOW=2;
        public boolean posted=true,enabled=true;
        public Notification notice, stale;
        public NotificationChannel channel;
        public void createNotificationChannel(NotificationChannel c){channel=c;}
        public NotificationChannel getNotificationChannel(String c){return channel;}
        public boolean areNotificationsEnabled(){return enabled;}
        public android.service.notification.StatusBarNotification[] getActiveNotifications(){
            return !posted || notice==null ? new android.service.notification.StatusBarNotification[0] :
                new android.service.notification.StatusBarNotification[]{new android.service.notification.StatusBarNotification(stale!=null?stale:notice)};
        }
    """,
    "android.service.notification.StatusBarNotification": """
        final android.app.Notification notice;
        public StatusBarNotification(android.app.Notification n){notice=n;}
        public int getId(){return 317;}
        public android.app.Notification getNotification(){return notice;}
    """,
    "android.app.NotificationChannel": """
        public NotificationChannel(String id,String name,int importance){}
        public int getImportance(){return 2;}
    """,
    "android.app.PendingIntent": """
        public static final int FLAG_IMMUTABLE=1;
        public android.content.Intent intent;
        public static PendingIntent getService(android.content.Context c,int request,android.content.Intent i,int flags){
            if(flags!=FLAG_IMMUTABLE)throw new AssertionError();
            PendingIntent p=new PendingIntent();p.intent=i;return p;
        }
    """,
    "android.app.Notification": """
        public static final int VISIBILITY_PUBLIC=1,FOREGROUND_SERVICE_IMMEDIATE=1;
        String channel;
        public String getChannelId(){return channel;}
        public Action[] actions;
        public static class Action {
            public PendingIntent actionIntent;
            public static class Builder {
                Action a=new Action();
                public Builder(Object icon,String text,PendingIntent intent){a.actionIntent=intent;}
                public Action build(){return a;}
            }
        }
        public static class Builder {
            Notification n=new Notification();
            public Builder(android.content.Context c,String channel){n.channel=channel;}
            public Builder setSmallIcon(int id){return this;}
            public Builder setContentTitle(String title){return this;}
            public Builder setContentText(String text){return this;}
            public Builder setOnlyAlertOnce(boolean yes){return this;}
            public Builder setOngoing(boolean yes){return this;}
            public Builder setUsesChronometer(boolean yes){return this;}
            public Builder setVisibility(int id){return this;}
            public Builder setForegroundServiceBehavior(int id){return this;}
            public Builder setDeleteIntent(PendingIntent p){return this;}
            public Builder addAction(Action a){n.actions=new Action[]{a};return this;}
            public Notification build(){return n;}
        }
    """,
    "android.app.Service extends android.content.Context": """
        public static final int START_NOT_STICKY=2, STOP_FOREGROUND_REMOVE=1;
        public android.os.IBinder onBind(android.content.Intent i){return null;}
        public int onStartCommand(android.content.Intent i,int flags,int id){return 0;}
        public void stopSelf(){}
        public boolean stopSelfResult(int id){return true;}
        public void startForeground(int id,Notification n,int type){
            if(type!=128)throw new AssertionError();
            notes.notice=n;
        }
        public void stopForeground(int mode){notes.notice=null;}
        public void onTaskRemoved(android.content.Intent i){}
        public void onDestroy(){}
    """,
    "org.openstudio.recorder.R": """
        static class string {
            static final int quick_channel=1,stop=2,background_notice=3,background_failed=4,cancelled_start=5,
                partial_focus=6,partial_notification=7,partial_permission=8,busy=9,partial_route=10,input_fail=11,
                partial_hidden=12;
        }
    """,
    "org.openstudio.recorder.RecorderInput": """
        final int id=7,layout=3;
        boolean available(android.media.AudioManager a){return true;}
    """,
    "org.openstudio.recorder.CaptureEnvironment": """
        CaptureEnvironment(android.content.Context c){}
        long availableBytes(){return Long.MAX_VALUE;}
        String pressure(boolean monitoring,long bytes){if(monitoring)throw new AssertionError();return null;}
    """,
    "org.openstudio.recorder.RecorderActivity extends android.content.Context": """
        static final int STREAM_VALUES=14;
        static final android.os.Handler io=new android.os.Handler(null);
        static int token,begun,completed;
        static void consent(int t,boolean active,boolean listen){
            if(listen)throw new AssertionError();
            if(active)token=t;else if(token==t)token=0;
        }
        static int begin(String path,int input,int layout,int out,int t,boolean filter){
            if(notes.notice==null||t!=token||out!=0||filter||layout!=3||input!=7)throw new AssertionError();
            begun++;
            return 48000;
        }
        static int pressureMessage(String p,boolean partial){return -1;}
        static void readStreamValues(int[] values){}
        static long pump(){return 4000;}
        static int seal(android.content.Context c,java.io.File f,int layout,int rate,long total,long frames,
                        boolean failed,String pressure,boolean route,boolean stop,int reason){
            if(token!=0||frames!=4000||layout!=3||rate!=48000||notes.notice==null)throw new AssertionError();
            completed++;
            return reason==0?100:reason;
        }
    """,
})


class ServiceTest(unittest.TestCase):
    def test_dry_continuation(self):
        source = TESTS.parent / "app/src/main/java/org/openstudio/recorder"
        with tempfile.TemporaryDirectory(prefix="studio-service-") as temp:
            folder = Path(temp)
            for name, body in API.items():
                package, short = name.split()[0].rsplit(".", 1)
                path = folder / package / (short + ".java")
                path.parent.mkdir(exist_ok=True)
                path.write_text(f"package {package};\npublic class {name[len(package)+1:]} {{\n{body}\n}}\n")
            targets = ("QuickOwner", "QuickRecordingService", "CaptureRules")
            subprocess.run(["javac", "-d", temp, *folder.glob("*/*.java"),
                            *[source / f"{t}.java" for t in targets], TESTS / "QuickServiceTest.java"],
                           cwd=temp, check=True, timeout=30)
            subprocess.run(["java", "-ea", "-cp", temp, "org.openstudio.recorder.QuickServiceTest"],
                           cwd=temp, check=True, timeout=15)
