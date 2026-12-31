// Pressing "Note" on chosen words opens an editable margin line with a faint "Your note" prompt,
// immediate focus/caret, and a line-high click area; leaving it empty leaves the prose untouched.
import { equal, ok } from './helpers/reader.mjs';
import { B, until, words, notesSuite } from './helpers/reader-notes.mjs';

async function inspectEmptyNote(p, bookSel, label) {
  await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
  const info = await p.evaluate((sel) => {
    const nt = document.querySelector(sel + ' .note .nt');
    if (!nt) return null;
    const cs = getComputedStyle(nt);
    const before = getComputedStyle(nt, '::before');
    const r = nt.getBoundingClientRect();
    const lh = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) * 1.4);
    const s = getSelection();
    const caretInNt = Boolean(s && s.rangeCount && s.isCollapsed && (s.anchorNode === nt || nt.contains(s.anchorNode)));
    return {
      focused: document.activeElement === nt,
      caretInNt,
      hasEmptyAttr: nt.hasAttribute('data-empty'),
      placeholderAttr: nt.getAttribute('data-placeholder'),
      beforeContent: before.content,
      beforeOpacity: parseFloat(before.opacity),
      beforePointerEvents: before.pointerEvents,
      height: r.height,
      width: r.width,
      lineHeight: lh,
      innerText: nt.innerText,
      inLeaf: Boolean(nt.closest('.reference-leaf')),
      isUnder: Boolean(nt.closest('.note')?.classList.contains('under')),
    };
  }, bookSel);
  ok(info, label + ': .note .nt present');
  ok(info.focused, label + ': .nt focused immediately');
  ok(info.caretInNt, label + ': collapsed caret inside .nt');
  ok(info.hasEmptyAttr, label + ': data-empty set while empty');
  equal(info.placeholderAttr, 'Your note', label + ': data-placeholder');
  ok(info.beforeContent.includes('Your note'), label + ': ::before shows "Your note", got ' + info.beforeContent);
  ok(info.beforeOpacity > 0 && info.beforeOpacity < 1, label + ': faint opacity, got ' + info.beforeOpacity);
  equal(info.beforePointerEvents, 'none', label + ': ::before does not block clicks');
  ok(info.height >= info.lineHeight - 1, label + `: click height ${info.height.toFixed(1)} >= line-height ${info.lineHeight.toFixed(1)}`);
  ok(info.width >= 60, label + `: click width ${info.width.toFixed(1)} >= 60`);
  return info;
}

