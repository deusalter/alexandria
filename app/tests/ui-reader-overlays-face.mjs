// Every overlay laid over the Reader's words must be laid again when a new theme's typeface arrives late:
// the line beside a keyboard-chosen sentence, the bar over chosen words (and a clicked mark), marks & margin notes/tethers,
// the leaf beside a looked-up word, and the glowing sentence while it is read aloud.
import { openReader, equal, ok, select } from './helpers/reader.mjs';
import { press, until } from './helpers/reader-sentence.mjs';
import { voices } from './helpers/voices.mjs';

const t = await openReader(), { check } = t.runner;

async function holdFaces(p) {
  let holding = false;
  const waiters = [], urls = [];
  const route = async (r) => {
    if (!holding) return r.continue();
    urls.push(r.request().url());
    await new Promise((resolve) => waiters.push(resolve));
    await r.continue().catch(() => {});
  };
  await p.route(/\/ui\/fonts\/.*\.(woff2?|ttf|otf)(\?|$)/i, route);
  return {
    hold() { holding = true; urls.length = 0; },
    get held() { return urls; },
    async release() {
      holding = false;
      for (const go of waiters.splice(0)) go();
      await p.evaluate(() => document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))));
    },
    async done() {
      holding = false;
      for (const go of waiters.splice(0)) go();
      await p.unroute(/\/ui\/fonts\/.*\.(woff2?|ttf|otf)(\?|$)/i, route);
    },
  };
}

await check('a late typeface re-lays the line beside a keyboard-chosen sentence', async () => {
  const p = await t.page('#reader/t-moby-dick-8');
  const gate = await holdFaces(p);
  try {
    await press(p, 'j');
    await press(p, 'j');
    const beside = () => p.evaluate(async () => {
      const { selected, rangeOf } = await import('/ui/reader/offsets.js');
      const x = selected(document.querySelector('.page-run')).parts[0];
      const q = [...rangeOf(x.el, x.start, x.end).getClientRects()].filter((r) => r.width);
      const l = [...document.querySelectorAll('.passage-line')].map((e) => e.getBoundingClientRect());
      if (!l.length || !q.length) return { n: l.length, top: false, bottom: false, off: 999 };
      return {
        n: l.length,
        top: Math.abs(l[0].top - Math.min(...q.map((r) => r.top))) < 2,
        bottom: Math.abs(l[0].bottom - Math.max(...q.map((r) => r.bottom))) < 2,
        off: Math.round(x.el.getBoundingClientRect().left - l[0].right),
      };
    });
    for (const [theme, light] of [['engine', 'day'], ['fairsheet', 'day']]) {
      gate.hold();
      await p.evaluate(([a, b]) => { AX.userSetTheme(a); AX.setLight(b); }, [theme, light]);
      await until(() => gate.held.length > 0, `${theme} font request held`);
      await p.waitForTimeout(80);
      await gate.release();
      let x;
      await until(async () => {
        x = await beside();
        return x.n === 1 && x.top && x.bottom && x.off >= 7 && x.off <= 9;
      }, `passage-line aligned after ${theme} face arrived`).catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(x)); });
    }
  } finally {
    await gate.done();
  }
});

