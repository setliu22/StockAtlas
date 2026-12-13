// Newline-delimited requests keep one ONNX session warm for indexing and queries.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { createEncoder } = require('../neural/embed.js');
const crypto = require('node:crypto');
function resources() {
  const base = process.env.ATLAS_MODELS || path.join(__dirname, '../.models');
  if (fs.existsSync(path.join(base, 'ort/dist/ort.wasm.min.js'))) {
    const read = (file) => fs.readFileSync(path.join(base, file));
    return {
      runtime: read('ort/dist/ort.wasm.min.js').toString(),
      wasm: read('ort/dist/ort-wasm-simd.wasm').toString('base64'),
      model: read('bge.onnx').toString('base64'),
      vocab: read('vocab.txt').toString(),
    };
  }
  const bundle = fs.readFileSync(path.join(__dirname, '../StockAtlas-Neural.html'), 'utf8');
  const tag = 'id="modelBundle">';
  const start = bundle.indexOf(tag) + tag.length;
  return JSON.parse(bundle.slice(start, bundle.indexOf('</script>', start)));
}
async function main() {
  const assets = resources();
  const digests = {
    runtime: '654435ead2d823e56d5893ec53be49f6ddb7e827096561aae63501071470cf23',
    model: '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4',
    wasm: '6783fcd6647ce1b426a527c31412a9c40894552faa609e9c931b3239a3438071',
    vocab: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3',
  };
  for (const [name, hash] of Object.entries(digests)) {
    const encoding = name === 'model' || name === 'wasm' ? 'base64' : 'utf8';
    if (crypto.createHash('sha256').update(assets[name], encoding).digest('hex') !== hash)
      throw Error('Unexpected ' + name + ' checksum');
  }
  const browser = { document: { currentScript: null }, location: { href: 'http://localhost/' } };
  const runtime = new Function(
    'process',
    'window',
    'self',
    'document',
    'location',
    assets.runtime + '\nreturn ort;',
  )(undefined, browser, browser, browser.document, browser.location);
  const embed = await createEncoder(runtime, { ...assets, model: Buffer.from(assets.model, 'base64') });
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const { text, query } = JSON.parse(line);
    const v = await embed(text, query);
    console.log(Buffer.from(new Float32Array(v).buffer).toString('base64'));
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
