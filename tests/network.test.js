const { test } = require('node:test');
const assert = require('node:assert/strict');
const { make } = require('../web/layout.js');
const { companies, ceiling } = require('../pipeline/market.json');
const reports = new Map(
  require('../pipeline/micro.json').map((r) => [r.cik, r.mentions.map((m) => m.label)]),
);

test('Full network places every issuer exactly once, including aliases and unknown caps', () => {
  const layout = make(companies, 'industry', 1.9);
  assert.equal(layout.nodes.length, companies.length);
  assert.equal(new Set(layout.nodes.map((n) => n.company.cik)).size, companies.length);
  assert.equal(
    layout.groups.reduce((s, g) => s + g.packed.length, 0),
    companies.length,
  );
  for (const [a, b] of layout.cross) {
    assert.notEqual(a.root, b.root);
    const codes = new Set(a.members.map((n) => n.company.sic).filter(Boolean));
    assert.ok(b.members.some((n) => codes.has(n.company.sic)));
  }
});
test('Filing mode preserves every extracted company-topic link without duplicating nodes', () => {
  const rows = companies
    .filter((c) => reports.has(c.cik))
    .map((c) => ({ ...c, topics: reports.get(c.cik) }));
  const result = make(rows, 'topics', 1.7);
  assert.ok(rows.length > 1000);
  assert.equal(result.nodes.length, rows.length);
  assert.equal(
    result.groups.reduce((s, g) => s + g.members.length, 0),
    rows.reduce((s, c) => s + c.topics.length, 0),
  );
  assert.ok(rows.every((c) => c.cap > 0 && c.cap < ceiling));
});
test('Fit includes company centers even for uneven sectors on tall and ultrawide screens', () => {
  for (const ratio of [0.52, 1.9, 3.5])
    for (const sector of [null, ...new Set(companies.map((c) => c.sector))]) {
      const rows = companies.filter((c) => !sector || c.sector === sector);
      const layout = make(rows, 'industry', ratio);
      assert.ok(
        layout.nodes.every((n) => n.x >= 0 && n.y >= 0 && n.x <= layout.w && n.y <= layout.h),
        String(sector) + ' ' + ratio,
      );
    }
});

test('The full graph uses one sector per industry and places distributors and footwear with peers', () => {
  const { nodes, groups } = make(companies, 'industry', 1.9);
  assert.equal(new Set(groups.map((group) => group.name)).size, groups.length);
  const byTicker = new Map(nodes.map((n) => [n.name, n]));
  for (const [ticker, peer, sector] of [
    ['WEYS', 'CROX', 'Consumer Discretionary'],
    ['WEYS', 'NKE', 'Consumer Discretionary'],
    ['FERG', 'WSO', 'Industrials'],
  ]) {
    const node = byTicker.get(ticker);
    assert.equal(node.root.name, sector);
    assert.ok(node.group === byTicker.get(peer).group);
  }
});

test('Size filters partition issuers at $300M and include missing caps with microcaps', () => {
  const market = require('../web/market.js');
  for (const cap of [null, 0, ceiling - 1, ceiling, ceiling + 1]) {
    assert.equal(market.matches({ cap }, ceiling, 'micro'), cap < ceiling);
    assert.equal(market.matches({ cap }, ceiling, 'exclude'), cap >= ceiling);
    assert.ok(market.matches({ cap }, ceiling, ''));
  }
  assert.equal(market.symbol({ ticker: 'BRK.B', exchange: 'NYSE' }), 'NYSE:BRK.B');
  assert.equal(market.symbol({ ticker: 'NVDA', exchange: 'NASDAQ' }), 'NASDAQ:NVDA');
});
