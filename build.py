"""Validate the research snapshot and assemble a single portable HTML file."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parent

def read(name):
    return (ROOT / name).read_text(encoding='utf-8')

def validate(records):
    if not isinstance(records, list) or not records:
        raise ValueError('Expected at least one company')
    seen = set()
    for c in records:
        for key in ('ticker', 'name', 'industry'):
            if not isinstance(c.get(key), str) or not c[key].strip():
                raise ValueError('Missing company field '+key)
        ticker = c['ticker']
        if ticker in seen or not re.fullmatch(r'[A-Z0-9][A-Z0-9.-]*', ticker):
            raise ValueError('Invalid or duplicate ticker '+ticker)
        seen.add(ticker)
        if not isinstance(c.get('activities'), list) or not c['activities']:
            raise ValueError('No activities for '+ticker)
        for a in c['activities']:
            for key in ('label','role','date','url','quote'):
                if not isinstance(a.get(key), str) or not a[key].strip():
                    raise ValueError('Missing activity field '+key+' for '+ticker)
            if not re.match(r'^https://(www\.)?sec\.gov/Archives/edgar/data/\d+/', a['url']):
                raise ValueError('Invalid EDGAR URL for '+ticker)

def build():
    records = json.loads(read('data.json'))
    validate(records)
    html = read('index.html').replace('<link rel="stylesheet" href="style.css" />',
                                     '<style>'+read('style.css')+'</style>')
    data = json.dumps(records, ensure_ascii=True).replace('<', r'\u003c')
    index_path = ROOT/'neural/index.json'
    vectors = json.loads(read('neural/index.json')) if index_path.exists() else None
    if vectors is not None:
        # Never ship records removed from a later snapshot.
        required = {a['role']+' '+a['label'].replace('-', ' ')+'. '+a['quote']
                    for company in records for a in company['activities']}
        vectors = [r for r in vectors if r['text'] in required]
        if required != {r['text'] for r in vectors}:
            print('Missing activity embeddings. Using TF-IDF until node neural/generate.cjs runs.')
            vectors = None
    index = json.dumps(vectors, ensure_ascii=True).replace('<', r'\u003c')
    for script in ['engine.js','neural/vectors.js','neural/explore.js','compare.js','app.js']:
        source = read(script)
        if script == 'app.js':
            source = 'window.ATLAS_INDEX='+index+';window.STOCKATLAS_DATA='+data+';\n'+source
        html = html.replace('<script src="'+script+'"></script>', '<script>\n'+source+'\n</script>')
    if '<link rel="stylesheet"' in html or '<script src=' in html:
        raise ValueError('Unresolved external assets in portable build')
    (ROOT/'StockAtlas.html').write_text(html.replace('href="./"', 'href="./StockAtlas.html"'), encoding='utf-8')
    print('Built {} issuers, {} records'.format(len(records), sum(len(c['activities']) for c in records)))

if __name__ == '__main__':
    build()
