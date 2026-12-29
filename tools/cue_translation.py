"""Offline cue translation using explicitly installed, hash-pinned CPU models."""
import argparse
import hashlib
import importlib.metadata
import importlib.util
import json
from pathlib import Path
import platform
import shutil
import tempfile
import sys
import threading
import zipfile
import re
import urllib.request

MODEL = "Xenova/opus-mt-en-es"
REVISION = "4b002a4c7edd54a7ced58877258b87f7efd3f892"
UPSTREAM = "Helsinki-NLP/opus-mt-en-es"
UPSTREAM_REVISION = "5bc4493d463cf000c1f0b50f8d56886a392ed4ab"
FILES = (
    (MODEL, REVISION, "onnx/encoder_model_quantized.onnx", 52899742, "03434edd1147e6c49e22066e9dc5888235e99cc35a6711d1c4ea5b06455d5da9"),
    (MODEL, REVISION, "onnx/decoder_model_quantized.onnx", 59842102, "2b45074cc819f1d901e40510d7bc0781d99327d16c7eca04518c4ee0c3d6ba10"),
    (MODEL, REVISION, "tokenizer.json", 6262682, "285eb29e7155ee48851a77960797813f86a125f70d2c1a124f613f1fbd2b19c3"),
    (UPSTREAM, UPSTREAM_REVISION, "source.spm", 801636, "4dd547c24816a335e7b0b2e63376a8f1b3cbfc671eda5ab808dd44fdadaa8791"),
)


M2M_MODEL = "Xenova/m2m100_418M"
M2M_REVISION = "9c374f0b7aca709787cea97b047bfbbd1559d177"
M2M_FILES = (
    (M2M_MODEL, M2M_REVISION, "onnx/encoder_model_quantized.onnx", 287856370, "13a94e354a9140764eb81102d77d3ec6952d796e6f113c651eeb3c3443da0386"),
    (M2M_MODEL, M2M_REVISION, "onnx/decoder_model_quantized.onnx", 339181945, "6015e31c8976659aedb06058c4dadf0f400d087a3f9830f838e68f220d79bcb6"),
    (M2M_MODEL, M2M_REVISION, "tokenizer.json", 7988527, "03d9e111731c2d71f39a2c2a88499743e4c251385d07f0384b4349a23ba54363"),
    ("facebook/m2m100_418M", "55c2e61bbf05dfb8d7abccdc3fae6fc8512fd636", "sentencepiece.bpe.model", 2423393, "d8f7c76ed2a5e0822be39f0a4f95a55eb19c78f4593ce609e2edbc2aea4d380a"),
)

# Official PyPI sentencepiece 0.2.1 CPython wheels. Keep tokenizer binaries in
# the optional model directory, outside the shared Qwen environment.
TOKENIZER_WHEELS = {
    ("win32", 13): ("dd/e9/932b9eae6fd7019548321eee1ab8d5e3b3d1294df9d9a0c9ac517c7b636d", 1054669, "10ed3dab2044c47f7a2e7b4969b0c430420cdd45735d78c8f853191fa0e3148b"),
    ("darwin", 11): ("bb/88/2b41e07bd24f33dcf2f18ec3b74247aa4af3526bad8907b8727ea3caba03", 1253319, "02593eca45440ef39247cee8c47322a34bdcc1d8ae83ad28ba5a899a2cf8d79a"),
    ("darwin", 12): ("19/84/42eb3ce4796777a1b5d3699dfd4dca85113e68b637f194a6c8d786f16a04", 1253645, "d9381351182ff9888cc80e41c632e7e274b106f450de33d67a9e8f6043da6f76"),
    ("darwin", 13): ("8d/de/5a007fb53b1ab0aafc69d11a5a3dd72a289d5a3e78dcf2c3a3d9b14ffe93", 1253641, "097f3394e99456e9e4efba1737c3749d7e23563dd1588ce71a3d007f25475fff"),
    ("linux", 11): ("ef/66/fb191403ade791ad2c3c1e72fe8413e63781b08cfa3aa4c9dfc536d6e795", 1387785, "4f5a3e0d9f445ed9d66c0fec47d4b23d12cfc858b407a03c194c1b26c2ac2a63"),
    ("linux", 12): ("04/88/14f2f4a2b922d8b39be45bf63d79e6cd3a9b2f248b2fcb98a69b12af12f5", 1387881, "0cdfecef430d985f1c2bcbfff3defd1d95dae876fbd0173376012d2d7d24044b"),
    ("linux", 13): ("96/df/0cfe748ace5485be740fed9476dee7877f109da32ed0d280312c94ec259f", 1387882, "c7f0fd2f2693309e6628aeeb2e2faf6edd221134dfccac3308ca0de01f8dab47"),
}


