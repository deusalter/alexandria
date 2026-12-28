#!/usr/bin/env node
// Notes, small things of an ordinary week: Find knows a day by all your words and shows a table as it reads, the old address of a
// template leads to it, and a note beside a book that the archive refuses while you are elsewhere is still kept.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = []; let srv = null, browser = null, page = null;
const post = async (url, body) => { const r = await fetch(srv.baseUrl + url, { method: 'POST', headers: { ...srv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(r.ok, `${url}: ${r.status}`); return r.json(); };
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${hash}`); await page.waitForSelector('.page'); };
/** What Find shows for some words: each row with what it says, the words it was found by in [ ]. */
const find = async (words, until) => { await page.fill('.nc-find', words); return page.waitForFunction((until) => { const rows = [...document.querySelectorAll('.nc-hit')].map((x) => x.querySelector('.nc-t').textContent + ': ' + [...(x.querySelector('.nc-say')?.childNodes || [])].map((n) => (n.nodeName === 'MARK' ? `[${n.textContent}]` : n.textContent)).join('').replace(/\s+/g, ' ')); return rows.some((x) => x.startsWith(until)) && rows; }, until).then((x) => x.jsonValue()); };

try {
  srv = await startRealServer(); browser = await launchBrowser();
  const root = path.join(srv.archiveDir, 'memory', 'notes'); fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'Chapters.md'), '# Chapters\n\n| No | Name | Where |\n| --- | --- | --- |\n' + Array.from({ length: 30 }, (_, i) => `| ${i + 1} | The ${['flood', 'letter', 'quay'][i % 3]} | Room ${i} |`).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'Cellar.md'), 'The lamp was cold, and nobody had brought any oil up from the cellar.\n');
  await post('/api/memory', { date: '2026-12-20', title: '20 December 2026', body: 'We filled the lamp again.\n\nLater the oil ran out.' });
  const { work } = await importEpubApi(srv.baseUrl, createSampleEpub(), 'soundings.epub');
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(c, srv);
  page = await c.newPage(); page.setDefaultTimeout(patient(9000)); page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Find: every word is looked for by itself, in your days as in your notes, and lit where it stands', async () => {
    await open('human-memory'); await page.waitForSelector('.nc-find'); const got = await find('oil lamp', '20 December');
    assert.ok(got.includes('Cellar: The [lamp] was cold, and nobody had brought any [oil] up from the cellar.'), got.join('\n')); assert.ok(got.includes('20 December 2026: We filled the [lamp] again. Later the [oil] ran out.'), got.join('\n'));
  });
  await runner.check('Find: a row far down in a table is read without its bars', async () => {
    const got = (await find('room 21', 'Chapters')).find((x) => x.startsWith('Chapters')); assert.match(got, /\[Room\] \[21\]|\[Room 21\]/); assert.doesNotMatch(got, /\|/); assert.match(got, / · The flood · /);
  });
  await runner.check('back to a template that got another name leads to it', async () => {
    const { template } = await post('/api/templates', { name: 'Plain', kind: 'note', content: 'Who, where, when.\n' }); await open('human-memory/templates/' + template.id.split('/').map(encodeURIComponent).join('/'));
    await page.fill('textarea.ns-title', 'Scene'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library');
    await waitForCondition(async () => (await (await fetch(srv.baseUrl + '/api/templates', { headers: srv.headers })).json()).templates.some((t) => t.name === 'Scene'), 'it has no other name'); await page.goBack();
    await page.waitForFunction(() => document.querySelector('textarea.ns-title')?.value === 'Scene' && document.querySelector('.sheet')?.innerText.includes('Who, where, when.')); await page.goBack().catch(() => {});
  });
  await runner.check('a note beside a book that is refused after you have gone is kept, said to be unsaved, and sent again', async () => {
    const text = `t-${work.id.slice(2)}-1`, { annotation } = await post('/api/annotations', { workId: work.id, textId: text, target: `${text}:1`, block: `${text}:1`, start: 0, end: 5, quote: 'The s', note: 'First words.', kind: 'note' });
    await open('human-memory/daybook'); const row = page.locator(`[data-id="${annotation.id}"]`); await row.waitFor(); let no = null; const refused = new Promise((r) => { no = r; });
    await page.route('**/api/annotations/*', async (r) => { if (r.request().method() !== 'PATCH') return r.continue(); await refused; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No"}' }); });
    await row.getByRole('button', { name: 'Edit' }).click(); await row.locator('textarea').fill('What I came to think of it.'); await page.keyboard.press('Enter'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); no();
    await page.waitForFunction(() => !document.getElementById('unsent').hidden); await page.unroute('**/api/annotations/*'); await page.evaluate(() => dispatchEvent(new Event('online')));
    await waitForCondition(async () => fs.readFileSync(path.join(srv.archiveDir, 'notes', work.id + '.jsonl'), 'utf8').includes('What I came to think of it.'), 'the words are lost', 15000);
  });
  await runner.check('words that are refused late do not take the place of what you wrote there since', async () => {
    const text = `t-${work.id.slice(2)}-1`, { annotation } = await post('/api/annotations', { workId: work.id, textId: text, target: `${text}:1`, block: `${text}:1`, start: 6, end: 9, quote: 'and', note: 'One.', kind: 'note' }), row = page.locator(`[data-id="${annotation.id}"]`);
    const edit = async (words) => { await page.evaluate(() => { location.hash = '#human-memory/daybook'; }); await row.getByRole('button', { name: 'Edit' }).click(); await row.locator('textarea').fill(words); await page.keyboard.press('Enter'); };
    await open('human-memory/daybook'); let no = null, first = true; const refused = new Promise((r) => { no = r; });
    await page.route('**/api/annotations/*', async (r) => { if (r.request().method() !== 'PATCH' || !first) return r.continue(); first = false; await refused; return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No"}' }); });
    const file = () => fs.readFileSync(path.join(srv.archiveDir, 'notes', work.id + '.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).filter((x) => x.id === annotation.id).at(-1).note;
    await edit('The older words.'); await page.evaluate(() => { location.hash = '#library'; }); await page.waitForSelector('.page.library'); await edit('The newer words.'); await waitForCondition(() => file() === 'The newer words.', 'the second was not saved');
    const again = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.status() === 409); no(); await again; assert.equal(file(), 'The newer words.'); assert.ok(await page.evaluate(() => Object.values(localStorage).some((x) => x.includes('The older words.'))), 'the older ones are not kept');
  });
  await runner.check('Daybook, folder, Search and Settings Keys stay uncropped at 150% scale and in Legenda', async () => {
    fs.mkdirSync(path.join(root, 'Reading'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Reading', 'Soundings.md'), '# Soundings\n\nWalked across the winter harbour to read the tide gauge.\n');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#human-memory/daybook`);
    await page.waitForSelector('.db-day');
    await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; window.dispatchEvent(new Event('resize')); });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const leafW = await page.$eval('.nt-leaf', (el) => el.getBoundingClientRect().width);
    assert.ok(leafW >= 400, `nt-leaf collapsed at 1280@150% (${Math.round(leafW)}px)`);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; window.dispatchEvent(new Event('resize')); });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const smallBtns = await page.evaluate(() =>
      [...document.querySelectorAll('button.db-then.is-day, button.sheet-end, button.fe-year, button.p-year, button.p-month')]
        .filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 23.5; })
        .map((b) => `${b.className}:${Math.round(b.getBoundingClientRect().height)}`)
    );
    assert.deepEqual(smallBtns, [], `Daybook buttons shorter than 24px: ${smallBtns.join(', ')}`);

    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#human-memory/f/Reading`);
    await page.waitForSelector('.fp .ns-title');
    await page.evaluate(() => document.fonts.ready);
    const clipY = await page.$eval('.fp .ns-title', (el) => el.scrollHeight - el.clientHeight);
    assert.ok(clipY <= 4, `Legenda folder title clipped vertically (${clipY}px)`);

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=legenda&light=night#settings/keys`);
    await page.waitForSelector('.set-places button');
    const narrowKeys = await page.$$eval('.set-places button', (els) =>
      els.filter((b) => b.getBoundingClientRect().width < 23.5).map((b) => `${b.textContent.trim()}:${Math.round(b.getBoundingClientRect().width)}`)
    );
    assert.deepEqual(narrowKeys, [], `Settings Keys buttons narrower than 24px: ${narrowKeys.join(', ')}`);
  });
  await runner.check('no script error', async () => { assert.deepEqual(errors, []); });
} finally { await browser?.close(); await srv?.stop(); }
process.exitCode = runner.finish() ? 1 : 0;
