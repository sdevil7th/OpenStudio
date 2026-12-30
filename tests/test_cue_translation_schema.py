"""Offline OPUS schema regression. No trained weights or user cues required."""
import importlib.metadata
from pathlib import Path
import subprocess
import sys
import unittest


TOOLS = Path(__file__).resolve().parents[1] / "tools"


class OpusSchemaTests(unittest.TestCase):
    def test_repeated_use_and_existing_sentencepiece_registration(self):
        for package in ("protobuf", "transformers"):
            try:
                importlib.metadata.distribution(package)
            except importlib.metadata.PackageNotFoundError:
                self.skipTest("Run with the pinned speech environment")
        # Each scenario needs a fresh protobuf registry. Never clear the
        # process-wide registry of the test runner or touch an installed pack.
        check = """
import importlib.metadata
import importlib.util
import sys
sys.path.insert(0, sys.argv[1])
import cue_translation
if sys.argv[2] == 'registered':
    path = importlib.metadata.distribution('transformers').locate_file(
        'transformers/utils/sentencepiece_model_pb2_new.py')
    spec = importlib.util.spec_from_file_location('external_sentencepiece', path)
    external = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(external)
    assert cue_translation._opus_model_proto() is external.ModelProto
first = cue_translation._opus_model_proto()
model = first()
model.pieces.add(piece='testing', score=1)
model.normalizer_spec.precompiled_charsmap = b'normalizer'
for _ in range(2):
    again = cue_translation._opus_model_proto()
    assert again is first
    assert again.FromString(model.SerializeToString()) == model
    assert not again().pieces
"""
        for state in ("fresh", "registered"):
            with self.subTest(state=state):
                subprocess.run([sys.executable, "-I", "-B", "-c", check, str(TOOLS), state],
                               check=True, timeout=30)
