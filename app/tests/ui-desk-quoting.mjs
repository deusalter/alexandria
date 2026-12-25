// Quotations in the running app: taken from the book beside the page, followed back to their line, and told apart from
// the book's words when they no longer are. Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditorState } from '../ui/vendor/codemirror/state.js';
import { fair, fitted, marksIn, unlike, wordsBefore } from '../ui/desk/quoting.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books', 'w-phaedrus'), BLOCK = 't-phaedrus-2:358', FIRST = 't-phaedrus-1:58';
const t = await openStudio(), { check } = t.runner, WORDS = 'this discovery of yours will create forgetfulness';
async function open(text) {
  const a = await t.archive({ title: 'On Shelves', kind: 'essay', chapters: [{ n: 1, title: 'On Shelves', text }] }); fs.cpSync(SEED, path.join(a.dir, 'books', 'w-phaedrus'), { recursive: true });
  const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
  return { a, p, file: () => a.files()['01'] };
}
const put = (p, text) => p.evaluate((text) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + text.length; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, text);
const within = async (what, name) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const beside = async (p) => { await p.keyboard.press('Alt+b'); await p.click('.beside-book:has-text("Phaedrus")'); await p.waitForSelector('.desk-beside .book .blk'); };
// Words chosen in the book beside the page, as the mouse would choose them, and Q.
const choose = (p, block, from, to) => p.evaluate(async ([block, from, to]) => { const { rangeOf } = await import('/ui/reader/offsets.js'); const b = document.querySelector(`.desk-beside [data-block="${block}"]`), s = getSelection(), i = b._text.indexOf(from), j = b._text.indexOf(to, i) + to.length; b.scrollIntoView({ block: 'center' }); s.removeAllRanges(); s.addRange(rangeOf(b, i, j)); }, [block, from, to]);
const shown = (p, block) => p.waitForFunction((b) => { const el = document.querySelector(`.desk-beside [data-block="${b}"]`), r = el?.getBoundingClientRect(); return r && r.bottom > 64 && r.top < innerHeight; }, block);
const marker = (more = '') => `<!-- ax-quote id="q-001" work="w-phaedrus" text="t-phaedrus-2" block="${BLOCK}" start="1425" end="1474"${more} -->`;

// A press as a slow hand makes it, on something that has come to rest (hover waits for that).
const slowly = async (p, sel) => { await p.hover(sel); await p.mouse.down(); await p.waitForTimeout(150); await p.mouse.up(); };

