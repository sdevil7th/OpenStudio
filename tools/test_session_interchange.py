import importlib.util
from pathlib import Path
import shutil
import tempfile
import unittest
import wave

spec = importlib.util.spec_from_file_location("session_interchange", Path(__file__).with_name("session_interchange.py"))
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


class AAFTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.aaf2 = adapter.load_aaf()

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="openstudio-aaf-tests-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.media = self.root / "audio.wav"
        with wave.open(str(self.media), "wb") as f:
            f.setparams((1, 3, 48000, 0, "NONE", "not compressed"))
            f.writeframes(b"\x00\x08\x00" * 4800)

    def direct(self, name="external.aaf", offline=False, rate=48000):
        f = self.aaf2.open(str(self.root / name), "w")
        comp = f.create.CompositionMob("Independent fixture")
        f.content.mobs.append(comp)
        comp.usage = "Usage_TopLevel"
        slot = comp.create_sound_slot(rate)
        slot.name = "Audio"
        master = f.create.MasterMob("Source")
        f.content.mobs.append(master)
        audio_slot = master.import_audio_essence(str(self.media), edit_rate=48000, offline=offline)
        return f, comp, slot, master, audio_slot

    def read(self, filename="external.aaf"):
        return adapter.read_aaf({"filePath": str(self.root / filename), "workspace": str(self.root / "extracted")}, self.aaf2)

    def test_actual_embedded_roundtrip_without_a_sidecar(self):
        adapter.write_aaf({"output": str(self.root / "external.aaf"), "document": {"name": "Roundtrip", "sampleRate": 48000,
            "tracks": [{"name": "Mono", "clips": [{"name": "A", "filePath": str(self.media), "position": .25}]}]}}, self.aaf2)
        result = self.read()
        clip = result["tracks"][0]["clips"][0]
        self.assertEqual((clip["position"], clip["length"], clip["offset"]), (.25, .1, 0))
        with wave.open(clip["filePath"], "rb") as audio:
            self.assertEqual(audio.readframes(4800), b"\x00\x08\x00" * 4800)

    def test_rational_timeline_rate_and_source_offset_use_distinct_units(self):
        f, _, slot, master, media_slot = self.direct(rate=25)
        slot.segment.components.append(f.create.Filler("sound", 3))
        slot.segment.components.append(master.create_source_clip(media_slot.slot_id, start=240, length=2))
        f.close()
        clip = self.read()["tracks"][0]["clips"][0]
        self.assertEqual((clip["position"], clip["length"], clip["offset"]), (.12, .08, .005))

    def test_linked_pcm_and_missing_local_media_stay_relinkable(self):
        f, _, slot, master, media_slot = self.direct(offline=True)
        source_mob = media_slot.segment.mob
        locator = f.create.NetworkLocator()
        locator["URLString"].value = self.media.as_uri()
        source_mob.descriptor["Locator"].append(locator)
        slot.segment.components.append(master.create_source_clip(media_slot.slot_id, start=0, length=4800))
        f.close()
        self.assertFalse(self.read()["tracks"][0]["clips"][0]["missing"])
        self.media.rename(self.root / "moved.wav")
        self.assertTrue(self.read()["tracks"][0]["clips"][0]["missing"])

    def test_operation_tracks_are_excluded_with_a_report(self):
        f, _, slot, master, media_slot = self.direct()
        definition = f.create.OperationDef("12345678-1234-1234-1234-123456789abc", "Fixture gain")
        definition["DataDefinition"].value = f.dictionary.lookup_datadef("sound")
        definition["NumberInputs"].value = 1
        f.dictionary.register_def(definition)
        operation = f.create.OperationGroup(definition, length=4800, media_kind="sound")
        operation["InputSegments"].append(master.create_source_clip(media_slot.slot_id, length=4800))
        slot.segment.components.append(operation)
        f.close()
        result = self.read()
        self.assertFalse(result["tracks"][0]["supported"])
        self.assertEqual(result["tracks"][0]["clips"], [])
        self.assertEqual(result["issues"][0]["code"], "unsupported_audio_track")

    def test_nonzero_origins_are_not_silently_shifted(self):
        f, _, slot, master, media_slot = self.direct()
        slot.origin = 48
        slot.segment.components.append(master.create_source_clip(media_slot.slot_id, length=4800))
        f.close()
        self.assertFalse(self.read()["tracks"][0]["supported"])

    def test_picture_tracks_are_reported_separately(self):
        f, comp, slot, master, media_slot = self.direct()
        slot.segment.components.append(master.create_source_clip(media_slot.slot_id, length=4800))
        picture = comp.create_picture_slot(25)
        picture.segment.components.append(f.create.Filler("picture", 100))
        f.close()
        result = self.read()
        self.assertEqual(len(result["tracks"]), 1)
        self.assertIn("non_audio_track", [i["code"] for i in result["issues"]])

    def test_source_cycles_are_rejected(self):
        f, comp, slot, _, _ = self.direct()
        slot.segment.components.append(comp.create_source_clip(slot.slot_id, length=4800))
        f.close()
        self.assertFalse(self.read()["tracks"][0]["supported"])

    def test_vendor_integrity_rejects_modified_and_extra_sources(self):
        original = adapter.VENDOR
        copied = self.root / "vendor"
        shutil.copytree(original, copied)
        adapter.VENDOR = copied
        try:
            extra = copied / "aaf2" / "unexpected.py"
            extra.write_text("# unexpected", encoding="utf-8")
            with self.assertRaises(ValueError): adapter.load_aaf()
            extra.unlink()
            with (copied / "aaf2" / "__init__.py").open("a", encoding="utf-8") as f: f.write("\n# modified\n")
            with self.assertRaises(ValueError): adapter.load_aaf()
        finally:
            adapter.VENDOR = original

    def test_existing_output_is_never_overwritten(self):
        path = self.root / "protected.aaf"
        path.write_bytes(b"protected")
        with self.assertRaises(ValueError):
            adapter.write_aaf({"output": str(path), "document": {"sampleRate": 48000, "tracks": [{"name": "A", "clips": []}]}}, self.aaf2)
        self.assertEqual(path.read_bytes(), b"protected")

    def test_overlapping_export_lanes_are_rejected(self):
        clip = {"filePath": str(self.media), "position": 0}
        with self.assertRaises(ValueError):
            adapter.write_aaf({"output": str(self.root / "overlap.aaf"), "document": {"sampleRate": 48000,
                "tracks": [{"name": "A", "clips": [clip, clip]}]}}, self.aaf2)

    def test_network_locators_are_not_followed(self):
        f, _, slot, master, media_slot = self.direct(offline=True)
        locator = f.create.NetworkLocator()
        locator["URLString"].value = "https://example.invalid/audio.wav"
        media_slot.segment.mob.descriptor["Locator"].append(locator)
        slot.segment.components.append(master.create_source_clip(media_slot.slot_id, length=4800))
        f.close()
        self.assertFalse(self.read()["tracks"][0]["supported"])

    def test_unc_and_file_network_locators_are_rejected(self):
        for index, url in enumerate((r"\\server\share\audio.wav", "file://server/share/audio.wav", "file://localhost//server/share/audio.wav")):
            with self.subTest(url=url):
                name = "network-" + str(index) + ".aaf"
                f, _, slot, master, media_slot = self.direct(name=name, offline=True)
                locator = f.create.NetworkLocator()
                locator["URLString"].value = url
                media_slot.segment.mob.descriptor["Locator"].append(locator)
                slot.segment.components.append(master.create_source_clip(media_slot.slot_id, length=4800))
                f.close()
                self.assertFalse(self.read(name)["tracks"][0]["supported"])


if __name__ == "__main__":
    unittest.main()
