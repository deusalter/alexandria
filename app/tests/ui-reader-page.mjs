// The Reader as a book: opening, moving, two pages, contents, finding, going back, bookmarks, type.
import { openReader, equal, ok, at, kept, select } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick', 'w-phaedrus']), check = t.runner.check, M = '#reader/t-moby-dick-';
const settle = (p) => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))));
const active = (p, id) => p.waitForFunction((id) => window.AX.state.page?.id === id, id);
const press = async (p, ...keys) => { for (const k of keys) { await p.keyboard.press(k); await settle(p); } };

await t.together([
  () => check('a chapter opens at its name, with nothing before the text', async () => {
    const p = await t.page(M + '42'), r = await p.evaluate(() => { const b = document.querySelector('.book[data-text="t-moby-dick-42"]'), c = b.querySelector('.column'); return [c.firstElementChild.className, c.querySelector('h1').textContent, c.children[1].className.includes('first'), c.querySelector('h1').getBoundingClientRect().top > 60]; });
    equal(r, ['text-head', 'The Whiteness of the Whale', true, true], 'opening');
  }),
  () => check('a theme that measures the paragraphs does not lay a long chapter out again for each of them', async () => {
    const p = await t.page('#reader/t-phaedrus-1'), cdp = await p.context().newCDPSession(p); await cdp.send('Performance.enable'); const layouts = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value, many = await p.locator('.book .blk').count(); ok(many > 300, 'a long chapter: ' + many);
    for (const theme of ['tacet', 'engine', 'habitus', 'lucubration', 'selvedge']) { const was = await layouts(); await p.evaluate((x) => AX.userSetTheme(x, { quiet: true }), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.book .blk'), theme); await settle(p); await settle(p); const n = await layouts() - was; ok(n < many / 2, `${theme}: ${n} times for ${many} paragraphs`); }
  }),
  () => check('while you write in a panel, Alt with a bracket still changes chapter', async () => {
    const p = await t.page(M + '42'); await press(p, 'f'); await p.keyboard.type('whale'); await press(p, 'Alt+]'); await active(p, 't-moby-dick-43'); await p.close();
  }),
  () => check('after a restart, a chapter not yet here says what to do', async () => {
    const p = await t.page(M + '42'), said = 'Alexandria restarted. Open the new link printed when the server started, or reopen the desktop app.';
    await p.route('**/api/texts/t-moby-dick-120', (r) => r.fulfill({ status: 403, json: { error: said, code: 'invalid_token' } })); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-120'; }); await p.waitForSelector(`.saying .read-status >> text=${said}`);
    await p.setViewportSize({ width: 800, height: 700 }); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; }); await settle(p); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-120'; }); await p.waitForSelector('.read-foot.tall .read-status >> text=Alexandria restarted.');
    equal(await p.evaluate(() => { const a = document.querySelector('.read-status').getBoundingClientRect(); return [...document.querySelectorAll('.read-foot .acts button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; }).length; }), 0, 'over no button'); await p.close();
  }),
  () => check('in every theme lines are filled one after another, and the first line has no hyphen inside it', async () => {
    const p = await t.page(M + '42'); for (const theme of ['mordant', 'tacet', 'legenda', 'lucubration', 'selvedge']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x && document.querySelector('.book .blk'), theme); equal(await p.evaluate(() => [...document.querySelectorAll('.book p.blk')].filter((e) => getComputedStyle(e).textWrapStyle !== 'auto').length), 0, theme); }
    const first = () => p.evaluate(() => { const s = document.querySelector('.book[data-text="t-moby-dick-42"] .blk.first').textContent; return [s.slice(0, 80).includes('\u00ad'), s.includes('\u00ad')]; }); equal(await first(), [false, true], 'as it opens');
  }),
  () => check('scrolling runs on into the next chapter, and the address follows', async () => {
    const p = await t.page(M + '37'); await press(p, 'End', ' ', ' '); await active(p, 't-moby-dick-38'); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-38');
    for (let i = 0; i < 6 && await p.evaluate(() => AX.state.page.id) !== 't-moby-dick-39'; i++) await press(p, ' '); await active(p, 't-moby-dick-39'); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-40"]')); equal(await p.locator('.book[data-text="t-moby-dick-36"]').count(), 0, 'a chapter far behind is let go'); await press(p, '[', '['); await active(p, 't-moby-dick-37'); await press(p, ']', ']'); await active(p, 't-moby-dick-39');
  }),
  () => check('the same words stay under the eye when size, width, window and theme change', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:9'), was = await at(p); ok(was.block, 'start');
    await p.evaluate(() => { const f = AX.state.page.flow; f.setType({ size: 24 }); f.setType({ turned: true }); f.setType({ chars: 58 }); f.setType({ turned: false, size: 18 }); }); await settle(p); equal((await at(p)).block, was.block, 'after type');
    await p.setViewportSize({ width: 1000, height: 700 }); await settle(p); equal((await at(p)).block, was.block, 'after window');
    await p.evaluate(() => AX.userSetTheme('glossa')); await settle(p); await p.evaluate(() => document.fonts.ready); await settle(p); equal((await at(p)).block, was.block, 'after theme');
  }),
  () => check('in Lucubration chapters that follow each other lie on one leaf', async () => {
    const p = await t.page(M + '41'); await p.waitForSelector('.book[data-text="t-moby-dick-42"] .blk'); await p.evaluate(() => AX.userSetTheme('lucubration')); await p.waitForFunction(() => document.querySelectorAll('.luc-well').length > 1); await settle(p);
    const [a, b] = await p.evaluate(() => ['41', '42'].map((n) => { const r = document.querySelector(`.book[data-text="t-moby-dick-${n}"] .luc-well`).getBoundingClientRect(); return [r.top, r.bottom, r.left, r.width]; }));
    ok(b[0] <= a[1] && a[1] - b[0] < 3, 'no sky between them: ' + [a[1], b[0]]); equal([b[2], b[3]].join(), [a[2], a[3]].join(), 'one width'); await p.close();
  }),
  () => check('pages turn, two at a time in a wide window, and no line is cut', async () => {
    const p = await t.page(M + '42', { w: 1920, h: 1080 }); await press(p, 'y'); await p.click('.type-line >> text=Turn'); await press(p, 'Escape'); await settle(p);
    await p.waitForFunction(() => AX.state.page.page.classList.contains('spread')).catch(() => { throw new Error('two pages'); }); await settle(p); const a = await at(p); equal(a.sheet, 1, 'first'); await press(p, 'ArrowRight', 'ArrowRight'); equal((await at(p)).sheet, 3, 'third');
    const cut = await p.evaluate(() => { const c = AX.state.page.col.getBoundingClientRect(); return [...AX.state.page.col.querySelectorAll('.blk')].flatMap((b) => [...b.getClientRects()]).filter((r) => r.left >= c.left - 1 && r.left < c.right && r.bottom > c.bottom + 2).length; }); equal(cut, 0, 'lines past the foot');
    for (let i = a.sheets; i > 2; i--) await press(p, 'PageDown'); await active(p, 't-moby-dick-43'); equal((await at(p)).sheet, 1, 'next chapter begins at its first page'); await press(p, 'ArrowLeft'); await active(p, 't-moby-dick-42'); const e = await at(p); equal(e.sheet, e.sheets, 'and back is its last');
  }),
  () => check('contents: opens at this chapter, narrows, goes there, and there is a way back', async () => {
    const p = await t.page(M + '42'); await press(p, 'c'); equal(await p.textContent('.pp-row.here .pp-t'), 'The Whiteness of the Whale', 'here'); ok(await p.evaluate(() => { const a = document.querySelector('.page-panel').getBoundingClientRect(), c = AX.state.page.col.getBoundingClientRect(); return a.right <= c.left; }), 'covers no text');
    await p.keyboard.type('quarter-deck'); await p.waitForFunction(() => document.querySelectorAll('.pp-row.chapter').length === 1); await press(p, 'Enter'); await active(p, 't-moby-dick-36'); ok(await p.isHidden('.page-panel'), 'closes');
    equal(await p.textContent('.way-back'), 'Back to Chapter 42', 'way back'); await press(p, 'Alt+ArrowLeft'); await active(p, 't-moby-dick-42'); equal(await p.locator('.way-back').count(), 0, 'gone');
  }),
  () => check('pressing a chapter or a found line goes there, and there is a way back', async () => {
    const p = await t.page(M + '42'); await press(p, 'c'); await p.click('.pp-row.chapter >> text=The Dart'); await active(p, 't-moby-dick-62'); await p.waitForSelector('.way-back'); equal(await p.textContent('.way-back'), 'Back to Chapter 42', 'after a chapter'); await press(p, 'Alt+ArrowLeft'); await active(p, 't-moby-dick-42');
    await press(p, 'f'); await p.keyboard.type('harpooneer is'); await p.waitForSelector('.pp-row.words'); await p.click('.pp-row.words'); await p.waitForFunction(() => AX.state.page.id !== 't-moby-dick-42'); await p.waitForSelector('.way-back'); await p.click('.way-back'); await active(p, 't-moby-dick-42');
  }),
  () => check('an address of the chapter you began with goes back to it', async () => {
    const p = await t.page(M + '42'); await press(p, ']'); await active(p, 't-moby-dick-43'); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-43'); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; }); await active(p, 't-moby-dick-42'); await settle(p); equal(await p.evaluate(() => location.hash), '#reader/t-moby-dick-42');
  }),
  () => check('an address that names a passage stays while its chapter is on its way and until you read on', async () => {
    const p = await t.page(M + '5'), asked = '#reader/t-moby-dick-70?at=t-moby-dick-70:3', hash = () => p.evaluate(() => location.hash); let answer; const held = new Promise((r) => { answer = r; });
    await p.route('**/api/texts/t-moby-dick-70', async (r) => { await held; await r.continue(); }); const going = p.waitForRequest('**/api/texts/t-moby-dick-70'); await p.evaluate((to) => { location.hash = to; }, asked); await going;
    const top = () => p.evaluate(() => document.querySelector('.page-run').scrollTop), y = await top();   // a slow computer may turn the wheel late, and then it would be you, reading on in the new chapter
    await p.mouse.move(600, 400); await p.mouse.wheel(0, 300); await p.waitForFunction((y) => document.querySelector('.page-run').scrollTop !== y, y); await p.setViewportSize({ width: 1200, height: 780 }); await p.waitForTimeout(500); equal(await hash(), asked, 'on its way');
    answer(); await active(p, 't-moby-dick-70'); await p.waitForSelector('[data-block="t-moby-dick-70:3"].flash, [data-block="t-moby-dick-70:3"] .flash'); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(700); equal(await hash(), asked, 'when it is there');
    await p.mouse.wheel(0, 400); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-70');
  }),
  () => check('wheel momentum from a departing chapter does not drag the next chapter off its passage', async () => {
    const p = await t.page(M + '5', { reduced: false }), asked = '#reader/t-moby-dick-70?at=t-moby-dick-70:3', hash = () => p.evaluate(() => location.hash);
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
    await p.evaluate((to) => { location.hash = to; }, asked);
    await p.waitForFunction(() => typeof window.__release70 === 'function');
    await p.mouse.move(600, 400); await p.mouse.wheel(0, 600);
    await active(p, 't-moby-dick-70');
    await p.waitForSelector('[data-block="t-moby-dick-70:3"].flash, [data-block="t-moby-dick-70:3"] .flash');
    await p.setViewportSize({ width: 900, height: 600 }); await settle(p); equal(await hash(), asked, 'after narrower window');
    await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(700); equal(await hash(), asked, 'when it is there');
    await p.mouse.wheel(0, 400); await p.waitForFunction(() => location.hash === '#reader/t-moby-dick-70');
  }),
  () => check('a passage you jumped to with the wheel still turning is not moved by a scroll that arrives late', async () => {
    const p = await t.page(M + '5', { reduced: false });
    await p.evaluate(() => {
      const f = window.fetch.bind(window);
      window.fetch = async (url, init) => { const res = await f(url, init); if (String(url).includes('/api/texts/t-moby-dick-70')) await new Promise((r) => { window.__release70 = r; }); return res; };
      location.hash = '#reader/t-moby-dick-70?at=t-moby-dick-70:3';
    });
    await p.waitForFunction(() => window.__release70);
    // The wheel is still turning when the chapter arrives; the browser says the jump's scroll has ended, and only then moves.
    const [was, is] = await p.evaluate(async () => {
      const run = document.querySelector('.page-run'), frame = () => new Promise(requestAnimationFrame), block = () => document.querySelector('[data-block="t-moby-dick-70:3"]');
      const y = () => Math.round(block().getBoundingClientRect().top - run.getBoundingClientRect().top);
      run.dispatchEvent(new WheelEvent('wheel')); window.__release70();
      while (!block()) await frame();
      const was = y(); run.dispatchEvent(new Event('scrollend')); run.scrollTop += 400; await frame(); await frame();
      return [was, y()];
    });
    ok(Math.abs(is - was) <= 1, `after a late scroll: ${is} instead of ${was}`);   // a rounded place may differ by one
    await p.setViewportSize({ width: 900, height: 600 }); await settle(p);
    const top = await p.evaluate(() => document.querySelector('[data-block="t-moby-dick-70:3"]').getBoundingClientRect().top - document.querySelector('.page-run').getBoundingClientRect().top);
    ok(Math.abs(top) < 100, 'after a narrower window: ' + top);
  }),
  () => check('a chapter that cannot be brought is said, you stay where you are, and it can be tried again', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:9'), url = '**/api/texts/t-moby-dick-90'; await p.route(url, (r) => r.abort()); const was = await at(p);
    await press(p, 'c'); await p.click('.pp-row.chapter >> text=Heads or Tails'); await p.waitForSelector('.saying .read-status >> text=Could not reach the local server.'); equal([(await at(p)).textId, (await at(p)).block], [was.textId, was.block], 'stays'); equal(await p.locator('.way-back').count(), 0, 'nothing to go back to');
    await p.unroute(url); await p.click('.read-status button >> text=Try again'); await active(p, 't-moby-dick-90');
    // The same by an address: it leaves no way back to where you still are.
    const far = '**/api/texts/t-moby-dick-120'; await p.route(far, (r) => r.abort()); const ways = () => p.evaluate(() => document.querySelector(".way-back")?.textContent || ""), before = await ways(); await p.evaluate(() => { location.hash = '#reader/t-moby-dick-120'; }); await p.waitForSelector('.saying .read-status >> text=Could not reach the local server.'); await press(p, 'PageDown'); await settle(p); equal(await ways(), before, 'no way back to here');
  }),
  () => check('an address followed from the middle of a chapter: you stay at your words until it is there, and the way back leads to them', async () => {
    for (const turned of [false, true]) {
      const p = await t.page(M + '42?at=t-moby-dick-42:9'); if (turned) { await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await settle(p); }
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
  () => check('finding looks through the whole book, also in chapters that were never opened', async () => {
    const p = await t.page(M + '3'); await press(p, 'f'); await p.keyboard.type('devious-cruising Rachel'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === '1'); equal(await p.evaluate(() => AX.state.page.flow.order.filter((id) => ALEXANDRIA.isTextLoaded(id)).length < 10, null), true, 'the archive holds a few chapters only');
  }),
  () => check('finding: moves the page behind; Esc returns, Enter stays', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:9'); const was = await at(p); await press(p, 'Control+f'); await p.keyboard.type("captain's cabin"); await p.waitForFunction(() => +document.querySelector('.pp-count').textContent > 0); await press(p, 'ArrowDown'); await p.waitForFunction(() => AX.state.page.id !== 't-moby-dick-42');
    ok(await p.evaluate(() => { const r = [...CSS.highlights.get('page-find')][0].getBoundingClientRect(); return r.top > 0 && r.top < innerHeight; }), 'the words are in view'); await press(p, 'Escape'); await active(p, 't-moby-dick-42'); equal((await at(p)).block, was.block, 'back where it was');
    await press(p, 'f'); await p.keyboard.type('zzxq'); await p.waitForFunction(() => document.querySelector('.pp-count').textContent === 'Not in this book');
  }),
  () => check('a footnote stands beside its line; in a narrow window, under it', async () => {
    const p = await t.page(M + '42?at=t-moby-dick-42:4'); const r = await p.evaluate(() => { const P = AX.state.page, a = P.col.querySelector('.fnref').getBoundingClientRect(), n = P.right.querySelector('.fnote').getBoundingClientRect(); return Math.abs(a.top - n.top); }); ok(r < 40, 'beside: ' + r);
    await p.setViewportSize({ width: 760, height: 800 }); await settle(p); ok(await p.evaluate(() => { const n = document.querySelector('.fnote.under'); return n && n.previousElementSibling.closest('[data-block="t-moby-dick-42:4"], .under') !== null; }), 'under');
  }),
  () => check('the letters do nothing while you type in a field, and Esc closes one thing at a time', async () => {
    const p = await t.page(M + '42'); await press(p, 'c'); await p.keyboard.type('byn'); await settle(p); equal([await p.inputValue('.pp-find'), await p.isHidden('.type-line'), await p.isHidden('.ribbon')], ['byn', true, true], 'typing'); await press(p, 'Escape'); ok(await p.isHidden('.page-panel'), 'closed'); ok(await p.evaluate(() => document.activeElement.classList.contains('column') || document.activeElement.closest('.reading-host')), 'focus stays in the page');
  }),
  () => check('copying gives the words of the book, whole', async () => {
    const p = await t.page(M + '42'); await select(p, 't-moby-dick-42:2', 'some alarm, there was another thought, or rather vague, nameless horror'); await press(p, 'Control+c'); equal(await p.evaluate(() => navigator.clipboard.readText()), 'some alarm, there was another thought, or rather vague, nameless horror', 'copied');
  }),
]);
await check('an address that leads nowhere opens the book you were in; an empty archive says so', async () => {
  for (const to of ['#reader/t-nothing-99', M + '42?at=nope']) { const p = await t.page(to); ok(await p.isVisible('.book .blk'), to); await p.close(); }
  const none = await openReader([], t), p = await none.page('#reader', { ready: '.page.reader' }); ok((await p.innerText('.page.reader')).includes('No book open.'), 'empty'); await p.keyboard.press('c'); await p.keyboard.press('f'); await settle(p); equal(await p.locator('.page-panel').count(), 0, 'no keys for a book that is not there');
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
  await p.reload(); await p.waitForSelector('.ribbon:not([hidden])'); await press(p, 'c'); await p.click('.pp-tabs >> text=Bookmarks'); equal(await p.locator('.pp-row').count(), 1, 'listed'); await press(p, 'Escape', 'b'); ok(await p.isHidden('.ribbon'), 'gone'); await p.click('.read-status >> text=Undo'); ok(await p.isVisible('.ribbon'), 'back');
});
await check('opened from the Library, a book is where you left it, also after another', async () => {
  const p = await t.page(M + '55'); await kept(p, '"textId":"t-moby-dick-55"'); const open = async () => { await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.lib-go .primary'); await p.click('.lib-go .primary'); await p.waitForSelector('.book .blk'); };
  await open(); await active(p, 't-moby-dick-55'); await settle(p); equal(await p.evaluate(() => AX.state.page.id), 't-moby-dick-55', 'Read'); await p.close();
});
await check('it opens where you left it, on the last screen of a chapter too', async () => {
  const q = await t.page(M + '44'); await press(q, 'y'); await q.click('.type-line >> text=Scroll'); await press(q, 'Escape'); for (const n of [43, 45]) await q.waitForSelector(`.book[data-text="t-moby-dick-${n}"]`); const last = await q.evaluate(() => { const P = AX.state.page, end = P.page.getBoundingClientRect().bottom, b = [...P.col.querySelectorAll('.blk')].findLast((x) => end - x.getBoundingClientRect().top > 420), s = document.querySelector('.page-run'); s.scrollTop += b.getBoundingClientRect().top - s.getBoundingClientRect().top + 12; return b.dataset.block; });
  await settle(q); await settle(q); equal((await at(q)).block, last, 'at the end'); await q.evaluate(() => AX.go('#library')); await q.waitForSelector('.page.library'); await q.evaluate(() => AX.go('#reader/w-moby-dick')); await q.waitForSelector('.book[data-text="t-moby-dick-45"]');
  const top = await q.evaluate((id) => document.querySelector(`[data-block="${id}"]`).getBoundingClientRect().top - document.querySelector('.page-run').getBoundingClientRect().top, last); ok(top > -40 && top < 40, 'its words stand at the head of the page: ' + top); await q.close();
  const p = await t.page(M + '42?at=t-moby-dick-42:9'), was = await at(p); await kept(p, '"block":"t-moby-dick-42:9"'); await p.goto(t.base + '/ui/index.html#library'); await p.waitForSelector('.page.library'); await p.evaluate(() => AX.go('#reader/w-moby-dick')); await p.waitForSelector('.book .blk'); await settle(p); const x = await at(p); equal([x.textId, x.block, x.at], [was.textId, was.block, was.at], 'place');
});
await t.finish();
