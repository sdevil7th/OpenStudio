"""Explicit offline acceptance on saved Spanish and German FLEURS recordings.

Run with the installed local speech Python. Supply the FLEURS dev WAVs named
below from google/fleurs revision 70bb2e84b976b7e960aa89f1c648e09c59f894dd.
Dataset by Google, CC BY 4.0. Test data stays outside the app package.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile

spec = importlib.util.spec_from_file_location("dialogue_alignment", Path(__file__).with_name("dialogue_alignment.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

CASES = [
    ("es", "es_419-1117069152014383599.wav", "76914fc9adc2c88c865182692afb59089cd681b273235c09fb5a8075f64801e8",
     "Según los expertos, la explosión que generó la colisión fue masiva.", "expertos", "autores"),
    ("de", "de_de-10620521323866707798.wav", "166c8c962cda453ca5eca2fcd4b62a2af2ea150ee710a1ee36c63eb7ef2cc2bd",
     "Seine Allmacht beherrschte jeden, vom König bis zum einfachen Bürger.", "jeden", "keinen"),
]


def qualify(root, fixtures, output):
    import numpy as np
    import soundfile as sf
    import torch
    torch.set_num_threads(3)
    engine = worker.load_model(root, "es")
    reports = []
    with tempfile.TemporaryDirectory() as temp:
        for language, filename, digest, script, old, new in CASES:
            path = (fixtures / filename).resolve(strict=True)
            assert hashlib.sha256(path.read_bytes()).hexdigest() == digest, "Fixture mismatch"
            samples, rate = sf.read(path, dtype="float32")
            request = dict(filePath=str(path), offset=0, duration=len(samples)/rate, language=language,
                           text=script, expectedSha256=digest)
            response = worker.align(root, request, engine)
            words = response["words"]
            assert response["language"] == language and response["modelRevision"] == worker.MULTILINGUAL_REVISION
            assert [row["word"] for row in words] == [w.group() for w in worker.words_in(script, language)]
            assert all(0 <= row["at"] < response["duration"] for row in words)
            assert all(a["at"] < b["at"] for a,b in zip(words,words[1:]))
            negative = {}
            for label, patch in [("one changed word", {"text":script.replace(old,new)}),
                                 ("wrong language", {"language":"es" if language=="de" else "de","text":"Hotel."}),
                                 ("wrong writing system", {"text":"同じ言葉"}),("other file", {"expectedSha256":"0"*64})]:
                try:
                    worker.align(root, dict(request, **patch), engine)
                except worker.ProtocolError as error:
                    negative[label] = str(error)
                else:
                    raise AssertionError(label+" accepted")
            padded_path = Path(temp) / filename
            pad = int(rate*.6)
            padding = [(pad,0)] + [(0,0)]*(samples.ndim-1)
            sf.write(padded_path,np.pad(samples,padding),rate,subtype="FLOAT")
            delayed = worker.align(root,dict(request,filePath=str(padded_path),duration=(pad+len(samples))/rate,expectedSha256=""),engine)
            deltas = [b["at"]-a["at"] for a,b in zip(words,delayed["words"])]
            assert len(deltas)==len(words) and all(abs(delta-.6)<.022 for delta in deltas), "Lead-in not reflected in word starts"
            reports.append(dict(request=request,response=response,rejections=negative,shiftSeconds=deltas))
    output.write_text(json.dumps(reports,ensure_ascii=False,indent=2),encoding="utf-8")
    print("Validated two human recordings, eight refusals and both controlled onset shifts.")


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root",required=True,type=Path)
    parser.add_argument("--fixtures",required=True,type=Path)
    parser.add_argument("--output",required=True,type=Path)
    args=parser.parse_args()
    qualify(args.root,args.fixtures,args.output)
