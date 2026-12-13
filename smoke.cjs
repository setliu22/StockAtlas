// Run with Playwright installed and Chromium available, after python3 build.py
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const data = require('./data.json');
const errors = [];
(async () => {
  const browser = await chromium.launch(
    process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {},
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1320, height: 840 } });
    page.setDefaultTimeout(4000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(pathToFileURL(__dirname + '/StockAtlas.html').href);
    const count = (selector) => page.locator(selector).count();
    assert.ok(await count('.topic'));
    await page.click('#pin');
    await page.click('#compare');
    await page.selectOption('#addPick', 'MOD');
    assert.equal(await count('#matrix thead .opener'), 2);
    assert.ok((await page.locator('#matrix').innerText()).includes('Shared by 2'));
    const download = page.waitForEvent('download');
    await page.click('#download');
    const payload = JSON.parse(require('fs').readFileSync(await (await download).path(), 'utf8'));
    assert.deepEqual(
      payload.map((c) => c.ticker),
      ['VRT', 'MOD'],
    );
    await page.keyboard.press('Escape');
    await page.reload();
    assert.equal(await page.locator('#compareCount').textContent(), '2');
    await page.click('#nearby');
    assert.ok((await count('.node:not(.topic)')) < data.length);
    await page.click('#all');
    await page.click('#all');
    assert.equal(await count('.node:not(.topic)'), data.length);
    assert.equal(
      await count('.hit'),
      data.reduce((n, c) => n + c.activities.length, 0),
    );
    const url = await page.locator('.evidence a').getAttribute('href');
    assert.match(url, /^https:\/\/(www\.)?sec\.gov\//);
    const topic = page.locator('.topic').first();
    await topic.click();
    await page.locator('#detail .row').first().click();
    const ticker = await page.locator('#detail .ticker').textContent();
    const target = await page.evaluate(
      (t) =>
        window.STOCKATLAS_DATA.find(
          (c) =>
            c.ticker !== t &&
            window.STOCKATLAS_DATA.find((r) => r.ticker === t).activities.some((a) =>
              c.activities.some((b) => a.label === b.label),
            ),
        )?.ticker,
      ticker,
    );
    if (target) {
      await page.selectOption('#target', target);
      assert.equal(await count('.edge.route'), 2);
      await page.locator('#path button').last().click();
      assert.equal(await page.locator('#detail .ticker').textContent(), target);
    }
    await page.click('[data-view=map]');
    assert.equal(await count('.node'), data.length);
    await page.click('[data-view=list]');
    await page.fill('#query', 'cooling');
    assert.ok(await count('#results button'));
    await page.fill('#query', 'VRT');
    assert.equal(await count('#results button'), 1);
    await page.fill('#query', 'cooling');
    await page.locator('#results button').filter({ hasText: 'VRT' }).first().click();
    assert.match(await page.locator('blockquote').first().textContent(), /thermal management/i);
    await page.click('#filters');
    await page.selectOption('#activity', 'backup-power');
    assert.ok(await page.isVisible('#empty'), 'A hidden cooling activity must not match.');
    await page.click('#reset');
    await page.fill('#query', 'nuclear power plants');
    assert.ok(await page.isVisible('#empty'));
    await page.fill('#query', 'zyxzyx');
    await page.click('#clear');
    await page.click('[data-view=graph]');
    await page.click('#filters');
    await page.selectOption('#industry', { index: 1 });
    assert.ok((await count('.node:not(.topic)')) < data.length);
    await page.click('#reset');
    await page.click('#info');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 390));
    await page.click('#plus');
    await page.click('#fit');
    await page.click('#compare');
    await page.locator('#matrix .remove').first().click();
    assert.equal(await count('#matrix thead .opener'), 1);
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
    console.log('Browser checks passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
