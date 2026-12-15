// Run with a local server and Playwright installed.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch(
    process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {},
  );
  try {
    const p = await browser.newPage({
      viewport: { width: 1366, height: 840 },
      acceptDownloads: true,
    });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on('pageerror', (err) => errors.push(err.message));
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
    });
    const click = (s) => p.locator(s).first().click();
    const see = (s) => p.locator(s).first().waitFor({ state: 'visible' });
    const action = (a) => click('[data-action="' + a + '"]');
    async function checkChart(scope, ticker, symbol) {
      const frame = p.locator(`${scope} iframe[title="${ticker} stock price chart"]`);
      await frame.waitFor();
      const url = new URL(await frame.getAttribute('src'));
      assert.equal(url.origin, 'https://www.tradingview-widget.com');
      const options = JSON.parse(decodeURIComponent(url.hash.slice(1)));
      assert.equal(options.colorTheme, 'dark');
      assert.deepEqual(options.symbols, [[symbol + '|1D']]);
      assert.ok(await frame.evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
    }
    const base = process.env.ATLAS_URL || 'http://127.0.0.1:8765';
    await p.goto(base);
    await see('#homeTitle');
    const scheme = () => p.locator('html').evaluate((el) => getComputedStyle(el).colorScheme);
    const headerColor = () =>
      p.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor);
    const homeHeader = await headerColor();
    assert.equal(await scheme(), 'dark');
    assert.equal(new URL(p.url()).searchParams.has('company'), false);
    await click('#homeExamples button');
    await see('#matches [data-hit="0"]');
    assert.equal(await p.inputValue('#q'), 'liquid cooling');
    assert.deepEqual(await p.locator('.modes button').allTextContents(), ['Companies', 'Related companies']);
    assert.equal(await p.locator('[data-trace]').count(), 0);
    await p.fill('#q', 'NVDA');
    await click('#matches [data-hit="0"]');

    await see('#detail [data-save=NVDA]');
    await checkChart('#detail', 'NVDA', 'NASDAQ:NVDA');
    const notes = p.getByLabel('Investment notes');
    const thesis = 'Check earnings growth.\nWatch customer concentration.';
    await notes.fill(thesis);
    await p.goto(base + '/?company=AMD');
    await notes.waitFor();
    assert.equal(await notes.inputValue(), '');
    await notes.fill('Review data center demand.');
    await p.goto(base + '/?company=NVDA');
    await notes.waitFor();
    assert.equal(await notes.inputValue(), thesis);
    await p.reload();
    await notes.waitFor();
    assert.equal(await notes.inputValue(), thesis);
    await notes.fill('');
    await p.reload();
    await notes.waitFor();
    assert.equal(await notes.inputValue(), '');
    await click('[data-why=AMD]');
    await see('.signals');
    await see('.pair .citation');
    await click('[data-pair=AMD]');
    await see('[data-remove=NVDA]');
    await click('[data-remove=AMD]');
    await action('close');
    await click('[data-topic="Cloud computing"]');
    await see('#modal .citation');
    await click('[data-browse]');
    await see('[data-clear=scope].tag');
    await click('nav [data-view=home]');
    await see('#homeTitle');
    assert.equal(new URL(p.url()).searchParams.has('company'), false);
    await p.fill('#q', 'NVDA');
    await click('#matches [data-hit="0"]');
    await click('[data-save=NVDA]');
    const watchNote = 'Check <growth> assumptions.\nReview margins.';
    await notes.fill(watchNote);
    await p.reload();
    await see('.bookmark.on');
    await click('[data-view=saved]');
    await see('#directory [data-company=NVDA]');
    assert.equal(await p.locator('.entry .note-summary p').textContent(), watchNote);
    assert.equal(await p.locator('.note-summary growth').count(), 0);
    assert.equal(await p.locator('.priceGrid iframe').count(), 0);
    await action('showCharts');
    await checkChart('.priceCard', 'NVDA', 'NASDAQ:NVDA');
    assert.equal(await p.locator('.priceCard .note-summary p').textContent(), watchNote);
    await see('.watch-chart-facts:has-text("Market cap")');
    await action('showList');
    await p.goto(base + '/network?company=NVDA');
    await notes.waitFor();
    assert.equal(await notes.inputValue(), watchNote);
    await notes.fill('Updated from the graph');
    await p.goto(base + '/?view=saved');
    await see('.entry .note-summary:has-text("Updated from the graph")');
    await click('#directory [data-company=NVDA]');
    assert.equal(await notes.inputValue(), 'Updated from the graph');
    await action('pick');
    await p.fill('#addPick', 'AMD');
    await action('add');
    await see('[data-remove=AMD]');
    const download = p.waitForEvent('download');
    await action('export');
    assert.equal((await download).suggestedFilename(), 'stockatlas-evidence.csv');
    await action('close');
    await action('path');
    await p.fill('#destination', 'VRT');
    await p.check('#reviewed');
    await action('find');
    await see('.step');
    assert.equal(await p.locator('.step').count(), 4);
    await action('close');
    assert.equal(await p.getByRole('button', { name: 'Trace business links' }).count(), 0);
    await p.fill('#q', 'liquid cooling');
    await click('[data-mode=indirect]');
    await see('.searchHelp:has-text("share a filing topic")');
    await click('[data-hit="0"]');
    await see('#modal .citation');
    await action('close');
    await click('#q');
    await click('[data-mode=companies]');
    await click('[data-hit="0"]');
    await see('#modal .citation');
    await action('close');
    await click('[data-view=directory]');
    const catalog = await (await p.request.get(base + '/api/catalog')).json();
    const companies = catalog.companies;
    const format = (n) => n.toLocaleString('en-US');
    const total = format(companies.length);
    const smallCap = (c) => !c.cap || c.cap < catalog.ceiling;
    const smallCompanies = companies.filter(smallCap);
    const withText = (c) => c.topics.length > 0;
    const microCount = format(smallCompanies.length);
    const microText = format(smallCompanies.filter(withText).length);
    const micro = '[data-filter=micro]',
      filings = '[data-filter=filings]';
    const count = async (text) => await see('#resultCount:has-text("' + text + '")');
    await count(total + ' companies');
    await p.check(micro);
    await count(microCount + ' of ' + total);
    await p.check(filings);
    await count(microText + ' of ' + total);
    await p.uncheck(micro);
    await count(format(companies.filter(withText).length) + ' of ' + total);
    await p.check(micro);
    await p.selectOption('#sort', 'cap');
    await count(microText + ' of ' + total);
    await click('[data-page="1"]');
    await see('.pages:has-text("31–60")');
    await action('filter');
    await p.selectOption('#sector', 'Technology');
    await action('apply');
    await see('.tag:has-text("Technology")');
    await click('[data-clear=sector]');
    await count(microText + ' of ' + total);
    await click('.listTotal [data-action=resetFilters]');
    await count(total + ' companies');
    await action('sources');
    await see('#modal a');
    await action('close');
    // Existing single-filter URLs, contextual totals and the actual intersection across pages.
    await p.goto(base + '/?company=BZAI&show=micro');
    const peers = await (await p.request.get(base + '/api/peers/BZAI')).json();
    const peerSymbols = new Set(peers.map((r) => r.ticker));
    const smallPeers = smallCompanies.filter((c) => peerSymbols.has(c.ticker));
    const coveredSymbols = new Set(peers.filter((r) => r.evidence).map((r) => r.ticker));
    const coveredSmall = smallPeers.filter((c) => coveredSymbols.has(c.ticker));
    const peerCount = (n) => count(n + ' of ' + peers.length + ' companies');
    await peerCount(smallPeers.length);
    await see('label:has-text("With SEC filing text")');
    await see('.hint:has-text("BZAI and the other company")');
    const tickers = () =>
      p.locator('.entry .company').evaluateAll((nodes) => nodes.map((n) => n.dataset.company));
    async function allPages() {
      const found = await tickers();
      while (await p.locator('.pages button:last-child:enabled').count()) {
        await click('.pages button:last-child');
        found.push(...(await tickers()));
      }
      while (await p.locator('.pages button:first-of-type:enabled').count()) {
        await click('.pages button:first-of-type');
      }
      return found;
    }
    const small = await allPages();
    await p.check(filings);
    await see('.hint:has-text("BZAI and every company shown")');
    await peerCount(coveredSmall.length);
    const both = await allPages();
    await p.reload();
    await peerCount(coveredSmall.length);
    assert.ok((await p.isChecked(micro)) && (await p.isChecked(filings)));
    await p.uncheck(micro);
    await peerCount(coveredSymbols.size);
    const covered = await allPages();
    assert.equal(both.length, coveredSmall.length);
    assert.deepEqual(
      both,
      small.filter((t) => covered.includes(t)),
    );
    await p.check(micro);
    await peerCount(coveredSmall.length);
    await action('filter');
    await p.selectOption('#sector', 'Technology');
    await p.selectOption('#scope', 'Artificial intelligence');
    const preview = await p.textContent('#filters [data-action=apply]');
    await action('apply');
    assert.ok(preview.includes(await p.textContent('#resultCount b')));
    await click('[data-clear=sector]');
    await peerCount(
      coveredSmall.filter((c) => c.topics.includes('Artificial intelligence')).length,
    );
    await click('[data-clear=scope]');
    await peerCount(coveredSmall.length);
    await click('.listTotal [data-action=resetFilters]');
    await count(peers.length + ' companies');
    assert.ok(!(await p.isChecked(micro)) && !(await p.isChecked(filings)));
    await click('[data-save=BZAI]');
    await click('[data-view=saved]');
    await p.check(filings);
    await p.check(micro);
    await count('1 of 2 companies');
    assert.deepEqual(await tickers(), ['BZAI']);
    await p.goto(base + '/?company=ANF');
    await see('#detail [data-topic="Retail stores"]');
    await p.goto(base + '/?company=WEYS');
    await see('.bio:has-text("Footwear")');
    await see('.bio a[href*="/data/106532/"]');
    await see('.entry [data-company=CROX]');
    await p.goto(base + '/?company=WEYS&sector=Utilities');
    await see('.empty');
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(base + '/?trace=nuclear+energy&range=indirect');
    await see('#homeTitle');
    await p.waitForURL(base + '/');
    assert.equal(await p.locator('#results').isVisible(), false);
    await p.goto(base + '/?company=BZAI&show=filings');
    await peerCount(coveredSymbols.size);
    await p.check(micro);
    await peerCount(coveredSmall.length);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await p.goto(base + '/?company=NVDA');
    await click('.company[data-company=AMD]');
    await see('#detail [data-save=AMD]');
    await checkChart('#detail', 'AMD', 'NASDAQ:AMD');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await click('.graphlink');
    assert.equal(await scheme(), 'dark');
    assert.equal(await headerColor(), homeHeader);
    const graphCount = async (n) => see('#total:has-text("' + n + ' companies")');
    await graphCount(total);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await p.selectOption('#size', 'micro');
    await graphCount(microCount);
    await p.check('#filings');
    await graphCount(microText);
    await p.reload();
    await graphCount(microText);
    assert.ok((await p.inputValue('#size')) === 'micro' && (await p.isChecked('#filings')));
    await p.uncheck('#filings');
    await graphCount(microCount);
    await p.selectOption('#mode', 'topics');
    await graphCount(microText);
    assert.ok((await p.isDisabled('#filings')) && (await p.isChecked('#filings')));
    await p.fill('#q', 'AAME');
    await p.keyboard.press('Enter');
    await see('#panel h2:has-text("AAME")');
    await see('#citations article a');
    await click('#closePanel');
    await p.setViewportSize({ width: 1366, height: 840 });
    await p.selectOption('#mode', 'industry');
    await graphCount(microCount);
    await p.selectOption('#size', 'exclude');
    await graphCount(format(companies.length - smallCompanies.length));
    await p.reload();
    await graphCount(format(companies.length - smallCompanies.length));
    assert.equal(await p.inputValue('#size'), 'exclude');
    await p.selectOption('#mode', 'topics');
    await graphCount(format(companies.filter((c) => !smallCap(c) && withText(c)).length));
    await p.selectOption('#mode', 'industry');
    await p.selectOption('#size', '');
    await p.selectOption('#sector', 'Utilities');
    await graphCount(companies.filter((c) => c.sector === 'Utilities').length);
    await p.fill('#q', 'XEL');
    await click('#results button');
    await see('#panel h2:has-text("XEL")');
    await checkChart('#panel', 'XEL', 'NASDAQ:XEL');
    await click('#fit');
    await click('#in');
    await see('#reset:has-text("140%")');
    await click('#about');
    await see('#coverage');
    await click('#closeInfo');
    await click('#return');
    await see('#detail [data-save=AMD]');
    await p.goto(base + '/network?company=AAME');
    await click('#bookmark');
    await click('#panel a[href*="company=AAME"]');
    await see('#detail [data-save=AAME].on');
    await p.goto(base + '/network?sector=Industrials&company=FERG');
    await see('#panel h2:has-text("FERG")');
    await see('#panel a[href*="/data/2011641/"]');
    await see('#panel .item:has-text("Wholesale Distributors")');
    await p.goto(base + '/network?company=WEYS');
    await click('#panel .item:has-text("Footwear")');
    await see('#panel .match:has-text("CROX")');
    await see('#panel .match:has-text("WEYS")');
    // Bookmarks created outside the graph and old graph highlights both appear here.
    const xel = companies.find((c) => c.ticker === 'XEL');
    await p.evaluate((cik) => {
      localStorage.setItem('atlas-watch', JSON.stringify(['AAME']));
      localStorage.setItem('atlas-graph-highlights', JSON.stringify([cik]));
    }, xel.cik);
    await p.goto(base + '/network?company=AAME');
    await see('#bookmark[aria-pressed="true"]');
    await p.check('#highlightsOnly');
    await graphCount('2');
    await p.waitForFunction(
      () => {
        const canvas = document.querySelector('#graph');
        const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 0; i < rgba.length; i += 4) {
          if (rgba[i] === 255 && rgba[i + 1] === 218 && rgba[i + 2] === 106) return true;
        }
        return false;
      },
      null,
      { timeout: 3000 },
    );
    assert.equal(new URL(p.url()).searchParams.get('highlighted'), '1');
    await p.selectOption('#size', 'micro');
    await see('#total:has-text("1 company")');
    await p.fill('#q', 'AAME');
    await click('#results button');
    await see('#panel h2:has-text("AAME")');
    await p.selectOption('#size', 'exclude');
    await see('#total:has-text("1 company")');
    await p.fill('#q', 'XEL');
    await click('#results button');
    await see('#panel h2:has-text("XEL")');
    await p.reload();
    assert.ok(await p.isChecked('#highlightsOnly'));
    assert.equal(await p.inputValue('#size'), 'exclude');
    await see('#bookmark[aria-pressed="true"]');
    await click('#bookmark');
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('atlas-watch'))), [
      'AAME',
    ]);
    await graphCount('0');
    await p.selectOption('#size', '');
    await see('#total:has-text("1 company")');
    // With only AAME visible, inspect the canvas draw calls and hover the faded dot.
    await p.fill('#q', 'AAME');
    await click('#results button');
    await see('#panel h2:has-text("AAME")');
    await p.evaluate(() => {
      const canvas = document.querySelector('#graph');
      const ctx = canvas.getContext('2d');
      const arc = ctx.arc.bind(ctx);
      const fillText = ctx.fillText.bind(ctx);
      const fillRect = ctx.fillRect.bind(ctx);
      window.fadedGraphDot = null;
      window.visibleTickerLabels = [];
      ctx.arc = (x, y, ...args) => {
        if (Math.abs(ctx.globalAlpha - 0.15) < 0.01) {
          const point = new DOMPoint(x, y).matrixTransform(ctx.getTransform());
          const rect = canvas.getBoundingClientRect();
          window.fadedGraphDot = {
            x: rect.left + (point.x * rect.width) / canvas.width,
            y: rect.top + (point.y * rect.height) / canvas.height,
          };
        }
        return arc(x, y, ...args);
      };
      ctx.fillRect = (...args) => {
        window.visibleTickerLabels = [];
        return fillRect(...args);
      };
      ctx.fillText = (text, ...args) => {
        window.visibleTickerLabels.push(text);
        return fillText(text, ...args);
      };
    });
    await click('#fadeCompany');
    await p.waitForFunction(() => window.fadedGraphDot !== null);
    assert.equal(await p.getAttribute('#fadeCompany', 'aria-pressed'), 'true');
    assert.equal(await p.evaluate(() => window.visibleTickerLabels.includes('AAME')), false);
    const fadedDot = await p.evaluate(() => window.fadedGraphDot);
    await p.mouse.move(fadedDot.x, fadedDot.y);
    await p.waitForFunction(() => window.visibleTickerLabels.includes('AAME'));
    await p.reload();
    await see('#fadeCompany[aria-pressed="true"]');
    await click('#fadeCompany');
    assert.equal(await p.getAttribute('#fadeCompany', 'aria-pressed'), 'false');

    await p.goto(base + '/network?sector=Utilities');
    await see('#total:has-text("companies")');
    const utilitiesCount = Number((await p.textContent('#total')).match(/^[\d,]+/)[0].replaceAll(',', ''));
    assert.ok(utilitiesCount > 1);
    await p.evaluate(() => {
      const ctx = document.querySelector('#graph').getContext('2d');
      const fillRect = ctx.fillRect.bind(ctx);
      const stroke = ctx.stroke.bind(ctx);
      ctx.fillRect = (...args) => {
        window.selectionRings = 0;
        return fillRect(...args);
      };
      ctx.stroke = (...args) => {
        if (ctx.strokeStyle === '#6ee7f9') window.selectionRings++;
        return stroke(...args);
      };
    });
    const boxCompanies = async ({ checkPreview = false } = {}) => {
      await click('#boxSelect');
      const graphBounds = await p.locator('#graph').boundingBox();
      const filterBounds = await p.locator('.bar').boundingBox();
      await p.mouse.move(graphBounds.x + 2, filterBounds.y + filterBounds.height + 2);
      await p.mouse.down();
      await p.mouse.move(graphBounds.x + graphBounds.width - 2, graphBounds.y + graphBounds.height - 34, { steps: 5 });
      if (checkPreview) {
        await p.waitForFunction((count) => window.selectionRings === count, utilitiesCount);
      }
      await p.mouse.up();
      await see('#selectionStatus:has-text("' + utilitiesCount + ' selected")');
    };
    await boxCompanies({ checkPreview: true });
    assert.equal(await p.evaluate(() => window.selectionRings), utilitiesCount);
    await p.keyboard.press('Escape');
    assert.equal(await p.getAttribute('#boxSelect', 'aria-pressed'), 'false');
    await p.waitForFunction(() => window.selectionRings === 0);
    await boxCompanies();
    await click('#highlightSelection');
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('atlas-watch')));
    assert.equal(saved.length, utilitiesCount + 1);
    assert.ok(saved.includes('AAME') && saved.includes('XEL'));
    await p.check('#highlightsOnly');
    await graphCount(String(utilitiesCount));
    await boxCompanies();
    await click('#fadeSelection');
    assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('atlas-graph-faded')).length), utilitiesCount);
    await p.reload();
    await graphCount(String(utilitiesCount));
    await boxCompanies();
    await click('#restoreSelection');
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('atlas-graph-faded'))), []);
    assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('atlas-watch'))), saved);

    await p.setViewportSize({ width: 320, height: 750 });
    assert.ok(
      await p.locator('#scope').evaluate((el) => el.getBoundingClientRect().right <= innerWidth),
    );
    await p.setViewportSize({ width: 1366, height: 840 });

    // Hold the catalog request to inspect the first screen after following a graph link.
    let releaseCatalog;
    const catalogGate = new Promise((resolve) => {
      releaseCatalog = resolve;
    });
    await p.route(
      '**/api/catalog',
      async (route) => {
        await catalogGate;
        await route.continue();
      },
      { times: 1 },
    );
    await click('nav a[href="/?view=directory"]');
    try {
      await see('#directory h1:has-text("Companies")');
      await see('#directory [role=status]:has-text("Loading companies")');
      assert.equal(await p.locator('#homeIntro').isVisible(), false);
      assert.equal(await p.locator('#detail').isVisible(), false);
    } finally {
      releaseCatalog();
    }
    await see('#directory .entry [data-company]');
    assert.deepEqual(errors, []);
    console.log('Browser checks passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
