#!/usr/bin/env node
// Nothing holds all the words you remember: what nearly has them stands under the same headings, below what has them all.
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
page.on('pageerror', (e) => pageErrors.push(e.stack || e.message));
const list = () => page.locator('.fi-list > .fi-none, .fi-list > .fi-group, .fi-list > .fi-hit').evaluateAll((all) => all.map((r) => (r.matches('.fi-group') ? '# ' : '') + (r.querySelector('.fi-under') || r).innerText.replace(/\s+/g, ' ').trim()));
const type = async (text) => { if (!await page.locator('#finder').isVisible()) await page.keyboard.press('Control+k'); await page.locator('#finder input').fill(text); await page.waitForTimeout(100); await page.waitForSelector('.fi-list[aria-busy=false]'); return list(); };
const at = () => page.evaluate(() => decodeURIComponent(location.hash)), marks = (where) => page.locator(where + ' mark').evaluateAll((all) => [...new Set(all.flatMap((m) => m.innerText.toLowerCase().split(/\s+/)))].sort().join(' '));

try {
  await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#settings`, { waitUntil: 'load' }); await page.waitForSelector('.page.settings');

  await runner.check('the places that hold most of what you remember stand under the headings they always have, the one where the words are together and not the one where they are scattered', async () => {
    const got = await type('the pilots crooked compass was broken');
    ok(got.join(' / ') === '# Yours / Low Water, The Ferry / # Notes / Pilot, People / # In books / Long Quay, One', got.join(' / '));
    ok(!/\[\[|\|/.test(await page.locator('.fi-list').innerText()), 'the marks of a link stand in a line');
    ok(await marks('.fi-list') === 'compass crooked pilot', 'marked in the list: ' + await marks('.fi-list'));
  });
  await runner.check('the first of them stands beside the list with the words that were found marked, and Enter opens it there', async () => {
    const besides = async (what, name) => { await page.waitForFunction((w) => document.querySelector('.fi-see').innerText.includes(w), what); ok(await marks('.fi-see') === 'compass crooked pilot', name + ': ' + await marks('.fi-see')); };
    await besides('his daughters', 'in the chapter'); await page.keyboard.press('ArrowDown'); await besides('will not mend', 'in the note'); await page.keyboard.press('ArrowDown'); await besides('swore by it', 'in the book');
    await page.keyboard.press('Enter'); await page.waitForFunction(() => /^#reader\/.*at=/.test(location.hash)); await page.waitForSelector('text=swore by it in every fog');
    await type('the pilots crooked compass was broken'); await page.keyboard.press('Enter'); await page.waitForSelector('#finder', { state: 'hidden' }); ok((await at()).startsWith('#studio/' + manuscript.id), await at());
  });
  await runner.check('the one you have moved to stays chosen while something else changes in the archive', async () => {
    await type('the pilots crooked compass was broken'); await page.keyboard.press('ArrowDown'); const chosen = () => page.locator('.fi-hit[aria-selected=true]').innerText(), was = await chosen(); ok(/Pilot, People/.test(was), was);
    await page.evaluate(() => { window.seen = new Set(); const list = document.querySelector('.fi-list'), look = () => seen.add(list.querySelector('[aria-selected=true]')?.innerText || 'nothing'); new MutationObserver(look).observe(list, { subtree: true, childList: true, attributes: true }); });
    const asked = page.waitForResponse((r) => r.url().includes('/api/notes/list?') && r.url().includes('pilots')); await post('/api/notes/file', { path: 'Many/Other.md', content: 'Nothing of the kind.\n' }); await asked; await page.waitForSelector('.fi-list[aria-busy=false]'); await page.waitForTimeout(200);
    const seen = await page.evaluate(() => [...window.seen]); ok(seen.length && seen.every((x) => x === was), 'chosen meanwhile: ' + seen.join(' / '));
  });
  await runner.check('one word may be missing when the others tell enough, and not most of them', async () => {
    const one = await type('smith compass zebra'); ok(one.join(' / ') === '# Notes / Smith, People', one.join(' / '));
    const often = await type('kiln juniper zebra'); ok(often[0] === 'Nothing found', 'words that most of the notes have answer without the one that nothing has: ' + often.join(' / '));
    const most = await type('mends zebra walrus'); ok(most.join(' / ') === 'Nothing found / # New note / mends zebra walrus', 'one of three: ' + most.join(' / '));
  });
  await runner.check('an Enter pressed before it is here opens nothing that only nearly has your words, and makes no note', async () => {
    let go; const held = new Promise((r) => { go = r; }), before = await at(); await page.route('**/api/search?*', async (route) => { await held; await route.continue(); });
    await type(''); await Promise.all([page.waitForRequest((r) => r.url().includes('/api/search?')), page.locator('#finder input').fill('smith compass walrus')]); ok(await page.locator('.fi-none').count() === 0, 'it says that there is nothing before it has looked');
    await page.keyboard.press('Enter'); go(); await page.waitForSelector('.fi-list[aria-busy=false] .fi-hit >> text=The smith mends'); await page.waitForTimeout(200);
    ok(await page.locator('#finder').isVisible() && await at() === before, 'it leads to ' + await at()); ok(!fs.existsSync(path.join(srv.archiveDir, 'memory', 'notes', 'smith compass walrus.md')), 'a note was made');
    await page.keyboard.press('Shift+Enter'); await page.waitForFunction(() => /smith%20compass%20walrus/.test(location.hash)); await page.unroute('**/api/search?*');
  });
  await runner.check('no script failed', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
