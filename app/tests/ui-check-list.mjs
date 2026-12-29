#!/usr/bin/env node
// Settings, Archive: what the archive check found, one thing to do about each, and nothing when nothing is wrong.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importBuffer } from '../server/import/index.mjs';
import { runCheck } from '../server/check/index.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';
import { packStaticVectorTable } from '../server/vectors.mjs';
import { ownTime, pass } from './helpers/time.mjs';

const runner = createRunner(), ok = (cond, msg) => { if (!cond) throw new Error(msg); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-check-list-'));
const DAY = new Date(Date.now() - 25 * 60 * 60 * 1000);
const put = async (rel, body) => { const file = path.join(dir, rel); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, body); await fs.utimes(file, DAY, DAY); return file; };
const lost = await put('memory/notes/.Harbour.md.99999999.deadbeef0001.tmp', 'Only this is left.');
for (let i = 1; i <= 5; i++) await put(`summons/s-${i}.json`, `{"id":"s-${i}"}`);
// The word vectors stand in the archive, whole, so that the list is the same on a computer that has none.
const vectors = path.join(dir, '.alexandria/models/potion-base-8M.alxvec');
const whole = packStaticVectorTable({ meta: { id: 'potion-base-8M' }, vocab: ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]', 'sea'], vectorsF32: new Float32Array(24).fill(1), rows: 6, dim: 4 });
await fs.mkdir(path.dirname(vectors), { recursive: true }); await fs.writeFile(vectors, whole);
const back = path.join(dir, 'memory/notes/Harbour.md');
const there = (file) => fs.access(file).then(() => true, () => false);

// The server is in this process, so that a check need not wait the four seconds in which a file half written might become
// whole: that is what tests/self-check.mjs is for. The first one is asked for as the app does it, and waits.
const raw = await startServer({ archiveDir: dir, port: 0 }), srv = { baseUrl: `http://${raw.host}:${raw.port}`, token: raw.token }, browser = await launchBrowser(), pageErrors = [];
const check = () => runCheck(dir, { retryMs: 0 });
const checkAsked = () => fetch(`${srv.baseUrl}/api/archive/check`, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: '{}' });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
await authenticateContext(context, srv); await ownTime(context);
const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', (e) => pageErrors.push(e.message));
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#${hash}`); };
const rows = () => page.locator('.set-wrong .set-line').count();

