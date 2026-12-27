// Next chapter beginning on the empty right page when a chapter ends on a left page:
// 1. Opening page of every chapter omits its folio number (left, right, and single-page).
// 2. Right page is a real live page of the next chapter: selection, mark, note, look up, find, footnotes all save to the next chapter.
// 3. Place stays on the left page until turning on; reading time covers both pages (each to its own chapter).
// 4. Turning back from page 2 returns to the exact same shared spread — also after reload/reopen, Contents jump, resize, and font size change.
// 5. No waiting / no pop-in: if the next chapter is not loaded yet, the right page stays empty and never jumps in while reading.
// 6. RTL books mirror the shared spread (next chapter opens on the left page).
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, keepsNothing } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

function makeBook(dir, id, title, chapters, lang = 'en', dirAttr = 'ltr') {
  const textDir = path.join(dir, 'books', id, 'text');
  fs.mkdirSync(textDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'books', id, 'meta.json'), JSON.stringify({ id, title, author: 'Test Author', lang, dir: dirAttr }));
  chapters.forEach((ch, idx) => {
    const fname = `${String(idx + 1).padStart(3, '0')}.json`;
    fs.writeFileSync(path.join(textDir, fname), JSON.stringify({ id: ch.id, workId: id, n: idx + 1, title: ch.title, label: ch.label || `Chapter ${idx + 1}`, lang, dir: dirAttr, blocks: ch.blocks, footnotes: ch.footnotes || [] }));
  });
}

const notesFile = path.join(t.dir, 'notes', 'w-recto-en.jsonl');
const savedNotes = () => {
  let raw = '';
  try { raw = fs.readFileSync(notesFile, 'utf8'); } catch { return []; }
  return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l));
};
const until = async (fn, what) => {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('never: ' + what);
};
const enPara = 'The steady lantern swung above the chart table while the helmsman watched the silver line of the horizon brighten along the eastern shoals, counting each measured watch until the morning breeze arrived. ';
const arShort = 'كان البحر هادئا تحت ضوء القمر الساطع بينما أبحرت السفينة بثبات نحو الأفق.';
const arPara = 'كان البحر هادئا تحت ضوء القمر الساطع بينما أبحرت السفينة بثبات نحو الأفق البعيد، يحمل البحارة أملهم في بلوغ الميناء قبل طلوع الفجر الجديد على الساحل الهادئ. ';

// Three English chapters: Ch 1 has 1 page (odd -> ends on left!), Ch 2 has ~3 pages (with a footnote on block 1!), Ch 3 has ~2 pages.
makeBook(t.dir, 'w-recto-en', 'The Shared Spread', [
  {
    id: 't-recto-en-1', title: 'First Landing',
    blocks: [{ id: 't-recto-en-1:1', n: 1, kind: 'p', text: 'Opening chapter ends cleanly on the left leaf.' }],
  },
  {
    id: 't-recto-en-2', title: 'Second Harbor',
    blocks: Array.from({ length: 14 }, (_, i) => ({
      id: `t-recto-en-2:${i + 1}`, n: i + 1, kind: 'p',
      text: (i === 0 ? 'UniqueHarborWord begins the second chapter on the facing leaf. ' : `Second chapter paragraph ${i + 1}. `) + enPara.repeat(2),
      ...(i === 0 ? { refs: [{ at: 18, id: 'fn-harbor-1', mark: '1' }] } : {}),
    })),
    footnotes: [{ id: 'fn-harbor-1', mark: '1', block: 't-recto-en-2:1', paragraphs: ['Harbor footnote saved on chapter two.'] }],
  },
  {
    id: 't-recto-en-3', title: 'Third Crossing',
    blocks: Array.from({ length: 8 }, (_, i) => ({ id: `t-recto-en-3:${i + 1}`, n: i + 1, kind: 'p', text: `Third chapter paragraph ${i + 1}. ` + enPara })),
  },
]);

// Two RTL Arabic chapters: Ch 1 has a short title and 1 short sentence (guaranteed 1 page -> ends on right page -> Ch 2 opens on LEFT page!).
makeBook(t.dir, 'w-recto-ar', 'نور', [
  {
    id: 't-recto-ar-1', title: 'الأول', label: '١',
    blocks: [{ id: 't-recto-ar-1:1', n: 1, kind: 'p', text: arShort }],
  },
  {
    id: 't-recto-ar-2', title: 'الثاني', label: '٢',
    blocks: Array.from({ length: 10 }, (_, i) => ({ id: `t-recto-ar-2:${i + 1}`, n: i + 1, kind: 'p', text: arPara.repeat(2) })),
  },
], 'ar', 'rtl');

