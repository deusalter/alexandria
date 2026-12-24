#!/usr/bin/env node
// Your marks and notes in a book on an earlier day: found from the book and from the list of all pages, read one by one, brought back, undone.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';
import { captureArchiveSnapshot } from '../server/history/engine.mjs';
import { marksApart, marksIn } from '../ui/js/marks.js';

const runner = createRunner(), errors = [];
const must = (ok, what) => { if (!ok) throw new Error(what); };
const mark = (id, block, quote, note = '', more = {}) => JSON.stringify({ id, date: '2026-05-01', kind: note ? 'note' : 'mark', workId: 'w-pilots', textId: 't-pilots-' + block[0], target: 't-pilots-' + block, quote, start: 0, end: quote.length, note, uids: ['u-' + id], ...more });
let srv = null, browser = null;
try {
  await runner.check('two days of marks are set against each other in the order of the book, also when an id has changed', () => {
    const now = [mark('a-3', '2:1', 'The lamp'), mark('a-1', '1:2', 'The bar', 'It moved.')].join('\n'), then = ['not a mark', mark('a-9', '1:2', 'The bar', 'It stood.', { uids: ['u-a-1'] }), mark('a-2', '1:10', 'The post')].join('\r\n');
    const got = marksApart(now, then, ['t-pilots-1', 't-pilots-2']).map(x => (x.same ? '=' + x.same.quote : `${x.mine?.note || x.mine?.quote || '-'}|${x.theirs?.note || x.theirs?.quote || '-'}`));
    must(got.join() === 'It moved.|It stood.,-|The post,The lamp|-', got.join());
    must(marksIn('\uFEFF' + now).length === 2 && marksIn(null).length === 0, 'the marks in a file');
  });

  srv = await startRealServer();
  const at = rel => path.join(srv.archiveDir, rel), put = (rel, words) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), words); };
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), take = n => captureArchiveSnapshot(srv.archiveDir, { auto: true, day: day(n) });
  const file = 'notes/w-pilots.jsonl', line = n => `On night ${n} the pilots stood in the harbour, and it was a long winter before the lamp came back.`;
  put('books/w-pilots/meta.json', JSON.stringify({ id: 'w-pilots', title: 'The Pilots', author: 'A. Pell', year: 1900, textIds: ['t-pilots-1', 't-pilots-2'] }));
  for (const [c, title] of [[1, 'The Bar'], [2, 'The Lamp']]) put(`books/w-pilots/text/00${c}.json`, JSON.stringify({ id: 't-pilots-' + c, workId: 'w-pilots', title, blocks: [1, 2, 3, 4, 5, 6].map(n => ({ id: `t-pilots-${c}:${n}`, n, kind: 'p', text: line(n) })) }));
  const q = n => `On night ${n} the pilots stood`, kept = [3, 4, 5, 6].map(n => mark('a-1' + n, '1:' + n, q(n), n === 3 ? 'Count them.' : ''));
  put(file, [mark('a-01', '1:1', q(1), 'Who went first?')].join('\n') + '\n'); await take(9);
  const then = [mark('a-01', '1:1', q(1), 'Who went first, then?'), ...kept, mark('a-02', '2:2', q(2), 'The winter again.')].join('\n') + '\n';
  put(file, then); const four = await take(4);
  const now = [mark('a-01', '1:1', q(1), 'The keeper went first.'), ...kept, mark('a-03', '2:3', q(3))].join('\n') + '\n';
  put(file, now);

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  const button = name => page.getByRole('button', { name, exact: true }), shows = words => page.waitForFunction(w => document.querySelector('.tw-text')?.innerText.includes(w), words);
  const sides = () => page.locator('.tw-side').evaluateAll(all => all.map(x => x.innerText.trim().replace(/\s*\n+\s*/g, ' / ')));

  await runner.check('your notes in a book lead to the same notes on earlier days', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#reader/t-pilots-1`);
    await page.waitForSelector('.reading-host');
    await page.waitForFunction(() => document.querySelector('.reading-host')?.textContent.includes('pilots stood'));
    await page.keyboard.press('c');
    must(!(await page.getByRole('link', { name: 'Earlier days' }).isVisible()), 'beside the contents too');
    await page.locator('.pp-tabs button', { hasText: 'Notes' }).click();
    await page.getByRole('link', { name: 'Earlier days' }).press('Enter');
    await shows('Who went first, then?');
    must((await page.textContent('.tw-head h1')) === 'The Pilots', 'its name: ' + await page.textContent('.tw-head h1'));
    const on = await page.locator('#places [aria-current]').allTextContents(); must(on.join() === 'Reader', 'marked in the bar: ' + on);
  });
  await runner.check('each mark stands with its passage and your note, by chapter; what is the same is folded', async () => {
    must((await sides()).join(' | ') === `${q(1)} / The keeper went first. | ${q(1)} / Who went first, then? |  | ${q(2)} / The winter again. | ${q(3)} | `, (await sides()).join(' | '));
    must((await page.locator('.tw-chapter').allTextContents()).join() === 'The Bar,The Lamp', 'the chapters: ' + await page.locator('.tw-chapter').allTextContents());
    must(!/[{}]|uids/.test(await page.innerText('.tw-text')), 'data is shown');
    must((await button('Keep beside').count()) === 0, 'a file of marks cannot be kept beside itself');
    await button('4 more').press('Enter'); await shows('Count them.');
    must((await page.locator('.tw-mark').count()) === 4, 'unfolded: ' + await page.locator('.tw-mark').count());
  });
  await runner.check('the day before is one key away', async () => {
    await page.locator('.eg-list').focus(); await page.keyboard.press('ArrowDown'); await shows('Who went first?');
    must(!/The winter again/.test(await page.innerText('.tw-text')), 'a mark that was not made yet');
    await page.keyboard.press('ArrowUp'); await shows('The winter again.');
  });
  await runner.check('they are brought back as they were, and Undo gives you today’s again', async () => {
    await button('Bring back').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    must(fs.readFileSync(at(file), 'utf8') === then, 'the file: ' + fs.readFileSync(at(file), 'utf8'));
    await page.locator('#toast button').click();
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('As it was'));
    must(fs.readFileSync(at(file), 'utf8') === now, 'not as it was: ' + fs.readFileSync(at(file), 'utf8'));
  });
  await runner.check('among all pages of a day the book leads there; when no mark is left, they stand alone', async () => {
    fs.unlinkSync(at(file));
    await page.evaluate(id => { location.hash = '#days?v=' + id; }, encodeURIComponent(four.id || four.snapshot.id));
    await page.locator('a.ad-row', { hasText: 'The Pilots' }).press('Enter');
    await shows('Count them.');
    must((await page.locator('.tw-side').count()) === 0 && (await page.locator('.tw-mark').count()) === 6, 'marks: ' + await page.locator('.tw-mark').count());
    await button('Bring back').press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/'));
    must(fs.readFileSync(at(file), 'utf8') === then, 'not brought back');
  });
  await runner.check('nothing failed on the page', () => must(!errors.length, errors.join('; ')));
} catch (e) {
  await runner.check('the page could be driven', () => { throw e; });
} finally {
  if (browser) await browser.close();
  if (srv) await (srv.close ? srv.close() : srv.stop());
}
process.exit(runner.finish() ? 1 : 0);
