package org.openstudio.recorder;

import android.app.ActivityManager;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.security.MessageDigest;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Optional pinned local Turbo weights. No checkpoint can select a program,
 * adapter, command argument, environment, filesystem path or remote origin. */
final class AcePack {
    static final String[] NAMES = {
        "vae-BF16.gguf",
        "Qwen3-Embedding-0.6B-Q8_0.gguf",
        "acestep-v15-turbo-Q4_K_M.gguf",
    };
    private static final long[] LENGTHS = {337420928, 784144960, 1445710272};
    private static final String[] HASHES = {
        "0599862ac5d15cd308e1d2e368373aea6c02e25ebd1737ad4a4562a0901b0ef8",
        "972f23255e46adfe744a0eb9a0039f3c63988f65753b0968d776e8b27168c321",
        "55b4d8514850f3d0f82536f37e99673aaf48df802b5ae5b153eea32a2e2daa5e",
    };
    private final Context context;
    private final File engine, models;
    AcePack(Context app) {
        context = app;
        engine = new File(app.getApplicationInfo().nativeLibraryDir, "libstudio_ace.so");
        models = new File(app.getNoBackupFilesDir(), "ace");
    }
    boolean supported() {
        return Build.VERSION.SDK_INT >= 28 && engine.isFile() && engine.canExecute();
    }
    String status() {
        if (supported() && present()) return "installed";
        if (!java.nio.file.Files.isSymbolicLink(models.toPath())) {
            for (String name:NAMES) if (new File(models,name).exists())
                return supported()?"partial":"inactive";
        }
        return supported()?"missing":"unsupported";
    }
    boolean present() {
        if (java.nio.file.Files.isSymbolicLink(models.toPath())) return false;
        for (int i=0; i<NAMES.length; ++i) {
            if (new File(models, NAMES[i]).length() != LENGTHS[i]) return false;
        }
        return true;
    }

