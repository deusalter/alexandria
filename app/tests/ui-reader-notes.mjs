// Marking and annotating: the fewest moves, kept in the archive, never lost, never touching the book's words.
// What two windows and other programs do to a note is in ui-reader-notes-b.mjs, marks and the margin in -c.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/reader.mjs';
import { B, until, words, active, notesSuite } from './helpers/reader-notes.mjs';

await notesSuite(({ t, check, open, kept }) => [
  () => check('N begins a note in the right margin; it is saved as it is written, and stays after a reload', async () => {
    const p = await open(6), w = await words(p, 6); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('First line\nsecond, with “quotes” & <b>signs</b>'); await until(() => kept(6)[0]?.note.endsWith('</b>'), 'saved while typing');
    await p.keyboard.press('Escape'); ok(await p.evaluate(() => !!document.activeElement.closest('.column')), 'focus returns to the page'); equal([kept(6).length, kept(6)[0].quote, kept(6)[0].note], [1, w, 'First line\nsecond, with “quotes” & <b>signs</b>'], 'note');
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
  () => check('when the archive refuses a note, the reason is said until it has it, and it is tried again by itself', async () => {
    const p = await open(37); await words(p, 37); let shut = true; await p.route('**/api/annotations*', (r) => shut ? r.fulfill({ status: 507, json: { error: 'Disk is full. Your changes were not saved; free space and try again.' } }) : r.continue());
    await p.clock.install(); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Keep me too'); await p.clock.runFor(1000); await p.waitForSelector('.saying .read-status >> text=Disk is full. Your note could not be saved.'); await p.keyboard.press('Escape');
    for (let i = 0; i < 3; i++) { await p.clock.runFor(10000); await p.waitForTimeout(60); } ok((await p.innerText('.saying .read-status')).includes('Disk is full.'), 'half a minute later'); equal(kept(37).length, 0, 'not there');
    shut = false; await until(async () => { await p.clock.runFor(20000); return kept(37)[0]?.note === 'Keep me too'; }, 'sent'); await p.waitForSelector('.reading-host .read-foot:not(.saying)'); equal(await p.locator('.nt[data-unsaved]').count(), 0, 'and no longer said');
  }),
  () => check('a refused note of a chapter you left and opened again is one note: the latest words go in, and nothing has “changed elsewhere”', async () => {
    const REFUSED = { status: 507, json: { error: 'Disk is full. Your changes were not saved; free space and try again.' } }, note = (p) => p.locator('.book[data-text="t-moby-dick-38"] .nt'), write = async (p, words) => { await note(p).click(); await p.keyboard.press('Control+End'); await p.keyboard.type(words); await p.keyboard.press('Escape'); };
    for (const [n, first] of [['the archive takes notes again before you write on', true], ['it takes them only afterwards', false]]) {
      const p = await open(38), notes = () => kept(38).filter((x) => x.note); await words(p, 38, 24, first ? 2 : 4); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('one'); await p.keyboard.press('Escape'); await until(() => notes().some((x) => x.note === 'one'), 'kept');
      let shut = true; await p.route('**/api/annotations*', (r) => shut && r.request().method() !== 'GET' ? r.fulfill(REFUSED) : r.continue()); await p.route('**/api/annotations/*', (r) => shut ? r.fulfill(REFUSED) : r.continue());
      await write(p, ' two'); await p.waitForSelector('.saying .read-status >> text=Disk is full.'); await p.evaluate(() => AX.go('#reader/t-moby-dick-60')); await active(p, 't-moby-dick-60'); await p.waitForSelector('.saying .read-status >> text=A note of yours is not in the archive yet.');
      await p.evaluate(() => AX.go('#reader/t-moby-dick-38')); await active(p, 't-moby-dick-38'); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-38"] .nt')?.innerText === 'one two'); if (first) shut = false; await write(p, ' three');
      if (!first) { await p.waitForSelector('.saying .read-status >> text=Disk is full. Your note could not be saved.'); shut = false; await p.evaluate(() => dispatchEvent(new Event('online'))); } await until(() => notes().some((x) => x.note === 'one two three'), n);
      await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(400); await p.waitForSelector('.reading-host .read-foot:not(.saying)'); equal(await p.locator('.note-conflict').count(), 0, n + ': nothing changed elsewhere'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-38"] .nt'); equal([await note(p).innerText(), await p.locator('.note-conflict').count(), notes().map((x) => x.note)], ['one two three', 0, ['one two three']], n + ': and so it stays');
      await note(p).hover(); await p.click('.book[data-text="t-moby-dick-38"] .note-acts button'); await until(() => !notes().length, 'taken away for the next'); await p.close();
    }
  }),
  () => check('a note emptied while the archive refuses stays empty when you leave and come back, and goes once it can', async () => {
    const p = await open(40), nt = p.locator('.book[data-text="t-moby-dick-40"] .nt'); await words(p, 40); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('one'); await p.keyboard.press('Escape'); await until(() => kept(40)[0]?.note === 'one', 'kept');
    let shut = true; await p.route('**/api/annotations/*', (r) => shut ? r.fulfill({ status: 507, json: { error: 'Disk is full.' } }) : r.continue()); await nt.click(); await p.keyboard.press('Control+a'); await p.keyboard.press('Delete'); await p.keyboard.press('Escape'); await p.waitForSelector('.saying .read-status >> text=Disk is full.');
    const away = async () => { await p.evaluate(() => AX.go('#reader/t-moby-dick-60')); await active(p, 't-moby-dick-60'); await p.waitForSelector('.saying .read-status >> text=A note of yours is not in the archive yet.'); await p.evaluate(() => AX.go('#reader/t-moby-dick-40')); await active(p, 't-moby-dick-40'); };
    await away(); equal([await nt.count(), await p.locator('.book[data-text="t-moby-dick-40"] mark').count()], [0, 1], 'only the mark is there');
    await p.click('.book[data-text="t-moby-dick-40"] mark'); await p.click('.selbar button:text-is("Note")'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.press('Escape'); await p.waitForFunction(() => /"note":""/.test(Object.keys(localStorage).filter((k) => k.startsWith('alexandria.unsaved-notes')).map((k) => localStorage.getItem(k)).join())); equal(kept(40)[0].note, 'one', 'opened and closed again: still to be emptied');
    await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-40"] mark'); shut = false; await p.evaluate(() => dispatchEvent(new Event('online'))); await until(() => !kept(40)[0]?.note, 'emptied in the archive too');
    await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && !document.querySelector('.book[data-text="t-moby-dick-40"] .nt')); await p.waitForSelector('.reading-host .read-foot:not(.saying)'); equal([kept(40).length, await nt.count()], [1, 0], 'the mark stays, nothing is left over'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-40"] mark'); equal(await nt.count(), 0, 'and so it stays'); await p.close();
  }),
  () => check('when an answer is slow, words written on meanwhile are not taken for a change from elsewhere', async () => {
    const p = await open(41), nt = p.locator('.book[data-text="t-moby-dick-41"] .nt'), write = async (words) => { await nt.click(); await p.keyboard.press('Control+End'); await p.keyboard.type(words); await p.keyboard.press('Escape'); }; await words(p, 41); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('one'); await p.keyboard.press('Escape'); await until(() => kept(41)[0]?.note === 'one', 'kept');
    let shut = true; const answers = []; await p.route('**/api/annotations/*', async (r) => { if (shut) return r.fulfill({ status: 507, json: { error: 'Disk is full.' } }); const response = await r.fetch(); await new Promise((go) => answers.push(go)); await r.fulfill({ response }); });
    const come = async (i) => { await until(() => answers.length > i, 'answer ' + i); const there = p.waitForResponse((r) => r.request().method() === 'PATCH'); answers[i](); await (await there).finished(); await p.waitForTimeout(100); };   // one after the other, each on the page before the next
    await write(' two'); await p.waitForSelector('.saying .read-status >> text=Disk is full.'); await p.evaluate(() => AX.go('#reader/t-moby-dick-60')); await active(p, 't-moby-dick-60'); await p.waitForSelector('.saying .read-status >> text=A note of yours is not in the archive yet.'); await p.evaluate(() => AX.go('#reader/t-moby-dick-41')); await active(p, 't-moby-dick-41'); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-41"] .nt')?.innerText === 'one two');
    shut = false; await p.evaluate(() => dispatchEvent(new Event('online'))); await until(() => answers.length === 1, 'the words so far are there'); await write(' three'); await until(() => answers.length === 2, 'and the later ones are refused, as they began from older ones'); for (let i = 0; i < 3; i++) await come(i);
    await until(() => kept(41)[0]?.note === 'one two three', 'the later words'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); equal([await p.locator('.note-conflict').count(), kept(41).length, await nt.innerText()], [0, 1, 'one two three'], 'one note, nothing changed elsewhere'); await p.close();
  }),
  () => check('a note put back in another window to words it had before is a change from elsewhere, and both are shown', async () => {
    const p = await open(43), nt = p.locator('.book[data-text="t-moby-dick-43"] .nt'), end = async (words) => { await nt.click(); await p.keyboard.press('Control+End'); await p.keyboard.type(words); }; await words(p, 43); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('one'); await p.keyboard.press('Escape'); await until(() => kept(43)[0]?.note === 'one', 'kept'); const first = kept(43)[0];
    await end(' two'); await p.keyboard.press('Escape'); await until(() => kept(43)[0].note === 'one two', 'and changed'); await nt.click(); await p.evaluate(async ([id]) => { const { annotations } = await (await fetch('/api/corpus.json')).json(), { rev } = annotations.find((a) => a.id === id); await fetch('/api/annotations/' + id, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-theirs': '1' }, body: JSON.stringify({ note: 'one', kind: 'note', rev }) }); }, [first.id]); await until(() => kept(43)[0].note === 'one', 'put back elsewhere');
    await end(' three'); await p.keyboard.press('Escape'); await p.waitForSelector('.book[data-text="t-moby-dick-43"] .note-conflict'); equal(kept(43)[0].note, 'one', 'theirs stands'); await p.click('.note-conflict >> text=Use newer'); await p.close();
  }),
  () => check('a new note the archive refused is there again when you come back, and goes in as one note', async () => {
    const p = await open(39); let shut = true; await p.route('**/api/annotations*', (r) => shut && r.request().method() !== 'GET' ? r.fulfill({ status: 507, json: { error: 'Disk is full.' } }) : r.continue()); await words(p, 39); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Not yet'); await p.keyboard.press('Escape'); await p.waitForSelector('.saying .read-status >> text=Disk is full.');
    await p.evaluate(() => AX.go('#reader/t-moby-dick-60')); await active(p, 't-moby-dick-60'); await p.waitForSelector('.saying .read-status >> text=A note of yours is not in the archive yet.'); await p.evaluate(() => AX.go('#reader/t-moby-dick-39')); await active(p, 't-moby-dick-39'); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-39"] .nt')?.innerText === 'Not yet'); equal(await p.locator('.book[data-text="t-moby-dick-39"] mark').count(), 1, 'at its words'); equal(kept(39).length, 0, 'not in yet'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate(() => AX.go('#reader/t-moby-dick-39')); await p.waitForFunction(() => document.querySelector('.book[data-text="t-moby-dick-39"] .nt')?.innerText === 'Not yet'); equal(await p.locator('.book[data-text="t-moby-dick-39"] mark').count(), 1, 'also from the Library, once');
    shut = false; await p.evaluate(() => dispatchEvent(new Event('online'))); await until(() => kept(39)[0]?.note === 'Not yet', 'sent'); await p.waitForSelector('.reading-host .read-foot:not(.saying)'); await p.click('.book[data-text="t-moby-dick-39"] .nt'); await p.keyboard.press('Control+End'); await p.keyboard.type(', now'); await p.keyboard.press('Escape'); await until(() => kept(39)[0]?.note === 'Not yet, now', 'the same note'); equal([kept(39).length, await p.locator('.book[data-text="t-moby-dick-39"] .nt').count(), await p.locator('.note-conflict').count()], [1, 1, 0], 'one');
  }),
  () => check('among 300 notes a letter lays out nothing but its own note, and a new line moves the rest', async () => {
    const p = await open(35); await p.evaluate(async () => { const t = await ALEXANDRIA.loadText('t-moby-dick-28'), bs = t.blocks.filter((b) => b.text?.length > 90); for (let i = 0; i < 300; i++) { const b = bs[i % bs.length], start = 7 * Math.floor(i / bs.length) % 60; ALEXANDRIA.annotations.push({ id: 'a-many-' + i, workId: 'w-moby-dick', textId: t.id, target: b.id, start, end: start + 12, quote: b.text.slice(start, start + 12), kind: 'note', note: 'Number ' + i, date: '2026-12-20' }); } ALEXANDRIA.reindex(); AX.go('#reader/t-moby-dick-28'); });
    await p.waitForFunction(() => document.querySelectorAll('.book[data-text="t-moby-dick-28"] .margin.right .note').length === 300); await p.route('**/api/annotations*', (r) => r.abort());
    const [ms, letters, moved] = await p.evaluate(async () => { const P = AX.state.page, notes = P.items.right.slice().sort((a, b) => a._top - b._top), nt = notes[0].el.querySelector('.nt'), frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); nt.focus(); await frame();
      const real = Element.prototype.getBoundingClientRect; let n = 0; Element.prototype.getBoundingClientRect = function () { n++; return real.call(this); }; for (const c of 'ab cd') document.execCommand('insertText', false, c); const letters = n; Element.prototype.getBoundingClientRect = real;
      const was = notes[1]._top; document.execCommand('insertText', false, String.fromCharCode(10).repeat(4)); const t0 = performance.now(); P.lay(); return [performance.now() - t0, letters, notes[1]._top - was]; });
    ok(letters < 50, 'measured for five letters: ' + letters); ok(moved > 40, 'the next one makes room: ' + moved); ok(ms < 1500, 'laid out in ' + Math.round(ms) + ' ms'); await p.close();
  }),
  () => check('notes stand in Your memory, and outlive the server', async () => {
    await t.restart(); const p = await open(6); equal(await p.locator('.book[data-text="t-moby-dick-6"] .note').count(), 1, 'after a restart');
    await p.evaluate(() => AX.go('#human-memory')); await p.waitForSelector('.page.nts'); ok((await p.evaluate(() => JSON.stringify(ALEXANDRIA.annotations))).includes('First line'), 'in memory');
  }),
  () => check('Delete on a book note in Notes and daybook offers Undo and Ctrl+Z, restoring its words and place', async () => {
    let p = await open(6);
    // Seed rich metadata (older date, motifs, links, custom field) + a work-level non-paragraph note directly on disk
    const jsonlPath = path.join(t.dir, 'notes', 'w-moby-dick.jsonl');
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
]);
