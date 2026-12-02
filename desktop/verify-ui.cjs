const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.VOXLOOM_PLAYWRIGHT
  ? path.join(process.env.VOXLOOM_PLAYWRIGHT, 'playwright')
  : 'playwright');
const screenshots = process.env.VOXLOOM_SCREENSHOTS || path.join('output', 'playwright', 'v0.2.0');
const site = process.env.VOXLOOM_SITE_URL || 'http://127.0.0.1:7870/';
const studio = 'http://127.0.0.1:7871/';
const websiteOnly = process.argv.includes('--website-only');
fs.mkdirSync(screenshots, { recursive: true });

async function capture(page, name, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  const dimensions = await page.evaluate(() => ({
    view: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(dimensions.content <= dimensions.view + 1, name + ' has horizontal overflow');
  await page.screenshot({ path: path.join(screenshots, name + '.png'), fullPage });
}

async function checkAnchor(page, id) {
  await page.waitForFunction(id => {
    const header = document.querySelector('.site-header').getBoundingClientRect();
    const section = document.getElementById(id);
    const heading = document.getElementById(section.getAttribute('aria-labelledby'));
    const offset = parseFloat(getComputedStyle(section).scrollMarginTop);
    return Math.abs(section.getBoundingClientRect().top - header.bottom - offset) <= 2 &&
      heading.getBoundingClientRect().bottom <= window.innerHeight;
  }, id);
}

async function checkWebsite(page, width, activate) {
  await page.goto(site, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('.studio-art img').naturalWidth > 0);
  const card = page.locator('meta[property="og:image"]');
  assert.equal(await card.getAttribute('content'), 'https://voxloom.rakibhq.xyz/assets/voxloom-social.jpg');
  assert.equal(await page.locator('meta[name="twitter:card"]').getAttribute('content'), 'summary_large_image');
  assert.equal(await page.locator('meta[property="og:image:width"]').getAttribute('content'), '1200');
  assert.equal(await page.locator('meta[property="og:image:height"]').getAttribute('content'), '630');

  const credit = page.locator('.footer-credit');
  assert.equal(await credit.innerText(), '© 2026 Md. Rakib • made with love and passion.');
  assert.equal(await credit.evaluate(el => getComputedStyle(el).textAlign), 'center');
  assert.equal(await page.locator('.site-footer').innerText(), await credit.innerText());
  assert.equal(await page.getByRole('link', { name: 'View GitHub Releases', exact: true }).getAttribute('href'),
    'https://github.com/0xmdrakib/Voxloom/releases/latest');
  assert.equal(await page.locator('.requirements dl > div').evaluateAll(rows => rows.every(row => {
    const textRects = node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects());
    };
    return textRects(row.querySelector('dt')).every(label => textRects(row.querySelector('dd')).every(value =>
      label.right <= value.left || value.right <= label.left ||
      label.bottom <= value.top || value.bottom <= label.top
    ));
  })), true, 'Requirements labels and values should not overlap');

  await capture(page, 'website-' + width);
  await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }));
  await page.waitForFunction(() => window.scrollY >= 500);
  const header = page.getByRole('banner');
  assert.ok(Math.abs((await header.boundingBox()).y) <= 1, 'Header should stay at the top when scrolling');
  await capture(page, 'website-scrolled-' + width, false);

  if (width <= 760) {
    await activate(page.getByRole('button', { name: 'Open menu' }));
    await page.getByRole('navigation', { name: 'Main navigation' }).waitFor({ state: 'visible' });
    await capture(page, 'website-menu-' + width, false);
  }
  await activate(page.getByRole('link', { name: 'Voice models', exact: true }));
  assert.equal(new URL(page.url()).hash, '#models');
  await checkAnchor(page, 'models');
  if (width <= 760) assert.equal(await page.getByRole('navigation', { name: 'Main navigation' }).isVisible(), false);

  await activate(header.getByRole('link', { name: 'Get Voxloom' }));
  assert.equal(new URL(page.url()).hash, '#download');
  await checkAnchor(page, 'download');
  await activate(page.getByText('How do I get a voice model?', { exact: true }));
  await page.getByText('Open Model Library in the app.', { exact: false }).waitFor();
  await activate(header.getByRole('link', { name: 'Voxloom home' }));
  await page.waitForFunction(() => window.scrollY < 1);
}

async function checkStudio(page, width, activate) {
  await page.goto(studio, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Voice studio' }).waitFor();
  await page.waitForFunction(() => document.getElementById('model').value === 'nano');
  await activate(page.getByRole('button', { name: 'Use example', exact: true }));
  assert.ok((await page.getByLabel('English script').inputValue()).length > 40);
  await page.getByLabel('English script').fill('A longer script with supporting text for the studio layout.');
  await page.locator('#reference').setInputFiles({
    name: 'long-reference-name-without-spaces-' + 'm'.repeat(70) + '.wav',
    mimeType: 'audio/wav',
    buffer: fs.readFileSync(path.join('website', 'dist', 'sample.wav')),
  });
  assert.match(await page.locator('#reference-name').innerText(), /^long-reference-name/);
  await capture(page, 'studio-' + width);
  await activate(page.getByRole('button', { name: 'Clear reference' }));
  assert.equal(await page.locator('#reference-name').innerText(), 'Choose an audio file');

  const nav = page.getByRole('navigation', { name: 'Workspace' });
  await activate(nav.getByRole('button', { name: 'Model library' }));
  await page.getByRole('heading', { name: 'Chatterbox Nano', exact: true }).waitFor();
  assert.equal(await page.locator('#model-cards .model-card').count(), 3);
  await activate(page.locator('#filters').getByRole('button', { name: 'Studio', exact: true }));
  await page.getByRole('heading', { name: 'Chatterbox', exact: true }).waitFor();
  assert.equal(await page.locator('#model-cards .model-card').count(), 1);
  await page.getByRole('searchbox', { name: 'Search models' }).fill('no-match');
  await page.getByText('No models match this filter.').waitFor();
  await page.getByRole('searchbox', { name: 'Search models' }).fill('');
  await activate(page.locator('#filters').getByRole('button', { name: 'All models', exact: true }));
  await capture(page, 'models-' + width);
  await activate(page.locator('[data-model-action="nano"]'));
  await page.getByRole('heading', { name: 'Voice studio' }).waitFor();
  assert.equal(await page.getByLabel('Model', { exact: true }).inputValue(), 'nano');
  await activate(nav.getByRole('button', { name: 'Recordings' }));
  await page.getByRole('heading', { name: 'Your recordings' }).waitFor();
  await page.locator('.recording-row').first().waitFor();
  await capture(page, 'recordings-' + width);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', args: ['--no-proxy-server'] });
  try {
    for (const [width, height] of [[320, 720], [390, 844], [768, 1024], [937, 840], [1440, 980]]) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 900 });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const activate = locator => width < 900 ? locator.tap() : locator.click();
      await checkWebsite(page, width, activate);
      if (!websiteOnly) await checkStudio(page, width, activate);
      assert.deepEqual(errors, []);
      console.log(width + 'px: ' + (websiteOnly ? 'website' : 'website, studio, model library, and recordings') + ' passed.');
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