    static void check() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
    }
    // Reserve from truly available bytes. Do not request Android to reclaim
    // caches from other apps to accommodate optional music models.
    private int verify(InputStream in, FileOutputStream copy, long maximum) throws Exception {
        if (in == null) throw new IOException();
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        byte[] block = new byte[256 * 1024];
        long total = 0;
        int n;
        while ((n = in.read(block)) >= 0) {
            check();
            total += n;
            if (total > maximum) throw new IOException();
            if (copy!=null && (total-n)/(16<<20)!=total/(16<<20)
                    && models.getParentFile().getUsableSpace()<256L*1024*1024) throw new IOException();
            sha.update(block,0,n);
            if (copy != null) copy.write(block,0,n);
        }
        StringBuilder hex = new StringBuilder(64);
        for (byte b : sha.digest()) hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        for (int i=0; i<NAMES.length; ++i) {
            if (total == LENGTHS[i] && HASHES[i].contentEquals(hex)) return i;
        }
        throw new IOException();
    }

    void remove() throws IOException {
        if (java.nio.file.Files.isSymbolicLink(models.toPath())) throw new IOException();
        for (String name:NAMES) {
            File file=new File(models,name);
            if (file.exists() && !file.delete()) throw new IOException();
        }
    }

    void install(List<Uri> selected, File scratch, CancellationSignal cancel) throws Exception {
        if (!supported() || selected.size()!=3 || scratch.getUsableSpace()<3000000000L) throw new IOException();
        File[] incoming = new File[3];
        for (Uri uri : selected) {
            if (!"content".equals(uri.getScheme())) throw new IOException();
            File file = File.createTempFile("model", ".part", scratch);
            long maximum=0;
            for (int i=0;i<incoming.length;i++) if (incoming[i]==null) maximum=Math.max(maximum,LENGTHS[i]);
            ParcelFileDescriptor fd=context.getContentResolver().openFileDescriptor(uri,"r",cancel);
            if (fd==null) throw new IOException();
            try (InputStream input = new ParcelFileDescriptor.AutoCloseInputStream(fd);
                 FileOutputStream output = new FileOutputStream(file)) {
                cancel.setOnCancelListener(()->{try { input.close(); } catch (IOException ignored) {}});
                int index = verify(input,output,maximum);
                if (incoming[index]!=null) throw new IOException();
                incoming[index]=file;
            } finally { cancel.setOnCancelListener(null); }
        }
        check();
        if (java.nio.file.Files.isSymbolicLink(models.toPath()) || (!models.isDirectory() && !models.mkdir())) throw new IOException();
        // Each replacement has the one allowed digest for that slot. Never
        // publish partial files or use unverified metadata from the provider.
        for (int i=0; i<NAMES.length; ++i) {
            if (!incoming[i].renameTo(new File(models,NAMES[i]))) throw new IOException();
        }
    }

    private void checkDevice() throws IOException {
        check();
        if (Build.VERSION.SDK_INT >= 29 && context.getSystemService(PowerManager.class)
                .getCurrentThermalStatus() >= PowerManager.THERMAL_STATUS_MODERATE) {
            throw new IOException("heat");
        }
        ActivityManager.MemoryInfo mem = new ActivityManager.MemoryInfo();
        context.getSystemService(ActivityManager.class).getMemoryInfo(mem);
        if (mem.lowMemory) throw new IOException("memory");
    }

    File generate(JSONObject request, File work) throws Exception {
        checkDevice();
        if (!supported() || !present()) throw new IOException("models");
        // Registry scans only this directory. Refuse extra entries, including
        // unapproved checkpoints added outside the import path.
        File[] listing=models.listFiles();
        if (listing==null || listing.length!=NAMES.length) throw new IOException("extra");
        for (int i=0;i<NAMES.length;i++) {
            File file=new File(models,NAMES[i]);
            if (!file.isFile() || java.nio.file.Files.isSymbolicLink(file.toPath())) throw new IOException("file");
            try (InputStream input = new FileInputStream(file)) {
                if (verify(input,null,LENGTHS[i])!=i) throw new IOException("digest");
            }
        }
        int seconds=request.getInt("seconds"), bpm=request.getInt("tempo");
        int seed=request.getInt("seed");
        if (seconds<10 || seconds>60 || bpm<20 || bpm>300 || seed<0) throw new IOException();
        JSONObject spec=new JSONObject().put("caption", request.getString("text"))
                .put("lyrics","[Instrumental]").put("vocal_language","unknown")
                .put("duration",seconds).put("bpm",bpm).put("seed",seed)
                .put("inference_steps",8).put("output_format","wav16");
        File input=new File(work,"music.json");
        try (FileOutputStream stream=new FileOutputStream(input)) {
            stream.write(spec.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        checkDevice();
        ProcessBuilder builder = new ProcessBuilder(engine.getAbsolutePath(),"--models",models.getAbsolutePath(),
                "--request",input.getAbsolutePath(),"--vae-chunk","128","--vae-overlap","32");
        builder.directory(work);
        builder.environment().clear();
        builder.environment().put("TMPDIR",work.getAbsolutePath());
        builder.redirectErrorStream(true).redirectOutput(new File("/dev/null"));
        Process child=builder.start();
        try {
            child.getOutputStream().close();
            long until=android.os.SystemClock.elapsedRealtime()+15*60*1000;
            while (!child.waitFor(500,TimeUnit.MILLISECONDS)) {
                checkDevice();
                if (android.os.SystemClock.elapsedRealtime()>until) throw new IOException("timeout");
            }
            if (child.exitValue()!=0) throw new IOException("engine");
            return new File(work,"music0.wav");
        } finally {
            if (child.isAlive()) {
                child.destroyForcibly();
                boolean interrupted=false;
                while (child.isAlive()) {
                    try { child.waitFor(); }
                    catch (InterruptedException e) { interrupted=true; }
                }
                if (interrupted) Thread.currentThread().interrupt();
            }
        }
    }
}
