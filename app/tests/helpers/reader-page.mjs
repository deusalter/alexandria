// The Reader as a book: opening, moving, two pages, contents, finding, going back, bookmarks, type.
// Four suites share these checks, so that they can run side by side: ui-reader-page-a, -b and -c, each every third one, and -d.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, at, kept, select } from './reader.mjs';
import { besideThePage } from './beside.mjs';

const t = await openReader(['w-moby-dick', 'w-phaedrus']), check = t.runner.check, part = 'abcd'.indexOf(new URL(import.meta.url).searchParams.get('part')), M = '#reader/t-moby-dick-';
const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
const active = (p, id) => p.waitForFunction((id) => window.AX.state.page?.id === id, id);
const press = async (p, ...keys) => { for (const k of keys) { await p.keyboard.press(k); await settle(p); } };

const mine = (checks) => checks.filter((_, i) => i % 3 === part);
await t.together(mine([
  () => check('a chapter opens at its name, with nothing before the text', async () => {
    const p = await t.page(M + '42'), r = await p.evaluate(() => { const b = document.querySelector('.book[data-text="t-moby-dick-42"]'), c = b.querySelector('.column'); return [c.firstElementChild.className, c.querySelector('h1').textContent, c.children[1].className.includes('first'), c.querySelector('h1').getBoundingClientRect().top > 60]; });
    equal(r, ['text-head', 'The Whiteness of the Whale', true, true], 'opening');
  }),
  () => check('a theme that measures the paragraphs does not lay a long chapter out again for each of them', async () => {
    const p = await t.page('#reader/t-phaedrus-1', { scroll: true }), cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable'); const layouts = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value, many = await p.locator('.book .blk').count(); ok(many > 300, 'a long chapter: ' + many);
    for (const theme of ['tacet', 'engine', 'habitus', 'lucubration', 'selvedge']) { const was = await layouts(); await p.evaluate((x) => AX.userSetTheme(x, { quiet: true }), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.book .blk'), theme); await settle(p); await settle(p); const n = await layouts() - was; ok(n < many / 2, `${theme}: ${n} times for ${many} paragraphs`); }
  }),
  () => check('while you write in a panel, Alt with a bracket still changes chapter', async () => {
    const p = await t.page(M + '42'); await press(p, 'f'); await p.keyboard.type('whale'); await press(p, 'Alt+]'); await active(p, 't-moby-dick-43'); await p.close();
  }),
  () => check('a book opens also when the archive is read again while its chapters are on their way', async () => {
    for (const [asked, part, before] of [['w-phaedrus', '/api/works/w-phaedrus/texts', 0], ['w-phaedrus', '/api/works/w-phaedrus/texts', 1], ['t-phaedrus-1', '/api/texts/t-phaedrus-1', 1], ['t-phaedrus-1', '/api/works/w-phaedrus/texts', 0]]) {
      const p = await t.page('#library', { ready: '.page.library' }), again = () => p.evaluate(async () => { await (await import('/ui/js/archive.js')).refresh(); });
      for (let i = 0; i < before; i++) await again();
      let letGo, came; const held = new Promise((r) => { letGo = r; }), waiting = new Promise((r) => { came = r; }); let first = true;
      await p.route((u) => u.pathname === part, async (r) => { if (first) { first = false; came(); await held; } await r.continue(); });
      await p.evaluate((x) => AX.go('#reader/' + x), asked); await waiting; await again(); letGo();
      const what = `${asked}, ${part} held, read again ${before} times before`;
      await p.waitForSelector('.book[data-text="t-phaedrus-1"] .blk', { timeout: 8000 }).catch(async () => { throw new Error(what + ': ' + (await p.innerText('.page.reader').catch(() => 'nothing')).slice(0, 90)); });
      await p.waitForFunction(() => ALEXANDRIA.isWorkTextsLoaded('w-phaedrus') && ALEXANDRIA.isTextLoaded('t-phaedrus-1'), null, { timeout: 8000 }).catch(() => {});   // it may be drawn a moment before its book is here again
      equal(await p.evaluate(() => { const ids = ALEXANDRIA.texts.filter((x) => x.workId === 'w-phaedrus').map((x) => x.id); return [ALEXANDRIA.isWorkTextsLoaded('w-phaedrus'), ALEXANDRIA.isTextLoaded('t-phaedrus-1'), ids.length - new Set(ids).size]; }), [true, true, 0], what);
      await p.close();
    }
  }),
  () => check('a chapter that is drawn is here, with its book, also when the archive was read again just before', async () => {
    const p = await t.page('#library', { ready: '.page.library' });
    await p.evaluate(async () => { const a = await import('/ui/js/archive.js'); await a.openChapter('t-phaedrus-1'); await a.refresh(); if (ALEXANDRIA.isTextLoaded('t-phaedrus-1')) throw new Error('still here'); a.keepChapter('t-phaedrus-1'); });
    await p.waitForFunction(() => ALEXANDRIA.isTextLoaded('t-phaedrus-1') && ALEXANDRIA.isWorkTextsLoaded('w-phaedrus')); await p.close();
  }),
  () => check('after a restart, a chapter not yet here says what to do', async () => {
    const p = await t.page(M + '42'), said = 'Alexandria restarted. Open the new link printed when the server started, or reopen the desktop app.';
    await p.route('**/api/texts/t-moby-dick-120', (r) => r.fulfill({ status: 403, json: { error: said, code: 'invalid_token' } })); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-120'; }); await p.waitForSelector(`.saying .read-status >> text=${said}`);
    await p.setViewportSize({ width: 800, height: 700 }); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; }); await settle(p); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-120'; }); await p.waitForSelector('.read-foot.tall .read-status >> text=Alexandria restarted.');
    equal(await p.evaluate(() => { const a = document.querySelector('.read-status').getBoundingClientRect(); return [...document.querySelectorAll('.read-foot .acts button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; }).length; }), 0, 'over no button'); await p.close();
  }),
  () => check('in every theme lines are filled one after another, and the words in small capitals have no hyphen inside them', async () => {
    const p = await t.page(M + '42'); for (const theme of ['mordant', 'tacet', 'legenda', 'lucubration', 'selvedge']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.book .blk'), theme); equal(await p.evaluate(() => [...document.querySelectorAll('.book p.blk')].filter((e) => getComputedStyle(e).textWrapStyle !== 'auto').length), 0, theme); }
    const first = () => p.evaluate(() => { const el = document.querySelector('.book[data-text="t-moby-dick-42"] .blk.first'); return [el.querySelector('.led').textContent, el.nextElementSibling.textContent.includes('\u00ad')]; }); equal(await first(), ['hat the white whale was', true], 'as it opens');
  }),
  () => check('→ and ← turn a page while the text scrolls, as Page Down and Page Up do', async () => {
    // How far the words of the chapter have gone up, once they stand still: the chapter before it may come only now, and then the same page lies further down.
    const p = await t.page(M + '37', { scroll: true }), top = () => p.evaluate(() => new Promise((r) => { const s = document.querySelector('.page-run'), gone = () => s.getBoundingClientRect().top - document.querySelector('.book[data-text="t-moby-dick-37"] .blk').getBoundingClientRect().top; let was = NaN, n = 0; const f = () => { const now = gone(); n = Math.abs(now - was) < 0.5 ? n + 1 : 0; was = now; n > 8 ? r(Math.round(was)) : requestAnimationFrame(f); }; f(); })), same = (a, b, what) => ok(Math.abs(a - b) <= 1, `${what}: ${a} instead of ${b}`);
    await press(p, 'PageDown'); await settle(p); const one = await top(); await press(p, 'PageUp'); await settle(p); const none = await top(); ok(one > none + 200, 'a page: ' + [none, one]);
    await press(p, 'ArrowRight'); await settle(p); same(await top(), one, 'on'); await press(p, 'ArrowLeft'); await settle(p); same(await top(), none, 'and back'); await press(p, 'Shift+ArrowRight'); await settle(p); same(await top(), none, 'with Shift it is for choosing words');
    for (const [wide, goes] of [[100, one], [900, none]]) { await p.evaluate((w) => { document.querySelector('.try-table')?.remove(); const f = Object.assign(document.createElement('figure'), { className: 'blk table try-table', tabIndex: 0 }); f.style.cssText = 'position: fixed; top: 200px; left: 100px; width: 300px'; f.innerHTML = `<div style="width: ${w}px">1</div>`; AX.state.page.col.append(f); f.focus({ preventScroll: true }); }, wide); await press(p, 'ArrowRight'); await settle(p); same(await top(), goes, 'in a table ' + wide + ' wide'); if (goes) { await press(p, 'ArrowLeft'); await settle(p); } }
    // Lines half cut at the top stay as they are when a face arrives.
    for (const by of [137, 11, 240]) { await p.evaluate((by) => document.querySelector('.page-run').scrollBy({ top: by }), by); const was = await top(); await settle(p); await p.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone'))); await settle(p); same(await top(), was, 'where the page is when a face has arrived'); }
    await p.close();
  }),
  () => check('while the text scrolls, the foot says which page of the book you are at, and advances one page at a time', async () => {
    const p = await t.page(M + '42', { scroll: true }), foot = async () => (await p.textContent('.read-place .read-n')).replace(/[,~]/g, '').split(' of ').map(Number), rest = () => p.evaluate(() => new Promise((r) => { const s = document.querySelector('.page-run'); let was = -1, n = 0; const f = () => { n = s.scrollTop === was ? n + 1 : 0; was = s.scrollTop; n > 5 ? r() : requestAnimationFrame(f); }; f(); }));
    const [first, all] = await foot(), chPages = await p.evaluate(() => AX.state.page.bookPages.position(AX.state.page).chapterPages);
    ok(first > 1 && all > first, `at chapter 42 in whole book: ${first} of ${all}`); ok(chPages > 3 && chPages < 60, chPages + ' pages in chapter');
    let prev = first;
    for (let i = 0; i < 4; i++) {
      await p.keyboard.press('PageDown'); await rest();
      const [cur, tot] = await foot();
      ok(cur > prev && cur <= first + chPages - 1 && tot >= cur, `page advances monotonically: ${prev} -> ${cur} of ${tot}`);
      prev = cur;
    }
    await p.keyboard.press('End'); await p.waitForFunction((end) => +document.querySelector('.read-place .read-n').textContent.replace(/[,~]/g, '').split(' of ')[0] === end, first + chPages - 1, { timeout: 5000 }).catch(() => {}); await rest();   // a busy computer takes a moment before it goes there
    const [endPage, endTot] = await foot();
    equal(endPage, first + chPages - 1, 'at the end of chapter'); ok(endTot >= endPage, 'total >= end page');
    // Idle measurement of the open scrolled chapter must not shrink its page count or jump the page under your eyes.
    await p.waitForFunction(() => AX.state.page.bookPages?.complete, null, { timeout: 15000 });
    await rest();
    equal((await foot())[0], first + chPages - 1, 'at the end of chapter after idle measurement');
    await p.setViewportSize({ width: 800, height: 140 }); await rest(); const [n, of] = await foot(); ok(n > 0 && n <= of, `in a very low window: ${n} of ${of}`); await p.close();
  }),
  () => check('scrolling runs on into the next chapter, and the address follows', async () => {
    const p = await t.page(M + '37', { scroll: true }); await press(p, 'End', ' ', ' '); await active(p, 't-moby-dick-38'); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-38');
    for (let i = 0; i < 6 && await p.evaluate(() => AX.state.page.id) !== 't-moby-dick-39'; i++) await press(p, ' '); await active(p, 't-moby-dick-39'); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-40"]')); equal(await p.locator('.book[data-text="t-moby-dick-36"]').count(), 0, 'a chapter far behind is let go'); await press(p, '[', '['); await active(p, 't-moby-dick-37'); await press(p, ']', ']'); await active(p, 't-moby-dick-39');
  }),
  () => check('the ribbon of a bookmark hangs beside the column, and never on words, scrolled and turned, in every window', async () => {
    const on = await Promise.all([[1280, 800], [1920, 1080], [820, 700]].map(async ([w, h]) => { const p = await t.page(M + '42', { w, h }); await p.evaluate(() => { document.querySelector('.ribbon').hidden = false; });
      const out = await p.evaluate(async () => { const { flow } = AX.state.page, rest = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), out = [], bar = document.querySelector('.ribbon');
        for (const theme of ['mordant', 'lucubration', 'glossa']) { AX.userSetTheme(theme, { quiet: true }); await document.fonts.ready; for (const turned of [false, true]) { flow.setType({ turned }); await rest(); flow.turn(1); await new Promise((r) => setTimeout(r, 350));
          const b = bar.getBoundingClientRect(), col = document.querySelector('.reading-now .column, .book .column').getBoundingClientRect(), r = document.createRange(); let hit = ''; for (const el of document.querySelectorAll('.book .column > *, .book .margin > *')) { if (el.hidden) continue; r.selectNodeContents(el); for (const x of r.getClientRects()) if (x.width > 1 && x.left < b.right && x.right > b.left && x.top < b.bottom && x.bottom > b.top) hit ||= el.textContent.slice(0, 30); }
          out.push([theme, turned, hit, Math.round(b.left - col.right) > 0 && b.right < innerWidth && b.left - col.right < 40]); } } return out; }); await p.close(); return [w, out]; }));
    for (const [w, out] of on) for (const [theme, turned, hit, beside] of out) equal([hit, beside], ['', true], `${theme}, ${w} wide, ${turned ? 'turned' : 'scrolled'}`);
  }),
  () => check('a bookmark shows wherever you press for it, also when a paragraph has only its last line left at the top', async () => {
    const p = await t.page(M + '42', { scroll: true }), bad = [], rest = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 40))))), to = (y) => p.evaluate((y) => { document.querySelector('.page-run').scrollTop = y; }, y);
    const first = await p.evaluate(() => { const run = document.querySelector('.page-run'), b = document.querySelectorAll('.book[data-text="t-moby-dick-42"] p.blk')[1]; return run.scrollTop + b.getBoundingClientRect().bottom - run.getBoundingClientRect().top; });
    for (let left = 70; left > 0; left -= 6) { await to(first - left); await rest(); await p.keyboard.press('b'); await rest(); const shown = await p.isVisible('.ribbon'); await p.keyboard.press('b'); await rest(); if (!shown || await p.isVisible('.ribbon')) bad.push([left, shown]); }
    equal(bad, [], 'how much of the paragraph is left, and whether it showed'); await p.close();
  }),
  () => check('the same words stay under the eye when size, width, window and theme change', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:9'), was = await at(p); ok(was.block, 'start');
    await p.evaluate(() => { const f = AX.state.page.flow; f.setType({ size: 24 }); f.setType({ turned: true }); f.setType({ chars: 58 }); f.setType({ turned: false, size: 18 }); }); await settle(p); equal((await at(p)).block, was.block, 'after type');
    await p.setViewportSize({ width: 1000, height: 700 }); await settle(p); equal((await at(p)).block, was.block, 'after window');
    await p.evaluate(() => AX.userSetTheme('glossa')); await settle(p); await p.evaluate(() => document.fonts.ready); await settle(p); equal((await at(p)).block, was.block, 'after theme');
  }),
  () => check('a chapter above that grows or shrinks by itself moves nothing, and you are still in your chapter', async () => {
    const p = await t.page(M + '42', { scroll: true }), where = () => p.evaluate(() => { const s = document.querySelector('.page-run'), P = AX.state.page; return [P.id, Math.round(P.page.getBoundingClientRect().top - s.getBoundingClientRect().top)]; }); await p.waitForSelector('.book[data-text="t-moby-dick-41"] .blk'); await settle(p);
    const above = async (px) => { await p.evaluate((px) => { document.querySelector('.book[data-text="t-moby-dick-41"]').style.paddingBottom = px + 'px'; document.querySelector('.page-run').dispatchEvent(new Event('scroll')); }, px); await settle(p); };   // the browser may tell of an earlier scroll just then
    equal(await where(), ['t-moby-dick-42', 0], 'as it opens'); await above(500); equal(await where(), ['t-moby-dick-42', 0], 'taller'); await above(0); equal(await where(), ['t-moby-dick-42', 0], 'lower');
    await p.mouse.move(600, 400); await p.mouse.wheel(0, 900); await p.waitForFunction(() => AX.state.page.page.getBoundingClientRect().top - document.querySelector('.page-run').getBoundingClientRect().top < -300, null, { timeout: 5000 }).catch(() => {}); await settle(p); const was = await where(); ok(was[1] < -300, 'scrolled'); await above(500); equal(await where(), was, 'in the middle of the chapter');
  }),
  () => check('in Lucubration chapters that follow each other lie on one leaf', async () => {
    const p = await t.page(M + '41', { scroll: true }); await p.waitForSelector('.book[data-text="t-moby-dick-42"] .blk'); await p.evaluate(() => AX.userSetTheme('lucubration')); await p.waitForFunction(() => document.querySelectorAll('.luc-well').length > 1); await settle(p);
    const [a, b] = await p.evaluate(() => ['41', '42'].map((n) => { const r = document.querySelector(`.book[data-text="t-moby-dick-${n}"] .luc-well`).getBoundingClientRect(); return [r.top, r.bottom, r.left, r.width]; }));
    ok(b[0] <= a[1] && a[1] - b[0] < 3, 'no sky between them: ' + [a[1], b[0]]); equal([b[2], b[3]].join(), [a[2], a[3]].join(), 'one width'); await p.close();
  }),
  () => check('pages turn, two at a time in a wide window, and no line is cut', async () => {
    const p = await t.page(M + '42', { w: 1920, h: 1080 }); await press(p, 'y'); await p.click('.type-line [role=radio]:text-is("Turn")'); await press(p, 'Escape'); await settle(p);
    await p.waitForFunction(() => AX.state.page.page.classList.contains('spread')).catch(() => { throw new Error('two pages'); }); await settle(p); const a = await at(p); equal(a.sheet, 1, 'first'); await press(p, 'ArrowRight', 'ArrowRight'); equal((await at(p)).sheet, 3, 'third');
    const cut = await p.evaluate(() => { const c = AX.state.page.col.getBoundingClientRect(); return [...AX.state.page.col.querySelectorAll('.blk')].flatMap((b) => [...b.getClientRects()]).filter((r) => r.left >= c.left - 1 && r.left < c.right && r.bottom > c.bottom + 2).length; }); equal(cut, 0, 'lines past the foot');
    for (let i = a.sheets; i > 3; i--) await press(p, 'PageDown'); await active(p, 't-moby-dick-42');
    // The next chapter begins on the very next page: on the right of this last opening, or on the left of the one after. A
    // short one may stand there whole, and then the turn goes to the chapter after it.
    const [begun, whole] = await p.evaluate(() => { const c = document.querySelector('.book.partner:not(.off)[data-text="t-moby-dick-43"] .column'); return [Boolean(c), Boolean(c) && c.scrollWidth <= c.clientWidth + 1]; });
    await press(p, 'PageDown'); await active(p, whole ? 't-moby-dick-44' : 't-moby-dick-43'); equal((await at(p)).sheet, begun && !whole ? 2 : 1, 'the next turn goes on from there, and no page twice');
    if (begun) { await press(p, 'ArrowLeft'); await active(p, 't-moby-dick-43'); equal([(await at(p)).sheet, await p.evaluate(() => document.querySelector('.book.partner:not(.off)')?.dataset.text)], [1, 't-moby-dick-42'], 'back to the opening the two share'); }
    await press(p, 'ArrowLeft'); await active(p, 't-moby-dick-42'); const e = await at(p); equal(e.sheet, e.sheets - (begun ? 1 : 0), 'and back is the opening before it');
  }),
  () => check('with turned pages the keyboard opens the page it comes to, whole, and back again', async () => {
    const p = await t.page(M + '32'); await p.evaluate(() => { AX.state.page.flow.setType({ turned: true }); [...document.querySelectorAll('.book.turned p.blk')].slice(0, 40).forEach((e, i) => { if (i % 6 === 3) e.insertAdjacentHTML('beforeend', '<a href="#" class="fnref">*</a>'); }); }); await settle(p);   // a book from elsewhere has notes on many pages
    const stands = async () => (await p.waitForFunction(() => { const pos = AX.state.page.bookPages.position(AX.state.page), fmt = (v) => Number(v).toLocaleString('en-US'); return document.querySelector('.read-foot').textContent.includes(`${fmt(pos.page)} of ${fmt(pos.total)}`); }, null, { timeout: 3000 }).catch(() => null), p.evaluate(() => { const { flow, col, bookPages } = AX.state.page, g = flow.geo, e = document.activeElement, r = e.getBoundingClientRect(), c = col.getBoundingClientRect(), wide = (g.spread ? 2 : 1) * (g.measure + g.fold), { sheet, sheets } = flow.place(), pos = bookPages.position(AX.state.page), fmt = (v) => Number(v).toLocaleString('en-US'); return { mark: e.matches('.fnref'), sheet, sheets, off: Math.round(col.scrollLeft - (sheet - 1) * wide), seen: r.left >= c.left - 1 && r.right <= c.right + 1, foot: document.querySelector('.read-foot').textContent.includes(`${fmt(pos.page)} of ${fmt(pos.total)}`) }; }));
    const marks = await p.locator('.book.turned .fnref').count(), met = []; ok(marks > 3, 'marks: ' + marks); await p.locator('.fnref').first().focus(); await settle(p); met.push(await stands());
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 1; i < marks; i++) { for (const was = await p.evaluateHandle(() => document.activeElement); ; ) { await p.keyboard.press(key); if (await p.evaluate((was) => document.activeElement !== was && document.activeElement.matches('.fnref'), was)) break; } await settle(p); met.push(await stands()); }
    equal(met.filter((x) => !x.mark || x.off || !x.seen || !x.foot), [], 'a page cut in two, or another one'); ok(new Set(met.map((x) => x.sheet)).size > 2, 'on several pages: ' + met.map((x) => x.sheet)); equal(met.at(-1).sheet, met[0].sheet, 'and back'); await p.close();
  }),
  () => check('contents: opens at this chapter, narrows, goes there, and there is a way back', async () => {
    const p = await t.page(M + '42', { scroll: true }); await press(p, 'c'); equal(await p.textContent('.pp-row.here .pp-t'), 'The Whiteness of the Whale', 'here'); ok(await p.evaluate(() => { const a = document.querySelector('.page-panel').getBoundingClientRect(), c = AX.state.page.col.getBoundingClientRect(); return a.right <= c.left; }), 'covers no text');
    await p.keyboard.type('quarter-deck'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.chapter').length === 1); await press(p, 'Enter'); await active(p, 't-moby-dick-36'); ok(await p.isHidden('.page-panel'), 'closes');
    equal(await p.textContent('.way-back'), 'Back to Chapter 42', 'way back'); await press(p, 'Alt+ArrowLeft'); await active(p, 't-moby-dick-42'); equal(await p.locator('.way-back').count(), 0, 'gone');
  }),
  () => check('in all themes two pages fit a large window, and the contents cover no word and stay at your chapter when the theme changes', async () => {
    const p = await t.page(M + '42', { w: 1920, h: 1080 }), wide = await t.page(M + '42', { scroll: true }), one = [], wrong = []; await wide.keyboard.press('c'); await wide.waitForSelector('.pp-row.here');
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) {
      for (const q of [p, wide]) { await q.evaluate((x) => AX.userSetTheme(x), theme); await q.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.book .blk'), theme); await q.evaluate(() => document.fonts.ready); await settle(q); }
      if (!await p.evaluate(() => { const f = AX.state.page.flow; f.setType({ turned: true }); return f.geo.spread; })) one.push(theme);
      if (!await wide.waitForFunction(() => { const a = document.querySelector('.page-panel').getBoundingClientRect(), c = AX.state.page.col.getBoundingClientRect(), r = document.querySelector('.pp-row.here').getBoundingClientRect(), l = document.querySelector('.pp-list').getBoundingClientRect(); return a.right <= c.left && r.top >= l.top && r.bottom <= l.bottom; }, null, { timeout: 3000 }).catch(() => null)) wrong.push(theme);
    }
    equal([one, wrong], [[], []], 'one page only, contents in the way');
  }),
  () => check('the same page is open when the text was made larger and smaller again, and a bookmark is found on it', async () => {
    const p = await t.page(M + '44', { w: 1920, h: 1080 }), r = await p.evaluate(async () => {
      const { flow } = AX.state.page, rest = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), out = { moved: [] }; flow.setType({ turned: true }); await rest(); const first = flow.type.size;
      for (let s = 2; s <= flow.place().sheets; s++) {
        await flow.go('t-moby-dick-44'); for (let i = 1; i < s; i++) flow.turn(1); while (flow.place().sheet !== s) await rest(); await new Promise((r) => setTimeout(r, 300));
        for (const x of [first + 1, first]) { flow.setType({ size: x }); await rest(); } if (flow.place().sheet !== s) out.moved.push([s, flow.place().sheet]);
      }
      flow.setType({ size: first }); await rest(); return out;
    });
    equal(r.moved, [], 'pages that were left');
    await p.evaluate(async () => { const { flow } = AX.state.page; await flow.go('t-moby-dick-44'); await flow.turn(1); }); await p.waitForFunction(() => AX.state.page.flow.place().sheet === 2); await settle(p); const kept = () => p.locator('.read-thread i').count(), before = await kept(); await press(p, 'b'); await p.waitForSelector('[aria-pressed=true]:text-is("Bookmarked")'); equal(await kept(), before + 1, 'a bookmark there'); await press(p, 'b'); equal(await kept(), before, 'is found again, and not made twice'); await p.close();
  }),
  () => check('no word is divided over the turn of a page, unless a long piece of it would leave a hole; scrolled, it can be divided again', async () => {
    for (const [w, h, id] of [[1280, 800, 't-moby-dick-42'], [1920, 1080, 't-moby-dick-44']]) {
      const p = await t.page('#reader/' + id, { w, h, scroll: true }), r = await p.evaluate(async () => {
        const P = AX.state.page, { flow } = P, SHY = '\u00AD', led = () => [...P.col.querySelectorAll('.blk')].reduce((n, el) => n + (el._held || []).filter((g) => g.shy).length, 0), places = () => P.col.textContent.split(SHY).length + led(), was = places(), over = { ragged: [], even: [] }, empty = [], kept = { ragged: 0, even: 0 };
        for (const edge of ['ragged', 'even']) for (const size of [19, 20, 21, 22]) {
          flow.setType({ turned: true, size, edge }); await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); kept[edge] += flow.active.kept.length;
          const g = flow.geo, wide = (g.spread ? 2 : 1) * (g.measure + g.fold), from = P.col.getBoundingClientRect().left - P.col.scrollLeft, one = document.createRange(), sheet = (n, i) => { one.setStart(n, i); one.setEnd(n, i + 1); const q = [...one.getClientRects()].pop(); return q ? Math.floor((q.left - from + g.fold / 2) / wide) : NaN; };
          one.selectNodeContents([...P.col.querySelectorAll('.blk')].at(-1)); const last = [...one.getClientRects()].at(-1), full = Math.floor((last.left - from + g.fold / 2) / wide) + 1; if (full !== P.sheets) empty.push([size, edge, full, P.sheets].join(' '));
          const walk = document.createTreeWalker(P.col, NodeFilter.SHOW_TEXT); for (let n; (n = walk.nextNode());) for (let i = n.data.indexOf(SHY); i > 0; i = n.data.indexOf(SHY, i + 1)) if (i < n.length - 1 && sheet(n, i - 1) < sheet(n, i + 1)) over[edge].push(/\S*$/.exec(n.data.slice(0, i))[0].replaceAll(SHY, ''));
        }
        // Marked, the paragraph is set again, and the word that went over whole stays whole.
        const id = flow.active.kept[0]?.el.dataset.block, breaks = () => flow.active.blocks.get(id).el.textContent.split(SHY).length, again = id ? [breaks()] : [0, 0]; if (id) { flow.replaceBlock(flow.active, id); again.push(breaks()); }
        flow.setType({ turned: false }); return { over, empty, kept, again, back: places() === was };
      });
      equal([...r.over.ragged, ...r.over.even].filter((x) => x.length <= 7), [], 'divided'); equal(r.empty, [], 'the last page has words on it'); equal(r.again[1], r.again[0], 'whole also when you mark something beside it'); ok(r.kept.ragged > 0 && r.kept.even > 0 && r.back, 'some were kept whole, and are as they were when it is scrolled: ' + JSON.stringify(r.kept)); await p.close();
    }
  }),
  () => check('the wheel moves the page also while the pointer rests on a bar, scrolled and turned', async () => {
    const p = await t.page(M + '45', { scroll: true }), top = () => p.evaluate(() => document.querySelector('.page-run').scrollTop), sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet); await settle(p);
    for (const y of [20, 775]) { const was = await top(); await p.mouse.move(520, y); await p.mouse.wheel(0, 200); await p.waitForFunction((was) => document.querySelector('.page-run').scrollTop > was + 150, was); }
    for (const face of [false, true]) { const [was, is] = await p.evaluate(async (face) => {   // also in the moment after a jump, when a wheel still turning is held off, and when a face arrives before the browser has said that it moved
      const run = document.querySelector('.page-run'), frame = () => new Promise(requestAnimationFrame), at = () => Math.round(document.querySelector('.book[data-text="t-moby-dick-54"]').getBoundingClientRect().top); await AX.state.page.flow.go('t-moby-dick-45'); run.dispatchEvent(new WheelEvent('wheel')); await AX.state.page.flow.go('t-moby-dick-54'); const was = at();   // where the chapter stands: another may still be set above it
      document.getElementById('head').dispatchEvent(new WheelEvent('wheel', { deltaY: 200, cancelable: true })); if (face) document.fonts.dispatchEvent(new Event('loadingdone')); await frame(); await frame(); return [was, at()];
    }, face);
    ok(Math.abs(was - is - 200) < 3, `after a jump${face ? ', with a late face' : ''}: ${was}, then ${is}`); }
    await p.evaluate(async () => { const { flow } = AX.state.page; flow.setType({ turned: true }); await flow.go('t-moby-dick-45'); }); await settle(p); equal(await sheet(), 1, 'the first'); await p.mouse.move(520, 20); await p.mouse.wheel(0, 120); await p.waitForFunction(() => AX.state.page.flow.place().sheet === 2); await p.close();
  }),
  () => check('on a large screen what stands beside the words keeps to its lines when pages turn, forth and back', async () => {
    besideThePage(t.dir, 'codex', 'Words of an agent beside the page.', ...[1, 5, 9, 12].map((n) => 't-moby-dick-32:' + n));
    const p = await t.page(M + '32', { w: 1920, h: 1080, scroll: true }); await p.waitForSelector('.margin.left .gloss'); await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await settle(p); const wrong = [], met = new Set();
    for (const key of ['', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft']) {
      if (key) await press(p, key); const r = await p.evaluate(() => { const P = AX.state.page, top = P.body.getBoundingClientRect().top, foot = document.querySelector('.read-foot').getBoundingClientRect().top;
        return P.items.left.filter((x) => x._shown).map((x) => { const b = x.el.getBoundingClientRect(); return { id: x.block, sheet: P.flow.place().sheet, off: Math.round(b.top - top - x._top), line: Math.round(x._top - x._y), over: Math.round(b.bottom - foot) }; }); });
      for (const x of r) { met.add(x.sheet); if (Math.abs(x.off) > 2 || x.over > 0) wrong.push(x); }
    }
    equal([...met].sort(), [1, 2, 3], 'they stand on three sheets'); equal(wrong, [], 'where they were put');
  }),
  () => check('across two pages an agent’s words stand beside their own page, in every theme, with paragraph numbers or without, and no number is left over', async () => {
    besideThePage(t.dir, 'antigravity', 'Words of an agent beside the page.', 't-moby-dick-33:3');
    const p = await t.page(M + '33', { w: 1920, h: 1300, scroll: true }); await p.waitForSelector('.margin.left .gloss'); await press(p, 'y'); await p.click('.type-line [role=radio]:text-is("Turn")'); await press(p, 'Escape'); const wrong = {};
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) for (const numbers of [false, true]) {
      await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && AX.state.page?.page.isConnected, theme); await p.evaluate(() => document.fonts.ready); await p.evaluate((n) => AX.state.page.flow.setType({ numbers: n }), numbers); await settle(p);
      const bad = await p.evaluate(() => {
        const P = AX.state.page, far = P.items.left.find((x) => x._shown && x.block.endsWith(':3'));
        if (!far) return 'no words';
        const b = P.col.querySelector(`[data-block="${far.block}"]`), col = P.col.getBoundingClientRect(), mid = col.left + P.flow.geo.measure + P.flow.geo.fold / 2;
        const br = b.getClientRects()[0], want = br.left < mid ? 'left' : 'right';
        if (want !== 'right') return 'on the near page';
        if (far.el.parentNode !== P[want]) return 'wrong side: ' + far.el.parentNode?.className;
        if (far.el.querySelector('.who-no') || P.tethers.querySelector('.no')) return 'leftover number';
        if (!P.tethers.querySelector(`.tether.agent.on-${want}`)) return 'missing tether';
        const g = far.el.getBoundingClientRect(), m = P[want].getBoundingClientRect();
        if (!g.width || !g.height || g.left < m.left - 1 || g.right > m.right + 1 || g.right > innerWidth + 1) return 'cut in the margin';
        if (g.left < col.right - 1) return 'over the text';
        const hits = (r) => r.width && r.left < g.right && r.right > g.left && r.top < g.bottom && r.bottom > g.top;
        for (const e of [...P.page.querySelectorAll('.pn, .t-barnum')]) if (+getComputedStyle(e).opacity > .1 && hits(e.getBoundingClientRect())) return 'over the number of the paragraph';
        return '';
      });
      if (bad) wrong[theme + (numbers ? ' numbered' : '')] = bad;
    }
    equal(wrong, {}, 'themes');
  }),
  () => check('in Legenda a note is in the hand from its first letter, and in italic once it is long', async () => {
    const p = await t.page(M + '88'); await p.evaluate(() => AX.userSetTheme('legenda')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'legenda' && AX.state.page?.page.isConnected); await settle(p);
    const first = await p.evaluate(() => [...document.querySelectorAll('.book[data-text="t-moby-dick-88"] .blk')].find((b) => b._text?.length > 80)._text.slice(0, 20).trim()), block = await p.evaluate(() => [...document.querySelectorAll('.book[data-text="t-moby-dick-88"] .blk')].find((b) => b._text?.length > 80).dataset.block);
    await select(p, block, first); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); const hand = () => p.evaluate(() => document.querySelector('.note .nt').classList.contains('lg-hand'));
    await p.keyboard.type('A short'); ok(await hand(), 'short'); await p.keyboard.insertText(' note that goes on and on'.repeat(8)); ok(!await hand(), 'long'); await press(p, 'Escape'); ok(!await hand(), 'and stays so');
  }),
  () => check('a chapter is measured once and then drawn, however many paragraphs it has, in every theme', async () => {
    const p = await t.page(M + '42'), cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable'); const count = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value;
    const many = {}; ok(await p.evaluate(() => AX.state.page.col.querySelectorAll('[data-block]').length) > 20, 'paragraphs');
    for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) {
      await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && AX.state.page?.page.isConnected, theme); await p.evaluate(() => document.fonts.ready); await settle(p);
      let n = Infinity; for (let i = 0; i < 4 && n > 9; i++) { if (i) await settle(p); const before = await count(); await p.evaluate(() => { const P = AX.state.page; P.flow.settle(P); document.body.offsetHeight; }); n = Math.min(n, await count() - before); } if (n > 9) many[theme] = n; // the chapters beside it may be laid out in the same moment, which only ever adds
    }
    equal(many, {}, 'times the book was laid out');
    const faces = await p.evaluate(async () => {
      const P = AX.state.page, before = P.flow.geo;
      const loaded = family => document.fonts.dispatchEvent(new window.FontFaceSetLoadEvent('loadingdone', {
        fontfaces: [new window.FontFace(family, 'local("Elsewhere")')],
      }));
      loaded('Elsewhere');
      const stayed = before === P.flow.geo;
      const block = P.col.querySelector('.blk');
      const src = 'url("/ui/fonts/ibm-plex-sans/ibm-plex-sans-latin-standard-normal.woff2")';
      const normal = new window.FontFace('Chapter face', src);
      const italic = new window.FontFace('Chapter face', src, { style: 'italic' });
      document.fonts.add(await normal.load());
      document.fonts.add(await italic.load());
      block.style.fontFamily = '"Chapter face", serif';
      block.style.fontStyle = 'normal';
      await document.fonts.ready;
      const regular = P.flow.geo;
      const arrive = () => document.fonts.dispatchEvent(new window.FontFaceSetLoadEvent('loadingdone', { fontfaces: [italic] }));
      arrive();
      const unused = regular === P.flow.geo;
      block.style.fontStyle = 'italic';
      arrive();
      const used = regular !== P.flow.geo;
      block.style.fontStyle = 'normal';
      document.fonts.delete(normal);
      const fallback = P.flow.geo;
      arrive();
      return [stayed, unused, used, fallback !== P.flow.geo];
    });
    equal(faces, [true, true, true, true], 'only a face used by the book should lay it out again');
  }),
  () => check('on a large screen what stands beside the words grows with them, in every theme, and keeps clear of its neighbours and of the edge', async () => {
    besideThePage(t.dir, 'claude', 'Words of an agent that take more than one line in the margin beside the page.', 't-moby-dick-33:2');
    const p = await t.page(M + '33', { w: 1920, h: 1080, scroll: true }); await p.waitForFunction(() => document.querySelectorAll('.book').length > 1); await p.waitForSelector('.margin.left .gloss'); for (const [n, w] of [[1, 'Concerning the officers'], [2, 'The large importance']]) { await select(p, 't-moby-dick-33:' + n, w); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('A note that is as long as it takes to fill two or three lines of the margin, and then goes on for a while.'); await press(p, 'Escape'); }
    const wrong = {}; for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) {
      await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.book .blk'), theme); await p.evaluate(() => document.fonts.ready); await settle(p);
      const bad = await p.evaluate(() => {
        const P = AX.state.page, out = [], scale = +getComputedStyle(document.documentElement).getPropertyValue('--ax-scale'), sheet = P.page.querySelector('.pe-wheel .w-leaf')?.getBoundingClientRect(), page = sheet || document.querySelector('.page-run').getBoundingClientRect(); if (scale < 1.1) out.push('scale ' + scale);
        for (const side of ['left', 'right']) { const all = P.items[side].filter((x) => x._shown).map((x) => ({ el: x.el, r: x.el.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top); if (all.length < (side === 'left' ? 1 : 2)) out.push(side + ' ' + all.length);
          all.forEach(({ el, r }, i) => { if (Math.abs(el.currentCSSZoom - scale) > .01) out.push('size ' + el.currentCSSZoom); if (i && r.top < all[i - 1].r.bottom + 8) out.push('over its neighbour'); if (r.left < page.left + 4 || r.right > page.right - 4) out.push('at the edge'); const it = P.items[side].find((x) => x.el === el); if (it._top - it._y > 240) out.push('far from its line'); }); }
        if (document.querySelectorAll('.book').length < 2) out.push('one chapter'); for (const e of document.querySelectorAll('.book .furniture *')) if (e.closest('.book') !== P.page && getComputedStyle(e).position === 'fixed' && e.checkVisibility()) out.push('drawn at the edge by another chapter too');
        for (const m of P.col.querySelectorAll('mark')) if (/-gradient\(/.test(getComputedStyle(m).backgroundImage)) out.push('a mark that the first line would not show');
        return out; });
      if (bad.length) wrong[theme] = bad;
    }
    equal(wrong, {}, 'themes');
  }),
  () => check('in every theme, in a small window and a large one, a note is on the sheet or beside it, nothing is drawn under the words at the foot, and your note is left as you wrote it', async () => {
    besideThePage(t.dir, 'codex', 'Words of an agent.', 't-moby-dick-35:2');
    const p = await t.page(M + '35', { scroll: true }); await p.waitForSelector('.margin.left .gloss'); await select(p, 't-moby-dick-35:1', 'It was during'); await p.keyboard.press('n'); await p.keyboard.type('A few words of mine.'); await p.keyboard.press('Escape'); await p.waitForSelector('.margin.right .note');
    const wrong = {}; for (const [width, height] of [[1280, 800], [1920, 1080]]) { await p.setViewportSize({ width, height }); for (const theme of await p.evaluate(async () => (await import('/ui/js/themes.js')).themeOrder)) {
      await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.margin.left .gloss') && document.querySelector('.margin.right .note'), theme); await p.evaluate(() => document.fonts.ready); await settle(p);
      const bad = await p.evaluate(() => {
        const out = [], P = AX.state.page, box = (e) => e.getBoundingClientRect(), sheet = P.page.querySelector('.luc-well, .hb-leaf, .z-leaf'), s = sheet && box(sheet);
        for (const e of P.page.querySelectorAll('.margin.left .gloss, .margin.right .note')) { const r = box(e); if (s && !(r.right <= s.left || r.left >= s.right || (r.left >= s.left && r.right <= s.right))) out.push('across the edge of the sheet: ' + e.className); }
        for (const e of document.querySelectorAll('.read-foot button')) { const r = box(e); if (r.width) for (const d of document.querySelectorAll('#ornament svg, .book .furniture *')) { const q = box(d); if (getComputedStyle(d).position === 'fixed' || d.closest('#ornament')) if (q.width && q.height > 60 && q.right - q.left < 200 && q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top) out.push('under ' + e.textContent); } }
        const nt = P.page.querySelector('.margin.right .note .nt'); if (nt.textContent !== 'A few words of mine.' || nt.children.length) out.push('your words: ' + nt.innerHTML);
        return out; });
      if (bad.length) wrong[theme + ' ' + width] = bad;
    } }
    equal(wrong, {}, 'themes'); await p.close();
  }),
  () => check('a line cut by the bar ends softly, the beginning of a chapter does not; its first paragraph is set as a whole, like the others', async () => {
    const p = await t.page(M + '42', { scroll: true }), fade = (yes) => p.waitForFunction((yes) => { const r = document.querySelector('.page-run'); return r.classList.contains('cut') === yes && (parseFloat(getComputedStyle(r).getPropertyValue('--fade-top')) > 20) === yes; }, yes);
    await fade(false); await p.mouse.move(640, 400); await p.mouse.wheel(0, 300); await fade(true); await press(p, ']'); await active(p, 't-moby-dick-43'); await fade(false); await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await fade(false); await p.evaluate(() => AX.state.page.flow.setType({ turned: false }));
    const open = await p.evaluate(async () => { const f = AX.state.page.flow, out = []; for (let i = 1; i < 18; i += 2) { const P = await f.go('t-moby-dick-' + i), el = P.col.querySelector('p.first'); if (el) out.push([i, !!el._held, el.querySelector('.led')?.textContent.split(' ').length || 0]); } return out; });
    ok(open.length > 5 && open.every(([, held, words]) => held && words > 0 && words < 6), 'first paragraphs: ' + JSON.stringify(open)); await p.close();
  }),
  () => check('what stands at the foot can be seen and pressed while you read; the vine keeps clear of your words and of the scroll bar', async () => {
    const p = await t.page(M + '10', { scroll: true }); await p.evaluate(() => AX.userSetTheme('mordant')); await select(p, 't-moby-dick-10:2', 'But being now'); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('A note as wide as the margin, and wider, so that it has to go on'); await press(p, 'Escape', 'ArrowDown');
    await p.waitForFunction(() => document.querySelector('.reading-host').classList.contains('away')); await p.waitForFunction(() => { const o = +getComputedStyle(document.querySelector('.read-foot .acts')).opacity; return o > .5 && o < .8; }); await p.waitForSelector('.book[data-text="t-moby-dick-10"] .m-vine circle', { state: 'attached' });
    const r = await p.evaluate(() => { const b = document.querySelector('.book[data-text="t-moby-dick-10"]'), box = (s) => [...b.querySelectorAll(s)].map((e) => e.getBoundingClientRect()), page = b.getBoundingClientRect(); return [Math.min(...box('.m-vine > path:first-child').map((x) => x.left)) - Math.max(...box('.margin.right .nt').map((x) => x.right)), page.right - Math.max(...box('.m-vine circle').map((x) => x.right)), page.bottom - Math.max(...box('.m-vine > path:first-child').map((x) => x.bottom))]; }); ok(r[0] >= 6 && r[1] >= 6, 'too near: ' + r); ok(r[2] > -2, `the vine runs ${-r[2]} on into the next chapter`);
    await p.click('.read-foot >> text=Contents'); await p.waitForSelector('.page-panel:not([hidden])');
  }),
  () => check('pressing a chapter or a found line goes there, and there is a way back', async () => {
    const p = await t.page(M + '42'); await press(p, 'c'); await p.click('.pp-row.chapter >> text=The Dart'); await active(p, 't-moby-dick-62'); await p.waitForSelector('.way-back'); equal(await p.textContent('.way-back'), 'Back to Chapter 42', 'after a chapter'); await press(p, 'Alt+ArrowLeft'); await active(p, 't-moby-dick-42');
    await press(p, 'f'); await p.keyboard.type('harpooneer is'); await p.waitForSelector('.pp-row.words'); await p.click('.pp-row.words'); await p.waitForFunction(() => AX.state.page.id !== 't-moby-dick-42'); await p.waitForSelector('.way-back'); await p.click('.way-back'); await active(p, 't-moby-dick-42');
  }),
  () => check('an address of the chapter you began with goes back to it', async () => {
    const p = await t.page(M + '42'); await press(p, ']'); await active(p, 't-moby-dick-43'); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-43'); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; }); await active(p, 't-moby-dick-42'); await settle(p); equal(await p.evaluate(() => location.hash), '#reader/t-moby-dick-42');
  }),
  () => check('an address that names a passage stays while its chapter is on its way and until you read on', async () => {
    const p = await t.page(M + '5', { scroll: true }), asked = '#reader/t-moby-dick-70?at=t-moby-dick-70:3', hash = () => p.evaluate(() => location.hash); let answer; const held = new Promise((r) => { answer = r; });
    await p.route('**/api/texts/t-moby-dick-70', async (r) => { await held; await r.continue(); }); const going = p.waitForRequest('**/api/texts/t-moby-dick-70'); await p.evaluate((to) => { location.hash = to; }, asked); await going;
    const top = () => p.evaluate(() => document.querySelector('.page-run').scrollTop), y = await top();   // a slow computer may turn the wheel late, and then it would be you, reading on in the new chapter
    await p.mouse.move(600, 400); await p.mouse.wheel(0, 300); await p.waitForFunction((y) => document.querySelector('.page-run').scrollTop !== y, y); await p.setViewportSize({ width: 1200, height: 780 }); await p.waitForTimeout(500); equal(await hash(), asked, 'on its way');
    answer(); await active(p, 't-moby-dick-70'); await p.waitForSelector('[data-block="t-moby-dick-70:3"].flash, [data-block="t-moby-dick-70:3"] .flash'); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(700); equal(await hash(), asked, 'when it is there');
    await p.mouse.wheel(0, 400); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-70');
  }),
  () => check('wheel momentum from a departing chapter does not drag the next chapter off its passage', async () => {
    const p = await t.page(M + '5', { reduced: false, scroll: true }), asked = '#reader/t-moby-dick-70?at=t-moby-dick-70:3', hash = () => p.evaluate(() => location.hash);
    await p.route('**/api/texts/t-moby-dick-69', async (r) => { await new Promise((done) => setTimeout(done, 300)); await r.continue().catch(() => {}); });
    await p.route('**/api/texts/t-moby-dick-71', async (r) => { await new Promise((done) => setTimeout(done, 300)); await r.continue().catch(() => {}); });
    // Hold the fetched chapter inside the page so the wheel listener releases it in the same frame,
    // letting Chromium's compositor wheel scroll arrive right after the new chapter mounts.
    await p.evaluate(() => {
      const origFetch = window.fetch.bind(window);
      window.__release70 = null;
      window.fetch = async (url, init) => {
        const res = await origFetch(url, init);
        if (String(url).includes('/api/texts/t-moby-dick-70')) {
          window.fetch = origFetch;
          await new Promise((r) => { window.__release70 = r; });
        }
        return res;
      };
      addEventListener('wheel', () => { window.__release70?.(); }, { once: true, passive: true });
    });
    const waited = (what, w) => w.catch(async (e) => { throw new Error(`${what}, at ${await p.evaluate(() => `${location.hash} showing ${window.AX.state.page?.id}`)}: ${e.message.split('\n')[0]}`); });   // which of the waits ran out
    await p.evaluate((to) => { location.hash = to; }, asked);
    await waited('the chapter was not asked for', p.waitForFunction(() => typeof window.__release70 === 'function'));
    await p.mouse.move(600, 400); await p.mouse.wheel(0, 600);
    await waited('the chapter did not come', active(p, 't-moby-dick-70'));
    await waited('the passage was not marked', p.waitForSelector('[data-block="t-moby-dick-70:3"].flash, [data-block="t-moby-dick-70:3"] .flash'));
    await p.setViewportSize({ width: 900, height: 600 }); await settle(p); equal(await hash(), asked, 'after narrower window');
    await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(700); equal(await hash(), asked, 'when it is there');
    await p.mouse.wheel(0, 400); await waited('the wheel did not move on', p.waitForFunction(() => location.hash === '#reader/t-moby-dick-70'));
  }),
  () => check('a passage you jumped to with the wheel still turning is not moved by a scroll that arrives late', async () => {
   for (const how of ['', 'another scroll has just ended', 'the computer is busy']) {
    const p = await t.page(M + '5', { reduced: false, scroll: true }); await settle(p);
    await p.evaluate(() => {
      const f = window.fetch.bind(window);
      window.fetch = async (url, init) => { const res = await f(url, init); if (String(url).includes('/api/texts/t-moby-dick-70')) await new Promise((r) => { window.__release70 = r; }); return res; };
      location.hash = '#reader/t-moby-dick-70?at=t-moby-dick-70:3';
    });
    await p.waitForFunction(() => window.__release70);
    // The wheel is still turning when the chapter arrives; the browser says the jump's scroll has ended, and only then moves.
    // The chapter above may come in between: the page is then put back to within a pixel, which is as fine as it scrolls.
    const [was, is] = await p.evaluate(async (how) => {
      const run = document.querySelector('.page-run'), frame = () => new Promise(requestAnimationFrame), block = () => document.querySelector('[data-block="t-moby-dick-70:3"]');
      const y = () => block().getBoundingClientRect().top - run.getBoundingClientRect().top;
      run.dispatchEvent(new WheelEvent('wheel')); if (/ended/.test(how)) run.dispatchEvent(new Event('scrollend')); window.__release70();
      while (!block()) await frame();
      if (/busy/.test(how)) { for (const t = performance.now(); performance.now() - t < 900;); await new Promise((r) => setTimeout(r, 5)); }
      const was = y(); run.dispatchEvent(new Event('scrollend')); run.scrollTop += 400; await frame(); await frame();
      return [was, y()];
    }, how);
    ok(Math.abs(is - was) < 1, `after a late scroll${how && ', when ' + how}: ${is} instead of ${was}`);
    await p.setViewportSize({ width: 900, height: 600 }); await settle(p);
    const top = await p.evaluate(() => document.querySelector('[data-block="t-moby-dick-70:3"]').getBoundingClientRect().top - document.querySelector('.page-run').getBoundingClientRect().top);
    ok(Math.abs(top - 180) < 60, 'after a narrower window, as far down as it was: ' + top); equal(await p.evaluate(() => location.hash), '#reader/t-moby-dick-70?at=t-moby-dick-70:3', 'and the address: ' + how); await p.context().close();
   }
  }),
  () => check('a jump to a chapter already on the page, or within it, is not moved by what the wheel left either', async () => {
    const p = await t.page(M + '69', { reduced: false, scroll: true }); await p.waitForSelector('.book[data-text="t-moby-dick-70"]'); await settle(p);
    for (const [n, name] of [[3, 'to the next chapter'], [6, 'within the chapter']]) {
      const [was, is] = await p.evaluate(async (id) => {
        const run = document.querySelector('.page-run'), frame = () => new Promise(requestAnimationFrame), block = () => document.querySelector(`[data-block="${id}"]`), y = () => block().getBoundingClientRect().top - run.getBoundingClientRect().top;
        run.dispatchEvent(new WheelEvent('wheel')); location.hash = `#reader/t-moby-dick-70?at=${id}`; while (!block()?.matches('.flash') && !block()?.querySelector('.flash')) await frame();
        const was = y(); run.scrollTop += 400; await frame(); await frame(); return [was, y()];
      }, 't-moby-dick-70:' + n); ok(Math.abs(is - was) < 1, `${name}: ${is} instead of ${was}`);
    }
  }),
  () => check('from one passage to another of the same chapter: the address names the one you are at', async () => {
    const p = await t.page(M + '70?at=t-moby-dick-70:3'), hash = () => p.evaluate(() => location.hash), to = '#reader/t-moby-dick-70?at=t-moby-dick-70:9'; await settle(p); await p.evaluate(async (to) => (await import('/ui/js/router.js')).go(to), to);
    await p.waitForSelector('[data-block="t-moby-dick-70:9"].flash, [data-block="t-moby-dick-70:9"] .flash'); equal(await hash(), to, 'at once'); await p.waitForTimeout(700); equal(await hash(), to, 'and while you rest there');
  }),
  () => check('a chapter that cannot be brought is said, you stay where you are, and it can be tried again', async () => {
    const p = await t.page(M + '42'), url = '**/api/texts/t-moby-dick-90'; await p.route(url, (r) => r.abort()); const was = await at(p);
    await press(p, 'c'); await p.click('.pp-row.chapter >> text=Heads or Tails'); await p.waitForSelector('.saying .read-status >> text=Could not reach the local server.'); equal([(await at(p)).textId, (await at(p)).block], [was.textId, was.block], 'stays'); equal(await p.locator('.way-back').count(), 0, 'nothing to go back to');
    await p.unroute(url); await p.click('.read-status button >> text=Try again'); await active(p, 't-moby-dick-90');
    // The same by an address: it leaves no way back to where you still are.
    const far = '**/api/texts/t-moby-dick-120'; await p.route(far, (r) => r.abort()); const ways = () => p.evaluate(() => document.querySelector(".way-back")?.textContent || ""), before = await ways(); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-120'; }); await p.waitForSelector('.saying .read-status >> text=Could not reach the local server.'); await press(p, 'PageDown'); await settle(p); equal(await ways(), before, 'no way back to here');
  }),
  () => check('an address followed from the middle of a chapter: you stay at your words until it is there, and the way back leads to them', async () => {
    for (const turned of [false, true]) {
      const p = await t.page(M + '42?at=t-moby-dick-42:9', { scroll: !turned }); if (turned) { await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await settle(p); }
      await press(p, 'PageDown'); await settle(p); const was = await at(p), spot = async () => { const x = await at(p); return [x.textId, x.block, x.at]; }, here = [was.textId, was.block, was.at]; ok(was.block && (was.at > 0 || was.block !== 't-moby-dick-42:9'), 'read on: ' + here);
      const go = (id) => p.evaluate((id) => { location.hash = '#reader/t-moby-dick-' + id; }, id), far = '**/api/texts/t-moby-dick-120'; await p.route(far, (r) => r.abort());
      await go(120); await p.waitForSelector('.saying .read-status >> text=Could not reach the local server.'); await settle(p); equal(await spot(), here, 'where you stay, ' + (turned ? 'turned' : 'scrolled'));
      await go(70); await active(p, 't-moby-dick-70'); await p.click('.way-back'); await active(p, 't-moby-dick-42'); await settle(p); equal(await spot(), here, 'where you come back to, ' + (turned ? 'turned' : 'scrolled')); await p.close();
    }
  }),
  () => check('a book whose first chapter cannot be brought says so, and no key breaks it', async () => {
    const url = '**/api/texts/t-moby-dick-51', p = await t.page(M + '42'); await p.route(url, (r) => r.abort()); await p.goto('about:blank'); await p.goto(t.base + '/ui/index.html' + M + '51', { timeout: 30000 }); await p.waitForSelector('.live-empty >> text=Could not reach the local server.');
    await p.evaluate(() => document.activeElement.blur()); await press(p, 'b', 'n', 'm', 'a', ']', '[', ' ', 'End', 'ArrowDown', 'y', 'Escape', 'c', 'Escape'); await p.unroute(url); await p.click('.live-empty button'); await p.waitForSelector('.book[data-text="t-moby-dick-51"] .blk'); equal(await p.locator('.live-empty').count(), 0, 'gone');
  }),
  () => check('a face that comes before the first page does is counted: the lines are as long as when the page is set again', async () => {
    // In Engine no other face comes after it, which would have the page set again anyway.
    const p = await t.page('#library', { ready: '.page.library' }); let come; const face = new Promise((r) => { come = r; }); await p.goto('about:blank'); await p.route('**/*.woff2', async (r) => { await face; await r.continue().catch(() => {}); });
    await p.route('**/reader/lines.js*', async (r) => { come(); await p.evaluate(() => document.fonts.ready); await r.continue(); }); await p.goto(t.base + '/ui/index.html?theme=engine&light=day' + M + '42', { timeout: 30000 }); await p.waitForSelector('.book .blk');
    const set = () => p.evaluate(() => { const s = document.querySelector('.book[data-text="t-moby-dick-42"]').style; return [s.getPropertyValue('--measure'), s.getPropertyValue('--page-h')]; }), [long, high] = await set(); ok(parseFloat(long) > 0, 'a measure');
    await p.setViewportSize({ width: 1280, height: 640 }); await p.waitForFunction((was) => document.querySelector('.book[data-text="t-moby-dick-42"]').style.getPropertyValue('--page-h') !== was, high); equal(long, (await set())[0], 'the length of the lines'); await p.close();
  }),
  () => check('finding looks through the whole book, also in chapters that were never opened', async () => {
    const p = await t.page(M + '3'); await press(p, 'f'); await p.keyboard.type('devious-cruising Rachel'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === '1'); equal(await p.evaluate(() => AX.state.page.flow.order.filter((id) => ALEXANDRIA.isTextLoaded(id)).length < 10, null), true, 'the archive holds a few chapters only');
  }),
  () => check('finding: moves the page behind; Esc returns, Enter stays', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:9'); const was = await at(p); await press(p, 'Control+f'); await p.keyboard.type("captain's cabin"); await p.waitForFunction(() => +document.querySelector('.pp-count').textContent > 0); await press(p, 'ArrowDown'); await p.waitForFunction(() => AX.state.page.id !== 't-moby-dick-42');
    ok(await p.evaluate(() => { const r = [...(CSS.highlights.get('page-find-here') || []), ...(CSS.highlights.get('page-find') || [])][0]?.getBoundingClientRect(); return !!r && r.top > 0 && r.top < innerHeight; }), 'the words are in view'); await press(p, 'Escape'); await active(p, 't-moby-dick-42'); equal((await at(p)).block, was.block, 'back where it was');
    await press(p, 'f'); await p.keyboard.type('zzxq'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === 'Not in this book');
  }),
  () => check('a footnote stands beside its line; in a narrow window, under it', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:4', { scroll: true }); const r = await p.evaluate(() => { const P = AX.state.page, a = P.col.querySelector('.fnref').getBoundingClientRect(), n = P.right.querySelector('.fnote').getBoundingClientRect(); return Math.abs(a.top - n.top); }); ok(r < 40, 'beside: ' + r);
    await p.setViewportSize({ width: 760, height: 800 }); await settle(p); ok(await p.evaluate(() => { const n = document.querySelector('.fnote.under'); return n && n.previousElementSibling.closest('[data-block="t-moby-dick-42:4"], .under') !== null; }), 'under');
  }),
  () => check('the letters do nothing while you type in a field, and Esc closes one thing at a time', async () => {
    const p = await t.page(M + '42'); await press(p, 'c'); await p.keyboard.type('byn'); await settle(p); equal([await p.inputValue('.pp-find'), await p.isHidden('.type-line'), await p.isHidden('.ribbon')], ['byn', true, true], 'typing'); await press(p, 'Escape'); ok(await p.isHidden('.page-panel'), 'closed'); ok(await p.evaluate(() => document.activeElement.classList.contains('column') || document.activeElement.closest('.reading-host')), 'focus stays in the page');
  }),
  () => check('copying gives the words of the book, whole', async () => {
    const p = await t.page(M + '42'); await select(p, 't-moby-dick-42:2', 'some alarm, there was another thought, or rather vague, nameless horror'); await press(p, process.platform === 'darwin' ? 'Meta+c' : 'Control+c'); equal(await p.evaluate(() => navigator.clipboard.readText()), 'some alarm, there was another thought, or rather vague, nameless horror', 'copied');
  }),
  () => check('the sign of Legenda stands beside the number of a chapter, and a chapter with only a name has none', async () => {
    for (const [to, numbered] of [[M + '42', true], ['#reader/t-phaedrus-1', false]]) {
      const p = await t.page(to, { scroll: true }); await p.evaluate(() => AX.userSetTheme('legenda')); await p.waitForFunction(() => document.documentElement.dataset.theme === 'legenda' && AX.state.page?.furniture.querySelector('.lg-rule-v')); await p.evaluate(() => document.fonts.ready); await settle(p);
      const [chap, sign] = await p.evaluate(() => ['.chap:not(.book-by)', '.lg-art-mark'].map((x) => { const r = AX.state.page.page.querySelector(x)?.getBoundingClientRect(); return r ? { left: r.left, right: r.right, mid: r.top + r.height / 2 } : null; }));
      equal([!!chap, !!sign], [numbered, numbered], to + ': a number, a sign'); if (sign) { ok(chap.left - sign.right > 0 && chap.left - sign.right < 40, 'it stands before the number: ' + (chap.left - sign.right)); ok(Math.abs(chap.mid - sign.mid) < 24, 'at its height: ' + (chap.mid - sign.mid)); }
      if (numbered) {
        const two = await p.evaluate(async () => { const { flow, page } = AX.state.page, rest = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), drawn = () => ['.lg-art-mark', '.lg-rule-v'].map((x) => page.querySelectorAll(x).length); flow.setType({ turned: true }); await rest(); const first = drawn(); await flow.turn(1); for (let i = 0; i < 40 && drawn()[0]; i++) await rest(); const text = AX.state.page.col.getBoundingClientRect(), rules = [...page.querySelectorAll('.lg-rule-v')].map((x) => x.getBoundingClientRect()); return [first, drawn(), flow.place().sheet, rules.every((r) => r.top <= text.top && r.bottom >= text.bottom)]; });
        equal(two, [[1, 2], [0, 2], 2, true], 'turned: the sign on the first page only, the rules on both and as long as the text');
      }
      await p.close();
    }
  }),
]));
// What comes now is asked for one after the other, and by the last suite alone.
if (part === 3) {
await check('an address that leads nowhere opens the book you were in; an empty archive whose first books cannot be told says so', async () => {
  for (const to of ['#reader/t-nothing-99', M + '42?at=nope']) { const p = await t.page(to); ok(await p.isVisible('.book .blk'), to); await p.close(); }
  const none = await openReader([], t), p = await none.page('#reader', { ready: '.nothing', init: () => { const ask = window.fetch; window.fetch = (at, ...how) => (/\/api\/starters$/.test(String(at?.url || at)) ? Promise.resolve(new Response('{}', { status: 500 })) : ask(at, ...how)); } }); ok((await p.innerText('.page.reader')).includes('No book open'), 'empty'); await p.keyboard.press('c'); await p.keyboard.press('f'); await settle(p); equal(await p.locator('.page-panel').count(), 0, 'no keys for a book that is not there');
  equal(await p.evaluate((themes) => { const html = document.documentElement, line = document.querySelector('.nothing h1'), c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), was = [html.dataset.theme, html.dataset.light], faint = [];
    const light = (v) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => ((x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)).reduce((n, x, i) => n + x * [.2126, .7152, .0722][i], .05); };
    for (const theme of themes) for (const by of ['day', 'night']) { html.dataset.theme = theme; html.dataset.light = by; const two = [light(getComputedStyle(line).color), light(getComputedStyle(html).getPropertyValue('--ground').trim())], at = Math.max(...two) / Math.min(...two); if (at < 7) faint.push(theme + ' by ' + by + ': ' + at.toFixed(1)); }
    [html.dataset.theme, html.dataset.light] = was; return faint.join(', '); }, fs.readdirSync(new URL('../../ui/themes/', import.meta.url))), '', 'the line can be read on the ground of every theme');
});
await check('a book written from right to left is read from the right, whether or not it says so; one without chapters says that, and one that has been taken away too', async () => {
  const odd = await openReader(['w-frankenstein'], t), put = (id, meta, chapters) => { const d = path.join(odd.dir, 'books', id); fs.mkdirSync(path.join(d, 'text'), { recursive: true }); fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ id, title: meta.title, author: 'Nobody', ...meta }));
    chapters.forEach((c, i) => { const cid = id.replace('w-', 't-') + '-' + (i + 1); fs.writeFileSync(path.join(d, 'text', `00${i + 1}.json`), JSON.stringify({ id: cid, workId: id, n: i + 1, title: c[0], blocks: c.slice(1).map((text, j) => ({ id: cid + ':' + (j + 1), n: j + 1, kind: 'p', text })) })); }); };
  const words = 'كان فيما مضى من قديم الزمان وسالف العصر والأوان ملك من الملوك صاحب جند وأعوان وخدم وحشم، له ولدان أحدهما كبير والآخر صغير. ';
  put('w-nights', { title: 'ألف ليلة وليلة', language: 'ar' }, [['الليلة الأولى', words.repeat(3), words.repeat(4)], ['A note on the text', 'The nights are counted as they were counted there, and the spelling is kept as it was found in the first printing.']]);
  put('w-letters', { title: 'A Box of Letters' }, []); await odd.restart();
  const p = await odd.page('#reader/t-nights-1', { w: 1440, h: 900, scroll: true }), side = (n) => p.evaluate((n) => { const P = document.querySelector(`.book[data-text="t-nights-${n}"]`), c = P.querySelector('.column'), box = c.getBoundingClientRect(), b = [...P.querySelectorAll('.blk')].at(-1), r = document.createRange(), walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('[data-x]') ? 2 : 1)), one = walk.nextNode(); r.setStart(one, 0); r.setEnd(one, 1); const x = r.getBoundingClientRect(); return [getComputedStyle(c).direction, box.right - x.right < box.width / 4 ? 'right' : x.left - box.left < box.width / 4 ? 'left' : 'middle', P.querySelector('.margin.right').getBoundingClientRect().left > box.right]; }, n);
  await p.waitForSelector('.book[data-text="t-nights-2"] .blk'); equal(await side(1), ['rtl', 'right', true], 'Arabic, and your notes stay on their side'); equal(await side(2), ['ltr', 'left', true], 'its English chapter');
  await p.evaluate(() => AX.go('#reader/w-letters')); await p.waitForSelector('.page.reader .nothing'); ok((await p.innerText('.page.reader')).includes('A Box of Letters'), 'its own name'); equal(await p.locator('.book .blk').count(), 0, 'and no other book');
  await p.evaluate(() => AX.go('#reader/t-frankenstein-2')); await p.waitForSelector('.book[data-text="t-frankenstein-3"] .blk'); await settle(p); equal(await p.evaluate(() => fetch('/api/works/w-frankenstein', { method: 'DELETE', headers: { 'X-Alexandria-Token': localStorage.getItem('alexandria.token') || '' } }).then((r) => r.status)), 200, 'taken away');
  const said = () => p.innerText('.read-status'); for (let i = 0; i < 12 && !(await said()).includes('This book is not in the archive any more.'); i++) { await press(p, ']'); await p.waitForTimeout(150); } ok((await said()).includes('This book is not in the archive any more.'), 'said'); await p.close();
});
// What is saved is asked for one page at a time: pages open at once save over each other's state.
await check('a bookmark is kept, listed, and taken away with undo', async () => {
  const p = await t.page(M + '41?at=t-moby-dick-41:6');
  // Hold back place.<workId> saves so reload tests the race where last.reader & bookmarks land before place.
  await p.route('**/api/state', async (r) => {
    if (r.request().method() === 'PUT' && r.request().postData()?.includes('"place.w-moby-dick"')) await new Promise((done) => setTimeout(done, 1000));
    await r.continue().catch(() => {});
  });
  await press(p, 'b'); ok(await p.isVisible('.ribbon'), 'ribbon'); await kept(p, '"bookmarks.w-moby-dick":[{');
  await p.unroute('**/api/state');
  await p.reload(); await p.waitForSelector('.ribbon:not([hidden])'); await press(p, 'c'); await p.click('.pp-tabs >> text=Bookmarks'); equal(await p.locator('.pp-row').count(), 1, 'listed'); await press(p, 'Escape', 'b'); ok(await p.isHidden('.ribbon'), 'gone'); await kept(p, '"bookmarks.w-moby-dick":[]'); await p.click('.read-status >> text=Undo'); ok(await p.isVisible('.ribbon'), 'back'); await kept(p, '"bookmarks.w-moby-dick":[{');
});
await check('two windows on one book: each changes only its own bookmarks', async () => {
  const a = await t.page(M + '50'), b = await t.page(M + '60');
  const marks = async () => { const { state } = await a.evaluate(async () => (await fetch('/api/state')).json()); return (state['bookmarks.w-moby-dick'] || []).map((m) => +m.textId.split('-').at(-1)).sort().join(); };
  const then = async (want, what) => { let got; for (let i = 0; i < 100 && (got = await marks()) !== want; i++) await a.waitForTimeout(80); equal(got, want, what); };
  await then('41', 'the one already there'); await press(b, 'b'); await then('41,60', 'added in the other window');
  await press(a, 'b'); await then('41,50,60', 'added in this one, and the other stays');
  await press(b, 'b'); await then('41,50', 'taken away there, where this one was never seen');
  await press(a, 'b'); await then('41', 'taken away here'); await a.click('.read-status >> text=Undo'); await then('41,50', 'undone here');
  await a.close(); await b.close();
});
await check('a bookmark that could not be saved is saved with the next one, also after a reload', async () => {
  const p = await t.page(M + '70'), marks = async () => (await p.evaluate(async () => (await fetch('/api/state')).json())).state['bookmarks.w-moby-dick'].map((m) => +m.textId.split('-').at(-1)).sort((x, y) => x - y);
  const before = await marks();
  // Refused inside the page, so that the save a closing page sends is refused too.
  await p.addInitScript(() => { const real = window.fetch; window.fetch = (url, o) => (sessionStorage.getItem('refuse') && o?.method === 'PUT' && String(o.body).includes('"bookmarks.') ? ((window.refused = (window.refused || 0) + 1), Promise.reject(new TypeError('refused'))) : real.call(window, url, o)); });
  const refused = () => p.waitForFunction(() => window.refused);
  await p.reload(); await p.waitForSelector('.book .blk'); await settle(p); await p.evaluate(() => sessionStorage.setItem('refuse', '1'));
  await press(p, 'b'); await refused();
  await p.reload(); await p.waitForSelector('.ribbon:not([hidden])'); await refused(); await settle(p); // and still refused
  await p.evaluate(() => sessionStorage.removeItem('refuse')); await press(p, ']'); await active(p, 't-moby-dick-71'); await settle(p); await press(p, 'b');
  const want = [...before, 70, 71].sort((x, y) => x - y).join(); let got;
  for (let i = 0; i < 100 && (got = (await marks()).join()) !== want; i++) await p.waitForTimeout(80);
  equal(got, want, 'both, and the ones there before'); await p.close();
});
await check('opened from the Library, a book is where you left it, also after another', async () => {
  const p = await t.page(M + '55'); await kept(p, '"textId":"t-moby-dick-55"'); const open = async () => { await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.shelf [role=option][aria-selected=true]'); await p.click('.shelf [role=option][aria-selected=true]'); await p.waitForSelector('.book .blk'); };
  await open(); await active(p, 't-moby-dick-55'); await settle(p); equal(await p.evaluate(() => AX.state.page.id), 't-moby-dick-55', 'Read'); await p.close();
});
await check('it opens where you left it, on the last screen of a chapter too', async () => {
  const q = await t.page(M + '44'); await press(q, 'y'); await q.click('.type-line [role=radio]:text-is("Scroll")'); await press(q, 'Escape'); for (const n of [43, 45]) await q.waitForSelector(`.book[data-text="t-moby-dick-${n}"]`); const last = await q.evaluate(() => { const P = AX.state.page, end = P.page.getBoundingClientRect().bottom, b = [...P.col.querySelectorAll('.blk')].findLast((x) => end - x.getBoundingClientRect().top > 420), s = document.querySelector('.page-run'); s.scrollTop += b.getBoundingClientRect().top - s.getBoundingClientRect().top + 12; return b.dataset.block; });
  await settle(q); await settle(q); equal((await at(q)).block, last, 'at the end'); await q.evaluate(() => AX.go('#library')); await q.waitForSelector('.page.library'); await q.evaluate(() => AX.go('#reader/w-moby-dick')); await q.waitForSelector('.book[data-text="t-moby-dick-45"]');
  const top = await q.evaluate((id) => document.querySelector(`[data-block="${id}"]`).getBoundingClientRect().top - document.querySelector('.page-run').getBoundingClientRect().top, last); ok(top > -40 && top < 40, 'its words stand at the head of the page: ' + top); await q.close();
  const p = await t.page(M + '42'); await press(p, 'PageDown'); await settle(p); const was = await at(p); ok(was.textId === 't-moby-dick-42' && was.block !== 't-moby-dick-42:1', 'read on: ' + was.block); await kept(p, `"block":"${was.block}"`); await p.goto(t.base + '/ui/index.html#library'); await p.waitForSelector('.page.library'); await p.evaluate(() => AX.go('#reader/w-moby-dick')); await p.waitForSelector('.book .blk'); await settle(p); const x = await at(p); equal([x.textId, x.block, x.at], [was.textId, was.block, was.at], 'place');
});
}
await t.finish();