def tokenizer_wheel():
    major, minor = sys.version_info[:2]
    abi = TOKENIZER_WHEELS.get((sys.platform, minor))
    arch = platform.machine().lower()
    targets = {"darwin": ("arm64", "macosx_11_0_arm64", f"cpython-3{minor}-darwin.so"),
               "linux": ("x86_64", "manylinux_2_27_x86_64.manylinux_2_28_x86_64", f"cpython-3{minor}-x86_64-linux-gnu.so"),
               "win32": ("amd64", "win_amd64", f"cp3{minor}-win_amd64.pyd")}
    if sys.platform == "win32" and arch == "x86_64":
        arch = "amd64"
    if not abi or major != 3 or sys.implementation.name != "cpython" or targets[sys.platform][0] != arch:
        raise ValueError("Set up a compatible local speech environment to translate with M2M100.")
    path, size, digest = abi
    _, tag, extension = targets[sys.platform]
    name = f"sentencepiece-0.2.1-cp3{minor}-cp3{minor}-{tag}.whl"
    return ("pypi", f"https://files.pythonhosted.org/packages/{path}/", name, size, digest), "_sentencepiece." + extension


def linked(path):
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def verified(file, size, digest):
    if linked(file) or not file.is_file() or file.stat().st_size != size:
        return False
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == digest


def publish_bytes(path, data):
    tmp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    staging = Path(tmp.name)
    try:
        with tmp:
            tmp.write(data)
        staging.replace(path)
    finally:
        staging.unlink(missing_ok=True)


def prepare(folder, download, provider="opus"):
    for part in (folder, *folder.parents):
        if linked(part):
            raise ValueError("Linked translation storage is unsupported.")
    files = M2M_FILES + (tokenizer_wheel()[0],) if provider == "m2m100" else FILES
    if download:
        folder.mkdir(parents=True, exist_ok=True)
    for repo, revision, name, size, digest in files:
        target = folder / Path(name).name
        if verified(target, size, digest):
            continue
        if not download:
            raise ValueError("Set up or repair the selected translation model first.")
        # The runtime lease permits one installer. Remove a cancelled partial download on retry.
        stage = target.with_suffix(".download")
        stage.unlink(missing_ok=True)
        if shutil.disk_usage(folder).free < size + 32 * 1024**2:
            raise ValueError("There is insufficient space to install this translation file.")
        try:
            url = revision + name if repo == "pypi" else f"https://huggingface.co/{repo}/resolve/{revision}/{name}"
            with urllib.request.urlopen(url, timeout=45) as response, stage.open("xb") as out:
                while chunk := response.read(1024**2):
                    if out.tell() + len(chunk) > size:
                        raise ValueError("The translation download exceeds its pinned size.")
                    out.write(chunk)
            if not verified(stage, size, digest):
                raise ValueError("The translation model checksum failed.")
            stage.replace(target)
        finally:
            stage.unlink(missing_ok=True)
    if provider == "m2m100":
        install_sentencepiece(folder, download)
    if download:
        multilingual = provider == "m2m100"
        license_file = "translation-m2m100-MIT.txt" if multilingual else "voice-clone-Apache-2.0.txt"
        notice = ("M2M100 418M by Facebook AI. Upstream facebook/m2m100_418M @ 55c2e61bbf05dfb8d7abccdc3fae6fc8512fd636."
                  if multilingual else f"OPUS-MT English to Spanish by Helsinki-NLP @ {UPSTREAM_REVISION}.")
        for name, content in (("LICENSE.txt", Path(__file__).with_name(license_file).read_bytes()),
                              ("NOTICE.txt", f"{notice}\nQuantized ONNX conversion {files[0][0]} @ {files[0][1]}.\n".encode())):
            publish_bytes(folder / name, content)


