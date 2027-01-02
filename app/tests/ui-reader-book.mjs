// Full-window open book in the Reader: edge-to-edge facing pages, auto-hiding overlay bars that
// never move the text, whole-screen mode, type growing into the room, outer-foot folios,
// progress-reflecting fore-edge stacks, and overlaid panels/marks.
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';
import { waitInPage, nav } from './ui-harness.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

await check('scrolling stays default; Pages button and P key toggle the full-window open book', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, init: keepsNothing });
  ok(await p.locator('.book.scrolled').count() >= 1 && await p.locator('.book.turned').count() === 0, 'starts in scrolled mode by default');
  const btn = p.locator('.read-foot button', { hasText: 'Pages' });
  equal(await btn.count(), 1, 'Pages button is visible in the Reader footer');
  equal(await btn.getAttribute('aria-pressed'), 'false', 'Pages starts unpressed');
  ok(await p.locator('.leaf-bed:not([hidden])').count() === 0, 'open book bed is hidden while scrolling');

  await btn.click();
  await p.waitForSelector('.book.turned.spread');
  equal(await btn.getAttribute('aria-pressed'), 'true', 'Pages button shows pressed state');
  ok(await p.locator('.leaf-bed.spread.leaf-bleed:not([hidden])').count() === 1, 'edge-to-edge open book appears');

  await p.keyboard.press('p');
  await p.waitForSelector('.book.scrolled');
  equal(await btn.getAttribute('aria-pressed'), 'false', 'P returns to scrolling');
  ok(await p.evaluate(() => !document.documentElement.classList.contains('book-pages')), 'book-pages class removed on return to scroll');
});