await t.restart();

await check('opening pages omit folio numbers, next chapter opens live on the right page, and interactions save to the next chapter', async () => {
  const p = await t.page('#reader/t-recto-en-1', { w: 1920, h: 1080, init: keepsNothing });
  await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);

  // Wait until Ch 2 is preloaded and confirm Ch 1 is a 1-page (odd) chapter ending on the left.
  await p.waitForFunction(() => Boolean(AX.state.page.flow.pageOf('t-recto-en-2')));
  const ch1Info = await p.evaluate(() => ({ pages: AX.state.page.pages, endsLeft: AX.state.page.endsLeft }));
  equal(ch1Info, { pages: 1, endsLeft: true }, 'chapter 1 fits on 1 page and ends on the left');
  // Re-enter Ch 1 now that Ch 2 is cached (while staying on the same spread never pops in a late-arriving chapter).
  await p.evaluate(() => AX.state.page.flow.go('t-recto-en-1'));
  await p.waitForSelector('.book.turned.recto-pair[data-text="t-recto-en-2"]');

  // 1. Opening pages have NO folio numbers (both Ch 1 p.1 on left AND Ch 2 p.1 on right are page 1!).
  const startState = await p.evaluate(() => {
    const f = AX.state.page.flow;
    const pCol = f.active.col.getBoundingClientRect();
    const qCol = f.paired.col.getBoundingClientRect();
    return {
      activeId: f.active.id,
      pairedId: f.paired.id,
      placeId: f.place().textId,
      folios: [document.querySelector('.leaf-folio.left')?.textContent, document.querySelector('.leaf-folio.right')?.textContent],
      leftX: Math.round(pCol.left),
      rightX: Math.round(qCol.left),
    };
  });
  equal(startState.activeId, 't-recto-en-1', 'left page chapter stays active');
  equal(startState.placeId, 't-recto-en-1', 'where-you-stopped stays on left page chapter until turning on');
  equal(startState.pairedId, 't-recto-en-2', 'next chapter is mounted live on the right page');
  ok(startState.rightX > 960 || startState.rightX > startState.leftX + 400, `right page sits across the fold (left=${startState.leftX}, right=${startState.rightX})`);
  equal(startState.folios, ['', ''], 'neither chapter-opening page displays a folio number');

  // 2. Real interactions on the right page: highlight (M), footnote click, Find (F), and Note (N) all work and save to Ch 2!
  await p.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const blk = document.querySelector('.book.recto-pair [data-block="t-recto-en-2:1"]');
    const r = rangeOf(blk, 0, 16); // "UniqueHarborWord"
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await p.keyboard.press('m');
  await p.waitForSelector('.book.recto-pair [data-block="t-recto-en-2:1"] mark.hl');
  await until(() => savedNotes().some((a) => a.textId === 't-recto-en-2'), 'highlight persisted to next chapter');
  const savedMarks = {
    ch1: savedNotes().filter((a) => a.textId === 't-recto-en-1').length,
    ch2: savedNotes().filter((a) => a.textId === 't-recto-en-2').length,
  };
  equal(savedMarks, { ch1: 0, ch2: 1 }, 'highlight on the right page saves to the next chapter, not the left chapter');

  // Note on the right page saves to Ch 2.
  await p.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const blk = document.querySelector('.book.recto-pair [data-block="t-recto-en-2:1"]');
    const r = rangeOf(blk, 25, 42);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await p.keyboard.press('n');
  await p.waitForSelector('.book.recto-pair .note .nt');
  await p.keyboard.type('Harbor note');
  await p.keyboard.press('Escape');
  await until(() => savedNotes().some((a) => a.textId === 't-recto-en-2' && a.note === 'Harbor note'), 'note persisted to next chapter');

  // Footnote link on the right page opens Ch 2's footnote.
  await p.locator('.book.recto-pair .fnref').first().click();
  ok(await p.locator('.book.recto-pair .fnote.flash').count() === 1, 'footnote link on the right page flashes Ch 2 footnote');

  // Find in the book highlights matches on the right page too.
  await p.keyboard.press('f');
  await p.waitForSelector('.page-panel:not([hidden]) .pp-find');
  await p.keyboard.type('UniqueHarborWord');
  await p.waitForFunction(() => CSS.highlights.get('page-found')?.size > 0);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.page-panel', { state: 'hidden' });

  // inSight reports BOTH chapters on the shared spread for reading time.
  const sightParts = await p.evaluate(async () => {
    const { inSight } = await import('/ui/reader/in-sight.js');
    const f = AX.state.page.flow;
    return inSight(f, f.active.col.getBoundingClientRect());
  });
  ok(sightParts?.chapter === 't-recto-en-1' && sightParts?.also?.chapter === 't-recto-en-2' && sightParts.to > sightParts.from && sightParts.also.to > sightParts.also.from,
    `reading time sees words of both chapters on shared spread (${JSON.stringify(sightParts)})`);
});

