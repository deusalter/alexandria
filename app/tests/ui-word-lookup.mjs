// A word looked up in the Reader: in the shared floating leaf right at the word itself (under or above it, on its page,
// never covering it), compact first with pronunciation, kind, sense, and one more line, and More opening the whole entry
// with Elsewhere in the same leaf.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select, ensurePages } from './helpers/reader.mjs';

const t = await openReader(['w-moby-dick']);
const { check } = t.runner;

const book = (id, language, text, year = null) => {
  const at = path.join(t.dir, 'books', id), textId = `t-${id.slice(2)}-1`;
  fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id, title: id.slice(2), author: 'Clara Fenwick', language, ...(year != null ? { year } : {}) }));
  fs.writeFileSync(path.join(at, 'text', '001.json'), JSON.stringify({ id: textId, workId: id, title: 'One', blocks: [{ id: `${textId}:1`, kind: 'p', text }], footnotes: [] }));
};
book('w-latin', 'Latin', 'Arma virumque cano, Troiae qui primus ab oris.');
book('w-german', 'German', 'Er war zu einem ungeheueren Ungeziefer verwandelt.');
book('w-brewer', 'English', 'Of hops and yeast, and of insular zymurgy in all its parts.');
book('w-old', 'English', 'Thou belongest to that hopeless, sallow tribe; he carried the victual o’er the sea off lone Fanning’s Island with just-open’d eyes, fain to prevent harm and calm his spleen without let or hindrance; Sebright expressly experimentised; I do not propose to write an ode.', 1851);
fs.mkdirSync(path.join(t.dir, 'dictionaries', 'la'), { recursive: true });
fs.writeFileSync(path.join(t.dir, 'dictionaries', 'la', 'small.tsv'), 'uir\ta man, a husband\n');

const leaf = '.word-leaf:not([hidden])';
const heads = (p) => p.locator(`${leaf} .lw-head`).allTextContents();
const focused = (p) => p.evaluate(() => document.activeElement?.className || '');
const lookUp = async (p, block, word) => {
  await select(p, block, word);
  const btn = p.locator('.selbar button:text-is("Look up")');
  if (!await btn.isVisible()) await p.click('.selbar .sel-more');
  await btn.click();
  await p.waitForSelector(`${leaf} .lw-entry, ${leaf} .lw-none`);
};