_opus_schema_lock = threading.Lock()


def _opus_model_proto():
    """Reuse the protobuf registry without retaining a tokenizer or cue."""
    from google.protobuf import descriptor_pool, message_factory

    # Executing the pinned schema twice raises a duplicate-file error. Other
    # local workers can also have registered SentencePiece before our first cue.
    with _opus_schema_lock:
        pool = descriptor_pool.Default()
        try:
            descriptor = pool.FindMessageTypeByName("sentencepiece.ModelProto")
        except KeyError:
            schema = importlib.metadata.distribution("transformers").locate_file(
                "transformers/utils/sentencepiece_model_pb2_new.py"
            )
            spec = importlib.util.spec_from_file_location("opus_sentencepiece_schema", schema)
            pb = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(pb)
            return pb.ModelProto
        return message_factory.GetMessageClass(descriptor)


def opus_tokens(folder, text):
    from tokenizers import Tokenizer, models, normalizers, pre_tokenizers

    # Marian segments with the English SentencePiece model, then maps pieces to the
    # shared bilingual vocabulary. The converted tokenizer omits the normalization table.
    source = _opus_model_proto().FromString((folder / "source.spm").read_bytes())
    tokenizer = Tokenizer(models.Unigram([(p.piece, p.score) for p in source.pieces], source.trainer_spec.unk_id))
    tokenizer.normalizer = normalizers.Precompiled(source.normalizer_spec.precompiled_charsmap)
    tokenizer.pre_tokenizer = pre_tokenizers.Metaspace()
    words = json.loads((folder / "tokenizer.json").read_text("utf8"))["model"]["vocab"]
    ids = {piece: i for i, (piece, _) in enumerate(words)}
    encoded = [ids.get(piece, ids["<unk>"]) for piece in tokenizer.encode(text.strip()).tokens] + [ids["</s>"]]
    return encoded, [ids["<pad>"]], ids["<pad>"], ids["</s>"], lambda tokens: "".join(words[i][0] for i in tokens).replace("▁", " ").strip()


def install_sentencepiece(folder, setup):
    # The upstream tokenizer includes valid pieces omitted from the pruned
    # vocabulary. Use the original SentencePiece model for exact segmentation.
    wheel_asset, extension = tokenizer_wheel()
    package = folder / "lib" / "sentencepiece"
    if any(linked(p) for p in (package, package.parent)):
        raise ValueError("Linked tokenizer storage is unsupported.")
    with zipfile.ZipFile(folder / wheel_asset[2]) as wheel:
        for name in ("__init__.py", "_version.py", extension):
            payload = wheel.read("sentencepiece/" + name)
            path = package / name
            if verified(path, len(payload), hashlib.sha256(payload).hexdigest()):
                continue
            if not setup:
                raise ValueError("Repair the multilingual tokenizer first.")
            package.mkdir(parents=True, exist_ok=True)
            publish_bytes(path, payload)
    if setup:
        publish_bytes(folder / "SentencePiece-LICENSE.txt", Path(__file__).with_name("voice-clone-Apache-2.0.txt").read_bytes())


