#!/usr/bin/env node
// Nothing holds all the words you remember: the places that hold most of them, close together, stand under Nearest.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, createSampleEpub, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); }, pageErrors = [];
const srv = await startRealServer(), browser = await launchBrowser();
const post = async (at, body, method = 'POST') => { const r = await fetch(srv.baseUrl + at, { method, headers: { 'Content-Type': 'application/json', ...srv.headers }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(at + ': ' + await r.text()); return r.json(); };
const plain = 'The boats lay on the shingle and nobody went near them. ';
await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Long Quay', author: 'Ada Wick', chapters: [
  { title: 'One', body: [plain, 'The pilot kept a crooked compass, and swore by it in every fog.', plain] },
  { title: 'Two', body: ['There was a pilot here once.', ...Array.from({ length: 30 }, () => plain.repeat(3)), 'A crooked street leads up from the water.', ...Array.from({ length: 30 }, () => plain.repeat(3)), 'He sold the compass.'] }] }), 'quay.epub');
const { manuscript } = await post('/api/manuscripts', { title: 'The Ferry', kind: 'novel' });
await post(`/api/manuscripts/${manuscript.id}/chapters/1`, { title: 'Low Water', text: `${plain}\n\nMy pilot has a compass that lies to him, and it is crooked besides, or so his daughters say when he is out of the house.` }, 'PUT');
await post('/api/notes/file', { path: 'People/Pilot.md', content: 'He is sixty.\n\nHis compass is crooked. He is a [[Harbour|pilot]] and will not mend it.\n' });
await post('/api/notes/file', { path: 'People/Smith.md', content: 'The smith mends a compass now and then.\n' });
for (let i = 0; i < 7; i++) await post('/api/notes/file', { path: `Many/Kiln ${i}.md`, content: `${'Again. '.repeat(i)}The kiln was lit with juniper.\n` });

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } }); await authenticateContext(page.context(), srv);
page.on('pageerror', (e) => pageErrors.push(e.message));
const list = () => page.locator('.fi-list > .fi-none, .fi-list > .fi-group, .fi-list > .fi-hit').evaluateAll((all) => all.map((r) => (r.matches('.fi-group') ? '# ' : '') + (r.querySelector('.fi-under') || r).innerText.replace(/\s+/g, ' ').trim()));
const type = async (text) => { if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(text); await page.waitForTimeout(100); await page.waitForSelector('.fi-list[aria-busy=false]'); return list(); };
const at = () => page.evaluate(() => decodeURIComponent(location.hash)), marks = (where) => page.locator(where + ' mark').evaluateAll((all) => [...new Set(all.flatMap((m) => m.innerText.toLowerCase().split(/\s+/)))].sort().join(' '));

try {
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings`, { waitUntil: 'load' }); await page.waitForSelector('.page.settings');

  await runner.check('the places that hold most of what you remember stand under Nearest, those with the words closest together first', async () => {
    const got = await type('the pilots crooked compass was broken');
    ok(got.join(' / ') === 'Nothing found / # Nearest / Long Quay, One / Pilot, People / Low Water, The Ferry / # New note / the pilots crooked compass was broken', got.join(' / '));
    ok(!/\[\[|\|/.test(await page.locator('.fi-list').innerText()), 'the marks of a link stand in a line');
    ok(await marks('.fi-list') === 'compass crooked pilot', 'marked in the list: ' + await marks('.fi-list'));
  });
  await runner.check('the first of them stands beside the list with the words that were found marked, and Enter opens it there', async () => {
    await page.waitForFunction(() => /swore by it/.test(document.querySelector('.fi-see').innerText)); ok(await marks('.fi-see') === 'compass crooked pilot', await marks('.fi-see'));
    await page.keyboard.press('ArrowDown'); await page.waitForFunction(() => /will not mend/.test(document.querySelector('.fi-see').innerText)); ok(await marks('.fi-see') === 'compass crooked pilot', 'in the note: ' + await marks('.fi-see'));
    await page.keyboard.press('ArrowDown'); await page.waitForFunction(() => /his daughters/.test(document.querySelector('.fi-see').innerText)); await page.keyboard.press('Enter'); await page.waitForSelector('#finder', { state: 'hidden' }); ok((await at()).startsWith('#studio/' + manuscript.id), await at());
    await type('the pilots crooked compass was broken'); await page.keyboard.press('Enter'); await page.waitForFunction(() => /^#reader\/.*at=/.test(location.hash)); await page.waitForSelector('text=swore by it in every fog');
  });
  await runner.check('at most five, and none where something holds all the words, or nothing holds more than half', async () => {
    const many = await type('kiln juniper zebra'); ok(many.filter((x) => /^Kiln/.test(x)).length === 5, many.join(' / '));
    const full = await type('kiln juniper'); ok(!full.some((x) => /Nearest|Nothing found/.test(x)), full.join(' / '));
    const one = await type('compasses '); ok(!one.some((x) => /Nearest/.test(x)), 'for one word: ' + one.join(' / '));
    const half = await type('smith zebra'); ok(half.join(' / ') === 'Nothing found / # New note / smith zebra', half.join(' / '));
  });
  await runner.check('an Enter pressed before they are here opens none of them, and makes no note', async () => {
    let go; const held = new Promise((r) => { go = r; }), before = await at(); await page.route('**/api/search/nearest?*', async (route) => { await held; await route.continue(); });
    await type(''); await Promise.all([page.waitForRequest((r) => r.url().includes('/api/search/nearest')), page.locator('#finder input').fill('kiln juniper walrus')]); ok(await page.locator('.fi-none').count() === 0, 'it says that there is nothing before it has looked');
    await page.keyboard.press('Enter'); go(); await page.waitForSelector('.fi-none'); await page.waitForTimeout(200);
    ok(await page.locator('#finder').isVisible() && await at() === before, 'it leads to ' + await at()); ok(!fs.existsSync(path.join(srv.archiveDir, 'memory', 'notes', 'kiln juniper walrus.md')), 'a note was made');
    await page.keyboard.press('Shift+Enter'); await page.waitForFunction(() => /kiln%20juniper%20walrus/.test(location.hash)); await page.unroute('**/api/search/nearest?*');
  });
  await runner.check('no script failed', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
