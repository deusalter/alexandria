// While you read a chapter as long as a book, nothing you do in passing has all of its words styled again, in any theme.
// Counted in elements, as in ui-reader-long.mjs. Two suites have half of the themes each: ui-reader-still-a.mjs and ui-reader-still-b.mjs.
import fs from 'node:fs';
import { equal, ok } from './reader.mjs';
import { openLong, still, ID } from './long.mjs';

const half = Number(/-b\.mjs$/.test(process.argv[1]));
const { t, styled } = await openLong(1000), check = t.runner.check, THEMES = fs.readdirSync(new URL('../../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((_, i) => i % 2 === half);
const faces = async (p) => { await p.evaluate(() => Promise.all([...document.fonts].map((f) => f.load().catch(() => {})))); await still(p); await still(p); };
const size = (p) => p.evaluate((id) => document.querySelectorAll(`.book[data-text="${id}"] *`).length, ID);

await check('a sheet that comes while you read leaves the words alone', async () => {
  // What is fetched once the app is at rest is held back here, and then comes all at once.
  const p = await t.page('#reader/' + ID, { scroll: true, init: () => { const later = window.setTimeout; window.setTimeout = (f, ...rest) => f?.name === 'fetchRest' ? 0 : later(f, ...rest); } }); await faces(p); const all = await size(p); let n = 0;
  const come = await styled(p, async () => { n = await p.evaluate(async () => { const late = [...document.querySelectorAll('link[data-lazy]')].filter((l) => !l.getAttribute('href')); await Promise.all(late.map((l) => new Promise((done, no) => { l.onload = done; l.onerror = no; l.href = l.dataset.lazy; }))); return late.length; }); await still(p); });
  ok(n > 5, n + ' sheets came late'); ok(come.sum < all / 4, come.why); await p.close();
});
await check('in every theme a list opened and closed, words chosen and marked, a note begun, a hand over the margin and a page turned touch only what they change', async () => {
  const p = await t.page('#reader/' + ID, { scroll: true }), wrong = []; let turned = false; await p.waitForFunction(() => [...document.querySelectorAll('link[data-lazy]')].every((l) => l.sheet?.cssRules.length)); equal(THEMES.length, half ? 5 : 6, 'themes');
  const lie = async (yes) => { if (yes !== turned) await p.evaluate((yes) => { AX.state.page.flow.setType({ turned: yes }); }, turned = yes); await still(p); await still(p); };
  for (const theme of THEMES) {
    await p.evaluate(async (id) => { (await import('/ui/js/themes.js')).userSetTheme(id, { quiet: true, show: (f) => f() }); }, theme); await faces(p); const all = await size(p);
    const less = async (what, most, doing) => { const r = await styled(p, doing); if (r.sum >= most) wrong.push(`${theme}, ${what}: ${r.why}`); };
    const scrolled = async () => {
      await lie(false);
      // Keep the drag and clearing click on unmarked prose, not on a mark left by an earlier theme.
      await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`).scrollIntoView({ block: 'center' }), `${ID}:30`); await still(p); await still(p);
      // The list itself is new each time, with what the theme draws in it for every chapter: that much is its own. It comes in over a few frames, more of them on a slow machine.
      await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); await still(p); const list = await p.evaluate(() => document.querySelectorAll('.page-panel *').length); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' }); await still(p);
      if (list > all / 3) wrong.push(`${theme}: the list has ${list} elements, the book ${all}`);
      await less('a list', all / 2 + list * 2, async () => { await p.keyboard.press('c'); await p.waitForSelector('.page-panel:not([hidden])'); await still(p); await p.keyboard.press('Escape'); await p.waitForSelector('.page-panel', { state: 'hidden' }); await still(p); });
      // Wake the page and reset the rest timer before hovering the margin, so an earlier timer does not fire mid-check.
      await p.mouse.move(60, 120); await still(p);
      await p.evaluate(() => {
        window.__muts = [];
        window.__mo?.disconnect();
        const tag = (n) => n?.nodeType === 1 ? `${n.tagName.toLowerCase()}${n.id ? '#' + n.id : ''}${typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}` : '#text';
        window.__mo = new MutationObserver((list) => {
          for (const m of list) {
            if (window.__muts.length < 40) window.__muts.push(`${m.type}:${tag(m.target)}:${m.attributeName || ''}+${m.addedNodes.length}-${m.removedNodes.length}`);
          }
        });
        window.__mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
      });
      const rMargin = await styled(p, async () => { for (const x of [60, 1200]) for (const y of [200, 400, 600]) { await p.mouse.move(x, y); await still(p); } }, { inv: true });
      const diag = await p.evaluate(() => {
        window.__mo?.disconnect();
        const hit = (x, y) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className || '').trim().split(/\s+/).slice(0, 2).join('.')}` : 'none'; };
        const P = window.AX?.state?.page?.flow?.active;
        return { muts: window.__muts, hits: [[60,200],[60,400],[60,600],[1200,200]].map(([x,y]) => `${x},${y}=${hit(x,y)}`), bandsComplete: P?._bandsComplete, liveBands: P?._bands?.filter((b) => b.live).length, bookCount: document.querySelectorAll('.book').length };
      });
      if (rMargin.sum >= all / 20) wrong.push(`${theme}, the margin (all=${all}): ${rMargin.why} | diag=${JSON.stringify(diag)}`);
      await less('words', all / 8, async () => { await p.mouse.move(520, 400); await p.mouse.down(); await p.mouse.move(640, 430, { steps: 4 }); await p.mouse.up(); await still(p); await p.keyboard.press('Escape'); await p.mouse.click(600, 300); await still(p); });
      // One paragraph is set again then, and the others need not know: a rule that begins at any element ("* + *", "p + p") would have all of them asked.
      // What a theme draws beside the page is drawn anew each time, and is not counted against it.
      const [words, drawn] = await p.evaluate((id) => ['.column', '.furniture'].map((x) => document.querySelectorAll(`.book[data-text="${id}"] ${x} *`).length), ID);
      const choose = async (n) => { await p.evaluate(async (id) => { const { rangeOf } = await import('/ui/reader/offsets.js'), s = getSelection(), el = document.querySelector(`[data-block="${id}"]`); el.scrollIntoView({ block: 'center' }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))); s.removeAllRanges(); s.addRange(rangeOf(el, 5, 40)); }, `${ID}:${n}`); await p.waitForSelector('.selbar:not([hidden])'); }, n = THEMES.indexOf(theme) * 2 + 5;
      await choose(n); await still(p); await less('a mark', words / 2 + drawn * 3, async () => { await p.keyboard.press('m'); await p.waitForSelector(`[data-block="${ID}:${n}"] mark`); await still(p); });
      await choose(n + 1); await still(p); await less('a note', words / 2 + drawn * 5, async () => { await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await still(p); }); await p.keyboard.press('Escape'); await p.evaluate(() => { document.activeElement.blur(); getSelection().removeAllRanges(); }); await still(p);
    };
    const pages = async () => { await lie(true); await less('five pages', all * .7, async () => { for (let i = 0; i < 5; i++) { await p.evaluate(() => AX.state.page.flow.turn(1)); await still(p); } });
      if (theme === 'selvedge') { const [ticks, beside] = await p.evaluate(() => [document.querySelectorAll('.book.reading-now .sv-weft-pick').length, document.querySelectorAll('.book.reading-now .margin > :not([hidden])').length]); if (ticks !== beside) wrong.push(`selvedge: ${ticks} ticks on the edge for ${beside} notes on the page`); }
    };
    for (const part of turned ? [pages, scrolled] : [scrolled, pages]) await part();   // laid out anew as seldom as may be: that is what takes the time
  }
  equal(wrong.join('\n'), '', 'styled again'); await p.close();
});
await t.finish();
