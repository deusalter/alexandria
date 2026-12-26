#!/usr/bin/env node
// Something comes while you read far down among your days. The day you are at stays where it is on the screen, however
// long today has grown and however few of the days above it had been drawn.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitInPage } from './ui-harness.mjs';

const runner = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-day-in-sight-')), yours = path.join(dir, 'memory', 'yours');
const iso = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
fs.mkdirSync(yours, { recursive: true });
for (let n = 1; n < 85; n++) {
  const d = iso(new Date(2025, 0, n));
  fs.writeFileSync(path.join(yours, `${d}-entry.md`), `---\nid: h-${d}\ndate: ${d}\ntitle: ${d}\nkind: journal\n---\n\n${Array.from({ length: 1 + n % 4 }, () => 'The tide went out and the boats lay on the shingle. '.repeat(2 + n * 7 % 11)).join('\n\n')}\n`);
}
let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const post = async (body) => { const today = iso(new Date()), r = await fetch(srv.baseUrl + '/api/memory', { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ date: today, title: today, body }) }); if (!r.ok) throw new Error(await r.text()); };
  const errors = [], ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.setDefaultTimeout(patient(15000)); page.on('pageerror', (e) => errors.push(e.message));
  /** Where a day stands on the screen; without one, the first day whose name is seen. */
  const day = (id = null) => page.evaluate((id) => { const top = document.querySelector('.db.scroller').getBoundingClientRect().top, x = [...document.querySelectorAll('.db-day')].find((x) => id ? x.dataset.id === id : x.getBoundingClientRect().top >= top); return { id: x.dataset.id, y: Math.round(x.getBoundingClientRect().top) }; }, id);
  const still = () => page.evaluate(async () => { let was = NaN, same = 0; const s = () => document.querySelector('.db.scroller').scrollTop; for (let i = 0; i < 200 && same < 6; i++) { await new Promise(requestAnimationFrame); same = s() === was ? same + 1 : 0; was = s(); } });
  let n = 0;
  /** Reads down to the day so far on (at once, or by the wheel), lets something come, and says how far that day moved. */
  async function moved(come) {
    await still(); const was = await day(), mark = 'Lamp oil ' + ++n + '.'; await come(mark);
    await waitInPage(page, (t) => document.querySelector('.db.scroller')?.textContent.includes(t), mark); await still();
    const now = await day(was.id); if (Math.abs(now.y - was.y) > 3) throw new Error(`${was.id} stood at ${was.y} and stands at ${now.y}; at the top is ${(await day()).id}`);
  }
  for (const theme of ['mordant', 'fairsheet', 'proof']) {
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}#human-memory`);
    await waitInPage(page, () => document.querySelectorAll('.db-day').length > 80);
    const to = (id) => page.evaluate((id) => { document.activeElement?.blur(); document.querySelector(`.db-day[data-id="${id}"]`).scrollIntoView(); }, id);
    await runner.check(`${theme}: a note comes in, and the day you went to stays`, async () => { await to('h-2025-01-20'); await moved(post); });
    await runner.check(`${theme}: a very long one, too`, async () => { await to('h-2025-02-20'); await moved((t) => post(t + '\n\n' + 'And then it rained all night. '.repeat(1500))); });
    await runner.check(`${theme}: by the wheel, in the middle of a day`, async () => { await to('h-2025-03-10'); await page.mouse.move(700, 500); for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 430); await moved(post); });
    await runner.check(`${theme}: at the end of that long day`, async () => {
      const at = () => page.evaluate(() => { const x = [...document.querySelectorAll('.db-day')].find((x) => x.offsetHeight > 6000); return { end: Math.round(x.getBoundingClientRect().bottom), id: x.dataset.id }; });
      await page.evaluate(() => { document.activeElement?.blur(); const all = [...document.querySelectorAll('.db-day')], x = all.find((x) => x.textContent.length > 20000); x.style.contentVisibility = 'visible'; all[all.indexOf(x) + 1].scrollIntoView(); document.querySelector('.db.scroller').scrollTop -= 500; }); await still();
      const was = await at(), mark = 'Wicks ' + ++n + '.'; await post(mark); await waitInPage(page, (t) => document.querySelector('.db.scroller')?.textContent.includes(t), mark); await still();
      const now = await at(); if (now.id !== was.id || Math.abs(now.end - was.end) > 3) throw new Error(`it ended at ${was.end} and ends at ${now.end}`);
    });
    await runner.check(`${theme}: one that came while you were in Settings, when you go back`, async () => { await to('h-2025-02-10'); await moved(async (t) => { await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForSelector('.page.settings'); await post(t); await page.waitForTimeout(700); await page.goBack(); await page.waitForSelector('.db.scroller'); }); });
    await runner.check(`${theme}: another light`, async () => { await to('h-2025-02-10'); await moved(async (t) => { await post(t); await waitInPage(page, (t) => document.querySelector('.db.scroller')?.textContent.includes(t), t); await page.evaluate(async () => (await import('/ui/js/router.js')).redraw()); }); });
  }
  await runner.check('a folder you left at its top is at its top when you come back, whatever you had opened in it before', async () => {
    for (let n = 100; n < 180; n++) { fs.mkdirSync(path.join(dir, 'memory/notes/Harbour'), { recursive: true }); fs.writeFileSync(path.join(dir, `memory/notes/Harbour/Mole ${n}.md`), 'The lamp is out.\n'); }
    const top = () => page.evaluate(() => document.querySelector('.fp')?.scrollTop), rows = () => waitInPage(page, () => document.querySelectorAll('.fp-row').length === 80), settle = () => page.evaluate(async () => { for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame); });
    await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/f/Harbour`); await rows();
    await page.evaluate(() => document.querySelectorAll('.fp-row')[60].scrollIntoView()); await settle(); await page.evaluate(() => document.querySelectorAll('.fp-row')[62].click()); await page.waitForSelector('.ns'); await page.goBack(); await rows(); await settle(); if (await top() < 1000) throw new Error('you are not back at the note you opened: ' + await top());
    await page.evaluate(() => { document.querySelector('.fp').scrollTop = 0; }); await settle(); await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForSelector('.page.settings'); await page.goBack(); await rows(); await settle(); if (await top()) throw new Error('you are at ' + await top());
  });
  await runner.check('no errors in the page', async () => { if (errors.length) throw new Error(errors.join(' | ')); });
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
