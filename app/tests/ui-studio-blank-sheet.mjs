// Empty Studio blank first page: title glyphs never clip at the top or bottom across all 11 themes
// (1-line placeholder and 2-line title, at 1280x800, 1920x1080, and 2560x1440), and Proof night uses
// its blue-black sheet colour rather than a neutral grey.
import fs from 'node:fs';
import { equal, openStudio, ok } from './helpers/studio.mjs';

const THEMES = fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

const t = await openStudio();
const { check } = t.runner;

const a = await t.archive(null);
const p = t.watch(await (await t.context({ viewport: { width: 1920, height: 1080 } })).newPage());
await p.goto(`${a.base}/ui/index.html?nav=left&theme=proof&light=night&nohint#studio`, { timeout: 45000 });
await p.waitForSelector('.blank-sheet .blank-title');

await check('Proof night blank sheet uses Proof blue-black leaf colour, not neutral grey', async () => {
  const got = await p.evaluate(() => {
    const paper = document.querySelector('.blank-paper');
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (val) => {
      c.clearRect(0, 0, 1, 1);
      c.fillStyle = val;
      c.fillRect(0, 0, 1, 1);
      return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const leaf = rgb(getComputedStyle(paper).backgroundColor);
    const pfSheet = rgb(getComputedStyle(document.documentElement).getPropertyValue('--pf-sheet').trim());
    return { leaf, pfSheet };
  });
  equal(got.leaf, got.pfSheet, `Proof night blank-paper ${got.leaf} must match --pf-sheet ${got.pfSheet}`);
  ok(got.leaf[2] > got.leaf[0] + 4, `Proof night leaf must be blue-black, not neutral grey: ${got.leaf}`);
});

await check('blank-title drawn glyph height fits inside its box without clipping across all 11 themes at 1280, 1920 and 2560 (1-line and 2-line)', async () => {
  const TWO_LINE = 'A Tall Philosophy of Going Down to the Salt Quay at Low Tide in Winter';
  const failures = [];
  for (const [w, h] of [[1280, 800], [1920, 1080], [2560, 1440]]) {
    await p.setViewportSize({ width: w, height: h });
    for (const theme of THEMES) {
      await p.evaluate((th) => {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.light = th === 'proof' ? 'night' : 'day';
        AX.state.page?.retune?.();
      }, theme);
      await p.evaluate(() => document.fonts.ready);
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

      for (const [label, value] of [['placeholder', ''], ['two-line', TWO_LINE]]) {
        await p.evaluate((val) => {
          const el = document.querySelector('.blank-title');
          el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('blur'));
        }, value);
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const m = await p.evaluate((sample) => {
          const el = document.querySelector('.blank-title');
          const scroller = el.closest('.cm-scroller');
          const cs = getComputedStyle(el);
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const met = ctx.measureText(sample);
          const padT = parseFloat(cs.paddingTop) || 0;
          const padB = parseFloat(cs.paddingBottom) || 0;
          const L = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize);
          const fAsc = met.fontBoundingBoxAscent || met.actualBoundingBoxAscent;
          const fDesc = met.fontBoundingBoxDescent || met.actualBoundingBoxDescent;
          const F = fAsc + fDesc;
          const glyphTop = padT + (L - F) / 2 + (fAsc - met.actualBoundingBoxAscent);
          const rows = Math.max(1, Math.floor((el.scrollHeight - padT - padB + 2) / L));
          const glyphBottom = padT + (rows - 1) * L + (L - F) / 2 + fAsc + met.actualBoundingBoxDescent;
          const er = el.getBoundingClientRect();
          const sr = scroller.getBoundingClientRect();
          return {
            rows,
            fs: parseFloat(cs.fontSize),
            L: Number(L.toFixed(1)),
            padT: Number(padT.toFixed(1)),
            padB: Number(padB.toFixed(1)),
            clientHeight: el.clientHeight,
            scrollHeight: el.scrollHeight,
            glyphTop: Number(glyphTop.toFixed(1)),
            glyphBottom: Number(glyphBottom.toFixed(1)),
            drawnOneLine: Number((met.actualBoundingBoxAscent + met.actualBoundingBoxDescent).toFixed(1)),
            inScroller: er.top >= sr.top - 0.5,
          };
        }, value ? 'TÉljgyQp' : 'Title');
        if (m.glyphTop < 0) failures.push(`${theme} ${w}x${h} ${label}: top clipped ${JSON.stringify(m)}`);
        if (m.glyphBottom > m.clientHeight + 1.5) failures.push(`${theme} ${w}x${h} ${label}: bottom clipped ${JSON.stringify(m)}`);
        if (m.scrollHeight > m.clientHeight + 1) failures.push(`${theme} ${w}x${h} ${label}: scrollHeight > clientHeight ${JSON.stringify(m)}`);
        if (!m.inScroller) failures.push(`${theme} ${w}x${h} ${label}: top clipped by .cm-scroller`);
        if (label === 'two-line' && m.rows < 2) failures.push(`${theme} ${w}x${h} ${label}: expected >= 2 rows, got ${m.rows}`);
      }
    }
  }
  equal(failures, [], failures.join('\n'));
});

await check('a long blank-page title wraps between words across all 11 themes (never mid-word unless a single word is wider than the page)', async () => {
  const LONG = 'The Lighthouse Keeper and the Harbour Lantern';
  const failures = [];
  await p.setViewportSize({ width: 1280, height: 800 });
  for (const theme of THEMES) {
    await p.evaluate((th) => {
      document.documentElement.dataset.theme = th;
      document.documentElement.dataset.light = 'day';
      AX.state.page?.retune?.();
    }, theme);
    await p.evaluate(() => document.fonts.ready);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    // Type while focused (before blur) and after blur: every word of LONG must fit inside .blank-title without mid-word splitting.
    for (const blurred of [false, true]) {
      await p.evaluate(([val, doBlur]) => {
        const el = document.querySelector('.blank-title');
        el.focus();
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        if (doBlur) el.blur();
      }, [LONG, blurred]);
      await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const bad = await p.evaluate((val) => {
        const el = document.querySelector('.blank-title');
        const name = el.closest('.ed-opening');
        const cs = getComputedStyle(el);
        const avail = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
        const probe = document.createElement('span');
        probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;white-space:nowrap;top:0;left:0';
        name.append(probe);
        const over = [];
        for (const w of val.split(/\s+/)) {
          probe.textContent = w;
          const rw = probe.getBoundingClientRect().width;
          if (rw > avail + 0.5) over.push(`${w}(${rw.toFixed(1)}>${avail.toFixed(1)})`);
        }
        probe.remove();
        return { over, wordBreak: cs.wordBreak, overflowWrap: cs.overflowWrap };
      }, LONG);
      if (bad.over.length) failures.push(`${theme} (${blurred ? 'blur' : 'typing'}): word wider than box ${bad.over.join(', ')}`);
      if (bad.wordBreak !== 'normal') failures.push(`${theme}: wordBreak=${bad.wordBreak}`);
    }
  }
  equal(failures, [], failures.join('\n'));
});

await t.finish();
