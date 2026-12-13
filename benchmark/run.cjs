// A repeatable development check on a fixed issuer subset. No external services.
const fs = require('node:fs');
const engineFactory = require('../engine.js');
const labels = require('./queries.json');
const tickers = 'VRT MOD HUBB GNRC SMCI ANET DELL NVDA INTC MU EQIX DLR'.split(' ');
const data = require('../data.json').filter((c) => tickers.includes(c.ticker));
if (data.length !== tickers.length) throw Error('Missing benchmark companies');
const engine = engineFactory(data);
const words = (s) => s.toLowerCase().match(/[a-z0-9]+/g) || [];
const docs = data.map((c) => [
  c.ticker,
  new Set(
    words([c.name, c.industry, ...c.activities.flatMap((a) => [a.label, a.role, a.quote])].join(' ')),
  ),
]);
function baseline(query) {
  const terms = [...new Set(words(query))];
  return docs
    .map(([t, set]) => [t, terms.filter((w) => set.has(w)).length])
    .filter((r) => r[1])
    .sort((a, b) => b[1] - a[1])
    .map((r) => r[0]);
}
const dcg = (grades) => grades.slice(0, 5).reduce((s, g, i) => s + g / Math.log2(i + 2), 0);
function evaluate(ids, grades) {
  const ideal = dcg(Object.values(grades).sort((a, b) => b - a));
  return ideal ? dcg(ids.map((id) => grades[id] || 0)) / ideal : null;
}
const vectors = require('../neural/vectors.js');
const index = vectors.index(data, require('../neural/index.json'));
const queries = require('./query-vectors.json');
const methods = ['Overlap', 'BM25', 'BGE', 'Hybrid'];
const rows = labels.map(([q, g]) => {
  const lexical = engine.search(q);
  const neural = index.rank(queries[q], data).map((hit) => hit.ticker);
  const lists = [baseline(q), lexical, neural, vectors.fuse(lexical, neural)];
  return { q, lists, scores: lists.map((ids) => evaluate(ids, g)) };
});
const valid = rows.filter((r) => r.scores[0] !== null);
const means = methods.map((_, i) => valid.reduce((sum, r) => sum + r.scores[i], 0) / valid.length);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cells = (scores) =>
  scores
    .map(
      (v, i) =>
        '<div class="score m' +
        i +
        '">' +
        v.toFixed(3) +
        '<div style="width:' +
        v * 100 +
        '%"></div></div>',
    )
    .join('');
const details = (r) =>
  '<details><summary>' +
  esc(r.q) +
  '</summary>' +
  r.lists
    .map(
      (ids, i) =>
        '<small>' + methods[i] + ' · ' + esc(ids.slice(0, 5).join(', ') || 'No results') + '</small>',
    )
    .join('') +
  '</details>';
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CompanyBench · StockAtlas</title><style>
body{font:16px/1.55 system-ui,Arial,Cantarell,sans-serif;color:#192844;max-width:980px;margin:4% auto;padding:0 18px}
h1{line-height:1.2}p{max-width:780px;color:#4b5e79}
section{display:grid;grid-template-columns:2.5fr repeat(4,minmax(0,1fr));align-items:center;border-bottom:1px solid #dde4ee;gap:14px;padding:12px 0}
.score{font-variant-numeric:tabular-nums}.score div{height:6px;border-radius:3px;margin:5px 0;background:currentColor}
.m0{color:#627590}.m1{color:#304de2}.m2{color:#007668}.m3{color:#9747b5}
small{display:block;color:#52647d}summary{cursor:pointer}details{padding:6px 0}.mean{background:#f7f9fc;font-weight:bold}
@media(max-width:600px){section{font-size:12px;gap:5px;grid-template-columns:1.7fr repeat(4,minmax(0,1fr))}body{padding:0 8px}}
</style><h1>CompanyBench / Search quality</h1>
<p>We tested four ways to search the same 12 companies. A higher score means the most relevant companies appeared closer to the top. A perfect score is 1. Open a search to see the first five tickers each method returned.</p>
<section><b>Test searches</b>${methods.map((m, i) => '<b class="m' + i + '">' + m + '</b>').join('')}</section>
<section class="mean"><b>Average · ${valid.length} searches</b>${cells(means)}</section>
${valid.map((r) => '<section>' + details(r) + cells(r.scores) + '</section>').join('')}
<h2>Where no result is expected</h2><p>These two searches have no matching activity in the sample. The meaning and combined searches can still suggest companies. We left these checks out of the average.</p>
${rows
  .filter((r) => r.scores[0] === null)
  .map(details)
  .join('')}
<h2>Methods</h2><p><b>Overlap</b> counts words in common. <b>BM25</b> searches by keyword and accounts for synonyms and company roles. <b>BGE</b> uses a language model to find each company’s closest match by meaning. <b>Hybrid</b> combines the keyword and meaning rankings using reciprocal rank fusion with k = 60.</p>
<p>We score the top five results using nDCG@5. Relevance grades range from 1 for a related result to 3 for a direct match. Ungraded companies receive zero. We multiply each grade by 1/log₂(rank + 1) and divide the total by the best possible total. We used these examples during development, so the scores may differ on new searches.</p></html>`;
fs.writeFileSync(__dirname + '/report.html', html);
console.table(Object.fromEntries(methods.map((m, i) => [m, means[i].toFixed(3)])));
console.log(rows.filter((r) => r.scores[0] === null).map((r) => [r.q, r.lists.map((l) => l.length)]));
