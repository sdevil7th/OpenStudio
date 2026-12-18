"""Offline health check and isolated macOS audio package installer.

Run with the selected venv's python3 -I -B. The host supplies an absolute
setup-cache for installs, serializes candidates and activates after a probe.
No models, model credentials, editable installs or system interpreters here.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import errno
import hashlib
from importlib import metadata
import io
import json
import os
from pathlib import Path
import platform
import re
import shutil
import site
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

SUCCESS = "OPENSTUDIO_DIFFUSERS_AUDIO_OK_V1"
VERSION = (3, 11, 15)
REVISION = "7643c4826609c47755e3da0e5b768e8070468f49"
SOURCE_DIGEST = "c5d0fe4d680db5d4c611e9af061697cdd0bd4e25e944ccc00bb68c0892b3aadb"
# Sorted relative paths and SHA-256 for the 1,033 Python files at this revision.
MODULE_DIGEST = "cbc432aabd9c227c94460c4499375db75dd51a61da09c359b41e4a0ecde37aac"
DOWNLOADER = frozenset("""
anyio certifi click filelock fsspec h11 hf_xet httpcore httpx huggingface_hub
idna packaging pyyaml tqdm typing_extensions
""".split())
CORE = {"huggingface_hub",
    "torch", "torchaudio", "accelerate", "transformers", "safetensors"
}

# CPython 3.11 macOS 14 arm64. Pinned from the verified Apple Silicon stack.
# Each line contains the PyPI filename, bytes, SHA-256, and files.pythonhosted.org
# package path without its two directory separators (PyPI JSON blake2b_256).
WHEELS = """
accelerate-1.14.0-py3-none-any.whl 389246 e94390c2863b873be18f623f9df48a0d8fe5eff13ea7f1a00092b0a7904888c6 a8db253133d7e7cb40d3af384bb2f5c0b4a2b7fdcffbc95c688cc67a20a3c103
annotated_doc-0.0.7-py3-none-any.whl 5286 6bc31bbbec6dfaaedc1676dbc11dbda96fe22a2b5c400e9ebad113fec44a9dc6 5eb19530d6bee606979d54501adcc767d958a38929827f11a524b0d93429d2ad
annotated_types-0.8.0-py3-none-any.whl 13427 f072f4d804ea359e4eaf198b1af7a8b0943881a87f31bb764f8bf219bb9419e0 99918acff4f5e50511b911bbccb72b8628a49c68ce14148cd9f6431094859a90
anyio-4.16.0-py3-none-any.whl 134521 c66ae634e0b8228396b801741beb3294326d4b6102f7bba4041c0dfb58c29026 a9167757fb84c819accc7d7e9af5291b261e4abb8627ee040f99e7d35ef2457a
certifi-2026.11.20-py3-none-any.whl 127913 7422df25243767b9877031a2248cb14d09ddac9beee846f4cef3d5c9191d488f 6d395eec3296860b94ac20bb8ed807725b88f6adfab3f343df592afd975f5f86
cffi-2.1.1-cp311-cp311-macosx_11_0_arm64.whl 184168 398aff33cee2767e3e781d2554c54bd0dff386bb437581e0d8011fde1a942ec1 cd9531b535a9f0220ae9f357de4a08d57ce89cb417653c2fd9f075f50822a388
charset_normalizer-3.5.3-cp311-cp311-macosx_10_9_universal2.whl 409498 01b35bec964b92b89bdf94adf931d2e80a15f1c7b93bf850b4430cca23f7a2a2 20f2fe2bc8a01ed1f3ede348d8afb8e416e81abe801a4ad789a8c5276d95b370
click-8.5.1-py3-none-any.whl 126163 8bb5376d2006950386f8c6427613334a2acadc5f559cb80e638d00b4df957e37 317d164b7ffc8624fe9efb4221bf9af485d5c1e41b9ae118045d2b6dc5457d8b
filelock-4.6.1-py3-none-any.whl 250431 0f1ee9110f1af1516e3261b747b6b0e37329f441130399837c305e1d1344a091 272dcbdad25dc8ade52160e1fae87031eec54e819efe1e8d2ea59e7c48428c22
fsspec-2026.9.0-py3-none-any.whl 221738 8dd6e646e99ea382bd85f97a45e6b526a442d79423a7dc673f1e2756d05fcb5f 6cc0a98505f18594f1bce828bb159cec0fcf9860562f1a2c85913409fc8f3d9e
h11-0.16.0-py3-none-any.whl 37515 63cf8bbe7522de3bf65932fda1d9c2772064ffb3dae62d55932da54b31cb6c86 044b29cac41a4d98d144bf5f6d33995617b185d14b22401f75ca86f384e87ff1
hf_xet-1.8.2-cp38-abi3-macosx_11_0_arm64.whl 3721200 64917f32e5e92494afec745d5cdaddf0cd9a3dbb7939eeb1b223c5a5e108457e 9a81e58d9a7790b05d6a8cbcc542780ebef1683595b67a7be077454693d609e8
httpcore-1.0.9-py3-none-any.whl 78784 2d400746a40668fc9dec9810239072b40b4484b640a8c38fd654a024c7a1bf55 7ef5f66802a942d491edb555dd61e3a9961140fd64c90bce1eafd741609d334d
httpx-0.29.0-py3-none-any.whl 73532 6734dcf742ced6e8018e45d3f9f7728975b6b3e1085a24f3e2c056069d858bd1 82c6dddba524648da23345e446e6413530474e19e44122dba752d34ae7c4ae57
huggingface_hub-1.30.0-py3-none-any.whl 796795 96ae0a8e99a234374a6fe43e989ebd21c04640b91ab2927e7e5773ba1131ca59 c30e3e45bbe0dd48f4e56b1d46649d342de853cd1c7e815323472ab62687f153
idna-3.22-py3-none-any.whl 70668 31a31af1332d71003834bba75d6ace36b5c68932a27e803d745d3fb0e78988e4 30a7caf58945e4b58d65a2e1600a58874c054186ed409c4ea39de423a0862dcb
importlib_metadata-10.2.0-py3-none-any.whl 34109 c7a4bf1c7479601f6b8e437cfc14f4f77028ba62a8f34ae95cd93d9774dfba51 7f610c0fae37eb561d8fddb788cbae0f227051628d70d67498a8a116c1f547d7
jinja2-3.1.6-py3-none-any.whl 134899 85ece4451f492d0c13c5dd7c13a64681a86afae63a5f347908daf103ce6d2f67 62a13d680cbfd5f4b8f15abc1d571870c5fc3e594bb582bc3b64ea099db13e56
lazy_importer-0.1.0-py3-none-any.whl 12580 bd93fab7bef18e842eea02b839410954d37889140dc64ca4d9680aec6880c739 0a287ded071d0975dcc6d5d106ffbf7b3ca420f7caa3b8a235fa604b6e37032a
markdown_it_py-4.3.0-py3-none-any.whl 96951 7aa1511a46c39138de78d9eba92ce47e63124d8003fc98b3a351909e04239efa c9315f0ac2f1a1c67423c995c731a11cd4ad05d081a2be969d74f868bdb9cc70
markupsafe-3.0.4-cp311-cp311-macosx_11_0_arm64.whl 12063 7d3391b2188d18737cb2fa147028b1096236eaa7e156446c650a489fa2cadc91 6c140b05f79b4733e264a18d08fe08fa1df7347630ff32a6cb82180d9dccec55
mdurl-0.1.2-py3-none-any.whl 9979 84008a41e51615a49fc9966191ff91509e3c40b939176e643fd50a5c2196b8f8 b33889ba8ad64ae25be8de66a6d463314cf1eb366222074cfda9ee839c56a4b4
mpmath-1.3.0-py3-none-any.whl 536198 a0b2b9fe80bbcd81a6647ff13108738cfb482d481d826cc0e02f5b35e5c88d2c 43e37d92a15f894aa0c9c4b49b8ee9ac9850d6e63b03c9c32c0367a13ae62209
networkx-3.6.1-py3-none-any.whl 2068504 d47fbf302e7d9cbbb9e2555a0d267983d2aa476bac30e90dfbe5669bd57f3762 9ec9b2622292ea83fbb4ec318f5b9ab867d0a28ab43c5717bb85b0a5f6b3b0a4
numpy-2.4.6-cp311-cp311-macosx_14_0_arm64.whl 5469159 4cfe66903cc32a9921a6733d96b19bb6abf310397581bbad89c228f5abaf0ee8 ad4040a40ee0ddf7ceb782c49af278894b686e586d65d8c1889c8b5da01a3d7d
packaging-26.4-py3-none-any.whl 140049 81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2 ba7b5504f91c9c2733f693d7759e50ede5d27119d4da7e5836c46d3b5ff81d56
pillow-13.0.0-cp311-cp311-macosx_11_0_arm64.whl 4856298 37290fbef0c73e2d51d594eb78fded7dc7170d1c3ad0a890269e6fd8c8c4e061 0bd22c12cb4fbb5d95f38d1001ff3d95fafcb830077018cba40e56a8f932dfbc
pip-26.3.1-py3-none-any.whl 1951159 5a08f47025d7d2502ca1434017098ba9ad26ab253cbfde8065aa4accc0d22afb 8158267b69da183283de67d6f1567dca30b7725f556a5a96451a096e426097e4
protobuf-7.37.0-cp310-abi3-macosx_10_9_universal2.whl 486514 707d3e47a92fa0756dba406fef964afd19b43983dbeb95fda408c9915b78cd18 53e5f82eb3a0ea14f7894eaa586320f3b62765365c2b49de1669836f2bc1f697
psutil-7.2.2-cp36-abi3-macosx_11_0_arm64.whl 129859 1a7b04c10f32cc88ab39cbf606e117fd74721c831c98a27dc04578deb0c16979 80c4f5af4c1ca8c1eeb2e92ccca14ce8effdeec651d5ab6053c589b074eda6e1
pycparser-3.12-py3-none-any.whl 62600 a076f3f489b39b43ed13563a1dafe42447445bec2e294154ec5c57fcdda4c85e b6ae315bbeee126a769cbde43cf4908acb4b40408d8bf8bbf334dd7368d8dadf
pydantic-2.14.4-py3-none-any.whl 494865 653a2ad9f6d8858529c77c72717d0ea991d6c6837fe683246b2f4b2bbfc3fadc 8a8c824a686c4ba815ddb0722f9e66272088bccd4e1ae1d2f7015375e4a4fc7f
pydantic_core-2.50.5-cp311-cp311-macosx_11_0_arm64.whl 2135436 40d5da89a632e6c6c938f93fdf54c534882d258a80f51ccfe1650cdedc12e82c e63b8b75df5dbcd09d81e536edc17d1d77767a4044fa5b90cf875c4100bb7ce7
pygments-2.21.0-py3-none-any.whl 1250147 2363c69b61c4a97c838da3b130dcd6468f4848992b21a82f2a63ec34377137d9 714617f022dd3e953bf20a04a028a21ec746d942f8d2af30fa0f124fa0e6a684
pyyaml-6.0.5-cp311-cp311-macosx_11_0_arm64.whl 181600 20923b6b33608f3d296a1ad81f123046fd7a75bdc0fd2e6f5e91919e501dff54 5d8c0024062a407e8b6f1229a07cf6f2c1a785e54858adc5ffd783a9b292d23b
regex-2026.12.10-cp311-cp311-macosx_11_0_arm64.whl 299134 f724306582b33442d8d66f3cec26d22374d970f1704fec5a70a0e92834044b73 1a77596d981d357a9a24458ac7db433f6605cb5f621e3cf4743d989baf1d5dbe
requests-2.34.2-py3-none-any.whl 73075 2a0d60c172f83ac6ab31e4554906c0f3b3588d37b5cb939b1c061f4907e278e0 a0f4c67b0b3f1b9245e8d266f0f112c500d50e5b4e83cb6f3b71b6528104182a
rich-15.0.0-py3-none-any.whl 310654 33bd4ef74232fb73fe9279a257718407f169c09b78a87ad3d296f548e27de0bb 823b64d4899d73f91ba49a8c18a8ff3f0ea8f1c1d75481760df8c68ef5235bf5
safetensors-0.8.0-cp310-abi3-macosx_11_0_arm64.whl 484562 c80201d22cbf405b80647a60ada77bba06c8fba2da2743ba1e89cdcc39a81f25 f5b1fa7c600e7dceae12e9606c7578cbc9ff1e1ed55844883ee5c92205e86226
sentencepiece-0.2.3-cp311-cp311-macosx_11_0_arm64.whl 1426225 6b94ccd8554338970e1d73959a7e3ed4d110a60dab95d459990b30a508fa0998 37fa02579970d01a0e92619967c7c2401839e3f3806fb1852d3bb8ae0e7013c2
setuptools-79.0.1-py3-none-any.whl 1256281 e147c0549f27767ba362f9da434eab9c5dc0045d5304feb602a0af001089fc51 0d6db4752b044bf94cb802d88a888dc7d288baaf77d7910b7dedda74b5ceea0c
shellingham-1.5.4-py2.py3-none-any.whl 9755 7ecfff8f2fd72616f7481040475a65b2bf8af90a56c89140852d1120324e8686 e0f90595336914c5619e5f28a1fb793285925a8cd4b432c9da0a987836c7f822
soundfile-0.14.0-py2.py3-none-macosx_11_0_arm64.whl 1103726 d828d35a059626da52f1415b5faee610aeab393319cb3fc4a9aef47b619fc14c 637adfdd6f8c748988427119f75eb860a3cedd858d1aea1fe28f39ad8559ef22
sympy-1.14.0-py3-none-any.whl 6299353 e091cc3e99d2141a0ba2847328f5479b05d94a6635cb96148ccb3f34671bd8f5 a20977d55d46fd61b4a135c444fc97158ef34a095e5681d0a6c10b75bf356191
tokenizers-0.23.3-cp310-abi3-macosx_11_0_arm64.whl 3101381 68649e97d5b43c44c031d8d848874a6eecae8f8fe40ea989aa777a5a83aca716 b27201e49f032bb346e5aaf06c10c74fe8aeec847173adbadd66eb7c53054bf2
torch-2.10.0-2-cp311-none-macosx_11_0_arm64.whl 79423467 418997cb02d0a0f1497cf6a09f63166f9f5df9f3e16c8a716ab76a72127c714f 0f8b4b61d6e13f7108f36910df9ab4b58fd389cc2520d54d81b88660804aad99
torchaudio-2.10.0-cp311-cp311-macosx_11_0_arm64.whl 736373 bcab0e39eb18da84cba1a0c87f600abb6ce97c882200cb46e841caea106f037f 5ce7401fe1d024bf9352371d854be6f339ad9928669e6bc8a5ba08e9dbce81cf
tqdm-4.70.1-py3-none-any.whl 80199 c293e525e6fef9c20e8728fd4612df02a0aa31bb5fe91ecd93e123b1b7bffa73 a703921a3d3c75785aca9ebfbfcabfbc3a1be12e2ab5265deb026d55a5a3f83e
transformers-5.16.1-py3-none-any.whl 12080592 2f2d5b98a5ad3718713653734298fa620754ed683702a635ebb587df3ed29c7e 0d4dee3728674c0bbc637bb4af88ccf0be697f92e4e90b55f5dc110c44d61b61
typer-0.29.3-py3-none-any.whl 121082 1fd37275046faecc86caa2e0e313978c10db71533fc0fe1a48f4e03a60efc23c d943a3e7ce867dc4fa852f4223ada99d29bc9ba5faf32496b63ec587cd10a0d7
typing_extensions-4.16.0-py3-none-any.whl 45571 481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8 49d3b8441a820a491ddfc024b0b0cf0393375b75ea13866d9c66727e54c2fc80
typing_inspection-0.4.5-py3-none-any.whl 14874 bc210535442b39e1bf2805e0c7a17dfd6a4ace760c84c7f7d16245d23a6b1c39 de0cea2544850a7c135e15033a5c7a8e7211136184b7ae63e2239d557c2b3019
urllib3-2.8.1-py3-none-any.whl 137362 12e17a1ecf5a4b92c85b50e43c624b039033bf0ffadb98f77cd8e53fa57b0435 2a6c4df62db7d535c9b55abf7dfc92f86f15234eb82f7f45ce9ffc2be9f70743
wheel-0.45.1-py3-none-any.whl 72494 708e7481cc80179af0e556bbf0cc00b8444c7321e2700b8d8580231d13017248 0b2c87f3254fd8ffd29e4c02732eee68a83a1d3c346ae39bc6822dcbcb697f2b
zipp-4.1.2-py3-none-any.whl 10581 b30cb6cd253122169c47de245ca24a86bac2a5d3802ba15bf7ba6414eb9e144d b8447bd2007260da11cccca29ba2d4c345f1287aa663db38ee7cefeabf6386a5
"""


class SetupError(Exception):
    """A bounded, credential-free reason that is safe for the setup log."""


@dataclass(frozen=True)
class Artifact:
    filename: str
    size: int
    digest: str
    url: str


def wheel_lock():
    result = {}
    for line in WHEELS.strip().splitlines():
        name, size, digest, key = line.split()
        path = f"{key[:2]}/{key[2:4]}/{key[4:]}/{name}"
        result[name.split("-", 1)[0]] = Artifact(name, int(size), digest,
                                                  "https://files.pythonhosted.org/packages/" + path)
    return result


LOCK = wheel_lock()
SOURCE = Artifact(f"diffusers-{REVISION}.zip", 14521021, SOURCE_DIGEST,
                  "https://codeload.github.com/huggingface/diffusers/zip/" + REVISION)


def check_platform(install):
    if sys.platform != "darwin" or platform.machine() != "arm64":
        raise SetupError("Audio generation requires native Apple Silicon Python.")
    if sys.implementation.name != "cpython" or not (3, 10) <= sys.version_info[:2] <= (3, 12):
        raise SetupError("Incompatible audio runtime. Use CPython 3.10 through 3.12.")
    if install and sys.version_info[:3] != VERSION:
        raise SetupError("The managed audio installer requires CPython 3.11.15.")
    if install and int(platform.mac_ver()[0].split(".")[0] or 0) < 14:
        raise SetupError("Installing the managed audio runtime requires macOS 14 or later.")


def check_venv():
    prefix = Path(sys.prefix)
    exe = Path(sys.executable)
    cfg = prefix / "pyvenv.cfg"
    if (not sys.flags.isolated or site.ENABLE_USER_SITE or prefix.resolve() == Path(sys.base_prefix).resolve()
            or exe.parent.resolve() != (prefix / "bin").resolve() or not exe.is_file()
            or not cfg.is_file() or cfg.is_symlink()
            or not re.search(r"(?im)^include-system-site-packages\s*=\s*false\s*$", cfg.read_text(encoding="utf8"))):
        raise SetupError("Audio setup requires an isolated virtual environment with system packages disabled.")
    try:
        import pip
        ssl.create_default_context()
        if not Path(pip.__file__).resolve().is_relative_to(prefix.resolve()):
            raise SetupError("The audio runtime needs its own pip installation.")
    except (ImportError, OSError) as exc:
        raise SetupError("The audio runtime needs a working SSL library and pip.") from exc


def cache_dir(prefix, base, cache):
    # Accept only the host's unpublished venv and its sibling standalone base.
    slot = prefix.parent
    root = slot.parent
    if (not cache.is_absolute() or cache.name != "setup-cache" or cache.parent.resolve() != root.resolve()
            or not re.fullmatch(r"env-[0-9a-f]{32}", slot.name) or prefix.name != "venv"
            or base.resolve() != (slot / "python").resolve()
            or any(path.is_symlink() for path in (slot, prefix, slot / "python", cache))):
        raise SetupError("Refusing to install outside a managed audio runtime candidate.")
    dest = cache / "python-packages-v1"
    if dest.is_symlink():
        raise SetupError("The audio package cache cannot be a symbolic link.")
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    return dest


def report(stage, completed=0, total=0, cached=0):
    record = dict(stage=stage, bytesDownloaded=completed, bytesTotal=total, bytesCached=cached)
    print("OPENSTUDIO_SETUP_PROGRESS " + json.dumps(record), file=sys.stderr, flush=True)


def valid(file, artifact):
    if file.is_symlink() or not file.is_file() or file.stat().st_size != artifact.size:
        return False
    digest = hashlib.sha256()
    with file.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest() == artifact.digest


def fetch_once(artifact, file, context, progress):
    # A partial response never becomes an installable cache entry.
    partial = file.with_name(file.name + ".part")
    try:
        partial.unlink(missing_ok=True)
        with urllib.request.urlopen(artifact.url, timeout=35, context=context) as source, partial.open("xb") as out:
            if source.status != 200 or source.geturl() != artifact.url:
                raise SetupError(f"Unexpected package response for {artifact.filename}.")
            count = 0
            last = time.monotonic()
            while chunk := source.read(256 * 1024):
                count += len(chunk)
                if count > artifact.size:
                    raise SetupError(f"Incorrect download size for {artifact.filename}.")
                out.write(chunk)
                if time.monotonic() - last >= 0.5:
                    progress(count)
                    last = time.monotonic()
        if not valid(partial, artifact):
            raise SetupError(f"Package verification failed for {artifact.filename}. Retry setup.")
        os.replace(partial, file)
    finally:
        partial.unlink(missing_ok=True)


def fetch(artifact, file, context, progress):
    # A clean install needs dozens of HTTPS requests. Retry only transient
    # transport errors, never a hash mismatch or a permanent HTTP rejection.
    for attempt in range(3):
        try:
            return fetch_once(artifact, file, context, progress)
        except urllib.error.HTTPError as exc:
            if attempt == 2 or exc.code not in (408, 429, 500, 502, 503, 504):
                raise SetupError(f"Package download failed for {artifact.filename} (HTTP {exc.code}). Retry setup.") from exc
        except (urllib.error.URLError, TimeoutError, ConnectionError, ssl.SSLError) as exc:
            if attempt == 2 or isinstance(getattr(exc, "reason", exc), ssl.SSLCertVerificationError):
                raise SetupError(f"Cannot download {artifact.filename}. Check the connection and retry setup.") from exc
        time.sleep(2 ** attempt)


def prepare(cache, artifacts):
    # The standalone interpreter may not know the system CA directory.
    from pip._vendor import certifi
    context = ssl.create_default_context(cafile=certifi.where())
    total = sum(a.size for a in artifacts)
    completed = cached = 0
    for artifact in artifacts:
        file = cache / artifact.filename
        if valid(file, artifact):
            cached += artifact.size
        else:
            stage = "Downloading " + artifact.filename.split("-")[0] + " for audio generation"
            report(stage, completed, total, cached)
            fetch(artifact, file, context, lambda n: report(stage, completed + n, total, cached))
        completed += artifact.size
    report("Verified audio runtime packages", total, total, cached)


def run_pip(operation, *args):
    command = [sys.executable, "-I", "-B", "-m", "pip", "--isolated", "--disable-pip-version-check",
               "--no-input", "--no-cache-dir", "--require-virtualenv", *args]
    try:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, timeout=900, check=False)
    except subprocess.TimeoutExpired as exc:
        raise SetupError(f"{operation} timed out. Retry setup.") from exc
    if result.returncode:
        # Never forward pip's paths, URLs, environment or arbitrary diagnostics.
        output = result.stdout.lower()
        if b"no space left" in output:
            raise SetupError("Insufficient free space for the audio runtime.")
        if b"not a supported wheel" in output:
            raise SetupError("Incompatible package for this Mac. Check the OS and processor architecture.")
        raise SetupError(f"{operation} failed (pip exit {result.returncode}). Repair the audio runtime.")


def install(cache, downloader):
    packages = {k: v for k, v in LOCK.items() if not downloader or k in DOWNLOADER or k == "pip"}
    artifacts = list(packages.values()) + ([] if downloader else [SOURCE])
    if shutil.disk_usage(cache).free < (160 if downloader else 1800) * 1024**2:
        raise SetupError("Insufficient free space for the audio runtime.")
    prepare(cache, artifacts)
    report("Installing the verified audio downloader" if downloader else "Installing the verified audio packages")
    flags = ("install", "--no-index", "--no-deps", "--no-compile", "--no-build-isolation")
    pip = packages.pop("pip")
    run_pip("Installing pip", *flags, str(cache / pip.filename))
    run_pip("Installing audio packages", *flags, "--only-binary=:all:",
            *(str(cache / wheel.filename) for wheel in packages.values()))
    if not downloader:
        # Pure Python, verified upstream source. Build offline using the two
        # pinned packaging wheels already present in this candidate.
        report("Installing the pinned Diffusers revision")
        run_pip("Installing Diffusers", *flags, str(cache / SOURCE.filename))
    run_pip("Dependency validation", "check")


def check_diffusers(dist):
    # The legacy installer used the GitHub URL. New installs pass the matching
    # verified cache archive to pip. Both have a PEP 610 archive identity.
    origin = json.loads(dist.read_text("direct_url.json") or "{}")
    archive = origin.get("archive_info", {})
    sha = archive.get("hashes", {}).get("sha256") or archive.get("hash", "").removeprefix("sha256=")
    if sha != SOURCE_DIGEST:
        raise SetupError("The installed Diffusers source does not match the required revision.")
    root = dist.locate_file("diffusers")
    paths = sorted((p.relative_to(root).as_posix(), p) for p in root.rglob("*.py"))
    digest = hashlib.sha256()
    for name, file in paths:
        checksum = hashlib.sha256(file.read_bytes()).hexdigest()
        digest.update(f"{name} {checksum}\n".encode())
    if digest.hexdigest() != MODULE_DIGEST:
        raise SetupError("Installed Diffusers files are missing or changed. Repair the audio runtime.")


def check_packages(prefix):
    packages = {k: LOCK[k].filename.split("-")[1] for k in CORE}
    packages.update(diffusers="0.41.0.dev0", soundfile=None, numpy=None, sentencepiece=None, protobuf=None)
    for name, expected in packages.items():
        try:
            dist = metadata.distribution(name)
        except metadata.PackageNotFoundError as exc:
            raise SetupError(f"Missing audio dependency: {name}. Repair the audio runtime.") from exc
        if (not Path(dist.locate_file("")).resolve().is_relative_to(prefix.resolve())
                or (expected is not None and dist.version != expected)):
            raise SetupError(f"Incompatible audio dependency: {name}. Repair the audio runtime.")
        if name == "diffusers":
            check_diffusers(dist)


def probe():
    check_packages(Path(sys.prefix))
    run_pip("Audio dependency check", "check")
    try:
        import numpy as np
        import soundfile
        import torch
        import torchaudio
        import sentencepiece
        from google.protobuf import descriptor
        from huggingface_hub import hf_hub_download, snapshot_download
        from diffusers import (StableAudio3Pipeline, StableAudio3InpaintPipeline,
                               StableAudio3AudioToAudioPipeline, MiniMaxMusic3ModularPipeline)
        for pipeline in (StableAudio3Pipeline, StableAudio3InpaintPipeline,
                         StableAudio3AudioToAudioPipeline, MiniMaxMusic3ModularPipeline):
            if ".dummy_" in pipeline.__module__:
                raise SetupError(f"Audio pipeline {pipeline.__name__} is unavailable.")
        buf = io.BytesIO()
        soundfile.write(buf, torch.zeros(24).numpy(), 24000, format="WAV")
        buf.seek(0)
        audio, rate = soundfile.read(buf)
        if rate != 24000 or audio.shape != (24,) or not np.isfinite(audio).all():
            raise SetupError("The audio runtime cannot decode WAV data.")
    except Exception as exc:
        if isinstance(exc, SetupError):
            raise
        raise SetupError(f"Audio pipeline import or WAV check failed ({type(exc).__name__}). Repair the runtime.") from exc


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("action", choices=("probe", "install-downloader", "install-stack"))
    parser.add_argument("--cache", type=Path)
    args = parser.parse_args()
    installing = args.action != "probe"
    if installing != bool(args.cache):
        parser.error("--cache is required only when installing packages")
    # Both probes and package installation ignore host Python, Hub and pip
    # settings. Model account access belongs to the separate setup worker.
    for key in list(os.environ):
        if key.startswith(("PIP_", "HF_", "HUGGING", "PYTHON", "TORCH_", "TRANSFORMERS_")):
            del os.environ[key]
    os.environ.update(PIP_CONFIG_FILE=os.devnull, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                      HF_HUB_DISABLE_TELEMETRY="1", DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false")
    check_platform(installing)
    check_venv()
    cache = cache_dir(Path(sys.prefix), Path(sys.base_prefix), args.cache) if installing else None
    with tempfile.TemporaryDirectory(prefix="os-audio-", dir=cache) as work:
        os.environ.update(HOME=work, HF_HOME=work, XDG_CACHE_HOME=work, TMPDIR=work)
        if installing:
            install(cache, args.action == "install-downloader")
        else:
            probe()
    print(SUCCESS, flush=True)


if __name__ == "__main__":
    try:
        main()
    except SetupError as error:
        print(error, file=sys.stderr, flush=True)
        sys.exit(1)
    except Exception as error:
        if isinstance(error, OSError) and error.errno == errno.ENOSPC:
            reason = "Insufficient free space for the audio runtime."
        else:
            reason = f"Audio runtime verification failed ({type(error).__name__}). Retry setup."
        print(reason, file=sys.stderr, flush=True)
        sys.exit(1)
