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

  () => check('scrolled 1920 (Engine night low paragraph and Proof day second note): new note line opens in sight above the foot', async () => {
    const inSightCheck = (p, label) => p.evaluate((lbl) => {
      const nt = document.activeElement;
      const r = nt.getBoundingClientRect();
      const foot = document.querySelector('.read-foot');
      const fr = foot && !foot.hidden && !document.body.classList.contains('book-away') ? foot.getBoundingClientRect() : null;
      const limit = fr && fr.height > 0 ? Math.min(innerHeight, fr.top) : innerHeight;
      return {
        label: lbl,
        isNt: nt?.classList?.contains('nt') || false,
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        limit: Math.round(limit),
      };
    }, label);

    // Engine night 1920 scrolled: paragraph low in the chapter opens its note in sight.
    const pe = await open(1, { w: 1920, h: 1080, theme: 'engine', light: 'night' });
    await pe.waitForSelector('.book.scrolled .blk');
    await words(pe, 1, 20, 3);
    await pe.locator('.selbar button', { hasText: /^Note$/ }).click();
    await pe.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    const re = await inSightCheck(pe, 'engine night 1920');
    ok(re.isNt && re.top >= 0 && re.bottom <= re.limit, `engine night 1920 note must open in sight: ${JSON.stringify(re)}`);
    await pe.keyboard.press('Escape');
    await pe.close();

    // Proof day 1920 scrolled: a second note stacked below a tall first note opens in sight above the foot.
    const pp = await open(2, { w: 1920, h: 1080, theme: 'proof', light: 'day' });
    await pp.waitForSelector('.book.scrolled .blk');
    await words(pp, 2, 20, 2);
    await pp.locator('.selbar button', { hasText: /^Note$/ }).click();
    await pp.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    await pp.keyboard.type('Tall first note. '.repeat(45));
    await pp.keyboard.press('Escape');
    await words(pp, 2, 20, 3);
    await pp.locator('.selbar button', { hasText: /^Note$/ }).click();
    await pp.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    const rp = await inSightCheck(pp, 'proof day 1920 2nd note');
    ok(rp.isNt && rp.top >= 0 && rp.bottom <= rp.limit, `proof day 1920 2nd note must open in sight: ${JSON.stringify(rp)}`);
    await pp.keyboard.press('Escape');
    await pp.close();
  }),

  () => check('Proof night 1280 turned: after closing a first note, pressing n on words of the next paragraph focuses the new note', async () => {
    const p = await open(1, { w: 1280, h: 800, theme: 'proof', light: 'night' });
    const book = '.book[data-text="t-moby-dick-1"]';
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p.waitForFunction(() => document.querySelector('.book.turned'));

    // First note on paragraph 1, closed with Ctrl+Enter.
    await words(p, 1, 20, 1);
    await p.locator('.selbar button', { hasText: /^Note$/ }).click();
    await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    await p.keyboard.type('First note.');
    await p.keyboard.press('Control+Enter');
    await p.waitForFunction(() => !document.activeElement?.classList.contains('nt'));

    // Select words in the next paragraph and press n -> focuses the new note with "Your note" prompt.
    await words(p, 1, 20, 2);
    await p.keyboard.press('n');
    await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    const second = await p.evaluate(() => ({
      isNt: document.activeElement?.classList?.contains('nt') || false,
      empty: document.activeElement?.hasAttribute('data-empty') || false,
      placeholder: document.activeElement?.getAttribute('data-placeholder') || '',
      notes: document.querySelectorAll('.note').length,
    }));
    ok(second.isNt && second.empty && second.placeholder === 'Your note' && second.notes >= 2, `n must focus new note: ${JSON.stringify(second)}`);
    await p.keyboard.press('Escape');
    await p.close();
  }),

  () => check('facing pages 1920x1080: note on the left page and pressing its mark keep the spread and save the note', async () => {
    const p = await open(1, { w: 1920, h: 1080, theme: 'mordant', light: 'day' });
    await p.evaluate(() => AX.state.page.flow.setType({ turned: true }));
    await p.waitForSelector('.book.turned.spread');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('ArrowRight');
    await p.waitForTimeout(120);
    const beforeSheet = await p.evaluate(() => AX.state.page.flow.active?.sheet);

    // Select a few words low on the LEFT page of the spread.
    const picked = await p.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const col = document.querySelector('.book.turned.spread .column');
      const cr = col.getBoundingClientRect();
      const mid = cr.left + cr.width / 2;
      let target = null;
      for (const el of col.querySelectorAll('p.blk')) {
        const rects = [...el.getClientRects()].filter((r) => r.width > 20 && r.height > 8 && r.left >= cr.left - 4 && r.right <= mid + 4 && r.bottom < innerHeight - 80);
        if (rects.length && (el._text || '').length > 40) target = el;
      }
      if (!target) return null;
      const r = rangeOf(target, 0, 20);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      return target.dataset.block;
    });
    ok(picked, 'found a paragraph low on the left page');
    await p.keyboard.press('n');
    await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    equal(await p.evaluate(() => AX.state.page.flow.active?.sheet), beforeSheet, 'opening a left-page note must not turn the book');
    await p.keyboard.type('Left margin note stays put.');
    await p.keyboard.press('Escape');
    await until(() => kept(1).some((a) => a.note === 'Left margin note stays put.'), 'left-page note saved');
    equal(await p.evaluate(() => AX.state.page.flow.active?.sheet), beforeSheet, 'closing left-page note keeps the spread');

    // Pressing the mark of that saved note on the left page keeps the spread.
    await p.locator('.book.turned.spread mark.hl').first().click();
    await p.waitForTimeout(100);
    equal(await p.evaluate(() => AX.state.page.flow.active?.sheet), beforeSheet, 'pressing left-page mark must not turn the book');
    await p.close();
  }),

  () => check('scrolled: returning focus via Search+Esc or blur/focus does not pull the page back to an open note', async () => {
    const p = await open(1, { w: 1280, h: 800, theme: 'mordant', light: 'day' });
    await p.waitForSelector('.book.scrolled .blk');
    await words(p, 1, 20, 1);
    await p.keyboard.press('n');
    await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    await p.keyboard.type('Stay where I scrolled.');

    // Leave caret in the note, scroll a few screens further down.
    const scrolledTo = await p.evaluate(() => {
      const sc = document.querySelector('.page-run');
      sc.scrollTop = sc.scrollTop + 1600;
      return sc.scrollTop;
    });
    ok(scrolledTo > 1000, 'scrolled down: ' + scrolledTo);

    // Ctrl+K then Escape returns focus to the note without pulling scrollTop back.
    await p.keyboard.press('Control+k');
    await p.waitForSelector('#finder:not([hidden]) input');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(120);
    const afterSearch = await p.evaluate(() => document.querySelector('.page-run')?.scrollTop || 0);
    ok(Math.abs(afterSearch - scrolledTo) <= 4, `Ctrl+K+Esc pulled page from ${scrolledTo} to ${afterSearch}`);

    // Simulating window blur/focus returns focus to the note without pulling scrollTop back.
    await p.evaluate(() => {
      const el = document.activeElement;
      el?.dispatchEvent(new FocusEvent('focus'));
    });
    await p.waitForTimeout(80);
    const afterFocus = await p.evaluate(() => document.querySelector('.page-run')?.scrollTop || 0);
    ok(Math.abs(afterFocus - scrolledTo) <= 4, `focus return pulled page from ${scrolledTo} to ${afterFocus}`);
    await p.close();
  }),

  () => check('scrolled: editing the middle of a tall note does not jump the page', async () => {
    const p = await open(2, { w: 1280, h: 800, theme: 'mordant', light: 'day' });
    await p.waitForSelector('.book.scrolled .blk');
    await words(p, 2, 20, 1);
    await p.keyboard.press('n');
    await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
    const longText = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}: the sea carries every mark forward along the margin.`).join('\n');
    await p.evaluate((txt) => {
      const nt = document.activeElement;
      nt.textContent = txt;
      nt.dispatchEvent(new Event('input', { bubbles: true }));
      const r = document.createRange();
      r.selectNodeContents(nt);
      r.collapse(false);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }, longText);
    await p.waitForTimeout(100);
    for (let i = 0; i < 12; i++) await p.keyboard.press('ArrowUp');
    // Put the caret comfortably in view in the middle of the viewport.
    const before = await p.evaluate(() => {
      const sel = getSelection();
      const cr = sel.getRangeAt(0).getBoundingClientRect();
      const sc = document.querySelector('.page-run');
      sc.scrollTop += cr.top - innerHeight * 0.45;
      const cr2 = sel.getRangeAt(0).getBoundingClientRect();
      return { scrollTop: sc.scrollTop, caretY: Math.round(cr2.top) };
    });
    await p.keyboard.type(' added in the middle\nextra line here');
    await p.waitForTimeout(100);
    const after = await p.evaluate(() => {
      const cr = getSelection().getRangeAt(0).getBoundingClientRect();
      return { scrollTop: document.querySelector('.page-run').scrollTop, caretY: Math.round(cr.top) };
    });
    ok(Math.abs(after.scrollTop - before.scrollTop) <= 4, `editing middle of tall note jumped scrollTop from ${before.scrollTop} to ${after.scrollTop}`);
    ok(Math.abs(after.caretY - before.caretY) <= 40, `caret jumped from ${before.caretY} to ${after.caretY}`);
    await p.close();
  }),
]);