await notesSuite(({ check, open, kept }) => [
  () => check('scrolled 1920 and 1280: clicking Note shows faint "Your note", focuses caret, line-high target, hides on first letter, discards on click away', async () => {
    for (const [w, h, ch] of [[1920, 1080, 6], [1280, 800, 7]]) {
      const p = await open(ch, { w, h });
      const book = `.book[data-text="t-moby-dick-${ch}"]`;
      await words(p, ch);
      await p.locator('.selbar button', { hasText: /^Note$/ }).click();
      await inspectEmptyNote(p, book, `scrolled ${w}x${h}`);

      // Clicking inside the empty line keeps focus inside .nt.
      const box = await p.locator(book + ' .note .nt').boundingBox();
      await p.mouse.click(box.x + Math.min(40, box.width / 2), box.y + box.height / 2);
      ok(await p.evaluate(() => document.activeElement?.classList.contains('nt')), `scrolled ${w}x${h}: clicking line-high target keeps focus`);

      // First letter hides "Your note"; deleting it brings "Your note" back.
      await p.keyboard.type('a');
      const afterType = await p.evaluate((sel) => {
        const nt = document.querySelector(sel + ' .note .nt');
        return { empty: nt.hasAttribute('data-empty'), before: getComputedStyle(nt, '::before').content };
      }, book);
      equal([afterType.empty, afterType.before], [false, 'none'], `scrolled ${w}x${h}: first letter hides prompt`);

      await p.keyboard.press('Backspace');
      const afterBack = await p.evaluate((sel) => {
        const nt = document.querySelector(sel + ' .note .nt');
        return { empty: nt.hasAttribute('data-empty'), before: getComputedStyle(nt, '::before').content };
      }, book);
      ok(afterBack.empty && afterBack.before.includes('Your note'), `scrolled ${w}x${h}: emptying brings prompt back`);

      // Clicking away on the prose with nothing written leaves prose untouched.
      const away = await p.evaluate((id) => {
        const r = document.querySelector(`[data-block="${id}"]`).getBoundingClientRect();
        return [r.left + 20, r.top + 10];
      }, B(ch, 3));
      await p.mouse.click(...away);
      await until(async () => await p.locator(book + ' .note').count() === 0, `scrolled ${w}x${h}: empty draft removed`);
      equal([await p.locator(book + ' mark').count(), kept(ch).length], [0, 0], `scrolled ${w}x${h}: words left as before`);

      // Opening Note again and typing saves cleanly with no prompt.
      await words(p, ch);
      await p.locator('.selbar button', { hasText: /^Note$/ }).click();
      await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
      await p.keyboard.type('Kept note.');
      await p.mouse.click(...away);
      await until(() => kept(ch)[0]?.note === 'Kept note.', `scrolled ${w}x${h}: real note saved`);
      equal(await p.locator(book + ' .note .nt[data-empty]').count(), 0, `scrolled ${w}x${h}: saved note not marked empty`);
      await p.close();
    }
  }),

  () => check('facing pages 1920 (left and right page) and 1280 (narrow leaf): Note shows prompt, focuses caret, discards empty on click away', async () => {
    // 1920x1080 facing pages with wide margins on both sides
    const p = await open(12, { w: 1920, h: 1080 });
    const book = '.book[data-text="t-moby-dick-12"]';
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p.waitForFunction(() => document.querySelector('.book.turned.spread'));

    // Find a paragraph on the left page and one on the right page of the current spread.
    const sides = await p.evaluate(() => {
      const col = AX.state.page.col.getBoundingClientRect();
      const mid = col.left + col.width / 2;
      let left = null, right = null;
      for (const el of AX.state.page.col.querySelectorAll('p.blk')) {
        if (!el._text || el._text.length < 40) continue;
        for (const r of el.getClientRects()) {
          if (r.width < 40 || r.right <= col.left || r.left >= col.right || r.top < col.top || r.bottom > col.bottom) continue;
          const cx = (r.left + r.right) / 2;
          if (!left && cx < mid) left = el.dataset.block;
          if (!right && cx > mid) right = el.dataset.block;
        }
        if (left && right) break;
      }
      return { left, right };
    });
    ok(sides.left && sides.right, 'found paragraphs on both facing pages');

    for (const [side, blockId] of [['left', sides.left], ['right', sides.right]]) {
      await p.evaluate(async (id) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const el = document.querySelector(`[data-block="${id}"]`);
        const r = rangeOf(el, 4, 22);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      }, blockId);
      await p.waitForSelector('.selbar:not([hidden])');
      await p.locator('.selbar button', { hasText: /^Note$/ }).click();
      await inspectEmptyNote(p, book, `facing 1920 ${side}`);
      await p.keyboard.press('Escape');
      await until(async () => await p.locator(book + ' .note').count() === 0, `facing 1920 ${side}: empty draft removed`);
      equal(await p.locator(book + ' mark').count(), 0, `facing 1920 ${side}: no leftover mark`);
    }
    await p.close();

    // 1280x800 facing pages with narrow margin (opens in reference-leaf)
    const p1280 = await open(13, { w: 1280, h: 800 });
    const book13 = '.book[data-text="t-moby-dick-13"]';
    await p1280.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p1280.waitForFunction(() => document.querySelector('.book.turned'));
    await words(p1280, 13);
    await p1280.locator('.selbar button', { hasText: /^Note$/ }).click();
    const info1280 = await inspectEmptyNote(p1280, book13, 'facing 1280');
    await p1280.keyboard.type('x');
    equal(await p1280.locator(book13 + ' .note .nt[data-empty]').count(), 0, 'facing 1280: first letter hides prompt');
    await p1280.keyboard.press('Backspace');
    equal(await p1280.locator(book13 + ' .note .nt[data-empty]').count(), 1, 'facing 1280: backspace restores prompt');
    // Clicking away on the prose with nothing written closes the leaf/margin draft and leaves words untouched.
    const away1280 = await p1280.evaluate(() => {
      const leaf = document.querySelector('.reference-leaf')?.getBoundingClientRect();
      for (const el of document.querySelectorAll('.book[data-text="t-moby-dick-13"] p.blk')) {
        const r = el.getBoundingClientRect();
        if (r.width < 40 || r.height < 10) continue;
        const x = r.left + 20, y = r.top + 10;
        if (!leaf || x < leaf.left - 8 || x > leaf.right + 8 || y < leaf.top - 8 || y > leaf.bottom + 8) return [x, y];
      }
      return [40, 40];
    });
    await p1280.mouse.click(...away1280);
    await until(async () => await p1280.locator(book13 + ' .note').count() === 0 && await p1280.locator('.reference-leaf').count() === 0, 'facing 1280: empty draft removed on click away');
    equal([await p1280.locator(book13 + ' mark').count(), kept(13).length], [0, 0], 'facing 1280: words untouched');
    await p1280.close();
  }),

  () => check('narrow scrolled window 760x720 (.under): clicking Note focuses caret immediately with "Your note" prompt', async () => {
    const p = await open(14, { w: 760, h: 720 });
    const book = '.book[data-text="t-moby-dick-14"]';
    await p.waitForFunction(() => document.querySelector('.book.narrow'));
    await words(p, 14);
    await p.locator('.selbar button', { hasText: /^Note$/ }).click();
    const info = await inspectEmptyNote(p, book, 'narrow 760x720');
    ok(info.isUnder, 'narrow 760x720: note stands under paragraph');
    await p.keyboard.press('Escape');
    await until(async () => await p.locator(book + ' .note').count() === 0, 'narrow 760x720: empty draft removed');
    equal([await p.locator(book + ' mark').count(), kept(14).length], [0, 0], 'narrow 760x720: words untouched');
    await p.close();
  }),
]);
