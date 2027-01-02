// Quotations in the running app: taken from the book beside the page, followed back to their line, and told apart from
// the book's words when they no longer are. Every check has its own archive.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditorState } from '../ui/vendor/codemirror/state.js';
import { chapterOf } from '../ui/desk/chapter-place.js';
import { fair, fitted, marksIn, pageOf, unlike, wordsBefore } from '../ui/desk/quoting.js';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books', 'w-phaedrus'), BLOCK = 't-phaedrus-2:358', FIRST = 't-phaedrus-1:58';
const t = await openStudio(), { check } = t.runner, WORDS = 'this discovery of yours will create forgetfulness';
async function open(text, before = () => {}) {
  const a = await t.archive({ title: 'On Shelves', kind: 'essay', chapters: [{ n: 1, title: 'On Shelves', text }] }); fs.cpSync(SEED, path.join(a.dir, 'books', 'w-phaedrus'), { recursive: true }); before(a.dir);
  const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
  return { a, p, file: () => a.files()['01'] };
}
const put = (p, text) => p.evaluate((text) => { const v = AX.state.page.view, at = v.state.doc.toString().indexOf(text) + text.length; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); }, text);
const within = async (what, name) => { for (let i = 0; i < 200; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name); };
const beside = async (p) => { await p.keyboard.press('Alt+b'); await p.click('.beside-kinds button:text-is("Books")'); await p.click('.beside-book:has-text("Phaedrus")'); await p.waitForSelector('.desk-beside .book .blk'); };
// Words chosen in the book beside the page, as the mouse would choose them, and Q.
const choose = (p, block, from, to) => p.evaluate(async ([block, from, to]) => { const { rangeOf } = await import('/ui/reader/offsets.js'); const b = document.querySelector(`.desk-beside [data-block="${block}"]`), s = getSelection(), i = b._text.indexOf(from), j = b._text.indexOf(to, i) + to.length; b.scrollIntoView({ block: 'center' }); s.removeAllRanges(); s.addRange(rangeOf(b, i, j)); }, [block, from, to]);
const shown = (p, block) => p.waitForFunction((b) => { const el = document.querySelector(`.desk-beside [data-block="${b}"]`), r = el?.getBoundingClientRect(); return r && r.bottom > 64 && r.top < innerHeight; }, block);
const marker = (more = '') => `<!-- ax-quote id="q-001" work="w-phaedrus" text="t-phaedrus-2" block="${BLOCK}" start="1425" end="1474"${more} -->`;

// A press as a slow hand makes it, on something that has come to rest (hover waits for that).
const slowly = async (p, sel) => { await p.hover(sel); await p.mouse.down(); await p.waitForTimeout(150); await p.mouse.up(); };

