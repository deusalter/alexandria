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

  () => check('pressing your own highlight never moves the text (short note above edge; long note at top, middle, bottom, and above edge; scrolled and facing; 1280 and 1920)', async () => {
    const longNote = Array.from({ length: 45 }, (_, i) => `Line ${i + 1}: steady water along the margin keeps the prose still.`).join('\n');

    // 1. Scrolled reading at 1280x800 and 1920x1080
    for (const [w, h, chShort, chLong] of [[1280, 800, 8, 9], [1920, 1080, 10, 11]]) {
      // 1a. One-line note on a long paragraph whose highlight starts above the top edge.
      const ps = await open(chShort, { w, h, theme: 'mordant', light: 'day' });
      await ps.waitForSelector('.book.scrolled .blk');
      const longPara = await ps.evaluate((ch) => {
        const book = document.querySelector(`.book[data-text="t-moby-dick-${ch}"]`);
        const ps = [...book.querySelectorAll('p.blk')].filter((el) => (el._text || '').length > 400);
        const target = ps[0] || book.querySelector('p.blk');
        target.scrollIntoView({ block: 'center' });
        const r = document.createRange();
        r.selectNodeContents(target);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        return target.dataset.block;
      }, chShort);
      await ps.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
      await ps.locator('.selbar button', { hasText: /^Note$/ }).click();
      await ps.waitForFunction(() => document.activeElement?.classList.contains('nt'));
      await ps.keyboard.type('One-line note.');
      await ps.keyboard.press('Escape');
      await ps.waitForFunction(() => !document.activeElement?.classList.contains('nt'));
      await until(() => kept(chShort).some((a) => a.note === 'One-line note.'), `scrolled ${w}x${h} short note saved`);

      const shortClick = await ps.evaluate((bid) => {
        const sc = document.querySelector('.page-run');
        const mks = [...document.querySelectorAll(`[data-block="${bid}"] mark.hl`)];
        const all0 = mks.flatMap((m) => [...m.getClientRects()]).filter((q) => q.width > 4 && q.height > 4);
        const top0 = Math.min(...all0.map((q) => q.top));
        const bot0 = Math.max(...all0.map((q) => q.bottom));
        const h0 = bot0 - top0;
        // Scroll so the highlight begins above the top edge while its lower lines stay visible.
        sc.scrollTop += top0 + Math.max(20, Math.min(Math.round(h0 * 0.45), 110));
        const all1 = mks.flatMap((m) => [...m.getClientRects()]).filter((q) => q.width > 4 && q.height > 4);
        const top1 = Math.min(...all1.map((q) => q.top));
        const hit = all1.find((q) => q.width > 8 && q.height > 4 && q.top >= 16 && q.bottom <= innerHeight - 64);
        return hit ? { x: Math.round(hit.left + hit.width / 2), y: Math.round(hit.top + hit.height / 2), scrollBefore: sc.scrollTop, markTop: Math.round(top1) } : null;
      }, longPara);
      ok(shortClick && shortClick.markTop < 0, `scrolled ${w}x${h} short note: highlight starts above top edge (${JSON.stringify(shortClick)})`);
      await ps.mouse.click(shortClick.x, shortClick.y);
      await ps.waitForTimeout(80);
      const shortAfter = await ps.evaluate((ch) => {
        const sc = document.querySelector('.page-run');
        const note = document.querySelector(`.book[data-text="t-moby-dick-${ch}"] .margin .note`);
        const nr = note?.getBoundingClientRect();
        const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
        return {
          scrollAfter: sc.scrollTop,
          noteTop: nr ? Math.round(nr.top) : null,
          noteBot: nr ? Math.round(nr.bottom) : null,
          footTop: foot && foot.height > 0 ? Math.round(foot.top) : innerHeight,
        };
      }, chShort);
      ok(Math.abs(shortAfter.scrollAfter - shortClick.scrollBefore) <= 0.5, `scrolled ${w}x${h} short note above edge moved text ${shortClick.scrollBefore} -> ${shortAfter.scrollAfter}`);
      ok(shortAfter.noteTop >= 0 && shortAfter.noteBot <= shortAfter.footTop + 2, `scrolled ${w}x${h} short note opened in sight: ${JSON.stringify(shortAfter)}`);
      await ps.close();

      // 1b. Note longer than the window: press highlight at top, middle, bottom, and starting above top edge.
      const pl = await open(chLong, { w, h, theme: 'mordant', light: 'day' });
      await pl.waitForSelector('.book.scrolled .blk');
      const tallPara = await pl.evaluate((ch) => {
        const book = document.querySelector(`.book[data-text="t-moby-dick-${ch}"]`);
        const ps = [...book.querySelectorAll('p.blk')].filter((el) => (el._text || '').length > 400);
        const target = ps[0] || book.querySelector('p.blk');
        target.scrollIntoView({ block: 'center' });
        const r = document.createRange();
        r.selectNodeContents(target);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        return target.dataset.block;
      }, chLong);
      await pl.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
      await pl.locator('.selbar button', { hasText: /^Note$/ }).click();
      await pl.waitForFunction(() => document.activeElement?.classList.contains('nt'));
      await pl.evaluate((txt) => {
        const nt = document.activeElement;
        nt.textContent = txt;
        nt.dispatchEvent(new Event('input', { bubbles: true }));
      }, longNote);
      await pl.keyboard.press('Escape');
      await pl.waitForFunction(() => !document.activeElement?.classList.contains('nt'));
      await until(() => kept(chLong).some((a) => a.note && a.note.includes('Line 45:')), `scrolled ${w}x${h} tall note saved`);

      for (const [posName, targetY] of [
        ['top', 110],
        ['middle', Math.round(h * 0.45)],
        ['bottom', h - 180],
        ['above-edge', 'above'],
      ]) {
        // Reset note to closed before each position so every press opens it fresh.
        await pl.evaluate((ch) => {
          const nt = document.querySelector(`.book[data-text="t-moby-dick-${ch}"] .margin .note .nt`);
          nt?.focus({ preventScroll: true });
        }, chLong);
        await pl.keyboard.press('Escape');
        await pl.waitForFunction(() => !document.activeElement?.classList.contains('nt'));
        const clickInfo = await pl.evaluate(([bid, want]) => {
          const sc = document.querySelector('.page-run');
          const mks = [...document.querySelectorAll(`[data-block="${bid}"] mark.hl`)];
          const all0 = mks.flatMap((m) => [...m.getClientRects()]).filter((q) => q.width > 4 && q.height > 4);
          const top0 = Math.min(...all0.map((q) => q.top));
          const bot0 = Math.max(...all0.map((q) => q.bottom));
          const h0 = bot0 - top0;
          const wantY = want === 'above' ? -Math.max(20, Math.min(Math.round(h0 * 0.45), 70)) : want;
          sc.scrollTop = Math.max(0, sc.scrollTop + top0 - wantY);
          const all1 = mks.flatMap((m) => [...m.getClientRects()]).filter((q) => q.width > 4 && q.height > 4);
          const top1 = Math.min(...all1.map((q) => q.top));
          const hit = all1.find((q) => q.width > 8 && q.height > 4 && q.top >= 16 && q.bottom <= innerHeight - 64);
          return hit ? { x: Math.round(hit.left + hit.width / 2), y: Math.round(hit.top + hit.height / 2), scrollBefore: sc.scrollTop, markTop: Math.round(top1) } : null;
        }, [tallPara, targetY]);
        ok(clickInfo, `scrolled ${w}x${h} tall note (${posName}): found clickable rect`);
        if (posName === 'above-edge') ok(clickInfo.markTop < 0, `scrolled ${w}x${h} tall note (above-edge): highlight starts above top edge (${clickInfo.markTop})`);
        await pl.mouse.click(clickInfo.x, clickInfo.y);
        await pl.waitForTimeout(80);
        const after = await pl.evaluate((ch) => {
          const sc = document.querySelector('.page-run');
          const note = document.querySelector(`.book[data-text="t-moby-dick-${ch}"] .margin .note`);
          const nr = note?.getBoundingClientRect();
          return {
            scrollAfter: sc.scrollTop,
            noteTop: nr ? Math.round(nr.top) : null,
            noteH: nr ? Math.round(nr.height) : 0,
          };
        }, chLong);
        ok(Math.abs(after.scrollAfter - clickInfo.scrollBefore) <= 0.5, `scrolled ${w}x${h} tall note (${posName}) moved text ${clickInfo.scrollBefore} -> ${after.scrollAfter}`);
        ok(after.noteTop >= 0 && after.noteTop <= 140, `scrolled ${w}x${h} tall note (${posName}) starts in sight at top edge: ${JSON.stringify(after)}`);
      }
      await pl.close();
    }

    // 2. Facing pages at 1280x800 and 1920x1080: long note near top, middle, and bottom never moves the spread or text.
    for (const [w, h, ch] of [[1280, 800, 3], [1920, 1080, 4]]) {
      const pf = await open(ch, { w, h, theme: 'mordant', light: 'day' });
      await pf.evaluate(() => AX.state.page.flow.setType({ turned: true }));
      await pf.waitForSelector('.book.turned.spread .blk');
      await pf.keyboard.press('ArrowRight');
      await pf.waitForTimeout(120);

      // Pick three visible blocks on the current spread (top, middle, bottom) whose opening words sit on this spread.
      const targets = await pf.evaluate(async () => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const P = AX.state.page.flow.active;
        const col = P.col.getBoundingClientRect();
        const list = [...P.col.querySelectorAll('p.blk')].map((el) => {
          if ((el._text || '').length < 40) return null;
          const r = rangeOf(el, 0, 28)?.getClientRects?.()[0];
          return r && r.width > 8 && r.height > 4 && r.left >= col.left && r.right <= col.right && r.top >= col.top && r.bottom <= col.bottom
            ? { id: el.dataset.block, top: r.top }
            : null;
        }).filter(Boolean).sort((a, b) => a.top - b.top);
        if (!list.length) return [];
        const pick = [list[0], list[Math.floor(list.length / 2)], list[list.length - 1]];
        return [...new Map(pick.map((x) => [x.id, x])).values()].map((x) => x.id);
      });
      ok(targets.length >= 1, `facing ${w}x${h}: found visible paragraphs on spread`);

      for (const bid of targets) {
        await pf.evaluate(async (id) => {
          const { rangeOf } = await import('/ui/reader/offsets.js');
          const el = document.querySelector(`[data-block="${id}"]`);
          const r = rangeOf(el, 0, Math.min(28, el._text.length));
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          document.dispatchEvent(new Event('selectionchange'));
        }, bid);
        await pf.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
        await pf.locator('.selbar button', { hasText: /^Note$/ }).click();
        await pf.waitForFunction(() => document.activeElement?.classList.contains('nt'));
        await pf.evaluate((txt) => {
          const nt = document.activeElement;
          nt.textContent = txt;
          nt.dispatchEvent(new Event('input', { bubbles: true }));
        }, longNote);
        await pf.keyboard.press('Escape');
        await pf.waitForFunction(() => !document.activeElement?.classList.contains('nt'));
      }

      for (const bid of targets) {
        const before = await pf.evaluate((id) => {
          const P = AX.state.page.flow.active;
          const el = P.col.querySelector(`[data-block="${id}"]`);
          const mks = [...el.querySelectorAll('mark.hl')];
          const er = el.getBoundingClientRect();
          const col = P.col.getBoundingClientRect();
          const hit = mks.flatMap((m) => [...m.getClientRects()]).find((r) => r.width > 8 && r.height > 4 && r.left >= col.left && r.right <= col.right && r.top >= col.top && r.bottom <= col.bottom);
          return {
            sheet: AX.state.page.flow.active?.sheet,
            x: er.left,
            y: er.top,
            clickX: hit ? Math.round(hit.left + hit.width / 2) : null,
            clickY: hit ? Math.round(hit.top + hit.height / 2) : null,
          };
        }, bid);
        ok(before.clickX != null, `facing ${w}x${h} ${bid}: highlight has visible hit box`);
        await pf.mouse.click(before.clickX, before.clickY);
        await pf.waitForTimeout(80);
        const after = await pf.evaluate((id) => {
          const P = AX.state.page.flow.active;
          const el = P.col.querySelector(`[data-block="${id}"]`);
          const er = el.getBoundingClientRect();
          const leaf = document.querySelector('.reference-leaf:not([hidden])');
          const note = leaf || P.page.querySelector('.margin .note:not([hidden])');
          const nr = note?.getBoundingClientRect();
          return {
            sheet: AX.state.page.flow.active?.sheet,
            x: er.left,
            y: er.top,
            visible: Boolean(nr && nr.width > 0 && nr.height > 0 && nr.top < innerHeight && nr.bottom > 0),
          };
        }, bid);
        equal(after.sheet, before.sheet, `facing ${w}x${h} ${bid}: pressing long-note highlight keeps spread`);
        ok(Math.abs(after.x - before.x) <= 0.5 && Math.abs(after.y - before.y) <= 0.5, `facing ${w}x${h} ${bid}: pressing highlight moved text dx=${(after.x - before.x).toFixed(1)} dy=${(after.y - before.y).toFixed(1)}`);
        ok(after.visible, `facing ${w}x${h} ${bid}: note opens in sight`);
        if (await pf.locator('.reference-leaf:not([hidden])').count()) await pf.keyboard.press('Escape');
      }
      await pf.close();
    }
  }),

  () => check('scrolled 1920: typing a long note near the foot keeps earlier notes above it in mark order and scrolls inside itself', async () => {
    const p = await open(15, { w: 1920, h: 1080, theme: 'mordant', light: 'day' });
    const book = '.book[data-text="t-moby-dick-15"]';
    await p.waitForSelector(book + ' p.blk');

    // Find 4 distinct paragraphs and seed resting notes on the first 3.
    const paras = await p.evaluate((sel) => [...document.querySelectorAll(sel + ' p.blk')].filter((el) => (el._text || '').length > 40).slice(0, 5).map((el) => el.dataset.block), book);
    ok(paras.length >= 4, 'need at least 4 paragraphs');
    for (let i = 0; i < 3; i++) {
      await p.evaluate(async ([bid, idx]) => {
        const { rangeOf } = await import('/ui/reader/offsets.js');
        const el = document.querySelector(`[data-block="${bid}"]`);
        const r = rangeOf(el, 0, 20);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
      }, [paras[i], i]);
      await p.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
      await p.locator('.selbar button', { hasText: /^Note$/ }).click();
      await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));
      await p.keyboard.type(`Earlier note ${i + 1} on paragraph ${i + 1}.`);
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.activeElement?.classList.contains('nt'));
    }

    // Position the 4th paragraph near the foot of the window and begin a long note there.
    const footPara = paras[3];
    const scrollBefore = await p.evaluate(async (bid) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const sc = document.querySelector('.page-run');
      const el = document.querySelector(`[data-block="${bid}"]`);
      const er = el.getBoundingClientRect();
      sc.scrollTop = Math.max(0, sc.scrollTop + er.top - (innerHeight - 200));
      const r = rangeOf(el, 0, 20);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
      return sc.scrollTop;
    }, footPara);
    await p.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
    await p.locator('.selbar button', { hasText: /^Note$/ }).click();
    await p.waitForFunction(() => document.activeElement?.classList.contains('nt'));

    // Type 38 lines so the note exceeds window height and must scroll inside itself.
    const lines = Array.from({ length: 38 }, (_, i) => `Foot line ${i + 1}: steady water along the margin keeps earlier notes above it.`).join('\n');
    await p.evaluate((txt) => {
      const nt = document.activeElement;
      nt.textContent = txt;
      nt.dispatchEvent(new Event('input', { bubbles: true }));
      const r = document.createRange();
      r.selectNodeContents(nt);
      r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }, lines);
    await p.keyboard.type('\nFoot line 39: last line typed.');
    await p.waitForTimeout(100);

    const state = await p.evaluate((sel) => {
      const sc = document.querySelector('.page-run');
      const foot = document.querySelector('.read-foot')?.getBoundingClientRect();
      const footTop = foot && foot.height > 0 ? Math.min(innerHeight, foot.top) : innerHeight;
      const notes = [...document.querySelectorAll(sel + ' .margin .note')].filter((el) => !el.hidden);
      const active = document.activeElement?.closest('.note');
      const nt = active?.querySelector('.nt');
      const selObj = getSelection();
      const cr = selObj?.rangeCount ? selObj.getRangeAt(0).getBoundingClientRect() : null;
      const rects = notes.map((el) => {
        const r = el.getBoundingClientRect();
        return { text: el.querySelector('.nt')?.innerText.slice(0, 20), isActive: el === active, top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
      });
      return {
        scrollAfter: sc.scrollTop,
        footTop: Math.round(footTop),
        activeIndex: rects.findIndex((x) => x.isActive),
        activeTop: rects.find((x) => x.isActive)?.top ?? null,
        activeBottom: rects.find((x) => x.isActive)?.bottom ?? null,
        caretTop: cr ? Math.round(cr.top) : null,
        caretBottom: cr ? Math.round(cr.bottom) : null,
        ntScrollHeight: nt?.scrollHeight || 0,
        ntClientHeight: nt?.clientHeight || 0,
        rects,
      };
    }, book);

    ok(Math.abs(state.scrollAfter - scrollBefore) <= 1, `typing long note near foot moved prose ${scrollBefore} -> ${state.scrollAfter}`);
    equal(state.activeIndex, 3, `active note must stay last in mark order (index 3): ${JSON.stringify(state.rects)}`);
    for (let i = 0; i < state.rects.length - 1; i++) {
      ok(state.rects[i].bottom <= state.rects[i + 1].top + 1, `earlier note ${i} must stay above note ${i + 1} without overlap: ${JSON.stringify(state.rects)}`);
    }
    ok(state.activeTop >= 0 && state.activeBottom <= state.footTop + 2, `active note stays inside window [${0}, ${state.footTop}]: ${JSON.stringify(state)}`);
    ok(state.caretTop >= state.activeTop - 2 && state.caretBottom <= state.activeBottom + 2, `caret stays visible inside capped note: ${JSON.stringify(state)}`);
    ok(state.ntScrollHeight > state.ntClientHeight + 10, `long note scrolls inside itself: scrollHeight=${state.ntScrollHeight} clientHeight=${state.ntClientHeight}`);

    // Closing the note returns earlier notes to their marks.
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.activeElement?.classList.contains('nt'));
    await p.waitForTimeout(80);
    const closed = await p.evaluate((sel) => {
      const notes = [...document.querySelectorAll(sel + ' .margin .note')].filter((el) => !el.hidden);
      return notes.map((el) => ({ isOpen: el.classList.contains('is-open'), top: Math.round(el.getBoundingClientRect().top) }));
    }, book);
    ok(closed.every((x) => !x.isOpen), `closed notes clear is-open: ${JSON.stringify(closed)}`);
    await p.close();
  }),
]);