await check('paper fills the window edge-to-edge with classical margins, one ground, folios, and desk only on ultrawide', async () => {
  for (const [theme, light] of [['mordant', 'day'], ['legenda', 'night']]) {
    const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}`, init: keepsNothing });
    await p.click('.read-foot button:text-is("Pages")');
    await p.waitForSelector('.book.turned.spread');
    const m = await p.evaluate(() => {
      const f = AX.state.page.flow, g = f.geo;
      const bedEl = document.querySelector('.leaf-bed');
      const bed = bedEl.getBoundingClientRect();
      const col = f.active.col.getBoundingClientRect();
      const folios = [document.querySelector('.leaf-folio.left .folio-num')?.textContent || '', document.querySelector('.leaf-folio.right .folio-num')?.textContent || ''];
      const footN = document.querySelector('.read-n')?.textContent || '';
      const folioL = document.querySelector('.leaf-folio.left').getBoundingClientRect();
      const footBar = document.querySelector('.read-foot').getBoundingClientRect();
      const marginR = f.active.right.getBoundingClientRect();
      return {
        edge: Math.round(bed.left) === 0 && Math.round(bed.top) === 0 && Math.round(bed.width) === innerWidth && Math.round(bed.height) === innerHeight,
        bedRect: [Math.round(bed.left), Math.round(bed.top), Math.round(bed.width), Math.round(bed.height)],
        outerLeft: col.left - bed.left,
        outerRight: bed.right - col.right,
        innerHalf: g.fold / 2,
        head: col.top - bed.top,
        foot: bed.bottom - col.bottom,
        noteGapText: Math.round(marginR.left - col.right),
        noteGapEdge: Math.round(bed.right - marginR.right),
        folioAboveBar: Math.round(footBar.top - folioL.bottom),
        colBg: getComputedStyle(f.active.col).backgroundColor,
        bedBg: getComputedStyle(bedEl).backgroundColor,
        folios,
        footN,
        read: g.read,
        lgRules: document.querySelectorAll('.lg-rule-v').length,
      };
    });
    ok(m.edge, `${theme}/${light}: paper fills 1920x1080 edge-to-edge (got ${JSON.stringify(m.bedRect)})`);
    ok(m.bedBg !== 'rgba(0, 0, 0, 0)', `${theme}/${light}: paper bed paints a solid ground (${m.bedBg})`);
    ok(m.outerLeft > m.innerHalf + 20, `${theme}/${light}: outer left (${m.outerLeft}) wider than inside fold (${m.innerHalf})`);
    ok(m.outerRight > m.innerHalf + 20, `${theme}/${light}: outer right (${m.outerRight}) wider than inside fold (${m.innerHalf})`);
    ok(m.foot > m.head + 15, `${theme}/${light}: foot margin (${m.foot}) deeper than head (${m.head})`);
    ok(m.noteGapText >= 32 && m.noteGapEdge >= 40, `${theme}/${light}: right margin note keeps >=32px from text (${m.noteGapText}) and >=40px from edge (${m.noteGapEdge})`);
    ok(m.folioAboveBar >= 8, `${theme}/${light}: outer-foot folio clears the lower bar by ${m.folioAboveBar}px`);
    equal(m.colBg, 'rgba(0, 0, 0, 0)', `${theme}/${light}: column is transparent over the single sheet ground`);
    const [bookPage, bookTotal] = m.footN.replace(/[,~]/g, '').split(' of ').map(Number);
    ok(bookPage > 10 && bookTotal > bookPage, `${theme}/${light}: foot shows whole-book page count (${m.footN})`);
    equal(m.folios.map((s) => Number(s.replace(/,/g, ''))), [bookPage, bookPage + 1], `${theme}/${light}: outer-foot folio numbers show whole-book spread (${m.folios.join(', ')})`);
    ok(m.read >= 23, `${theme}/${light}: type grew into the 1920 room (${m.read}px)`);
    if (theme === 'legenda') equal(m.lgRules, 2, `legenda/${light}: margin hairlines stand beside both pages (got ${m.lgRules})`);
  }

  // Ultrawide (> 2.2:1) keeps the desk visible at the sides.
  const u = await t.page('#reader/t-moby-dick-42', { w: 2500, h: 900, init: keepsNothing });
  await u.click('.read-foot button:text-is("Pages")');
  await u.waitForSelector('.book.turned.spread');
  const ultra = await u.evaluate(() => {
    const bed = document.querySelector('.leaf-bed').getBoundingClientRect();
    return { edge: document.documentElement.classList.contains('book-edge'), w: bed.width, left: bed.left };
  });
  ok(!ultra.edge && ultra.left > 100 && ultra.w < 2100, `ultrawide keeps desk beside two pages (${JSON.stringify(ultra)})`);
});

await check('bars hide on turn and return on edge hover, Escape, Tab, or center tap without moving text', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1920, h: 1080, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const pos = () => p.evaluate(() => {
    const r = AX.state.page.col.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  });
  const before = await pos();

  // Clicking Pages with the mouse resting right on the button auto-hides both bars within ~1.5s, and outer margins show theme-drawn turning arrow cursors.
  await p.waitForFunction(() => document.body.classList.contains('book-away'), null, { timeout: 3000 });
  equal(await pos(), before, 'text never moved on idle bar hide');
  const marginCursor = await p.evaluate(() => {
    const prev = document.querySelector('.reading-host > .turner.prev');
    const next = document.querySelector('.reading-host > .turner.next');
    return {
      prevCursor: getComputedStyle(prev).cursor,
      nextCursor: getComputedStyle(next).cursor,
      prevW: Math.round(prev.getBoundingClientRect().width),
      nextW: Math.round(next.getBoundingClientRect().width),
    };
  });
  ok(marginCursor.prevCursor.includes('data:image/svg+xml') && marginCursor.nextCursor.includes('data:image/svg+xml'), `outer margins carry theme-drawn turning arrow cursors (${JSON.stringify(marginCursor)})`);
  ok(marginCursor.prevW >= 60 && marginCursor.nextW >= 60, `outer margin turn zones cover outer paper margins (${marginCursor.prevW}px / ${marginCursor.nextW}px)`);
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));

  // Clicking Full with a real mouse resting right on the button hides both bars within ~1.5s, and while visible Full reads as "Leave full".
  const fullBox = await p.locator('.read-foot .foot-full').boundingBox();
  await p.mouse.move(fullBox.x + fullBox.width / 2, fullBox.y + fullBox.height / 2);
  await p.mouse.click(fullBox.x + fullBox.width / 2, fullBox.y + fullBox.height / 2);
  await p.waitForFunction(() => document.documentElement.classList.contains('reader-full'));
  equal(await p.locator('.read-foot .foot-full').textContent(), 'Leave full', 'while bars are visible in whole screen, Full reads as the way out');
  // Keep the real mouse resting where Full was: both bars still leave within ~1.5s.
  await p.waitForFunction(() => document.body.classList.contains('book-away'), null, { timeout: 2500 });
  // Moving the mouse to the very bottom edge brings both bars back with Leave full visible.
  await p.mouse.move(fullBox.x + fullBox.width / 2, 1076);
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));
  equal(await p.locator('.read-foot .foot-full').textContent(), 'Leave full', 'Leave full shown when bars return at bottom edge');
  // Click Leave full (mouse resting on button in window mode too): bars leave within ~1.5s and button reads Full again.
  await p.mouse.click(fullBox.x + fullBox.width / 2, fullBox.y + fullBox.height / 2);
  await p.waitForFunction(() => !document.documentElement.classList.contains('reader-full'));
  equal(await p.locator('.read-foot .foot-full').textContent(), 'Full', 'Full label restored after leaving whole screen');
  await p.waitForFunction(() => document.body.classList.contains('book-away'), null, { timeout: 2500 });
  await p.keyboard.press('Tab');
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));
  await p.mouse.move(960, 540);

  const startFolio = await p.evaluate(() => Number((document.querySelector('.leaf-folio.left .folio-num')?.textContent || '').replace(/,/g, '')));
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  const hiddenPos = await pos();
  equal(hiddenPos, before, 'text never moved when bars hid');
  equal(await p.evaluate(() => [document.querySelector('.leaf-folio.left .folio-num')?.textContent, document.querySelector('.leaf-folio.right .folio-num')?.textContent].map((s) => Number((s || '').replace(/,/g, '')))), [startFolio + 2, startFolio + 3], 'folios advance by 2 across whole book');

  // Escape brings the bars back without moving text.
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));
  equal(await pos(), before, 'text never moved when Escape restored bars');

  // Tap in the middle toggles bars off and back on.
  await p.mouse.click(960, 540);
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  await p.mouse.click(960, 540);
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));

  // Moving to the bar edge restores hidden bars; Tab restores them too.
  await p.mouse.click(960, 540);
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  const leftBar = await nav.isLeft(p);
  await p.mouse.move(400, leftBar ? 1076 : 16);
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));
  await p.mouse.click(960, 540);
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  await p.keyboard.press('Tab');
  await p.waitForFunction(() => !document.body.classList.contains('book-away'));

  // Edge turner click in the clear outer margin also hides both bars cleanly (while margin footnotes stay clickable on top).
  await p.mouse.click(1892, 920);
  await p.waitForFunction(() => document.body.classList.contains('book-away'));
  equal(await pos(), before, 'text never moved when clicking edge turner');

  // Opening Contents by keyboard while bars are away brings both bars back (with Contents lit), fits on the left outer margin at 1920, and leaves bars visible on close until you read on.
  await p.mouse.move(960, 540);
  await p.keyboard.press('c');
  await p.waitForSelector('.page-panel:not([hidden])');
  const panelFit = await p.evaluate(async () => {
    const { headSpace } = await import('/ui/js/head-space.js');
    const hs = headSpace();
    const foot = document.querySelector('.read-foot').getBoundingClientRect();
    const panel = document.querySelector('.page-panel').getBoundingClientRect();
    const numEl = document.querySelector('.page-panel .pp-row.chapter .pp-n');
    const numLeft = numEl ? Math.round(numEl.getBoundingClientRect().left) : 20;
    const btn = [...document.querySelectorAll('.read-foot button')].find((b) => b.textContent === 'Contents');
    return {
      barsShown: !document.body.classList.contains('book-away'),
      lit: btn?.getAttribute('aria-expanded') === 'true',
      underHead: panel.top >= hs.top - 1 && panel.left >= hs.left - 1,
      aboveFoot: panel.bottom <= foot.top + 1,
      wideEnough: panel.width >= 300,
      marginClear: numLeft >= 12,
    };
  });
  ok(panelFit.barsShown && panelFit.lit && panelFit.underHead && panelFit.aboveFoot && panelFit.wideEnough && panelFit.marginClear, `Contents opened while bars away stands with bars, clean margin, and readable width (${JSON.stringify(panelFit)})`);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.page-panel', { state: 'hidden' });
  equal(await p.evaluate(() => document.body.classList.contains('book-away')), false, 'closing Contents by Escape leaves bars visible until you read on');

  // Search panel stays clear of the navigation bar so its input is uncovered and clickable.
  await p.click('.read-foot button:text-is("Search")');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-find');
  const findClear = await p.evaluate(async () => {
    const { headSpace } = await import('/ui/js/head-space.js');
    const hs = headSpace();
    const inp = document.querySelector('.page-panel .pp-find').getBoundingClientRect();
    const hit = document.elementFromPoint(inp.left + inp.width / 2, inp.top + inp.height / 2);
    return { below: inp.top >= hs.top - 1 && inp.left >= hs.left - 1, hitInput: hit?.matches?.('.pp-find') || false };
  });
  ok(findClear.below && findClear.hitInput, `Search field sits clear below top bar (${JSON.stringify(findClear)})`);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.page-panel', { state: 'hidden' });

  // Width dial starts at the column's actual effective width: one step narrower is narrower, back is back, and wider widens.
  await p.keyboard.press('y');
  await p.waitForSelector('.type-line:not([hidden])');
  const readWidth = () => p.evaluate(() => ({
    measure: AX.state.page.flow.geo.measure,
    dial: Number(document.querySelector('.type-line .dial[data-k="chars"]')?.getAttribute('aria-valuenow')),
  }));
  const wStart = await readWidth();
  equal(wStart.dial, 60, `Width dial starts at effective column width (got ${wStart.dial})`);
  const wMinus = p.locator('.type-line .dial[data-k="chars"] button').first();
  const wPlus = p.locator('.type-line .dial[data-k="chars"] button').last();
  await wMinus.click();
  const wNarrow = await readWidth();
  ok(wNarrow.measure < wStart.measure && wNarrow.dial === 58, `one step narrower narrows column (${wStart.measure} -> ${wNarrow.measure}, dial=${wNarrow.dial})`);
  await wPlus.click();
  const wBack = await readWidth();
  equal(wBack.measure, wStart.measure, `one step back restores exact starting width (${wBack.measure} === ${wStart.measure})`);
  await wPlus.click();
  const wWide = await readWidth();
  ok(wWide.measure > wStart.measure && wWide.dial === 62, `one step wider widens column above 60 (${wStart.measure} -> ${wWide.measure}, dial=${wWide.dial})`);
  await p.keyboard.press('Escape');
});

await check('1280x800 fits two facing pages at default size, keeps manual size, and falls back to one full page when needed', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  ok(await p.locator('.leaf-bed.spread.leaf-bleed:not([hidden])').count() === 1, '1280x800 shows two full-bleed pages at default size');

  // Saved notes on a narrow spread stay hidden after Escape (and across turns) so they never cover book text, and reopen on mark click.
  const colPos = () => p.evaluate(() => { const r = AX.state.page.col.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width)]; });
  const beforeNote = await colPos();
  await p.evaluate(() => {
    const P = AX.state.page, c = P.col.getBoundingClientRect();
    const blk = [...P.col.querySelectorAll('.blk')].find((b) => { const r = b.getBoundingClientRect(); return b._text?.length > 30 && r.left >= c.left && r.left < c.right; });
    const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT), n = w.nextNode(), r = document.createRange();
    r.setStart(n, 0); r.setEnd(n, Math.min(14, n.length));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await p.keyboard.press('n');
  await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
  await p.keyboard.type('Narrow spread note.');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('.margin.right .note:not([hidden])'));
  equal(await p.evaluate(() => Math.round(document.querySelector('.margin.right').getBoundingClientRect().width)), 0, 'closed note leaves right overlay zero-width over 1280 spread');
  // Turning away and back keeps the note dismissed.
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowLeft');
  equal(await p.locator('.margin.right .note:not([hidden])').count(), 0, 'turning away and back does not restore note obstruction');
  // Clicking the mark reopens the saved note cleanly without moving the text; Escape dismisses it again.
  await p.locator('.book mark.hl[data-a]').first().click();
  const savedNote = '.reference-leaf .note:not([hidden]), .margin.right .note:not([hidden])';
  await p.waitForSelector(savedNote);
  equal(await colPos(), beforeNote, 'reopening saved note overlay does not shift book text');
  await p.keyboard.press('Escape');
  await p.waitForSelector(savedNote, { state: 'hidden' });

  // Choosing a larger font size by hand keeps it and switches to one page when 50 letters no longer fit on two.
  await p.keyboard.press('y');
  await p.waitForSelector('.type-line:not([hidden])');
  const plus = p.locator('.type-line .dial[data-k="size"] button').last();
  for (let i = 0; i < 4; i++) await plus.click();
  await p.waitForSelector('.book.turned:not(.spread)');
  const one = await p.evaluate(() => ({ size: AX.state.page.flow.type.size, ownSize: AX.state.page.flow.type.ownSize, single: document.querySelector('.leaf-bed').classList.contains('single'), w: Math.round(document.querySelector('.leaf-bed').getBoundingClientRect().width) }));
  equal(one.size, 24, 'manual size 24 is kept');
  ok(one.ownSize && one.single && one.w === 1280, 'switches to one full-bleed page filling 1280px');
});

await check('whole screen button, Shift+F, F11, and Escape work in both modes and remember state', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800 });
  const snap = (pg) => pg.evaluate(() => ({
    readerFull: document.documentElement.classList.contains('reader-full'),
    fsEl: Boolean(document.fullscreenElement),
    deskFull: document.documentElement.classList.contains('desktop-fullscreen'),
    pressed: document.querySelector('.read-foot .foot-full')?.getAttribute('aria-pressed') ?? null,
    surface: document.documentElement.dataset.surface,
  }));
  const waitStep = async (pg, fn, label) => {
    try { await pg.waitForFunction(fn); }
    catch (e) { throw new Error(`${label}: ${e.message} (state=${JSON.stringify(await snap(pg).catch(() => null))})`); }
  };
  const fullBtn = p.locator('.read-foot .foot-full');
  equal(await fullBtn.count(), 1, 'Full button sits beside Pages');
  await fullBtn.click();
  await waitStep(p, () => document.documentElement.classList.contains('reader-full'), 'after Full click');
  equal(await fullBtn.getAttribute('aria-pressed'), 'true', 'Full button is pressed in scrolled mode');

  // Remembered on reload until left with Escape.
  await waitInPage(p, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === true, null, 'reader.full saved true');
  await p.reload();
  await p.waitForSelector('.book .blk');
  await waitStep(p, () => document.documentElement.classList.contains('reader-full'), 'after reload');
  await p.keyboard.press('Escape');
  await waitStep(p, () => !document.documentElement.classList.contains('reader-full'), 'after Escape');
  equal(await fullBtn.getAttribute('aria-pressed'), 'false', 'Escape leaves whole screen');

  await p.keyboard.press('F11');
  await waitStep(p, () => document.documentElement.classList.contains('reader-full'), 'after F11');
  await p.keyboard.press('Shift+F');
  await waitStep(p, () => !document.documentElement.classList.contains('reader-full') && !document.fullscreenElement, 'after Shift+F');
  // Clean up persisted state so later checks start cleanly.
  await waitInPage(p, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === false, null, 'reader.full saved false');
  await p.close();

  // Desktop-menu fullscreen (preload toggles desktop-fullscreen) on a clean page so prior browser fullscreen cannot race.
  const d = await t.page('#reader/t-moby-dick-42', { w: 1280, h: 800 });
  const deskRes = await d.evaluate(() => {
    const calls = [];
    window.alexandriaDesktop = {
      async setFullScreen(v) {
        calls.push(v);
        document.documentElement.classList.toggle('desktop-fullscreen', Boolean(v));
      },
    };
    window.__deskCalls = calls;
    document.documentElement.classList.add('desktop-fullscreen');
    window.dispatchEvent(new Event('resize'));
    return true;
  });
  ok(deskRes, 'simulated desktop fullscreen entry');
  await waitStep(d, () => document.querySelector('.read-foot .foot-full')?.getAttribute('aria-pressed') === 'true', 'after desktop-fullscreen add');
  await d.keyboard.press('Escape');
  await waitStep(d, () => window.__deskCalls.includes(false) && !document.documentElement.classList.contains('desktop-fullscreen'), 'after desktop Escape');

  // Leaving fullscreen from the Library (e.g. via desktop View menu) is remembered so Reader never forces it back on.
  await d.locator('.read-foot .foot-full').click();
  await waitStep(d, () => document.documentElement.classList.contains('reader-full') && document.documentElement.classList.contains('desktop-fullscreen'), 'after desktop Full click');
  await d.evaluate(() => { location.hash = '#library'; });
  await waitStep(d, () => document.documentElement.dataset.surface === 'library', 'navigated to library');
  await d.evaluate(() => { document.documentElement.classList.remove('desktop-fullscreen'); });
  await d.evaluate(() => { location.hash = '#reader/t-moby-dick-42'; });
  await d.waitForSelector('.book .blk');
  const stayedWindowed = await d.evaluate(() => ({
    readerFull: document.documentElement.classList.contains('reader-full'),
    deskFull: document.documentElement.classList.contains('desktop-fullscreen'),
    pressed: document.querySelector('.read-foot .foot-full')?.getAttribute('aria-pressed'),
  }));
  equal(stayedWindowed, { readerFull: false, deskFull: false, pressed: 'false' }, 'Reader stays windowed after exiting fullscreen in Library');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === false, null, 'reader.full stays false after Library exit');

  // Delayed desktop fullscreen entry after rapid F11 -> Shift+F (starting windowed) does not overwrite reader.full=false.
  await d.evaluate(() => {
    window.__asyncDeskCalls = [];
    window.alexandriaDesktop = {
      async setFullScreen(v) {
        window.__asyncDeskCalls.push(Boolean(v));
        setTimeout(() => document.documentElement.classList.toggle('desktop-fullscreen', Boolean(v)), v ? 60 : 10);
      },
    };
  });
  await d.keyboard.press('F11');
  await d.keyboard.press('Shift+F');
  await waitStep(d, () => window.__asyncDeskCalls.length >= 3 && !document.documentElement.classList.contains('desktop-fullscreen') && !document.documentElement.classList.contains('reader-full'), 'delayed desktop entry after F11 -> Shift+F');
  equal(await d.evaluate(() => ({
    deskFull: document.documentElement.classList.contains('desktop-fullscreen'),
    readerFull: document.documentElement.classList.contains('reader-full'),
  })), { deskFull: false, readerFull: false }, 'delayed desktop enter-full-screen is exited without restoring reader-full');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === false, null, 'reader.full stays false after delayed desktop entry');

  // Delayed desktop fullscreen exit after rapid F11 -> Shift+F (starting fullscreen) restores Full cleanly.
  await d.locator('.read-foot .foot-full').click();
  await waitStep(d, () => document.documentElement.classList.contains('desktop-fullscreen') && document.documentElement.classList.contains('reader-full'), 'entered desktop fullscreen before rapid exit/re-enter');
  await d.evaluate(() => {
    window.__asyncExitCalls = [];
    window.alexandriaDesktop = {
      async setFullScreen(v) {
        window.__asyncExitCalls.push(Boolean(v));
        setTimeout(() => document.documentElement.classList.toggle('desktop-fullscreen', Boolean(v)), v ? 10 : 60);
      },
    };
  });
  await d.keyboard.press('F11');
  await d.keyboard.press('Shift+F');
  await waitStep(d, () => window.__asyncExitCalls.length >= 3 && document.documentElement.classList.contains('desktop-fullscreen') && document.documentElement.classList.contains('reader-full'), 'delayed desktop exit after F11 -> Shift+F starting fullscreen');
  equal(await d.evaluate(() => ({
    firstTwo: window.__asyncExitCalls.slice(0, 2),
    deskFull: document.documentElement.classList.contains('desktop-fullscreen'),
    readerFull: document.documentElement.classList.contains('reader-full'),
  })), { firstTwo: [false, true], deskFull: true, readerFull: true }, 'starting fullscreen, F11 then Shift+F sends false then true and restores fullscreen after delayed leave-full-screen');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === true, null, 'reader.full stays true after delayed desktop exit/re-enter');
  // Exit desktop fullscreen cleanly before View-menu completion-signal checks.
  await d.keyboard.press('Escape');
  await waitStep(d, () => !document.documentElement.classList.contains('desktop-fullscreen') && !document.documentElement.classList.contains('reader-full'), 'clean exit after delayed desktop exit/re-enter');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === false, null, 'reader.full reset to false');

  // View-menu fullscreen toggle within 4s after a suppressed rapid F11 -> Shift+F works in BOTH directions via alexandria:fullscreen-settled.
  await d.evaluate(() => {
    window.__suppressedCalls = [];
    window.alexandriaDesktop = {
      async setFullScreen(v) {
        window.__suppressedCalls.push(Boolean(v));
        return { fullScreen: document.documentElement.classList.contains('desktop-fullscreen'), settled: false };
      },
    };
  });
  // Direction 1: starting windowed -> F11 then Shift+F suppressed by main -> settled(false) without class change -> View -> Full Screen immediately adopts fullscreen.
  await d.keyboard.press('F11');
  await d.keyboard.press('Shift+F');
  await waitStep(d, () => window.__suppressedCalls.length >= 2, 'suppressed windowed rapid toggle sent');
  await d.evaluate(() => {
    window.dispatchEvent(new CustomEvent('alexandria:fullscreen-settled', { detail: { active: false } }));
  });
  await d.evaluate(() => {
    document.documentElement.classList.toggle('desktop-fullscreen', true);
    window.dispatchEvent(new CustomEvent('alexandria:fullscreen-settled', { detail: { active: true } }));
  });
  await waitStep(d, () => document.documentElement.classList.contains('reader-full') && document.documentElement.classList.contains('desktop-fullscreen'), 'View Full Screen adopted right after suppressed windowed toggle');
  equal(await d.evaluate(() => window.__suppressedCalls.length), 2, 'View Full Screen was not rejected as stale transition');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === true, null, 'reader.full saved true after immediate View Full Screen');

  // Direction 2: starting fullscreen -> F11 then Shift+F suppressed by main -> settled(true) without class change -> View -> Leave Full Screen immediately leaves fullscreen.
  await d.keyboard.press('F11');
  await d.keyboard.press('Shift+F');
  await waitStep(d, () => window.__suppressedCalls.length >= 4, 'suppressed fullscreen rapid toggle sent');
  await d.evaluate(() => {
    window.dispatchEvent(new CustomEvent('alexandria:fullscreen-settled', { detail: { active: true } }));
  });
  await d.evaluate(() => {
    document.documentElement.classList.toggle('desktop-fullscreen', false);
    window.dispatchEvent(new CustomEvent('alexandria:fullscreen-settled', { detail: { active: false } }));
  });
  await waitStep(d, () => !document.documentElement.classList.contains('reader-full') && !document.documentElement.classList.contains('desktop-fullscreen'), 'View Leave Full Screen adopted right after suppressed fullscreen toggle');
  equal(await d.evaluate(() => window.__suppressedCalls.length), 4, 'View Leave Full Screen was not rejected as stale transition');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === false, null, 'reader.full saved false after immediate View Leave Full Screen');

  // Fullscreen on a child element (e.g. an embedded film in Notes) is never exited by the Reader fullscreen listener.
  const filmKept = await d.evaluate(async () => {
    delete window.alexandriaDesktop;
    const film = document.createElement('div');
    film.className = 'md-film';
    document.body.append(film);
    let exited = 0;
    const origExit = document.exitFullscreen;
    document.exitFullscreen = () => { exited++; return Promise.resolve(); };
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => film });
    document.dispatchEvent(new Event('fullscreenchange'));
    await new Promise((r) => setTimeout(r, 30));
    delete document.fullscreenElement;
    document.exitFullscreen = origExit;
    film.remove();
    return exited === 0;
  });
  ok(filmKept, 'Reader fullscreen listener leaves child-element (film) fullscreen untouched');

  // Browser fullscreen exit in Library while tab becomes hidden still clears reader.full once visible again.
  const hiddenExitCleared = await d.evaluate(async () => {
    let fsEl = null;
    let vis = 'visible';
    const origReq = document.documentElement.requestFullscreen;
    const origExit = document.exitFullscreen;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    document.documentElement.requestFullscreen = () => { fsEl = document.documentElement; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve(); };
    document.exitFullscreen = () => { fsEl = null; document.dispatchEvent(new Event('fullscreenchange')); return Promise.resolve(); };
    try {
      const btn = document.querySelector('.read-foot .foot-full');
      btn.click();
      await new Promise((r) => setTimeout(r, 40));
      location.hash = '#library';
      await new Promise((r) => setTimeout(r, 120));
      vis = 'hidden';
      fsEl = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      // Even after returning visible, the pending Library exit clears reader.full.
      vis = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      return true;
    } finally {
      delete document.fullscreenElement;
      delete document.visibilityState;
      document.documentElement.requestFullscreen = origReq;
      document.exitFullscreen = origExit;
    }
  });
  ok(hiddenExitCleared, 'simulated hidden Library fullscreen exit');
  await waitInPage(d, async () => (await (await fetch('/api/state')).json()).state?.['reader.full'] === false, null, 'Library fullscreen exit while tab is hidden clears reader.full upon returning visible');
  await d.close();
});

await check('fore-edge page stacks reflect book progress and onFocus reveals off-sheet focus', async () => {
  const p = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const stacks = () => p.evaluate(() => {
    const l = document.querySelector('.leaf-stack.left');
    const r = document.querySelector('.leaf-stack.right');
    return { l: l.hidden ? 0 : l.getBoundingClientRect().width, r: r.hidden ? 0 : r.getBoundingClientRect().width };
  });
  const start = await stacks();
  ok(start.l <= 2 && start.r >= 10, `at book start: left stack thin (${start.l}), right stack thick (${start.r})`);

  const lastId = await p.evaluate(() => AX.state.page.flow.order.at(-1));
  await p.evaluate((id) => AX.state.page.flow.go(id), lastId);
  await p.waitForFunction((id) => AX.state.page.flow.active?.id === id, lastId);
  await p.keyboard.press('End');
  await p.waitForTimeout(100);
  const end = await stacks();
  ok(end.l >= 10 && end.r <= 2, `at book end: left stack thick (${end.l}), right stack thin (${end.r})`);

  // Focus on an off-sheet element opens its sheet.
  await p.evaluate(() => AX.state.page.flow.go('t-moby-dick-42'));
  await p.waitForFunction(() => AX.state.page.flow.active?.id === 't-moby-dick-42');
  const moved = await p.evaluate(async () => {
    const f = AX.state.page.flow, P = f.active;
    const far = [...P.col.querySelectorAll('.blk')].find((el) => !P.seen(el));
    if (!far) return false;
    far.tabIndex = -1;
    far.focus({ preventScroll: true });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return P.seen(far);
  });
  ok(moved, 'focusing an out-of-sight block opens its sheet');
});

await check('trackpad two-finger swipe with small deltas and inertial momentum turns exactly one spread', async () => {
  const p = await t.page('#reader/t-moby-dick-42', { w: 1440, h: 900, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  const sheet = () => p.evaluate(() => AX.state.page.flow.place().sheet);
  const start = await sheet();

  // 1. After resting > 500ms, a gentle small-delta horizontal swipe accumulates and turns once.
  await p.waitForTimeout(500);
  await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dx of [6, 10, 14, 18, 12]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  equal(await sheet(), start + 1, 'gentle small-delta two-finger swipe turns one spread');

  // 2. A brisk swipe with ~700ms decaying macOS inertial momentum turns only once (not 2-4 spreads).
  await p.waitForTimeout(200);
  await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    const tail = [18, 42, 54, 48, 40, 34, 28, 24, 20, 17, 14, 12, 10, 9, 8, 7, 6, 5, 4, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    for (const dx of tail) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 18));
    }
  });
  equal(await sheet(), start + 2, 'brisk swipe with long momentum tail turns exactly one spread');

  // 3. Immediate reverse swipe turns back once without waiting for momentum to finish.
  await p.evaluate(async () => {
    const sc = document.querySelector('.page-run');
    for (const dx of [-20, -36, -24, -12, -6]) {
      sc.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 16));
    }
  });
  equal(await sheet(), start + 1, 'reverse two-finger swipe turns back one spread');

  // 4. Scrolling inside #rail-here (left bar drawer) does not turn the book.
  const atBeforeRail = await sheet();
  await p.evaluate(() => {
    const here = document.getElementById('rail-here');
    if (here) here.dispatchEvent(new WheelEvent('wheel', { deltaY: 160, bubbles: true, cancelable: true }));
  });
  equal(await sheet(), atBeforeRail, 'wheel over #rail-here does not turn the book');
});

await t.finish();
