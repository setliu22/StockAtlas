'use strict';

var assert = require('node:assert/strict');
var test = require('node:test');
var AtlasEngine = require('../engine.js');

var companies = [
  {
    ticker: 'CLIM',
    name: 'Polar Thermal Systems',
    industry: 'Industrial equipment',
    activities: [
      {
        label: 'Liquid cooling for data centers',
        role: 'supplier',
        quote: 'Provides immersion cooling equipment for server farms.',
        url: 'https://example.test/clim',
        date: '2026-01-01',
      },
    ],
  },
  {
    ticker: 'GRID',
    name: 'North Grid Energy',
    industry: 'Electric utilities',
    activities: [
      {
        label: 'Backup power for hyperscale campuses',
        role: 'provider',
        quote: 'Builds electrical power systems and transformers.',
        url: 'https://example.test/grid',
        date: '2026-01-01',
      },
    ],
  },
  {
    ticker: 'CHIP',
    name: 'Silicon Compute',
    industry: 'Semiconductors',
    activities: [
      {
        label: 'GPU accelerators and memory chips',
        role: 'manufacturer',
        quote: 'Makes processors for AI workloads.',
        url: 'https://example.test/chip',
        date: '2026-01-01',
      },
    ],
  },
  {
    ticker: 'NET',
    name: 'Optical Network Works',
    industry: 'Communications equipment',
    activities: [
      {
        label: 'Ethernet switches and fiber interconnects',
        role: 'supplier',
        quote: 'Provides high speed networking equipment.',
        url: 'https://example.test/net',
        date: '2026-01-01',
      },
    ],
  },
  {
    ticker: 'OIL',
    name: 'Deep Basin Resources',
    industry: 'Oil and gas',
    activities: [
      {
        label: 'Crude oil extraction',
        role: 'producer',
        quote: 'Produces petroleum for transportation.',
        url: 'https://example.test/oil',
        date: '2026-01-01',
      },
    ],
  },
];

test('search ranks semantic matches using domain synonyms', function () {
  var engine = AtlasEngine(companies);
  assert.equal(engine.search('thermal management')[0], 'CLIM');
  assert.equal(engine.search('electricity')[0], 'GRID');
  assert.equal(engine.search('chips')[0], 'CHIP');
  assert.equal(engine.search('networking')[0], 'NET');
});

test('search matches roles and excludes simple negative clauses', function () {
  var engine = AtlasEngine(companies);
  assert.equal(engine.search('supplier cooling')[0], 'CLIM');
  assert.deepEqual(engine.search('cooling -oil'), ['CLIM']);
  assert.deepEqual(engine.search('power NOT oil'), ['GRID']);
  assert.deepEqual(engine.search('cooling exclude:oil'), ['CLIM']);
});

test('search supports exact ticker lookup and returns no matches for blank input', function () {
  var engine = AtlasEngine(companies);
  assert.equal(engine.search('clim')[0], 'CLIM');
  assert.deepEqual(engine.search('   '), []);
});

test('map returns deterministic normalized coordinates for every ticker', function () {
  var engine = AtlasEngine(companies);
  var first = engine.map();
  var second = engine.map();
  assert.deepEqual(
    Object.keys(first),
    companies.map(function (company) {
      return company.ticker;
    }),
  );
  Object.keys(first).forEach(function (ticker) {
    assert.equal(first[ticker].length, 2);
    first[ticker].forEach(function (coordinate) {
      assert.ok(Number.isFinite(coordinate));
      assert.ok(coordinate >= 0 && coordinate <= 1);
    });
  });
  assert.deepEqual(first, second);
  assert.ok(
    new Set(
      Object.values(first).map(function (point) {
        return point.join(',');
      }),
    ).size > 1,
  );
});

test('path finds the shortest alternating ticker/activity chain', function () {
  var engine = AtlasEngine([
    { ticker: 'A', name: 'A', activities: [{ label: 'Cooling systems' }] },
    { ticker: 'B', name: 'B', activities: [{ label: 'Cooling systems' }, { label: 'Power systems' }] },
    {
      ticker: 'C',
      name: 'C',
      activities: [{ label: 'Power systems' }, { label: 'Unrelated direct label' }],
    },
    { ticker: 'D', name: 'D', activities: [{ label: 'Unrelated direct label' }] },
    { ticker: 'X', name: 'X', activities: [{ label: 'Isolated activity' }] },
  ]);
  assert.deepEqual(engine.path('A', 'C'), ['A', 'Cooling systems', 'B', 'Power systems', 'C']);
  assert.deepEqual(engine.path('A', 'D'), [
    'A',
    'Cooling systems',
    'B',
    'Power systems',
    'C',
    'Unrelated direct label',
    'D',
  ]);
  assert.deepEqual(engine.path('A', 'X'), []);
  assert.deepEqual(engine.path('missing', 'C'), []);
  assert.deepEqual(engine.path('A', 'A'), ['A']);
});

test('empty and incomplete data are safe', function () {
  var empty = AtlasEngine();
  assert.deepEqual(empty.search('cooling'), []);
  assert.deepEqual(empty.map(), {});
  assert.deepEqual(empty.path('A', 'B'), []);

  var partial = AtlasEngine([{ ticker: 'ONLY' }, { ticker: 'ONLY', name: 'Duplicate' }, null]);
  assert.deepEqual(partial.search('only'), ['ONLY']);
  assert.deepEqual(Object.keys(partial.map()), ['ONLY']);
});

test('sample restricts activity queries and uses evidence for manufacturing roles', function () {
  const data = require('../data.json');
  const engine = AtlasEngine(data);
  assert.ok(!engine.search('data center cooling').includes('INTC'));
  assert.ok(engine.search('companies that manufacture chips').includes('INTC'));
  assert.ok(!engine.search('companies that manufacture chips').includes('NVDA'));
  assert.ok(!engine.search('companies that manufacture chips').includes('AMAT'));
  assert.ok(engine.search('semiconductor equipment suppliers').includes('LRCX'));
  assert.equal(engine.path('VRT', 'NVDA').length, 9);
  assert.ok(engine.search('electric').includes('HUBB'));
  assert.ok(engine.search('electrical').includes('HUBB'));
  assert.ok(engine.search('keep servers cold').includes('SMCI'));
  assert.deepEqual(engine.search('nuclear power plants'), []);
  assert.strictEqual(
    engine.evidence('thermal management', 'VRT'),
    data.find(function (company) {
      return company.ticker === 'VRT';
    }).activities[2],
  );
  assert.equal(engine.evidence('nuclear power plants', 'VRT'), null);
});

test('role and product must be supported by one activity', () => {
  const records = [
    {
      ticker: 'DUAL',
      name: 'Dual',
      activities: [
        { label: 'semiconductors', role: 'supplies', quote: 'Supplies semiconductors' },
        { label: 'pumps', role: 'manufactures', quote: 'Manufactures pumps' },
      ],
    },
  ];
  const engine = AtlasEngine(records);
  assert.deepEqual(engine.search('manufactures chips'), []);
  assert.deepEqual(engine.search('supplies chips'), ['DUAL']);
  assert.equal(engine.evidence('manufactures chips', 'DUAL'), null);
});

test('specific qualifiers constrain the broader concept', () => {
  const engine = AtlasEngine(require('../data.json'));
  assert.deepEqual(engine.search('liquid cooling').sort(), ['MOD', 'SMCI']);
  assert.deepEqual(engine.search('GPUs'), ['NVDA']);
  assert.equal(engine.evidence('backup power', 'VRT').label, 'backup-power');
  assert.ok(!engine.search('backup power').includes('HUBB'));
});
