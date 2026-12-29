"""Build the installer driver from unmodified application sources in a scratch directory."""
import os
from pathlib import Path
import shutil
import subprocess


def build(source: Path, deps: Path, target: Path):
    modules = deps / "juce-src/modules"
    objects = deps / "juce-build/tools/extras/Build/juceaide/CMakeFiles/juceaide.dir/__/__/__/modules/juce_core"
    nlohmann = deps / "neural_amp_modeler_core-src/Dependencies/nlohmann"
    tests = Path(__file__).resolve().parent
    scripts = target / "scripts"
    scripts.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(tests / "prepare_diffusers_audio.py", scripts / "prepare_diffusers_audio.py")
    shutil.copyfile(source / "tools/prepare_diffusers_audio.py", scripts / "real_prepare_diffusers_audio.py")
    for name in ("install_ai_tools.py", "stable_audio3_generate.py", "stem_acceleration.py", "ai-worker-modules.json"):
        shutil.copyfile(source / "tools" / name, scripts / name)
    for pattern in ("ai_*.py", "diffusers_audio*.py"):
        for script in (source / "tools").glob(pattern):
            shutil.copyfile(script, scripts / script.name)

    (target / "JuceHeader.h").write_text(
        '#pragma once\n#include <juce_core/juce_core.h>\n#include <juce_cryptography/juce_cryptography.h>\n'
        '#include <iostream>\nusing juce::zeromem;\n'
        'namespace ProjectInfo { constexpr auto versionString = "qualification"; }\n')
    sources = ["StemSeparator", "AITrackEngine", "AIRuntimeSession", "OwnedChildProcess",
               "RecoveryJournal", "ProjectFileStore"]
    # AITrackEngine owns this service on the candidate, but v0.1.09 predates it.
    if (source / "Source/AceMusicManager.cpp").is_file():
        sources.append("AceMusicManager")
    frameworks = ["Foundation", "IOKit", "Security", "CoreFoundation", "Cocoa", "CoreServices",
                  "SystemConfiguration", "Accelerate"]
    command = ["clang++", "-std=c++20", "-arch", "arm64", "-mmacosx-version-min=12.0", "-DNDEBUG=1",
               "-DJUCE_DISABLE_JUCE_VERSION_PRINTING=1", "-DJUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1",
               "-DJUCE_MODULE_AVAILABLE_juce_core=1", "-DJUCE_STANDALONE_APPLICATION=1", "-DJUCE_USE_CURL=0",
               "-DOPENSTUDIO_ENABLE_EXTERNAL_PYTHON_AI_FALLBACK=0", "-I.", "-I", source / "Source",
               "-I", modules, "-I", nlohmann, tests / "native.cpp",
               *(source / "Source" / (name + ".cpp") for name in sources),
               modules / "juce_cryptography/juce_cryptography.cpp", *objects.glob("juce_core*.o"),
               *(arg for framework in frameworks for arg in ("-framework", framework)), "-o", "native"]
    subprocess.run(command, check=True, cwd=target, timeout=240,
                   env=dict(os.environ, TMPDIR=str(target)))
