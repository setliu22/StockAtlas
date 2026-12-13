"""Download pinned resources on request and build an offline neural browser app."""
from pathlib import Path
import base64
import hashlib
import html
import json
import os
import subprocess
import sys
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
ASSETS = Path(os.environ.get('ATLAS_MODELS', str(ROOT/'.models')))
HF = 'https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/ea104dacec62c0de699686887e3f920caeb4f3e3/'
ORT = 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.17.3/'
resources = {
    'bge.onnx': (HF+'onnx/model_quantized.onnx','6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4'),
    'vocab.txt': (HF+'vocab.txt','07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3'),
    'ort.tgz': ('https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.17.3.tgz','030e82b5f637a4246d83597a011822353b7f7db683958c27c12f9d33643879bd'),
    'ort-license': (ORT+'LICENSE','2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c'),
    'ort-notices': (ORT+'ThirdPartyNotices.txt','4f9e2bb7b4b407d710a68168615bbc6f70e3d7cc8ba9410fb6c65d92fa71accf'),
    'bge-license': ('https://raw.githubusercontent.com/FlagOpen/FlagEmbedding/master/LICENSE','587a673933425dbc36ec61268d3b954051b2d3ef3c9b322ede357976055ffdd5')
}

def prepare(download, native=False):
    ASSETS.mkdir(parents=True, exist_ok=True)
    for name,(url,expected) in resources.items():
        if native and name.startswith('ort'):
            continue
        path=ASSETS/name
        if not path.exists() and download:
            with urllib.request.urlopen(url, timeout=120) as response:
                raw=response.read()
            if hashlib.sha256(raw).hexdigest()!=expected:
                raise ValueError('Checksum mismatch for '+name)
            path.write_bytes(raw)
        if not path.exists():
            raise SystemExit('Missing '+name+'. Supply --download to fetch model resources.')
        if hashlib.sha256(path.read_bytes()).hexdigest()!=expected:
            raise ValueError('Checksum mismatch for '+name)
    if native:
        return
    dist=ASSETS/'ort/dist'
    dist.mkdir(parents=True,exist_ok=True)
    with tarfile.open(str(ASSETS/'ort.tgz')) as archive:
        for file in ['ort.wasm.min.js','ort-wasm-simd.wasm']:
            (dist/file).write_bytes(archive.extractfile('package/dist/'+file).read())

def encode(path):
    return base64.b64encode((ASSETS/path).read_bytes()).decode('ascii')

def bundle():
    subprocess.run([sys.executable,'build.py'],cwd=str(ROOT),check=True)
    source=(ROOT/'StockAtlas.html').read_text(encoding='utf-8')
    if 'window.ATLAS_INDEX=null;' in source:
        raise SystemExit('Generate current vectors with node neural/generate.cjs first.')
    assets={
        'model':encode('bge.onnx'),
        'wasm':encode('ort/dist/ort-wasm-simd.wasm'),
        'vocab':(ASSETS/'vocab.txt').read_text(encoding='utf-8'),
        'runtime':(ASSETS/'ort/dist/ort.wasm.min.js').read_text(encoding='utf-8'),
        'worker':'\n'.join((ROOT/'neural'/file).read_text(encoding='utf-8') for file in ['embed.js','worker.js'])
    }
    block='<script type="application/json" id="modelBundle">'+json.dumps(assets).replace('<',r'\u003c')+'</script>'
    notices='<details><summary>Third-party licenses and notices</summary><pre style="white-space:pre-wrap">BGE-small-en-v1.5 (BAAI, Xenova ONNX conversion) and ONNX Runtime Web 1.17.3\n'
    for file in ['bge-license','ort-license','ort-notices']:
        notices+=html.escape((ASSETS/file).read_text(encoding='utf-8'))+'\n'
    source=source.replace('<div id="sources">',notices+'</pre></details><div id="sources">')
    source=source.replace('href="./StockAtlas.html"','href="./StockAtlas-Neural.html"')
    source=source.replace('<body>','<body>'+block,1)
    (ROOT/'StockAtlas-Neural.html').write_text(source,encoding='utf-8')

if __name__=='__main__':
    prepare('--download' in sys.argv, '--native-only' in sys.argv)
    if '--prepare-only' not in sys.argv:
        bundle()
