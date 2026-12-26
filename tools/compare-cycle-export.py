"""Check the active take's actual source slice after project recall and stem export."""
import json
import sys

import numpy as np
import soundfile as sf


export, source, offset = sys.argv[1:]
rendered, rate = sf.read(export, always_2d=True)
with sf.SoundFile(source) as recording:
    recording.seek(int(offset))
    reference = recording.read(len(rendered), always_2d=True)
    if rate != recording.samplerate or rendered.shape != reference.shape or len(rendered) < 100:
        raise ValueError("Rendered source window or format changed")
    # Independent gains are permitted for the track pan law.
    gains = np.sum(reference * rendered, axis=0) / np.sum(reference * reference, axis=0)
    errors = np.max(np.abs(reference * gains - rendered), axis=0)
    print(json.dumps(dict(frames=len(rendered), gain=gains.tolist(), maxError=errors.tolist(),
                          passed=bool(min(gains) > 0.05 and max(errors) < 0.0001))))
