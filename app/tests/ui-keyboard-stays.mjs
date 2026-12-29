#!/usr/bin/env node
// What you did by keyboard leaves the keyboard where you can go on, and is said once; and nothing it can come to lies unseen
// under something else.
import { EAR, listen, stillReading, twice } from './ear.mjs';
import { proposeNote } from '../server/memory/index.mjs';
import { MOCK_AGENTS, authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';
import fs from 'node:fs';
import path from 'node:path';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, equal = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
let srv = await startRealServer();
const errors = [], post = (at, body) => fetch(srv.baseUrl + at, { method: 'POST', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }).then(async (r) => { ok(r.ok, `${at}: ${r.status}`); return r.json(); });
const { work, texts: [ch1] } = await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick' }), 'soundings.epub');
for (const title of ['Anchor', 'Bell', 'Current']) { await post('/api/notes/file', { folder: '', title, content: 'One hour.\n' }); await post('/api/notes/trash', { path: title + '.md' }); }
const { manuscript } = await post('/api/manuscripts', { title: 'Slack Water', kind: 'novel' }), names = 'Mara met Tobin at the pier. Tobin waved, and Mara laughed. Then Mara asked Tobin about the tide, and Tobin told Mara.\n\n';
await fetch(`${srv.baseUrl}/api/manuscripts/${manuscript.id}/chapters/1`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify({ title: 'Low', text: names.repeat(4) }) });
const quote = 'mark cut into stone', date = '2026-12-20T10:00:00.000Z', summons = path.join(srv.archiveDir, 'summons'); fs.mkdirSync(summons, { recursive: true });
fs.writeFileSync(path.join(summons, 's-1.json'), JSON.stringify({ id: 's-1', agent: 'claude', date, prompt: 'Which mark?', anchor: { textId: ch1, block: `${ch1}:1`, quote }, response: ['The benchmark.'], turns: [{ id: 't1', by: 'you', text: 'Which mark?', date, status: 'done' }, { id: 't2', by: 'claude', text: 'The benchmark.', date, status: 'done' }] }));
for (const [n, quote] of [[0, 'Every coast'], [1, 'The surveyors'], [2, 'When fog']]) await post('/api/annotations', { textId: ch1, block: `${ch1}:${n + 1}`, start: 0, end: quote.length, quote, kind: 'note', note: `Note ${n}` });
srv = await srv.restart();
await proposeNote(srv.archiveDir, 'claude', { target: `${ch1}:1`, textId: ch1, workId: work.id, quote, note: 'He says it twice.', source: 'external-mcp' });

