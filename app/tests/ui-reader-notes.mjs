// Marking and annotating: the fewest moves, kept in the archive, never lost, never touching the book's words.
import fs from 'node:fs';
import path from 'node:path';
import { openReader, equal, ok, select } from './helpers/reader.mjs';
import { patient } from './ui-harness.mjs';
import { wholeWords } from '../ui/reader/offsets.js';

const B = (n, b = 2) => `t-moby-dick-${n}:${b}`;
const until = async (fn, what) => { for (const end = Date.now() + patient(6000); Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await fn()) return; throw new Error('never: ' + what); };
const words = async (p, n, len = 24, b = 2) => { const w = await p.evaluate(([id, len]) => document.querySelector(`[data-block="${id}"]`)._text.slice(4, 4 + len).trim(), [B(n, b), len]); await select(p, B(n, b), w); await p.waitForSelector('.selbar:not([hidden])'); return w; };

const active = (p, id) => p.waitForFunction((id) => AX.state.page?.id === id, id);

// Three archives side by side; in each, one check after another, because they write to the same files.
async function lane(t, checks) {
  const open = (n, o) => t.page('#reader/t-moby-dick-' + n, o);
  const kept = (n) => { let raw = ''; try { raw = fs.readFileSync(path.join(t.dir, 'notes', 'w-moby-dick.jsonl'), 'utf8'); } catch { /* none yet */ } return raw.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((a) => a.textId === 't-moby-dick-' + n); };
  for (const one of checks({ t, check: t.runner.check, open, kept })) await one();
}
const first = await openReader(), [second, third] = await Promise.all([openReader(undefined, first), openReader(undefined, first)]);
await Promise.all([lane(first, ({ t, check, open, kept }) => [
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
  () => check('when only the answer is lost, trying again does not make the note twice', async () => {
    const p = await open(15); await words(p, 15); let lost = 0; await p.route('**/api/annotations', async (r) => { if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
    await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Once'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); equal(kept(15).map((a) => a.note), ['Once'], 'the archive has it');
    await p.keyboard.type(' only'); await until(() => kept(15).some((a) => a.note === 'Once only'), 'saved'); equal(kept(15).length, 1, 'one note'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Once only'); equal(await p.locator('.book[data-text="t-moby-dick-15"] .nt').count(), 1, 'one on the page');
  }),
  () => check('a new note you empty or remove when only the answer to it was lost does not come back', async () => {
    for (const [n, how] of [[52, 'emptied'], [53, 'removed'], [54, 'emptied, and the window loaded again before it can be told']]) {
      const p = await open(n), book = `.book[data-text="t-moby-dick-${n}"]`; await words(p, n); let lost = 0, shut = false; await p.route('**/api/annotations*', async (r) => { if (shut) return r.abort(); if (lost++) return r.continue(); await r.fetch(); await r.abort(); });
      await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.insertText('Never mind'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); equal(kept(n).map((a) => a.note), ['Never mind'], 'the archive has it'); shut = n === 54;
      if (n === 53) { await p.hover(book + ' .nt'); await p.click(book + ' .note-acts button:text-is("Remove")'); } else { await p.keyboard.press('Control+a'); await p.keyboard.press('Delete'); await p.keyboard.press('Escape'); }
      if (n === 54) { await p.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => k.startsWith('alexandria.unsaved-notes') && v.includes('"note":""'))); shut = false; await p.reload(); }
      await until(() => !kept(n)[0]?.note, how); await p.reload(); await p.waitForSelector(book + ' .blk'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); equal(await p.locator(book + ' .nt').count(), 0, how + ', also when you come back'); await p.close();
    }
  }),
  () => check('nothing typed is lost when the window closes at once, or when you leave after a save that failed', async () => {
    const p = await open(11); await words(p, 11); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Typed and gone'); await p.reload(); equal(kept(11).length, 0, 'the archive never heard of it');
    await p.unroute('**/api/annotations*'); await p.reload(); await p.waitForSelector('.book[data-text="t-moby-dick-11"] .nt >> text=Typed and gone'); equal(kept(11).map((a) => a.note), ['Typed and gone'], 'kept after all, once'); ok(await p.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))), 'nothing left behind');
    await p.click('.book[data-text="t-moby-dick-11"] .nt'); await p.keyboard.press('End'); await p.route('**/api/annotations/*', (r) => r.abort()); await p.keyboard.type(', and changed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library');
    await p.unroute('**/api/annotations/*'); await p.evaluate(() => AX.go('#reader/t-moby-dick-11')); await until(() => kept(11)[0].note === 'Typed and gone, and changed', 'the change too'); equal(kept(11).length, 1, 'one note');
  }),
  () => check('a note the archive refused stays with its window while that is open, and is kept by the next one when it has closed', async () => {
    const p = await open(17); await words(p, 17); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.type('Only here'); await p.waitForSelector('.saying .read-status >> text=could not be saved');
    const next = async () => { const q = await p.context().newPage(); q.setDefaultTimeout(6000); await q.goto(t.base + '/ui/index.html#reader/t-moby-dick-17'); await q.waitForSelector('.book .blk'); return q; };
    const q = await next(); await q.waitForTimeout(3000); equal(kept(17).length, 0, 'left alone'); await p.close(); const r = await next(), s = await next(); await Promise.all([q, r, s].map((x) => x.reload())); await until(() => kept(17).length > 0, 'kept'); await Promise.all([q, r, s].map((x) => x.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))))); await q.waitForTimeout(600); equal(kept(17).map((a) => a.note), ['Only here'], 'once, though three windows opened');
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
]), lane(third, ({ check, open, kept }) => [
  () => check('a note that could not be saved is sent from the Library too, and until then the bar says so', async () => {
    const p = await open(23); await words(p, 23); await p.route('**/api/annotations*', (r) => r.abort()); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('From afar'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); ok(await p.isHidden('#unsent'), 'the page says it itself'); await p.waitForTimeout(1700);   // it has looked by now, and left it to the page
    await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.waitForFunction(() => { const e = document.getElementById('unsent'); return !e.hidden && e.textContent === 'Not saved'; }, null, { timeout: patient(9000) }); equal(await p.getAttribute('#unsent', 'href'), '#reader/t-moby-dick-23', 'and leads to it'); equal(kept(23).length, 0, 'not there yet');
    await p.unroute('**/api/annotations*'); await p.evaluate(() => dispatchEvent(new Event('online'))); await until(() => kept(23)[0]?.note === 'From afar', 'sent'); await p.waitForFunction(() => document.getElementById('unsent').hidden); equal([kept(23).length, await p.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')))], [1, true], 'once, and nothing left behind');
  }),
  () => check('a note that was changed elsewhere too waits for you in the book, and is not sent again and again', async () => {
    const p = await open(24); await words(p, 24); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Theirs'); await until(() => kept(24)[0]?.note === 'Theirs', 'kept'); await p.keyboard.press('Escape'); const a = kept(24)[0];
    await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); let sent = 0; p.on('request', (r) => { if (r.method() === 'PATCH') sent++; });
    await p.evaluate((a) => { localStorage.setItem('alexandria.unsaved-notes', JSON.stringify({ ['gone ' + a.id]: { textId: a.textId, block: a.target, start: a.start, end: a.end, quote: a.quote, note: 'Mine', id: a.id, from: 'gone', at: Date.now() - 9000, rev: 'an-older-one' } })); dispatchEvent(new Event('ax:unsaved')); }, a);
    await p.waitForFunction(() => { const e = document.getElementById('unsent'); return !e.hidden && e.textContent === 'Not saved'; }, null, { timeout: patient(9000) }); equal(await p.getAttribute('#unsent', 'href'), '#reader/t-moby-dick-24', 'it leads there'); await p.waitForTimeout(4500); ok(sent <= 2, 'tried ' + sent + ' times'); equal(kept(24)[0].note, 'Theirs', 'the other text stands');
    await p.click('#unsent'); await p.waitForSelector('.note-conflict'); ok((await p.innerText('.book .note:has(.note-conflict)')).includes('Mine') && (await p.innerText('.note-conflict')).includes('Theirs'), 'both are shown'); await p.click('.note-conflict >> text=Use newer'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); equal(kept(24)[0].note, 'Theirs', 'settled');
  }),
  () => check('words kept for a note whose id another one has now are a note of their own, not a conflict beside it', async () => {
    const p = await open(28); await words(p, 28); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Of the first'); await until(() => kept(28)[0]?.note === 'Of the first', 'kept'); await p.keyboard.press('Escape'); const a = kept(28)[0], spot = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text.slice(0, 12), B(28, 3));
    await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library'); await p.evaluate(([a, block, quote]) => { localStorage.setItem('alexandria.unsaved-notes', JSON.stringify({ ['gone ' + a.id]: { textId: a.textId, block, start: 0, end: 12, quote, note: 'Of the second', id: a.id, from: 'gone', at: Date.now() - 9000, rev: 'an-older-one' } })); }, [a, B(28, 3), spot]);
    await p.evaluate(() => AX.go('#reader/t-moby-dick-28')); await p.waitForFunction(() => [...document.querySelectorAll('.book .nt')].some((n) => n.textContent === 'Of the first')); equal(await p.locator('.note-conflict').count(), 0, 'no conflict');
    await until(() => kept(28).length === 2, 'both are kept'); equal(kept(28).map((x) => [x.target, x.note]).sort(), [[a.target, 'Of the first'], [B(28, 3), 'Of the second']], 'each at its own words'); equal(kept(28).find((x) => x.target === B(28, 3)).quote, spot, 'and with them');
    await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && [...document.querySelectorAll('.book .nt')].some((n) => n.textContent === 'Of the second'));
  }),
  () => check('a note the page finds by its words, not where the archive has it, takes what you write; touching a note that got the id of one that is gone takes nothing from it', async () => {
    const p = await open(29), nt = '.book[data-text="t-moby-dick-29"] .nt', send = (method, url, body) => p.evaluate(async ([method, url, body]) => { const r = await fetch('/api/annotations' + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); if (!r.ok) throw new Error(await r.text()); }, [method, url, body]), quote = await p.evaluate((id) => document.querySelector(`[data-block="${id}"]`)._text.slice(20, 44), B(29));
    await send('POST', '', { textId: 't-moby-dick-29', block: B(29), quote, note: 'Old words', kind: 'note' }); await p.reload(); await p.waitForSelector(nt); await p.click(nt); await p.keyboard.press('Control+End'); await p.keyboard.type(', and new'); await p.reload(); await until(() => kept(29)[0]?.note === 'Old words, and new', 'in its note'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); equal(kept(29).length, 1, 'and no other');
    const [a] = kept(29); await p.evaluate((a) => { const me = 'gone ' + a.id; localStorage.setItem('alexandria.unsaved-notes', JSON.stringify({ [me]: { textId: a.textId, block: a.target, start: 60, end: 70, quote: 'other words', note: 'Precious', id: a.id, from: 'gone', at: Date.now(), rev: 'x' } })); }, a); await p.click(nt); await p.keyboard.press('Escape'); ok(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes') && localStorage.getItem(k).includes('Precious'))), 'still waiting');
    equal(await p.evaluate(async () => {   // the same in one window, where both are kept under one id
      const { makeKeep } = await import('/ui/reader/keep.js'), m = new Map(), k = makeKeep({ local: { getItem: (x) => m.get(x) ?? null, setItem: (x, v) => m.set(x, v), removeItem: (x) => m.delete(x), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }, A: { annotations: [] } }), notes = () => [...m.values()].map((x) => JSON.parse(x).note).sort(), one = { textId: 't', block: 'b', start: 0, end: 3, quote: 'one' }, two = { textId: 'u', block: 'c', start: 4, end: 7, quote: 'two' }, out = [];
      k.put('a-1', { ...one, note: 'first', rev: 'r' }); k.drop('a-1', null, two); out.push(notes()); k.put('a-1', { ...two, note: 'second' }); out.push(notes()); k.drop('a-1', null, two); out.push(notes()); return out;
    }), [['first'], ['first', 'second'], ['first']], 'each its own');
    await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('alexandria.unsaved-notes')).forEach((k) => localStorage.removeItem(k)));
  }),
  () => check('a note that was changed elsewhere while you were in the Library: the book shows what the archive has now, not what it had', async () => {
    const p = await open(25), nt = '.book[data-text="t-moby-dick-25"] .nt'; await words(p, 25); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Before'); await until(() => kept(25)[0]?.note === 'Before', 'kept'); await p.keyboard.press('Escape');
    let shut = true, sent = 0; await p.route('**/api/annotations/*', (r) => { if (r.request().method() !== 'PATCH' || r.request().headers()['x-theirs']) return r.continue(); if (shut) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No"}' }); sent++; return r.continue(); });
    await p.click(nt); await p.keyboard.press('Control+End'); await p.keyboard.type(', mine'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.keyboard.press('Escape'); await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library');
    const { id, rev } = kept(25)[0]; await p.evaluate(async ([id, rev]) => { const r = await fetch('/api/annotations/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-theirs': '1' }, body: JSON.stringify({ note: 'Theirs, later', kind: 'note', ...(rev ? { rev } : {}) }) }); if (!r.ok) throw new Error(await r.text()); }, [id, rev]); equal(kept(25)[0].note, 'Theirs, later', 'changed');
    shut = false; await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForFunction(() => JSON.stringify({ ...localStorage }).includes('conflict')); await p.waitForFunction(() => !document.getElementById('unsent').hidden); await p.waitForTimeout(2500); equal(sent, 1, 'asked once');
    await p.click('#unsent'); await p.waitForSelector('.note-conflict'); equal([await p.innerText(nt), await p.innerText('.nc-body')], ['Before, mine', 'Theirs, later'], 'both, as they are now'); await p.waitForTimeout(900); equal([await p.innerText('.nc-body'), sent], ['Theirs, later', 1], 'still, and not sent again: it waits for you');
    await p.click('.note-conflict >> text=Keep mine'); await until(() => kept(25)[0].note === 'Before, mine', 'yours, at the first press'); await p.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')) && !document.querySelector('.note-conflict')); equal(kept(25).length, 1, 'one note');
  }),
  () => check('one note written in two windows at once: one crashes, the other is closed, and the next has the words of both', async () => {
    const p = await open(55), nt = '.book[data-text="t-moby-dick-55"] .nt'; await words(p, 55); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Both'); await until(() => kept(55)[0]?.note === 'Both', 'kept'); await p.keyboard.press('Escape');
    const c = p.context(), next = async () => { const q = await c.newPage(); q.setDefaultTimeout(patient(8000)); await q.goto(third.base + '/ui/index.html#reader/t-moby-dick-55'); await q.waitForSelector(nt); return q; }, q = await next();
    const mine = ' of the first window, letter by letter', yours = ' of the second one, and at the same time';
    for (const x of [p, q]) { await x.route('**/api/annotations/*', (r) => r.abort()); await x.click(nt); await x.keyboard.press('Control+End'); } await Promise.all([p.keyboard.type(mine), q.keyboard.type(yours)]);
    const look = await c.newPage(); await look.goto(third.base + '/ui/css/scale.css').catch(() => {}); const there = () => look.evaluate(() => JSON.stringify({ ...localStorage })); await until(async () => { const s = await there(); return s.includes('Both' + mine) && s.includes('Both' + yours); }, 'the words of both');
    const cdp = await c.newCDPSession(p); cdp.send('Page.crash').catch(() => {}); await p.waitForEvent('crash'); await q.close(); equal(kept(55)[0].note, 'Both', 'the archive has heard of neither');
    const r = await next(); await r.waitForSelector('.note-conflict'); equal([await r.innerText(nt), await r.innerText('.nc-body')].sort(), ['Both' + mine, 'Both' + yours].sort(), 'both stand there'); equal(kept(55).length, 1, 'of one note');
    await r.click('.note-conflict >> text=Keep both'); await until(() => kept(55).length === 2, 'both kept'); equal(kept(55).map((x) => x.note).sort(), ['Both' + mine, 'Both' + yours].sort(), 'in the archive'); await r.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await Promise.all([look, r].map((x) => x.close()));
  }),
  () => check('what a closed window left never takes the place of what you wrote here since: you choose, also while you write on', async () => {
    for (const [n, writing] of [[30, false], [31, true]]) {
      const p = await open(n), nt = `.book[data-text="t-moby-dick-${n}"] .nt`, c = p.context(); await words(p, n); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Base'); await until(() => kept(n)[0]?.note === 'Base', 'kept'); await p.keyboard.press('Escape');
      const q = await c.newPage(); q.setDefaultTimeout(patient(8000)); await q.goto(third.base + '/ui/index.html#reader/t-moby-dick-' + n); await q.waitForSelector(nt); let shut = true; for (const x of [p, q]) await x.route('**/api/annotations/*', (r) => shut ? r.abort() : r.continue());
      const write = async (x, text) => { await x.click(nt); await x.keyboard.press('Control+End'); await x.keyboard.type(text); }; await write(p, ' from the one that is closed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.close();
      await q.reload(); await q.waitForSelector(nt); await q.waitForSelector('.saying .read-status >> text=not in the archive yet'); await write(q, ' from here'); await q.waitForSelector('.saying .read-status >> text=could not be saved'); if (!writing) await q.keyboard.press('Escape');
      shut = false; await q.evaluate(() => dispatchEvent(new Event('online'))); if (writing) { for (const x of ', and more of it') { await q.keyboard.type(x); await q.waitForTimeout(60); } await until(() => kept(n)[0].note === 'Base from here, and more of it', 'what you write goes in'); equal(await q.innerText(nt), 'Base from here, and more of it', 'and stays under your hands'); await q.keyboard.press('Escape'); }
      const here = 'Base from here' + (writing ? ', and more of it' : ''); await q.waitForSelector('.note-conflict'); await q.waitForTimeout(700); equal([await q.innerText(nt), await q.innerText('.nc-body'), kept(n).map((x) => x.note)], ['Base from the one that is closed', here, [here]], 'both stand there, and nothing is chosen for you');
      await q.click('.note-conflict >> text=Keep both'); await until(() => kept(n).length === 2, 'both kept'); equal(kept(n).map((x) => x.note).sort(), ['Base from the one that is closed', here].sort(), 'in the archive'); await q.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await q.close();
    }
  }),
  () => check('a new note a closed window left stands beside the new one you write at the same words, and takes nothing from it', async () => {
    const p = await open(32), nt = '.book[data-text="t-moby-dick-32"] .nt', c = p.context(), q = await c.newPage(); q.setDefaultTimeout(patient(8000)); await q.goto(third.base + '/ui/index.html#reader/t-moby-dick-32'); await q.waitForSelector(`[data-block="${B(32)}"]`); let shut = true; for (const x of [p, q]) await x.route('**/api/annotations**', (r) => shut ? r.abort() : r.continue());
    const begin = async (x, text) => { await words(x, 32); await x.keyboard.press('n'); await x.waitForFunction(() => document.activeElement.classList.contains('nt')); await x.keyboard.type(text); }; await begin(p, 'Of the window that is closed'); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.close();
    await q.reload(); await q.waitForSelector('.saying .read-status >> text=not in the archive yet'); await begin(q, 'Written here'); shut = false; await q.evaluate(() => dispatchEvent(new Event('online'))); for (const x of ', and more of it') { await q.keyboard.type(x); await q.waitForTimeout(60); } await until(() => kept(32).length === 2, 'both kept'); await q.keyboard.press('Escape');
    const both = ['Of the window that is closed', 'Written here, and more of it']; await until(() => kept(32).some((x) => x.note === both[1]), 'all you wrote'); equal([kept(32).map((x) => x.note).sort(), (await q.locator(nt).allInnerTexts()).sort(), await q.locator('.note-conflict').count()], [both, both, 0], 'in the archive and on the page'); await q.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await q.close();
  }),
  () => check('“Keep both” that is slow to save: the keyboard stays with your words, and removing the note meanwhile does no harm', async () => {
    // Your note says “Mine”; the archive has a newer one, or an emptied one. “Keep both” is pressed and held back.
    const conflict = async (n, theirs) => {
      const p = await open(n), nt = `.book[data-text="t-moby-dick-${n}"] .nt`, broke = []; p.on('pageerror', (e) => broke.push(e.message));
      await words(p, n); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('Theirs'); await until(() => kept(n)[0]?.note === 'Theirs', 'kept'); await p.keyboard.press('Escape'); const a = kept(n)[0];
      await p.evaluate(() => AX.go('#library')); await p.waitForSelector('.page.library');
      await p.evaluate(async ([a, theirs]) => {
        if (!theirs) await fetch('/api/annotations/' + encodeURIComponent(a.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: '', kind: 'mark', rev: a.rev }) });
        localStorage.setItem('alexandria.unsaved-notes', JSON.stringify({ ['gone ' + a.id]: { textId: a.textId, block: a.target, start: a.start, end: a.end, quote: a.quote, note: 'Mine', id: a.id, from: 'gone', at: Date.now() - 9000, rev: 'an-older-one' } })); dispatchEvent(new Event('ax:unsaved'));
      }, [a, theirs]);
      await p.waitForFunction(() => !document.getElementById('unsent').hidden, null, { timeout: patient(9000) }); await p.click('#unsent'); await p.waitForSelector('.note-conflict');
      let release, asked = 0; const held = new Promise((r) => { release = r; }); await p.route('**/api/annotations', async (r) => { if (r.request().method() === 'POST') { asked++; await held; } await r.continue(); });
      await p.click('.note-conflict >> text=Keep both'); await until(() => asked === 1, 'on its way');
      const done = async (want, what) => { await p.waitForFunction(() => !document.querySelector('.note-conflict') && !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes'))); await until(() => JSON.stringify(kept(n).map((x) => x.note).sort()) === JSON.stringify(want), what + ': ' + JSON.stringify(kept(n).map((x) => x.note))); equal(broke, [], what + ': nothing broke'); await p.close(); };
      // The archive will not take a removal.
      const refuse = async () => { const seen = { asked: false }; await p.route('**/api/annotations/*', (r) => r.request().method() === 'DELETE' ? (seen.asked = true, r.fulfill({ status: 500, json: { error: 'No.' } })) : r.continue()); return seen; };
      return { p, nt, release, done, refuse };
    };
    const at = async (p, nt) => { await p.click(nt); await p.keyboard.press('Control+End'); };
    { const { p, nt, release, done } = await conflict(50, true); await at(p, nt); release(); await p.waitForFunction(() => !document.querySelector('.note-conflict')); await p.keyboard.type(' added'); await p.keyboard.press('Escape'); await done(['Mine added', 'Theirs'], 'writing on goes into yours'); }
    { const { p, nt, release, done } = await conflict(51, false); await at(p, nt); await p.keyboard.type(' and more'); release(); await p.waitForFunction(() => !document.querySelector('.note-conflict')); await p.keyboard.press('Escape'); await done(['', 'Mine and more'], 'beside an emptied one, once'); }
    { const { p, nt, release, done } = await conflict(52, false); await at(p, nt); await p.keyboard.type(' and more'); await p.click('.book[data-text="t-moby-dick-52"] mark >> nth=0'); await p.click('.selbar >> text=Remove'); release(); await done(['Mine and more'], 'removed meanwhile, and your words stay'); }
    { const { p, nt, release, done, refuse } = await conflict(53, true), no = await refuse(); await at(p, nt); await p.keyboard.type(' and more'); await words(p, 53); await p.click('.selbar >> text=Unmark'); release(); await until(() => no.asked, 'asked to remove'); await done(['Mine and more', 'Theirs'], 'unmarked meanwhile and refused'); }
    { const { p, nt, release, done, refuse } = await conflict(54, false), no = await refuse(); await at(p, nt); await p.keyboard.type(' and more'); await p.click('.book[data-text="t-moby-dick-54"] mark >> nth=0'); await p.click('.selbar >> text=Remove'); release(); await until(() => no.asked, 'asked to remove'); await done(['', 'Mine and more'], 'removed meanwhile and refused'); }
  }),
  () => check('a note left behind is sent from the Studio too, unless a book is open beside the draft', async () => {
    const p = await open(26), write = async (text) => { await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type(text); await p.waitForSelector('.saying .read-status >> text=could not be saved'); await p.keyboard.press('Escape'); }, saysSo = () => p.waitForFunction(() => !document.getElementById('unsent').hidden, null, { timeout: patient(9000) }), online = () => p.evaluate(() => dispatchEvent(new Event('online')));
    const ms = await p.evaluate(async () => { const r = await (await fetch('/api/manuscripts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"title":"A draft"}' })).json(); await (await import('/ui/js/archive.js')).refresh(); return (r.manuscript || r).id; }), studio = '#studio/' + ms, there = () => p.waitForFunction(() => AX.state.route.surface === 'studio' && AX.state.page?.view);
    await words(p, 26); await p.route('**/api/annotations*', (r) => r.abort()); await write('From the desk'); await p.evaluate((x) => AX.go(x), studio); await there(); await saysSo(); equal([await p.getAttribute('#unsent', 'href'), kept(26).length], ['#reader/t-moby-dick-26', 0], 'said, and leads to it');
    await p.unroute('**/api/annotations*'); await online(); await until(() => kept(26)[0]?.note === 'From the desk', 'sent'); await p.waitForFunction(() => document.getElementById('unsent').hidden && !Object.keys(localStorage).some((k) => k.startsWith('alexandria.unsaved-notes')));
    // The book beside the draft says it itself; once it is closed the bar does, and sends it.
    await p.keyboard.press('Alt+b'); await p.click('.beside-book >> text=Moby'); await p.waitForSelector('.desk-beside .book .blk'); const [at, n] = await p.evaluate(() => [...document.querySelectorAll('.desk-beside .blk')].find((b) => b.dataset.block && b._text?.length > 60 && !b.querySelector('mark')).dataset.block.match(/\d+/g).slice(-2));
    const had = kept(at).length; await words(p, at, 24, n); await p.route('**/api/annotations*', (r) => r.abort()); await write('Beside it'); await p.waitForTimeout(1700); ok(await p.isHidden('#unsent'), 'the book says it'); await p.keyboard.press('Alt+b'); await p.waitForSelector('.desk-beside', { state: 'hidden' }); await saysSo();
    await p.unroute('**/api/annotations*'); await p.reload(); await there(); await until(() => kept(at).some((a) => a.note === 'Beside it'), 'sent by the next window, in the Studio'); equal(kept(at).length, had + 1, 'once');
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
  () => check('words chosen with the mouse are whole ones, without the paragraph’s number; a press in the margin only lets go of them', async () => {
    const t1 = 'He didn’t go to the far-off harbour', cut = (a, b) => { const [x, y] = wholeWords(t1, t1.indexOf(a) + 2, t1.indexOf(b) + b.length - 1); return t1.slice(x, y); };
    equal([cut('didn', 'harbour'), wholeWords(t1, 4, 6), wholeWords('船は港に 入った。', 1, 6), wholeWords(t1, 5, 11)], ['didn’t go to the far-off harbour', [4, 6], [1, 6], [3, 12]], 'the nearer end of each word');
    const t2 = 'On the harbour, by ever-brimming goblets (he said) it lay', part = (a, b) => { const [x, y] = wholeWords(t2, a, b); return t2.slice(x, y); }; equal([part(t2.indexOf('ur,'), t2.indexOf('blets')), part(t2.indexOf('ts ('), t2.indexOf('d) it')), part(t2.indexOf('ur,'), t2.indexOf('id)'))], ['by ever-brimming', '(he said', 'by ever-brimming goblets (he said'], 'what is left out takes its comma along');
    const t3 = 'He said, "Come here," and \'went\' on again', cut3 = (a, b) => { const [x, y] = wholeWords(t3, t3.indexOf(a), t3.indexOf(b)); return t3.slice(x, y); }; equal([cut3('d, ', 're,'), cut3('d \'w', 'gain'), cut3('said', 'nd')], ['"Come here', "'went' on", 'said, "Come here,"'], 'straight quotation marks stay with the words they stand at');
    const p = await open(49), id = B(49), spot = (n, side) => p.evaluate(async ([id, n, side]) => { const { rangeOf } = await import('/ui/reader/offsets.js'), el = document.querySelector(`[data-block="${id}"]`); if (n === 0) el.scrollIntoView({ block: 'center' }); const w = [...el._text.matchAll(/[\p{L}]{5,}/gu)][n], r = rangeOf(el, w.index, w.index + w[0].length).getClientRects()[0]; return [side < 0 ? r.left + r.width * .2 : r.right - r.width * .2, r.top + r.height / 2, w.index, w.index + w[0].length]; }, [id, n, side]);
    const a = await spot(0, -1), b = await spot(3, 1), whole = await p.evaluate(([id, a, b]) => document.querySelector(`[data-block="${id}"]`)._text.slice(a, b), [id, a[2], b[3]]), chosen = () => p.evaluate(() => getSelection().toString().replaceAll('\u00ad', ''));
    for (const [x, y] of [[a, b], [b, a]]) { await p.mouse.move(x[0], x[1]); await p.mouse.down(); await p.mouse.move((x[0] + y[0]) / 2, y[1]); await p.mouse.move(y[0], y[1]); await p.mouse.up(); await p.waitForFunction((w) => getSelection().toString().replaceAll('\u00ad', '').replace(/\s+/g, ' ') === w.replace(/\s+/g, ' '), whole).catch(async () => { throw new Error(`chosen: ${await chosen()} instead of ${whole}`); }); await p.waitForSelector('.selbar:not([hidden])'); if (y === b) { await p.keyboard.press('Escape'); await p.evaluate(() => getSelection().removeAllRanges()); } }
    const beside = await p.evaluate((id) => { const P = AX.state.page, r = document.querySelector(`[data-block="${id}"]`).getClientRects()[0], m = P.right.getBoundingClientRect(); return [m.left + m.width / 2, r.top + 12]; }, id); await p.mouse.click(...beside); await p.waitForFunction(() => getSelection().isCollapsed && document.querySelector('.selbar').hidden); equal(await p.locator('.book[data-text="t-moby-dick-49"] .note').count(), 0, 'lets go, and nothing else');
    await p.mouse.click(...beside); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.press('Escape'); await until(async () => await p.locator('.book[data-text="t-moby-dick-49"] .note').count() === 0, 'withdrawn');
    equal(await p.evaluate(() => getComputedStyle(document.querySelector('.book .pn')).userSelect), 'none', 'its number is not among them'); await p.close();
  }),
  () => check('in a margin with more notes than the page is high, each number can be read and each line leads to a note in sight', async () => {
    const p = await open(42, { w: 1600, h: 800 });
    await p.evaluate(async (id) => { const els = [...document.querySelectorAll('.book[data-text="t-moby-dick-42"] p.blk')].slice(0, 6); for (const e of els) for (const m of [...e._text.matchAll(/[A-Za-z][^.;:,]{10,40}/g)].slice(0, 9)) await fetch('/api/annotations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workId: 'w-moby-dick', textId: id, block: e.dataset.block, start: m.index, end: m.index + m[0].length, quote: m[0], kind: 'note', note: 'One of very many.' }) }); }, 't-moby-dick-42');
    await p.reload(); await p.waitForSelector('.margin.right .note', { state: 'attached' }); await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await p.waitForSelector('.margin.right.brim .note[data-no]', { state: 'attached' });
    const seen = () => p.evaluate(() => { const P = AX.state.page, m = P.right.getBoundingClientRect(), notes = [...P.right.querySelectorAll('.note')].map((e) => [e, e.getBoundingClientRect()]), ends = [...P.tethers.querySelectorAll('.tether.you')].map((e) => { const q = e.getPointAtLength(e.getTotalLength()), at = e.getScreenCTM(); return [q.x * at.a + at.e, q.y * at.d + at.f]; });
      return { lines: ends.length, astray: ends.filter(([x, y]) => y < m.top - 8 || y > m.bottom + 8 || !notes.some(([, r]) => Math.abs(r.left - x) < 12 && y > r.top - 4 && y < r.bottom + 4)).length, cut: notes.filter(([e, r]) => e.dataset.no && r.left - 6 - parseFloat(getComputedStyle(e, '::before').width) < m.left).length, more: P.right.scrollHeight > P.right.clientHeight, first: ends[0]?.[1] }; });
    await p.waitForFunction(() => AX.state.page.tethers.querySelector('.tether.you')); const a = await seen(); ok(a.more && a.lines, 'more than fits'); equal([a.astray, a.cut], [0, 0], 'as it opens');
    await p.evaluate(() => { AX.state.page.right.scrollTop = 90; }); await until(async () => (await seen()).first !== a.first, 'drawn again'); const b = await seen(); equal([b.astray, b.cut], [0, 0], 'further down');
    // Pressing a mark brings its note into sight, wherever the margin stands: the last one, then the first. On a large screen the notes are drawn larger.
    const brings = async (p, on) => { for (const last of [true, false]) { const is = await p.evaluate((last) => {
      const P = AX.state.page, m = P.right, notes = P.items.right.filter((i) => i._shown).sort((a, b) => a._top - b._top), it = last ? notes.at(-1) : notes[0], out = () => { const r = it.el.getBoundingClientRect(), b = m.getBoundingClientRect(); return r.top < b.top - 1 || r.bottom > b.bottom + 1; };
      m.scrollTop = last ? 0 : m.scrollHeight; const before = out(); document.querySelector(`mark.hl[data-a~="${it.id}"]`).click(); return [before, out()]; }, last); equal(is, [true, false], (last ? 'the last, ' : 'the first, ') + on); } };
    await brings(p, '1600 wide'); await p.close();
    const large = await open(42, { w: 1920, h: 1080 }); await large.waitForSelector('.margin.right .note', { state: 'attached' }); await large.evaluate(() => AX.state.page.flow.setType({ turned: true })); await large.waitForSelector('.margin.right.brim .note[data-no]', { state: 'attached' }); await brings(large, '1920 wide'); await large.close();
  }),
  () => check('when Remove fails, what you had typed is there again, and goes in once it can, also after a reload', async () => {
    for (const [n, begun] of [[57, false], [58, true]]) {
      const p = await open(n), book = `.book[data-text="t-moby-dick-${n}"]`, nt = p.locator(book + ' .nt'), all = begun ? 'one two' : 'one'; let shut = !begun; await p.route('**/api/annotations**', (r) => (shut && r.request().method() !== 'GET' ? r.abort() : r.continue())); await words(p, n);
      await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('one');
      if (begun) { await until(() => kept(n)[0]?.note === 'one', 'in the archive'); shut = true; await p.keyboard.type(' two'); }
      await p.waitForSelector('.saying .read-status >> text=could not be saved'); await nt.hover(); await p.click(book + ' .note-acts button:text-is("Remove")');
      const stands = (when) => until(() => p.evaluate(([book, all]) => document.querySelector(book + ' .nt')?.innerText === all, [book, all]).catch(() => false), `“${all}” ${when}`);
      await stands('there again'); await p.reload(); await p.waitForSelector('.saying .read-status >> text=A note of yours is not in the archive yet.');
      shut = false; await p.evaluate(() => dispatchEvent(new Event('online'))); await until(() => kept(n)[0]?.note === all, 'in the archive once it can'); equal(kept(n).length, 1, 'one note'); await p.close();
    }
  }),
  () => check('a note changed elsewhere is not removed over the newer words: both are shown, and Unmark leads to the choice too', async () => {
    const p = await open(51), nt = p.locator('.book[data-text="t-moby-dick-51"] .nt'), both = async () => [await nt.innerText(), await p.innerText('.nc-body')]; await words(p, 51); await p.keyboard.press('n'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); await p.keyboard.type('one'); await p.keyboard.press('Escape'); await until(() => kept(51)[0]?.note === 'one', 'kept');
    // Your last words are on their way when you press Remove; before they arrive the note is changed elsewhere.
    let free, sent = 0; const held = new Promise((r) => { free = r; }); await p.route('**/api/annotations/*', async (r) => { if (r.request().method() === 'PATCH' && r.request().postData().includes('one two')) { sent++; await held; } await r.continue(); });
    await nt.click(); await p.keyboard.press('Control+End'); await p.keyboard.type(' two'); await until(() => sent, 'on its way'); await nt.hover(); await p.click('.book[data-text="t-moby-dick-51"] .note-acts button:text-is("Remove")'); await p.waitForFunction(() => !document.querySelector('.book[data-text="t-moby-dick-51"] .nt'));
    await p.evaluate(async (id) => fetch('/api/annotations/' + id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'newer', kind: 'note' }) }), kept(51)[0].id); free(); await p.waitForSelector('.note-conflict'); equal(await both(), ['one two', 'newer'], 'both are there'); equal(kept(51).map((x) => x.note), ['newer'], 'nothing is taken away');
    await p.keyboard.press('Control+z'); await p.waitForTimeout(300); equal(kept(51).map((x) => x.note), ['newer'], 'and no step back writes over it');
    await words(p, 51); await p.click('.selbar button:text-is("Unmark")'); await p.waitForFunction(() => document.activeElement.classList.contains('nt')); equal([await both(), kept(51).length], [['one two', 'newer'], 1], 'Unmark takes nothing either');
    await p.click('.nc-acts button:text-is("Keep mine")'); await until(() => kept(51)[0]?.note === 'one two', 'yours, once you say so'); await p.close();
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
