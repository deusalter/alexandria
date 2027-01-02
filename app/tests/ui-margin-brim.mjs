// In a facing-page margin that overflows (.brim), typing a long note scrolls the active editor and Remove button
// into sight instead of clipping them off the bottom, and the brimming margin carries soft top/bottom scroll fades.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';

const t = await openReader([]);
const dir = path.join(t.dir, 'books', 'w-brim-typing');
fs.mkdirSync(path.join(dir, 'text'), { recursive: true });
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
  id: 'w-brim-typing',
  title: 'Northern Soundings',
  author: 'H. Vance',
  language: 'English',
}));

const sentences = [
  'The harbour bell sounded twice before the morning tide turned across the stone breakwater, while the lanterns along the western quay still burned pale against the grey salt mist.',
  'Old mariners watched the shoal buoy dip beneath the cross-current and recorded each sounding in the leather ledger beside the watch-house stair.',
  'Between the inner basin and the outer channel a narrow shelf of shingle shifted after every equinox, compelling the pilots to reckon their bearings by lantern and lead-line alike.',
];
fs.writeFileSync(path.join(dir, 'text', '001.json'), JSON.stringify({
  id: 't-brim-typing-1',
  workId: 'w-brim-typing',
  title: 'Chapter One',
  n: 1,
  blocks: Array.from({ length: 24 }, (_, i) => ({
    id: `t-brim-typing-1:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Section ${i + 1}. ${sentences[i % 3]} ${sentences[(i + 1) % 3]}`,
  })),
  footnotes: [],
}));
fs.writeFileSync(path.join(dir, 'text', '002.json'), JSON.stringify({
  id: 't-brim-typing-2',
  workId: 'w-brim-typing',
  title: 'Chapter Two',
  n: 2,
  blocks: Array.from({ length: 24 }, (_, i) => ({
    id: `t-brim-typing-2:${i + 1}`,
    n: i + 1,
    kind: 'p',
    text: `Passage ${i + 1}. ${sentences[i % 3]} ${sentences[(i + 1) % 3]}`,
  })),
  footnotes: [],
}));
await t.restart();

const settle = (p) => p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));