await check('a late typeface repositions the bar over chosen words and over a clicked mark', async () => {
  const p = await t.page('#reader/t-moby-dick-1');
  const gate = await holdFaces(p);
  try {
    const pick = await p.evaluate(async () => {
      const blks = [...document.querySelectorAll('.book[data-text="t-moby-dick-1"] .blk:not(.drop)')].filter((el) => el._text?.length > 80);
      const el = blks[0];
      if (!el) throw new Error('no non-drop paragraph');
      const sc = document.querySelector('.page-run');
      sc.scrollTop += Math.max(0, el.getBoundingClientRect().top - 220);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { id: el.dataset.block, words: el._text.slice(10, 40).trim() };
    });
    await select(p, pick.id, pick.words);
    await p.waitForSelector('.selbar:not([hidden])');
    const barAligned = (kind) => p.evaluate(async ([id, w, k]) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const bar = document.querySelector('.selbar');
      if (!bar || bar.hidden) return { ok: false, why: 'hidden' };
      const b = bar.getBoundingClientRect();
      const el = document.querySelector(`[data-block="${id}"]`);
      const s = el._text.indexOf(w);
      const rects = k === 'mark'
        ? [...(el.querySelector('mark')?.getClientRects() || [])].filter((q) => q.width)
        : [...(rangeOf(el, s, s + w.length)?.getClientRects() || [])].filter((q) => q.width);
      if (!rects.length) return { ok: false, why: 'no anchor' };
      const r = {
        left: Math.min(...rects.map((q) => q.left)),
        right: Math.max(...rects.map((q) => q.right)),
        top: Math.min(...rects.map((q) => q.top)),
        bottom: Math.max(...rects.map((q) => q.bottom)),
      };
      const overlaps = b.left < r.right - 1 && b.right > r.left + 1 && b.top < r.bottom - 1 && b.bottom > r.top + 1;
      const inView = b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight;
      const dx = Math.abs((b.left + b.width / 2) - (r.left + r.right) / 2);
      const dy = Math.abs(b.top - (r.bottom + 8));
      return { ok: !overlaps && inView && dx < 4 && dy < 4, overlaps, inView, dx: +dx.toFixed(1), dy: +dy.toFixed(1), bar: [Math.round(b.left), Math.round(b.top), Math.round(b.bottom)], anchor: [Math.round(r.left), Math.round(r.top), Math.round(r.bottom)] };
    }, [pick.id, pick.words, kind]);

    gate.hold();
    await p.evaluate(() => { AX.userSetTheme('engine'); AX.setLight('day'); });
    await until(() => gate.held.length > 0, 'engine font request held for selection');
    await p.waitForTimeout(80);
    await gate.release();
    let res;
    await until(async () => { res = await barAligned('sel'); return res.ok; }, 'selbar aligned after engine face arrived').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(res)); });

    // Mark the passage, click the mark, and switch theme while its face is held back.
    await p.locator('.selbar button:text-is("Mark")').click();
    await p.waitForSelector('.book[data-text="t-moby-dick-1"] mark.hl');
    await p.evaluate(() => getSelection().removeAllRanges());
    await p.locator('.book[data-text="t-moby-dick-1"] mark.hl').first().click();
    await p.waitForSelector('.selbar:not([hidden])');
    gate.hold();
    await p.evaluate(() => { AX.userSetTheme('fairsheet'); AX.setLight('day'); });
    await until(() => gate.held.length > 0, 'fairsheet font request held for mark');
    await p.waitForTimeout(80);
    await gate.release();
    await until(async () => { res = await barAligned('mark'); return res.ok; }, 'mark selbar aligned after fairsheet face arrived').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(res)); });
  } finally {
    await gate.done();
  }
});

await check('a late typeface re-lays margin notes and their tethers beside moved marks', async () => {
  const p = await t.page('#reader/t-moby-dick-6');
  const gate = await holdFaces(p);
  try {
    const info = await p.evaluate(() => {
      const blks = [...document.querySelectorAll('.book[data-text="t-moby-dick-6"] .blk')].filter((el) => el._text?.length > 80);
      const el = blks[2] || blks[0];
      return { id: el.dataset.block, words: el._text.slice(12, 42).trim() };
    });
    await select(p, info.id, info.words);
    await p.keyboard.press('n');
    await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await p.keyboard.type('Margin note across late typeface');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.book[data-text="t-moby-dick-6"] .tether.you');

    gate.hold();
    await p.evaluate(() => { AX.userSetTheme('engine'); AX.setLight('day'); });
    await until(() => gate.held.length > 0, 'engine font request held for margin note');
    await p.waitForTimeout(80);
    await gate.release();

    const aligned = () => p.evaluate(() => {
      const P = AX.state.page;
      const mark = P.col.querySelector('mark');
      const note = P.right.querySelector('.note');
      const tether = P.tethers.querySelector('path.tether.you');
      if (!mark || !note || !tether) return { ok: false, why: 'missing' };
      const body = P.body.getBoundingClientRect();
      const mr = mark.getBoundingClientRect();
      const nr = note.getBoundingClientRect();
      const d = tether.getAttribute('d') || '';
      const m = d.match(/^M([\d.-]+),([\d.-]+)\s+C[\d.-]+,[\d.-]+\s+[\d.-]+,[\d.-]+\s+([\d.-]+),([\d.-]+)/);
      if (!m) return { ok: false, why: 'bad path ' + d };
      const y1 = parseFloat(m[2]), y2 = parseFloat(m[4]);
      const markY = mr.top - body.top + mr.height / 2;
      const noteY = nr.top - body.top;
      const markDiff = Math.abs(y1 - markY);
      const noteDiff = Math.abs(y2 - (noteY + 11));
      const near = Math.abs(nr.top - mr.top) < 28;
      return { ok: near && markDiff < 6 && noteDiff < 10, near, markDiff: +markDiff.toFixed(1), noteDiff: +noteDiff.toFixed(1) };
    });
    let res;
    await until(async () => { res = await aligned(); return res.ok; }, 'margin note and tether aligned after engine face arrived').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(res)); });
  } finally {
    await gate.done();
  }
});

