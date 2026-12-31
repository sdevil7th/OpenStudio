package org.openstudio.recorder;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.media.midi.MidiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;

import static org.openstudio.recorder.CloudPolicy.ORIGIN;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.File;
import java.util.Collections;
import java.util.concurrent.atomic.AtomicReference;

/** Only the packaged editor runs here. No file:// origin, remote navigation,
 * native directory listing, or general-purpose JavaScript interface. */
public final class StudioActivity extends Activity {
    static final String TAKE = "take";
    private static final int OPEN = 1, MIC = 2, RECORDER = 4;
    private static final String TICKET = "quick-ticket";
    private String ticket;
    private final AtomicReference<QuickTransfer> pending = new AtomicReference<>();
    private WebView web;
    private final EditorBack back = new EditorBack();
    private Runnable removeBack;
    private boolean resumed, editorReady, recorderOpen;
    // WebView also keeps the screen on for media. That flag cannot identify a take.
    private boolean editorCapturing;
    private EditorExport writer;
    private DeviceRender renders;
    private DriveAuthorization drive;
    private FolderBridge folders;
    private EditorInputGuard guard;
    private UsbMidi midi;
    // Four instrument destinations and a dedicated surface return.
    private final UsbMidi[] writers = new UsbMidi[5];
    private void pauseOutputs() {
        for (UsbMidi writer : writers) if (writer != null) writer.pause();
    }
    private final EditorMicrophone microphone = new EditorMicrophone();
    private boolean foregroundEditor() {
        return resumed && editorReady && !recorderOpen && picker == null && !isDestroyed() && !isFinishing();
    }
    private boolean permitted() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }
    private ValueCallback<Uri[]> picker;
    private boolean multiAudio;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        // A second launcher start can put a new editor above Quick. Return
        // to the existing task's top activity so Stop remains accessible.
        // Leave saved-state recreation and private result delivery alone.
        Intent launch = getIntent();
        if (state == null && (launch.getFlags() & Intent.FLAG_ACTIVITY_NEW_TASK) != 0
                && Intent.ACTION_MAIN.equals(launch.getAction())
                && launch.hasCategory(Intent.CATEGORY_LAUNCHER) && !isTaskRoot()) {
            finish();
            return;
        }
        try {
            if (WebView.getCurrentWebViewPackage() == null) {
                openStandaloneRecorder();
                return;
            }
            web = new WebView(this);
        } catch (RuntimeException | LinkageError unavailable) {
            // The WebView provider may have been disabled or removed during startup.
            openStandaloneRecorder();
            return;
        }
        if (state != null && QuickTransfer.valid(state.getString(TICKET))) {
            ticket = state.getString(TICKET);
            recorderOpen = state.getBoolean("quick-open");
            if (!recorderOpen) queueTake(state.getString(TAKE));
        }
        web.setBackgroundColor(0xff121212);
        // WebView paints through its own padding on edge-to-edge Android 16.
        // Inset the parent so the entire transport stays above system controls.
        FrameLayout content = new FrameLayout(this);
        content.setFitsSystemWindows(true);
        content.addView(web);
        setContentView(content);
        PackagedStudio.configure(web);
        web.setWebViewClient(new PackagedStudio(this,pending) {
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (midi != null) midi.pause();
                pauseOutputs();
                back.retire();
                if (renders != null) renders.retire();
                editorReady = false;
                editorCapturing = false;
                view.setKeepScreenOn(false);
                microphone.stop();
                if (guard != null) guard.pause();
                super.onPageStarted(view, url, icon);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (resumed && !recorderOpen && CloudPolicy.externalLogin(target.toString(),
                        request.isForMainFrame(), request.hasGesture(), request.isRedirect(), request.getMethod())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW,target).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException | SecurityException ignored) {
                        Toast.makeText(StudioActivity.this, R.string.browser_required, Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
        });
        web.setWebChromeClient(new Chrome());
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            renders = new DeviceRender(this, () -> foregroundEditor() && !editorCapturing && !QuickOwner.busy());
            WebViewCompat.addWebMessageListener(web, "OpenStudioRender", Collections.singleton(ORIGIN),
                    (view, message, origin, main, reply) -> {
                        if (view == web && main && ORIGIN.equals(origin.toString()) && !isDestroyed()
                                && message.getType() == androidx.webkit.WebMessageCompat.TYPE_STRING)
                            renders.receive(message.getData(), reply);
                    });
            if (Build.VERSION.SDK_INT >= 29) {
                WebViewCompat.addWebMessageListener(web, "OpenStudioHeat", Collections.singleton(ORIGIN),
                        (view, message, origin, main, reply) -> {
                            if (view != web || !main || !ORIGIN.equals(origin.toString()) || !foregroundEditor()
                                    || message.getType() != androidx.webkit.WebMessageCompat.TYPE_STRING
                                    || message.getData() == null || !message.getData().matches("[0-9]{1,16}")) return;
                            try {
                                android.os.PowerManager power = getSystemService(android.os.PowerManager.class);
                                reply.postMessage(message.getData() + ":" + power.getCurrentThermalStatus());
                            } catch (RuntimeException ignored) { /* The worker times out safely. */ }
                        });
            }
            WebViewCompat.addWebMessageListener(web, "OpenStudioCloudSchedule", Collections.singleton(ORIGIN),
                    (view, message, origin, main, reply) -> {
                        if (view != web || !main || !ORIGIN.equals(origin.toString()) || isDestroyed()
                                || isFinishing() || message.getType() != androidx.webkit.WebMessageCompat.TYPE_STRING) return;
                        String status = CloudJobService.scheduleMessage(this,message.getData());
                        if (status != null) {
                            try { reply.postMessage(status); }
                            catch (IllegalStateException ignored) { /* Retired foreground WebView. */ }
                        }
                    });
            drive = new DriveAuthorization(this);
            WebViewCompat.addWebMessageListener(web, "OpenStudioGoogleDrive", Collections.singleton(ORIGIN),
                    (view, message, origin, main, reply) -> {
                        if (main && ORIGIN.equals(origin.toString()) && !isDestroyed()) {
                            drive.begin(message.getData(), reply, resumed && !recorderOpen && picker == null);
                        }
                    });
            if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_MIDI)) {
                midi = new UsbMidi(getSystemService(MidiManager.class));
                for (int index = 0; index < writers.length; index++) {
                    UsbMidi midiOut = writers[index] = new UsbMidi(getSystemService(MidiManager.class), true);
                    String bridge = "OpenStudioMidiOut" + (index == 0 ? "" : Integer.toString(index + 1));
                    WebViewCompat.addWebMessageListener(web, bridge, Collections.singleton(ORIGIN),
                        (view, message, origin, main, reply) -> {
                            if (main && ORIGIN.equals(origin.toString()) && !isDestroyed()
                                    && message.getType() == androidx.webkit.WebMessageCompat.TYPE_STRING) {
                                midiOut.receive(message.getData(), reply, resumed && editorReady && !recorderOpen
                                        && picker == null && !microphone.pending());
                            }
                        });
                }
                WebViewCompat.addWebMessageListener(web, "OpenStudioMidi", Collections.singleton(ORIGIN),
                        (view, message, origin, main, reply) -> {
                            if (main && ORIGIN.equals(origin.toString()) && !isDestroyed()
                                    && message.getType() == androidx.webkit.WebMessageCompat.TYPE_STRING) {
                                midi.receive(message.getData(), reply, resumed && editorReady && !recorderOpen
                                        && picker == null && !microphone.pending(), editorCapturing);
                            }
                        });
            }
            writer = new EditorExport(this);
            guard = new EditorInputGuard(this);
            WebViewCompat.addWebMessageListener(web, "OpenStudioInput", Collections.singleton(ORIGIN),
                    (view, message, origin, main, reply) -> {
                        if (view == web && main && ORIGIN.equals(origin.toString())
                                && message.getType() == androidx.webkit.WebMessageCompat.TYPE_STRING) {
                            guard.receive(message.getData(), reply, foregroundEditor() && !QuickOwner.busy() && !microphone.pending());
                        }
                    });
            // Require DocumentsContract.isChildDocument for every provider operation.
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                folders = new FolderBridge(this);
                WebViewCompat.addWebMessageListener(web, "OpenStudioFolder", Collections.singleton(ORIGIN),
                        (view, message, origin, main, reply) -> {
                            if (main && ORIGIN.equals(origin.toString())) folders.receive(message.getData(), reply);
                        });
            }
            WebViewCompat.addWebMessageListener(web, "OpenStudioFiles", Collections.singleton(ORIGIN),
                    (view, message, origin, main, reply) -> {
                        if (view != web || !main || !ORIGIN.equals(origin.toString()) || isDestroyed()
                                || isFinishing() || message.getType() != androidx.webkit.WebMessageCompat.TYPE_STRING) return;
                        String command = message.getData();
                        if (command == null) return;
                        if ("ready".equals(command)) {
                            editorReady = true;
                            deliverTake();
                        } else if ("capture-start".equals(command)) {
                            // Screen timeout interrupts a long Web Audio take. Never
                            // keep the display awake for an idle or paused page.
                            if (resumed && !recorderOpen && !QuickOwner.busy() && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                                    == PackageManager.PERMISSION_GRANTED) {
                                if (folders != null) folders.pause();
                                if (midi != null) midi.pause();
                                editorCapturing = true;
                                view.setKeepScreenOn(true);
                            }
                        } else if ("capture-end".equals(command)) {
                            editorCapturing = false;
                            view.setKeepScreenOn(false);
                            if (resumed && folders != null) folders.resume();
                        } else if (command.startsWith("take-done:")) {
                            QuickTransfer.acknowledge(pending, command.substring("take-done:".length()));
                        } else if (command.startsWith("take-cancel:")) {
                            QuickTransfer.acknowledge(pending, command.substring("take-cancel:".length()));
                        } else if (command.startsWith("recorder:")) {
                            String next = command.substring("recorder:".length());
                            if (foregroundEditor() && !editorCapturing && !microphone.pending() && QuickTransfer.valid(next) && !next.equals(ticket)) {
                                // Reopening Quick explicitly supersedes a failed offer. The
                                // private original remains available in the recorder.
                                ticket = next;
                                pending.set(null);
                                if (midi != null) midi.pause();
                                pauseOutputs();
                                recorderOpen = true;
                                startActivityForResult(new Intent(this, RecorderActivity.class), RECORDER);
                            }
                        } else writer.receive(command, reply);
                    });
            if (Build.VERSION.SDK_INT >= 33) removeBack = registerBack();
            web.loadUrl(ORIGIN + "/");
        } else {
            openStandaloneRecorder();
        }
    }

    @androidx.annotation.RequiresApi(33)
    private Runnable registerBack() {
        android.window.OnBackInvokedDispatcher dispatcher = getOnBackInvokedDispatcher();
        android.window.OnBackInvokedCallback callback = this::editorBack;
        dispatcher.registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
        return () -> dispatcher.unregisterOnBackInvokedCallback(callback);
    }

    // API 27–32 require Activity.onBackPressed. Modern back gestures use
    // registerBack() above. Lint cannot infer the split in this plain Activity.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() {
        editorBack();
    }

    @Override public void onUserInteraction() {
        super.onUserInteraction();
        back.retire();
    }

    private boolean packagedEditor() {
        return resumed && web != null && !recorderOpen && picker == null && !isDestroyed()
                && !isFinishing() && (ORIGIN + "/").equals(web.getUrl());
    }

    private void leaveEditor() {
        // Keep the launcher's project alive. Never push another app's task
        // to the background if we were started as a non-root Activity.
        if (isTaskRoot()) moveTaskToBack(false);
        else finishAfterTransition();
    }

    private void editorBack() {
        if (!resumed || isFinishing() || isDestroyed()) return;
        // Maintain the existing privacy boundary. Back while capturing must
        // still reach onPause, even if the audio thread/UI cannot respond.
        if (editorCapturing || microphone.pending() || !packagedEditor()) {
            leaveEditor();
            return;
        }
        EditorBack.Request request = back.begin(SystemClock.elapsedRealtime(), System.currentTimeMillis());
        if (request == null) return;
        web.evaluateJavascript(request.script, json -> {
            EditorBack.Result result = back.reply(request, SystemClock.elapsedRealtime(), json);
            if (!packagedEditor() || result == EditorBack.Result.CONSUMED) return;
            if (result == EditorBack.Result.BACKGROUND) leaveEditor();
            else Toast.makeText(this, R.string.back_wait, Toast.LENGTH_SHORT).show();
        });
    }

    private void openStandaloneRecorder() {
        Toast.makeText(this, R.string.unsupported, Toast.LENGTH_LONG).show();
        startActivity(new Intent(this, RecorderActivity.class));
        finish();
    }

    // Accept only a private activity result or our saved state. The exported
    // launcher's incoming intent must never select a local file.
    private void queueTake(String name) {
        if (!QuickTransfer.valid(ticket) || name == null || !name.matches("take-[0-9a-f-]{36}\\.wav")) return;
        if (!pending.compareAndSet(null, new QuickTransfer(ticket, new File(getNoBackupFilesDir(), name)))) return;
        deliverTake();
    }

    private void deliverTake() {
        // An activity result can arrive before resume or a recreated page's JS hook.
        QuickTransfer offer = pending.get();
        if (offer == null || !foregroundEditor()) return;
        // The event contains only a validated UUID. Repeat on ready/resume
        // until acknowledged, including WebView or Activity recreation.
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('openstudio-take',{detail:'"
                + offer.ticket + "'}))", null);
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        QuickTransfer offer = pending.get();
        if (offer != null) out.putString(TAKE, offer.file.getName());
        if (offer != null || recorderOpen) out.putString(TICKET, ticket);
        out.putBoolean("quick-open", recorderOpen);
        super.onSaveInstanceState(out);
    }

    private final class Chrome extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {
            if (!microphone.request(request,foregroundEditor() && !QuickOwner.busy(),permitted())) return;
            try { requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC); }
            catch (RuntimeException unavailable) { microphone.result(false); }
        }

        @Override public void onPermissionRequestCanceled(PermissionRequest request) {
            microphone.cancel(request);
        }

        @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picker != null) return false;
            String[] accept = params.getAcceptTypes();
            String mime = accept.length == 1 && "audio/*".equals(accept[0]) ? "audio/*" : "*/*";
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime);
            multiAudio = "audio/*".equals(mime) && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            if (multiAudio) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            try {
                startActivityForResult(intent, OPEN);
                picker = callback;
                return true;
            } catch (ActivityNotFoundException ex) {
                return false;
            }
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == MIC) {
            microphone.result(results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED);
            if (resumed) microphone.resume(foregroundEditor() && !QuickOwner.busy() && permitted());
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == DeviceRender.IMPORT && renders != null) { renders.result(result, data); return; }
        if (drive != null && drive.result(code, result, data)) return;
        if (code == RECORDER) {
            if (!recorderOpen) return;
            recorderOpen = false;
            if (result == RESULT_OK && data != null) queueTake(data.getStringExtra(TAKE));
            return;
        }
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) uri = null;
        if (code == FolderBridge.PICK && folders != null) {
            folders.destination(uri, data == null ? 0 : data.getFlags());
        } else if (code == OPEN && picker != null) {
            java.util.LinkedHashSet<Uri> selected = new java.util.LinkedHashSet<>();
            if (uri != null) selected.add(uri);
            if (multiAudio && result == RESULT_OK && data != null && data.getClipData() != null) {
                android.content.ClipData items = data.getClipData();
                // Return one beyond the session limit so the editor can explain a rejected batch.
                for (int i = 0; i < items.getItemCount() && selected.size() <= 32; i++) {
                    Uri item = items.getItemAt(i).getUri();
                    if (item != null && "content".equals(item.getScheme())) selected.add(item);
                }
            }
            ValueCallback<Uri[]> callback = picker;
            picker = null;
            multiAudio = false;
            callback.onReceiveValue(selected.isEmpty() ? null : selected.toArray(new Uri[0]));
        } else if (code == EditorExport.CREATE && writer != null) writer.destination(uri);
    }

    @Override protected void onPause() {
        resumed = false;
        if (renders != null) renders.pause();
        back.retire();
        if (midi != null) midi.pause();
        pauseOutputs();
        if (guard != null) guard.pause();
        if (folders != null) folders.pause();
        editorCapturing = false;
        if (web != null) web.setKeepScreenOn(false);
        // A foreground permission dialog also pauses the Activity. Pausing the
        // WebView here would cancel the user's first take before a decision.
        if (web != null && !microphone.pending()) web.onPause();
        super.onPause();
    }

    @Override protected void onStop() {
        // Leaving the app while the dialog is pending never arms a later take.
        if (microphone.pending()) {
            microphone.stop();
            web.onPause();
        }
        if (editorReady && !recorderOpen && !isChangingConfigurations()) CloudJobService.afterStop(this);
        super.onStop();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            resumed = true;
            microphone.resume(foregroundEditor() && !QuickOwner.busy() && permitted());
            if (renders != null) renders.resume();
            if (folders != null) folders.resume();
            deliverTake();
        }
    }

    @Override protected void onDestroy() {
        back.retire();
        if (removeBack != null) removeBack.run();
        if (picker != null) picker.onReceiveValue(null);
        microphone.stop();
        if (midi != null) midi.pause();
        pauseOutputs();
        if (guard != null) guard.pause();
        if (renders != null) renders.close();
        if (writer != null) writer.close();
        if (drive != null) drive.close();
        if (folders != null) folders.close();
        if (web != null) {
            web.setVisibility(View.GONE);
            web.destroy();
        }
        super.onDestroy();
    }
}