try {
  await t.runner.check('typing a long note in a facing-page margin scrolls the editor and Remove into view and fades brimming edges', async () => {
    for (const [theme, light] of [['proof', 'night'], ['mordant', 'day'], ['legenda', 'night']]) {
      const p = await t.page('#reader/t-brim-typing-1', { w: 1920, h: 1080, query: `?theme=${theme}&light=${light}` });
      await p.evaluate(async () => {
        const res = await fetch('/api/annotations?textId=t-brim-typing-1').then((r) => r.json());
        for (const a of (Array.isArray(res) ? res : res.items || res.annotations || [])) {
          await fetch('/api/annotations/' + encodeURIComponent(a.id), { method: 'DELETE' });
        }
      });
      await p.evaluate(() => window.AX.state.page.flow.setType({ size: 20, turned: true }));
      await settle(p);
      await p.keyboard.press('ArrowRight');
      await settle(p);

      const visLeft = await p.evaluate(() => {
        const col = document.querySelector('.book.turned .column').getBoundingClientRect();
        const mid = col.left + col.width / 2;
        return [...document.querySelectorAll('[data-block]')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.left >= col.left - 4 && r.left < mid - 10 && r.top >= col.top - 4 && r.bottom <= col.bottom + 4;
        }).map((b) => b.dataset.block);
      });
      ok(visLeft.length >= 3, `${theme}: need >=3 visible left-page blocks`);

      // Seed 3 notes on the upper paragraphs so the 4th long note triggers .margin.brim.
      for (let i = 0; i < 3; i++) {
        await p.evaluate(async ({ block, i }) => {
          await fetch('/api/annotations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              textId: 't-brim-typing-1',
              block,
              start: 11,
              end: 27,
              quote: 'harbour bell',
              kind: 'note',
              note: `Earlier note #${i + 1} on the upper passage of this page.`,
            }),
          });
        }, { block: visLeft[i], i });
      }
      await p.evaluate(() => window.AX.store.set('type', { size: 20, turned: true }));
      await p.reload();
      await p.waitForSelector('.book.turned.spread');
      await settle(p);
      // Ensure we are on the spread showing visLeft[0]
      const onTargetSpread = () => p.evaluate((id) => {
        const col = document.querySelector('.book.turned .column').getBoundingClientRect();
        const b = document.querySelector(`[data-block="${id}"]`);
        const r = b?.getBoundingClientRect();
        return Boolean(r && r.width > 0 && r.left >= col.left - 4 && r.right <= col.right + 4);
      }, visLeft[0]);
      if (!await onTargetSpread()) {
        await p.keyboard.press('ArrowRight');
        await settle(p);
      }
      const targetBlock = visLeft[Math.min(3, visLeft.length - 1)];
      const pickWord = await p.evaluate((id) => {
        const txt = document.querySelector(`[data-block="${id}"]`)?._text || '';
        return txt.includes('leather ledger') ? 'leather ledger' : (txt.includes('western quay') ? 'western quay' : 'equinox');
      }, targetBlock);
      await select(p, targetBlock, pickWord);
      await p.waitForSelector('.selbar:not([hidden]) button:text-is("Note")');
      await p.click('.selbar button:text-is("Note")');
      await p.waitForFunction(() => document.activeElement?.matches('.book .margin .note .nt'));

      const longText = 'This long note traces the acoustic motif across the estuary. '.repeat(16).trim();
      await p.keyboard.type(longText, { delay: 0 });
      await settle(p);

      const state = await p.evaluate(() => {
        const nt = document.activeElement;
        const note = nt?.closest('.note');
        const margin = note?.closest('.margin');
        const nr = note?.getBoundingClientRect();
        const mr = margin?.getBoundingClientRect();
        const remove = note?.querySelector('.note-acts button');
        const rr = remove?.getBoundingClientRect();
        return {
          brim: Boolean(margin?.classList.contains('brim')),
          scrollTop: margin?.scrollTop || 0,
          hasTopFade: Boolean(margin?.hasAttribute('data-scroll-top')),
          hasBotFade: Boolean(margin?.hasAttribute('data-scroll-bottom')),
          noteBottom: nr ? Math.round(nr.bottom) : 0,
          removeBottom: rr ? Math.round(rr.bottom) : 0,
          marginBottom: mr ? Math.round(mr.bottom) : 0,
        };
      });
      equal(state.brim, true, `${theme}: margin enters brim for long note: ${JSON.stringify(state)}`);
      ok(state.scrollTop > 0, `${theme}: brimming margin scrolled down as long note grew: ${JSON.stringify(state)}`);
      equal(state.hasTopFade, true, `${theme}: scrolled brim shows top fade marker: ${JSON.stringify(state)}`);
      ok(state.removeBottom <= state.marginBottom + 2, `${theme}: active note and Remove button remain inside brim clip: ${JSON.stringify(state)}`);

      // Scrolling back to top switches fade markers to bottom fade.
      await p.evaluate(() => {
        const m = document.activeElement?.closest('.margin') || document.querySelector('.book .margin.brim');
        if (m) m.scrollTop = 0;
      });
      await settle(p);
      const topState = await p.evaluate(() => {
        const m = document.activeElement?.closest('.margin') || document.querySelector('.book .margin.brim');
        return { brim: Boolean(m?.classList.contains('brim')), hasTopFade: Boolean(m?.hasAttribute('data-scroll-top')), hasBotFade: Boolean(m?.hasAttribute('data-scroll-bottom')) };
      });
      equal(topState, { brim: true, hasTopFade: false, hasBotFade: true }, `${theme}: at top of brim, bottom fade marker is active`);

      await p.keyboard.press('Escape');
      await p.context().close();
    }
  });

  await t.runner.check('clicking the first, middle, or last line of a note longer than the page keeps the clicked line in sight (folded and open, 1920x1080 and 1280x800)', async () => {
    const hugeNote = Array.from({ length: 42 }, (_, i) => `Line ${String(i + 1).padStart(2, '0')}: soundings taken off the western mole at slack water.`).join('\n');
    for (const [w, h, size, theme, light] of [[1920, 1080, 20, 'proof', 'night'], [1280, 800, 20, 'mordant', 'day']]) {
      const p = await t.page('#reader/t-brim-typing-2', { w, h, query: `?theme=${theme}&light=${light}` });
      await p.evaluate(async () => {
        for (const a of [...(window.ALEXANDRIA?.annotations || [])].filter((x) => x.textId === 't-brim-typing-2')) {
          await fetch('/api/annotations/' + encodeURIComponent(a.id), { method: 'DELETE' });
        }
      });
      await p.evaluate((sz) => window.AX.state.page.flow.setType({ size: sz, turned: true }), size);
      await settle(p);
      await p.keyboard.press('ArrowRight');
      await settle(p);

      // Find the first visible block on the open page; if narrow, use scrolled mode where margins stand beside the text.
      const target = await p.evaluate(() => {
        const book = document.querySelector('.book[data-text="t-brim-typing-2"]');
        const narrow = book?.classList.contains('narrow');
        const col = book?.querySelector('.column')?.getBoundingClientRect();
        const spread = book?.classList.contains('spread');
        const mid = col ? (spread ? col.left + col.width / 2 : col.right) : 0;
        const blocks = col ? [...book.querySelectorAll('[data-block]')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.left >= col.left - 4 && r.left < mid - 10 && r.top >= col.top - 4 && r.bottom <= col.bottom + 4;
        }) : [];
        return { narrow: Boolean(narrow), block: blocks[0]?.dataset.block || 't-brim-typing-2:1' };
      });
      const turned = !target.narrow;
      const blockId = turned ? target.block : 't-brim-typing-2:1';
      await p.evaluate(async ({ block, note }) => {
        await fetch('/api/annotations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            textId: 't-brim-typing-2',
            block,
            start: 11,
            end: 27,
            quote: 'harbour bell',
            kind: 'note',
            note,
          }),
        });
      }, { block: blockId, note: hugeNote });
      await p.evaluate(({ sz, turned }) => window.AX.store.set('type', { size: sz, turned }), { sz: size, turned });
      await p.evaluate(() => window.AX.store.settled());
      await p.reload();
      await p.waitForSelector('.book[data-text="t-brim-typing-2"] .column [data-block]');
      await p.evaluate(({ sz, turned }) => window.AX.state.page.flow.setType({ size: sz, turned }), { sz: size, turned });
      await settle(p);
      if (turned) {
        const onTarget = () => p.evaluate((id) => {
          const book = document.querySelector('.book[data-text="t-brim-typing-2"]');
          const col = book?.querySelector('.column')?.getBoundingClientRect();
          const b = book?.querySelector(`[data-block="${id}"]`);
          const r = b?.getBoundingClientRect();
          return Boolean(col && r && r.width > 0 && r.left >= col.left - 4 && r.right <= col.right + 4);
        }, blockId);
        for (let tries = 0; tries < 4 && !(await onTarget()); tries++) {
          await p.keyboard.press('ArrowRight');
          await settle(p);
        }
      } else {
        await p.evaluate(() => {
          const b = document.querySelector('.book[data-text="t-brim-typing-2"] [data-block="t-brim-typing-2:1"]');
          b?.scrollIntoView({ block: 'start' });
        });
        await settle(p);
      }
      await p.waitForSelector('.book[data-text="t-brim-typing-2"] .margin .note .nt');
      await settle(p);

      const measureLine = (needle) => p.evaluate((needle) => {
        const nt = [...document.querySelectorAll('.book[data-text="t-brim-typing-2"] .margin .note .nt')].find((el) => el.getBoundingClientRect().height > 0);
        const margin = nt?.closest('.margin');
        if (!nt || !margin) return null;
        const w = document.createTreeWalker(nt, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const idx = n.data.indexOf(needle);
          if (idx < 0) continue;
          const r = document.createRange();
          r.setStart(n, idx);
          r.setEnd(n, idx + Math.min(8, needle.length));
          const cr = r.getClientRects()[0] || r.getBoundingClientRect();
          const mr = margin.getBoundingClientRect();
          const lh = parseFloat(getComputedStyle(nt).lineHeight) * (nt.currentCSSZoom || 1) || 24;
          return { x: cr.left + 8, y: cr.top + cr.height / 2, top: cr.top, bottom: cr.bottom, lh, mTop: mr.top, mBottom: mr.bottom, scrollTop: margin.scrollTop, folded: nt.closest('.note').classList.contains('folded') };
        }
        return null;
      }, needle);

      // 1. Folded (or resting) note: click its first line — caret stays in sight and clicked line moves by <= 1 line.
      const beforeFirst = await measureLine('Line 01:');
      ok(beforeFirst, `${w}x${h}: found Line 01 in note`);
      await p.mouse.click(beforeFirst.x, beforeFirst.y);
      await settle(p);
      const afterFirst = await p.evaluate(() => {
        const nt = [...document.querySelectorAll('.book[data-text="t-brim-typing-2"] .margin .note .nt')].find((el) => el.getBoundingClientRect().height > 0);
        const margin = nt.closest('.margin');
        const mr = margin.getBoundingClientRect();
        const sel = getSelection();
        const cr = sel.rangeCount ? (sel.getRangeAt(0).getClientRects()[0] || sel.getRangeAt(0).getBoundingClientRect()) : null;
        const w = document.createTreeWalker(nt, NodeFilter.SHOW_TEXT);
        let lineTop = null;
        let n;
        while ((n = w.nextNode())) {
          const idx = n.data.indexOf('Line 01:');
          if (idx >= 0) {
            const r = document.createRange();
            r.setStart(n, idx); r.setEnd(n, idx + 6);
            lineTop = (r.getClientRects()[0] || r.getBoundingClientRect()).top;
            break;
          }
        }
        return {
          focused: document.activeElement === nt,
          caretTop: cr ? cr.top : null,
          caretBottom: cr ? cr.bottom : null,
          lineTop,
          mTop: mr.top,
          mBottom: mr.bottom,
          scrollTop: margin.scrollTop,
        };
      });
      equal(afterFirst.focused, true, `${w}x${h} folded first line: note focused`);
      ok(afterFirst.caretTop !== null && afterFirst.caretTop >= Math.max(0, afterFirst.mTop) - 2 && afterFirst.caretBottom <= Math.min(h, afterFirst.mBottom) + 2,
        `${w}x${h} folded first line: caret stays in sight: ${JSON.stringify(afterFirst)}`);
      ok(Math.abs(afterFirst.lineTop - beforeFirst.top) <= beforeFirst.lh + 2,
        `${w}x${h} folded first line moved by <= 1 line (before=${Math.round(beforeFirst.top)}, after=${Math.round(afterFirst.lineTop)}, lh=${Math.round(beforeFirst.lh)})`);

      // 2. Open note: scroll to a middle line and the last line, click each — clicked line moves by <= 1 line.
      for (const [label, needle, scrollFrac] of [['middle', 'Line 20:', 0.45], ['last', 'Line 42:', 1]]) {
        await p.evaluate((frac) => {
          const nt = [...document.querySelectorAll('.book[data-text="t-brim-typing-2"] .margin .note .nt')].find((el) => el.getBoundingClientRect().height > 0);
          const m = nt?.closest('.margin');
          if (m && m.classList.contains('brim')) m.scrollTop = Math.round((m.scrollHeight - m.clientHeight) * frac);
          else if (nt && nt.scrollHeight > nt.clientHeight + 2) nt.scrollTop = Math.round((nt.scrollHeight - nt.clientHeight) * frac);
          else {
            const sc = document.querySelector('.page-run');
            if (sc && nt) {
              const nr = nt.getBoundingClientRect();
              sc.scrollTop += Math.round(nr.top + nr.height * frac - window.innerHeight * 0.5);
            }
          }
        }, scrollFrac);
        await settle(p);
        const before = await measureLine(needle);
        ok(before, `${w}x${h} open ${label}: found ${needle}`);
        await p.mouse.click(before.x, before.y);
        await settle(p);
        const after = await measureLine(needle);
        const caret = await p.evaluate(() => {
          const nt = [...document.querySelectorAll('.book[data-text="t-brim-typing-2"] .margin .note .nt')].find((el) => el.getBoundingClientRect().height > 0);
          const m = nt.closest('.margin');
          const mr = m.getBoundingClientRect();
          const sel = getSelection();
          const cr = sel.rangeCount ? (sel.getRangeAt(0).getClientRects()[0] || sel.getRangeAt(0).getBoundingClientRect()) : null;
          return { focused: document.activeElement === nt, top: cr?.top ?? null, bottom: cr?.bottom ?? null, mTop: mr.top, mBottom: mr.bottom };
        });
        equal(caret.focused, true, `${w}x${h} open ${label}: note focused`);
        ok(Math.abs(after.top - before.top) <= before.lh + 2,
          `${w}x${h} open ${label} line moved by <= 1 line (before=${Math.round(before.top)}, after=${Math.round(after.top)}, lh=${Math.round(before.lh)})`);
      }

      await p.context().close();
    }
  });
} finally {
  await t.finish();
}
