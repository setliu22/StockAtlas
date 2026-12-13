const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenizer } = require('../neural/embed.js');
const vectors = require('../neural/vectors.js');
const data = require('../data.json');
const records = require('../neural/index.json');
const queries = require('../benchmark/query-vectors.json');
const AtlasEngine = require('../engine.js');

test('WordPiece normalizes, splits, replaces unknown words and reserves the final separator', () => {
  const encode = tokenizer('[UNK]\n[CLS]\n[SEP]\nheat\n##ing\n,\ngrid');
  assert.deepEqual(encode('HÉATING, grid test'), [1, 3, 4, 5, 6, 0, 2]);
  const ids = encode('heat '.repeat(800));
  assert.equal(ids.length, 512);
  assert.equal(ids.at(-1), 2);
});
test('precomputed activity vectors cover the corpus, and stale activity wording disables the index', () => {
  const index = vectors.index(data, records);
  assert.equal(index.companies.size, data.length);
  for (const r of records) {
    assert.equal(r.vector.length, 384);
    assert.ok(Math.abs(Math.hypot(...r.vector) - 1) < 1e-5);
  }
  const changed = structuredClone(data);
  changed[0].activities[0].quote += ' amended';
  assert.equal(vectors.index(changed, records), null);
  assert.equal(vectors.index(data, null), null);
});
test('dense scores select one real activity per eligible issuer', () => {
  const index = vectors.index(data, records);
  const ranked = index.rank(queries['liquid cooling']);
  assert.equal(new Set(ranked.map((r) => r.ticker)).size, data.length);
  assert.ok(['MOD', 'SMCI'].includes(ranked[0].ticker));
  for (const [i, r] of ranked.entries()) {
    assert.ok(data.find((c) => c.ticker === r.ticker).activities.includes(r.activity));
    if (i) assert.ok(r.score <= ranked[i - 1].score);
  }
  const source = data[0].activities[1];
  const same = index.similar(source, [data[0]]);
  assert.equal(same[0].activity, source);
  assert.ok(Math.abs(same[0].score - 1) < 1e-6);
});
test('fusion favors agreement and gives no phantom rank to missing entries', () => {
  assert.deepEqual(vectors.fuse(['A', 'B'], ['C', 'B']), ['B', 'A', 'C']);
  assert.deepEqual(vectors.fuse([], ['C', 'B']), ['C', 'B']);
});
test('neural projection is finite, deterministic and distinct from TF-IDF', () => {
  const index = vectors.index(data, records);
  const points = AtlasEngine(data, index.companies).map();
  assert.deepEqual(points, AtlasEngine(data, index.companies).map());
  assert.notDeepEqual(points, AtlasEngine(data).map());
  assert.ok(
    Object.values(points)
      .flat()
      .every((v) => v >= 0 && v <= 1),
  );
});
