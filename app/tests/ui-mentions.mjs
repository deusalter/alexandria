#!/usr/bin/env node
// UI test: beside a note, the places that name it without a link, and the press that makes one a link and takes it back.
import fs from 'node:fs';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

try {
  srv = await startRealServer();
  const root = path.join(srv.archiveDir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  const put = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  put('Moby Dick.md', 'A whale.\n');
  put('Shelf.md', 'Start with [[Moby Dick]].\n');
  const diary = 'Rain. I have not finished Moby Dick yet.\n\nTomorrow.\n';
  put('Diary.md', diary);

  must((await fetch(`${srv.baseUrl}/api/notes/tree`, { headers: srv.headers })).ok, 'the folders cannot be read');
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));

  await runner.check('a note that names this one stands under it, and one press makes the name a link', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Moby%20Dick.md`);
    await page.waitForSelector('.mg-named');
    must((await page.locator('.mg-named').count()) === 1, 'more than the one stands there');
    must((await page.textContent('.mg-named .mg-say')).trim() === 'I have not finished Moby Dick yet.', await page.textContent('.mg-named .mg-say'));
    must((await page.textContent('.mg-named u')) === 'Moby Dick', 'the name is not marked');
    await page.locator('.mg-link').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.mg-named') && document.querySelectorAll('.mg-from').length === 2);
    must(read('Diary.md') === diary.replace('Moby Dick', '[[Moby Dick]]'), read('Diary.md'));
    // The button you pressed is gone with the mention: the keyboard stays beside the note.
    await page.waitForFunction(() => document.activeElement.closest('.mg'));
  });

  await runner.check('Undo takes the brackets away again, and leaves the words', async () => {
    await page.click('#toast button');
    await page.waitForSelector('.mg-named');
    await waitForCondition(() => read('Diary.md') === diary, 'the note is not as it was');
    must((await page.locator('.mg-from').count()) === 1, 'it still stands among what leads here');
  });

  await runner.check('a note that changed since it was quoted is not written into', async () => {
    const changed = 'Sun. I have not finished Moby Dick yet.\n';
    put('Diary.md', changed);
    await page.click('.mg-link');
    await page.waitForFunction(() => document.querySelector('.mg-named .mg-say').textContent.startsWith('I have'));
    must(read('Diary.md') === changed, read('Diary.md'));
  });

  await runner.check('under a new name the note is looked for again', async () => {
    put('Elsewhere.md', 'The Cetacean sounded.\n');
    await page.waitForFunction(() => fetch('/api/notes/list?q=Elsewhere').then(r => r.json()).then(j => j.notes.length));
    await page.fill('.ns-title', 'Cetacean');
    await page.press('.ns-title', 'Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.mg-named u')].some(x => x.textContent === 'Cetacean'));
  });

  await runner.check('what a press on more brings is in sight, with the keyboard on the first of it', async () => {
    put('Harbour.md', 'Boats.\n');
    for (let i = 1; i <= 8; i++) put(`Tide ${i}.md`, `On day ${i} ${'the water stood high against the old wall and '.repeat(3)}we left [[Harbour]].\n`);
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await page.setViewportSize({ width: 1280, height: 520 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Harbour.md`);
    await page.reload();
    await page.focus('.mg-more');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.mg-from').length === 8);
    await page.waitForFunction(() => {
      const at = document.activeElement, box = at.getBoundingClientRect(), side = at.closest('.nt-side').getBoundingClientRect();
      return at === document.querySelectorAll('.mg-from')[4] && box.top >= side.top && box.bottom <= side.bottom + 1;
    });
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await runner.check('a sentence that leads here reads as on its own page, whatever it stands in', async () => {
    const said = [
      ['a task', '- [ ] Ask [[Ines Varga]] about the **bar** in 1851. Or not - perhaps.', 'Ask |Ines Varga| about the bar in 1851. Or not - perhaps.'],
      ['a quotation', '> 2. *Then* [[Ines Varga|Ines]] left with [[People/Tomas|him]].', 'Then |Ines| left with him.'],
      ['a table', '| Day | Pilot | Water |\n| --- | --- | --- |\n| 3 | [[Ines Varga\\|Ines]] | low |', '3 · |Ines| · low'],
      ['bold', 'We waited. *We asked [[Ines Varga]].* She said no.', 'We asked |Ines Varga|. She said no.'],
      ['a table of notes', 'See [[Harbour.canvas]] and [[Lists/Shelf.base#Cards]] of [[Ines Varga]].', 'See Harbour and Shelf, Cards of |Ines Varga|.'],
      ['a heading', '## What [[Ines Varga]] said', 'What |Ines Varga| said'],
      ['only named', '- ~~Ines Varga~~ is ==late==, `again`', '|Ines Varga| is late, again'],
      ['a footnote', 'The boats^[see [[Ines Varga]]] left.', 'The boats^[see |Ines Varga|] left.'],
    ];
    put('Ines Varga.md', 'A pilot.\n');
    for (const [name, text] of said) put(`${name}.md`, text + '\n');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Ines%20Varga.md`);
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.mg-from, .mg-named').length > 4);
    if (await page.locator('.mg-more').count()) await page.locator('.mg-more').first().click();
    await page.waitForFunction(n => document.querySelectorAll('.mg-from, .mg-named').length === n, said.length);
    const now = Object.fromEntries(await page.evaluate(() => [...document.querySelectorAll('.mg-from, .mg-at')].map(x => {
      const say = x.querySelector('.mg-say').cloneNode(true);
      say.querySelector('u')?.replaceWith('|' + say.querySelector('u').textContent + '|');
      return [x.querySelector('.mg-by').textContent, say.textContent.trim()];
    })));
    const other = said.filter(([name, , read]) => now[name] !== read).map(([name, , read]) => `${name}: “${now[name]}”, not “${read}”`);
    must(!other.length, other.join('; '));
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
