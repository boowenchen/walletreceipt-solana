import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { baseURL, openBrowser, ready } from './browser-tools.mjs';

const wallet = '51Gn3jVNu5Hwfk95CwefWAiZUAtwSjXkqsFGh2agfNLS';
const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const browser = await openBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push('console'); });
  page.on('pageerror', () => errors.push('pageerror'));
  await page.goto(baseURL.href);
  await ready(page, 'receipt');
  const result = [];
  for (const [address, view] of [[mint, 'nutrition'], [wallet, 'receipt']]) {
    await page.locator('#scan-address').fill(address);
    const pending = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/scan' && url.searchParams.get('address') === address && !url.searchParams.has('mode');
    });
    await page.locator('#address-form button[type=submit]').click();
    const response = await pending;
    assert.equal(response.status(), 200);
    const data = await response.json();
    assert.equal(data.address, address);
    const paper = await ready(page, view, address);
    assert.match(await paper.innerText(), /Powered by CoinGecko/);
    if (view === 'nutrition' && data.lines[0].marketSource === 'UNAVAILABLE') {
      assert.match(await paper.innerText(), /incomplete/i);
    }
    result.push({ address, view, source: data.source, partial: data.partial, holdingsOrLabels: data.lines.length,
      firstMarketInputs: data.lines[0]?.marketInputs || {}, notes: data.notes });
  }
  assert.deepEqual(errors, []);
  const evidence = { verifiedAt: new Date().toISOString(), errors, result, attribution: 'Powered by CoinGecko' };
  await writeFile(new URL('../docs/input-check.json', import.meta.url), JSON.stringify(evidence, null, 2) + '\n');
  console.log('Public-address form opened an uncaptured mint and wallet using the live Worker.');
} finally {
  await browser.close();
}
