"""Exercise a returned instrument backup in the isolated macOS Debug engine."""
import os
from pathlib import Path
import subprocess
import sys

from native_roundtrip import ROOT, compile_probe


def verify(base):
    # A single isolated case outside the normal frontend suite. Both the
    # temporary Vitest config and offline host settings live in the new run.
    case = base / "return"
    case.mkdir()
    for name in ("home", "tmp"):
        (base / name).mkdir()
    config = base / "backup.config.mjs"
    config.write_text("""export default {test:{globals:true, environment:'node',
      include:['tools/platform/native_backup.case.ts'], testTimeout:45000}}""")
    env = dict(os.environ, HOME=str(base / "home"), CFFIXED_USER_HOME=str(base / "home"),
               TMPDIR=str(base / "tmp"), OPENSTUDIO_BACKUP_CASE=str(case))
    subprocess.run([ROOT / "frontend/node_modules/.bin/vitest", "run", "--config", config,
                    "--maxWorkers=1", "--no-file-parallelism", "--no-cache"],
                   cwd=ROOT, env=env, timeout=90, check=True)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -B tools/platform/native_backup.py NEW_QA_DIR")
    os.umask(0o077)
    output = Path(sys.argv[1]).resolve()
    output.mkdir()
    compile_probe(output)
    verify(output)
