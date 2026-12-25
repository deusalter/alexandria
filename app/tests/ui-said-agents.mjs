#!/usr/bin/env node
// The agents' places by keyboard and by ear: one claim is the heading of its page and is heard with the answers to it,
// a new errand and a page that is not there have a heading, and with letters twice as large everything can be reached.
import fs from 'node:fs';
import path from 'node:path';
import { EAR, listen, stillReading, twice } from './ear.mjs';
import { MOCK_AGENTS, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = await startRealServer();
const errors = [], at = (name) => path.join(srv.archiveDir, name), put = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
const { texts: [c1, c2] } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
const CLAIMS = ['Fixed marks on rock always precede soundings at sea.', 'You read a chapter twice before marking it.', ...Array.from({ length: 12 }, (_, i) => `You came back to the harbour ${i + 2} times.`)];
put('memory/agents/claude/claims.jsonl', CLAIMS.map((claim, i) => JSON.stringify({ id: 'am-' + (i + 1), kind: 'understanding', agent: 'claude', title: claim, claim, text: claim, confidence: .9 - i / 100, status: 'active', updated: '2026-12-20', evidence: [[c1 + ':1', 'mark cut into stone', true], [c2 + ':1', 'an empty bay where soundings stop', false]].slice(0, 2 - i).map(([ref, quote, yes]) => ({ ref, quote, for: yes })) })).join('\n') + '\n');
put('discoveries/d-001.json', JSON.stringify({ id: 'd-001', agent: 'claude', status: 'new', date: '2026-12-22', title: 'Pencil marks in fog', thesis: 'Pencil soundings record honest uncertainty.', explanation: 'White paper with a pencil date.', wrongIf: 'Pencil was merely cheaper.', strength: .85, nodes: [{ ref: c1 + ':1', quote: 'mark cut into stone' }, { ref: c2 + ':1', quote: 'an empty bay where soundings stop' }] }));
srv = await srv.restart();

const browser = await launchBrowser({ args: EAR });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page);
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' });
  await page.waitForSelector('.page.library');
  const go = async (hash, sel) => { await ear.said(); await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); return (await ear.said({ quiet: 500, some: true })).filter((l) => !stillReading(l)); };
  const headings = () => page.evaluate(() => [...document.querySelectorAll('h1, [role=heading][aria-level="1"]')].filter((e) => e.getClientRects().length).map((e) => e.textContent));

  await runner.check('One claim is the heading of its page, and is heard with the answers to it', async () => {
    const heard = await go('#agent-memory/claude/am-1', '.claim');
    equal(await headings(), [CLAIMS[0]], 'headings'); ok(!twice(heard).length, 'twice: ' + JSON.stringify(heard));
    const group = page.getByRole('group', { name: CLAIMS[0] }); equal(await group.getByRole('button').allTextContents(), ['That is right', 'Not so', 'Forget it'], 'answers');
    await page.focus('.fd-step button:last-child'); await page.keyboard.press(']'); await page.waitForSelector('.claim[data-id=am-2]'); equal(await headings(), [CLAIMS[1]], 'the next one');
  });

  await runner.check('What you answer to a claim is said, and the keyboard stays with it', async () => {
    await go('#agent-memory/claude/am-1', '.claim'); const on = () => page.evaluate(() => document.activeElement.textContent), press = async (name) => { await page.getByRole('button', { name, exact: true }).focus(); await ear.said(); await page.keyboard.press('Enter'); return ear.said({ quiet: 700, some: true }); };
    const heard = await press('That is right'); equal(await on(), 'That is right', 'after That is right'); ok(await page.$eval('.th-acts .on', (e) => e.ariaPressed === 'true'), 'pressed'); ok(!twice(heard).length, 'twice: ' + JSON.stringify(heard));
    const back = await press('That is right'); await page.waitForTimeout(900); back.push(...await ear.said()); ok(!twice(back).length, 'taken back twice: ' + JSON.stringify(back)); equal([await on(), await page.$eval('.th-acts button', (e) => e.ariaPressed)], ['That is right', 'false'], 'taken back');
    await press('Not so'); await page.keyboard.type('Only at night.'); await page.keyboard.press('Tab'); equal(await on(), 'Save', 'the next'); await page.keyboard.press('Escape'); await page.waitForSelector('.cm-slip', { state: 'hidden' }); equal(await on(), 'Not so', 'after Escape');
  });

  await runner.check('An index of discoveries, and discoveries that cannot be read, have a heading', async () => {
    await go('#discovery/new', '.ix'); equal(await headings(), ['New'], 'the index');
  });

  await runner.check('A new errand, an errand and a conversation that are not there have a heading', async () => {
    for (const [hash, sel, name] of [['#errands/new', '.en-ask', 'New errand'], ['#errands/e-gone', '.mind-empty', 'That errand is not here.'], ['#two/c-gone', '.mind-empty', 'That conversation is not here.']]) { await go(hash, sel); equal(await headings(), [name], hash); }
  });

  await runner.check('Escape takes back "Why not?" from its buttons too', async () => {
    await go('#discovery/d-001', '.thought'); await page.locator('.th-acts button', { hasText: 'Contest' }).first().focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.th-slip:not([hidden])');
    await page.locator('.th-slip button', { hasText: 'Cancel' }).focus(); await page.keyboard.press('Escape'); await page.waitForSelector('.th-slip', { state: 'hidden' });
    ok(await page.evaluate(() => location.hash === '#discovery/d-001' && document.activeElement.textContent === 'Contest'), 'it stays with Contest');
  });

  await runner.check('All of an agent\'s memory can be reached, with letters twice as large as well', async () => {
    const above = () => page.evaluate(() => { const v = document.querySelector('.voices'); v.scrollTop = 0; return [...v.querySelectorAll('h2, .mbt')].filter((x) => x.getBoundingClientRect().top < v.getBoundingClientRect().top - 1).length; });
    for (const size of ['', '32px']) for (const hash of ['#agent-memory', '#agent-memory/claude', '#agent-memory/codex']) {
      await page.evaluate((s) => { document.documentElement.style.fontSize = s; }, size); await go(hash, '.vc-read'); equal(await above(), 0, 'above ' + hash + ' ' + size); await page.mouse.move(640, 500); await page.mouse.wheel(0, 20000);
      const cut = () => page.evaluate(() => { const v = document.querySelector('.voices'), last = [...v.querySelectorAll('.vc')].reduce((m, x) => Math.max(m, x.lastElementChild.getBoundingClientRect().bottom), 0);
        return { below: last > innerHeight, wide: [...v.querySelectorAll('.cl-say > span, .vc-read')].filter((x) => x.getBoundingClientRect().right > x.closest('.vc').getBoundingClientRect().right + 1).length }; });
      await page.waitForFunction(() => { const v = document.querySelector('.voices'); return v.scrollHeight - v.clientHeight - v.scrollTop < 2; }); equal(await cut(), { below: false, wide: 0 }, hash + ' ' + size);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  });

  await runner.check('What speaks for a claim and against it is read whole, in every window and with long words', async () => {
    const long = ' An extraordinary misunderstanding, remembering the passage where understanding begins.';
    for (const size of ['', '32px']) for (const [id, sides] of [['am-1', 2], ['am-2', 1]]) for (const [width, height] of [[800, 600], [860, 800], [1000, 800], [1280, 800], [1520, 800], [1720, 1080], [1920, 1080], [2560, 1440]]) {
      await page.evaluate((s) => { document.documentElement.style.fontSize = s; }, size); await page.setViewportSize({ width, height }); for (const [hash, sel] of [['#agent-memory', '.vc-read'], ['#agent-memory/claude/' + id, '.claim .ev-of']]) { await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); }
      const is = await page.$$eval('.cm-side', (l, more) => l.filter((x) => x.querySelector('.ev-of')).map((x) => {
        x.querySelector('.ev-words, q').append(more); const ev = x.querySelector('.ev'), box = ev.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(ev);
        return { room: Math.round(x.clientWidth / parseFloat(getComputedStyle(x.querySelector('q')).fontSize)), cut: [...range.getClientRects()].filter((r) => r.left < box.left - 1 || r.right > box.right + 1).length, over: ev.scrollWidth - ev.clientWidth };
      }), long);
      ok(is.length === sides && is.every((x) => x.room >= 9 && !x.cut && x.over < 2), `${id} at ${width} ${size}: ${JSON.stringify(is)}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 }); await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  });

  await runner.check('No errors in the page', async () => equal(errors, [], 'errors'));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
