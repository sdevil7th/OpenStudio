"""Run with the explicitly installed Whisper environment to exercise audio fixtures."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec=importlib.util.spec_from_file_location("dialogue_alignment",Path(__file__).with_name("dialogue_alignment.py"))
worker=importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class AlignmentContracts(unittest.TestCase):
    def test_coincident_times_require_an_independent_acoustic_estimate(self):
        self.assertEqual(worker.separated_boundaries([(0,0,0),(35,33,36),(68,67,64),(68,67,71),(85,87,84)]),[0,35,67,68,85])
        with self.assertRaises(worker.ProtocolError): worker.separated_boundaries([(7,7,7),(7,7,7)])
        self.assertEqual(worker.separated_boundaries([(3,2,4),(8,6,9)]),[3,8])

    def test_words_are_matched_to_saved_spelling(self):
        text="Please, don't move. We’re ready!"
        self.assertEqual(worker.normalized(worker.words_in(text)),["please","don't","move","we're","ready"])
        for invalid in ("", "cue 42", "oído", "x "*65, "x"*401, "\x00word"):
            with self.assertRaises(worker.ProtocolError): worker.words_in(invalid)

    def test_language_specific_scripts_preserve_meaningful_accents(self):
        self.assertEqual(worker.normalized(worker.words_in("¿Cuándo llegó?", "es")),["cuándo","llegó"])
        self.assertEqual(worker.normalized(worker.words_in("Der König grüßt.", "de")),["der","könig","grüßt"])
        self.assertNotEqual(worker.normalized(worker.words_in("Maße","de")), worker.normalized(worker.words_in("Masse","de")))
        for text,lang in (("Das είμαι","de"),("sí 4","es"),("König","es"),("word","fr"),("a\x00b","de")):
            with self.assertRaises(worker.ProtocolError): worker.words_in(text,lang)

    @unittest.skipUnless(importlib.util.find_spec("numpy") and importlib.util.find_spec("soundfile"), "optional local speech runtime")
    def test_reads_only_selected_source_frames_and_identifies_both_rate_and_bytes(self):
        import numpy as np
        import soundfile as sf
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"take.wav"
            rate=44100
            left=np.linspace(-.1,.1,rate,dtype="float32")
            sf.write(path,np.column_stack((left,-left)),rate,subtype="FLOAT")
            options={"filePath":str(path),"offset":.125,"duration":.5}
            samples,sr,digest,at=worker.load_interval(options)
            self.assertEqual(sr,rate);self.assertEqual(len(digest),64)
            self.assertEqual(at,5513);self.assertEqual(len(samples),22050)
            np.testing.assert_allclose(samples,left[5513:5513+22050])
            for change in ({"expectedSha256":"0"*64},{"offset":.9},{"duration":20.1},{"filePath":"relative.wav"}):
                with self.assertRaises(worker.ProtocolError):worker.load_interval(dict(options,**change))

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "optional local speech runtime")
    def test_silent_or_impulsive_audio_has_no_proposed_words(self):
        import numpy as np
        for a in [np.zeros(16000),np.concatenate(([.8],np.zeros(15999)))]:
            with self.assertRaises(worker.ProtocolError): worker.active_window(a,16000)


if __name__=="__main__":
    unittest.main()
