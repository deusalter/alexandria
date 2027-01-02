// A mark on the opening words of a drop-capital paragraph must pass the initial by
// in every theme, day and night: no line, frame or band on or around the initial,
// and the first line's mark begins at the first letters beside it.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok } from './helpers/reader.mjs';

const THEMES = [
  'engine', 'fairsheet', 'glossa', 'habitus', 'legenda',
  'lucubration', 'mordant', 'proof', 'selvedge', 'tacet', 'zwischenraum',
];

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-open-marks');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-open-marks',
  title: 'Opening Marks',
  author: 'Test Author',
  lang: 'en',
}));

const multiText = 'When I wrote the following pages, or rather the bulk of them, I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, and earned my living by the labor of my hands only. I lived there two years and two months.';
const oneLetterText = 'I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, and earned my living by the labor of my hands only. I lived there two years and two months. At present I am a sojourner in civilized life again.';
const aposText = 'L’homme est né libre, et partout il est dans les fers. Tel se croit le maître des autres, qui ne laisse pas d’être plus esclave qu’eux. Comment ce changement s’est-il fait? Je l’ignore. Qu’est-ce qui peut le rendre légitime? Je crois pouvoir résoudre cette question.';

fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
  id: 't-multi', workId: 'w-open-marks', title: 'Economy', n: 1,
  blocks: [
    { kind: 'p', id: 't-multi:1', n: 1, text: multiText, em: [[0, 12]] },
    { kind: 'p', id: 't-multi:2', n: 2, text: 'Some people have inquired about my mode of life, which some would call impertinent, though they do not appear to me at all impertinent, but, considering the circumstances, very natural and pertinent.' },
  ],
}));
fs.writeFileSync(path.join(dir, 'text', '002.json'), JSON.stringify({
  id: 't-one', workId: 'w-open-marks', title: 'Solitude', n: 2,
  blocks: [
    { kind: 'p', id: 't-one:1', n: 1, text: oneLetterText },
  ],
}));
fs.writeFileSync(path.join(dir, 'text', '003.json'), JSON.stringify({
  id: 't-apos', workId: 'w-open-marks', title: 'Social', n: 3,
  blocks: [
    { kind: 'p', id: 't-apos:1', n: 1, text: aposText },
  ],
}));
await t.restart();

