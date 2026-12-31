package org.openstudio.recorder;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.UUID;

/** Access only on DeviceRender's process-wide serial worker. */
final class RenderScratch {
    private RenderScratch() {}

    static File create(File parent) throws IOException {
        File directory=new File(parent,"render-"+UUID.randomUUID());
        if (!directory.mkdir()) throw new IOException();
        return directory;
    }
    static void recover(File parent) {
        File[] abandoned=parent.listFiles((dir,name)->name.matches(
                "render-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"));
        if (abandoned==null) return;
        for (File dir:abandoned) clear(dir);
    }
    static void clear(File dir) {
        if (dir==null || Files.isSymbolicLink(dir.toPath()) || !dir.isDirectory()) return;
        File[] files=dir.listFiles();
        if (files==null) return;
        for (File file:files) {
            String name=file.getName();
            if (name.equals("music.json") || name.equals("music0.wav") || name.equals("speech.wav")
                    || name.matches("model[0-9-]+[.]part")) file.delete();
        }
        dir.delete();
    }
}
