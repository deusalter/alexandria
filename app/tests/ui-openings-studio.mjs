#!/usr/bin/env node
// The opening of a chapter in the Studio: drawn behind its name, which is yours to write as before.
import { openStudio, equal } from './helpers/studio.mjs';

const s = await openStudio(), LONG = 'Salt keeps what it is laid on, and the road keeps what is carried over it. '.repeat(8).trim();
await s.runner.check('in the Studio the opening is drawn behind the name while you write it: the caret, the keys and the words are yours', async () => {
  const a = await s.archive({ title: 'The Salt Road', chapters: [{ n: 1, title: 'The Coast', text: LONG + '\n\nThen rain.' }, { n: 2, title: 'Toll', text: LONG }] }), c = await s.context(), wrong = [];
  for (const theme of ['mordant', 'selvedge', 'zwischenraum', 'proof']) {
    const p = s.watch(await c.newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=day&nohint#studio/${s.MS}/01`); await p.waitForFunction(() => document.querySelector('.ed-opens')?.querySelector('canvas, svg')); await p.evaluate(() => document.fonts.ready);
    const look = () => p.evaluate(() => { const l = document.querySelector('.cm-line.ed-opening'), r = document.createRange(); r.selectNodeContents(l); const b = r.getBoundingClientRect(), n = l.nextElementSibling.getBoundingClientRect(); return [b.x, b.y, b.width, b.height, n.y].map(Math.round).join(' '); }), was = await look();
    await p.evaluate(() => { document.querySelector('.ed-opens').style.display = 'none'; }); if (await look() !== was) wrong.push(theme + ': the drawing moves the words'); await p.evaluate(() => { document.querySelector('.ed-opens').style.display = ''; });
    // A press between two letters puts the caret there, and what is typed goes there.
    const at = await p.evaluate(() => { const l = document.querySelector('.cm-line.ed-opening'), walk = document.createTreeWalker(l, NodeFilter.SHOW_TEXT); for (let n; (n = walk.nextNode());) { const i = n.data.indexOf('Coast'); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); return { x: b.x + 1, y: b.y + b.height / 2 }; } });
    await p.mouse.click(at.x, at.y); await p.keyboard.type('Far '); const said = await p.evaluate(() => document.querySelector('.cm-line.ed-opening').textContent); if (!said.endsWith('The Far Coast')) wrong.push(theme + ': ' + said);
    for (let i = 0; i < 4; i++) await p.keyboard.press('Backspace'); await p.keyboard.press('End'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Home'); await p.keyboard.type('x'); await p.keyboard.press('Backspace');
    const back = await p.evaluate(() => [...document.querySelectorAll('.cm-line')].slice(0, 2).map((l) => l.textContent.slice(-20))); if (!back[0].endsWith('The Coast') || !LONG.endsWith(back[1])) wrong.push(theme + ': after it ' + JSON.stringify(back)); await p.close();
  }
  equal(wrong, []); equal(Object.values(a.files())[0].trim(), LONG + '\n\nThen rain.', 'the words in the file'); equal(a.meta().chapters[0].title, 'The Coast', 'the name in the file');
});
await s.finish();
