import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  baseURL, chooseHolding, examples, openBrowser, openHolding, pngDownload,
  ready, root, shots, snapshot,
} from './browser-tools.mjs';

const result = { screens: [], examples: [], downloads: {}, consoleErrors: [], pageErrors: [], brokenImages: [] };
const browser = await openBrowser();
await mkdir(shots, { recursive: true });

function watch(page, screen) {
  // Preserve the source location without logging arbitrary HTTP query strings.
  const plain = text => text.replace(/https?:\/\/\S+/g, value => {
    try { const uri = new URL(value); return uri.origin + uri.pathname; }
    catch { return '[URL]'; }
  });
  page.on('console', message => {
    if (message.type() === 'error') result.consoleErrors.push({ screen, text: plain(message.text()).slice(0, 200) });
  });
  page.on('pageerror', error => result.pageErrors.push({ screen, text: plain(error.message).slice(0, 200) }));
}

async function checkLayout(page, state) {
  const view = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode().catch(() => {})));
    return {
      width: innerWidth,
      height: innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      images: document.images.length,
      broken: [...document.images].filter(img => !img.complete || !img.naturalWidth)
        .map(img => (img.dataset.testid || img.alt || 'image').slice(0, 80)),
    };
  });
  assert(view.scrollWidth <= view.width + 1, state + ' overflowed horizontally.');
  result.brokenImages.push(...view.broken.map(image => ({ state, image })));
  assert.equal(view.broken.length, 0, state + ' contained a broken image.');
  return view;
}

async function shot(page, filename, state) {
  await page.locator('#toast').waitFor({ state: 'hidden' });
  await page.mouse.move(3, 3);
  const { width, height, images } = await checkLayout(page, state);
  const bytes = await page.screenshot({
    path: path.join(shots, filename), type: 'png', animations: 'disabled', scale: 'css',
  });
  assert.equal(bytes.readUInt32BE(16), width);
  assert.equal(bytes.readUInt32BE(20), height);
  result.screens.push({ file: 'docs/screenshots/' + filename, viewport: [width, height], images });
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
async function initialReceipt(page, device) {
  const view = await page.evaluate(() => {
    const visible = selector => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return Boolean(box && box.top >= 0 && box.bottom <= innerHeight);
    };
    return { elapsedMs: Math.round(performance.now()), cashVisible: visible('.big-cash'),
      gapVisible: visible('.gap-row'), atPageTop: scrollY === 0 };
  });
  assert(view.cashVisible && view.gapVisible && view.atPageTop, device + ' must show proceeds and gap without scrolling.');
  (result.initialReceipt ||= {})[device] = view;
}
function checkTotal(text, value) {
  if (value != null) assert(text.includes(money.format(value)), 'Receipt must display its API total ' + money.format(value));
}

async function desktop() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  try {
    const page = await context.newPage();
    watch(page, 'desktop');
    const curated = await examples(context.request);
    const scans = await Promise.all(curated.map(item => snapshot(context.request, item.address)));
    await page.goto(baseURL.href);
    let receipt = await ready(page, 'receipt', curated[0].address);
    await initialReceipt(page, 'desktop');
    assert.equal(await page.getByTestId('example').count(), 3);
    checkTotal(await receipt.innerText(), scans[0].paper);
    checkTotal(await receipt.innerText(), scans[0].cash);
    await shot(page, 'receipt-desktop.png', 'Desktop wallet receipt');
    result.downloads.receipt = await pngDownload(page, page.getByTestId('png'), 'receipt.png');
    for (const [index, item] of curated.entries()) {
      await page.getByTestId('example').nth(index).click();
      receipt = await ready(page, 'receipt', item.address);
      const printed = await receipt.innerText();
      assert.match(printed, /snapshot/i);
      assert.match(printed, /Powered by CoinGecko/i);
      checkTotal(printed, scans[index].cash);
      await checkLayout(page, item.name);
      result.examples.push({ name: item.name, address: item.address, source: scans[index].source });
    }
    await page.getByTestId('example').first().click();
    await ready(page, 'receipt', curated[0].address);
    const chosen = chooseHolding(scans[0]);
    const label = await openHolding(page, chosen.mint);
    const printedLabel = await label.innerText();
    assert.match(printedLabel, /Powered by CoinGecko/i);
    assert.match(printedLabel, /1,000/);
    assert.match(printedLabel, /5,000/);
    assert.match(printedLabel, /authority/i);
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    await shot(page, 'nutrition-desktop.png', 'Desktop token label');
    await page.getByTestId('share').click();
    await ready(page, 'export-preview');
    await shot(page, 'share-preview.png', 'Token share image preview');
    result.downloads.nutrition = await pngDownload(page, page.getByTestId('preview-png'), 'nutrition.png');
    await page.getByTestId('close-preview').click();
    await page.getByTestId('receipt-tab').click();
    await ready(page, 'receipt', curated[0].address);
    const mintURL = new URL('/', baseURL);
    mintURL.searchParams.set('address', chosen.mint);
    mintURL.searchParams.set('mode', 'snapshot');
    await page.goto(mintURL.href);
    await ready(page, 'nutrition', chosen.mint);
    await checkLayout(page, 'Direct mint link');
    const input = page.locator('#scan-address');
    await input.fill('not-a-solana-address');
    await input.press('Enter');
    await page.locator('#form-message').waitFor({ state: 'visible' });
    assert.match(await page.locator('#form-message').innerText(), /address|base58|valid/i);
    await page.getByTestId('connect').click();
    await page.locator('dialog[open]').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    result.directMint = chosen.mint;
    result.invalidAddress = 'inline validation';
    result.walletChooser = 'opened and dismissed in a clean browser profile';
  } finally {
    await context.close();
  }
}

async function mobile() {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, locale: 'en-US',
  });
  try {
    const page = await context.newPage();
    watch(page, 'mobile');
    await page.goto(baseURL.href);
    await ready(page, 'receipt', result.examples[0].address);
    await initialReceipt(page, 'mobile');
    await checkLayout(page, 'Mobile scanner');
    await shot(page, 'receipt-mobile.png', 'Mobile wallet scanner and receipt');
    await page.getByTestId('example').first().tap();
    await ready(page, 'receipt', result.examples[0].address);
    const row = page.locator('[data-testid="holding"][data-mint="' + result.directMint + '"]');
    await row.tap();
    await ready(page, 'nutrition', result.directMint);
    await checkLayout(page, 'Mobile token label');
    await page.getByTestId('share').tap();
    await ready(page, 'export-preview');
    await checkLayout(page, 'Mobile export preview');
    await page.getByTestId('close-preview').tap();
  } finally {
    await context.close();
  }
}

try {
  result.browserVersion = browser.version();
  await desktop();
  await mobile();
  assert.deepEqual(result.consoleErrors, [], 'Console errors');
  assert.deepEqual(result.pageErrors, [], 'Unhandled page errors');
  assert.deepEqual(result.brokenImages, [], 'Broken images');
  assert.equal(result.screens.length, 4);
  result.verifiedUtc = new Date().toISOString();
  await writeFile(path.join(root, 'docs', 'browser-check.json'), JSON.stringify(result, null, 2) + '\n');
  console.log('Verified desktop and mobile, three public wallets, a mint deep link and both PNG exports. Four screenshots; zero console errors, page errors or broken images.');
} finally {
  await browser.close();
}