try {
  await check('one word puts Look up first in the bar (then Explain, Mark, Note, Ask), multi-word keeps its order, and the more button has a name for pointer and screen readers', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await select(p, 't-moby-dick-1:2', 'insular');
    await p.waitForSelector('.selbar:not([hidden])');
    const oneRow = await p.locator('.selbar > button:not(.sel-more):visible').allTextContents();
    equal(oneRow, ['Look up', 'Explain', 'Mark', 'Note', 'Ask'], 'one-word first row order');
    const more = p.locator('.selbar .sel-more');
    equal(await more.getAttribute('title'), 'More actions', 'more title');
    equal(await more.getAttribute('aria-label'), 'More actions', 'more aria-label');
    equal(await more.getAttribute('aria-expanded'), 'false', 'more collapsed');
    await more.click();
    equal(await more.getAttribute('aria-expanded'), 'true', 'more expanded');
    equal(await more.getAttribute('aria-label'), 'Back', 'expanded aria-label');
    // names.js lends the title attribute while the pointer rests over the button and returns it on pointer leave.
    await p.mouse.move(0, 0);
    equal(await more.getAttribute('title'), 'Back', 'expanded title');
    const rest = await p.locator('.selbar .sel-rest button:visible').allTextContents();
    ok(rest.includes('Copy'), 'Copy is still reachable under More: ' + rest.join(', '));
    await p.keyboard.press('Escape');
    equal(await more.getAttribute('aria-expanded'), 'false', 'Escape returns to first row');
    await p.keyboard.press('Escape');

    // More than one word keeps the original order with Look up under More.
    await select(p, 't-moby-dick-1:2', 'insular city');
    await p.waitForSelector('.selbar:not([hidden])');
    const multiRow = await p.locator('.selbar > button:not(.sel-more):visible').allTextContents();
    equal(multiRow, ['Mark', 'Note', 'Explain', 'Ask', 'Copy'], 'multi-word first row order unchanged');
    await p.click('.selbar .sel-more');
    const multiRest = await p.locator('.selbar .sel-rest button:visible').allTextContents();
    ok(multiRest.includes('Look up'), 'Look up stays under More for short phrases: ' + multiRest.join(', '));
    await p.keyboard.press('Escape');
  });

  await check('a selected word opens compactly at the word (head once, short source), More expands with Elsewhere, and Escape gives the page back', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await lookUp(p, 't-moby-dick-1:2', 'insular');
    // Head shows the word + pronunciation ONCE (not duplicated in an input and an h3).
    equal(await p.locator(`${leaf} .lw-head`).count(), 1, 'word stands once in the head');
    ok((await heads(p))[0].startsWith('insular'), (await heads(p)).join());
    equal(await p.locator(`${leaf} .lw-src`).textContent(), 'WordNet', 'short source in compact leaf');
    equal(await p.locator(`${leaf} .lw-elsewhere`).count(), 0, 'Elsewhere waits behind More');
    ok((await focused(p)).includes('lw-list'), 'the keyboard is at the meanings: ' + await focused(p));

    // Expanding with More opens the full entry with full source name and Elsewhere in the same leaf.
    // On Chapter 1, Elsewhere shows other books (free) and NEVER spoils later chapters (Chapter 7 / Chapter 58).
    await p.click(`${leaf} .lw-more`);
    await p.waitForSelector(`${leaf} .lw-elsewhere`);
    ok((await p.locator(`${leaf} .lw-src`).first().textContent()).startsWith('Open English WordNet'), 'full source is named when expanded');
    const whereCh1 = await p.locator(`${leaf} .lw-where`).allTextContents();
    ok(whereCh1.some((w) => w.includes('brewer')), 'another book is listed: ' + JSON.stringify(whereCh1));
    equal(whereCh1.some((w) => /Chapter (7|58)\b/.test(w)), false, 'later chapters of the same book are never spoiled: ' + JSON.stringify(whereCh1));

    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0);
    ok(await p.evaluate(() => !!document.activeElement.closest('.column')), 'and back at the page: ' + await focused(p));

    // Once the reader reaches Chapter 58, earlier chapters (Chapter 1 / Chapter 7) ARE listed in Elsewhere.
    await p.goto(`${t.base}/ui/index.html#reader/t-moby-dick-58`);
    await p.waitForSelector('.book .blk');
    const ch58Block = await p.evaluate(() => [...document.querySelectorAll('[data-block]')].find((el) => el._text?.includes('insular'))?.dataset.block);
    ok(ch58Block, 'found insular in Chapter 58');
    await lookUp(p, ch58Block, 'insular');
    await p.click(`${leaf} .lw-more`);
    await p.waitForSelector(`${leaf} .lw-elsewhere`);
    const whereCh58 = await p.locator(`${leaf} .lw-where`).allTextContents();
    ok(whereCh58.some((w) => /Chapter 1\b|Loomings/.test(w)), 'earlier chapter is listed once reached: ' + JSON.stringify(whereCh58));
    await p.keyboard.press('Escape');
  });

  await check('in facing pages it opens in a wide outer margin at 2560, on the facing page at 1920, never over the word, and can be dragged', async () => {
    const p = await t.page('#reader/t-moby-dick-1', { w: 2560, h: 1440, reduced: false });
    await p.evaluate(async () => {
      window.AX?.store?.set('type', { ...window.AX.store.get('type', {}), size: 20, ownSize: true, turned: true }, { immediate: true });
      await window.AX?.store?.settled?.();
    });
    await p.reload();
    await p.waitForSelector('.book.turned.spread .blk');
    await lookUp(p, 't-moby-dick-1:2', 'insular');

    const geom = await p.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector('[data-block="t-moby-dick-1:2"]');
      const s = blk._text.indexOf('insular');
      const wordRect = rangeOf(blk, s, s + 7).getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      await Promise.allSettled((el.getAnimations?.() || []).map((a) => a.finished));
      const leafRect = el.getBoundingClientRect();
      const col = document.querySelector('.book.turned .column').getBoundingClientRect();
      const mid = col.left + col.width / 2;
      const overlaps = !(leafRect.bottom <= wordRect.top || leafRect.top >= wordRect.bottom || leafRect.right <= wordRect.left || leafRect.left >= wordRect.right);
      const overlapsProse = !(leafRect.right <= col.left + 2 || leafRect.left >= col.right - 2 || leafRect.bottom <= col.top + 2 || leafRect.top >= col.bottom - 2);
      const cs = getComputedStyle(el);
      const shut = el.querySelector('.lf-close').getBoundingClientRect();
      const headEl = el.querySelector('.lw-head');
      const ipaEl = el.querySelector('.lw-ipa');
      const bodyFirst = el.querySelector('.lw-pos');
      const footFirst = el.querySelector('.lw-more');
      const headLeft = headEl.getBoundingClientRect().left;
      const bodyLeft = bodyFirst.getBoundingClientRect().left;
      const footLeft = footFirst.getBoundingClientRect().left + parseFloat(getComputedStyle(footFirst).paddingLeft);
      return {
        side: el.dataset.side,
        wordOnRight: wordRect.left > mid,
        leafOnRight: leafRect.left >= mid - 2,
        overlaps,
        overlapsProse,
        inViewport: leafRect.left >= 0 && leafRect.right <= innerWidth && leafRect.top >= 0 && leafRect.bottom <= innerHeight,
        dur: cs.transitionDuration,
        shutOk: shut.width >= 28 && shut.height >= 28,
        oneLeftEdge: Math.abs(headLeft - bodyLeft) <= 1 && Math.abs(headLeft - footLeft) <= 1,
        edges: { headLeft, bodyLeft, footLeft },
        fullInkHead: getComputedStyle(headEl).color === cs.color,
        quietIpa: getComputedStyle(ipaEl).color !== getComputedStyle(headEl).color,
        leafRect: { left: leafRect.left, top: leafRect.top, height: leafRect.height },
      };
    });
    ok(geom.wordOnRight, 'insular stands on the right page');
    ok(geom.leafOnRight, 'leaf stays on the right side and does not cross the spine fold');
    equal(geom.side, 'margin', 'with wide outer margin, word leaf stands in the outer margin off the prose');
    equal(geom.overlapsProse, false, 'word leaf covers zero prose when outer margin fits');
    equal(geom.overlaps, false, 'leaf never covers the chosen word');
    ok(geom.inViewport, 'leaf stays inside the viewport');
    ok(geom.dur.includes('0.16s'), 'soft ~160ms motion when motion is allowed: ' + geom.dur);
    ok(geom.shutOk, 'close button is visible and at least 28px');
    ok(geom.oneLeftEdge, 'one left edge for head, body, and foot: ' + JSON.stringify(geom.edges));
    ok(geom.fullInkHead, 'word in head uses full ink');
    ok(geom.quietIpa, 'pronunciation is quieter than the word');

    // Expanding More below the word keeps the top-left corner fixed and grows cleanly.
    await p.click(`${leaf} .lw-more`);
    await p.waitForSelector(`${leaf} .lw-elsewhere`);
    const expandedBelow = await p.locator(leaf).boundingBox();
    ok(Math.abs(expandedBelow.x - geom.leafRect.left) <= 1 && Math.abs(expandedBelow.y - geom.leafRect.top) <= 1, 'More keeps top-left corner where it is when below: ' + JSON.stringify({ before: geom.leafRect, after: expandedBelow }));
    ok(expandedBelow.height > geom.leafRect.height, 'More grows the leaf');
    await p.click(`${leaf} .lw-more`);

    // Drag the leaf by its head.
    const headBox = await p.locator(`${leaf} .lf-head`).boundingBox();
    await p.mouse.move(headBox.x + 20, headBox.y + headBox.height / 2);
    await p.mouse.down();
    await p.mouse.move(headBox.x - 100, headBox.y + headBox.height / 2 + 60, { steps: 5 });
    await p.mouse.up();
    const afterDrag = await p.locator(leaf).boundingBox();
    ok(Math.abs(afterDrag.x - geom.leafRect.left) > 40, 'leaf moved horizontally when dragged');
    await p.keyboard.press('Escape');

    // At 1920x1080 facing pages (outer margin < 340px), word leaf never squeezes into the narrow margin:
    // it stands at readable width (340-420px) on the facing page, clear of the word's page.
    await p.setViewportSize({ width: 1920, height: 1080 });
    await p.waitForSelector('.book.turned.spread');
    await lookUp(p, 't-moby-dick-1:2', 'insular');
    const at1920 = await p.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector('[data-block="t-moby-dick-1:2"]');
      const s = blk._text.indexOf('insular');
      const wordRect = rangeOf(blk, s, s + 7).getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      await Promise.allSettled((el.getAnimations?.() || []).map((a) => a.finished));
      const lr = el.getBoundingClientRect();
      const host = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const mid = host.left + host.width / 2;
      const wordOnRight = (wordRect.left + wordRect.right) / 2 > mid;
      const coversWordPage = wordOnRight ? lr.right > mid + 2 : lr.left < mid - 2;
      return { side: el.dataset.side, width: Math.round(lr.width), coversWordPage, narrow: el.classList.contains('is-narrow') };
    });
    ok(at1920.width >= 336 && at1920.width <= 424, '1920 facing word leaf uses readable 340-420px width: ' + JSON.stringify(at1920));
    equal(at1920.narrow, false, '1920 facing word leaf is never squeezed into narrow margin: ' + JSON.stringify(at1920));
    ok(['facing', 'clear'].includes(at1920.side), '1920 facing word leaf stands on facing page or free space: ' + JSON.stringify(at1920));
    equal(at1920.coversWordPage, false, '1920 facing word leaf never covers the page of the looked-up word: ' + JSON.stringify(at1920));
    ok(Math.abs(afterDrag.y - geom.leafRect.top) > 20, 'leaf moved vertically when dragged');

    // Close by ×, W, Alt+W, same word, press beside it; and verify instant appearance under reduced motion.
    await p.click(`${leaf} .lf-close`);
    equal(await p.locator(leaf).count(), 0);
    ok(await p.evaluate(() => !!document.activeElement.closest('.column')), '× returns focus to the page');

    // A word in the last line of the page opens above the word, and More grows upward without ever covering the word.
    const lastLine = await p.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book.turned .column').getBoundingClientRect();
      let best = null;
      for (const blk of document.querySelectorAll('.book.turned [data-block]')) {
        const text = blk._text || '';
        for (const m of text.matchAll(/\b([a-z]{5,})\b/g)) {
          if (text.indexOf(m[1]) !== m.index) continue;
          const r = rangeOf(blk, m.index, m.index + m[1].length).getBoundingClientRect();
          if (r.width && r.left >= col.left && r.right <= col.right && r.top >= col.top && r.bottom <= col.bottom) {
            if (!best || r.bottom > best.bottom) best = { block: blk.dataset.block, word: m[1], bottom: r.bottom };
          }
        }
      }
      return best;
    });
    ok(lastLine, 'found a word on the last line of the facing page');
    await lookUp(p, lastLine.block, lastLine.word);
    const checkOffWord = () => p.evaluate(async ({ block, word }) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${block}"]`);
      const s = blk._text.indexOf(word);
      const wr = rangeOf(blk, s, s + word.length).getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      await Promise.allSettled((el.getAnimations?.() || []).map((a) => a.finished));
      const lr = el.getBoundingClientRect();
      const overlaps = !(lr.bottom <= wr.top || lr.top >= wr.bottom || lr.right <= wr.left || lr.left >= wr.right);
      return {
        side: el.dataset.side,
        overlaps,
        inViewport: lr.top >= 0 && lr.bottom <= innerHeight && lr.left >= 0 && lr.right <= innerWidth,
        height: lr.height,
        top: lr.top,
        bottom: lr.bottom,
        wordTop: wr.top,
      };
    }, lastLine);
    const compactLast = await checkOffWord();
    ok(['margin', 'facing', 'clear', 'above'].includes(compactLast.side), 'last-line word opens leaf in margin, facing page, clear zone, or above: ' + compactLast.side);
    equal(compactLast.overlaps, false, 'compact leaf never covers the last-line word: ' + JSON.stringify(compactLast));
    ok(compactLast.inViewport, 'compact leaf stays in viewport');
    if (await p.locator(`${leaf} .lw-more`).count()) {
      await p.click(`${leaf} .lw-more`);
      await p.waitForFunction(() => document.querySelector('.word-leaf .lw-more')?.textContent === 'Less');
      const expandedLast = await checkOffWord();
      equal(expandedLast.overlaps, false, 'More never covers the last-line word: ' + JSON.stringify(expandedLast));
      ok(expandedLast.inViewport, 'expanded leaf stays in viewport');
    }
    // Pressing Ask in the word leaf closes the dictionary and opens Ask anchored at the looked-up word.
    await p.click(`${leaf} .lw-ask`);
    await p.waitForSelector('.dlg');   // with no agent there is no line to write in
    equal(await p.locator(leaf).count(), 0, 'Ask button closes the word leaf');
    ok(await p.locator('.asked').count() > 0, 'Ask opens anchored to the looked-up word');
    await p.keyboard.press('Escape');

    // On a narrow 1280x800 facing spread (outer margin < 190px), looking up a word opens on the
    // facing page so the page you are reading stays completely uncovered and the leaf is never crushed.
    const p1280 = await t.page('#reader/t-moby-dick-1', { w: 1280, h: 800 });
    if (!(await p1280.locator('.book.turned.spread').count())) await p1280.click('.read-foot button:text-is("Pages")');
    await p1280.waitForSelector('.book.turned.spread');
    const lowWord = await p1280.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book.turned .column').getBoundingClientRect();
      const foot = document.querySelector('.read-foot').getBoundingClientRect();
      let best = null;
      for (const blk of document.querySelectorAll('.book.turned [data-block]')) {
        const text = blk._text || '';
        for (const m of text.matchAll(/\b([a-z]{5,})\b/g)) {
          if (text.indexOf(m[1]) !== m.index) continue;
          const r = rangeOf(blk, m.index, m.index + m[1].length).getBoundingClientRect();
          const roomBelow = foot.top - 8 - (r.bottom + 10);
          if (r.width && r.left >= col.left && r.right <= col.right && roomBelow >= 80 && roomBelow <= 145) {
            best = { block: blk.dataset.block, word: m[1], top: r.top, roomBelow };
            break;
          }
        }
        if (best) break;
      }
      return best;
    });
    ok(lowWord, 'found a lower-page word with ~100px below it at 1280x800');
    await lookUp(p1280, lowWord.block, lowWord.word);
    const lowInfo = await p1280.evaluate(async ({ block, word }) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${block}"]`);
      const s = blk._text.indexOf(word);
      const wr = rangeOf(blk, s, s + word.length).getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      await Promise.allSettled((el.getAnimations?.() || []).map((a) => a.finished));
      const lr = el.getBoundingClientRect();
      const body = el.querySelector('.lf-body').getBoundingClientRect();
      const mid = document.querySelector('.reading-host.turning').getBoundingClientRect();
      const center = mid.left + mid.width / 2;
      const wordLeft = (wr.left + wr.right) / 2 < center;
      const onFacing = wordLeft ? lr.left >= center - 2 : lr.right <= center + 2;
      const overlaps = !(lr.bottom <= wr.top || lr.top >= wr.bottom || lr.right <= wr.left || lr.left >= wr.right);
      return { side: el.dataset.side, bodyH: body.height, onFacing, overlaps };
    }, lowWord);
    ok(['facing', 'clear'].includes(lowInfo.side), 'narrow 1280x800 facing spread opens word leaf on the facing page or its free space: ' + JSON.stringify(lowInfo));
    ok(lowInfo.onFacing, 'word leaf stays on the facing page away from the word');
    equal(lowInfo.overlaps, false, 'word leaf never covers the chosen word');
    ok(lowInfo.bodyH >= 70, 'definition body has real reading height: ' + lowInfo.bodyH);
    await p1280.close();

    // On a narrow single page (no wide margin and no facing page), a lower-page word with ~100px below
    // flips above the word once populated, and nudging sideways before pressing More keeps it above.
    const pNarrow = await t.page('#reader/t-moby-dick-1', { w: 760, h: 720 });
    await pNarrow.waitForSelector('.book [data-block]');
    const lowSingle = await pNarrow.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book .column').getBoundingClientRect();
      const foot = document.querySelector('.read-foot').getBoundingClientRect();
      let best = null;
      for (const blk of document.querySelectorAll('.book [data-block]')) {
        const text = blk._text || '';
        for (const m of text.matchAll(/\b([a-z]{5,})\b/g)) {
          if (text.indexOf(m[1]) !== m.index) continue;
          const r = rangeOf(blk, m.index, m.index + m[1].length).getBoundingClientRect();
          const roomBelow = foot.top - 8 - (r.bottom + 10);
          if (r.width && r.left >= col.left && r.right <= col.right && roomBelow >= 80 && roomBelow <= 145) {
            best = { block: blk.dataset.block, word: m[1], top: r.top, roomBelow };
            break;
          }
        }
        if (best) break;
      }
      return best;
    });
    ok(lowSingle, 'found a lower-page word with ~100px below it at 760x720');
    await lookUp(pNarrow, lowSingle.block, lowSingle.word);
    const singleInfo = await pNarrow.evaluate(async ({ block, word }) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blk = document.querySelector(`[data-block="${block}"]`);
      const s = blk._text.indexOf(word);
      const wr = rangeOf(blk, s, s + word.length).getBoundingClientRect();
      const el = document.querySelector('.word-leaf:not([hidden])');
      await Promise.allSettled((el.getAnimations?.() || []).map((a) => a.finished));
      const lr = el.getBoundingClientRect();
      const body = el.querySelector('.lf-body').getBoundingClientRect();
      return { side: el.dataset.side, bodyH: body.height, clearAbove: lr.bottom <= wr.top + 1 };
    }, lowSingle);
    equal(singleInfo.side, 'above', 'lower-page word flips above once populated instead of crushing into ~100px below');
    ok(singleInfo.bodyH >= 70, 'definition body has real reading height: ' + singleInfo.bodyH);
    ok(singleInfo.clearAbove, 'leaf sits clear above the lower-page word');

    const hBox = await pNarrow.locator(`${leaf} .lf-head`).boundingBox();
    await pNarrow.mouse.move(hBox.x + 20, hBox.y + hBox.height / 2);
    await pNarrow.mouse.down();
    await pNarrow.mouse.move(hBox.x + 5, hBox.y + hBox.height / 2, { steps: 3 });
    await pNarrow.mouse.up();
    if (await pNarrow.locator(`${leaf} .lw-more`).count()) {
      await pNarrow.click(`${leaf} .lw-more`);
      await pNarrow.waitForFunction(() => document.querySelector('.word-leaf .lw-more')?.textContent === 'Less');
      const afterDragMore = await pNarrow.evaluate(async ({ block, word }) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const blk = document.querySelector(`[data-block="${block}"]`);
        const s = blk._text.indexOf(word);
        const wr = rangeOf(blk, s, s + word.length).getBoundingClientRect();
        const lr = document.querySelector('.word-leaf:not([hidden])').getBoundingClientRect();
        return { clearAbove: lr.bottom <= wr.top + 1, leafBottom: lr.bottom, wordTop: wr.top };
      }, lowSingle);
      ok(afterDragMore.clearAbove, 'More after sideways drag above the word still never covers the word: ' + JSON.stringify(afterDragMore));
    }
    await pNarrow.close();

    await lookUp(p, 't-moby-dick-1:2', 'insular');
    await p.keyboard.press('w');
    equal(await p.locator(leaf).count(), 0);

    await p.keyboard.press('w');
    await p.waitForSelector(leaf);
    await p.keyboard.type('w');
    equal(await p.locator(`${leaf} .lw-word`).inputValue(), 'w');
    await p.keyboard.press('Alt+w');
    equal(await p.locator(leaf).count(), 0);

    await lookUp(p, 't-moby-dick-1:2', 'insular');
    await select(p, 't-moby-dick-1:2', 'insular');
    await p.evaluate(() => document.querySelector('.column').focus({ preventScroll: true }));
    await p.keyboard.press('w');
    equal(await p.locator(leaf).count(), 0, 'pressing W on the same word closes the leaf');

    await lookUp(p, 't-moby-dick-1:2', 'insular');
    await p.mouse.click(400, 300);
    equal(await p.locator(leaf).count(), 0, 'pressing beside it closes the leaf');

    await lookUp(p, 't-moby-dick-1:2', 'insular');
    await p.locator('.read-foot button', { hasText: 'Bookmark' }).click();
    equal(await p.locator(leaf).count(), 0, 'pressing Bookmark closes the leaf');

    await p.emulateMedia({ reducedMotion: 'reduce' });
    await lookUp(p, 't-moby-dick-1:2', 'insular');
    const reduced = await p.evaluate(() => ({ dur: getComputedStyle(document.querySelector('.word-leaf')).transitionDuration, anims: document.querySelector('.word-leaf').getAnimations().length }));
    equal(reduced.dur, '0s', 'no transition under reduced motion: ' + reduced.dur);
    equal(reduced.anims, 0, 'no running animations under reduced motion');
    await p.keyboard.press('Escape');
  });

  await check('a passage is not offered to be looked up', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await select(p, 't-moby-dick-1:2', 'There now is your insular city');
    await p.waitForSelector('.selbar:not([hidden])');
    equal(await p.locator('.selbar button:text-is("Look up")').count(), 0);
  });

  await check('W opens a line to type a word in; a form leads to its word; the contents take its place', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await p.keyboard.press('w');
    await p.waitForSelector(leaf);
    ok((await focused(p)).includes('lw-word'), 'the keyboard is in the line: ' + await focused(p));
    await p.keyboard.type('whales');
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${leaf} .lw-entry`);
    ok((await heads(p)).some((h) => h.startsWith('whales → whale')), (await heads(p)).join());
    await p.mouse.move(600, 790);
    await p.click('.read-foot button:text-is("Contents")');
    equal(await p.locator(leaf).count(), 0);
    equal(await p.locator('.page-panel:not([hidden])').count(), 1);
  });

  await check('More opens the full entry with Elsewhere, five places become all of them, and a place is gone to with a way back', async () => {
    const p = await t.page('#reader/t-moby-dick-20');
    await p.keyboard.press('w');
    await p.keyboard.type('whale');
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${leaf} .lw-more`);
    const more = p.locator(`${leaf} .lw-more`).first();
    await more.click();
    equal(await more.getAttribute('aria-expanded'), 'true');
    await p.waitForSelector(`${leaf} .lw-elsewhere`);
    equal(await p.locator(`${leaf} .pp-row`).count(), 5);
    await p.click(`${leaf} .lw-all`);
    await p.waitForFunction(() => document.querySelectorAll('.word-leaf .pp-row').length > 5);
    equal(await p.locator(`${leaf} .lw-all`).count(), 0);
    const row = p.locator(`${leaf} .pp-row`).first(), text = await row.locator('.pp-line').textContent();
    await row.click();
    await p.waitForSelector('.way-back');
    equal(await p.locator(leaf).count(), 0);
    ok(text.length > 0 && !(await p.evaluate(() => window.AX.state.page.id)).endsWith('moby-dick-20'), 'an earlier chapter is open');
    await p.waitForFunction(() => [...(CSS.highlights.get('page-find') || [])].some((r) => /^whales?$/i.test(r.toString())));
  });

  const lights = (p, name = 'page-find') => p.evaluate((n) => [...(CSS.highlights.get(n) || [])].map((r) => r.toString()), name);
  const goTo = async (p, word) => {   // looked up, expanded, and the first of its places gone to
    await p.keyboard.press('w');
    await p.keyboard.type(word);
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${leaf} .lw-more`);
    await p.click(`${leaf} .lw-more`);
    await p.locator(`${leaf} .pp-row`).first().click();
    await p.waitForFunction(() => [...(CSS.highlights.get('page-find') || [])].length > 0);
  };

  await check('when you go to a place, the next key is the page’s: none is left to the leaf that has gone', async () => {
    const p = await t.page('#reader/t-moby-dick-20');
    await p.keyboard.press('w'); await p.keyboard.type('whale'); await p.keyboard.press('Enter');
    await p.waitForSelector(`${leaf} .lw-more`); await p.click(`${leaf} .lw-more`);
    await p.locator(`${leaf} .pp-row`).first().waitFor();
    equal(await p.evaluate(() => { const row = document.querySelector('.word-leaf .pp-row'); row.focus(); row.click(); return !!document.activeElement.closest('.word-leaf'); }), false);
  });

  await check('the word lit where you went goes out with Escape and with the next chapter, and leaves a later search alone', async () => {
    const p = await t.page('#reader/t-moby-dick-20');
    await goTo(p, 'whale');
    await p.keyboard.press('Escape');
    equal(await lights(p), []);
    await goTo(p, 'ship');
    const chapter = await p.evaluate(() => window.AX.state.page.id);
    await p.keyboard.press(']');
    await p.waitForFunction((was) => window.AX.state.page.id !== was, chapter);
    equal(await lights(p), []);
    await goTo(p, 'whale');
    await p.keyboard.press('f');
    await p.keyboard.type('the');
    await p.waitForFunction(() => [...CSS.highlights.get('page-find')].some((r) => /^the$/i.test(r.toString())));
    await p.locator('.page-panel .pp-top input').click();
    ok((await lights(p)).some(word => /^the$/i.test(word)), 'the open search keeps its own highlights');
    // Pressing the page dismisses Search and its highlights together.
    await p.locator('.column').first().dispatchEvent('pointerdown');
    await p.locator('.page-panel').first().waitFor({ state: 'hidden' });
    equal(await lights(p), []);
  });

  await check('a place in another book opens with the word lit there', async () => {
    const p = await t.page('#reader/t-moby-dick-1');
    await p.keyboard.press('w');
    await p.keyboard.type('zymurgy');
    await p.keyboard.press('Enter');
    await p.waitForSelector(`${leaf} .lw-more`);
    await p.click(`${leaf} .lw-more`);
    await p.locator(`${leaf} .pp-row`).first().click();
    await p.waitForFunction(() => [...(CSS.highlights.get('page-came') || [])].some((r) => r.toString().replace(/\u00ad/g, '') === 'zymurgy'));
  });

  await check('sentence context, plain pronunciation, 1913 historical sense, folded POS, and clickable cross-references work in the leaf', async () => {
    const p = await t.page('#reader/t-old-1');
    // Context puts adjective first for "sallow tribe" and folds other POS behind "also a noun, a verb".
    await lookUp(p, 't-old-1:1', 'sallow');
    equal(await p.locator(`${leaf} .lw-pos`).textContent(), 'adjective');
    ok((await p.locator(`${leaf} .lw-def`).textContent()).includes('unhealthy'), 'sallow shows adjective sense, not willow');
    await p.click(`${leaf} .lw-more`);
    const alsoBtn = p.locator(`${leaf} .lw-also-pos`);
    ok((await alsoBtn.textContent()).startsWith('also '), 'other POS folded behind also-button: ' + await alsoBtn.textContent());
    equal(await alsoBtn.getAttribute('aria-expanded'), 'false');
    await alsoBtn.click();
    equal(await alsoBtn.getAttribute('aria-expanded'), 'true');
    await p.keyboard.press('Escape');

    // Borrowed IPA and plain readable pronunciation appear beside the headword.
    await lookUp(p, 't-old-1:1', 'victual');
    equal((await p.locator(`${leaf} .lw-ipa`).textContent()).trim(), '/ˈvɪtl̩/');
    equal((await p.locator(`${leaf} .lw-plain`).textContent()).trim(), '· VIT-l');
    await p.keyboard.press('Escape');

    // A book from 1851 leads with the old meaning on "fain" ("Well-pleased; glad", not "having made preparations"),
    // shows Webster 1913's living distinct sense as a second line on "prevent", and skips [Obs.] senses like
    // "To set forth. [Obs.]" on "propose to write" while putting "propose or intend" first.
    await lookUp(p, 't-old-1:1', 'fain');
    const fainDef = await p.locator(`${leaf} .lw-def`).first().textContent();
    ok(/Well-pleased; glad/i.test(fainDef), 'fain leads with old meaning: ' + fainDef);
    await p.keyboard.press('Escape');

    await lookUp(p, 't-old-1:1', 'prevent');
    const hist = await p.locator(`${leaf} .lw-hist`).textContent();
    ok(hist.startsWith('1913:') && /intercept|hinder|go before/i.test(hist), '1913 line shown on prevent: ' + hist);
    await p.keyboard.press('Escape');

    await lookUp(p, 't-old-1:1', 'propose');
    ok((await p.locator(`${leaf} .lw-def`).first().textContent()).includes('intend'), 'propose + to + verb puts intend sense first');
    equal(await p.locator(`${leaf} .lw-hist`).count(), 0, 'obsolete 1913 sense is hidden when a living sense exists');
    await p.keyboard.press('Escape');

    // A poetic bare pointer ("o’er") resolves directly to its base word ("o’er → Over") with its living meaning.
    await lookUp(p, 't-old-1:1', 'o’er');
    ok((await p.locator(`${leaf} .lw-head`).textContent()).toLowerCase().includes('over'), 'o’er leads straight to Over');
    ok(/above|higher/i.test(await p.locator(`${leaf} .lw-text`).first().textContent()), 'Over definition shown directly');
    // Any word inside a meaning is plain text (no button per word), clickable by pointer, and Backspace returns.
    const innerWord = p.locator(`${leaf} span.lw-w`, { hasText: /^higher$/i }).first();
    equal(await innerWord.count(), 1, 'word inside meaning is a plain span');
    equal(await p.locator(`${leaf} button.lw-w`).count(), 0, 'words inside meanings are never buttons');
    await innerWord.click();
    await p.waitForFunction(() => document.querySelector('.word-leaf .lw-head')?.textContent?.toLowerCase().includes('high'));
    const back = p.locator(`${leaf} .lw-back`);
    ok((await back.textContent()).includes('o’er'), 'back link names previous word');
    // Clicking Look up or a word by mouse must not show a focus frame around the meanings.
    equal(await p.evaluate(() => getComputedStyle(document.querySelector('.word-leaf > .lf-body')).outlineStyle), 'none', 'no focus frame after mouse follow');
    await back.click();
    await p.waitForFunction(() => document.querySelector('.word-leaf .lw-head')?.textContent?.toLowerCase().includes('over'));
    await p.keyboard.press('Escape');

    // Keyboard-only: W + type + Enter focuses the meanings (ONE Tab stop, plain text in accessibility tree),
    // arrow keys walk word by word (left/right) and line by line (up/down) with a quiet live region,
    // Enter follows, Backspace returns to the followed word marked, Escape ends walk first then closes.
    await p.keyboard.press('w');
    await p.waitForSelector(`${leaf} .lw-word`);
    await p.keyboard.type('spleen');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.querySelector('.word-leaf .lw-entry') && document.activeElement?.classList.contains('lw-list'));
    ok(await p.evaluate(() => getComputedStyle(document.querySelector('.word-leaf > .lf-body')).outlineStyle !== 'none'), 'keyboard focus shows theme focus outline on meanings');

    // Accessibility tree holds the meaning as ordinary text, not per-word buttons.
    const cdp = await p.context().newCDPSession(p);
    try {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree');
      const group = nodes.find((n) => n.role?.value === 'group' && n.name?.value === 'Meanings');
      ok(group, 'Meanings group present in accessibility tree');
      const byId = new Map(nodes.map((n) => [n.nodeId, n]));
      const stack = [...(group.childIds || [])], wordButtons = [], texts = [];
      while (stack.length) {
        const cur = byId.get(stack.pop());
        if (!cur) continue;
        if (cur.role?.value === 'button') wordButtons.push(cur.name?.value || '');
        if (cur.role?.value === 'StaticText' && cur.name?.value) texts.push(cur.name.value);
        for (const cid of cur.childIds || []) stack.push(cid);
      }
      equal(wordButtons.length, 0, 'no word buttons inside spleen meanings AX tree: ' + JSON.stringify(wordButtons));
      ok(texts.join(' ').toLowerCase().includes('organ') || texts.join(' ').toLowerCase().includes('anger'), 'meanings stand as StaticText in AX tree');
    } finally { await cdp.detach().catch(() => {}); }

    // Tab stop count for short entry (spleen compact) and very long entry (set after More).
    const countTabStops = () => p.evaluate(() => {
      const root = document.querySelector('.word-leaf:not([hidden])');
      return [...root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => !el.closest('[hidden]') && el.getBoundingClientRect().width > 0).length;
    });
    const shortStops = await countTabStops();
    ok(shortStops >= 2 && shortStops <= 6, 'short entry has only a handful of Tab stops: ' + shortStops);

    // Arrow-walk to a word on a lower line, follow it, Backspace back to that exact word marked, then 2x Escape.
    await p.keyboard.press('ArrowRight');
    const w0 = await p.evaluate(() => ({
      text: document.querySelector('.word-leaf .is-walk')?.textContent?.trim() || '',
      live: document.querySelector('.word-leaf .lw-walk-live')?.textContent?.trim() || '',
      top: document.querySelector('.word-leaf .is-walk')?.getBoundingClientRect().top || 0,
    }));
    ok(w0.text.length >= 2, 'ArrowRight marks first word: ' + JSON.stringify(w0));
    equal(w0.live.toLowerCase(), w0.text.toLowerCase(), 'quiet live region announces walked word');

    await p.keyboard.press('ArrowDown');
    const wDown = await p.evaluate(() => ({
      text: document.querySelector('.word-leaf .is-walk')?.textContent?.trim() || '',
      top: document.querySelector('.word-leaf .is-walk')?.getBoundingClientRect().top || 0,
    }));
    ok(wDown.top > w0.top + 4, 'ArrowDown moves to a word on the next visual line: ' + JSON.stringify({ w0, wDown }));
    await p.keyboard.press('ArrowUp');
    const wUp = await p.evaluate(() => document.querySelector('.word-leaf .is-walk')?.getBoundingClientRect().top || 0);
    ok(Math.abs(wUp - w0.top) <= 2, 'ArrowUp returns to the previous visual line');

    // Walk forward to the 5th word, follow it with Enter, then Backspace back to it marked.
    let targetWord = '';
    for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
    targetWord = await p.evaluate(() => document.querySelector('.word-leaf .is-walk')?.dataset.w || '');
    ok(targetWord.length >= 2, 'walked to target word: ' + targetWord);
    await p.keyboard.press('Enter');
    await p.waitForFunction((w) => document.querySelector('.word-leaf .lw-head, .word-leaf .lw-word') && document.querySelector('.word-leaf .lw-back')?.textContent?.includes('spleen') && document.querySelector('.word-leaf .lw-entry, .word-leaf .lw-none'), targetWord);
    ok(await p.evaluate(() => document.activeElement?.classList.contains('lw-list')), 'focus stays on meanings after following by keyboard');
    await p.keyboard.press('Backspace');
    await p.waitForFunction(() => !document.querySelector('.word-leaf .lw-back') && document.querySelector('.word-leaf .lw-entry'));
    const restored = await p.evaluate(() => ({
      walk: document.querySelector('.word-leaf .is-walk')?.dataset.w || '',
      focused: document.activeElement?.classList.contains('lw-list'),
    }));
    equal(restored.walk.toLowerCase(), targetWord.toLowerCase(), 'Backspace returns to the followed word marked: ' + JSON.stringify(restored));
    equal(restored.focused, true, 'focus stays on meanings after Backspace');

    // First Escape ends the walk (leaf stays open, focus stays on meanings); second Escape closes back to the page.
    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 1, 'first Escape ends walk without closing leaf');
    equal(await p.locator(`${leaf} .is-walk`).count(), 0, 'first Escape clears walked word mark');
    ok(await p.evaluate(() => document.activeElement?.classList.contains('lw-list')), 'focus stays on meanings after first Escape');
    await p.keyboard.press('Escape');
    equal(await p.locator(leaf).count(), 0, 'second Escape closes word leaf');
    ok(await p.evaluate(() => !!document.activeElement?.closest('.column')), 'second Escape returns focus to the page');

    // Very long entry (set, ship, run) after More: still only a handful of Tab stops, and no line begins with punctuation.
    for (const longWord of ['set', 'ship', 'run']) {
      await p.keyboard.press('w');
      await p.waitForSelector(`${leaf} .lw-word`);
      await p.keyboard.type(longWord);
      await p.keyboard.press('Enter');
      await p.waitForSelector(`${leaf} .lw-more`);
      await p.click(`${leaf} .lw-more`);
      await p.waitForFunction(() => document.querySelector('.word-leaf .lw-more')?.textContent === 'Less');
      if (longWord === 'set') {
        const longStops = await countTabStops();
        ok(longStops >= 2 && longStops <= 20, `very long entry ("${longWord}" after More) keeps Tab stops small: ${longStops}`);
      }
      const badStarts = await p.evaluate(() => {
        const body = document.querySelector('.word-leaf .lf-body');
        const bad = [];
        for (const block of body.querySelectorAll('li, p.lw-def, p.lw-text, p.lw-hist, .lw-line, .lw-quote, .lw-ex, .lw-also')) {
          const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
          const chars = [];
          const range = document.createRange();
          let node;
          while ((node = walker.nextNode())) {
            const s = node.nodeValue || '';
            for (let i = 0; i < s.length; i++) {
              if (/\s/.test(s[i])) continue;
              range.setStart(node, i);
              range.setEnd(node, i + 1);
              const r = range.getBoundingClientRect();
              if (!r.width || !r.height) continue;
              chars.push({ ch: s[i], top: Math.round(r.top), left: r.left });
            }
          }
          // Group into visual lines by top coordinate and inspect the leftmost visible char of each line.
          const lines = [];
          for (const c of chars) {
            let line = lines.find((l) => Math.abs(l.top - c.top) <= 4);
            if (!line) { line = { top: c.top, first: c }; lines.push(line); }
            else if (c.left < line.first.left) line.first = c;
          }
          for (const l of lines) {
            if (/^[,.;:!?)”’\]]$/.test(l.first.ch)) bad.push(l.first.ch);
          }
        }
        return bad;
      });
      equal(badStarts.length, 0, `no line starts with punctuation in "${longWord}" after More: ${JSON.stringify(badStarts)}`);
      await p.keyboard.press('Escape');
    }

    // Mouse lookup has no focus frame around meanings.
    await lookUp(p, 't-old-1:1', 'spleen');
    equal(await p.evaluate(() => getComputedStyle(document.querySelector('.word-leaf > .lf-body')).outlineStyle), 'none', 'no focus frame after mouse Look up');
    await p.keyboard.press('Escape');

    // Old main meanings ("without let or hindrance") put the old sense first and mark it plainly as old.
    await lookUp(p, 't-old-1:1', 'let');
    ok(/hindrance|impediment|retarding/i.test(await p.locator(`${leaf} .lw-def`).first().textContent()), 'let in "without let or hindrance" shows hindrance first');
    ok((await p.locator(`${leaf} .lw-pos`).first().textContent()).includes('old'), 'old meaning is labeled old');
    await p.keyboard.press('Escape');

    // An unlisted word says plainly it is not in the dictionary and offers Ask (without invoking any agent).
    await lookUp(p, 't-old-1:1', 'experimentised');
    equal(await p.locator(`${leaf} .lw-none`).first().textContent(), 'Not in the dictionary.');
    equal(await p.locator(`${leaf} .lw-ask`).count(), 1, 'unknown word offers quiet Ask button');
    await p.keyboard.press('Escape');

    // A mid-sentence proper name without its own entry says plainly "A name." rather than falling back to "fan".
    await lookUp(p, 't-old-1:1', 'Fanning’s');
    equal(await p.locator(`${leaf} .lw-none`).first().textContent(), 'A name.');
    await p.keyboard.press('Escape');

    // An unlisted hyphenated compound says so plainly and shows its parts.
    await lookUp(p, 't-old-1:1', 'just-open’d');
    ok((await p.locator(`${leaf} .lw-parts-note`).textContent()).includes('its parts'), 'compound explains it is split into parts');
    ok(await p.locator(`${leaf} .lw-entry`).count() >= 2, 'shows multiple parts');
    await p.keyboard.press('Escape');

    // Sentence context on "calm his spleen" puts the anger sense first; an unpinned multi-sense word ("tribe") still shows sense 2 directly.
    await lookUp(p, 't-old-1:1', 'spleen');
    ok((await p.locator(`${leaf} .lw-def`).first().textContent()).includes('anger'), 'calm his spleen puts anger sense first');
    await p.keyboard.press('Escape');
    await lookUp(p, 't-old-1:1', 'tribe');
    ok((await p.locator(`${leaf} .lw-two`).textContent()).length > 10, 'second sense is visible without pressing More on unpinned multi-sense words');
    await p.keyboard.press('Escape');
  });

  await check('a Latin word is answered from your Latin dictionary, under the word it is a form of', async () => {
    const p = await t.page('#reader/t-latin-1');
    await lookUp(p, 't-latin-1:1', 'virumque');
    equal((await heads(p)).join(), 'virumque → uir');
    equal(await p.locator(`${leaf} .pp-count`).textContent(), 'Latin');
    equal(await p.locator(`${leaf} .lw-src`).textContent(), 'small');
  });

  await check('a language with no dictionary says so, and the folder where one goes opens', async () => {
    const p = await t.page('#reader/t-german-1'), sent = [];
    await p.route('**/api/dictionary/folder', (r) => { sent.push(r.request().postDataJSON()); r.fulfill({ json: { folder: 'dictionaries/de', path: '<archive>/dictionaries/de', opened: sent.length === 1 } }); });
    await lookUp(p, 't-german-1:1', 'Ungeziefer');
    equal(await p.locator(`${leaf} .lw-none`).textContent(), 'No German dictionary.');
    ok((await p.locator(`${leaf} .lw-how`).textContent()).includes('dictionaries/de'), 'the folder is named');
    equal(await p.locator(`${leaf} .lw-entry`).count(), 0, 'and no English meaning is given');
    const folder = p.locator(`${leaf} .lw-folder`);
    equal(await folder.textContent(), 'dictionaries/de');
    await folder.focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement.classList.contains('lw-folder'));
    await folder.click();
    await p.waitForFunction(() => document.querySelector('.word-leaf .lw-folder').textContent === '<archive>/dictionaries/de');
    equal(sent, [{ language: 'de' }, { language: 'de' }], 'and where nothing opens it, the path is said');
  });

  await check('after More on a multi-entry word, the leaf ends cleanly at a whole entry and scrolls with edge fades', async () => {
    const p = await t.page('#reader/t-moby-dick-1', { w: 1920, h: 1080 });
    if (!(await p.locator('.book.turned.spread').count())) {
      await p.click('.read-foot button:text-is("Pages")');
    }
    await p.waitForSelector('.book.turned.spread');
    await lookUp(p, 't-moby-dick-1:1', 'prevent');
    await p.click(`${leaf} .lw-more`);
    await p.waitForFunction(() => document.querySelectorAll('.word-leaf:not([hidden]) .lw-entry').length >= 2);
    const snap = await p.evaluate(() => {
      const body = document.querySelector('.word-leaf:not([hidden]) .lf-body');
      const br = body.getBoundingClientRect();
      const entries = [...body.querySelectorAll('.lw-entry')];
      const e1 = entries[0].getBoundingClientRect();
      const e2Head = (entries[1].querySelector('.lw-head, .lw-body') || entries[1]).getBoundingClientRect();
      const cs = getComputedStyle(body);
      return {
        scrolls: body.scrollHeight > body.clientHeight + 2,
        scrollTop: body.scrollTop,
        topFade: body.hasAttribute('data-scroll-top'),
        bottomFade: body.hasAttribute('data-scroll-bottom'),
        mask: cs.maskImage || cs.webkitMaskImage || '',
        e1Fits: e1.bottom <= br.bottom + 1,
        e2NotCutAtBottom: e2Head.top >= br.bottom - 1,
      };
    });
    ok(snap.scrolls, 'expanded multi-entry leaf scrolls');
    equal(snap.topFade, false, 'no top fade before scrolling');
    equal(snap.bottomFade, true, 'bottom fade signals more entries below');
    ok(snap.mask.includes('linear-gradient'), 'scroll edge fade uses mask-image: ' + snap.mask);
    ok(snap.e1Fits, 'first entry fits whole inside the leaf');
    ok(snap.e2NotCutAtBottom, 'second entry is not cut mid-entry at the bottom');

    const afterScroll = await p.evaluate(() => {
      const body = document.querySelector('.word-leaf:not([hidden]) .lf-body');
      body.scrollTop = 260;
      body.dispatchEvent(new Event('scroll'));
      const mid = { top: body.hasAttribute('data-scroll-top'), bottom: body.hasAttribute('data-scroll-bottom') };
      body.scrollTop = body.scrollHeight;
      body.dispatchEvent(new Event('scroll'));
      const end = { top: body.hasAttribute('data-scroll-top'), bottom: body.hasAttribute('data-scroll-bottom') };
      return { mid, end };
    });
    equal(afterScroll.mid.top, true, 'top fade appears once scrolled down');
    equal(afterScroll.mid.bottom, true, 'bottom fade remains while more content lies below');
    equal(afterScroll.end.top, true, 'top fade stays at the bottom of the scroll');
    equal(afterScroll.end.bottom, false, 'bottom fade clears at the end of the scroll');
    await p.keyboard.press('Escape');
  });
} finally {
  await t.finish();
}