// Seed opening marks starting at offset 0 for all three chapters (different kinds + notes).
const postAnn = async (p, body) => p.evaluate(async (b) => {
  const r = await fetch('/api/annotations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  if (!r.ok) throw new Error('POST annotation failed: ' + r.status);
  return (await r.json()).annotation;
}, body);

const setupPage = await t.page('#reader/t-multi');
const mMulti = await postAnn(setupPage, {
  textId: 't-multi', block: 't-multi:1', start: 0, end: 32,
  quote: multiText.slice(0, 32), kind: 'note', note: 'Opening note on multi-letter word.',
});
const mOne = await postAnn(setupPage, {
  textId: 't-one', block: 't-one:1', start: 0, end: 27,
  quote: oneLetterText.slice(0, 27), kind: 'objection', note: 'Opening note on one-letter word.',
});
const mApos = await postAnn(setupPage, {
  textId: 't-apos', block: 't-apos:1', start: 0, end: 21,
  quote: aposText.slice(0, 21), kind: 'question', note: 'Opening note with apostrophe.',
});
await setupPage.context().close();

async function measureDrop(p, blockId, expectedMarkStart, expectedText) {
  return p.evaluate(([id, wantStart, wantText]) => {
    const el = document.querySelector(`p.drop[data-block="${id}"]`);
    if (!el) return { error: 'no p.drop found for ' + id };
    const marks = [...el.querySelectorAll('mark.hl')];
    if (!marks.length) return { error: 'no mark.hl in ' + id };
    const markText = marks.map((m) => m.textContent.replaceAll('\u00ad', '')).join('');
    // Initial letter box: the left drop-cap region from paragraph's first rect to the first letter beside it.
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('[data-x]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    const firstNode = walk.nextNode();
    const firstInMark = !!firstNode?.parentElement?.closest('mark.hl, mark.tx-mark');
    const pRect = el.getClientRects()[0];
    const line = parseFloat(getComputedStyle(el.closest('.book')).getPropertyValue('--line')) || 28;
    const initLines = Math.round(parseFloat(getComputedStyle(el, '::first-letter').initialLetter)) || 3;
    // First letter inside the first mark:
    const mRects = marks.flatMap((m) => [...m.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5));
    const firstMarkRect = mRects[0];
    // Find the drop-cap initial's right edge using the first character inside the first mark:
    // In a drop-cap paragraph, the drop cap sits at pRect.left and extends right by > 18px (at least ~0.8em).
    const initialBox = {
      left: pRect.left,
      top: pRect.top,
      right: firstMarkRect ? firstMarkRect.left : pRect.left,
      bottom: pRect.top + initLines * line,
    };
    const gapFromLeft = firstMarkRect ? firstMarkRect.left - pRect.left : 0;
    const overlapLeft = mRects.some((r) => r.top < initialBox.bottom - 2 && r.left < pRect.left + 8);
    // Check that firstMarkRect sits on the first line beside the initial (not dropped below or pushed left over the initial).
    const firstLineOk = firstMarkRect && firstMarkRect.top >= pRect.top - 4 && firstMarkRect.top < pRect.top + line * 1.5;
    // Also verify text preservation and <em> preservation on initial if applicable.
    const textPreserved = el._text === wantText;
    const domText = (() => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('[data-x]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      let s = ''; for (let n; (n = w.nextNode());) s += n.data;
      return s.replaceAll('\u00ad', '').replaceAll('\u00a0', ' ');
    })();
    return {
      firstInMark,
      markStartsWith: markText.slice(0, wantStart.length),
      wantStart,
      gapFromLeft: Math.round(gapFromLeft * 10) / 10,
      overlapLeft,
      firstLineOk,
      textPreserved,
      domMatchesText: domText === wantText,
      firstTag: firstNode?.parentElement?.tagName,
      emWrappedInitial: !!firstNode?.parentElement?.closest('em'),
    };
  }, [blockId, expectedMarkStart, expectedText]);
}

await t.runner.check('mark on opening words passes initial by in all 11 themes, day and night', async () => {
  const p = await t.page('#reader/t-multi', { w: 1280, h: 800 });
  for (const theme of THEMES) {
    for (const light of ['day', 'night']) {
      await p.evaluate(async ([th, lt]) => {
        window.AX.userSetTheme(th);
        window.AX.setLight(lt);
        await document.fonts.ready;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }, [theme, light]);
      const r = await measureDrop(p, 't-multi:1', 'hen I wrote', multiText);
      ok(!r.error, `${theme}/${light}: ${r.error}`);
      ok(!r.firstInMark, `${theme}/${light}: initial letter must not be inside <mark>`);
      equal(r.markStartsWith, 'hen I wrote', `${theme}/${light}: mark begins right beside initial`);
      ok(r.gapFromLeft > 15, `${theme}/${light}: mark starts right of initial (got ${r.gapFromLeft}px)`);
      ok(!r.overlapLeft, `${theme}/${light}: no mark rect covers drop-cap column`);
      ok(r.firstLineOk, `${theme}/${light}: first mark rect sits on line 1 beside initial`);
      ok(r.textPreserved && r.domMatchesText, `${theme}/${light}: paragraph text untouched`);
      ok(r.emWrappedInitial, `${theme}/${light}: nested <em> on initial preserved`);
    }
  }
});

await t.runner.check('one-letter opening word ("I lived") and apostrophe ("L’homme") skip initial cleanly', async () => {
  const p1 = await t.page('#reader/t-one', { w: 1280, h: 800, query: '?theme=proof&light=night' });
  const r1 = await measureDrop(p1, 't-one:1', 'lived alone', oneLetterText);
  ok(!r1.error, 't-one: ' + r1.error);
  ok(!r1.firstInMark, 'one-letter initial not inside <mark>');
  equal(r1.markStartsWith, 'lived alone', 'one-letter opening skips space so mark begins at "lived"');
  ok(r1.gapFromLeft > 10, 'mark starts right of "I" initial: ' + r1.gapFromLeft);
  ok(!r1.overlapLeft, 'no mark rect overlaps "I" initial');
  ok(r1.textPreserved && r1.domMatchesText, 't-one text preserved');

  const p2 = await t.page('#reader/t-apos', { w: 1280, h: 800, query: '?theme=legenda&light=night' });
  const r2 = await measureDrop(p2, 't-apos:1', 'homme est', aposText);
  ok(!r2.error, 't-apos: ' + r2.error);
  ok(!r2.firstInMark, 'apostrophe initial not inside <mark>');
  equal(r2.markStartsWith, 'homme est', 'apostrophe opening starts mark at "homme"');
  ok(r2.gapFromLeft > 15, 'mark starts right of "L’" initial: ' + r2.gapFromLeft);
  ok(!r2.overlapLeft, 'no mark rect overlaps "L’" initial');
  ok(r2.textPreserved && r2.domMatchesText, 't-apos text preserved');
});

await t.runner.check('live mark creation and removal on opening words keeps initial clear and preserves stored offset 0', async () => {
  // Remove seeded mark on t-one, then recreate it live through the Reader UI.
  const p = await t.page('#reader/t-one', { w: 1280, h: 800, query: '?theme=mordant&light=day' });
  await p.evaluate(async (id) => {
    await fetch('/api/annotations/' + encodeURIComponent(id), { method: 'DELETE' });
  }, mOne.id);
  await p.reload();
  await p.waitForSelector('p.drop[data-block="t-one:1"]');
  await p.evaluate(() => document.fonts.ready);
  equal(await p.locator('p.drop[data-block="t-one:1"] mark.hl').count(), 0, 'starts unmarked');

  // Select opening words from offset 0 and press M to mark live (exercises replaceBlock path).
  await p.evaluate(async () => {
    const { rangeOf } = await import('/ui/reader/offsets.js');
    const el = document.querySelector('p.drop[data-block="t-one:1"]');
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(rangeOf(el, 0, 27));
  });
  await p.keyboard.press('m');
  await p.waitForSelector('p.drop[data-block="t-one:1"] mark.hl[data-a]:not([data-a^="draft-"])');

  const r = await measureDrop(p, 't-one:1', 'lived alone', oneLetterText);
  ok(!r.error, 'live mark: ' + r.error);
  ok(!r.firstInMark, 'live mark leaves initial outside <mark>');
  equal(r.markStartsWith, 'lived alone', 'live mark starts at "lived"');
  ok(!r.overlapLeft, 'live mark does not cover initial');

  // Reload and verify the stored annotation on disk still starts at 0 with full original quote.
  await p.reload();
  await p.waitForSelector('p.drop[data-block="t-one:1"] mark.hl');
  const stored = await p.evaluate(() => (window.ALEXANDRIA.annotations || []).filter((a) => a.textId === 't-one'));
  equal(stored.length, 1, 'one annotation stored');
  equal(stored[0].start, 0, 'stored start stays 0');
  equal(stored[0].quote, oneLetterText.slice(0, 27), 'stored quote keeps initial letter');
});

await t.finish();
