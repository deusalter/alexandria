#!/usr/bin/env node
// UI test: years of days. A link to a day goes to that very day and stays at it; a tag in a day finds the others; today takes a
// daily template as a page, with its properties and the days beside it, and offers the names of your notes after [[.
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
  const at = async hash => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory${hash}`); await page.waitForSelector('.db.scroller .db-day'); };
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
  await runner.check('a today you emptied comes back with Ctrl+Z, on the page and in its file, and a step back too many with Ctrl+Y', async () => {
    const anew = async () => { for (const f of fs.readdirSync(yours)) if (f.startsWith(away(0))) fs.rmSync(path.join(yours, f)); await at(''); await page.waitForSelector('.today .db-write'); };
    const empty = () => page.waitForFunction(() => { const b = document.querySelector('.today .db-write'); return b && !b.value && document.activeElement === b; }), reads = words => page.locator('.today .sheet', { hasText: words }).waitFor();
    await anew(); await page.locator('.db-write').click(); await page.keyboard.type('A long morning with the [[Harb'); await page.locator('[role=option]').first().waitFor(); await page.keyboard.press('Enter');
    for (const wait of [false, true]) { // before it has been kept, and after
      if (wait) await waitForCondition(() => written().includes('A long morning with the [[Harbour master]]'), 'kept');
      await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await empty();
      if (wait) await waitForCondition(() => !written().includes('A long morning'), 'emptied');
      await page.keyboard.press('Control+z'); await page.waitForFunction(() => document.activeElement?.value === 'A long morning with the [[Harbour master]]');
    }
    await waitForCondition(() => written().includes('A long morning with the [[Harbour master]]'), 'back in the file: ' + written());
    fs.writeFileSync(path.join(dir, 'templates/day/Plain.md'), '## Seen\n\n{{cursor}}\n\n## To do\n\n- [ ] Ropes\n'); await anew();
    await page.locator('.tp-names button', { hasText: 'Plain' }).click(); await page.waitForFunction(() => document.activeElement?.matches('.today .md-edit'));
    await page.keyboard.press('Control+z'); await empty(); await page.keyboard.press('Control+z'); await empty(); // no further back than nothing
    await page.keyboard.press('Control+y'); await reads('Ropes'); must(!written(), 'a template alone was kept: ' + written());
    await page.locator('.today .sheet h3').first().click(); await page.waitForSelector('.today .md-edit:focus'); await page.keyboard.press('End'); await page.keyboard.type(' today');
    await waitForCondition(() => written().includes('## Seen today'), 'kept: ' + written());
    await page.keyboard.press('Escape'); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await empty(); await page.keyboard.press('Control+z'); await reads('Seen today'); await reads('Ropes');
    await waitForCondition(() => /## Seen today[^]*- \[ \] Ropes/.test(written()), 'back in the file: ' + written());
  });
  await runner.check('no errors in the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  await browser?.close(); await srv?.stop(false); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(runner.finish() ? 1 : 0);
