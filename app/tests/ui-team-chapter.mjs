// A new chapter you asked for, in the Studio: it stands in the draft while you write on, hangs from the thread with its number,
// and goes again with one step back. Shown first, you read all of it before it is anywhere.
import path from 'node:path';
import { equal, ok } from './helpers/bare.mjs';
import { MS, ONE, stage, TWO, within } from './helpers/team.mjs';

const { open: opened, run, check } = await stage('alex-ui-chapter-'), NIGHT = ['Ines lay awake.', ...Array.from({ length: 9 }, (_, i) => `The pan ${i + 1} was on the table, and she did not light the lamp.`), 'Then it was morning.'];
const open = async (more = {}) => { const a = await opened({ ready: (p) => p.waitForSelector('.writing-page .cm-line'), answer: ['chapter The Night', NIGHT.join('\n\n'), `after ${MS}/01`, 'why', 'She decides to go.', 'say', 'She has a night now.', 'end'], ...more }), { p } = a; await p.waitForFunction(() => window.AX?.state.page?.view); await p.click('.writing-page .cm-line:has-text("The carts stood ready")'); a.press = async (s) => { await p.mouse.move(300 + Math.random() * 9, 400); await p.click(s); }; a.doc = () => p.evaluate(() => AX.state.page.view.state.doc.toString()); return a; };
const at = (doc, ...words) => words.map((w) => doc.indexOf(w)), rises = (l) => l.every((x, i) => x >= 0 && (!i || x > l[i - 1]));

const checks = [
  () => check('it comes into the draft where it belongs while you write, a press leads there, and one step back takes it out', async () => {
    let go; const gate = new Promise((r) => { go = r; }), a = await open({ wait: () => gate }), { p } = a; await a.ask('Write the night before the carts.'); await p.waitForSelector('.thr-act >> text=Stop'); await p.click('.writing-page .cm-line:has-text("The horse ate a hat")'); await p.keyboard.press('End'); await p.keyboard.type(' It rained.'); go();
    await within(async () => rises(at(await a.doc(), 'The Tally', 'Ines counted', 'The Night', 'Ines lay awake.', 'Then it was morning.', 'Tobit', 'It rained.')), 'in its place, and yours after it'); await p.waitForSelector('button.thr-sheet:has-text("Chapter 2")'); equal(await p.evaluate(() => { const v = AX.state.page.view, h = v.state.selection.main.head; return v.state.doc.sliceString(h - 10, h); }), ' It rained.'.slice(-10), 'you are where you were'); await within(() => a.text(2).includes('It rained.'), 'yours is kept');
    await a.press('button.thr-sheet:has-text("Chapter 2")'); await p.waitForFunction(() => { const l = [...document.querySelectorAll('.writing-page .cm-line')].find((x) => x.textContent.startsWith('Ines lay awake.')); const r = l?.getBoundingClientRect(); return r && r.top > 60 && r.bottom < 760; }); ok(await p.locator('.ed-hand').count(), 'in its ink');
    await a.press('.thr-act >> text=Step back'); await within(async () => { const d = await a.doc(); return !d.includes('Ines lay awake.') && !d.includes('The Night') && d.includes('It rained.'); }, 'out again'); await a.press('.thr-act >> text=Put it in again'); await within(async () => rises(at(await a.doc(), 'Ines counted', 'The Night', 'Ines lay awake.', 'The carts')), 'and in');
  }),
  () => check('shown first, all of it is there to read before it is in the draft, and it goes in when you keep it', async () => {
    const a = await open(), { p } = a, before = await a.doc(); await p.keyboard.press('Alt+k'); await a.press('.thr-more'); await a.press('.thr-under >> text=Show me first'); await p.waitForSelector('.thr-first[aria-checked=true]'); await p.fill('.thr-ask', 'Write the night before the carts.'); await p.press('.thr-ask', 'Enter'); await p.waitForSelector('.thr-sheet[aria-expanded=false]:has-text("A new chapter")'); equal([await a.doc() === before, a.text(1), a.text(2)], [true, ONE, TWO], 'in no file');
    ok(!(await p.textContent('.thr-sheet')).includes('Then it was morning.'), 'its beginning'); await p.focus('.thr-sheet'); await p.keyboard.press('Enter'); await p.waitForSelector('.thr-sheet[aria-expanded=true]:has-text("Then it was morning.")'); equal(await p.evaluate(() => { const t = document.querySelector('.thr-sheet .thr-text'); return [t.scrollHeight <= t.clientHeight + 1, document.activeElement.className]; }), [true, 'thr-sheet'], 'whole, and you are still on it');
    await a.press('.thr-act >> text=Keep the chapter'); await within(async () => rises(at(await a.doc(), 'Ines counted', 'The Night', 'Then it was morning.', 'The carts')), 'then it is in the draft');
  }),
];
await run(checks);
