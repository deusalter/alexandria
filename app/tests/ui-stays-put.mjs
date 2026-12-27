#!/usr/bin/env node
// What you were at stays: your place among the days when a note comes from elsewhere, the name you had come to in an empty
// Reader, the classic you had gone on to, and one quick note where you wrote one. What comes after you have gone on is said.
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition, waitInPage } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, pageErrors = [];
const [empty, days, browser] = await Promise.all([startRealServer(), startRealServer(), launchBrowser()]);
const post = async (at, body) => { const r = await fetch(days.baseUrl + at, { method: 'POST', headers: { 'Content-Type': 'application/json', ...days.headers }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(at + ': ' + await r.text()); return r.json(); };
async function open(srv, hash, { size = [1280, 800], theme = 'mordant' } = {}) {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, reducedMotion: 'reduce' }); await authenticateContext(page.context(), srv);
  page.on('pageerror', (e) => pageErrors.push(e.message)); page.setDefaultTimeout(15000);
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=${theme}&light=day&nohint${hash}`, { waitUntil: 'load' }); return page;
}

try {
  await Promise.all([
    runner.check('a note that comes from elsewhere leaves you where you were among your days', async () => {
      for (let i = 1; i < 25; i++) await post('/api/memory', { date: `2026-03-${String(i).padStart(2, '0')}`, title: 'Day ' + i, body: 'The boats lay on the shingle and nobody went near them. '.repeat(6) });
      const page = await open(days, '#human-memory'); await page.waitForSelector('.db-day[data-date="2026-03-02"]');
      const top = () => page.evaluate(() => document.querySelector('.db.scroller').scrollTop);
      await page.evaluate(() => { document.activeElement.blur(); document.querySelector('.db.scroller').scrollTop = 1200; }); await waitForCondition(async () => await top() === 1200, 'the days do not scroll');
      const d = new Date(), today = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
      await post('/api/memory', { date: today, title: today, body: 'Buy lamp oil.' });
      await waitInPage(page, () => /Buy lamp oil/.test(document.querySelector('.db.scroller')?.textContent || ''), null, 'the note does not come');
      await waitForCondition(async () => Math.abs(await top() - 1200) < 150, 'you are taken away'); await page.waitForTimeout(400); ok(Math.abs(await top() - 1200) < 150, 'and stay there: ' + await top()); await page.close();
      // Now today has words: the app has put the caret at their end by itself, and you read on further down.
      const again = await open(days, '#human-memory'); await waitInPage(again, () => document.activeElement?.matches('.today textarea'), null, 'the caret is not at the end of today');
      const now = () => again.evaluate(() => document.querySelector('.db.scroller').scrollTop); await again.mouse.move(700, 500); await again.mouse.wheel(0, 1500); await waitForCondition(async () => await now() === 1500, 'the wheel does nothing');
      await post('/api/memory', { date: today, title: today, body: 'And wicks.' }); await waitInPage(again, () => /And wicks/.test(document.querySelector('.db.scroller')?.textContent || ''), null, 'the second does not come');
      await waitInPage(again, () => document.activeElement?.matches('.today textarea'), null, 'the caret is lost'); await again.waitForTimeout(500); ok(Math.abs(await now() - 1500) < 150, 'with the caret in today you are taken to ' + await now()); await again.close();
    }),
    runner.check('in an empty Reader one name has the line, also in another width; the ring is whole, and a low window shows every name', async () => {
      const page = await open(empty, '#reader'); await page.waitForSelector('.first-book.here'); const list = page.locator('.first-list'), lines = page.locator('.first-row i svg');
      await list.focus(); for (let i = 1; i < 5; i++) { await page.keyboard.press('ArrowDown'); await waitInPage(page, (n) => document.querySelectorAll('.first-row')[n].querySelector('svg'), i); }
      ok(await list.evaluate((el) => { const o = getComputedStyle(el); return parseFloat(o.outlineWidth) > 0 && parseFloat(o.outlineOffset) + parseFloat(o.outlineWidth) <= .5; }), 'the ring lies under the page beside it');
      const wide = () => lines.first().evaluate((el) => el.getBoundingClientRect().width), was = await wide(); await page.setViewportSize({ width: 1000, height: 560 });
      await waitForCondition(async () => await lines.count() && Math.abs(await wide() - was) > 20, 'the line does not follow'); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); ok(await lines.count() === 1, `${await lines.count()} names have a line`);
      const cut = await list.evaluate((el) => [...el.children].filter((x) => x.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom + 1).map((x) => x.textContent)); ok(!cut.length, 'below the edge: ' + cut.join(', ')); await page.close();
    }),
    runner.check('back among the ten classics, the one you had gone on to is in hand', async () => {
      const page = await open(empty, '#library/classics?book=walden'), title = () => page.locator('.lib-title').innerText().catch(() => ''); await waitForCondition(async () => await title() === 'Walden', 'Walden is not in hand');
      await page.keyboard.press('ArrowRight'); await waitForCondition(async () => /^Leaves/.test(await title()), 'the next is not'); await page.evaluate(() => { location.hash = '#settings'; }); await page.waitForSelector('.page.settings');
      await page.goBack(); await page.waitForSelector('.lib-title'); ok(/^Leaves/.test(await title()), await title() + ' is in hand'); await page.close();
    }),
    runner.check('a quick note sent twice in a hurry is one note', async () => {
      const page = await browser.newPage(); await authenticateContext(page.context(), days); page.on('pageerror', (e) => pageErrors.push(e.message)); const sent = [], free = [];
      await page.route('**/api/memory', async (r) => { if (r.request().method() !== 'POST') return r.continue(); sent.push(r.request().postDataJSON().body); await new Promise((go) => free.push(go)); await r.fulfill({ json: { entry: { id: 'h-' + sent.length } } }); });
      await page.goto(days.baseUrl + '/ui/quick-note.html', { waitUntil: 'load' }); const box = page.locator('#qn-body');
      await box.fill('Lamp oil.'); await box.press('Escape'); await waitForCondition(() => sent.length === 1, 'nothing is sent');
      await box.press('End'); await box.pressSequentially(' And wicks.'); await box.press('Escape'); free[0](); await waitForCondition(() => sent.length === 2, 'what you added is not sent');
      await box.press('Escape'); await page.waitForTimeout(300); for (const go of free) go(); await waitForCondition(async () => await box.inputValue() === '', 'it is not done'); ok(sent.length === 2, 'sent: ' + JSON.stringify(sent)); await page.close();
    }),
    runner.check('a long name in one piece stays inside what the app tells you', async () => {
      const page = await open(empty, '#settings'); await page.waitForSelector('.page.settings'); await page.evaluate(async (name) => (await import('/ui/js/pieces.js')).toast(`View “${name}” restored.`, 9000), 'abcdefghij'.repeat(14));
      const [all, room] = await page.locator('#toast').evaluate((el) => [el.scrollWidth, el.clientWidth]); ok(all <= room, `${all} in ${room}`); await page.close();
    }),
  ]);
  await runner.check('a classic that comes when you have gone on to your shelf is said there', async () => {
    const added = await fetch(empty.baseUrl + '/api/starters/phaedrus', { method: 'POST', headers: empty.headers }); ok(added.ok, 'Phaedrus: ' + added.status);
    const page = await open(empty, '#library/classics?book=walden'); await waitForCondition(async () => await page.locator('.lib-title').innerText().catch(() => '') === 'Walden', 'Walden is not in hand');
    await page.evaluate(() => { window.heard = []; const say = document.getElementById('say'); new MutationObserver(() => say.textContent && heard.push(say.textContent)).observe(say, { subtree: true, childList: true, characterData: true }); });
    let go; const held = new Promise((r) => { go = r; }); await page.route('**/api/starters/walden', async (r) => { await held; await r.continue(); });
    await Promise.all([page.waitForRequest('**/api/starters/walden'), page.locator('.lib-act').click()]); await page.evaluate(() => { location.hash = '#library'; }); await waitInPage(page, () => document.querySelector('.lib-lead h1')?.textContent !== 'Ten classics'); go();
    await waitInPage(page, () => heard.some((x) => /Walden added to your books/.test(x)), null, 'nothing is said'); await page.close();
  });
  await runner.check('zero uncaught page errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await Promise.all([empty.stop(), days.stop()]); }
process.exit(runner.finish() ? 1 : 0);
