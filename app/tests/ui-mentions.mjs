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

  await runner.check('the days that lead to a note stand beside it, the last first; a line that is nothing but its name is not said again', async () => {
    const days = path.join(srv.archiveDir, 'memory', 'yours');
    fs.mkdirSync(days, { recursive: true });
    put('Boatyard.md', 'Tar and planks.\n\n> Smells of rope.\n\n^smell\n');
    put('Places.md', '- [[Boatyard]]\n'); put('Errands.md', '- [ ] Ask at the [[Boatyard]] about oars\n');
    for (let n = 1; n < 8; n++) fs.writeFileSync(path.join(days, `2025-04-0${n}-entry.md`), `---\nid: h-2025-04-0${n}\ndate: 2025-04-0${n}\ntitle: 2025-04-0${n}\nkind: journal\n---\n\nDay ${n} at the [[Boatyard]].\n`);
    await waitForCondition(async () => (await (await fetch(`${srv.baseUrl}/api/notes/days?path=Boatyard.md`, { headers: srv.headers })).json()).days?.length === 7, 'the days are not known');
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/n/Boatyard.md`);
    await page.reload();
    await page.waitForSelector('.mg-day');
    const said = await page.locator('.mg-from:not(.mg-day)').evaluateAll(l => l.map(x => [...x.children].map(c => c.textContent).join(': ')).sort().join(' | '));
    must(said === 'Errands: Ask at the Boatyard about oars | Places', said);
    must((await page.locator('.mg-day').count()) === 4 && (await page.textContent('.mg-day')) === '7 April 2025Day 7 at the Boatyard.', await page.textContent('.mg-day'));
    must(!(await page.locator('.ns').innerText()).includes('^smell'), 'the name of a block is shown');
    await page.locator('.mg-more').focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.mg-day').length === 7 && document.activeElement === document.querySelectorAll('.mg-day')[4]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash.endsWith('/h-2025-04-03'));
  });

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
