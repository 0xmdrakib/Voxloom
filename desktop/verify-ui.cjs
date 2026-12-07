const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.VOXLOOM_PLAYWRIGHT
  ? path.join(process.env.VOXLOOM_PLAYWRIGHT, 'playwright')
  : 'playwright');
const screenshots = process.env.VOXLOOM_SCREENSHOTS || path.join('output', 'playwright', 'v0.3.0');
const site = process.env.VOXLOOM_SITE_URL || 'http://127.0.0.1:7870/';
const studio = process.env.VOXLOOM_STUDIO_URL || 'http://127.0.0.1:7871/';
const websiteOnly = process.argv.includes('--website-only');
const studioOnly = process.argv.includes('--studio-only');
const fixtureData = process.env.VOXLOOM_UI_FIXTURE_DATA;
const sample = path.join('website', 'dist', 'sample.wav');
fs.mkdirSync(screenshots, { recursive: true });

async function capture(page, name, fullPage = true) {
  await page.evaluate(() => document.fonts.ready);
  const dimensions = await page.evaluate(() => ({
    view: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
    overflowing: [...document.querySelectorAll('.card, .model-card, .app-bar nav, dialog[open]')]
      .filter(element => element.clientWidth && element.scrollWidth > element.clientWidth + 1)
      .map(element => element.id || element.className),
  }));
  assert.ok(dimensions.content <= dimensions.view + 1, name + ' has horizontal overflow');
  assert.deepEqual(dimensions.overflowing, [], name + ' has overflowing sections');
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
  assert.equal(await page.locator('#download p strong').innerText(), 'Voxloom-Setup.exe');
  assert.match(await page.locator('#release-meta').innerText(), /Windows x64 · Installer EXE and ZIP/);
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
  const fixtureRecording = `voice-20260101-000000-${width.toString(16).padStart(6, '0')}.wav`;
  if (fixtureData) {
    const partialModel = path.join(fixtureData, 'models', 'turbo', '.cache', 'huggingface', 'download');
    fs.mkdirSync(partialModel, { recursive: true });
    fs.writeFileSync(path.join(partialModel, 'unfinished.incomplete'), 'fixture');
    fs.copyFileSync(sample, path.join(fixtureData, 'recordings', fixtureRecording));
  }
  await page.goto(studio, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Voice studio' }).waitFor();
  assert.ok(await page.evaluate(() => document.fonts.check('16px "DM Sans"') &&
    [...document.fonts].filter(font => font.status === 'loaded').length === 2), 'Packaged fonts should load');
  await page.waitForFunction(() => document.getElementById('model').value === 'nano');
  await activate(page.getByRole('button', { name: 'Use example', exact: true }));
  assert.ok((await page.getByLabel('English script').inputValue()).length > 40);
  await page.getByLabel('English script').fill('A longer script for the studio layout. ' + 'm'.repeat(210));
  const dialog = page.getByRole('dialog');
  if (fixtureData) {
    await page.locator('#reference').setInputFiles({
      name: 'long-reference-name-without-spaces-' + 'm'.repeat(70) + '.wav',
      mimeType: 'audio/wav',
      buffer: fs.readFileSync(sample),
    });
    await page.getByText('Voice profile saved and selected.').waitFor();
    const voice = page.getByRole('combobox', { name: 'Voice', exact: true });
    const savedId = await voice.inputValue();
    assert.match(savedId, /^[a-f0-9]{32}$/);
    const profile = path.join(fixtureData, 'voice-profiles', savedId);
    assert.ok(fs.existsSync(path.join(profile, 'source.wav')));
    await capture(page, 'studio-' + width);
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await voice.inputValue(), savedId);
    const deleteProfile = page.getByRole('button', { name: 'Delete profile' });
    await activate(deleteProfile);
    await capture(page, 'delete-profile-' + width);
    await activate(dialog.getByRole('button', { name: 'Cancel' }));
    assert.equal(await voice.inputValue(), savedId);
    assert.equal(await deleteProfile.evaluate(button => button === document.activeElement), true);
    await activate(deleteProfile);
    await activate(dialog.getByRole('button', { name: 'Delete profile' }));
    await page.getByText('Voice profile deleted. Built-in voice selected.').waitFor();
    assert.equal(await voice.inputValue(), '');
    assert.equal(fs.existsSync(profile), false);
  } else await capture(page, 'studio-' + width);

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
  if (fixtureData) {
    await activate(page.getByRole('button', { name: 'Remove Chatterbox Turbo' }));
    await capture(page, 'remove-model-' + width);
    await activate(dialog.getByRole('button', { name: 'Remove model' }));
    await page.getByText('Chatterbox Turbo was removed.').waitFor();
    assert.equal(fs.existsSync(path.join(fixtureData, 'models', 'turbo')), false);
  }
  await activate(page.locator('[data-model-action="nano"]'));
  await page.getByRole('heading', { name: 'Voice studio' }).waitFor();
  assert.equal(await page.getByLabel('Model', { exact: true }).inputValue(), 'nano');
  await activate(nav.getByRole('button', { name: 'Recordings' }));
  await page.getByRole('heading', { name: 'Your recordings' }).waitFor();
  await page.locator('.recording-row').first().waitFor();
  await capture(page, 'recordings-' + width);
  if (fixtureData) {
    const row = page.locator(`[data-name="${fixtureRecording}"]`);
    await activate(row.getByRole('button', { name: /^Play / }));
    await page.locator('#recording-player').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('#recording-player').paused);
    const download = page.waitForEvent('download');
    await activate(row.getByRole('button', { name: /^Download / }));
    assert.equal((await download).suggestedFilename(), fixtureRecording);
    await activate(row.getByRole('button', { name: /^Delete / }));
    await capture(page, 'delete-recording-' + width);
    await activate(dialog.getByRole('button', { name: 'Delete recording' }));
    await row.waitFor({ state: 'detached' });
    await page.locator('#recording-player').waitFor({ state: 'hidden' });
    assert.equal(fs.existsSync(path.join(fixtureData, 'recordings', fixtureRecording)), false);
  }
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
      if (!studioOnly) await checkWebsite(page, width, activate);
      if (!websiteOnly) await checkStudio(page, width, activate);
      assert.deepEqual(errors, []);
      console.log(width + 'px: ' + (websiteOnly ? 'website' : `${studioOnly ? '' : 'website, '}studio, model library, and recordings`) + ' passed.');
      await context.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