const checks = [
  () => check('Type in Beside leaves the book at its full width behind the panel', async () => {
    const { p } = await open('Next.'); await beside(p);
    const pane = p.locator('.desk-beside'), width = () => pane.locator('.page-run').evaluate(el => el.clientWidth);
    for (const w of [1280, 1000]) {
      await p.setViewportSize({ width: w, height: 800 });
      await p.waitForFunction(w => Math.abs(document.querySelector('.desk-beside').offsetWidth - w * .44) <= 2, w);
      const before = await width();
      await pane.getByRole('button', { name: 'Type', exact: true }).click();
      await pane.locator('.type-sheet').waitFor();
      equal(await width(), before, 'book beside a draft at ' + w);
      await pane.locator('.face-option').first().focus();
      await p.keyboard.press('Alt+y');
      ok(await pane.locator('.type-sheet').isHidden(), 'Alt Y closes Beside Type from its faces');
    }
    await pane.getByRole('button', { name: 'Type', exact: true }).click();
    await pane.locator('.face-option').first().focus();
    await p.keyboard.press('Control+f');
    ok(await pane.getByRole('combobox', { name: 'Find in this book' }).isVisible(), 'search belongs to the book');
  }),
  () => check('leaving words out and adding your own in brackets is fair; another word is not', () => {
    const book = 'for this discovery of yours will create forgetfulness in the learners\' souls'; equal(['this discovery … will create forgetfulness', '[T]his discovery of yours', 'in the learners’ souls', 'this invention of yours', '…', 'forgetfulness … discovery', '« this discovery of yours »', "'this discovery … forgetfulness'"].map((x) => fair(x, book)), [true, true, true, false, false, false, true, true], 'fair');
    equal(unlike('This invention of yours,', 'this discovery of yours'), [['this', false], ['discovery', true], ['of yours', false]], 'the word that differs'); equal(unlike('one two', 'one and two or'), [['one', false], ['and', true], ['two', false], ['or', true]], 'words left out'); equal([fitted('This invention,', 'this discovery'), fitted('that one', 'this one.')], ['This discovery,', 'this one.'], 'in your sentence'); equal(marksIn('a ' + marker()).map((m) => [m.from, m.work, m.block]), [[2, 'w-phaedrus', BLOCK]], 'read');
  }),
  () => check('a passage is cited with the page it stands on, where the edition has pages', () => {
    const b = { pageLabel: '[26]', pageBreaks: [{ offset: 40, pageLabel: '[27]' }, { offset: 90, page: 28 }] };
    equal([pageOf(b, 0, 20), pageOf(b, 30, 60), pageOf(b, 40, 90), pageOf(b, 95, 99), pageOf({ pageLabel: 'p. xii' }, 0, 5), pageOf({ pageLabel: '274b' }, 0, 5), pageOf({ pageLabel: 'Cover' }, 0, 5), pageOf({}, 0, 5), pageOf(undefined, 0, 5)], ['26', '26–27', '27', '28', 'xii', '274b', '', '', ''], 'as it is printed');
  }),
  () => check('where a book has no pages the place is its chapter: its number, or its heading, and nothing where neither says one', () => {
    const of = (t, all = [t], names = ['Walden']) => chapterOf(t, all, names), ch = { label: 'CHAPTER IV', title: 'IV' };
    equal([of(ch), of({ label: 'Section 2', title: 'x' }), of({ title: 'SELF-RELIANCE' }), of({ title: 'OF THE PONDS IN WINTER' }), of({ title: 'Letter 1' }), of({ title: 'BOOK XVI' })], ['chap. IV', 'sec. 2', '“Self-Reliance”', '“Of the Ponds in Winter”', '“Letter 1”', '“Book XVI”'], 'as one cites it');
    equal([of(ch, [ch, { ...ch }]), of({ title: 'WALDEN.' }), of({ title: 'XII.' }), of({ title: 'Chapter 3' }), of({ title: 'a ] b' }), of({ title: 'x'.repeat(81) }), of({}), of(undefined)], ['', '', '', '', '', '', '', ''], 'nothing doubtful'); const twice = { title: 'To You' };
    equal([of(twice, [twice, { title: 'TO YOU.' }]), of({ title: 'SHAKSPEARE; OR, THE POET' }), of({ title: 'PART I: THE WAY OF THE WORLD' }), of({ title: 'TESS OF THE D’URBERVILLES' }), of({ title: 'MIX AND MATCH' }), of({ title: 'MR. AND MRS. SMITH' }), of({ title: 'THE U.S. AND THE WORLD' }), of({ title: 'BOOK I. OF THE YEAR MDCCCXLVIII' }), of({ title: 'I’M LATE' }), of({ title: 'EXTRACTS (Supplied by a Librarian)' })], ['', '“Shakspeare”', '“Part I: The Way of the World”', '“Tess of the D’Urbervilles”', '“Mix and Match”', '“Mr. and Mrs. Smith”', '“The U.S. and the World”', '“Book I. Of the Year MDCCCXLVIII”', '“I’m Late”', '“EXTRACTS (Supplied by a Librarian)”'], 'as one writes it');
  }),
  () => check('your questions stand beside the page, and a passage of theirs goes into the text with its citation', async () => {
    const { a, p, file } = await open('The king answers.\n\nNext.'), long = 'a preservative against the forgetfulness of old age', blocks = JSON.parse(fs.readFileSync(path.join(SEED, 'text', '001.json'), 'utf8')).blocks, start = blocks.find((b) => b.id === FIRST).text.replaceAll('\u00ad', '').indexOf(long), P = '/api/scholar/projects';
    const mine = (await a.api('POST', P, { title: 'On Shelves', manuscriptId: t.MS })).project.id, other = (await a.api('POST', P, { title: 'Research' })).project.id, note = async (id, b) => (await a.api('POST', `${P}/${id}/notes`, b)).note.id;
    await note(other, { kind: 'question', title: 'What is a shelf for?' }); const q = await note(mine, { kind: 'question', title: 'Does writing weaken memory?' }), c = await note(mine, { kind: 'claim', title: 'It keeps what we would lose.', parentId: q });
    const kept = await note(mine, { kind: 'evidence', title: long, parentId: c, links: [{ ref: FIRST, relation: 'supports', textId: 't-phaedrus-1', workId: 'w-phaedrus', blockId: FIRST, start, end: start + long.length, quote: long }] }); await note(mine, { kind: 'evidence', title: 'I forget what I write down.', parentId: c, links: [{ ref: c, relation: 'contradicts' }] }); await note(mine, { kind: 'evidence', title: 'An agent found this.', status: 'proposed', proposedBy: 'claude', parentId: c, links: [{ ref: c, relation: 'contradicts' }] });
    await put(p, 'king answers'); await p.keyboard.press('Alt+b'); await p.click('.beside-kinds >> text=Questions'); await p.waitForFunction(() => document.querySelectorAll('.beside-book').length === 2); equal(await p.$$eval('.beside-book', (l) => l.map((x) => [...x.children].map((y) => y.textContent).join('|'))), ['Does writing weaken memory?|', 'What is a shelf for?|Research'], 'those of this piece first');
    await p.keyboard.press('Enter'); await p.waitForSelector('.argue .ask-beam path', { state: 'attached' }); await p.waitForFunction(() => document.activeElement.matches('.argue-take')); const heard = await p.locator('.argue').ariaSnapshot(); ok(/Does writing weaken memory\?[\s\S]*It keeps what we would lose[\s\S]*For[\s\S]*a preservative[\s\S]*Phaedrus[\s\S]*Quote[\s\S]*Against[\s\S]*I forget what/.test(heard) && !/An agent/.test(heard), heard);
    await p.keyboard.press('Enter'); await within(() => file().includes('old age'), 'in the file'); ok(new RegExp(`^The king answers “${long}” \\[@[\\w-]+, “Introduction”\\]<!-- ax-quote [^\\n]*block="${FIRST}"[^\\n]*-->\\.\\n\\nNext\\.$`).test(file()), file()); await p.waitForFunction(() => document.querySelector('.argue-take').textContent === 'Quoted' && document.activeElement.closest('.cm-content'));
    await p.click('.argue-take'); await p.waitForTimeout(200); equal(file().split('old age').length, 2, 'pressed again it leads there, and is not quoted twice'); await p.evaluate(() => { const v = AX.state.page.view, d = v.state.doc.toString(), i = d.indexOf(' “a pres'); v.dispatch({ changes: { from: i, to: d.indexOf('-->', i) + 3 } }); }); await p.waitForFunction(() => document.querySelector('.argue-take').textContent === 'Quote');
    await p.click('.argue-book'); await shown(p, FIRST); equal(await p.textContent('.beside-name'), 'Phaedrus', 'its book'); await p.waitForFunction(() => CSS.highlights.get('quoted')?.size); await p.click('.beside-name'); await p.waitForFunction(() => document.querySelector('.beside-kinds [aria-pressed=true]')?.textContent === 'Questions' && document.querySelectorAll('.beside-book').length === 2); await p.keyboard.press('Enter'); await p.waitForSelector('.argue-take');
    await a.api('PATCH', `${P}/${mine}/notes/${c}`, { title: 'It keeps what we would soon lose.' }); await p.waitForFunction(() => /soon lose/.test(document.querySelector('.argue').textContent)); await a.api('DELETE', `${P}/${mine}/notes/${kept}`); await p.waitForFunction(() => !document.querySelector('.argue-take')); await p.reload(); await p.waitForSelector('.argue .ask-beam path', { state: 'attached' }); equal(await p.textContent('.beside-name'), 'Questions', 'there again with the piece');
  }),
  () => check('a passage copied with its citation comes into the page as a quotation, and as words alone when it cannot', async () => {
    const { p, file } = await open('The king answers.\n\nNext one.'), paste = (dressed = true) => p.evaluate(([x, dressed]) => { const d = new DataTransfer(); d.setData('text/plain', x.markdown.replace(/\n/g, '\r\n')); if (dressed) d.setData('text/html', x.html); AX.state.page.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [copied, dressed]);
    await p.click('.cm-content'); const copied = await p.evaluate(async ([block, quote]) => { const { api, A } = await import('/ui/js/archive.js'), { copyPassageWithCitation } = await import('/ui/desk/copy-quote.js'), b = (await A.loadText('t-phaedrus-2')).blocks.find((x) => x.id === block); return copyPassageWithCitation({ api, A, workId: 'w-phaedrus', textId: 't-phaedrus-2', blockId: block, start: b.text.replaceAll('\u00ad', '').indexOf(quote), quote }); }, [BLOCK, WORDS]); ok(copied?.html, 'copied');
    const live = `“${WORDS}” \\[@[\\w-]+\\]<!-- ax-quote [^\\n]*block="${BLOCK}"[^\\n]*-->`; await put(p, 'king answers'); await paste(); await within(() => file().includes('ax-quote'), 'in the file'); ok(new RegExp(`^The king answers ${live}\\.\\n\\nNext one\\.$`).test(file()), file());
    await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().lastIndexOf('one'); v.dispatch({ selection: { anchor: i, head: i + 3 } }); }); await paste(); await within(() => file().split('ax-quote').length === 3, 'in place of what was chosen'); ok(new RegExp(`Next ${live}\\.$`).test(file()), file());
    await p.route('**/api/works/*/source', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' })); const plain = copied.markdown.trim().slice(0, 30), times = () => file().split(plain).length - 1, was = times(); await put(p, 'Next'); await paste(); await within(() => times() === was + 1, 'the words are there all the same'); await paste(false); await within(() => times() === was + 2, 'and without their dress'); equal(file().split('ax-quote').length, 3, 'no more quotations');
  }),
  () => check('a passage pasted goes where you were, also when you write on, over long words chosen, and from the title into the text', async () => {
    const { p, file } = await open('The king answers.\n\nReplace TARGET here.\n\nLast.'), copy = (n) => p.evaluate(async ([block, n]) => { const { api, A } = await import('/ui/js/archive.js'), { copyPassageWithCitation } = await import('/ui/desk/copy-quote.js'), text = (await A.loadText('t-phaedrus-2')).blocks.find((x) => x.id === block).text.replaceAll('\u00ad', ''), quote = text.split(' ').slice(0, n).join(' '); return { quote, ...(await copyPassageWithCitation({ api, A, workId: 'w-phaedrus', textId: 't-phaedrus-2', blockId: block, start: 0, quote })) }; }, [BLOCK, n]);
    const paste = (x) => p.evaluate((x) => { const d = new DataTransfer(); d.setData('text/plain', x.markdown); d.setData('text/html', x.html); AX.state.page.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, x);
    await p.click('.cm-content'); const few = await copy(5); let go; const held = new Promise((r) => { go = r; }); await p.route('**/api/works/*/source', async (r) => { await held; await r.continue(); });
    await put(p, 'king answers'); await paste(few); await p.keyboard.type(' at last'); go(); await within(() => file().includes('ax-quote'), 'in the file'); ok(new RegExp('^The king answers “[^”]+” \\[@[^\\]]+\\]<!-- ax-quote [^\\n]*--> at last\\.').test(file()), file()); await p.keyboard.type('!'); await within(() => file().includes('--> at last!.'), 'you write on where you were');
    const many = await copy(60); await p.evaluate(() => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf('TARGET'); v.dispatch({ selection: { anchor: i, head: i + 6 } }); }); await paste(many); await within(() => file().includes('\n> '), 'on its own'); ok(!file().includes('TARGET') && file().includes('Replace  here.\n\n> ' + many.quote.slice(0, 30)), file());
    const last = await copy(5); await put(p, 'On Shelves'); await paste(last); await within(() => file().split('ax-quote').length === 4, 'from the title'); ok(/^“/.test(file()), file());
  }),
  () => check('what you type over or in the chosen words while a paste is on its way stays, and words that begin a passage are not the passage', async () => {
    const TEXT = 'Replace TARGET here.\n\nWHOLE\n\nMIDDLE\n\nLast.', { p, file } = await open(TEXT), copy = (n, style) => p.evaluate(async ([block, n, style]) => { const { api, A } = await import('/ui/js/archive.js'), { copyPassageWithCitation } = await import('/ui/desk/copy-quote.js'), text = (await A.loadText('t-phaedrus-2')).blocks.find((x) => x.id === block).text.replaceAll('\u00ad', ''), quote = text.split(' ').slice(0, n).join(' '); return copyPassageWithCitation({ api, A, workId: 'w-phaedrus', textId: 't-phaedrus-2', blockId: block, start: 0, quote, style }); }, [BLOCK, n, style]);
    const paste = (x) => p.evaluate((x) => { const d = new DataTransfer(); d.setData('text/plain', x.markdown); d.setData('text/html', x.html); AX.state.page.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, x), pick = (w, a = 0, b = w.length) => p.evaluate(([w, a, b]) => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf(w); v.dispatch({ selection: { anchor: i + a, head: i + b } }); }, [w, a, b]);
    let go = [], hold = true; await p.route('**/api/works/*/source', async (r) => { if (hold) await new Promise((x) => go.push(x)); await r.continue(); }); await p.click('.cm-content'); const free = async () => { await within(() => go.length, 'asked'); go.splice(0).forEach((x) => x()); };
    await pick('TARGET'); hold = false; const few = await copy(5); hold = true; await paste(few); await p.keyboard.type('MYWORDS'); await free(); await within(() => file().includes('ax-quote'), 'in the file'); ok(/^Replace “[^”]+” \[@[^\]]+\]<!-- ax-quote [^\n]*-->MYWORDS here\./.test(file()), 'typed over them: ' + file());
    await pick('WHOLE'); hold = false; const again = await copy(5); hold = true; await paste(again); await pick('WHOLE', 2, 2); await p.keyboard.type('yours'); await free(); await within(() => file().split('ax-quote').length === 3, 'the second'); ok(/-->WHyoursOLE\n/.test(file()), 'typed in them: ' + file());
    hold = false; const many = await copy(60); await pick('WHyoursOLE'); await p.evaluate(() => { const v = AX.state.page.view, l = v.state.doc.lineAt(v.state.selection.main.head); v.dispatch({ selection: { anchor: l.from, head: l.to } }); }); await paste(many); await within(() => file().includes('\n> '), 'the whole line'); ok(/here\.\n\n> [^\n]+\n\nMIDDLE\n/.test(file()), 'no empty lines are left: ' + file());
    const more = await copy(60); await pick('MIDDLE\n'); await paste(more); await within(() => !file().includes('MIDDLE'), 'the line and its break'); ok(/-->\n\n> [^\n]+\n\nLast\.$/.test(file()), 'what follows is not part of it: ' + file());
    const apa = await copy(5, 'apa'); await p.unroute('**/api/works/*/source'); await p.route('**/api/works/*/source', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' })); await pick('Shelves', 2, 2); const name = await p.textContent('.cm-content .cm-line'); await paste(apa); await within(() => file().startsWith(apa.markdown.trim() + '\n\nReplace '), 'above the text, as it was copied'); equal(await p.textContent('.cm-content .cm-line'), name, 'the title is let be');
  }),
  () => check('a passage pasted over whole paragraphs leaves the ones around them apart, and you write on behind it', async () => {
    const { p, file } = await open('First.\n\nONE\n\nTWO\n\nNext.\n\nTHREE\n\n  Indented.\n\nFOUR\n\nLast.'), copy = (n) => p.evaluate(async ([block, n]) => { const { api, A } = await import('/ui/js/archive.js'), { copyPassageWithCitation } = await import('/ui/desk/copy-quote.js'), text = (await A.loadText('t-phaedrus-2')).blocks.find((x) => x.id === block).text.replaceAll('\u00ad', ''); return copyPassageWithCitation({ api, A, workId: 'w-phaedrus', textId: 't-phaedrus-2', blockId: block, start: 0, quote: text.split(' ').slice(0, n).join(' ') }); }, [BLOCK, n]);
    const over = async (what, n, more) => { const x = await copy(n); await p.evaluate(([what, x]) => { const v = AX.state.page.view, i = v.state.doc.toString().indexOf(what), d = new DataTransfer(); v.focus(); v.dispatch({ selection: { anchor: i, head: i + what.length } }); d.setData('text/plain', x.markdown); d.setData('text/html', x.html); v.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [what, x]); await within(() => !file().includes(what.trim()), what.trim() + ' is there still'); await p.keyboard.type(more); await within(() => file().includes(more), 'not written on: ' + more); };
    await p.click('.cm-content');
    await over('ONE\n', 60, ' Mine.'); ok(/^First\.\n\n> [^\n]+--> Mine\.\n\nTWO\n\nNext\./.test(file()), 'its line and the break: ' + file());
    await over('TWO\n\n', 60, ' Yours.'); ok(/Mine\.\n\n> [^\n]+--> Yours\.\n\nNext\.\n\nTHREE\n/.test(file()), 'as far as the next paragraph: ' + file());
    await over('THREE\n', 60, ' Ours.'); ok(/Next\.\n\n> [^\n]+--> Ours\.\n\n  Indented\.\n\nFOUR/.test(file()), 'before a line that is set in: ' + file());
    await over('FOUR\n\n', 5, ' Theirs.'); ok(/Indented\.\n\n“[^\n]+--> Theirs\.\n\nLast\.$/.test(file()), 'a short one: ' + file());
  }),
  () => check('the last paragraph of a chapter, chosen with three clicks, gives way to a passage; and one Ctrl Z takes back only what was typed behind it', async () => {
    const a = await t.archive({ title: 'On Shelves', kind: 'essay', chapters: [{ n: 1, title: 'One', text: 'First.\n\nThe last of it.' }, { n: 2, title: 'Two', text: 'Untouched.' }] }); fs.cpSync(SEED, path.join(a.dir, 'books', 'w-phaedrus'), { recursive: true });
    const p = t.watch(await (await t.context()).newPage()); await p.goto(`${a.base}/ui/index.html?theme=mordant&nohint#studio/${t.MS}/01`, { timeout: 45000 }); await p.waitForFunction(() => window.AX?.state.page?.view); await p.evaluate(() => document.fonts.ready);
    const x = await p.evaluate(async (block) => { const { api, A } = await import('/ui/js/archive.js'), { copyPassageWithCitation } = await import('/ui/desk/copy-quote.js'), text = (await A.loadText('t-phaedrus-2')).blocks.find((b) => b.id === block).text.replaceAll('\u00ad', ''); return copyPassageWithCitation({ api, A, workId: 'w-phaedrus', textId: 't-phaedrus-2', blockId: block, start: 0, quote: text.split(' ').slice(0, 60).join(' ') }); }, BLOCK);
    await p.click('.cm-line:has-text("The last of it.")', { clickCount: 3 }); await p.waitForFunction(() => getSelection().toString().includes('The last of it.')); ok(await p.evaluate(() => { const s = AX.state.page.view.state, r = s.selection.main; return r.to > s.doc.toString().indexOf('last of it.') + 11; }), 'three clicks reach further than the chapter');
    await p.evaluate((x) => { const d = new DataTransfer(); d.setData('text/plain', x.markdown); d.setData('text/html', x.html); AX.state.page.view.contentDOM.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, x);
    await p.waitForFunction(() => AX.state.page.view.state.doc.toString().includes('ax-quote')); await p.keyboard.type(' Mine.'); await within(() => a.files()['01'].includes('Mine.'), 'written on'); ok(/^First\.\n\n> [^\n]+--> Mine\.$/.test(a.files()['01'].trimEnd()), 'a quotation in its place: ' + a.files()['01']); equal(a.files()['02'].trimEnd(), 'Untouched.', 'the next chapter');
    await p.keyboard.press('Control+z'); await within(() => !a.files()['01'].includes('Mine.'), 'taken back'); ok(a.files()['01'].includes('ax-quote'), 'the quotation stays: ' + a.files()['01']);
  }),
  () => check('a book that opens with the manuscript leaves the keyboard in the writing', async () => {
    const { p } = await open('Next.'); await beside(p); await p.reload(); await p.waitForSelector('.desk-beside .book .blk'); await p.waitForFunction(() => document.activeElement.closest('.cm-content')); await p.waitForTimeout(400); ok(await p.evaluate(() => !!document.activeElement.closest('.cm-content')), 'in the writing, and not in the book');
  }),
  () => check('a mark with a note, pressed in the book beside the page, shows the note, also where it stood below what you see, and offers to quote it', async () => {
    const { a, p, file } = await open('A line of mine.'); await put(p, 'of mine.'); await beside(p); const quote = await p.evaluate((b) => { const e = document.querySelector('.desk-beside [data-block="' + b + '"]'); return e._text.slice(0, 30); }, FIRST).catch(() => ''); ok(quote, 'the book is open at its beginning');
    await a.api('POST', '/api/annotations', { textId: 't-phaedrus-1', block: FIRST, start: 0, end: 30, quote, kind: 'note', note: 'Ask him about the plane tree.' }); const mark = `.desk-beside [data-block="${FIRST}"] mark.hl`, note = '.desk-beside .note.under', shownNote = '.desk-beside :is(.reference-leaf .note, .note.under)'; await p.waitForSelector(mark, { state: 'attached' }); await p.waitForSelector(note, { state: 'attached' });
    await p.evaluate((m) => { const s = document.querySelector('.desk-beside .page-run'), box = s.getBoundingClientRect(); s.scrollTop += document.querySelector(m).getClientRects()[0].top - box.bottom + 60; }, mark); await p.waitForTimeout(100); await p.evaluate((m) => document.querySelector(m).click(), mark);
    await p.waitForFunction((n) => { const el = document.querySelector(n), run = document.querySelector('.desk-beside .page-run'); if (!el || !run) return false; const r = el.getBoundingClientRect(), b = run.getBoundingClientRect(); return r.height > 0 && r.top >= b.top && r.bottom <= b.bottom && r.left >= b.left && r.right <= b.right; }, shownNote); equal((await p.textContent(shownNote + ' .nt')).trim(), 'Ask him about the plane tree.', 'your note');
    const quoteBtn = p.locator(shownNote + ' .note-acts button', { hasText: 'Quote' });
    ok(await quoteBtn.isVisible(), 'pressed mark with a note offers Quote');
    if (await p.locator('.desk-beside .reference-leaf').count()) { await p.keyboard.press('Escape'); await p.waitForSelector('.desk-beside .reference-leaf', { state: 'detached' }); await p.waitForSelector(note, { state: 'attached' }); await p.keyboard.press('Escape'); await p.waitForFunction(() => !!document.activeElement?.closest('.cm-content')); }
    // Pressing the mark again and clicking Quote inserts the marked passage into the manuscript with its citation.
    await p.evaluate((m) => document.querySelector(m).click(), mark);
    await p.waitForSelector(shownNote + ' .note-acts button:has-text("Quote")');
    await p.locator(shownNote + ' .note-acts button', { hasText: 'Quote' }).click();
    await within(() => file().includes(`block="${FIRST}"`), 'quoted passage from marked note into manuscript');
    ok(file().includes(quote.trim().slice(1, 20)), 'quoted words stand in the manuscript: ' + file());
    await p.waitForSelector('.desk-beside .reference-leaf', { state: 'detached' });
    await p.waitForSelector(note, { state: 'attached' });
  }),
  () => check('a bookmark in the book beside the manuscript is the book’s, and is kept', async () => {
    const { a, p } = await open('Next.'); await beside(p); await p.locator('.desk-beside .book .blk').first().click(); await p.keyboard.press('b'); await p.waitForSelector('.desk-beside .ribbon:not([hidden])');
    await within(async () => JSON.stringify(await a.api('GET', '/api/state')).includes('"bookmarks.w-phaedrus":[{'), 'in the archive');
  }),
  () => check('a passage goes from the book into the line with its place, and the book is a source', async () => {
    const { a, p, file } = await open('The king answers.\n\nNext.'); await put(p, 'king answers'); await beside(p); await choose(p, FIRST, 'a preservative', 'old age'); await p.keyboard.press('q');
    await within(() => file().includes('old age'), 'in the file'); ok(new RegExp(`^The king answers “a preservative against the forgetfulness of old age” \\[@[\\w-]+, “Introduction”\\]<!-- ax-quote [^\\n]*block="${FIRST}"[^\\n]*-->\\.\\n\\nNext\\.$`).test(file()), 'the text and nothing else: ' + file()); equal((await a.api('GET', '/api/scholar/sources')).sources?.[0]?.title ?? 'none', 'Phaedrus', 'a source'); await p.waitForSelector('.ed-from'); equal(await p.locator('.ed-from.changed').count(), 0, 'the book’s own words'); equal(await p.locator('.writing-page .margin.right .note').count(), 0, 'not a note to self');
  }),
  () => check('a passage taken over two paragraphs keeps the link to its book', async () => {
    const { p, file, a } = await open('A river.'); await put(p, 'river.'); await beside(p);
    const q = await p.evaluate(async () => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const blocks = [...document.querySelectorAll('.desk-beside .column [data-block]')].filter(x => x._text);
      const i = blocks.findIndex((b, i) => b._text.length > 100 && blocks[i + 1]?._text.length > 100);
      const b = blocks[i], z = blocks[i + 1], at = b._text.lastIndexOf(' ', b._text.length - 36) + 1, to = z._text.indexOf(' ', 35);
      const r = rangeOf(b, at, b._text.length), end = rangeOf(z, 0, to);
      b.scrollIntoView({ block: 'center' }); r.setEnd(end.endContainer, end.endOffset);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return [b.dataset.block, z.dataset.block, b._text.slice(at).trim(), z._text.slice(0, to).trim()];
    });
    await p.keyboard.press('q');
    await within(() => file().includes('ax-quote'), 'a saved quotation');
    for (const part of ['block="' + q[0] + '"', 'through="' + q[1] + '"', q[2], q[3]]) ok(file().includes(part), file());
    const result = await a.api('POST', '/api/scholar/quotations/verify', { markdown: file(), includeRecords: false });
    ok(result.exact === 1, JSON.stringify(result));
    await p.waitForSelector('.ed-from'); equal(await p.locator('.ed-from.changed').count(), 0);
    await p.locator('.ed-from').click();
    await p.waitForFunction(() => CSS.highlights.get('quoted')?.size === 2);
    equal(await p.evaluate(() => [...CSS.highlights.get('quoted')].map(r => r.toString().replaceAll('\u00ad', '').replaceAll('\u00a0', ' ')).join('\n')), q.slice(2).join('\n'));
  }),
  () => check('a long passage stands by itself, with the number of its source at its last word', async () => {
    const { p, file } = await open('The king answers.\n\nNext.'); await put(p, 'king answers.'); await beside(p); const words = await p.evaluate(() => { const b = [...document.querySelectorAll('.desk-beside .book .blk')].find((x) => x._text && x._text.split(/\s+/).length > 60 && !/\n/.test(x._text)); return [b.dataset.block, ...[0, 50].map((n) => b._text.split(/\s+/).slice(n, n + 5).join(' '))]; }); await choose(p, ...words); await p.keyboard.press('q');
    await within(() => file().includes(words[2]), 'in the file'); ok(/^The king answers\.\n\n> [^\n]+ \[@[\w-]+, “Introduction”\]<!-- ax-quote [^\n]*-->\n\nNext\.$/.test(file()), 'on its last line: ' + file()); await p.waitForSelector('.ed-from'); equal(await p.locator('.ed-from.changed').count(), 0, 'the book’s own words');
    ok(await p.evaluate(() => { const no = document.querySelector('.ed-q .cite-no, .ed-q .ed-cite').getBoundingClientRect(), line = no && document.querySelector('.ed-q'), r = document.createRange(), walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT); let last = null, n; while ((n = walk.nextNode())) if (n.data.trim() && !n.parentElement.closest('.ed-cite, .ed-from')) last = n; r.setStart(last, last.data.trimEnd().length - 1); r.setEnd(last, last.data.trimEnd().length); const w = r.getBoundingClientRect(); return Math.abs(no.top - w.top) < 20 && no.left >= w.left; }), 'behind its last word');
  }),
  () => check('quoted from the name of a chapter that begins with a footnote, a passage goes to its words and the footnote stays whole', async () => {
    const { p, file } = await open('[^1]: Opening footnote.\n\nWords here[^1].'); await put(p, 'On Shelves'); await beside(p); await choose(p, FIRST, 'a preservative', 'old age'); await p.keyboard.press('q');
    await within(() => file().includes('old age'), 'in the file'); ok(/^\[\^1\]: Opening footnote\.\n\n“a preservative against the forgetfulness of old age” \[@[\w-]+, “Introduction”\]<!-- ax-quote [^\n]*-->Words here\[\^1\]\.$/.test(file()), file());
  }),
  () => check('one press goes back to the line, and the caret stays in the writing after Esc', async () => {
    const { p } = await open(`It was said “${WORDS}”${marker()}.`); await p.click('.ed-from'); await shown(p, BLOCK); await p.keyboard.press('Escape'); await within(() => p.evaluate(() => AX.state.page.view.hasFocus), 'back in the writing');
  }),
  () => check('the book has a sentence more in that paragraph since: the press goes to the words, and none is said to be another', async () => {
    const RAIN = 'It had rained all day. ', other = marker().replace('q-001', 'q-002'), { p, file } = await open(`It was said “${WORDS}”${marker()}. Again: “${WORDS}”${other}.`, (dir) => {
      const T = path.join(dir, 'books', 'w-phaedrus', 'text'), f = fs.readdirSync(T).map((x) => path.join(T, x)).find((x) => JSON.parse(fs.readFileSync(x, 'utf8')).id === 't-phaedrus-2'), c = JSON.parse(fs.readFileSync(f, 'utf8')), b = c.blocks.find((x) => x.id === BLOCK), start = b.text.indexOf(WORDS), Q = path.join(dir, 'scholar', 'quotations');
      b.text = RAIN + b.text; fs.writeFileSync(f, JSON.stringify(c)); fs.mkdirSync(Q, { recursive: true }); for (const [id, quote] of [['q-001', WORDS], ['q-002', WORDS]]) fs.writeFileSync(path.join(Q, id + '.json'), JSON.stringify({ id, workId: 'w-phaedrus', textId: 't-phaedrus-2', blockId: BLOCK, start: 1425, end: 1474, quote }));
      equal(start, 1425, 'where the mark says');
    });
    await p.waitForSelector('.ed-from'); await within(() => p.evaluate(() => { const m = AX.state.page.view; return !!m && document.querySelectorAll('.ed-from').length === 2; }), 'two marks'); await p.waitForResponse((r) => r.url().endsWith('/quotations/verify'), { timeout: 4000 }).catch(() => {}); equal(await p.locator('.ed-unlike').count(), 0, 'they are the book’s');
    await p.locator('.ed-from').first().click(); await shown(p, BLOCK); await within(async () => await p.evaluate(() => [...(CSS.highlights.get('quoted') || [])].map((r) => r.toString()).join('').replaceAll('\u00ad', '')) === WORDS, 'its words are lit'); ok(file().includes(marker()), 'the draft is as it was');
  }),
  () => check('Sources open beside the page and leave the mark of a quotation in sight', async () => {
    const { p } = await open(`“${WORDS}”${marker()}`); await p.waitForSelector('.ed-from'); await p.keyboard.press('Alt+s'); await p.waitForSelector('.src-panel:not([hidden])'); const [ends, mark] = await p.evaluate(() => [document.querySelector('.src-panel').getBoundingClientRect().right, document.querySelector('.ed-from').getBoundingClientRect().left]); ok(ends > 200 && mark >= ends, `the panel ends at ${ends}, the mark begins at ${mark}`);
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
    const at = (s) => { const x = wordsBefore({ doc: { lineAt: () => ({ from: 0 }) }, sliceDoc: (a, b) => s.slice(a, b) }, { from: s.length }); return x && s.slice(x.from, x.to); }; equal(at('So “““Whale,” he wrote,” I read” '), '““Whale,” he wrote,” I read', 'all of it'); equal(at('He said “one” and “two” '), 'two', 'the last'); equal(at('He says “the king answers” [@plato, “Introduction”]'), 'the king answers', 'a chapter named in the citation is not the quotation'); equal([at('“The king” [@plato, “Introduction”, 129], he says.'), at('“The king” [@plato, “Introduction”] [@plato, “Part 2”]')], ['The king', 'The king'], 'also with words or another one behind it'); equal([at('“The king” [@plato], a “sweet” line'), at('“The king” [@plato]. Then “the other”'), at('“The king” [@plato], and “the other” he says [@plato]'), at('“The king” and “the other”, he says')], ['The king', 'the other', 'the other', 'the other'], 'your own words in quotation marks behind the citation; the mark right behind a quotation is its own');
    const block = (s, book) => { const state = EditorState.create({ doc: s + '\n' + marker() }), x = wordsBefore(state, { from: s.length + 1, book }); return s.slice(x.from, x.to); }; for (const own of ['\n> — Plato', '\n>\n> -- Plato, *Phaedrus* [@k, 3]', '\n> [@k, 3]', ' [@k, 3]', '\n> (Phaedrus, 3)', '\n> (Phaedrus, 3)\n> — Plato', '\n> — Plato\n>\n> (Phaedrus, 3).', ' (Phaedrus, 3)', ' (Phaedrus, 3). [@k]', ' [@k, 3].', ' [@k, 3], he says.', ' [@k, 3], he says [@j].', ' [@k, 3] [@j]', ' (Phaedrus, 3) [@k], he says.', '\n> [@k, 3], he says.', '\n> — Plato [@k], he says.', ' (Phaedrus, 3) [@k, 3].', '\n> — Plato [@k, 3].', '']) equal(block('> one\n> two' + own), '> one\n> two', 'without your line on where it is from: ' + own);
    equal([block('> — one\n> — two', '— one\n— three'), block('> one\n> — two', 'one\n— three'), block('> one\n> — two\n> — Plato', 'one\n— three'), block('> one\n> (two)', 'one\n(three)'), block('> one (two)', 'one (three)'), block('> (one)')], ['> — one\n> — two', '> one\n> — two', '> one\n> — two', '> one\n> (two)', '> one (two)', '> (one)'], 'the last line of the book is the book’s');
    equal([block('> one [@k] two', 'one two'), block('> [@k] one two', 'one two'), block('> tow [@k], he says.', 'one two'), block('> one … [@k], he says.', 'one two he says')], ['> one [@k] two', '> [@k] one two', '> tow', '> one … [@k], he says.'], 'the book’s words on both sides of a citation');
    equal([block('> one (two) (Walden, 3)', 'one (two)'), block('> one (two)', 'one (two)'), block('> one (tow) [@k].', 'one (two)')], ['> one (two)', '> one (two)', '> one (tow)'], 'brackets of the book, and yours behind them');
    equal([fair('“one … four”', 'one two three four'), fair('“one … five”', 'one two three four')], [true, false], 'words left out within quotation marks');
    const one = `“this invention of yours will create forgetfulness”${marker()}`, { p, file } = await open(one + '.\n\nAgain ' + one + '.'); await within(async () => (await p.evaluate(() => [...document.querySelectorAll('.ed-unlike')].map((e) => e.textContent).join(' '))).split('invention').length === 3, 'both'); /* each in pieces: its last word is held to the sign after it */ await p.keyboard.press('Control+End'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft'); await p.waitForSelector('.quote-offer:not([hidden])'); await p.click('.quote-offer >> text=Put right'); await within(() => file().includes('Again “' + WORDS), 'the second'); ok(file().startsWith('“this invention'), 'the first is left');
  }),
  () => check('below a passage, where it is from is yours: a changed word is put right above it, and an ellipsis is still fair', async () => {
    const told = (p) => p.evaluate(() => [...document.querySelectorAll('.ed-unlike')].map((e) => e.textContent).join(' ')), below = '\n> (Phaedrus, 275a)\n> — Plato\n', { p, file } = await open('> this invention of yours will create forgetfulness' + below + marker() + '\n\nMore.'); await within(async () => /invention/.test(await told(p)), 'told'); equal(/Phaedrus|Plato/.test(await told(p)), false, 'only the words of the book');
    await put(p, 'this invention'); await p.waitForSelector('.quote-offer:not([hidden])'); await p.click('.quote-offer >> text=Put right'); await within(() => file().includes('> ' + WORDS + below), 'put right, and yours stays: ' + file()); await p.waitForSelector('.ed-unlike', { state: 'detached' });
    const same = await open('> this invention of yours will create forgetfulness (Phaedrus, 275a) [@plato].\n' + marker()); await put(same.p, 'this invention'); await same.p.waitForSelector('.quote-offer:not([hidden])'); await same.p.click('.quote-offer >> text=Put right'); await within(() => same.file().includes('> ' + WORDS + ' (Phaedrus, 275a) [@plato].'), 'the citation and its full stop stay: ' + same.file()); await same.p.waitForSelector('.ed-unlike', { state: 'detached' });
    const on = await open('> this invention of yours will create forgetfulness [@plato, “Part 2”], he says.' + marker()); await put(on.p, 'this invention'); await on.p.waitForSelector('.quote-offer:not([hidden])'); await on.p.click('.quote-offer >> text=Put right'); await within(() => on.file().includes('> ' + WORDS + ' [@plato, “Part 2”], he says.<!--'), 'the citation and what you wrote behind it stay: ' + on.file()); await on.p.waitForSelector('.ed-unlike', { state: 'detached' });
    const two = await open('> this discovery … will create forgetfulness' + below + marker() + '\n\n> this invention … will create forgetfulness' + below + marker()); await within(async () => /invention/.test(await told(two.p)), 'the changed one'); equal((await told(two.p)).includes('discovery'), false, 'words left out are fair');
  }),
  () => check('Backspace after a quotation takes what you see, not the mark behind it', async () => {
    const { p, file } = await open(`He said “${WORDS}”${marker()}`); await p.waitForSelector('.ed-from'); await p.keyboard.press('Control+End'); await p.keyboard.press('Backspace'); await within(() => file().includes(`${WORDS}<!-- ax-quote`), 'the closing mark went: ' + file());
  }),
];
await Promise.all([0, 1, 2].map(async () => { while (checks.length) await checks.shift()(); }));
await t.finish();
