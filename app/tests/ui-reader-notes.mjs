// Marking and annotating: the fewest moves, kept in the archive, never lost, never touching the book's words.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';
import { patient } from './ui-harness.mjs';

const B = (n, b = 2) => `t-moby-dick-${n}:${b}`;
const until = async (fn, what) => { for (const end = Date.now() + patient(6000); Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return; throw new Error('never: ' + what); };
const words = async (p, n, len = 24, b = 2) => { const w = await p.evaluate(([id, len]) => document.querySelector(`[data-block="${id}"]`)._text.slice(4, 4 + len).trim(), [B(n, b), len]); await select(p, B(n, b), w); await p.waitForSelector('.selbar:not([hidden])'); return w; };

// Two archives side by side; in each, one check after another, because they write to the same files.
async function lane(t, checks) {
  const open = (n, o) => t.page('#reader/t-moby-dick-' + n, o);
  const kept = (n) => { let raw = ''; try { raw = fs.readFileSync(path.join(t.dir, 'notes', 'w-moby-dick.jsonl'), 'utf8'); } catch { /* none yet */ } return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n); };
  for (const one of checks({ t, check: t.runner.check, open, kept })) await one();
}
const first = await openReader(), second = await openReader(undefined, first);
await Promise.all([lane(first, ({ t, check, open, kept }) => [
  () => check('N begins a note in the right margin; it is saved as it is written, and stays after a reload', async () => {
    const p = await open(6), w = await words(p, 6); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('First line\nsecond, with “quotes” & <b>signs</b>'); await until(() => kept(6)[0]?.note.endsWith('</b>'), 'saved while typing');
    await p.keyboard.press('Escape'); ok(await p.evaluate(() => document.activeElement.classList.contains('column')), 'focus returns to the page'); equal([kept(6).length, kept(6)[0].quote, kept(6)[0].note], [1, w, 'First line\nsecond, with “quotes” & <b>signs</b>'], 'note');
    await p.reload(); const mine = p.locator('.book[data-text="t-moby-dick-6"] .nt'); await mine.waitFor(); equal(await mine.innerText(), 'First line\nsecond, with “quotes” & <b>signs</b>', 'after reload');
    const where = () => p.evaluate(() => { const P = AX.state.page, n = P.right.querySelector('.note').getBoundingClientRect(), m = P.col.querySelector('mark').getBoundingClientRect(), c = P.col.getBoundingClientRect(); return [n.left > c.right, Math.abs(n.top - m.top) < 24]; }), r = await where(); if (!r[1]) await until(async () => (await where())[1], 'at its line'); ok(r[0], 'on the right');
  }),
  () => check('a mark over two paragraphs is kept in both, and overlapping marks each keep their words', async () => {
    const p = await open(9); await p.evaluate(async ([a, b]) => { const { rangeOf } = await import('/ui/reader/offsets.js'), q = (id) => document.querySelector(`[data-block="${id}"]`), r = document.createRange(), x = rangeOf(q(a), 10, 20), y = rangeOf(q(b), 0, 12); r.setStart(x.startContainer, x.startOffset); r.setEnd(y.endContainer, y.endOffset); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, [B(9, 2), B(9, 3)]);
    await p.waitForSelector('.selbar:not([hidden])'); await p.keyboard.press('m'); await until(() => kept(9).length === 2, 'two'); equal(kept(9).map((a) => a.target), [B(9, 2), B(9, 3)], 'each paragraph'); const all = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text, B(9, 2)); equal(kept(9)[0].quote, all.slice(10).trim(), 'words');
  }),
  () => check('when it cannot be saved the note stays, says so, and is saved on trying again', async () => {
    const p = await open(10); await words(p, 10); await p.route('**/api/annotations', (r) => r.abort()); await p.keyboard.press('n'); await p.keyboard.type('Keep me'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); equal(await p.locator('.nt').innerText(), 'Keep me', 'still there'); equal(kept(10).length, 0, 'not kept yet');
    await p.unroute('**/api/annotations'); await p.click('.read-status >> text=Try again'); await until(() => kept(10)[0]?.note === 'Keep me', 'saved');
  }),
  () => check('when only the answer is lost, trying again does not make the note twice', async () => {
    const p = await open(15); await words(p, 15); let lost = 0; await p.route('**/api/annotations', async (r) => { if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Once'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); equal(kept(15).map((a) => a.note), ['Once'], 'the archive has it');
    await p.keyboard.type(' only'); await until(() => kept(15).some((a) => a.note === 'Once only'), 'saved'); equal(kept(15).length, 1, 'one note'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Once only'); equal(await p.locator('.book[data-text="t-moby-dick-15"] .nt').count(), 1, 'one on the page');
  }),
  () => check('nothing typed is lost when the window closes at once, or when you leave after a save that failed', async () => {
    const p = await open(11); await words(p, 11); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Typed and gone'); await p.reload(); equal(kept(11).length, 0, 'the archive never heard of it');
    await p.unroute('**/api/annotations*'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-11"] .nt >> text=Typed and gone'); equal(kept(11).map((a) => a.note), ['Typed and gone'], 'kept after all, once'); equal(await p.evaluate(() => localStorage.getItem('alexandria.unsaved-notes')), null, 'nothing left behind');
    await p.click('.book[data-text="t-moby-dick-11"] .nt'); await p.keyboard.press('End'); await p.route('**/api/annotations/*', (r) => r.abort()); await p.keyboard.type(', and changed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library');
    await p.unroute('**/api/annotations/*'); await p.evaluate(() => AX.go('#reader/t-moby-dick-11')); await until(() => kept(11)[0].note === 'Typed and gone, and changed', 'the change too'); equal(kept(11).length, 1, 'one note');
  }),
  () => check('a note the archive refused stays with its window while that is open, and is kept by the next one when it has closed', async () => {
    const p = await open(17); await words(p, 17); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Only here'); await p.waitForSelector('.saying .read-status >> text=could not be saved');
    const next = async () => { const q = await p.context().newPage(); q.setDefaultTimeout(6000); await q.goto(t.base + '/ui/index.html#reader/t-moby-dick-17'); await q.waitForSelector('.book .blk'); return q; };
    const q = await next(); await q.waitForTimeout(3000); equal(kept(17).length, 0, 'left alone'); await p.close(); const r = await next(), s = await next(); await Promise.all([q, r, s].map((x) => x.reload())); await until(() => kept(17).length > 0, 'kept'); await Promise.all([q, r, s].map((x) => x.waitForFunction(() => localStorage.getItem('alexandria.unsaved-notes') === null))); await q.waitForTimeout(600); equal(kept(17).map((a) => a.note), ['Only here'], 'once, though three windows opened');
  }),
  () => check('a note left behind is kept once, also when you go to another book and back while it is on its way; a refused one says so', async () => {
    const p = await open(18); await words(p, 18); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Left behind'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.reload();
    await p.waitForSelector('.saying .read-status >> text=not in the archive yet', { timeout: 15000 }); equal(kept(18).length, 0, 'refused'); await p.unroute('**/api/annotations*'); await p.reload(); await p.waitForSelector('.book .blk');
    for (const to of ['#library', '#reader/t-moby-dick-18', '#library', '#reader/t-moby-dick-18']) { await p.evaluate((x) => AX.go(x), to); await p.waitForSelector(to === '#library' ? '.page.library' : '.book .blk'); }
    await p.waitForSelector('.book[data-text="t-moby-dick-18"] .nt >> text=Left behind', { timeout: 15000 }); await p.waitForTimeout(400); equal(kept(18).map((a) => a.note), ['Left behind'], 'once'); equal(await p.locator('.book[data-text="t-moby-dick-18"] .nt').count(), 1, 'one on the page');
  }),
  () => check('a note from another day can be removed and brought back, whole', async () => {
    let p = await open(13); const w = await words(p, 13); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Bring me back'); await p.keyboard.press('Escape'); await until(() => kept(13).length === 1, 'kept'); await p.reload(); const n = p.locator('.book[data-text="t-moby-dick-13"] .note'); await n.waitFor();
    // The button is there while the pointer is on the note, and a late face can still move the note from under it.
    for (let i = 0; i < 12; i++) { await n.hover(); if (await n.getByRole('button', { name: 'Remove' }).click({ timeout: 700 }).then(() => true, () => false)) break; } await until(() => kept(13).length === 0, 'removed'); await p.route('**/api/annotations/**', (r) => r.abort()); await p.click('.read-status >> text=Undo'); await p.waitForSelector('.saying .read-status >> text=could not be brought back'); await p.unroute('**/api/annotations/**');
    await p.click('.read-status >> text=Try again'); await until(() => kept(13).length === 1, 'back'); equal([kept(13)[0].quote, kept(13)[0].note], [w, 'Bring me back']); await n.waitFor();
  }),
  () => check('leaving the book in the middle of a word saves the whole of it, once', async () => {
    const p = await open(12); await words(p, 12); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('In one breath'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate(() => AX.go('#reader/t-moby-dick-12'));
    await until(() => kept(12).length === 1, 'kept'); await p.waitForSelector('.book[data-text="t-moby-dick-12"] .nt >> text=In one breath'); await p.waitForTimeout(300); equal(kept(12).map((a) => a.note), ['In one breath'], 'once');
  }),
  () => check('notes stand in Your memory, and outlive the server', async () => {
    await t.restart(); const p = await open(6); equal(await p.locator('.book[data-text="t-moby-dick-6"] .note').count(), 1, 'after a restart');
    await p.evaluate(() => AX.go('#human-memory')); await p.waitForSelector('.page.nts'); ok((await p.evaluate(() => JSON.stringify(ALEXANDRIA.annotations))).includes('First line'), 'in memory');
  }),
  () => check('Delete on a book note in Notes and daybook offers Undo and Ctrl+Z, restoring its words and place', async () => {
    let p = await open(6);
    // Seed rich metadata (older date, motifs, links, custom field) + a work-level non-paragraph note directly on disk
    const jsonlPath = path.join(first.dir, 'notes', 'w-moby-dick.jsonl');
    const rawLines = fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').filter(Boolean);
    const origObj = JSON.parse(rawLines.find((l) => JSON.parse(l).target === B(6)));
    const richObj = { ...origObj, date: '2024-03-10', motifs: ['whale', 'compass'], links: ['w-moby-dick'], author: 'reader-self' };
    const workObj = { id: 'a-work-level', workId: 'w-moby-dick', target: 'w-moby-dick', quote: '', kind: 'note', note: 'Whole book reflection', date: '2024-03-11', author: 'reader-self' };
    const richLine = JSON.stringify(richObj);
    const workLine = JSON.stringify(workObj);
    const updatedLines = rawLines.map((l) => (JSON.parse(l).id === origObj.id ? richLine : l));
    updatedLines.push(workLine);
    fs.writeFileSync(jsonlPath, updatedLines.join('\n') + '\n', 'utf8');
    await t.restart();
    p = await open(6);
    const readRawLines = () => fs.readFileSync(jsonlPath, 'utf8').trim().split('\n').filter(Boolean);

    // 1. In the daybook (#human-memory): Delete -> Undo button restores the exact original JSONL line (same id, date, motifs, links, author)
    await p.evaluate(() => AX.go('#human-memory'));
    await p.waitForSelector('.page.nts');
    const dayRow = p.locator('.db-note', { hasText: 'First line' }).first();
    await dayRow.waitFor();
    await dayRow.getByRole('button', { name: 'Delete' }).click();
    await until(() => kept(6).length === 0, 'deleted from daybook');
    await p.waitForSelector('#toast >> text=Undo');
    await p.click('#toast >> text=Undo');
    await until(() => readRawLines().includes(richLine), 'restored exact original line from daybook Undo');
    await p.locator('.db-note', { hasText: 'First line' }).first().waitFor();
    // 2. In book notes (#human-memory/notes/w-moby-dick): Delete -> Ctrl+Z restores a non-paragraph work-level note without corrupting target
    await p.evaluate(() => AX.go('#human-memory/notes/w-moby-dick'));
    const workRow = p.locator('.db-note', { hasText: 'Whole book reflection' }).first();
    await workRow.waitFor();
    await workRow.getByRole('button', { name: 'Delete' }).click();
    await until(() => !readRawLines().some((l) => JSON.parse(l).id === 'a-work-level'), 'work-level note deleted');
    await p.waitForSelector('#toast >> text=Undo');
    await p.keyboard.press('Control+z');
    await until(() => readRawLines().includes(workLine), 'work-level note restored byte-for-byte by Ctrl+Z with target intact');
    await p.locator('.db-note', { hasText: 'Whole book reflection' }).first().waitFor();
  }),
]), lane(second, ({ check, open, kept }) => [
  () => check('M marks the selected words; pressing the mark offers to remove it; undo brings it back', async () => {
    const p = await open(5), w = await words(p, 5); equal((await p.locator('.selbar button').allTextContents()).slice(0, 4), ['Mark', 'Note', 'Ask', 'Copy'], 'four words');
    await p.keyboard.press('m'); await until(() => kept(5).length === 1, 'kept'); equal([kept(5)[0].quote, kept(5)[0].note], [w, ''], 'mark');
    await p.click(`mark[data-a="${kept(5)[0].id}"]`); await p.click('.selbar >> text=Remove'); await until(() => kept(5).length === 0, 'removed'); equal(await p.locator(`[data-block="${B(5)}"] mark`).count(), 0, 'gone from the page');
    await p.click('.read-status >> text=Undo'); await until(() => kept(5).length === 1, 'back'); equal(kept(5)[0].quote, w, 'the same words');
  }),
  () => check('pressing the empty right margin starts a note on that line’s sentence; leaving it empty leaves nothing', async () => {
    const p = await open(7); await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`).scrollIntoView({ block: 'center' }), B(7)); const at = await p.evaluate((id) => { const P = AX.state.page, r = document.querySelector(`[data-block="${id}"]`).getClientRects()[0], m = P.right.getBoundingClientRect(); return [m.left + m.width / 2, r.top + 12]; }, B(7));
    await p.mouse.click(...at); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.press('Escape'); await until(async () => await p.locator('.book[data-text="t-moby-dick-7"] .note').count() === 0, 'withdrawn'); equal([kept(7).length, await p.locator('.book[data-text="t-moby-dick-7"] mark').count()], [0, 0], 'nothing left');
    await p.mouse.click(...at); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('On the sentence.'); await until(() => kept(7).length === 1, 'kept'); const s = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text, B(7)); ok(s.includes(kept(7)[0].quote) && /[.!?”]$/.test(kept(7)[0].quote), 'a whole sentence: ' + kept(7)[0].quote);
  }),
  () => check('emptying a note keeps the mark; Remove takes both', async () => {
    const p = await open(8); await words(p, 8); await p.keyboard.press('n'); await p.keyboard.type('Soon gone'); await until(() => kept(8)[0]?.note === 'Soon gone', 'kept');
    await p.keyboard.press('Control+a'); await p.keyboard.press('Delete'); await p.keyboard.press('Escape'); await until(() => kept(8)[0]?.note === '', 'emptied'); await until(async () => await p.locator('.book[data-text="t-moby-dick-8"] .note').count() === 0, 'the row goes'); equal([await p.locator('.book[data-text="t-moby-dick-8"] .note').count(), await p.locator(`[data-block="${B(8)}"] mark`).count() > 0], [0, true], 'mark stays');
    await words(p, 8, 24, 3); await p.keyboard.press('n'); await p.keyboard.type('Second'); await until(() => kept(8).length === 2, 'second'); await p.click('.book[data-text="t-moby-dick-8"] .note-acts >> text=Remove'); await until(() => kept(8).length === 1, 'removed');
  }),
  () => check('removing a freshly typed note offers Undo with its words, trashes the removed line, and Ctrl+Z brings it back without touching off-screen notes', async () => {
    const trashFiles = () => { try { return fs.readdirSync(path.join(second.dir, '.trash')); } catch { return []; } };
    let p = await open(14); const w14 = await words(p, 14);
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await p.keyboard.type('Chapter fourteen kept intact.');
    await p.keyboard.press('Escape');
    await until(() => kept(14)[0]?.note === 'Chapter fourteen kept intact.', 'ch14 saved');
    // Ctrl+Z when not writing in a note must NEVER reach the unfocused note just committed
    await p.keyboard.press('Control+z');
    await p.waitForTimeout(250);
    equal(await p.locator('.book[data-text="t-moby-dick-14"] .nt').innerText(), 'Chapter fourteen kept intact.', 'unfocused note unchanged by Ctrl+Z');
    equal(kept(14)[0]?.note, 'Chapter fourteen kept intact.', 'ch14 still intact on disk');

    // Jump to Chapter 15 (Chapter 14 remains off-screen in the DOM), type a note and click Remove immediately before debounce
    await p.keyboard.press(']');
    await p.waitForSelector('.book[data-text="t-moby-dick-15"]');
    const w15 = await words(p, 15);
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await p.keyboard.type('Immediate remove words.');
    await p.click('.book[data-text="t-moby-dick-15"] .note-acts >> text=Remove');
    await p.waitForSelector('.saying .read-status >> text=Undo');
    equal(await p.locator('.book[data-text="t-moby-dick-15"] .note').count(), 0, 'removed from page');
    // Clicking Undo restores the freshly typed note and its mark whole
    await p.click('.read-status >> text=Undo');
    await until(() => kept(15)[0]?.note === 'Immediate remove words.', 'restored with typed words');
    equal(kept(15)[0].quote, w15, 'mark restored at same quote');
    await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Immediate remove words.');

    // Enrich the saved Chapter 15 JSONL line with older date, motifs, links, and custom author, reload, then Remove -> Ctrl+Z
    const secondJsonl = path.join(second.dir, 'notes', 'w-moby-dick.jsonl');
    const secLines = fs.readFileSync(secondJsonl, 'utf8').trim().split('\n').filter(Boolean);
    const ch15Orig = JSON.parse(secLines.find((l) => JSON.parse(l).target === B(15)));
    const ch15RichLine = JSON.stringify({ ...ch15Orig, date: '2024-02-14', motifs: ['lantern'], links: ['w-moby-dick'], author: 'reader-self' });
    fs.writeFileSync(secondJsonl, secLines.map((l) => (JSON.parse(l).id === ch15Orig.id ? ch15RichLine : l)).join('\n') + '\n', 'utf8');
    await second.restart();
    p = await open(15);
    await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Immediate remove words.');

    // Remove the saved Chapter 15 note -> removed line goes to .trash/ even while Chapter 14 note remains
    const beforeTrash = new Set(trashFiles());
    const n15 = p.locator('.book[data-text="t-moby-dick-15"] .note');
    for (let i = 0; i < 12; i++) { await n15.hover(); if (await n15.getByRole('button', { name: 'Remove' }).click({ timeout: 700 }).then(() => true, () => false)) break; }
    await until(() => kept(15).length === 0, 'ch15 removed from disk');
    await p.waitForSelector('.saying .read-status >> text=Undo');
    const addedTrash = trashFiles().filter((f) => !beforeTrash.has(f));
    ok(addedTrash.some((f) => fs.readFileSync(path.join(second.dir, '.trash', f), 'utf8').includes('Immediate remove words.')), 'removed line backed up in .trash/');

    // Ctrl+Z right after removal brings Chapter 15 note back byte-for-byte (same id, date, motifs, links, author) AND leaves off-screen Chapter 14 note untouched
    await p.keyboard.press('Control+z');
    await until(() => fs.readFileSync(secondJsonl, 'utf8').trim().split('\n').includes(ch15RichLine), 'Ctrl+Z restored exact original ch15 JSONL line');
    await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Immediate remove words.');
    equal(kept(14)[0]?.note, 'Chapter fourteen kept intact.', 'off-screen ch14 note untouched after Ctrl+Z restore');
    // A second Ctrl+Z with nothing left to restore must still never touch either note
    await p.keyboard.press('Control+z');
    await p.waitForTimeout(250);
    equal(kept(14)[0]?.note, 'Chapter fourteen kept intact.', 'ch14 untouched on extra Ctrl+Z');
    equal(kept(15)[0]?.note, 'Immediate remove words.', 'ch15 untouched on extra Ctrl+Z');
    equal(kept(14)[0]?.quote, w14, 'ch14 quote unchanged');

    // Remove note 1, write a brand-new note 2, then press Ctrl+Z -> BOTH notes survive intact (note 1 never overwrites note 2)
    const n15Again = p.locator('.book[data-text="t-moby-dick-15"] .note');
    for (let i = 0; i < 12; i++) { await n15Again.hover(); if (await n15Again.getByRole('button', { name: 'Remove' }).click({ timeout: 700 }).then(() => true, () => false)) break; }
    await until(() => kept(15).length === 0, 'ch15 removed before writing second note');
    await words(p, 15, 18, 3);
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt'));
    await p.keyboard.type('Newer second note.');
    await p.keyboard.press('Escape');
    await until(() => kept(15).some((a) => a.note === 'Newer second note.'), 'second note saved');
    await p.keyboard.press('Control+z');
    await until(() => kept(15).length === 2, 'Ctrl+Z restored first note alongside second');
    const notes15 = kept(15).map((a) => a.note).sort();
    equal(notes15, ['Immediate remove words.', 'Newer second note.'], 'both removed and newer notes preserved');
  }),
])]);
await first.finish();
