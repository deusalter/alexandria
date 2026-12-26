#!/usr/bin/env node
// UI test: beside a quotation in a note stands the page of the book it is from, level with it, also while you write.
// The book and the note are invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], must = (ok, what) => { if (!ok) throw new Error(what); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-quoted-ui-'));
const put = (file, data) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };
const MORNING = ['Nobody saw it. The tide does not wait, he said; it goes out over the bar while the clerks are still asleep. Then the bell rang, twice.', 'What is mended twice is loved, and what is painted every spring is only owned.'];
put('books/w-harbour/meta.json', { id: 'w-harbour', title: 'The Harbour', short: 'The Harbour', author: 'Ada Tester', year: 1901, language: 'en', acquired: '2026-01-01', spineColor: '#3a5a6a' });
put('books/w-harbour/text/001.json', { id: 't-harbour-1', title: 'Morning', n: 1, blocks: MORNING.map((text, k) => ({ id: `t-harbour-1:${k + 1}`, n: k + 1, kind: 'p', type: 'para', text })), footnotes: [] });
const NOTE = `First I read.\n\n${'Some lines of my own, so that the words stand further down on the page. '.repeat(8)}\n\n> it goes *out* over the bar while the clerks are still asleep\n\nThen I wrote.\n`, file = path.join(dir, 'memory/notes/Reading.md');
put('memory/notes/Reading.md', NOTE);

