#!/usr/bin/env node
// UI test: years of days. A link to a day goes to that very day and stays at it; a tag in a day finds the others; today takes a
// daily template as a page, with its properties and the days beside it, and offers the names of your notes after [[.
import { notesAt } from './helpers/daybook.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, createRunner, launchBrowser, patient, startRealServer, waitForCondition } from './ui-harness.mjs';

const runner = createRunner(), errors = [], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-days-led-')), yours = path.join(dir, 'memory', 'yours');
const must = (ok, what) => { if (!ok) throw new Error(what); };
const put = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, away = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
for (let n = 0; n < 300; n++) {
  const day = iso(new Date(2024, 0, 1 + n));
  put(`memory/yours/${day}-entry.md`, `---\nid: h-${day}\ndate: ${day}\ntitle: ${day}\nkind: journal\n---\n\n${n === 299 ? 'See [[2024-03-05]]. #harbour\n\n' : ''}${n === 60 ? 'Low water. #harbour\n\n' : ''}${'The tide went out over the flats, and the light with it. '.repeat(4 + (n % 5))}\n\n- [ ] Mend the net\n`);
}
put('memory/notes/Harbour master.md', 'Keeps the bell.\n');
put('templates/day/Daily.md', '---\nweather: \nboat: Heron\n---\n<< [[{{yesterday}}]] | [[{{tomorrow}}]] >>\n\n## Seen\n\n{{cursor}}\n\n## To do\n\n- [ ] Look at the ropes\n');
const written = () => fs.readdirSync(yours).filter(f => f.startsWith(away(0))).map(f => fs.readFileSync(path.join(yours, f), 'utf8')).join('\n');
let srv, browser;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir, keepArchive: true }), launchBrowser()]);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage(); page.setDefaultTimeout(patient(12000)); page.on('pageerror', e => errors.push(e.message));
  const at = async hash => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant${notesAt(hash)}`); await page.waitForSelector('.db.scroller .db-day'); };
  /** How far under the top of the page this day begins, once the typefaces are here and nothing moves any more. */
  const top = id => page.evaluate(async id => {
    await document.fonts.ready;
    const row = document.querySelector(`.db-day[data-id="${id}"]`), scroll = row.closest('.scroller'), y = () => Math.round(row.getBoundingClientRect().top - scroll.getBoundingClientRect().top);
    for (let was = NaN, same = 0; same < 6;) { await new Promise(requestAnimationFrame); same = y() === was ? same + 1 : 0; was = y(); }
    return y();
  }, id);
  const inSight = async id => { const y = await top(id); must(y >= 0 && y < 200, `${id} begins ${y} under the top`); };

  await runner.check('the address of a day opens the daybook at that day, however many stand before it', async () => { await at('/h-2024-03-05'); await inSight('h-2024-03-05'); });
  await runner.check('so does a link in another day', async () => {
    await at('');
    await page.locator('.db-day[data-id="h-2024-10-26"] a.wl').click();
    await page.waitForFunction(() => location.hash.endsWith('h-2024-03-05'));
    await inSight('h-2024-03-05');
  });
  await runner.check('from there you scroll as you like: nothing brings you back', async () => {
    await at('/h-2024-03-05'); await page.locator('.db.scroller').hover(); await page.mouse.wheel(0, 900);
    await page.waitForFunction(() => document.querySelector('.db-day[data-id="h-2024-03-05"]').getBoundingClientRect().bottom < 0);
    const y = await top('h-2024-03-05'); must(y < 0, `it was put back: ${y}`);
  });
  await runner.check('a tag in a day finds the days that have it, and opens nothing for writing', async () => {
    await at(''); await page.locator('.db-day[data-id="h-2024-10-26"] .md-tag').click();
    await waitForCondition(async () => (await page.locator('.nc-hit[href*="/h-"]').evaluateAll(l => l.map(a => a.getAttribute('href').split('/').pop()).join())) === 'h-2024-10-26,h-2024-03-01', 'the days with the tag');
    must(!(await page.locator('.db .md-edit').count()), 'the day is open for writing');
    await page.locator('.nc-find').fill('');
  });
  await runner.check('a daily template is a page at once: its properties, the days beside it, a box, and your words where it says', async () => {
    await at(''); await page.locator('.tp-names button', { hasText: 'Daily' }).click();
    await page.waitForFunction(() => document.activeElement?.matches('.today .md-edit'));
    const page_ = page.locator('.today .sheet');
    must((await page_.locator('.md-prop').allInnerTexts()).map(x => x.replace(/\s+/g, ' ').trim()).join() === 'weather,boat Heron', 'its properties: ' + await page_.locator('.md-prop').allInnerTexts());
    must((await page_.locator('a.wl').allInnerTexts()).join() === [away(-1), away(1)].join(), 'the days beside it: ' + await page_.locator('a.wl').allInnerTexts());
    must(!written(), 'it is kept before you wrote');
    await page.keyboard.type('A heron');
    await waitForCondition(() => written().includes('## Seen\n\nA heron\n\n## To do\n\n- [ ] Look at the ropes'), 'the day is kept: ' + written());
    await page.locator('.today button.db-then').waitFor({ state: 'attached' }); // and what can be done with a day can be done with it
  });
  await runner.check('you can give a property its value there', async () => {
    await page.locator('.today .md-front').click(); await page.waitForSelector('.today .md-edit:focus');
    await page.evaluate(() => { const e = document.activeElement, at = e.value.indexOf('weather:') + 9; e.setSelectionRange(at, at); });
    await page.keyboard.type('fog');
    await waitForCondition(() => written().includes('weather: fog\n'), 'the value: ' + written());
  });
  await runner.check('you come back to the same page, and it is kept once', async () => { await at(''); await page.locator('.today .sheet', { hasText: 'A heron' }).waitFor(); must(written().match(/A heron/g).length === 1, written()); });
  await runner.check('after [[ the names of your notes are offered, on an empty day and on an earlier one', async () => {
    for (const f of fs.readdirSync(yours)) if (f.startsWith(away(0))) fs.rmSync(path.join(yours, f));
    await page.waitForSelector('.today .db-write'); await page.locator('.db-write').click();
    await page.keyboard.type('Met the [[Harb'); await page.locator('[role=option]', { hasText: 'Harbour master' }).waitFor();
    await page.keyboard.press('Enter'); await page.keyboard.type(' at noon');
    await waitForCondition(() => written().includes('Met the [[Harbour master]] at noon'), 'the link: ' + written());
    await page.locator('.db-day[data-id="h-2024-10-26"] .md-block').nth(1).click(); await page.waitForSelector('.md-edit:focus');
    await page.keyboard.press('Control+End'); await page.keyboard.type(' [[Harb'); await page.locator('[role=option]', { hasText: 'Harbour master' }).waitFor(); await page.keyboard.press('Escape');
  });
  /** A today with nothing on it: what the page you leave was still keeping has come first. */
  const anew = async () => {
    await page.goto('about:blank');
    for (let calm = 0; calm < 6; await new Promise(r => setTimeout(r, 60))) { const own = fs.readdirSync(yours).filter(f => f.startsWith(away(0))); calm = own.length ? 0 : calm + 1; for (const f of own) fs.rmSync(path.join(yours, f)); }
    await at(''); await page.waitForSelector('.today .db-write');
  };
  const SAID = 'A long morning with the [[Harbour master]]', shows = () => page.evaluate(() => { const box = document.querySelector('.today .db-write'), page = document.querySelector('.today .sheet'); return box ? box.value : page.querySelector('.md-edit')?.value ?? page.innerText.trim(); });
  const press = async (key, n = 1) => { for (let i = 0; i < n; i++) await page.keyboard.press(key); };
  /** Steps back until it says so again. */
  const backTo = async (words, most = 80) => { for (let i = 0; i < most; i++) { await press('Control+z'); if ((await shows()).includes(words)) return; } throw new Error(`it does not come back: ${await shows()}`); };
  for (const [how, empty] of [['all at once', () => press('Control+a').then(() => press('Delete'))], ['letter by letter', () => press('Backspace', SAID.length + 4)], ['word by word', () => press('Control+Backspace', 16)], ['and written on after that', () => press('Control+a').then(() => press('Delete')).then(() => page.keyboard.type('No'))]])
    await runner.check(`a today you emptied ${how} comes back with Ctrl+Z, on the page and in its file`, async () => {
      await anew(); await page.locator('.db-write').click(); await page.keyboard.type('A long morning with the [[Harb'); await page.locator('[role=option]').first().waitFor(); await press('Enter');
      await waitForCondition(() => written().includes(SAID), 'kept'); await empty();
      await waitForCondition(() => !written().includes('A long'), 'gone from the file: ' + written()); await backTo(SAID);
      await waitForCondition(() => written().includes(SAID), 'back in the file: ' + written());
    });
  await runner.check('a template taken back leaves the field and the names; Ctrl+Y brings back it, and what you wrote on it', async () => {
    fs.writeFileSync(path.join(dir, 'templates/day/Plain.md'), '## Seen\n\n{{cursor}}\n\n## To do\n\n- [ ] Ropes\n'); await anew();
    const take = async () => { await page.locator('.tp-names button', { hasText: 'Plain' }).click(); await page.waitForFunction(() => document.activeElement?.matches('.today .md-edit')); }, field = () => page.waitForFunction(() => { const b = document.querySelector('.today .db-write'); return b && !b.value && document.activeElement === b; });
    await take(); await press('Control+z'); await field(); await press('Control+z'); await field(); // no further back than nothing
    await press('Control+y'); await page.locator('.today .sheet', { hasText: 'Ropes' }).waitFor(); must(!written(), 'a template alone was kept: ' + written());
    await press('Control+z'); await field(); await take(); await page.keyboard.type('Two herons'); await waitForCondition(() => written().includes('Two herons'), 'kept');
    for (let i = 0; i < 12 && !(await page.locator('.today .db-write').count()); i++) { await press('Control+z'); await page.waitForTimeout(30); }
    await field(); await waitForCondition(() => !written().includes('Two herons'), 'taken back in the file'); await press('Control+y'); await page.locator('.today .sheet', { hasText: 'Ropes' }).waitFor();
    for (let i = 0; i < 12 && !(await shows()).includes('Two herons'); i++) { await press('Control+y'); await page.waitForTimeout(30); }
    await waitForCondition(() => /## Seen[^]*Two herons[^]*- \[ \] Ropes/.test(written()), 'all of it is back: ' + written());
  });
  await runner.check('what you wrote in an empty line and took out again comes back first, on a template and in a note', async () => {
    await anew(); await page.locator('.tp-names button', { hasText: 'Plain' }).click(); await page.waitForFunction(() => document.activeElement?.matches('.today .md-edit'));
    await page.keyboard.type('Two herons'); await press('Backspace', 10); await backTo('Two herons'); must(await page.locator('.today .sheet', { hasText: 'Ropes' }).count(), 'the template went away');
    await page.evaluate(() => { location.hash = '#human-memory/n/Harbour%20master.md'; }); await page.locator('.ns .sheet-end').click(); await page.waitForSelector('.ns .md-edit:focus');
    await page.keyboard.type('And the light'); await press('Backspace', 13); for (let i = 0; i < 40 && (await page.evaluate(() => document.activeElement?.value)) !== 'And the light'; i++) await press('Control+z');
    await waitForCondition(() => /And the light/.test(fs.readFileSync(path.join(dir, 'memory/notes/Harbour master.md'), 'utf8')), 'the note');
  });
  await runner.check('no errors in the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
