// Run the same pinned browser WASM runtime from Node 20, without native dependencies.
const fs = require('node:fs'),
  path = require('node:path');
const { createEncoder } = require('./embed.js');
const { text } = require('./vectors.js');
const base = process.env.ATLAS_MODELS || path.join(__dirname, '../.models');
const read = (file) => fs.readFileSync(path.join(base, file));
async function load() {
  const browser = { document: { currentScript: null }, location: { href: 'http://localhost/' } };
  const runtime = new Function(
    'process',
    'window',
    'self',
    'document',
    'location',
    read('ort/dist/ort.wasm.min.js').toString() + '\nreturn ort;',
  )(undefined, browser, browser, browser.document, browser.location);
  return createEncoder(runtime, {
    model: read('bge.onnx'),
    vocab: read('vocab.txt').toString(),
    wasm: read('ort/dist/ort-wasm-simd.wasm').toString('base64'),
  });
}
async function generate() {
  const embed = await load();
  const data = require('../data.json'),
    labels = require('../benchmark/queries.json');
  const out = path.join(__dirname, 'index.json');
  const existing = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out)) : [];
  const old = new Map(existing.map((r) => [r.text, r.vector]));
  const records = [];
  for (const input of new Set(data.flatMap((c) => c.activities.map(text)))) {
    records.push({ text: input, vector: old.get(input) || (await embed(input)) });
  }
  const queries = {};
  for (const [q] of labels) queries[q] = await embed(q, true);
  fs.writeFileSync(out, JSON.stringify(records));
  fs.writeFileSync(path.join(__dirname, '../benchmark/query-vectors.json'), JSON.stringify(queries));
  console.log('Indexed', records.length, 'activity texts and', labels.length, 'evaluation queries');
}
generate().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
