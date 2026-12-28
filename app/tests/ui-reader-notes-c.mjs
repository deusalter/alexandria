// Marks in the Reader and the notes in its margin: made, read, emptied, removed and had back.
import fs from 'node:fs';
import path from 'node:path';
import { equal, ok } from './helpers/reader.mjs';
import { B, until, words, notesSuite } from './helpers/reader-notes.mjs';
import { wholeWords } from '../ui/reader/offsets.js';

await notesSuite(({ t, check, open, kept }) => [
  () => check('M marks the selected words; pressing the mark offers to remove it; undo brings it back', async () => {
    const p = await open(5), w = await words(p, 5); equal((await p.locator('.selbar button').allTextContents()).slice(0, 5), ['Mark', 'Note', 'Explain', 'Ask', 'Copy'], 'five words');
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
  () => check('in a margin with more notes than the page is high, each line leads to a note in sight on its own side', async () => {
    const p = await open(42, { w: 1600, h: 800 });
    await p.evaluate(async (id) => { const els = [...document.querySelectorAll('.book[data-text="t-moby-dick-42"] p.blk')].slice(0, 12); for (const e of els) for (const m of [...e._text.matchAll(/[A-Za-z][^.;:,]{6,26}/g)].slice(0, 14)) await fetch('/api/annotations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workId: 'w-moby-dick', textId: id, block: e.dataset.block, start: m.index, end: m.index + m[0].length, quote: m[0], kind: 'note', note: 'One of very many notes standing beside this page, long enough to fill the margin.' }) }); }, 't-moby-dick-42');
    await p.reload(); await p.waitForSelector('.margin.right .note', { state: 'attached' }); await p.evaluate(() => AX.state.page.flow.setType({ turned: true })); await p.waitForSelector('.margin.brim .note', { state: 'attached' });
    const seen = () => p.evaluate(() => {
      const P = AX.state.page, side = P.right.classList.contains('brim') ? 'right' : 'left', box = P[side].getBoundingClientRect();
      const notes = [...P[side].querySelectorAll('.note:not([hidden])')].map((e) => [e, e.getBoundingClientRect()]);
      const ends = [...P.tethers.querySelectorAll(`.tether.you.on-${side}`)].map((e) => { const q = e.getPointAtLength(side === 'right' ? e.getTotalLength() : 0), at = e.getScreenCTM(); return [q.x * at.a + at.e, q.y * at.d + at.f]; });
      return { side, lines: ends.length, signs: document.querySelectorAll('.margin .note[data-no]').length, astray: ends.filter(([x, y]) => y < box.top - 8 || y > box.bottom + 8 || !notes.some(([, r]) => Math.abs((side === 'right' ? r.left : r.right) - x) < 12 && y > r.top - 4 && y < r.bottom + 4)).length, more: P[side].scrollHeight > P[side].clientHeight, first: ends[0]?.[1] };
    });
    await p.waitForFunction(() => AX.state.page.tethers.querySelector('.tether.you')); const a = await seen(); ok(a.more && a.lines, 'more than fits'); equal([a.astray, a.signs], [0, 0], 'as it opens');
    await p.evaluate((side) => { AX.state.page[side].scrollTop = 90; }, a.side); await until(async () => (await seen()).first !== a.first, 'drawn again'); const b = await seen(); equal([b.astray, b.signs], [0, 0], 'further down');
    // Pressing a mark brings its note into sight, wherever the margin stands: the last one, then the first. On a large screen the notes are drawn larger.
    const brings = async (p, on) => { for (const last of [true, false]) { const is = await p.evaluate((last) => {
      const P = AX.state.page, side = P.right.classList.contains('brim') ? 'right' : 'left', m = P[side], notes = P.items.right.filter((i) => i._shown && i.el.parentNode === m).sort((a, b) => a._top - b._top), it = last ? notes.at(-1) : notes[0], out = () => { const r = it.el.getBoundingClientRect(), b = m.getBoundingClientRect(); return r.top < b.top - 1 || r.bottom > b.bottom + 1; };
      m.scrollTop = last ? 0 : m.scrollHeight; const before = out(); document.querySelector(`mark.hl[data-a~="${it.id}"]`).click(); return [before, out()]; }, last); equal(is, [true, false], (last ? 'the last, ' : 'the first, ') + on); } };
    await brings(p, '1600 wide'); await p.close();
    const large = await open(42, { w: 1920, h: 1080 }); await large.waitForSelector('.margin.right .note', { state: 'attached' }); await large.evaluate(() => AX.state.page.flow.setType({ turned: true })); await large.waitForSelector('.margin.brim .note', { state: 'attached' }); await brings(large, '1920 wide'); await large.close();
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
    const trashFiles = () => { try { return fs.readdirSync(path.join(t.dir, '.trash')); } catch { return []; } };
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
    const secondJsonl = path.join(t.dir, 'notes', 'w-moby-dick.jsonl');
    const secLines = fs.readFileSync(secondJsonl, 'utf8').trim().split('\n').filter(Boolean);
    const ch15Orig = JSON.parse(secLines.find((l) => JSON.parse(l).target === B(15)));
    const ch15RichLine = JSON.stringify({ ...ch15Orig, date: '2024-02-14', motifs: ['lantern'], links: ['w-moby-dick'], author: 'reader-self' });
    fs.writeFileSync(secondJsonl, secLines.map((l) => (JSON.parse(l).id === ch15Orig.id ? ch15RichLine : l)).join('\n') + '\n', 'utf8');
    await t.restart();
    p = await open(15);
    await p.waitForSelector('.book[data-text="t-moby-dick-15"] .nt >> text=Immediate remove words.');

    // Remove the saved Chapter 15 note -> removed line goes to .trash/ even while Chapter 14 note remains
    const beforeTrash = new Set(trashFiles());
    const n15 = p.locator('.book[data-text="t-moby-dick-15"] .note');
    for (let i = 0; i < 12; i++) { await n15.hover(); if (await n15.getByRole('button', { name: 'Remove' }).click({ timeout: 700 }).then(() => true, () => false)) break; }
    await until(() => kept(15).length === 0, 'ch15 removed from disk');
    await p.waitForSelector('.saying .read-status >> text=Undo');
    const addedTrash = trashFiles().filter((f) => !beforeTrash.has(f));
    ok(addedTrash.some((f) => fs.readFileSync(path.join(t.dir, '.trash', f), 'utf8').includes('Immediate remove words.')), 'removed line backed up in .trash/');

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
]);
