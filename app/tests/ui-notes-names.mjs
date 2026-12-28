import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, launchBrowser, startRealServer } from './ui-harness.mjs';
import assert from 'node:assert/strict';

const srv = await startRealServer(), browser = await launchBrowser();
try {
  const dir = path.join(srv.archiveDir, 'memory/notes/Research');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'river-index.md'), words = '# River Index\n\nThe tide turns at noon.\n';
  fs.writeFileSync(file, words);
  const long = 'A very long field guide to the smaller rivers and waterways of the northern coast and the islands beyond the harbour';
  fs.writeFileSync(path.join(dir, long + '.md'), 'See [[river-index]].');
  await fetch(srv.baseUrl + '/api/notes/tree?sync=1', { headers: srv.headers });
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const p = await ctx.newPage();
  p.setDefaultTimeout(6000);
  for (const theme of ['proof', 'mordant', 'legenda']) for (const light of ['day', 'night']) for (const width of [1280, 1920]) {
    await p.setViewportSize({ width, height: width === 1280 ? 800 : 1080 });
    await p.goto(srv.baseUrl + '/ui/index.html?fresh&nohint&theme=' + theme + '&light=' + light + '#human-memory/n/Research/river-index.md');
    await p.waitForSelector('.ns-opening');
    await p.waitForSelector('.nc-note.on');
    await p.evaluate(() => document.fonts.ready);
    const row = p.locator('.nc-tree .nc-note', { hasText: long });
    await p.mouse.move(0, 0);
    const height = async () => (await row.boundingBox()).height;
    const small = await height();
    assert.equal(await p.locator('.ns-opening').innerText(), 'River Index');
    assert.equal(await p.locator('.sheet .is-name').isVisible(), false);
    // Exercise the crowded state without requiring a project or agent.
    await p.evaluate(() => {
      const folder = document.querySelector('.ns-folder'), work = document.querySelector('.ns-work');
      folder.hidden = work.hidden = false;
      folder.replaceChildren(Object.assign(document.createElement('span'), { textContent: 'Research' }));
      document.querySelector('.ns-back-count').textContent = '158 backlinks';
    });
    const metrics = await p.locator('.ns-head > :is(.ns-back-count, .ns-folder, .ns-work)').evaluateAll(els =>
      els.map(el => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight, el.getBoundingClientRect().top]));
    assert.equal(new Set(metrics.map(m => JSON.stringify(m))).size, 1);
    if (process.env.NOTES_SHOTS) await p.screenshot({ path: process.env.NOTES_SHOTS + '/' + theme + light + width + '.png' });
    await row.focus();
    assert.ok(await height() > small);
    const field = p.locator('.ns-head .ns-title');
    await field.focus();
    assert.equal(await field.inputValue(), 'river-index');
    await field.blur();
    assert.equal(fs.readFileSync(file, 'utf8'), words);
    console.log('PASS', theme, light, width);
  }
} finally { await browser.close(); await srv.stop(); }