await check('a late typeface re-places the lookup leaf beside its word without covering it', async () => {
  const p = await t.page('#reader/t-moby-dick-8');
  const gate = await holdFaces(p);
  try {
    const pick = await p.evaluate(() => {
      const blks = [...document.querySelectorAll('.book[data-text="t-moby-dick-8"] .blk')].filter((el) => el._text?.length > 60);
      const el = blks[1] || blks[0];
      const m = el._text.match(/\b[A-Za-z]{6,}\b/);
      return { id: el.dataset.block, word: m[0] };
    });
    await select(p, pick.id, pick.word);
    await p.keyboard.press('w');
    await p.waitForSelector('.word-leaf:not([hidden])');

    gate.hold();
    await p.evaluate(() => { AX.userSetTheme('engine'); AX.setLight('day'); });
    await until(() => gate.held.length > 0, 'engine font request held for word leaf');
    await p.waitForTimeout(80);
    await gate.release();

    const clear = () => p.evaluate(async ([id, word]) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const leaf = document.querySelector('.word-leaf:not([hidden])');
      const el = document.querySelector(`[data-block="${id}"]`);
      if (!leaf || !el) return { ok: false, why: 'missing' };
      const s = el._text.indexOf(word);
      const wr = rangeOf(el, s, s + word.length)?.getBoundingClientRect();
      const lr = leaf.getBoundingClientRect();
      if (!wr || !lr.width) return { ok: false, why: 'empty rect' };
      const overlaps = lr.left < wr.right - 1 && lr.right > wr.left + 1 && lr.top < wr.bottom - 1 && lr.bottom > wr.top + 1;
      const inView = lr.left >= 0 && lr.right <= innerWidth && lr.top >= 0 && lr.bottom <= innerHeight;
      return { ok: !overlaps && inView, overlaps, inView, leaf: [Math.round(lr.left), Math.round(lr.top), Math.round(lr.right), Math.round(lr.bottom)], word: [Math.round(wr.left), Math.round(wr.top), Math.round(wr.right), Math.round(wr.bottom)] };
    }, [pick.id, pick.word]);
    let res;
    await until(async () => { res = await clear(); return res.ok; }, 'word leaf clear of word after engine face arrived').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(res)); });
  } finally {
    await gate.done();
  }
});

await check('a late typeface re-lays the glowing sentence and word while reading aloud', async () => {
  const p = await t.page('#reader/t-moby-dick-4', { init: voices({ pace: 20 }) });
  const gate = await holdFaces(p);
  try {
    await p.waitForSelector('.read-foot button:has-text("Listen")');
    await p.keyboard.press('l');
    await p.waitForFunction(() => window.__said.length >= 3, null, { polling: 20 });
    await p.evaluate(() => { window.__hold = true; });
    await p.waitForFunction(() => window.__held && (CSS.highlights.get('aloud')?.size || 0) > 0, null, { polling: 20 });

    gate.hold();
    await p.evaluate(() => { AX.userSetTheme('engine'); AX.setLight('day'); });
    await until(() => gate.held.length > 0, 'engine font request held during Listen');
    await p.waitForTimeout(80);
    await gate.release();

    const lit = () => p.evaluate(async () => {
      const { voice } = await import('/ui/js/aloud.js');
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const n = voice.now;
      if (!n?.on || !n.sentence) return { ok: false, why: 'not speaking' };
      const el = document.querySelector(`[data-block="${n.place.block}"]`);
      const sRanges = [...(CSS.highlights.get('aloud') || [])];
      const wRanges = [...(CSS.highlights.get('aloud-word') || [])];
      if (!el || sRanges.length !== 1 || wRanges.length !== 1) return { ok: false, why: 'missing highlight', s: sRanges.length, w: wRanges.length };
      const sr = sRanges[0], wr = wRanges[0];
      if (!sr.startContainer.isConnected || sr.collapsed || !wr.startContainer.isConnected || wr.collapsed) return { ok: false, why: 'detached or collapsed' };
      const wantS = rangeOf(el, n.sentence.start, n.sentence.end)?.getBoundingClientRect();
      const gotS = sr.getBoundingClientRect();
      const wantW = n.word && rangeOf(el, n.word.start, n.word.end)?.getBoundingClientRect();
      const gotW = wr.getBoundingClientRect();
      if (!wantS || !wantW) return { ok: false, why: 'no range' };
      const sOk = Math.abs(gotS.top - wantS.top) < 2 && Math.abs(gotS.bottom - wantS.bottom) < 2 && Math.abs(gotS.left - wantS.left) < 2 && Math.abs(gotS.right - wantS.right) < 2;
      const wOk = Math.abs(gotW.top - wantW.top) < 2 && Math.abs(gotW.bottom - wantW.bottom) < 2 && Math.abs(gotW.left - wantW.left) < 2 && Math.abs(gotW.right - wantW.right) < 2;
      return { ok: sOk && wOk, sOk, wOk };
    });
    let res;
    await until(async () => { res = await lit(); return res.ok; }, 'aloud highlights aligned after engine face arrived').catch((e) => { throw new Error(e.message + ' ' + JSON.stringify(res)); });
    await p.keyboard.press('l');
    equal(await p.locator('.lamp').count(), 0, 'paused cleanly');
  } finally {
    await gate.done();
  }
});

await t.finish();
