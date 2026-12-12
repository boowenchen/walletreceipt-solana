import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { baseURL, chooseHolding, examples, openBrowser, ready, savePng, snapshot, work } from './browser-tools.mjs';

// Capture compositor frames of the actual Worker page. Static stretches use their
// observed duration, so text remains sharp without writing hundreds of duplicate images.
const timing = JSON.parse(await readFile(path.join(work, 'timing.json'), 'utf8'));
const frameDir = path.join(work, 'frames');
await mkdir(frameDir, { recursive: true });
const browser = await openBrowser();
const context = await browser.newContext({ viewport: { width: 1920, height: 960 }, locale: 'en-US' });
const page = await context.newPage();
const errors = { console: 0, page: 0 };
page.on('pageerror', () => errors.page++);
page.on('console', item => { if (item.type() === 'error') errors.console++; });

try {
  const [curated] = await examples(context.request);
  const scan = await snapshot(context.request, curated.address);
  const token = chooseHolding(scan);
  const thin = scan.lines.find(line => line.symbol?.toLowerCase() === 'mihao');
  // Fail before filming if a new snapshot no longer supports the recorded narration.
  assert.deepEqual([curated.name, Math.round(scan.paper), Math.round(scan.cash), Math.round(scan.gap)],
    ['Meme basket', 8971, 7869, 1102], 'Review the narrated receipt against this snapshot.');
  assert.deepEqual([token?.symbol, token?.grade, token?.mintAuthority, token?.freezeAuthority],
    ['TWO', 'D', 'revoked', 'active'], 'Review the narrated mint authority against this snapshot.');
  assert(thin && thin.exits[0].size === 100 && thin.exits[2].size === 5000);
  assert.deepEqual([thin.exits[0], thin.exits[2]].map(exit => Math.round(exit.cash * 100)), [5, 5]);
  await page.goto(baseURL.href);
  await ready(page, 'receipt', curated.address);
  // A reader zoom and a visible cursor make the product legible at presentation size.
  // Both are confined to this recorded browser context.
  await page.evaluate(() => {
    document.body.style.zoom = '1.18';
    const cursor = document.createElement('div');
    cursor.setAttribute('aria-hidden', 'true');
    cursor.setAttribute('popover', 'manual');
    cursor.style.cssText = [
      'position:fixed', 'inset:0 auto auto 0', 'margin:0', 'padding:0', 'border:0',
      'pointer-events:none', 'background:transparent', 'overflow:visible', 'width:24px',
      'height:32px', 'z-index:2147483647', 'transform:translate(-100px,-100px)',
      'filter:drop-shadow(0 2px 2px #0005)', 'line-height:0',
    ].join(';');
    cursor.innerHTML = '<svg viewBox="0 0 24 32" width="24" height="32" aria-hidden="true"><path d="M2 2 L2 25 L8 20 L13 30 L17 28 L12 18 L21 17 Z" fill="#17251e" stroke="white" stroke-width="2" stroke-linejoin="round"/></svg>';
    document.documentElement.append(cursor);
    cursor.showPopover();
    let lastDialog = null;
    document.addEventListener('pointermove', event => {
      const active = document.querySelector('dialog[open]');
      if (active !== lastDialog) {
        cursor.hidePopover();
        cursor.showPopover();
        lastDialog = active;
      }
      cursor.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)';
    }, { capture: true });
    document.addEventListener('pointerdown', () => {
      cursor.firstElementChild.animate([{ opacity: .22 }, { opacity: 1 }], { duration: 300 });
    }, { capture: true });
  });
  await page.mouse.move(150, 200);
  await page.evaluate(() => document.fonts.ready);
  const session = await context.newCDPSession(page);
  const frames = [];
  const writes = [];
  let start;
  let ended = false;
  let count = 0;
  let firstFrame;
  const first = new Promise(resolve => { firstFrame = resolve; });
  session.on('Page.screencastFrame', event => {
    void session.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {});
    if (ended) return;
    const instant = performance.now();
    if (start == null) start = instant;
    const t = (instant - start) / 1000;
    if (t >= timing.duration) return;
    const relative = 'frames/' + String(++count).padStart(5, '0') + '.jpg';
    frames.push({ t, relative });
    writes.push(writeFile(path.join(work, relative), Buffer.from(event.data, 'base64')));
    firstFrame();
  });
  await session.send('Page.startScreencast', {
    format: 'jpeg', quality: 95, maxWidth: 1920, maxHeight: 960, everyNthFrame: 1,
  });
  await first;

  const point = { x: 150, y: 200 };
  async function move(locator, { x = 0.50, y = 0.55 } = {}) {
    await locator.waitFor({ state: 'visible' });
    const offscreen = await locator.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top < 80 || r.bottom > innerHeight - 70;
    });
    if (offscreen) {
      await locator.evaluate(el => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await delay(650);
    }
    const box = await locator.boundingBox();
    assert(box);
    const end = { x: box.x + box.width * x, y: box.y + box.height * y };
    const from = { ...point };
    for (let step = 1; step <= 14; step++) {
      const phase = step / 14;
      const ease = phase * phase * (3 - 2 * phase);
      await page.mouse.move(from.x + (end.x - from.x) * ease, from.y + (end.y - from.y) * ease);
      await delay(13);
    }
    Object.assign(point, end);
  }

  async function at(sceneIndex, within, action) {
    const scene = timing.scenes[sceneIndex];
    const due = start + (scene.start + within) * 1000;
    await delay(Math.max(0, due - performance.now()));
    await action();
    assert(performance.now() < start + (scene.end + 1) * 1000, 'Scene overran: ' + scene.title);
  }

  const receipt = page.getByTestId('receipt');
  const nutrition = page.getByTestId('nutrition');
  const row = receipt.locator('.freeze-alert[data-mint="' + token.mint + '"]');
  await at(0, 1.3, () => move(page.locator('#hero-title'), { x: .45, y: .7 }));
  await at(0, 7.9, async () => {
    const choice = page.getByTestId('example').first();
    await move(choice);
    await choice.click();
    await ready(page, 'receipt', curated.address);
  });
  await at(1, 1.0, () => move(receipt.locator('.paper-line').first(), { x: .90 }));
  await at(1, 6.1, () => move(receipt.locator('.big-cash'), { x: .43, y: .65 }));
  await at(1, 11.3, () => move(receipt.locator('.gap-row'), { x: .90 }));
  await at(2, .8, () => move(receipt.locator('.credit').first()));
  await at(2, 3.5, async () => {
    const sources = page.getByRole('button', { name: 'Source details' });
    await move(sources);
    await sources.click();
    await page.locator('dialog[open] .source-row').first().waitFor();
  });
  await at(2, 8.6, async () => {
    await page.getByRole('button', { name: 'Close dialog' }).click();
    await move(page.getByTestId('refresh'));
  });
  await at(3, .6, async () => {
    await move(row, { x: .27 });
    await row.click();
    await ready(page, 'nutrition', token.mint);
  });
  await at(3, 3.5, () => move(nutrition.locator('.fda-grade'), { x: .9 }));
  await at(3, 7.8, async () => {
    const depth = nutrition.locator('.factor summary').first();
    await move(depth, { x: .36 });
    await depth.click();
  });
  await at(4, 1.0, async () => {
    const authority = nutrition.locator('.factor summary').filter({ hasText: /authority/i }).first();
    await move(authority, { x: .30 });
    const open = await authority.evaluate(element => element.parentElement.open);
    if (!open) await authority.click();
  });
  await at(4, 5.3, () => move(nutrition.locator('.warning.freeze').first(), { x: .41 }));
  const exits = nutrition.locator('.exit-table tbody tr');
  await at(5, .4, async () => {
    const selector = page.getByRole('combobox', { name: 'Choose token' });
    await move(selector);
    await selector.selectOption(thin.mint);
    await ready(page, 'nutrition', thin.mint);
  });
  await at(5, 3.2, () => move(exits.nth(0), { x: .54 }));
  await at(5, 7.7, () => move(exits.nth(2), { x: .54 }));
  await at(6, .5, async () => {
    const preview = page.getByTestId('share');
    await move(preview);
    await preview.click();
    await ready(page, 'export-preview');
  });
  let downloaded;
  await at(6, 3.7, async () => {
    const save = page.getByTestId('preview-png');
    await move(save);
    [downloaded] = await Promise.all([page.waitForEvent('download'), save.click()]);
  });
  await delay(Math.max(0, start + timing.duration * 1000 - performance.now()));
  ended = true;
  await session.send('Page.stopScreencast');
  await Promise.all(writes);
  await savePng(downloaded, 'filmed-label.png');
  assert.deepEqual(errors, { console: 0, page: 0 });
  assert(frames.length >= 40, 'The browser should have captured the seven real interactions.');
  const list = ['ffconcat version 1.0'];
  for (let i = 0; i < frames.length; i++) {
    const next = frames[i + 1]?.t ?? timing.duration;
    list.push("file '" + frames[i].relative + "'", 'option framerate 1000',
      'duration ' + Math.max(.001, next - frames[i].t).toFixed(6));
  }
  list.push("file '" + frames.at(-1).relative + "'", 'option framerate 1000');
  await writeFile(path.join(work, 'frames.ffconcat'), list.join('\n') + '\n');
  await writeFile(path.join(work, 'record.json'), JSON.stringify({
    frames: frames.length, duration: timing.duration, source: 'Playwright Chromium compositor',
    viewport: [1920, 960], wallet: curated.address, mints: [token.mint, thin.mint], errors,
  }, null, 2));
  console.log('Recorded ' + frames.length + ' real browser frames across seven narrated scenes.');
} finally {
  await browser.close();
}
