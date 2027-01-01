"""Private render cleanup stays separate from projects, models and other files."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import unittest


class RenderRecovery(unittest.TestCase):
    def test_scoped_recovery(self):
        src = Path(__file__).resolve().parents[1]/'app/src/main/java/org/openstudio/recorder/RenderScratch.java'
        with TemporaryDirectory() as work:
            test = Path(work)/'Test.java'
            test.write_text('''
package org.openstudio.recorder;
import java.io.File;
import java.nio.file.Files;
public class Test {
    public static void main(String[] args) throws Exception {
        File home=new File(".");
        File folder=RenderScratch.create(home);
        for (String name:new String[]{"music.json","music0.wav","speech.wav","model123456.part"})
            new File(folder,name).createNewFile();
        File other=new File(home,"render-user");
        other.mkdir();
        File take=new File(other,"music0.wav");
        take.createNewFile();
        File unrelated=RenderScratch.create(home);
        File keep=new File(unrelated,"other.wav");
        keep.createNewFile();
        Files.createSymbolicLink(new File(home,"render-"+java.util.UUID.randomUUID()).toPath(),other.toPath());
        RenderScratch.recover(home);
        if (folder.exists() || !take.exists() || !keep.exists()) throw new AssertionError();
    }
}
''')
            subprocess.run(['javac','-d',work,src,test],cwd=work,check=True)
            subprocess.run(['java','-cp',work,'org.openstudio.recorder.Test'],cwd=work,check=True)