await check('turning forward continues at page 2, and turning back returns to the exact same spread across reload, Contents, resize, and font size', async () => {
  const p = await t.page('#reader/t-recto-en-1', { w: 1920, h: 1080 });
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => Boolean(AX.state.page.flow.pageOf('t-recto-en-2')));
  await p.evaluate(() => AX.state.page.flow.go('t-recto-en-1'));
  await p.waitForSelector('.book.turned.recto-pair[data-text="t-recto-en-2"]');

  const sharedSpreadState = () => p.evaluate(() => {
    const f = AX.state.page.flow;
    const ids = [f.active?.id, f.paired?.id].filter(Boolean).sort();
    return {
      ids,
      activeId: f.active?.id,
      pairedId: f.paired?.id || null,
      pairSide: f.pairSide || null,
      folios: [document.querySelector('.leaf-folio.left')?.textContent, document.querySelector('.leaf-folio.right')?.textContent],
    };
  });

  // Turn forward from [Ch1 p.1 | Ch2 p.1] -> lands on [Ch2 p.2 | Ch2 p.3] with folios ['2', '3']!
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => AX.state.page.flow.active?.id === 't-recto-en-2' && !AX.state.page.flow.paired);
  const onPage2 = await p.evaluate(() => ({
    id: AX.state.page.flow.active.id,
    rectoStart: AX.state.page.flow.active.rectoStart,
    folios: [document.querySelector('.leaf-folio.left')?.textContent, document.querySelector('.leaf-folio.right')?.textContent],
    block: AX.state.page.flow.place().block,
  }));
  equal(onPage2.id, 't-recto-en-2', 'turned onto Ch 2');
  equal(onPage2.rectoStart, true, 'Ch 2 knows it began on the right page');
  equal(onPage2.folios, ['2', '3'], 'folios on next spread are 2 and 3');
  ok(onPage2.block && onPage2.block !== 't-recto-en-2:1', `started at Ch 2 page 2, not repeating page 1 (${onPage2.block})`);

  // Turn back from page 2 -> lands on exact shared spread [Ch1 last | Ch2 p.1]!
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => Boolean(AX.state.page.flow.paired));
  equal((await sharedSpreadState()).ids, ['t-recto-en-1', 't-recto-en-2'], 'turning back from page 2 returns to the exact shared spread');

  // Forward back to page 2, wait for saved place to flush, then reload (simulating closing & reopening app on page 2).
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => AX.state.page.flow.active?.id === 't-recto-en-2' && !AX.state.page.flow.paired);
  await p.waitForFunction(() => location.hash === '#reader/t-recto-en-2' && AX.store.get('place.w-recto-en')?.textId === 't-recto-en-2');
  await p.reload();
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => AX.state.page.flow.active?.id === 't-recto-en-2');
  const afterReload = await p.evaluate(() => ({
    id: AX.state.page.flow.active.id,
    rectoStart: Boolean(AX.state.page.flow.active.rectoStart),
    sheet: AX.state.page.flow.place().sheet,
    paired: AX.state.page.flow.paired?.id || null,
  }));
  equal({ id: afterReload.id, rectoStart: afterReload.rectoStart, sheet: afterReload.sheet }, { id: 't-recto-en-2', rectoStart: true, sheet: 2 }, `reload restored Ch 2 page 2 (${JSON.stringify(afterReload)})`);
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => Boolean(AX.state.page.flow.paired));
  equal((await sharedSpreadState()).ids, ['t-recto-en-1', 't-recto-en-2'], 'after reload on page 2, turning back returns to the exact shared spread');

  // Jump to Ch 2 from Contents -> opens on the shared spread [Ch1 last | Ch2 p.1] -> Right goes to [2, 3] -> Left returns to [Ch1 last | Ch2 p.1]!
  await p.evaluate(() => AX.state.page.flow.go('t-recto-en-2'));
  await p.waitForFunction(() => AX.state.page.flow.active?.id === 't-recto-en-2' && AX.state.page.flow.paired?.id === 't-recto-en-1');
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !AX.state.page.flow.paired && document.querySelector('.leaf-folio.left')?.textContent === '2');

  // Resize window and change font size while on page 2 -> turning back STILL leads cleanly to the shared spread!
  await p.setViewportSize({ width: 1680, height: 960 });
  await p.waitForTimeout(150);
  await p.keyboard.press('ArrowLeft');
  await p.waitForFunction(() => Boolean(AX.state.page.flow.paired));
  equal((await sharedSpreadState()).ids, ['t-recto-en-1', 't-recto-en-2'], 'after window resize, turning back returns to the shared spread');
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => AX.state.page.flow.active?.id === 't-recto-en-2' && !AX.state.page.flow.paired);
  await p.evaluate(() => AX.state.page.flow.setType({ size: 22, ownSize: true }));
  await p.waitForTimeout(120);
  await p.keyboard.press('ArrowLeft');
  await p.waitForTimeout(120);
  const afterFontBack = await p.evaluate(() => ({
    rectoStart: Boolean(AX.state.page.flow.active.rectoStart),
    pairedId: AX.state.page.flow.paired?.id || null,
  }));
  equal(afterFontBack.pairedId, afterFontBack.rectoStart ? 't-recto-en-1' : null, 'after font size change, turning back matches current chapter ending parity');
  await p.evaluate(() => AX.state.page.flow.setType({ size: 20, ownSize: false }));
});

