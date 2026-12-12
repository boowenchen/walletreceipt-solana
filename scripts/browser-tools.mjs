import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const work = path.join(root, '.local', 'media');
export const baseURL = new URL(process.env.WALLETRECEIPT_URL || 'http://127.0.0.1:8794');
export const shots = path.join(root, 'docs', 'screenshots');
assert(['localhost', '127.0.0.1', '[::1]'].includes(baseURL.hostname),
  'Browser acceptance expects a local Worker.');

export async function openBrowser() {
  const temp = path.join(work, 'temp');
  await mkdir(temp, { recursive: true });
  for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = temp;
  const { chromium } = await import('playwright');
  const programs = process.env.ProgramFiles || 'C:\\Program Files';
  const programs86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const executablePath = [
    process.env.WALLETRECEIPT_BROWSER,
    path.join(programs86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(programs, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    chromium.executablePath(),
  ].find(value => value && existsSync(value));
  if (!executablePath) throw new Error('Install a Chromium browser or set WALLETRECEIPT_BROWSER.');
  return chromium.launch({
    executablePath, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-breakpad',
      '--no-default-browser-check', '--no-first-run', '--force-color-profile=srgb'],
  });
}

export async function snapshot(request, address) {
  const url = new URL('/api/scan', baseURL);
  url.searchParams.set('address', address);
  url.searchParams.set('mode', 'snapshot');
  const response = await request.get(url.href);
  assert.equal(response.status(), 200, 'Requested example snapshot must be available.');
  const data = await response.json();
  assert.equal(data.address, address);
  assert.equal(data.source, 'VERIFIED_SNAPSHOT');
  return data;
}

export async function examples(request) {
  const response = await request.get(new URL('/api/examples', baseURL).href);
  assert.equal(response.status(), 200);
  const result = (await response.json()).examples;
  assert.equal(result.length, 3);
  assert.equal(new Set(result.map(item => item.address)).size, 3);
  return result;
}

export function chooseHolding(scan) {
  // Prefer a volatile asset with observed pool metrics for the sale-size demonstration.
  const eligible = scan.lines.filter(line => line.route === 'MODELED' && line.exits?.length === 3);
  return eligible.find(line => line.freezeAuthority === 'active') ||
    eligible.find(line => !['SOL', 'WSOL'].includes((line.symbol || '').toUpperCase())) ||
    eligible[0] || scan.lines[0];
}

export async function ready(page, name, key) {
  const selector = '[data-testid="' + name + '"]';
  const element = page.locator(selector);
  await element.waitFor({ state: 'visible', timeout: 30_000 });
  if (key) {
    const attribute = name === 'receipt' ? 'data-address' : 'data-mint';
    await page.waitForFunction(({ selector, attribute, key }) =>
      document.querySelector(selector)?.getAttribute(attribute) === key,
    { selector, attribute, key }, { timeout: 20_000 });
  }
  await page.evaluate(() => document.fonts.ready);
  return element;
}

export async function openHolding(page, mint) {
  const holding = page.locator('[data-testid="holding"][data-mint="' + mint + '"]');
  if (!await holding.count()) await page.locator('button.more').click();
  await holding.click();
  return ready(page, 'nutrition', mint);
}

export async function pngDownload(page, button, filename) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return savePng(download, filename);
}

export async function savePng(download, filename) {
  const dir = path.join(work, 'downloads');
  await mkdir(dir, { recursive: true });
  assert.equal(await download.failure(), null);
  assert.match(download.suggestedFilename(), /\.png$/i);
  const local = path.join(dir, filename);
  await download.saveAs(local);
  const bytes = await readFile(local);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  assert(width >= 800 && height >= 800 && bytes.length > 12_000, 'The sharing image should be print-sized.');
  return { width, height, bytes: bytes.length };
}
