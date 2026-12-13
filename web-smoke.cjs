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
    const base = process.env.ATLAS_URL || 'http://127.0.0.1:8765';
    await p.goto(base);
    await see('#detail [data-save=NVDA]');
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
    await click('[data-view=explore]');
    await click('[data-save=NVDA]');
    await p.reload();
    await see('.bookmark.on');
    await click('[data-view=saved]');
    await see('#directory [data-company=NVDA]');
    await click('#directory [data-company=NVDA]');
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
    await p.fill('#q', 'nuclear energy');
    await click('[data-mode=relationships]');
    await p.selectOption('[data-trace=range]', 'indirect');
    await click('.traceRow:has-text("CRDO")');
    await see('.tracePath:has-text("CEG")');
    assert.equal(await p.locator('.tracePath button').count(), 3);
    assert.equal(
      await p.locator('#modal .citation a[href^="https://www.sec.gov/Archives/"]').count(),
      3,
    );
    await action('backToLinks');
    await p.fill('#q', 'CEG');
    await p.selectOption('[data-trace=range]', 'direct');
    await see('.traceRow:has-text("META")');
    await p.fill('[data-trace=asOf]', '2025-12-31');
    await see('.traceRow:has-text("MSFT")');
    assert.equal(await p.locator('.traceRow:has-text("META")').count(), 0);
    await p.fill('#q', 'liquid cooling');
    await click('[data-mode=indirect]');
    await see('.searchHelp:has-text("share a filing topic")');
    await click('[data-hit="0"]');
    await see('#modal .citation');
    await action('close');
    await click('#q');
    await click('[data-mode=hybrid]');
    await click('[data-hit="0"]');
    await see('#modal .citation');
    await action('close');
    await click('[data-view=directory]');
    const micro = '[data-filter=micro]',
      filings = '[data-filter=filings]';
    const count = async (text) => await see('#resultCount:has-text("' + text + '")');
    await count('4,803 companies');
    await p.check(micro);
    await count('1,823 of 4,803');
    await p.check(filings);
    await count('1,224 of 4,803');
    await p.uncheck(micro);
    await count('1,720 of 4,803');
    await p.check(micro);
    await p.selectOption('#sort', 'cap');
    await count('1,224 of 4,803');
    await click('[data-page="1"]');
    await see('.pages:has-text("31–60")');
    await action('filter');
    await p.selectOption('#sector', 'Technology');
    await action('apply');
    await see('.tag:has-text("Technology")');
    await click('[data-clear=sector]');
    await count('1,224 of 4,803');
    await click('.listTotal [data-action=resetFilters]');
    await count('4,803 companies');
    await action('sources');
    await see('#modal a');
    await action('close');
    // Existing single-filter URLs, contextual totals and the actual intersection across pages.
    await p.goto(base + '/?company=BZAI&show=micro');
    await count('37 of 111 companies');
    await see('label:has-text("With SEC filing text")');
    await see('.hint:has-text("BZAI and the other company")');
    const tickers = () =>
      p.locator('.entry .company').evaluateAll((nodes) => nodes.map((n) => n.dataset.company));
    async function bothPages() {
      const first = await tickers();
      await click('[data-page="1"]');
      const last = await tickers();
      await click('[data-page="0"]');
      return [...first, ...last];
    }
    const small = await bothPages();
    await p.check(filings);
    await see('.hint:has-text("BZAI and every company shown")');
    await count('32 of 111 companies');
    const both = await bothPages();
    await p.reload();
    await count('32 of 111 companies');
    assert.ok((await p.isChecked(micro)) && (await p.isChecked(filings)));
    await p.uncheck(micro);
    await count('55 of 111 companies');
    const covered = await bothPages();
    assert.equal(both.length, 32);
    assert.deepEqual(
      both,
      small.filter((t) => covered.includes(t)),
    );
    await p.check(micro);
    await count('32 of 111 companies');
    await action('filter');
    await p.selectOption('#sector', 'Technology');
    await p.selectOption('#scope', 'Artificial intelligence');
    const preview = await p.textContent('#filters [data-action=apply]');
    await action('apply');
    assert.ok(preview.includes(await p.textContent('#resultCount b')));
    await click('[data-clear=sector]');
    await count('22 of 111 companies');
    await click('[data-clear=scope]');
    await count('32 of 111 companies');
    await click('.listTotal [data-action=resetFilters]');
    await count('111 companies');
    assert.ok(!(await p.isChecked(micro)) && !(await p.isChecked(filings)));
    await click('[data-save=BZAI]');
    await click('[data-view=saved]');
    await p.check(filings);
    await p.check(micro);
    await count('1 of 2 companies');
    assert.deepEqual(await tickers(), ['BZAI']);
    await p.goto(base + '/?company=AI');
    await see('.reason:has-text("Industry match only")');
    await see('.hint:has-text("no SEC filing text for AI")');
    await click('.why[data-why]');
    await see('#modal:has-text("Only industry points")');
    await action('close');
    assert.ok(await p.isDisabled(filings));
    await p.goto(base + '/?company=BELFA');
    await see('.empty');
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(base + '/?trace=nuclear+energy');
    await see('.traceRow:has-text("CRDO")');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await click('.traceRow:has-text("CRDO")');
    await see('.tracePath');
    assert.ok(await p.locator('#modal').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await p.goto(base + '/?company=BZAI&show=filings');
    await count('55 of 111 companies');
    await p.check(micro);
    await count('32 of 111 companies');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await p.goto(base);
    await click('.company[data-company=AMD]');
    await see('#detail [data-save=AMD]');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await click('.graphlink');
    await see('#total:has-text("4,803 companies")');
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
    await p.check('#micro');
    await see('#total:has-text("1,823 companies")');
    await p.check('#filings');
    await see('#total:has-text("1,224 companies")');
    await p.reload();
    await see('#total:has-text("1,224 companies")');
    assert.ok((await p.isChecked('#micro')) && (await p.isChecked('#filings')));
    await p.uncheck('#filings');
    await see('#total:has-text("1,823 companies")');
    await p.selectOption('#mode', 'topics');
    await see('#total:has-text("1,224 companies")');
    assert.ok((await p.isDisabled('#filings')) && (await p.isChecked('#filings')));
    await p.fill('#q', 'AAME');
    await p.keyboard.press('Enter');
    await see('#panel h2:has-text("AAME")');
    await see('#citations article a');
    await click('#closePanel');
    await p.setViewportSize({ width: 1366, height: 840 });
    await p.selectOption('#mode', 'industry');
    await see('#total:has-text("1,823 companies")');
    await p.uncheck('#micro');
    await p.selectOption('#sector', 'Utilities');
    await see('#total:has-text("135 companies")');
    await p.fill('#q', 'XEL');
    await click('#results button');
    await see('#panel h2:has-text("XEL")');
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
    assert.deepEqual(errors, []);
    console.log('Browser checks passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