let srv, browser;
try {
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(), slip = page.locator('.mg-page');
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  const level = () => page.evaluate(() => { const a = document.querySelector('.mg-page .mg-title')?.getBoundingClientRect(), b = (document.querySelector('.sheet blockquote') || document.querySelector('textarea.md-edit'))?.getBoundingClientRect(); return a && b ? Math.round(a.top - b.top) : null; });
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Reading.md`);

  await runner.check('the book, its chapter and how it goes on there stand level with the quotation', async () => {
    await slip.waitFor();
    must((await slip.innerText()).replace(/\s*\n+\s*/g, ' / ') === 'The Harbour / Morning / Then the bell rang, twice.', await slip.innerText());
    must(Math.abs(await level()) < 24, 'not beside it: ' + (await level()));
  });
  await runner.check('it stays there while you write in the quotation, and is another when you quote something else', async () => {
    await page.locator('.sheet blockquote').click();
    const box = page.locator('textarea.md-edit');
    await box.waitFor();
    must(Math.abs(await level()) < 30, 'gone from its line: ' + (await level()));
    await box.fill('> What is mended twice is loved');
    await waitForCondition(async () => (await slip.innerText()).includes('and what is painted every spring is only owned.'), 'the other passage');
    await page.keyboard.press('Escape');
    must(Math.abs(await level()) < 24, 'not beside the other one: ' + (await level()));
    await page.locator('.sheet blockquote').click();
    await box.fill('> What nobody has written in any book here');
    await page.keyboard.press('Escape');
    await waitForCondition(async () => !(await slip.count()), 'none for what is in no book');
    must(fs.readFileSync(file, 'utf8') === NOTE.replace(/^> .*$/m, '> What nobody has written in any book here'), 'the note has other words');
  });
  await runner.check('by keyboard it leads to its place in the book, and Back to the note', async () => {
    fs.writeFileSync(file, NOTE);
    await page.reload();
    await slip.waitFor();
    await slip.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.startsWith('#reader/t-harbour-1'));
    await page.getByText('Then the bell rang, twice.').first().waitFor();
    await page.goBack();
    await slip.waitFor();
  });
  await runner.check('when the lines above it move and the page stays as high, it moves too', async () => {
    await waitForCondition(async () => (await level()) != null && Math.abs(await level()) < 24, 'not beside it to begin with');
    const was = await level();
    for (const [height, by] of [['1.1', 'closer'], ['2.6', 'wider']]) {
      await page.addStyleTag({ content: `.sheet p { line-height: ${height} !important; }` });
      await waitForCondition(async () => Math.abs((await level()) - was) < 24, 'left behind when they stand ' + by);
    }
    must(was != null, 'nothing to stand beside');
  });
  await runner.check('two of one book after each other name it once, and it is said to a screen reader both times', async () => {
    fs.writeFileSync(file, NOTE + '\n> What is mended twice is loved\n');
    await page.reload();
    await slip.nth(1).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.mg-page')[1].classList.contains('on-it-goes'));
    must(await page.locator('.mg-page .mg-title:visible').count() === 1, 'named twice');
    const said = await slip.nth(1).getAttribute('aria-label');
    must(said === 'The Harbour. Morning. and what is painted every spring is only owned.' || said.startsWith('The Harbour. Morning. … and what'), said);
  });
  await runner.check('in the Reader the note stands beside the words it quotes, and leads back to itself; what you quote meanwhile comes too', async () => {
    fs.writeFileSync(file, NOTE);
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#reader/t-harbour-1`);
    const beside = page.locator('.quoting');
    await beside.waitFor();
    must((await beside.innerText()).trim() === 'Reading', await beside.innerText());
    const far = await page.evaluate(() => { const a = document.querySelector('.quoting').getBoundingClientRect(), b = document.querySelector('[data-block="t-harbour-1:1"]').getBoundingClientRect(); return a.left > b.right && a.top > b.top - 20 && a.top < b.bottom + 20; });
    must(far, 'not beside those words');
    await beside.locator('a').focus();
    must((await page.evaluate(() => [...CSS.highlights.get('page-quoted')].map(String).join('|'))) === 'it goes out over the bar while the clerks are still asleep', 'other words are shown');
    fs.writeFileSync(path.join(dir, 'memory/notes/Mending.md'), '> What is mended twice is loved\n');
    await beside.nth(1).waitFor();
    must((await beside.nth(1).innerText()).trim() === 'Mending', await beside.nth(1).innerText());
    // What you do to that paragraph is done, and the name stays beside it.
    const paragraph = page.locator('[data-block="t-harbour-1:1"]');
    for (const key of ['m', 'n']) {
      await paragraph.click({ clickCount: 3 });
      await page.waitForSelector('.selbar:not([hidden])');
      await page.keyboard.press(key);
      if (key === 'm') await page.waitForFunction(() => document.querySelector('[data-block="t-harbour-1:1"] mark') && document.querySelectorAll('.quoting').length === 2);
      else await page.waitForFunction(() => document.activeElement.classList.contains('nt'));
    }
    await page.keyboard.type('Asleep.');
    await page.keyboard.press('Escape');
    must(!errors.length, errors.join(' | '));
    await page.reload();
    await paragraph.locator('mark').first().waitFor();
    await page.locator('.nt', { hasText: 'Asleep.' }).waitFor();
    await beside.first().waitFor();
    await beside.first().locator('a').click();
    await page.waitForFunction(() => location.hash.endsWith('/n/Reading.md'));
    await slip.waitFor();
  });
  await runner.check('it stands beside the quotation, not beside the same words of yours, with a footnote in it, and when the title grows', async () => {
    fs.writeFileSync(file, NOTE.replace('First I read.', 'I read that it goes out over the bar while the clerks are still asleep.').replace('over the bar while the clerks are still asleep\n\nThen', 'over the bar[^1] while the clerks are still asleep\n\nThen') + '\n[^1]: Of sand.\n');
    await page.reload();
    await slip.waitFor();
    await waitForCondition(async () => Math.abs(await level()) < 24, 'not beside the quotation');
    const title = page.locator('textarea.ns-title'), top = () => page.evaluate(() => document.querySelector('.sheet blockquote').getBoundingClientRect().top), was = await top();
    await title.fill('What I read of the harbour in the long winter after the boats were sold, '.repeat(3));
    await waitForCondition(async () => (await top()) > was + 20, 'the title did not grow');
    await waitForCondition(async () => Math.abs(await level()) < 24, 'left behind by a longer title');
    await title.fill('Reading');
  });
  await runner.check('a book that comes while the note is open stands beside it, and so do all of them once they are read', async () => {
    fs.writeFileSync(file, NOTE.replace(/^> .*$/m, '> the lamp was lit before anyone had asked for light'));
    await page.reload();
    await page.locator('.sheet blockquote').waitFor();
    must(!(await slip.count()), 'it stands beside words that are in no book yet');
    put('books/w-lamp/text/001.json', { id: 't-lamp-1', title: 'Evening', n: 1, blocks: [{ id: 't-lamp-1:1', n: 1, kind: 'p', type: 'para', text: 'So the lamp was lit before anyone had asked for light. Then they sat down.' }], footnotes: [] });
    put('books/w-lamp/meta.json', { id: 'w-lamp', title: 'The Lamp', short: 'The Lamp', author: 'Ben Tester', year: 1902, language: 'en', acquired: '2026-01-02', spineColor: '#6a5a3a' });
    await slip.waitFor();
    must((await slip.innerText()).startsWith('The Lamp'), await slip.innerText());
    // While the books are read for the first time none of them is known. The page is told when that is done.
    const ready = () => page.evaluate(async () => (await import('/ui/js/bus.js')).emit('elsewhere', { changes: [{ kind: 'index', action: 'ready', id: 'archive' }] }));
    for (const [where, empty, what] of [['human-memory/n/Reading.md', { passages: [] }, slip], ['reader/t-lamp-1', { quotations: [] }, page.locator('.quoting')]]) {
      let known = false, asked = 0;
      const answer = (r) => (known ? r.fallback() : (asked++, r.fulfill({ json: empty })));
      await page.route(/\/api\/notes\/(passages|quoting)/, answer);
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${where}`);
      await page.reload();
      await waitForCondition(() => asked > 0, 'not asked');
      must(!(await what.count()), where + ': there already');
      known = true;
      await ready();
      await what.waitFor();
      await page.unroute(/\/api\/notes\/(passages|quoting)/, answer);
    }
  });
  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close();
  await srv?.stop(false);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