const checks = [
  () => check('leaving words out and adding your own in brackets is fair; another word is not', () => {
    const book = 'for this discovery of yours will create forgetfulness in the learners\' souls'; equal(['this discovery … will create forgetfulness', '[T]his discovery of yours', 'in the learners’ souls', 'this invention of yours', '…', 'forgetfulness … discovery'].map((x) => fair(x, book)), [true, true, true, false, false, false], 'fair');
    equal(unlike('This invention of yours,', 'this discovery of yours'), [['this', false], ['discovery', true], ['of yours', false]], 'the word that differs'); equal(unlike('one two', 'one and two or'), [['one', false], ['and', true], ['two', false], ['or', true]], 'words left out'); equal([fitted('This invention,', 'this discovery'), fitted('that one', 'this one.')], ['This discovery,', 'this one.'], 'in your sentence'); equal(marksIn('a ' + marker()).map((m) => [m.from, m.work, m.block]), [[2, 'w-phaedrus', BLOCK]], 'read');
  }),
  () => check('a book that opens with the manuscript leaves the keyboard in the writing', async () => {
    const { p } = await open('Next.'); await beside(p); await p.reload(); await p.waitForSelector('.desk-beside .book .blk'); await p.waitForFunction(() => document.activeElement.closest('.cm-content')); await p.waitForTimeout(400); ok(await p.evaluate(() => !!document.activeElement.closest('.cm-content')), 'in the writing, and not in the book');
  }),
  () => check('a mark with a note, pressed in the book beside the page, shows the note, also where it stood below what you see', async () => {
    const { a, p } = await open('A line of mine.'); await beside(p); const quote = await p.evaluate((b) => { const e = document.querySelector('.desk-beside [data-block="' + b + '"]'); return e._text.slice(0, 30); }, FIRST).catch(() => ''); ok(quote, 'the book is open at its beginning');
    await a.api('POST', '/api/annotations', { textId: 't-phaedrus-1', block: FIRST, start: 0, end: 30, quote, kind: 'note', note: 'Ask him about the plane tree.' }); const mark = `.desk-beside [data-block="${FIRST}"] mark.hl`, note = '.desk-beside .note.under'; await p.waitForSelector(mark, { state: 'attached' }); await p.waitForSelector(note, { state: 'attached' });
    await p.evaluate((m) => { const s = document.querySelector('.desk-beside .page-run'), box = s.getBoundingClientRect(); s.scrollTop += document.querySelector(m).getClientRects()[0].top - box.bottom + 60; }, mark); await p.waitForTimeout(100); await p.evaluate((m) => document.querySelector(m).click(), mark);
    await p.waitForFunction((n) => { const r = document.querySelector(n).getBoundingClientRect(), b = document.querySelector('.desk-beside .page-run').getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }, note); equal((await p.textContent(note + ' .nt')).trim(), 'Ask him about the plane tree.', 'your note');
  }),
  () => check('a passage goes from the book into the line with its place, and the book is a source', async () => {
    const { a, p, file } = await open('The king answers.\n\nNext.'); await put(p, 'king answers'); await beside(p); await choose(p, FIRST, 'a preservative', 'old age'); await p.keyboard.press('q');
    await within(() => file().includes('old age'), 'in the file'); ok(new RegExp(`^The king answers “a preservative against the forgetfulness of old age” \\[@[\\w-]+\\]<!-- ax-quote [^\\n]*block="${FIRST}"[^\\n]*-->\\.\\n\\nNext\\.$`).test(file()), 'the text and nothing else: ' + file()); equal((await a.api('GET', '/api/scholar/sources')).sources?.[0]?.title ?? 'none', 'Phaedrus', 'a source'); await p.waitForSelector('.ed-from'); equal(await p.locator('.ed-from.changed').count(), 0, 'the book’s own words'); equal(await p.locator('.writing-page .margin.right .note').count(), 0, 'not a note to self');
  }),
  () => check('a long passage stands by itself, with the number of its source at its last word', async () => {
    const { p, file } = await open('The king answers.\n\nNext.'); await put(p, 'king answers.'); await beside(p); const words = await p.evaluate(() => { const b = [...document.querySelectorAll('.desk-beside .book .blk')].find((x) => x._text && x._text.split(/\s+/).length > 60 && !/\n/.test(x._text)); return [b.dataset.block, ...[0, 50].map((n) => b._text.split(/\s+/).slice(n, n + 5).join(' '))]; }); await choose(p, ...words); await p.keyboard.press('q');
    await within(() => file().includes(words[2]), 'in the file'); ok(/^The king answers\.\n\n> [^\n]+ \[@[\w-]+\]<!-- ax-quote [^\n]*-->\n\nNext\.$/.test(file()), 'on its last line: ' + file()); await p.waitForSelector('.ed-from'); equal(await p.locator('.ed-from.changed').count(), 0, 'the book’s own words');
    ok(await p.evaluate(() => { const no = document.querySelector('.ed-q .cite-no, .ed-q .ed-cite').getBoundingClientRect(), line = no && document.querySelector('.ed-q'), r = document.createRange(), walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); let last = null, n; while ((n = walk.nextNode())) if (n.data.trim() && !n.parentElement.closest('.ed-cite, .ed-from')) last = n; r.setStart(last, last.data.trimEnd().length - 1); r.setEnd(last, last.data.trimEnd().length); const w = r.getBoundingClientRect(); return Math.abs(no.top - w.top) < 20 && no.left >= w.left; }), 'behind its last word');
  }),
  () => check('quoted from the name of a chapter that begins with a footnote, a passage goes to its words and the footnote stays whole', async () => {
    const { p, file } = await open('[^1]: Opening footnote.\n\nWords here[^1].'); await put(p, 'On Shelves'); await beside(p); await choose(p, FIRST, 'a preservative', 'old age'); await p.keyboard.press('q');
    await within(() => file().includes('old age'), 'in the file'); ok(/^\[\^1\]: Opening footnote\.\n\n“a preservative against the forgetfulness of old age” \[@[\w-]+\]<!-- ax-quote [^\n]*-->Words here\[\^1\]\.$/.test(file()), file());
  }),
  () => check('one press goes back to the line, and the caret stays in the writing after Esc', async () => {
    const { p } = await open(`It was said “${WORDS}”${marker()}.`); await p.click('.ed-from'); await shown(p, BLOCK); await p.keyboard.press('Escape'); await within(() => p.evaluate(() => AX.state.page.view.hasFocus), 'back in the writing');
  }),
  () => check('Sources open beside the page and leave the mark of a quotation in sight', async () => {
    const { p } = await open(`“${WORDS}”${marker()}`); await p.waitForSelector('.ed-from'); await p.click('.read-foot >> text=Sources'); await p.waitForSelector('.src-panel:not([hidden])'); const [ends, mark] = await p.evaluate(() => [document.querySelector('.src-panel').getBoundingClientRect().right, document.querySelector('.ed-from').getBoundingClientRect().left]); ok(ends > 200 && mark >= ends, `the panel ends at ${ends}, the mark begins at ${mark}`);
  }),
  () => check('words that are not the book’s are shown, with the book’s own; put right only when you say so, and undone', async () => {
    const text = `It was said “this invention of yours will create forgetfulness”${marker()}.`, { p, file } = await open(text); await p.waitForSelector('.ed-unlike'); equal(await p.locator('.quote-offer:visible').count(), 0, 'quiet until you go there'); await put(p, 'this invention'); await p.waitForSelector('.quote-offer:not([hidden])'); equal(await p.textContent('.quote-book mark'), 'discovery', 'the word'); equal(file(), text, 'nothing changed by itself');
    await p.click('.quote-offer >> text=Put right'); await within(() => file().includes(WORDS), 'the book’s'); await p.waitForSelector('.ed-unlike', { state: 'detached' }); await p.keyboard.press('Control+z'); await within(() => file() === text, 'yours again');
  }),
  () => check('one slow press puts it right; all of it can be done by keyboard', async () => {
    const drifted = `It was said “this invention of yours will create forgetfulness”${marker()}. End.`, { p, file } = await open(drifted); await p.waitForSelector('.ed-unlike'); await put(p, 'this invention'); await p.waitForSelector('.quote-offer:not([hidden])');
    await slowly(p, '.quote-offer >> text=Put right'); await within(() => file().includes(WORDS), 'put right by one press'); await p.keyboard.press('Control+z'); await within(() => file() === drifted, 'yours again'); await p.waitForSelector('.ed-unlike');
    await put(p, 'this invention'); await p.waitForSelector('.quote-offer:not([hidden])'); const focused = () => p.evaluate(() => document.activeElement.textContent); await p.keyboard.press('Tab'); await p.waitForTimeout(100); equal(await focused(), 'Read', 'the first'); await p.keyboard.press('Tab'); await p.waitForTimeout(100); equal(await focused(), 'Put right', 'the second'); await p.keyboard.press('Tab'); ok(await p.evaluate(() => AX.state.page.view.hasFocus), 'and back'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await within(() => file().includes(WORDS), 'put right by keyboard');
    await put(p, 'this discovery'); await p.keyboard.press('Alt+Enter'); await shown(p, BLOCK);
  }),
  () => check('the book’s words are never seen out of their place, and go when you go on to something else', async () => {
    const { p } = await open(`It was said “this invention of yours will create forgetfulness”${marker()}.`); await p.waitForSelector('.ed-unlike'); await p.evaluate(() => { const b = document.querySelector('.quote-offer'); window.SEEN = []; new MutationObserver(() => { if (!b.hidden) SEEN.push(getComputedStyle(b).visibility + ' ' + !!b.style.top); }).observe(b, { attributes: true }); });
    await put(p, 'this invention'); await p.waitForSelector('.quote-offer:not([hidden])'); await p.waitForFunction(() => SEEN.includes('visible true')); equal(await p.evaluate(() => SEEN.filter((x) => x === 'visible false')), [], 'out of place'); await p.keyboard.press('Tab'); await p.waitForFunction(() => document.activeElement.textContent === 'Read'); await p.focus('.read-foot button'); await p.waitForSelector('.quote-offer', { state: 'hidden' });
  }),
  () => check('Backspace after a quotation with its citation opens the citation', async () => {
    const text = `He said “${WORDS}” [@plato]${marker()}`, { p, file } = await open(text); await p.waitForSelector('.ed-from'); await p.keyboard.press('Control+End'); await p.keyboard.press('Backspace'); await p.keyboard.type(', 275'); await within(() => file().trim() === text.replace('@plato', '@plato, 275'), 'the page goes in: ' + file());
  }),
  () => check('a quotation in a quotation belongs to it, and of two alike the one you are in is put right', async () => {
    const at = (s) => { const x = wordsBefore({ doc: { lineAt: () => ({ from: 0 }) }, sliceDoc: (a, b) => s.slice(a, b) }, { from: s.length }); return x && s.slice(x.from, x.to); }; equal(at('So “““Whale,” he wrote,” I read” '), '““Whale,” he wrote,” I read', 'all of it'); equal(at('He said “one” and “two” '), 'two', 'the last');
    const block = (s, book) => { const state = EditorState.create({ doc: s + '\n' + marker() }), x = wordsBefore(state, { from: s.length + 1, book }); return s.slice(x.from, x.to); }; for (const own of ['\n> — Plato', '\n>\n> -- Plato, *Phaedrus* [@k, 3]', '\n> [@k, 3]', ' [@k, 3]', '\n> (Phaedrus, 3)', '\n> (Phaedrus, 3)\n> — Plato', '\n> — Plato\n>\n> (Phaedrus, 3).', ' (Phaedrus, 3)', ' (Phaedrus, 3). [@k]', ' [@k, 3].', ' (Phaedrus, 3) [@k, 3].', '\n> — Plato [@k, 3].', '']) equal(block('> one\n> two' + own), '> one\n> two', 'without your line on where it is from: ' + own);
    equal([block('> — one\n> — two', '— one\n— three'), block('> one\n> — two', 'one\n— three'), block('> one\n> — two\n> — Plato', 'one\n— three'), block('> one\n> (two)', 'one\n(three)'), block('> one (two)', 'one (three)'), block('> (one)')], ['> — one\n> — two', '> one\n> — two', '> one\n> — two', '> one\n> (two)', '> one (two)', '> (one)'], 'the last line of the book is the book’s');
    equal([block('> one (two) (Walden, 3)', 'one (two)'), block('> one (two)', 'one (two)'), block('> one (tow) [@k].', 'one (two)')], ['> one (two)', '> one (two)', '> one (tow)'], 'brackets of the book, and yours behind them');
    equal([fair('“one … four”', 'one two three four'), fair('“one … five”', 'one two three four')], [true, false], 'words left out within quotation marks');
    const one = `“this invention of yours will create forgetfulness”${marker()}`, { p, file } = await open(one + '.\n\nAgain ' + one + '.'); await within(async () => (await p.evaluate(() => [...document.querySelectorAll('.ed-unlike')].map((e) => e.textContent).join(' '))).split('invention').length === 3, 'both'); /* each in pieces: its last word is held to the sign after it */ await p.keyboard.press('Control+End'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft'); await p.waitForSelector('.quote-offer:not([hidden])'); await p.click('.quote-offer >> text=Put right'); await within(() => file().includes('Again “' + WORDS), 'the second'); ok(file().startsWith('“this invention'), 'the first is left');
  }),
  () => check('below a passage, where it is from is yours: a changed word is put right above it, and an ellipsis is still fair', async () => {
    const told = (p) => p.evaluate(() => [...document.querySelectorAll('.ed-unlike')].map((e) => e.textContent).join(' ')), below = '\n> (Phaedrus, 275a)\n> — Plato\n', { p, file } = await open('> this invention of yours will create forgetfulness' + below + marker() + '\n\nMore.'); await within(async () => /invention/.test(await told(p)), 'told'); equal(/Phaedrus|Plato/.test(await told(p)), false, 'only the words of the book');
    await put(p, 'this invention'); await p.waitForSelector('.quote-offer:not([hidden])'); await p.click('.quote-offer >> text=Put right'); await within(() => file().includes('> ' + WORDS + below), 'put right, and yours stays: ' + file()); await p.waitForSelector('.ed-unlike', { state: 'detached' });
    const same = await open('> this invention of yours will create forgetfulness (Phaedrus, 275a) [@plato].\n' + marker()); await put(same.p, 'this invention'); await same.p.waitForSelector('.quote-offer:not([hidden])'); await same.p.click('.quote-offer >> text=Put right'); await within(() => same.file().includes('> ' + WORDS + ' (Phaedrus, 275a) [@plato].'), 'the citation and its full stop stay: ' + same.file()); await same.p.waitForSelector('.ed-unlike', { state: 'detached' });
    const two = await open('> this discovery … will create forgetfulness' + below + marker() + '\n\n> this invention … will create forgetfulness' + below + marker()); await within(async () => /invention/.test(await told(two.p)), 'the changed one'); equal((await told(two.p)).includes('discovery'), false, 'words left out are fair');
  }),
  () => check('Backspace after a quotation takes what you see, not the mark behind it', async () => {
    const { p, file } = await open(`He said “${WORDS}”${marker()}`); await p.waitForSelector('.ed-from'); await p.keyboard.press('Control+End'); await p.keyboard.press('Backspace'); await within(() => file().includes(`${WORDS}<!-- ax-quote`), 'the closing mark went: ' + file());
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
