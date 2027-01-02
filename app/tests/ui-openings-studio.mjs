#!/usr/bin/env node
// The opening of a chapter in the Studio: drawn behind its name, which is yours to write as before.
import fs from 'node:fs';
import { openStudio, equal } from './helpers/studio.mjs';

const s = await openStudio(), THEMES = fs.readdirSync(new URL('../ui/themes', import.meta.url)).filter((x) => fs.existsSync(new URL(`../ui/themes/${x}/theme.css`, import.meta.url))), LONG = 'Salt keeps what it is laid on, and the road keeps what is carried over it. '.repeat(8).trim();
await s.runner.check('in the Studio the opening is drawn behind the name while you write it: the caret, the keys and the words are yours', async () => {
  const a = await s.archive({ title: 'The Salt Road', chapters: [{ n: 1, title: 'The Coast', text: LONG + '\n\nThen rain.' }, { n: 2, title: 'Toll', text: LONG }] }), c = await s.context(), wrong = [];
  for (const theme of ['mordant', 'selvedge', 'zwischenraum', 'proof']) {
    const p = s.watch(await c.newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=day&nohint#studio/${s.MS}/01`); await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.ed-opens')?.querySelector('canvas, svg')); await p.evaluate(() => document.fonts.ready);
    const look = () => p.evaluate(() => { const l = document.querySelector('.cm-line.ed-opening'), r = document.createRange(); r.selectNodeContents(l); const b = r.getBoundingClientRect(), n = l.nextElementSibling.getBoundingClientRect(); return [b.x, b.y, b.width, b.height, n.y].map(Math.round).join(' '); }), was = await look();
    await p.evaluate(() => { document.querySelector('.ed-opens').style.display = 'none'; }); if (await look() !== was) wrong.push(theme + ': the drawing moves the words'); await p.evaluate(() => { document.querySelector('.ed-opens').style.display = ''; });
    // A press between two letters puts the caret there, and what is typed goes there.
    for (let last = ''; last !== (last = await look()); await p.waitForTimeout(80));   // once the page is at rest
    const at = await p.evaluate(() => { const l = document.querySelector('.cm-line.ed-opening'), walk = document.createTreeWalker(l, NodeFilter.SHOW_TEXT); for (let n; (n = walk.nextNode());) { const i = n.data.indexOf('Coast'); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); return { x: b.x + 1, y: b.y + b.height / 2 }; } });
    await p.mouse.click(at.x, at.y); await p.keyboard.type('Far '); const said = await p.evaluate(() => document.querySelector('.cm-line.ed-opening').textContent); if (!said.endsWith('The Far Coast')) wrong.push(theme + ': ' + said + ', pressed on ' + JSON.stringify(await p.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y), on = document.activeElement, v = AX.state.page.view; return [e?.className, on?.className, v.hasFocus, v.state.selection.main.head, v.state.doc.sliceString(0, 60)]; }, at)));
    for (let i = 0; i < 4; i++) await p.keyboard.press('Backspace'); await p.keyboard.press('End'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Home'); await p.keyboard.type('x'); await p.keyboard.press('Backspace');
    const back = await p.evaluate(() => [...document.querySelectorAll('.cm-line')].slice(0, 2).map((l) => l.textContent.slice(-20))); if (!back[0].endsWith('The Coast') || !LONG.endsWith(back[1])) wrong.push(theme + ': after it ' + JSON.stringify(back));
    // Once it is there it stays: drawn anew each time something beside the page opens, it kept a slow computer busy for seconds.
    await p.waitForFunction(() => { const c = document.querySelector('.ed-opens :is(canvas, svg)'); if (window.was !== c) { window.was = c; window.since = performance.now(); window.at = JSON.stringify([c?.parentNode._key, c?.parentNode._sizes]); } return performance.now() - window.since > 500; });
    await p.keyboard.press('Alt+c'); await p.waitForSelector('.desk-panel .pp-row.here'); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); const again = await p.evaluate(() => { if (window.was.isConnected) return ''; const [now] = [...document.querySelectorAll('.ed-opens .opens')], sizes = JSON.stringify(now._sizes); return sizes !== JSON.stringify(JSON.parse(window.at)[1]) ? '' : window.at + ' then ' + JSON.stringify([now._key, now._sizes]); });   // where the page beside them is set wider or narrower, it is another opening
    if (again) wrong.push(theme + ': drawn again beside the contents: ' + again); await p.close();
  }
  equal(wrong, []); equal(Object.values(a.files())[0].trim(), LONG + '\n\nThen rain.', 'the words in the file'); equal(a.meta().chapters[0].title, 'The Coast', 'the name in the file');
});
// The editor draws only the lines in sight. One whose room hung on the line above it would be high, then low, then high: the page would
// never come to rest, and an address would lead to the first chapter instead of its own.
await s.runner.check('the room a line takes never hangs on the lines round it', async () => {
  const ui = new URL('../ui/', import.meta.url), files = [...fs.readdirSync(new URL('css/', ui)).map((f) => 'css/' + f), ...THEMES.map((t) => `themes/${t}/theme.css`)].filter((f) => f.endsWith('.css')), LINE = String.raw`\.(?:cm-line|ed-[\w-]+)`, found = [];
  for (const f of files) for (const [rule] of fs.readFileSync(new URL(f, ui), 'utf8').replace(/\/\*[^]*?\*\//g, '').matchAll(new RegExp(LINE + String.raw`[^\s,{}+~>]*\s*[+~]\s*[^\s,{}]*` + LINE, 'g'))) found.push(f + ' ' + rule); equal(found, []);
});
await s.runner.check('an address leads to its chapter in every theme, however long the ones before it are', async () => {
  const chapters = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, title: ['Salt', 'What the ledger leaves out of the winter in which the bridge was mended', 'The Coast'][i % 3], part: i < 6 ? 1 : 2, text: Array.from({ length: 1 + i * 5 % 4 }, () => LONG.slice(0, 90 + i * 37)).join('\n\n') }));
  const a = await s.archive({ title: 'The Salt Road', parts: [{ n: 1, title: 'Low Water' }, { n: 2, title: 'High Water' }], chapters }), c = await s.context(), wrong = [];
  const visit = async (theme) => {
    const p = s.watch(await c.newPage()); p.on('console', (m) => { if (/failed to stabilize/.test(m.text())) wrong.push([theme, m.text()]); }); await p.goto(`${a.base}/ui/index.html?fresh&theme=${theme}&light=day&nohint#studio/${s.MS}/07`); await p.waitForFunction(() => AX.state.page?.view && document.querySelector('.ed-opens .opens')); await p.evaluate(() => document.fonts.ready);
    for (const n of [7, 12, 4]) {
      const at = await p.evaluate(async ([id, n]) => { location.hash = `#studio/${id}/${String(n).padStart(2, '0')}`; await new Promise((r) => { let n = 8; const next = () => (n-- ? requestAnimationFrame(next) : r()); next(); }); const { places } = await import('/ui/studio/text.js'), v = AX.state.page.view, e = v.state.field(places).find((x) => x.kind === 'chapter' && x.n === n), r = v.coordsAtPos(e.pos + e.len), box = document.querySelector('.writing-page').getBoundingClientRect(); return r ? Math.round((r.top - box.top) / box.height * 100) : null; }, [s.MS, n]);
      if (at == null || at < 0 || at > 70) wrong.push([theme, n, at]);
    }
    await p.close();
  };
  const left = THEMES.slice(); await Promise.all([1, 2, 3].map(async () => { while (left.length) await visit(left.shift()); })); equal(wrong, []);
});
await s.runner.check('in Mordant at 1280x800 the vine under a chapter title keeps clear of the first line of prose, after a Part and on later chapters', async () => {
  const a = await s.archive({
    title: 'Harbour Notes',
    parts: [{ n: 1, title: 'Ice' }],
    chapters: [
      { n: 1, part: 1, title: 'Chapter 1', text: 'Chapter 1 opens in pale light over the estuary.\n\nElena listened to the wind turn northward.' },
      { n: 2, part: 1, title: 'Chapter 2', text: 'Chapter 2 opens in pale light over the estuary.\n\nElena listened to the wind turn northward.' },
    ],
  });
  const c = await s.context({ viewport: { width: 1280, height: 800 } });
  const p = s.watch(await c.newPage());
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${s.MS}/01`);
  await p.waitForFunction(() => AX.state.page?.view && document.querySelectorAll('.ed-opens canvas.m-line').length >= 1);
  await p.evaluate(() => document.fonts.ready);
  const gaps = await p.evaluate(() => {
    const out = [];
    const lines = [...document.querySelectorAll('.cm-line.ed-opening')];
    const opens = [...document.querySelectorAll('.ed-opens .opens')];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], next = l.nextElementSibling, canvas = opens[i]?.querySelector('canvas.m-line');
      if (!next || !canvas) continue;
      const rNext = document.createRange(); rNext.selectNodeContents(next);
      const ntb = rNext.getBoundingClientRect(), cb = canvas.getBoundingClientRect(), dpr = canvas.width / cb.width;
      const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const x0 = Math.max(0, Math.floor((ntb.left - cb.left) * dpr)), x1 = Math.min(canvas.width - 1, Math.ceil((ntb.right - cb.left) * dpr));
      let maxY = -1;
      for (let y = 0; y < canvas.height; y++) for (let x = x0; x <= x1; x++) if (img[(y * canvas.width + x) * 4 + 3] > 20) { maxY = y; break; }
      out.push({ title: l.textContent, gap: maxY >= 0 ? Math.round(ntb.top - (cb.top + maxY / dpr)) : null });
    }
    return out;
  });
  equal(gaps.length > 0 && gaps.every((g) => g.gap != null && g.gap >= 6), true, 'vine clearance over first prose line: ' + JSON.stringify(gaps));
  await p.close();
});
await s.finish();