def m2m_tokens(folder, text, source, target):
    sys.path.insert(0, str(folder / "lib"))
    try:
        from sentencepiece import SentencePieceProcessor
    finally:
        sys.path.pop(0)
    tokenizer = SentencePieceProcessor(model_file=str(folder / "sentencepiece.bpe.model"))
    vocab = json.loads((folder / "tokenizer.json").read_text("utf8"))["model"]["vocab"]
    source_id, target_id = (vocab.get(f"__{tag}__") for tag in (source, target))
    if source_id is None or target_id is None or source == target:
        raise ValueError("Choose two different languages supported by the multilingual model.")
    eos = vocab["</s>"]
    encoded = [source_id, *(vocab.get(piece, vocab["<unk>"]) for piece in tokenizer.encode_as_pieces(text)), eos]
    pieces = {i: piece for piece, i in vocab.items()}

    def decode(tokens):
        if any(i not in pieces or i <= 3 or pieces[i].startswith("__") for i in tokens):
            raise ValueError("The model returned an unknown word or language marker. Rephrase the cue or enter a translation.")
        return tokenizer.decode_pieces([pieces[i] for i in tokens])

    return encoded, [eos, target_id], vocab["<pad>"], eos, decode


def translate(folder, text, source="en", target="es", provider="opus"):
    import numpy as np
    import onnxruntime as ort

    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 600:
        raise ValueError("Choose a saved cue of up to 600 characters.")
    if not all(isinstance(tag, str) and re.fullmatch(r"[a-z]{2,3}", tag) for tag in (source, target)):
        raise ValueError("Choose an explicit source and target language.")
    if provider == "opus" and (source, target) != ("en", "es"):
        raise ValueError("The compact model translates English to Spanish.")
    encoded, output, pad, eos, decode = (m2m_tokens(folder, text.strip(), source, target)
                                         if provider == "m2m100" else opus_tokens(folder, text))
    prefix_length = len(output)
    if len(encoded) > 96:
        raise ValueError("Split this cue into shorter phrases before translating.")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1

    def session(name):
        return ort.InferenceSession(str(folder / name), options, providers=["CPUExecutionProvider"])

    inputs = np.asarray([encoded], dtype=np.int64)
    mask = np.ones_like(inputs)
    hidden, = session("encoder_model_quantized.onnx").run(["last_hidden_state"], {"input_ids": inputs, "attention_mask": mask})
    decoder = session("decoder_model_quantized.onnx")
    for _ in range(128):
        logits, = decoder.run(["logits"], {"input_ids": np.asarray([output], dtype=np.int64),
                              "encoder_attention_mask": mask, "encoder_hidden_states": hidden})
        scores = logits[0, -1]
        scores[pad] = -np.inf
        token = int(np.argmax(scores))
        if token == eos:
            translated = decode(output[prefix_length:]).strip()
            if not translated:
                raise ValueError("No translation was produced.")
            return translated
        output.append(token)
    raise ValueError("Translation did not finish within the cue limit.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--result", type=Path, required=True)
    parser.add_argument("--provider", choices=("opus", "m2m100"), default="opus")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--setup", action="store_true")
    action.add_argument("--input", type=Path)
    args = parser.parse_args()
    try:
        prepare(args.model_dir, args.setup, args.provider)
        model, revision = (M2M_MODEL, M2M_REVISION) if args.provider == "m2m100" else (MODEL, REVISION)
        reply = {"success": True, "model": model, "revision": revision}
        if args.input:
            request = json.loads(args.input.read_text("utf-8-sig"))
            source, target = request["sourceLanguage"], request["targetLanguage"]
            reply.update(sourceLanguage=source, targetLanguage=target, text=translate(args.model_dir, request["text"], source, target, args.provider))
    except Exception as error:
        reply = {"success": False, "error": str(error) if isinstance(error, ValueError) else "The local translation worker failed. Check the model setup."}
    args.result.write_text(json.dumps(reply), encoding="utf8")
    raise SystemExit(0 if reply["success"] else 1)