await check('if next chapter is not loaded yet, the right page stays empty and does not jump in while reading', async () => {
  // Open another book first so we can intercept t-recto-en-2 before opening t-recto-en-1.
  const p = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080, init: keepsNothing });
  let releaseCh2;
  const held = new Promise((r) => { releaseCh2 = r; });
  await p.route('**/api/texts/t-recto-en-2', async (route) => {
    await held;
    await route.continue();
  });
  await p.evaluate(() => { location.hash = '#reader/t-recto-en-1'; });
  await p.waitForSelector('.book[data-text="t-recto-en-1"]');
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  equal(await p.locator('.book.recto-pair').count(), 0, 'right page stays empty while next chapter is still loading');
  releaseCh2();
  await p.waitForTimeout(350);
  equal(await p.locator('.book.recto-pair').count(), 0, 'next chapter does not jump into the open spread while the reader is already reading it');
});

await check('RTL books mirror the shared spread (next chapter opens on the left page)', async () => {
  const p = await t.page('#reader/t-recto-ar-1', { w: 1920, h: 1080, init: keepsNothing });
  if (!await p.evaluate(() => AX.state.page.flow.type.turned)) await p.click('.read-foot button:text-is("Pages")');
  await p.waitForSelector('.book.turned.spread');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForFunction(() => Boolean(AX.state.page.flow.pageOf('t-recto-ar-2')));
  await p.evaluate(() => AX.state.page.flow.go('t-recto-ar-1'));
  const arInfo = await p.evaluate(() => {
    const f = AX.state.page.flow, P = f.active, Q = f.pageOf('t-recto-ar-2');
    const cRect = P.col.getBoundingClientRect();
    const kids = [...P.col.children].map((el) => ({ cls: el.className, rects: [...el.getClientRects()].map((r) => ({ l: Math.round(r.left - cRect.left), r: Math.round(r.right - cRect.left), h: Math.round(r.height) })) }));
    return { pages: P.pages, endsLeft: P.endsLeft, rtl: f.rtl, pDir: P.own.dir, qDir: Q?.own.dir, sheets: P.sheets, measure: Math.round(f.geo.measure), fold: Math.round(f.geo.fold), kids };
  });
  equal({ pages: arInfo.pages, endsLeft: arInfo.endsLeft, rtl: arInfo.rtl }, { pages: 1, endsLeft: true, rtl: true }, `RTL ch 1 is 1-page odd chapter (${JSON.stringify(arInfo)})`);
  await p.waitForSelector('.book.turned.recto-pair[data-text="t-recto-ar-2"]');
  const rtlGeom = await p.evaluate(() => {
    const f = AX.state.page.flow;
    const pCol = f.active.col.getBoundingClientRect();
    const qCol = f.paired.col.getBoundingClientRect();
    return {
      rtl: f.rtl,
      pairedId: f.paired.id,
      pairedLeft: Math.round(qCol.left),
      pairedRight: Math.round(qCol.right),
      mid: Math.round(pCol.left + pCol.width / 2),
    };
  });
  ok(rtlGeom.rtl && rtlGeom.pairedId === 't-recto-ar-2' && rtlGeom.pairedRight <= rtlGeom.mid + 2, `RTL next chapter opens on the LEFT page (${JSON.stringify(rtlGeom)})`);
});

await t.finish();
