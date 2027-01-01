"""The optional ARM64 runner must not expand the ordinary app's payload."""
from pathlib import Path
import runpy
import struct
import unittest


verifier = runpy.run_path(str(Path(__file__).with_name("verify_apk.py")))
inventory = verifier["verify_inventory"]
verify_elf = verifier["verify_elf"]


class PackagingTests(unittest.TestCase):
    def test_exact_pack_and_plain_payloads(self):
        editor = {"assets/index.html", "assets/app.wasm"}
        plain = editor | {f"assets/{name}.txt" for name in verifier["NOTICES"]}
        plain.update(f"lib/{abi}/lib{lib}.so" for abi in verifier["ABIS"] for lib in verifier["LIBRARIES"])
        extra = set(verifier["ENGINES"]) | {"assets/ACE-NOTICES.txt"}
        inventory(plain, editor, False)
        inventory(plain | extra, editor, True)
        for entry in extra:
            with self.assertRaises(ValueError):
                inventory(plain | {entry}, editor, False)
            with self.assertRaises(ValueError):
                inventory(plain | (extra - {entry}), editor, True)
        for entry in ("assets/session.bin", "assets/weights.safetensors", "lib/x86/libstudio_ace.so"):
            with self.assertRaises(ValueError):
                inventory(plain | extra | {entry}, editor, True)

    def test_arm64_engine_entry_must_point_to_executable_file_bytes(self):
        image = bytearray(256)
        image[:6] = b"\x7fELF\x02\x01"
        struct.pack_into("<HHIQQ", image, 16, 3, 183, 1, 128, 64)
        struct.pack_into("<HH", image, 54, 56, 1)
        struct.pack_into("<II6Q", image, 64, 1, 5, 0, 0, 0, 256, 256, 16384)
        verify_elf(image, "fixture", engine=True)
        for offset, fmt, bad in ((16, "H", 1), (18, "H", 62), (24, "Q", 0),
                                 (24, "Q", 256), (68, "I", 4), (96, "Q", 1024)):
            with self.subTest(offset=offset, value=bad), self.assertRaises(ValueError):
                changed = image.copy()
                struct.pack_into("<" + fmt, changed, offset, bad)
                verify_elf(changed, "fixture", engine=True)
