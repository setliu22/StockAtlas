const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch(
    process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {},
  );
  try {
    for (const full of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1340, height: 870 }, offline: true });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') console.log(m.text().slice(0, 200));
      });
      page.on('request', (r) => {
        if (/^https?:/.test(r.url())) errors.push(r.url());
      });
      page.setDefaultTimeout(10000);
      await page.goto(
        pathToFileURL(__dirname + '/../StockAtlas' + (full ? '-Neural' : '') + '.html').href,
      );
      await page.click('[data-view=map]');
      assert.match(await page.innerText('#legend'), /Similar activities/);
      await page.click('#similar');
      assert.equal(await page.locator('#neighbors button').count(), 5);
      await page.locator('#neighbors button').first().click();
      assert.equal((await page.locator('#detail .ticker').textContent()) !== 'VRT', true);
      assert.equal(await page.isVisible('#semantic'), full);
      if (full) {
        await page.click('#semantic');
        await page.fill('#meaningQuery', 'equipment that keeps servers cold');
        await page.click('#runMeaning');
        await page.waitForFunction(
          () =>
            document.querySelector('#neighbors button') ||
            document.querySelector('#meaningStatus').innerText.includes('could not'),
        );
        console.log(await page.innerText('#meaningStatus'));
        assert.equal(await page.locator('#neighbors button').count(), 5);
        console.log(await page.innerText('#neighbors'));
        assert.match(await page.innerText('#neighbors'), /Keywords \+ meaning|Meaning only/);
        await page.selectOption('#meaningMethod', 'dense');
        assert.match(await page.innerText('#neighbors'), /Similarity/);
        if (process.env.ATLAS_PREVIEW) await page.screenshot({ path: process.env.ATLAS_PREVIEW });
        await page.fill('#meaningQuery', 'liquid cooling');
        await page.click('#runMeaning');
        await page.locator('#neighbors button').first().waitFor();
        assert.match(await page.innerText('#neighbors'), /MOD|SMCI/);
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 375, height: 820 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375));
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('Offline similarity, model inference and navigation passed');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
