"""Package the app, reproducible benchmark and sources in a portable ZIP."""
import zipfile
from pathlib import Path
import build


def package(web=False):
    if not web:
        build.build()
    root = Path(__file__).resolve().parent
    files = ['README.md', 'IMPORT.md', 'EDGAR.md', '.gitignore', 'data.json', 'StockAtlas.html',
             'index.html', 'style.css', 'app.js', 'compare.js', 'engine.js', 'smoke.cjs',
             'tests/engine.test.js', 'benchmark/queries.json', 'benchmark/run.cjs',
             'benchmark/report.html', 'StockAtlas-preview.png', 'release.py', 'build.py',
             'importer.py', 'edgar.py', 'test_pipeline.py', 'test_importer.py', 'test_edgar.py']
    files.extend(['tests/neural.test.js','benchmark/query-vectors.json','neural/index.json',
                  'neural/embed.js','neural/explore.js','neural/vectors.js','neural/worker.js',
                  'neural/bundle.py','neural/browser.cjs','neural/generate.cjs','neural/README.md'])
    target = 'StockAtlas-source.zip'
    if web:
        target = 'StockAtlas-Web.zip'
        files.extend(['StockAtlas-Neural.html', 'WEB.md', 'server.py', 'requirements.txt',
                      'requirements-refresh.txt', 'test_durable.py', '.github/workflows/refresh.yml', '.github/workflows/listings.yml',
                      'requirements-render.txt', 'render.yaml', 'benchmark/relationships.py', 'test_relationships.py',
                      'benchmark/web.py', 'tests/network.test.js', 'test_web.py', 'web-smoke.cjs', '.github/workflows/test.yml'])
        for folder in ('web','pipeline'):
            files.extend(sorted(str(p.relative_to(root)) for p in (root/folder).rglob('*')
                                if p.is_file() and '__pycache__' not in p.parts and not p.name.startswith('.')))
    for name in files:
        if not (root/name).is_file():
            raise FileNotFoundError(name)
    with zipfile.ZipFile(root/target, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name in files:
            archive.write(root/name, name)


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--web',action='store_true',help='Package the web app and bundled encoder')
    package(parser.parse_args().web)
