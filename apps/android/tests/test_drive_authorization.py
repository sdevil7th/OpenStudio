"""Exercise the actual production Drive bridge using only local, deterministic callbacks."""
from pathlib import Path
import subprocess
import tempfile
import unittest


# Match the small set of Android and Identity APIs the bridge calls. The APK
# build checks actual SDK types and linkage. These doubles let us order results.
IDENTITY = "com.google.android.gms.auth.api.identity."
GMS = "com.google.android.gms.common.api."
API = {
    "android.content.Intent": "",
    "android.content.IntentSender": """
        public static class SendIntentException extends Exception {}
    """,
    "android.app.Activity": """
        public static final int RESULT_OK = -1;
        public boolean focused=true, dead=false;
        public int request;
        public boolean isFinishing() { return false; }
        public boolean isDestroyed() { return dead; }
        public boolean hasWindowFocus() { return focused; }
        public String getString(int field) { return "fixture"; }
        public void startIntentSenderForResult(android.content.IntentSender sender,int code,
            android.content.Intent intent,int a,int b,int c) throws android.content.IntentSender.SendIntentException {
            request=code;
        }
    """,
    "androidx.webkit.WebViewFeature": """
        public static final String WEB_MESSAGE_LISTENER="bridge";
        public static boolean available=true;
        public static boolean isFeatureSupported(String feature){
            return available && WEB_MESSAGE_LISTENER.equals(feature);
        }
    """,
    "androidx.webkit.JavaScriptReplyProxy": """
        public final java.util.ArrayList<String> replies=new java.util.ArrayList<>();
        public boolean detached;
        public void postMessage(String message) {
            if (detached) throw new IllegalStateException("Closed");
            replies.add(message);
        }
    """,
    "org.openstudio.recorder.R": """
        public static class string { public static final int drive_server_client=7; }
    """,
    GMS+"ApiException extends Exception": "",
    GMS+"Scope": """
        public String name;
        public Scope(String value) { name=value; }
    """,
    IDENTITY+"AuthorizationRequest": """
        public boolean recovery;
        public static AuthorizationRequest builder() { return new AuthorizationRequest(); }
        public AuthorizationRequest setRequestedScopes(java.util.List<com.google.android.gms.common.api.Scope> scopes) {
            if (scopes.size()!=1 || !scopes.get(0).name.equals("https://www.googleapis.com/auth/drive.file"))
                throw new AssertionError("Unexpected permission");
            return this;
        }
        public AuthorizationRequest requestOfflineAccess(String client, boolean recover) {
            if (!"fixture".equals(client)) throw new AssertionError("Unexpected client");
            recovery=recover;
            return this;
        }
        public AuthorizationRequest build() { return this; }
    """,
    IDENTITY+"AuthorizationResult": """
        public boolean needsDialog=true, granted=true;
        public String code="test-code";
        public boolean hasResolution() { return needsDialog; }
        public AuthorizationResult getPendingIntent() { return this; }
        public android.content.IntentSender getIntentSender() { return new android.content.IntentSender(); }
        public String getServerAuthCode() { return code; }
        public java.util.List<String> getGrantedScopes() {
            return java.util.List.of(granted?"https://www.googleapis.com/auth/drive.file":"profile");
        }
    """,
    IDENTITY+"Identity": """
        public static Identity latest;
        public static Identity getAuthorizationClient(android.app.Activity owner) { return new Identity(); }
        public static AuthorizationResult response=new AuthorizationResult();
        public AuthorizationRequest request;
        public java.util.function.Consumer<AuthorizationResult> success;
        public java.util.function.Consumer<Exception> failure;
        public Runnable cancelled;
        public Identity authorize(AuthorizationRequest r) { request=r; latest=this; return this; }
        public Identity addOnSuccessListener(java.util.function.Consumer<AuthorizationResult> c) { success=c; return this; }
        public Identity addOnFailureListener(java.util.function.Consumer<Exception> c) { failure=c; return this; }
        public Identity addOnCanceledListener(Runnable r) { cancelled=r; return this; }
        public AuthorizationResult getAuthorizationResultFromIntent(android.content.Intent data)
            throws com.google.android.gms.common.api.ApiException { return response; }
    """,
}


class AndroidDriveBridge(unittest.TestCase):
    def test_correlated_consent_and_retirement(self):
        tests = Path(__file__).resolve().parent
        source = tests.parent / "app/src/drive/java/org/openstudio/recorder/DriveAuthorization.java"
        with tempfile.TemporaryDirectory(prefix="studio-drive-") as temp:
            folder = Path(temp)
            for declaration, body in API.items():
                package, name = declaration.rsplit(".", 1)
                (folder / (name.split()[0]+".java")).write_text(
                    f"package {package}; public class {name} {{ {body} }}")
            subprocess.run(["javac", "-d", folder, *folder.glob("*.java"), source,
                            tests / "DriveAuthorizationTest.java"], check=True)
            subprocess.run(["java", "-ea", "-cp", folder,
                            "org.openstudio.recorder.DriveAuthorizationTest"], check=True)
