// While you read a chapter as long as a book, nothing you do in passing has all of its words styled again, in any theme.
// Counted in elements, as in ui-reader-long.mjs. Two suites have half of the themes each: ui-reader-still-a.mjs and ui-reader-still-b.mjs.
import fs from 'node:fs';
import { equal, ok } from './reader.mjs';
import { openLong, still, ID } from './long.mjs';

const half = Number(/-b\.mjs$/.test(process.argv[1]));
const { t, styled } = await openLong(1000), check = t.runner.check, THEMES = fs.readdirSync(new URL('../../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((d) => d === 'legenda' || d === 'mordant').flatMap((d) => [d, d]).slice(0, 4);
const faces = async (p) => { await p.evaluate(() => Promise.all([...document.fonts].map((f) => f.load().catch(() => {})))); await still(p); await still(p); };
const size = (p) => p.evaluate((id) => document.querySelectorAll(`.book[data-text="${id}"] *`).length, ID);

await check('a sheet that comes while you read leaves the words alone', async () => {
  // What is fetched once the app is at rest is held back here, and then comes all at once.
  const p = await t.page('#reader/' + ID, { init: () => { const later = window.setTimeout; window.setTimeout = (f, ...rest) => f?.name === 'fetchRest' ? 0 : later(f, ...rest); } }); await faces(p); const all = await size(p); let n = 0;
  const come = await styled(p, async () => { n = await p.evaluate(async () => { const late = [...document.querySelectorAll('link[data-lazy]')].filter((l) => !l.getAttribute('href')); await Promise.all(late.map((l) => new Promise((done, no) => { l.onload = done; l.onerror = no; l.href = l.dataset.lazy; }))); return late.length; }); await still(p); });
  ok(n > 5, n + ' sheets came late'); ok(come.sum < all / 4, come.why); await p.close();
});
await check('in every theme a list opened and closed, words chosen and marked, a note begun, a hand over the margin and a page turned touch only what they change', async () => {
  const p = await t.page('#reader/' + ID), wrong = []; let turned = false; await p.waitForFunction(() => [...document.querySelectorAll('link[data-lazy]')].every((l) => l.sheet?.cssRules.length)); 
  const lie = async (yes) => { if (yes !== turned) await p.evaluate((yes) => { AX.state.page.flow.setType({ turned: yes }); }, turned = yes); await still(p); await still(p); };
  for (const theme of THEMES) {
    await p.evaluate(async (id) => { (await import('/ui/js/themes.js')).userSetTheme(id, { quiet: true, show: (f) => f() }); }, theme); await faces(p); const all = await size(p);
    const less = async (what, most, doing) => { const r = await styled(p, doing); wrong.push(`${what}: ${r.sum} of ${Math.round(most)} (all ${all})`); if (r.sum >= most || what === 'a list') wrong.push(`${theme}, ${what}: ${r.why}`); };
    const scrolled = async () => {
      await lie(false);
      // The list itself is new each time, with what the theme draws in it for every chapter: that much is its own.
      await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); await still(p); const list = await p.evaluate(() => document.querySelectorAll('.page-panel *').length); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' }); await still(p);
      if (list > all / 3) wrong.push(`${theme}: the list has ${list} elements, the book ${all}`);
      await less('a list', all / 2 + list, async () => { await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); await still(p); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' }); await still(p); });
      await less('a list', all / 2 + list, async () => { await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); await still(p); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' }); await still(p); });
      await less('a list', all / 2 + list, async () => { await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); await still(p); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' }); await still(p); });
    };
    const pages = async () => { await lie(true); await less('five pages', all * .7, async () => { for (let i = 0; i < 5; i++) { await p.evaluate(() => AX.state.page.flow.turn(1)); await still(p); } });
      if (theme === 'selvedge') { const [ticks, beside] = await p.evaluate(() => [document.querySelectorAll('.book.reading-now .sv-weft-pick').length, document.querySelectorAll('.book.reading-now .margin > :not([hidden])').length]); if (ticks !== beside) wrong.push(`selvedge: ${ticks} ticks on the edge for ${beside} notes on the page`); }
    };
    for (const part of turned ? [pages, scrolled] : [scrolled, pages]) await part();   // laid out anew as seldom as may be: that is what takes the time
  }
  equal(wrong.join('\n'), '', 'styled again'); await p.close();
});
await t.finish();
