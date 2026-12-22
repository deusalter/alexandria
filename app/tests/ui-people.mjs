// People, places and threads in the running app: each a line through the manuscript, found in the text. What you say of a name
// stands, in one plain file beside the text, and the text itself is never touched. Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio(), { check } = t.runner;
const STORY = [
  'Captain Reyes came down to the quay before it was light. In Porto Vale nobody was awake. “You are late,” said Ines. The captain looked at her. Reyes had brought the lantern.\n\nMrs. Hale kept the inn. She never liked Reyes, and Reyes never asked why. The *Marigold* lay at the wall, and the Marigold was his.',
  'Ines Duarte went to the inn. Mrs. Hale gave her bread. “Will he sail?” asked Ines. Will the wind hold? Nobody in Porto Vale could say. Will said nothing, for Will was a boy; and when Mrs. Hale called, it was Will who came.\n\nInes walked back from Porto Vale with the lantern. “Will!” said Reyes. Then Will said yes.',
  'They sailed on a Tuesday. Aboard the Marigold there was salt and nothing else. Reyes slept. Captain Reyes, said Ines, wake up. She set the lantern down. Ines Duarte would not wait. Then Reyes’s hand moved.',
  'In Porto Vale the bells rang. Mrs. Hale stood in the door with Will. The Marigold came in without a light. Ines put the lantern on the table. “Where is he?” said Mrs. Hale. Ines laughed.',
];
const book = (texts = STORY) => ({ title: 'Salt', kind: 'novel', chapters: texts.map((text, i) => ({ n: i + 1, title: ['The Quay', 'The Inn', 'Salt', 'Bells'][i], text })) });
async function open(texts, how = {}, theme = 'mordant') {
  const a = await t.archive(book(texts)), p = t.watch(await (await t.context(how)).newPage()); await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => AX.state.page?.view); await p.evaluate(() => AX.state.page.view.focus());
  a.said = () => { try { return JSON.parse(fs.readFileSync(path.join(a.at, 'people.json'), 'utf8')); } catch { return null; } }; return [a, p];
}
const people = async (p) => { await p.keyboard.press('Alt+p'); await p.waitForSelector('.pl-name'); }, names = (p, kind) => p.$$eval(`.pl-line.is-${kind} .pl-name`, (l) => l.map((x) => x.textContent)), spoken = (p) => p.evaluate(() => document.getElementById(document.querySelector('.pl-list').getAttribute('aria-activedescendant'))?.getAttribute('aria-label') || document.querySelector('.pl-small.here')?.textContent || null);
const has = (p, name, yes = true) => p.waitForFunction(([name, yes]) => [...document.querySelectorAll('.pl-name')].some((x) => x.textContent === name) === yes, [name, yes]), within = async (what, name) => { for (let i = 0; i < 160; i++) { if (what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const caret = (p) => p.evaluate(() => { const v = AX.state.page.view, s = v.state.selection.main; return [v.state.sliceDoc(s.from, s.to), v.state.sliceDoc(Math.max(0, s.from - 12), s.from)]; });

const checks = [
  () => check('everybody named is a line from where they enter, in that order, with the places after them', async () => {
    const [a, p] = await open(), before = JSON.stringify(a.files()); await people(p); await has(p, 'Will'); equal(await names(p, 'people'), ['Reyes', 'Ines', 'Mrs. Hale', 'Will'], 'people'); equal((await names(p, 'places')).sort(), ['Porto Vale', 'The Marigold'], 'places');
    const at = await p.$$eval('.pl-line', (l) => l.map((e) => { const n = e.querySelector('.pl-name').getBoundingClientRect(), s = e.querySelector('.pl-strand').getBBox(); return { left: n.left, right: n.right, from: s.x, to: s.x + s.width, top: n.top }; }));
    ok(at.every((x) => x.left >= 0 && x.right <= x.from + 8 && x.to <= 1281), 'each name stands before its line, inside the page: ' + JSON.stringify(at)); ok(at.every((x, i) => !i || x.top > at[i - 1].top + 20), 'none lies on another');
    equal(await p.getAttribute('.pl-line', 'aria-label'), 'Reyes, from the beginning to chapter 3, most in 1', 'in words'); equal(JSON.stringify(a.files()), before, 'the text is as it was'); equal(a.said(), null, 'nothing was said, so nothing is kept');
  }),
  () => check('by keyboard: down to a name, right to where it is again, Enter to go there, Escape back to the text', async () => {
    const [, p] = await open(); await people(p); await has(p, 'Will'); await p.keyboard.press('ArrowDown'); await p.waitForSelector('.pl-passage'); ok((await spoken(p)).startsWith('Reyes'), 'the first'); equal(await p.textContent('.pl-words'), 'Captain Reyes came down to the quay before it was light.', 'its place, in your words');
    await p.keyboard.press('ArrowDown'); ok((await spoken(p)).startsWith('Ines'), 'the second'); const first = await p.textContent('.pl-words'); await p.keyboard.press('ArrowRight'); ok((await p.textContent('.pl-words')) !== first, 'another place'); await p.keyboard.press('ArrowLeft'); equal(await p.textContent('.pl-words'), first, 'and back');
    await p.keyboard.press('ArrowRight'); const words = await p.textContent('.pl-words'); await p.keyboard.press('Enter'); await p.waitForFunction(() => !document.querySelector('.people-page:not([hidden])') && document.activeElement.closest('.cm-content')); const [chosen] = await caret(p); ok(/^Ines/.test(chosen) && words.includes(chosen), 'the name itself is chosen in the text: ' + chosen);
    await p.keyboard.press('Alt+p'); await p.waitForSelector('.pl-name'); await p.keyboard.type('wi'); ok((await spoken(p)).startsWith('Will'), 'letters find a name'); await p.keyboard.press('Escape'); equal(await p.$('.pl-line.on'), null, 'Escape closes the line'); await p.keyboard.press('Escape'); await p.waitForFunction(() => document.querySelector('.people-page').hidden && document.activeElement.closest('.cm-content'));
  }),
  () => check('what you say of a name stands: a place, another name for somebody, no name at all, and Ctrl Z takes it back', async () => {
    const [a, p] = await open(), before = JSON.stringify(a.files()); await people(p); await has(p, 'Will'); await p.click('.pl-line:has(.pl-name:text-is("Mrs. Hale")) .pl-name'); await p.fill('.pl-add', 'Will'); await p.keyboard.press('Enter'); await has(p, 'Will', false); await within(() => a.said()?.people.some((x) => x.name === 'Mrs. Hale' && x.also.includes('Will')), 'kept');
    await p.waitForSelector('.pl-other:has-text("Will")'); await p.keyboard.press('Control+z'); await has(p, 'Will'); await within(() => !a.said().people.some((x) => x.also.includes('Will')), 'taken back');
    await p.click('.pl-line:has(.pl-name:text-is("Will")) .pl-name'); await p.click('.pl-kinds button:text-is("Place")'); await p.waitForSelector('.pl-line.is-places .pl-name:text-is("Will")'); equal(a.said().places.map((x) => x.name), ['Will'], 'a place'); await p.click('.read-status button:text-is("Undo")'); await p.waitForSelector('.pl-line.is-people .pl-name:text-is("Will")');
    await p.click('.pl-line:has(.pl-name:text-is("Porto Vale")) .pl-name'); await p.click('.pl-never'); await has(p, 'Porto Vale', false); ok(a.said().not.includes('Porto Vale'), 'kept'); await p.reload(); await p.waitForFunction(() => AX.state.page?.view); await p.evaluate(() => AX.state.page.view.focus()); await people(p); await has(p, 'Will'); ok(!(await names(p, 'places')).includes('Porto Vale'), 'it stays away'); equal(JSON.stringify(a.files()), before, 'the text is as it was');
  }),
  () => check('a thread of your own is a line too, and one that is nowhere yet is said to be so', async () => {
    const [a, p] = await open(); await people(p); await has(p, 'Will'); await p.fill('.pl-new', 'the lantern'); await p.keyboard.press('Enter'); await p.waitForSelector('.pl-line.is-threads.on .pl-name'); equal(await names(p, 'threads'), ['the lantern'], 'its line'); await within(() => a.said()?.threads[0]?.name === 'the lantern', 'kept');
    await p.keyboard.press('Escape'); await p.fill('.pl-new', 'the harpoon'); await p.keyboard.press('Enter'); await p.waitForFunction(() => /harpoon” is not in the text yet/.test(document.querySelector('.read-status').textContent)); equal(await names(p, 'threads'), ['the lantern'], 'no line for what is not there');
  }),
  () => check('what you have just written is counted, and what you are typing here is not lost when the lines are drawn again', async () => {
    const [, p] = await open(); await p.keyboard.press('Control+End'); await p.keyboard.type(' “Now,” said Okonkwo. Okonkwo sat down.'); await people(p); await has(p, 'Okonkwo'); await p.click('.pl-line:has(.pl-name:text-is("Ines")) .pl-name'); await p.click('.pl-add'); await p.keyboard.type('the wo'); await p.setViewportSize({ width: 1100, height: 760 }); await p.waitForFunction(() => document.querySelector('.pl-list').clientWidth <= 1100); await p.keyboard.type('man'); equal(await p.inputValue('.pl-add'), 'the woman', 'what you typed');
  }),
  () => check('a single chapter, an empty one and a narrow window all have their page', async () => {
    let [, p] = await open([STORY.join('\n\n')], { viewport: { width: 700, height: 700 } }); await people(p); await has(p, 'Will'); await p.keyboard.press('ArrowDown'); await p.waitForSelector('.pl-passage'); ok(await p.evaluate(() => [...document.querySelectorAll('.pl-more > *, .pl-name')].every((x) => { const r = x.getBoundingClientRect(); return !r.width || (r.left >= 0 && r.right <= innerWidth + 1); })), 'inside the window'); equal(await p.getAttribute('.pl-line', 'aria-label'), 'Reyes, 8 times', 'in words');
    [, p] = await open(['']); await p.keyboard.press('Alt+p'); await p.waitForSelector('.pl-none'); equal(await p.textContent('.pl-none'), 'Nobody is named yet.', 'an empty one');
  }),
  () => check('sixty names: those most on the page have lines, the rest are names that can be drawn out, and nothing scrolls', async () => {
    const who = Array.from({ length: 60 }, (_, i) => 'BCDFGHKLMNPRSTVW'[i % 16] + ['alo', 'eru', 'ino', 'osta'][i % 4] + 'bdgklmnrstv'[i % 11] + ['an', 'el', 'is'][i % 3]), texts = [0, 1, 2, 3].map((c) => who.flatMap((w, i) => (i < 6 ? Array(6).fill(w) : i % 4 === c ? [w, w] : [])).map((w) => `“No,” said ${w}. Then ${w} went out.`).join('\n\n'));
    const [, p] = await open(texts); await people(p); await p.waitForSelector('.pl-all'); const lines = await names(p, 'people'); ok(who.slice(0, 6).every((w) => lines.includes(w)), 'the six: ' + lines); ok(await p.evaluate(() => { const e = document.querySelector('.people-page'), l = document.querySelector('.read-foot').getBoundingClientRect().top; return e.scrollHeight <= e.clientHeight + 1 && [...document.querySelectorAll('.pl-small, .pl-name')].every((x) => x.getBoundingClientRect().bottom <= l + 1); }), 'above the foot');
    const small = await p.textContent('.pl-small'); await p.click('.pl-small'); await p.waitForSelector('.pl-line.on .pl-name'); equal(await p.textContent('.pl-line.on .pl-name'), small, 'drawn out'); await p.keyboard.press('Escape'); await p.click('.pl-all'); await p.waitForFunction(() => document.querySelector('.pl-all').textContent === 'Fewer'); equal(new Set([...await names(p, 'people'), ...await p.$$eval('.pl-run.is-people .pl-small', (l) => l.map((x) => x.textContent))]).size, 60, 'all of them');
  }),
  () => check('every theme draws the lines in its own way', async () => {
    const [, p] = await open(); await people(p); await has(p, 'Will'); const seen = new Set(); let was = ''; for (const theme of ['mordant', 'engine', 'proof', 'tacet', 'glossa', 'selvedge', 'habitus', 'fairsheet', 'legenda', 'lucubration', 'zwischenraum']) { await p.evaluate((x) => AX.userSetTheme(x), theme); await p.waitForFunction((x) => document.documentElement.dataset.theme === x, theme); await p.waitForFunction((was) => { const g = document.querySelector('.pl-strand g'); return g?.childNodes.length && g.innerHTML !== was; }, was); const d = await p.evaluate(() => { const e = document.querySelector('.pl-strand g'), r = e.getBBox(); return { d: e.innerHTML, high: r.height, wide: r.width }; }); ok(d.wide > 300 && d.high < 20, theme + ' ' + d.high); seen.add(was = d.d); } equal(seen.size, 11, 'eleven of them');
  }),
];
await Promise.all([0, 1, 2, 3].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