const browser = await launchBrowser({ args: EAR });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), ear = await listen(page);
  page.setDefaultTimeout(process.env.CI ? 30000 : 8000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: MOCK_AGENTS }));
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#library`, { waitUntil: 'load' }); await page.waitForSelector('.page.library');
  const heard = async () => (await ear.said({ quiet: 500, some: true })).filter((l) => !stillReading(l));
  const go = async (hash, sel) => { await page.evaluate((h) => window.AX.go(h), hash); await page.waitForSelector(sel); await heard(); };
  const name = () => page.evaluate(() => document.activeElement.computedName);

  await runner.check('A note put back from the trash is said by its name, and leaves you at the one that takes its place', async () => {
    await go('#human-memory/trash', '.tr-row'); const rows = await page.$$eval('.tr-row > button', (all) => all.map((e) => e.computedName));
    equal([...rows].sort(), ['Put back Anchor', 'Put back Bell', 'Put back Current'], 'the buttons');
    await page.locator('.tr-row > button').nth(1).focus(); await ear.said(); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('.tr-row').length === 2);
    const said = await heard(); ok(said.includes(`¶ “${rows[1].slice(9)}” is back.`) && !twice(said).length, JSON.stringify(said)); equal(await name(), rows[2], 'the next');
    await page.keyboard.press('Enter'); await page.waitForFunction(() => document.querySelectorAll('.tr-row').length === 1); await page.waitForFunction((n) => document.activeElement.computedName === n, rows[0]);
    await page.keyboard.press('Enter'); await page.waitForSelector('.nothing'); await page.waitForFunction(() => document.activeElement.id === 'main');
  });

  await runner.check('A note you delete on the page of your marks leaves you at the next, and one you change at itself', async () => {
    await go('#human-memory/marks', '.live-note-del'); const at = () => page.evaluate(() => { const e = document.activeElement, r = e.closest('.db-note'); return r && `${e.textContent}, ${r.querySelector('.mk-you').textContent}`; }), stands = (what) => page.waitForFunction((what) => { const e = document.activeElement; return `${e.textContent}, ${e.closest('.db-note')?.querySelector('.mk-you').textContent}` === what; }, what).catch(async () => { throw new Error(`the keyboard is at ${await at()}, not at ${what}`); });
    const order = await page.$$eval('.db-note .mk-you', (all) => all.map((e) => e.textContent)); equal(order.length, 3, 'notes');
    const button = (word, i) => page.locator('.db-note', { hasText: order[i] }).getByRole('button', { name: word });
    await button('Edit', 1).focus(); await page.keyboard.press('Enter'); await page.keyboard.type(' more'); await page.keyboard.press('Enter'); await stands(`Edit, ${order[1]} more`);
    await button('Delete', 1).focus(); await page.keyboard.press('Enter'); await stands(`Delete, ${order[2]}`); await page.keyboard.press('Enter'); await stands(`Delete, ${order[0]}`);
    await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.querySelector('.live-note-del') && document.activeElement.id === 'main');
  });

  await runner.check('Your name on the Export page is kept by Enter, and you are still in its field', async () => {
    await go(`#export/${manuscript.id}`, '.press-by'); await page.focus('.press-by'); await page.keyboard.type('Ann Lee');
    const kept = page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes(manuscript.id)); await page.keyboard.press('Enter'); ok((await kept).ok(), 'not kept');
    equal(await name(), 'Author', 'the keyboard');
    // Written on while the first of it is being kept: all of it is kept.
    const byline = () => JSON.parse(fs.readFileSync(path.join(srv.archiveDir, 'manuscripts', manuscript.id, 'manuscript.json'), 'utf8')).byline, slow = async (r) => { if (r.request().method() !== 'GET') await new Promise((then) => setTimeout(then, 500)); await r.fallback(); };
    await page.route('**/api/manuscripts/**', slow); await page.keyboard.type('-Moss'); await page.keyboard.press('Enter'); await page.keyboard.type(' Jr'); await page.keyboard.press('Tab');
    for (let i = 0; i < 60 && byline() !== 'Ann Lee-Moss Jr'; i++) await page.waitForTimeout(100);
    equal(byline(), 'Ann Lee-Moss Jr', 'the archive'); await page.unroute('**/api/manuscripts/**', slow);
    await page.focus('.press-by'); await page.keyboard.type('x'); await page.keyboard.press('Escape'); equal([await name(), await page.inputValue('.press-by')], ['Author', 'Ann Lee-Moss Jr'], 'Esc takes back what is not kept'); await page.keyboard.press('Escape'); equal(await name(), 'Pages', 'and then leaves the field');
  });

  await runner.check('A proposed note you leave is said to be left once, and Undo has the keyboard', async () => {
    await go('#proposed', '.ec.on'); await page.locator('.ec-acts button', { hasText: 'Leave' }).focus(); await ear.said(); await page.keyboard.press('Enter'); await page.waitForSelector('.ec.on[data-state=left]');
    const said = await heard(); equal(said.filter((l) => l.startsWith('¶')), ['¶ Left'], 'said'); equal(await name(), 'Undo', 'the keyboard');
  });

  await runner.check('What lies under Contents in the Reader is no place for the keyboard, and is there again when it closes', async () => {
    await go(`#reader/${ch1}`, '.margin.left .gloss-toggle'); const shown = () => page.$eval('.margin.left .gloss-toggle', (e) => e.checkVisibility({ visibilityProperty: true }));
    ok(await shown(), 'not there at first'); await page.keyboard.press('Alt+c'); await page.waitForSelector('.page-panel:not([hidden])'); ok(!(await shown()), 'under the panel');
    const met = []; for (let i = 0; i < 20; i++) { await page.keyboard.press('Tab'); met.push(await name()); } ok(met.includes('Remove') || met.includes('Contents'), 'nothing was met: ' + met); ok(!met.includes('Reply'), 'met: ' + met);
    await page.focus('.page-panel .pp-find'); await page.keyboard.press('Escape'); ok(await shown(), 'afterwards');
  });

  await runner.check('People shows where the arrows begin, before you have gone to anybody', async () => {
    await go(`#studio/${manuscript.id}/01`, '.writing-page .cm-content'); await page.keyboard.press('Alt+o'); await page.waitForSelector('.pl-line .pl-name');
    const lined = () => page.$$eval('.pl-line .pl-name', (all) => all.filter((e) => getComputedStyle(e).textDecorationLine === 'underline').map((e) => e.textContent));
    const first = await lined(); equal(first.length, 1, 'lined: ' + first); await page.keyboard.press('ArrowDown'); equal(await lined(), first, 'the arrow goes there');
  });

  await runner.check('The cloth a book has looks different when the keyboard is on it', async () => {
    await go(`#library/${work.id}/details?edit=1`, '.det-cloth [aria-checked=true]'); const frame = () => page.$eval('.det-cloth [aria-checked=true]', (e) => { const s = getComputedStyle(e); return `${s.outlineStyle} ${s.outlineWidth}`; });
    const before = await frame(); await page.focus('.det-cloth [aria-checked=true]'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); ok(await page.evaluate(() => document.activeElement.matches('.det-cloth [aria-checked=true]')), 'not on it');
    ok((await frame()) !== before, before + ' both times');
  });

  await runner.check('No errors in the page', () => ok(!errors.length, errors.join('; ')));
} finally {
  await browser.close();
  await srv.stop(true);
}
process.exit(runner.finish() ? 1 : 0);
