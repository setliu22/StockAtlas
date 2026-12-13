import base64
import hashlib
import json
import os
import shutil
import subprocess
import threading
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "pipeline/vectors.npz"


def available():
    base = Path(os.environ.get("ATLAS_MODELS", ROOT / ".models"))
    if os.environ.get("ATLAS_ENCODER") == "native":
        return all((base / f).is_file() for f in ("vocab.txt", "bge.onnx"))
    required = (
        "ort/dist/ort.wasm.min.js",
        "ort/dist/ort-wasm-simd.wasm",
        "vocab.txt",
        "bge.onnx",
    )
    return shutil.which("node") and (
        (ROOT / "StockAtlas-Neural.html").is_file()
        or all((base / f).is_file() for f in required)
    )


class Encoder:
    def __init__(self):
        self.lock = threading.Lock()
        self.process = None
        self.native = None

    def _load_native(self):
        import onnxruntime as ort
        from tokenizers import BertWordPieceTokenizer

        from neural.bundle import ASSETS, prepare

        prepare(False, native=True)
        tokenizer = BertWordPieceTokenizer(str(ASSETS / "vocab.txt"))
        tokenizer.enable_truncation(max_length=512)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        session = ort.InferenceSession(
            str(ASSETS / "bge.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        return tokenizer, session

    def _native_vector(self, text, query):
        if self.native is None:
            self.native = self._load_native()
        tokenizer, session = self.native
        prefix = (
            "Represent this sentence for searching relevant passages: " if query else ""
        )
        ids = np.asarray([tokenizer.encode(prefix + text).ids], dtype=np.int64)
        inputs = dict(
            input_ids=ids,
            attention_mask=np.ones_like(ids),
            token_type_ids=np.zeros_like(ids),
        )
        cls = session.run(["last_hidden_state"], inputs)[0][0, 0]
        norm = np.linalg.norm(cls)
        if cls.shape != (384,) or not np.isfinite(norm) or not norm:
            raise RuntimeError("Invalid embedding")
        return cls / norm

    def encode(self, text, query=True):
        with self.lock:
            if os.environ.get("ATLAS_ENCODER") == "native":
                return self._native_vector(text, query)
            if self.process is None or self.process.poll() is not None:
                self.process = subprocess.Popen(
                    ["node", str(ROOT / "pipeline/encoder.cjs")],
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    text=True,
                )
            self.process.stdin.write(json.dumps(dict(text=text, query=query)) + "\n")
            self.process.stdin.flush()
            raw = self.process.stdout.readline()
            if not raw:
                raise RuntimeError("Encoder stopped")
            vector = np.frombuffer(base64.b64decode(raw), dtype="<f4")
            if vector.shape != (384,) or not np.isfinite(vector).all():
                raise ValueError("Bad embedding")
            return vector

    def close(self):
        if self.process:
            self.process.stdin.close()
            self.process.wait()
            self.process.stdout.close()


def key(text):
    return hashlib.sha256(text.encode()).hexdigest()


def load():
    if INDEX.exists():
        with np.load(INDEX, allow_pickle=False) as data:
            return dict(zip(data["keys"].tolist(), data["vectors"]))
    return {}


def generate(texts):
    cache = load()
    encoder = Encoder()
    vectors = {}
    try:
        for text in texts:
            k = key(text)
            if k not in vectors:
                vectors[k] = cache[k] if k in cache else encoder.encode(text, False)
            if len(vectors) % 250 == 0:
                print("Indexed", len(vectors), flush=True)
        tmp = INDEX.with_suffix(".tmp.npz")
        np.savez_compressed(
            tmp, keys=list(vectors), vectors=np.stack(list(vectors.values()))
        )
        tmp.replace(INDEX)
    finally:
        encoder.close()
