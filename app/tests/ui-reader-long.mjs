// A chapter as long as a whole book, with hundreds of notes beside it. The browser styles its words once, when it opens,
// and not again while you read: counted in elements, so that a slow machine and a fast one say the same.
import fs from 'node:fs';
import { equal, ok } from './helpers/reader.mjs';
import { openLong, still, ID, EMPTY } from './helpers/long.mjs';

const { t, styled } = await openLong(), check = t.runner.check, BEFORE = 't-moby-dick-42';
const go = async (p, id) => { await p.evaluate((id) => { location.hash = '#reader/' + id; }, id); await p.waitForFunction((id) => AX.state.page?.id === id && document.querySelector(`.book[data-text="${id}"] .blk`), id); await still(p); };
const beside = async (p) => { for (const k of ['36', '38']) await p.waitForSelector(`.book[data-text="t-moby-dick-${k}"] .blk`); await still(p); };
const size = (p) => p.evaluate((id) => document.querySelectorAll(`.book[data-text="${id}"] *`).length, ID);

await check('its words are styled once when it opens, and not again while you scroll', async () => {
  // The faces are in before the count: the browser styles every word again when a face it has not met comes in, once for each.
  // The sheets of the other themes come once the app is at rest. Here they are held back and come while you scroll, as they may at any moment.
  const p = await t.page('#reader/' + BEFORE, { init: () => { const later = window.setTimeout; window.setTimeout = (f, ...rest) => f?.name === 'fetchRest' ? 0 : later(f, ...rest); } }); await p.evaluate(() => Promise.all([...document.fonts].map((f) => f.load().catch(() => {})))); await still(p);
  const opened = await styled(p, () => go(p, ID)); await beside(p); const all = await size(p); ok(all > 6000, all + ' elements'); ok(opened.sum < all * 2, 'opening: ' + opened.why);
  let late = 0; const read = await styled(p, async () => { late = await p.evaluate(async () => { const s = document.querySelector('.page-run'), links = [...document.querySelectorAll('link[data-lazy]')].filter((l) => !l.getAttribute('href')), come = Promise.all(links.map((l) => new Promise((done, no) => { l.onload = done; l.onerror = no; l.href = l.dataset.lazy; }))); for (let i = 0; i < 60; i++) { s.scrollTop += 90; await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); } await come; return links.length; }); await still(p); }); ok(late > 5, late + ' sheets came late'); ok(read.sum < all / 4, 'scrolling: ' + read.why); await p.close();
});
await check('a highlight is asked of the page it lies on, not of every word', async () => {
  const css = new URL('../ui/css/', import.meta.url), bare = fs.readdirSync(css).filter((f) => f.endsWith('.css')).flatMap((f) => (fs.readFileSync(new URL(f, css), 'utf8').match(/(?<![\w\])])::highlight\([\w-]+\)/g) || []).map((x) => f + ' ' + x)); equal(bare.join(', '), '', 'without a page before them');
});
// A rule ending in [href] catches every footnote link, including on a page turn.
// The browser has one list for all the rules with :has(…): what one of them ends in is styled again when any of them may have changed.
await check('no rule goes on from :has(…) to what the words of a book are made of', async () => {
  const ui = new URL('../ui/', import.meta.url), files = [...fs.readdirSync(new URL('css/', ui)).map((f) => 'css/' + f), ...fs.readdirSync(new URL('themes/', ui)).map((f) => `themes/${f}/theme.css`)].filter((f) => f.endsWith('.css') && fs.existsSync(new URL(f, ui))), found = [];
  for (const f of files) for (const [, rule] of fs.readFileSync(new URL(f, ui), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*:has\([^{};]*)\{/g)) {
    let bare = rule; for (let was; was !== bare;) { was = bare; bare = bare.replace(/:has\([^()]*\)/g, '~HAS').replace(/:not\([^()]*\)/g, '').replace(/:(?:is|where)\(([^()]*)\)/g, (_, any) => any.split(',').every((x) => /[.#[][^\s>+~]*$/.test(x.trim())) ? '.any' : '').replace(/:(?!has|not|is\b|where)[\w-]+\([^()]*\)/g, ''); }   // what stands in brackets is not where it ends
    for (const one of bare.split(',')) { const [, after] = /~HAS\S*([\s>+~][\s\S]*)$/.exec(one.trim()) || []; if (/\[href\b/.test(after) || /(?:^|[\s>+~])(?:\*|span|p|a|i|em|b|strong|small|mark|sup|sub|div|li|td)?(?::[\w-]+)*$/.test((after || '.none').trim())) found.push(f + ' ' + rule.trim().replace(/\s+/g, ' ')); }
  }
  equal(found.join('\n'), '', 'give it a class');
});
await check('nor while you turn its pages', async () => {
  const p = await t.page('#reader/' + BEFORE); await p.evaluate(() => { AX.state.page.flow.setType({ turned: true }); }); await still(p); await go(p, ID);
  await p.waitForFunction(() => [...document.querySelectorAll('link[data-lazy]')].every((l) => l.sheet?.cssRules.length)); await p.evaluate(() => Promise.all([...document.fonts].map((f) => f.load().catch(() => {})))); await still(p); await still(p); const all = await size(p);   // a letter that comes now is set once in every word, and that is not the turning
  // Chunked turned chapters mount only the active chunk (all ~ 351 elements vs > 6,000 unchunked), so all / 4 collapses to ~87;
  // allow up to 450 across 5 turns (~45/turn for spread footnotes/tethers/folios plus ~107 once when book-away fades chrome),
  // which still catches restyling the mounted chunk (> 1,750) or foot/furniture/leaf-bed thrash (~956).
  const limit = Math.max(Math.floor(all / 4), 450);
  const r = await styled(p, async () => { for (let i = 0; i < 5; i++) { await p.evaluate(() => AX.state.page.flow.turn(1)); await still(p); } }); ok(r.sum < limit, `five pages (all=${all}, limit=${limit}): ` + r.why); equal(await p.evaluate(() => AX.state.page.flow.place().sheet), 6, 'the sixth sheet'); await p.close();
});
await check('the place is the first words in sight, wherever you jump', async () => {
  const p = await t.page('#reader/' + ID); await beside(p);
  const wrong = await p.evaluate(async (id) => {
    const s = document.querySelector('.page-run'), P = document.querySelector(`.book[data-text="${id}"]`), blocks = [...P.querySelectorAll('[data-block]')], out = [];
    for (const f of [.5, .52, .02, .99, .98, .3, .301, .299, .7]) {
      s.scrollTop = P.offsetTop + P.offsetHeight * f; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))));
      // Of a paragraph with less than about half a line left at the top, the next one is told.
      const y = Math.floor(s.getBoundingClientRect().top + 8 + AX.state.page.flow.geo.line * .6), first = blocks.find((b) => b.getBoundingClientRect().bottom > y).dataset.block, said = AX.state.page.flow.place().block; if (first !== said) out.push([f, first, said]);
    } return out;
  }, ID); equal(JSON.stringify(wrong), '[]', 'every place'); 
  await p.evaluate(async (id) => { await AX.state.page.flow.go(id, { block: id + ':2000', at: 12 }); }, ID); const there = await p.evaluate(() => AX.state.page.flow.place()); equal(there.block + ' ' + there.at, ID + ':2000 12', 'the words you asked for'); await p.close();
});
await check('a chapter without a word in it can be scrolled past its title', async () => {
  const p = await t.page('#reader/' + EMPTY, { ready: `.book[data-text="${EMPTY}"] .text-title` }); await p.waitForFunction(() => { const s = document.querySelector('.page-run'); return s && s.scrollHeight > s.clientHeight; }); await still(p);
  const said = await p.evaluate(async (id) => { const s = document.querySelector('.page-run'), P = document.querySelector(`.book[data-text="${id}"]`), title = P.querySelector('.text-title'); s.scrollTop += title.getBoundingClientRect().bottom - s.getBoundingClientRect().top + 4; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))); if (title.getBoundingClientRect().bottom > s.getBoundingClientRect().top) return 'the title is still in sight'; const { textId, block } = AX.state.page.flow.place(); return [textId, block]; }, EMPTY);
  equal(JSON.stringify(said), JSON.stringify([EMPTY, null]), 'where you are'); await p.close();
});
await check('turning pages in every theme draws the furniture for the open page, matching a full settle', async () => {
  const themesDir = new URL('../ui/themes', import.meta.url);
  const allThemes = fs.readdirSync(themesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(new URL(`${d.name}/theme.js`, themesDir)))
    .map((d) => d.name)
    .sort();
  ok(allThemes.length >= 11, `expected all themes, got ${allThemes.length}: ${allThemes.join(', ')}`);

  // Seed user notes across several pages of the chapter so every spread has notes alongside footnotes.
  const p = await t.page('#reader/' + ID, { w: 1920, h: 1080, query: `?theme=${allThemes[0]}&light=day` });
  await p.evaluate(async (textId) => {
    const blks = [...document.querySelectorAll(`.book[data-text="${textId}"] [data-block]`)];
    for (let i = 0; i < Math.min(blks.length, 42); i += 3) {
      const b = blks[i], txt = (b._text || b.textContent || '').trim();
      if (txt.length < 30) continue;
      const quote = txt.slice(0, 24);
      const r = await fetch('/api/annotations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'note', textId, block: b.dataset.block,
          start: 0, end: quote.length, quote,
          note: `Turn furniture check note ${i + 1}.`,
          date: '2026-12-30',
        }),
      });
      if (!r.ok) throw new Error(`POST /api/annotations failed: ${r.status}`);
    }
  }, ID);

  const snap = () => p.evaluate(() => {
    const f = AX.state.page?.flow?.active?.furniture;
    if (!f) return '';
    return f.innerHTML.replace(/href="data:[^"]+"/g, 'href="data:..."').trim();
  });

  for (const theme of allThemes) {
    await p.goto(`${t.base}/ui/index.html?theme=${theme}&light=day#reader/${ID}`, { timeout: 30000 });
    await p.waitForSelector(`.book[data-text="${ID}"] .blk`);
    await p.waitForFunction((th) => document.documentElement.dataset.theme === th && document.documentElement.dataset.light === 'day' && AX.state.page?.flow?.active?.id === 't-moby-dick-37', theme);
    await p.evaluate(() => document.fonts.ready);
    await p.evaluate(() => { AX.state.page.flow.setType({ turned: true }); AX.state.page.flow.edge(false); });
    await still(p);
    await p.waitForFunction(() => {
      const P = AX.state.page?.flow?.active;
      return Boolean(P && P._furnDone && !P._furnPending && !P.furniture.querySelector('.m-tint:not([href])'));
    });
    const first = await snap();
    let changed = false;
    for (let i = 0; i < 4; i++) {
      await p.evaluate(() => AX.state.page.flow.turn(1));
      await still(p);
      await p.waitForFunction(() => {
        const P = AX.state.page?.flow?.active;
        return Boolean(P && P._furnDone && !P._furnPending && !P.furniture.querySelector('.m-tint:not([href])'));
      });
      const afterTurn = await snap();
      await p.evaluate(() => AX.state.page.flow.settle(AX.state.page.flow.active));
      await still(p);
      await p.waitForFunction(() => {
        const P = AX.state.page?.flow?.active;
        return Boolean(P && P._furnDone && !P._furnPending && !P.furniture.querySelector('.m-tint:not([href])'));
      });
      const afterSettle = await snap();
      equal(afterTurn, afterSettle, `${theme} turn ${i + 1}: furniture after turn must match full settle`);
      if (afterTurn !== first) changed = true;
    }
    if (['mordant', 'proof', 'selvedge', 'tacet', 'engine', 'habitus', 'lucubration'].includes(theme)) {
      ok(changed, `${theme}: furniture must update across turns`);
    }
  }
  await p.close();
});
await check('the way back keeps the keyboard while the page moves under it', async () => {
  const p = await t.page('#reader/' + BEFORE); await p.keyboard.press('c'); await p.click('.pp-row.chapter >> text=The Dart'); await p.waitForFunction(() => AX.state.page?.id === 't-moby-dick-62'); await p.keyboard.press('Escape'); await p.waitForSelector('.way-back'); await still(p);
  await p.focus('.way-back'); await p.evaluate(() => { document.querySelector('.page-run').scrollTop += 300; }); await still(p); await still(p); equal(await p.evaluate(() => document.activeElement.className), 'way-back', 'still on it'); await p.keyboard.press('Enter'); await p.waitForFunction((id) => AX.state.page?.id === id, BEFORE); await p.close();
});
await t.finish();