try {
  // Yesterday they were whole.
  const then = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const yesterday = [then.getFullYear(), String(then.getMonth() + 1).padStart(2, '0'), String(then.getDate()).padStart(2, '0')].join('-');
  const taken = await fetch(`${srv.baseUrl}/api/history/snapshot`, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ auto: true, day: yesterday }) });
  ok(taken.ok, 'no snapshot');
  for (let i = 1; i <= 5; i++) await put(`summons/s-${i}.json`, `{"id":"s-${i}","turns":[{"by":"you","text":"Question ${i} about the sea"`);
  ok((await checkAsked()).ok, 'no check');
  await runner.check('many of one kind stand as one line until you open it', async () => {
    await open('settings/archive'); await page.waitForSelector('.set-wrong .set-line');
    ok(await rows() === 2, 'one line for the lost page, one for the five');
    await page.getByRole('button', { name: 'Show' }).press('Enter');
    ok(await rows() === 7, 'opened');
    ok((await page.locator('.set-wrong h2').allTextContents()).join() === 'Only an unfinished save is left,Cannot be read', 'one heading over each kind');
    ok(await page.locator('.set-wrong .set-wrong-said > span:not(.set-path)').count() === 1, 'only the dated copy needs its own line');
    ok(await page.getByRole('button', { name: 'Set it aside' }).count() === 1, 'both choices beside the copy');
    ok((await page.locator('.set-wrong').textContent()).includes('“Question 3 about the sea”'), 'called by its number');
    ok(await page.evaluate(() => document.activeElement?.textContent) === 'Fold away', 'the keyboard stays on it');
  });
  await runner.check('bring it back does it, and Undo takes it back', async () => {
    await page.getByRole('button', { name: 'Bring it back' }).press('Enter');
    await waitForCondition(() => there(back), 'not brought back');
    await page.waitForFunction(() => !document.querySelector('.set-wrong').textContent.includes('Harbour'));
    await page.waitForFunction(() => document.activeElement?.textContent === 'Undo', null, { timeout: 5000 });
    await page.keyboard.press('Enter');
    await waitForCondition(() => there(lost), 'not taken back');
    await page.waitForFunction(() => document.activeElement?.closest('.set-wrong'), null, { timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('.set-wrong').textContent.includes('Harbour'));
    ok(!(await there(back)), 'left behind');
  });
  await runner.check('all of them come back at once, and one Undo takes them all back', async () => {
    const whole = async () => (await Promise.all([1, 2, 3, 4, 5].map((i) => fs.readFile(path.join(dir, `summons/s-${i}.json`), 'utf8')))).every((t) => t === `{"id":"s-${t.match(/s-(\d)/)[1]}"}`);
    ok(await page.getByRole('button', { name: /^Bring back, yesterday \d\d:\d\d$/ }).count() === 5, 'no single way');
    await page.getByRole('button', { name: 'Bring all back' }).click();
    await waitForCondition(whole, 'not brought back');
    await page.waitForFunction(() => !document.querySelector('.set-wrong').textContent.includes('Question'));
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => document.querySelector('.set-wrong').textContent.includes('files'));
    await waitForCondition(async () => !(await whole()), 'not taken back');
  });
  await runner.check('a finding is said once, and never twice', async () => {
    await open('library');
    await page.waitForSelector('#toast:not([hidden]) >> text=files need a look');
    await page.click('#toast button'); await page.waitForSelector('.set-wrong .set-line');
    await page.evaluate(() => localStorage.removeItem('check.seen'));
    await check();
    await open('library'); await page.waitForSelector('#main .page'); const asked = page.waitForResponse((r) => r.url().endsWith('/api/archive/check')); await pass(page, 7500); await asked;
    ok(await page.locator('#toast:not([hidden]) >> text=need a look').count() === 0, 'said again');
  });
  await runner.check('when nothing is wrong there is nothing', async () => {
    await fs.rename(lost, back);
    for (let i = 1; i <= 5; i++) await fs.writeFile(path.join(dir, `summons/s-${i}.json`), '{}');
    await check();
    await open('settings/archive'); await page.waitForSelector('.set-part .set-path:visible');
    await page.waitForResponse((r) => r.url().endsWith('/api/archive/check'), { timeout: 3000 }).catch(() => {});
    ok(await page.locator('.set-wrong').isHidden(), 'something is said');
  });
  await runner.check('an empty file that holds no words is listed but not announced', async () => {
    await put('books/w-gone/meta.json', '');
    await check();
    await open('library'); await page.waitForSelector('#main .page'); const asked = page.waitForResponse((r) => r.url().endsWith('/api/archive/check')); await pass(page, 7500); await asked;
    ok(await page.locator('#toast:not([hidden]) >> text=a look').count() === 0, 'announced');
    await open('settings/archive'); await page.waitForSelector('.set-wrong .set-line');
    ok((await page.locator('.set-wrong').textContent()).includes('books/w-gone/meta.json'), 'not listed');
  });
  await runner.check('a day in a name is written as dates are written here', async () => {
    await put('memory/yours/2026-03-04.json', '');
    await check();
    await open('settings/archive'); await page.waitForSelector('.set-wrong .set-line');
    ok((await page.locator('.set-wrong .set-name').allTextContents()).includes('Your notes, 4 Mar 2026'), 'the day is not written so');
  });
  await runner.check('what is gone comes back with one word, or is left with another, and Undo takes either back', async () => {
    const list = page.locator('.set-wrong');
    for (const name of ['Pier', 'Quay']) await put(`memory/notes/${name}.md`, `${name} by the sea.`);
    await put('memory/yours/2026-03-04.json', '{}'); await put('books/w-gone/meta.json', '{}');
    ok((await fetch(`${srv.baseUrl}/api/history/snapshot`, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ auto: true, day: yesterday }) })).ok, 'no snapshot');
    for (const name of ['Pier', 'Quay']) await fs.rm(path.join(dir, `memory/notes/${name}.md`));
    await check();
    await open('settings/archive'); await list.getByText('memory/notes/Pier.md').waitFor();
    ok(await rows() === 2, 'not one line each');
    ok((await list.locator('h2').allTextContents()).join() === 'Gone' && await list.getByText('It is gone.').count() === 0, 'not said once');
    await page.locator('.set-line', { hasText: 'Pier' }).getByRole('button', { name: 'Leave it' }).press('Enter');
    await list.getByText('memory/notes/Pier.md').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent === 'Undo');
    ok(await list.getByText('It is gone.').count() === 1, 'one alone says it itself');
    await page.keyboard.press('Enter');
    await list.getByText('memory/notes/Pier.md').waitFor();
    ok(!(await there(path.join(dir, 'memory/notes/Pier.md'))), 'leaving it brought it back');
    await page.locator('.set-line', { hasText: 'Quay' }).getByRole('button', { name: /^Bring back, yesterday \d\d:\d\d$/ }).click();
    await waitForCondition(() => there(path.join(dir, 'memory/notes/Quay.md')), 'not brought back');
    ok(await fs.readFile(path.join(dir, 'memory/notes/Quay.md'), 'utf8') === 'Quay by the sea.', 'other words');
  });
  await runner.check('a chapter of a book comes back from the book’s own file, in place, and is there to be read', async () => {
    const list = page.locator('.set-wrong');
    const { work } = await importBuffer(dir, Buffer.from('# Tides\n\n## Ebb\n\nThe water left.\n\n## Flood\n\nThe water came back.\n'), 'tides.md');
    const chapter = path.join(dir, 'books', work.id, 'text/002.json'), was = await fs.readFile(chapter, 'utf8');
    await check(); await fs.rm(chapter); await check();
    await open('settings/archive'); await list.getByText(`books/${work.id}/text/002.json`).waitFor();
    const line = list.locator('.set-line', { hasText: 'Tides' });
    ok(/The chapter “.+” is gone\./.test(await line.textContent()), 'not said which');
    await line.getByRole('button', { name: 'Leave it' }).press('Enter');
    await page.waitForFunction(() => /^Left as it is\. The chapter “.+” stays gone in the Reader\./.test(document.querySelector('#toast')?.textContent));
    await page.waitForFunction(() => document.activeElement?.textContent === 'Undo');
    await page.keyboard.press('Enter');
    await line.getByRole('button', { name: 'Bring it back' }).press('Enter');
    await waitForCondition(() => there(chapter), 'not brought back');
    ok(await fs.readFile(chapter, 'utf8') === was, 'not as it was');
    await line.waitFor({ state: 'detached' });
    await waitForCondition(async () => (await (await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(JSON.parse(was).id)}`, { headers: { 'X-Alexandria-Token': srv.token } })).text()).includes('The water came back.'), 'the reader does not have it');
  });
  await runner.check('when nothing holds it, the heading says so, each line what is lost, and it can be put away', async () => {
    const list = page.locator('.set-wrong'), objects = path.join(dir, 'history/objects');
    for (const name of ['Jetty', 'Mole']) await put(`memory/notes/${name}.md`, `${name} by the sea.`);
    ok((await fetch(`${srv.baseUrl}/api/history/snapshot`, { method: 'POST', headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Two more' }) })).ok, 'no snapshot');
    for (const e of await fs.readdir(objects, { recursive: true, withFileTypes: true })) {
      const file = path.join(e.parentPath, e.name);
      if (e.isFile() && /^(Jetty|Mole) by the sea\.$/.test(await fs.readFile(file, 'utf8'))) await fs.writeFile(file, 'no longer whole');
    }
    for (const name of ['Jetty', 'Mole']) await fs.rm(path.join(dir, `memory/notes/${name}.md`));
    await check();
    await open('settings/archive'); await list.getByText('memory/notes/Jetty.md').waitFor();
    ok((await list.locator('h2').allTextContents()).includes('Gone, and no copy was found'), 'not said');
    const line = list.locator('.set-line', { hasText: 'Jetty' });
    ok(/It had 4 words on \d/.test(await line.textContent()), 'not what is lost');
    await line.getByRole('button', { name: 'Leave it' }).press('Enter');
    await list.getByText('memory/notes/Jetty.md').waitFor({ state: 'detached' });
    await list.locator('.set-line', { hasText: 'Mole' }).getByRole('button', { name: 'Leave it' }).click();
    await list.getByText('memory/notes/Mole.md').waitFor({ state: 'detached' });
  });
  await runner.check('a long title takes two lines, and is whole in its tooltip', async () => {
    const title = 'The Strange and Surprising History of the Tides, Their Causes, Their Seasons and Their Many Admirers on Every Shore of the Known World';
    const { work } = await importBuffer(dir, Buffer.from(`# ${title}\n\n## Ebb\n\nThe water left.\n\n## Flood\n\nThe water came back.\n`), 'long.md');
    await check(); await fs.rm(path.join(dir, 'books', work.id, 'text/002.json')); await check();
    await open('settings/archive');
    const name = page.locator('.set-wrong .set-name', { hasText: 'Surprising' }); await name.waitFor();
    ok(await name.getAttribute('title') === title, 'not whole in its tooltip');
    const lines = await name.locator('.set-two').evaluate((el) => { const tall = el.clientHeight; el.textContent = 'x'; return Math.round(tall / el.clientHeight); });
    ok(lines === 2, `${lines} lines`);
  });
  await runner.check('a file missing from the app is one line, fetched only when you press it', async () => {
    await fs.writeFile(vectors, 'half a file');
    let asked = 0, answer; const held = new Promise((r) => { answer = r; });
    await page.route('**/api/app/vectors', async (route) => {
      asked += 1;
      if (asked === 1) return route.fulfill({ status: 502, json: { error: 'The file could not be fetched.' } });
      await held; await fs.writeFile(vectors, whole);
      const list = await (await fetch(`${srv.baseUrl}/api/archive/check`, { headers: { 'X-Alexandria-Token': srv.token } })).json();
      return route.fulfill({ json: { ...list, done: 'Search by meaning is on.' } });
    });
    await open('settings/archive');
    const first = page.locator('.set-wrong .set-line').first();
    await first.filter({ hasText: 'Search by meaning' }).waitFor();
    ok(asked === 0, 'fetched unasked');
    await first.getByRole('button', { name: 'Get it' }).press('Enter');
    await page.waitForSelector('#toast:not([hidden]) >> text=It could not be fetched');
    ok(await page.evaluate(() => document.activeElement?.textContent) === 'Get it', 'the keyboard is lost');
    await page.keyboard.press('Enter');
    await first.getByRole('button', { name: 'Getting it…' }).waitFor();
    ok(await first.getByRole('button').isDisabled(), 'can be pressed twice');
    answer();
    await page.waitForSelector('#toast:not([hidden]) >> text=Search by meaning is on.');
    ok(!(await page.locator('.set-wrong').textContent()).includes('Search by meaning'), 'still listed');
  });
  await runner.check('the page raised no errors', () => ok(!pageErrors.length, pageErrors.join(' | ')));
} finally {
  await browser.close(); await raw.close(); await fs.rm(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
