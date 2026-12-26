// A table in a note is written one cell at a time: the cell you press, and from there with Tab, Enter and the arrows. Only
// that cell changes in the file. Real keys and a real mouse; then forty thousand cells at random. The words are invented.
import { openBare, equal, ok } from './helpers/bare.mjs';
import { addRow, begun, cellAt, fill, placeIn, readCell, rowsOf, writeCell } from '../ui/js/mind/cells.js';

// → what went wrong, or ''
function trial(seed, many) {
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }, pick = (l) => l[rnd(l.length)], some = (n, f) => Array.from({ length: n }, f);
  const WORDS = ['lime', 'two sacks', '**bold**', '`a`', '`a|b`', 'x\\|y', '', '', 'é ü', '- no', '\\', 'a\\', '[[L\\|m]]', '`', '5'], NEW = ['new', 'a | b', '', ' x ', 'end\\', 'two\nlines', '`c|d`', '- item', 'x\\|y', 'a longer passage of words'];
  for (let k = 0; k < many; k++) {
    const cols = 1 + rnd(4), outer = rnd(4) || cols === 1, pad = rnd(3) ? 0 : 14, code = !rnd(3);
    const word = () => { const x = pick(WORDS); return !code && /`.*\|/.test(x) ? 'q' : x; }, end = (x) => (/\\$/.test(x) ? ' ' : pick(['', ' '])), line = (c) => { const l = c.map((x) => (pad ? ` ${x} `.padEnd(pad) : (rnd(6) ? ' ' : '') + x + end(x))).join('|'); return outer ? `|${l}|` : l; };
    const body = some(rnd(4), () => line(some(rnd(5) ? cols : 1 + rnd(cols), word))).filter((l) => l.includes('|') && (outer || /^\s*[^\s|]/.test(l)));
    const src = [line(some(cols, () => pick(['Bed', 'Spring', 'x']))), outer ? '|' + ' --- |'.repeat(cols) : some(cols, () => '---').join(' | '), ...body].join('\n');
    const rows = rowsOf(src), r = pick(rows.map((_, i) => i).filter((i) => i !== 1)), c = rnd(rows.cols), said = pick([...NEW, word()]), next = writeCell(src, r, c, said), now = rowsOf(next), want = said.replace(/\s*\n\s*/g, ' ').trim().replaceAll('\\|', '|'), tell = (why) => why + ': ' + JSON.stringify({ src, r, c, said, next }, null, 1);
    if (now.length !== rows.length) return tell('other lines');
    for (const [i, row] of rows.entries()) { if (i !== r && row.line !== now[i].line) return tell('another line changed'); if (i !== 1) for (let j = 0; j < rows.cols; j++) if (readCell(now[i], j) !== (i === r && j === c ? want : readCell(row, j))) return tell(`the cell ${i},${j} reads ${JSON.stringify(readCell(now[i], j))}`); }
    if (writeCell(src, r, c, readCell(rows[r], c)) !== src) return tell('the same words change it');
    if (rows[r].cells[c]) { const n = rnd(readCell(rows[r], c).length + 1), at = cellAt(src, placeIn(src, r, c, n)); if (at.r !== r || at.c !== c || at.n !== n) return tell('another place than letter ' + n + ', ' + JSON.stringify(at)); }
    if (rowsOf(addRow(src)).at(-1).cells.length !== rows.cols) return tell('an added line');
    const lines = some(1 + rnd(3), () => some(1 + rnd(3), () => pick(NEW).replace(/\s*\n\s*/g, ' ').trim())), full = rowsOf(fill(src, r, c, lines)), row = (i) => (r || !i ? r + i : i + 1);
    for (const [i, row0] of full.entries()) if (i !== 1) for (let j = 0; j < full.cols; j++) { const put = lines.findIndex((_, y) => row(y) === i), w = put < 0 ? undefined : lines[put][j - c], was = w ?? (rows[i] ? readCell(rows[i], j) : ''); if (readCell(row0, j) !== was.replaceAll('\\|', '|')) return tell(`pasted ${JSON.stringify(lines)}: the cell ${i},${j} reads ${JSON.stringify(readCell(row0, j))}`); }
  }
  return '';
}
if (process.argv[2] === 'trial') { console.log(trial(+process.argv[3] || 5, 40000) || 'fine'); process.exit(0); }

const t = await openBare(['css/shell.css', 'css/scale.css', 'css/mind.css']);
const lay = async (text) => {
  const p = await t.page({ body: '<div class="mind"><div id="d" class="scroller" style="width:620px;height:640px;overflow:auto;padding:20px"></div></div>' });
  await p.evaluate(async (text) => {
    const { sheet } = await import('/ui/js/mind/sheet.js'), { h } = await import('/ui/js/dom.js');
    window.lay = (text) => { window.s?.destroy(); window.now = text; window.s = sheet({ text, ctx: { link: (t, s) => h('span', { class: 'wl' }, s), tag: (t) => '#' + t, address: (u, kids) => h('a', { href: u }, kids), embed: (t) => h('span', null, t) }, onChange: (x) => { window.now = x; } }); document.getElementById('d').replaceChildren(s.el); };
    lay(text);
  }, text); return p;
};
const now = (p) => p.evaluate(() => now), keys = async (p, ...l) => { for (const k of l) await p.keyboard.press(k); };
/** The cell you are in: its words with the caret, and whether it is one. */
const at = (p) => p.evaluate(() => { const b = document.activeElement; return b.matches?.('.md-edit') ? (b.matches('.is-cell') ? '' : 'not a cell: ') + b.value.slice(0, b.selectionStart) + '|' + b.value.slice(b.selectionEnd) : 'nowhere'; });
/** How wide each column is, how high each line. */
const wide = (p) => p.evaluate(() => [...document.querySelector('.sheet table').rows[0].cells].map((c) => Math.round(c.getBoundingClientRect().width))), high = (p) => p.evaluate(() => [...document.querySelector('.sheet table').rows].map((r) => Math.round(r.getBoundingClientRect().height)));
const cell = (p, s) => p.locator('.sheet :is(th, td)', { hasText: s }).first();
const BEDS = 'Four beds.\n\n| Bed    | Spring      | Summer |\n| ------ | ----------- | -----: |\n| Lower  | broad beans | **squash** |\n| Middle | onions      | 12 |\n\nThat is all.\n';

await Promise.all([
  t.runner.check('forty thousand cells at random: what you wrote is in that cell, and every other line and cell is as it was', async () => {
    const wrong = trial(5, 40000); ok(!wrong, wrong);
    equal([begun('| a | b |'), begun('| a | b |\n|---|:-:|'), begun('| a |'), begun('a | b'), begun('||'), begun('| a | b |\nand on')], ['| a | b |\n| --- | --- |\n|  |  |', '| a | b |\n|---|:-:|\n|  |  |', null, null, null, null], 'what begins a table');
  }),
  t.runner.check('the cell you press is written where it stands, and the columns stay in line in the file', async () => {
    const p = await lay(BEDS), box = (s) => cell(p, s).boundingBox(), was = await box('onions'), wide = await box('Middle'); await cell(p, 'onions').click({ position: { x: 1, y: 8 } }); equal(await at(p), '|onions', 'the caret where you pressed');
    const is = await p.locator('.md-edit').evaluate((b) => { const r = b.closest('td').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); for (const k of ['x', 'y', 'width', 'height']) ok(Math.abs(is[k] - was[k]) < 1, `its ${k} is ${is[k]}, and was ${was[k]}`); equal(await p.locator('table').count(), 1, 'the rest is still a table');
    await p.keyboard.type('red '); equal(await now(p), BEDS.replace('onions      |', 'red onions  |'), 'only that cell, and in line'); await keys(p, 'End'); await p.keyboard.type(' | leeks'); equal(await now(p), BEDS.replace('onions      |', 'red onions \\| leeks |'), 'a stroke is a letter there');
    await keys(p, 'Escape'); ok((await p.textContent('.sheet table')).includes('red onions | leeks'), 'drawn'); await keys(p, 'Control+z'); equal(await now(p), BEDS, 'and undone'); const back = await box('Middle'); ok(Math.abs(back.width - wide.width) < 1, 'as wide as before');
    await cell(p, 'squash').click(); await keys(p, 'End'); equal(await at(p), '**squash**|', 'its own signs show'); await cell(p, 'Lower').click(); await keys(p, 'Home'); equal(await at(p), '|Lower', 'and on to another'); equal(await p.locator('.md-edit').count(), 1, 'one at a time');
  }),
  t.runner.check('no word breaks in a full table, on the page or while you write; a wide one moves sideways and stays where it was', async () => {
    const p = await lay('| Bed | Spring | Summer | Autumn |\n| --- | --- | --- | --- |\n| Lower | broad beans and two rows of early peas | squash, two plants, under the wall | https://www.example.org/a/very/long/address/of/a/seed/merchant |\n| Middle | onions from sets | late carrots | leeks |\n'), whole = () => p.evaluate(() => [...document.querySelectorAll('.sheet :is(th, td)')].filter((c) => { const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); for (let x = w.nextNode(); x; x = w.nextNode()) if (!x.parentElement.closest('a')) for (const m of x.data.matchAll(/[\p{L},]+/gu)) { const r = document.createRange(); r.setStart(x, m.index); r.setEnd(x, m.index + m[0].length); if (new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size > 1) return true; } return false; }).map((c) => c.textContent));
    equal(await whole(), [], 'drawn'); await cell(p, 'onions').click(); await keys(p, 'End'); await p.keyboard.type(', the red ones and some white ones between them'); equal(await whole(), [], 'as you write'); equal(await p.evaluate(() => { const b = document.activeElement; return b.scrollHeight <= b.clientHeight + 1; }), true, 'and all of the cell shows');
    await p.evaluate(() => { document.getElementById('d').style.width = '260px'; }); await cell(p, 'leeks').click(); const side = () => p.evaluate(() => Math.round(document.querySelector('.md-table').scrollLeft)), was = await side(); ok(was > 20, 'the cell is brought into sight: ' + was); await keys(p, 'Shift+Tab', 'Tab'); ok((await side()) > 20, 'and stays'); await keys(p, 'Escape'); ok((await side()) > 20, 'also when you leave it');
  }),
  t.runner.check('while you write in a cell the other columns stay as wide as they are, and only its own line grows', async () => {
    const p = await lay('| Bed | Spring | Summer | Lifted |\n| --- | --- | --- | ---: |\n| Lower | broad beans and two rows of early peas | squash, two plants under the wall by the gate | 40 |\n| Middle | onions from sets | late carrots, all of them under fleece | 12 |\n'), was = await wide(p), tall = await high(p);
    await cell(p, 'onions').click(); await keys(p, 'End'); equal(await wide(p), was, 'when you go in'); await p.keyboard.type(', the red ones and the white ones and a few that came by themselves'); equal(await wide(p), was, 'as you write'); const now = await high(p); equal([now[0], now[1]], [tall[0], tall[1]], 'the other lines'); ok(now[2] > tall[2], 'yours grows taller'); equal(await p.evaluate(() => { const b = document.activeElement; return b.scrollHeight <= b.clientHeight + 1; }), true, 'and shows all of it');
    await keys(p, 'Escape'); ok((await wide(p))[1] > was[1], 'it settles when you leave'); ok(await p.evaluate(() => document.activeElement.matches('.sheet')), 'and Escape gives the page back');
    const q = await lay('| Bed | Spring | Summer |\n| --- | --- | --- |\n| Lower | peas | squash |\n'), old = await wide(q), low = await high(q); await cell(q, 'peas').click(); await keys(q, 'End'); await q.keyboard.type(', and broad beans'); const is = await wide(q); equal([is[0], is[2]], [old[0], old[2]], 'in a small table too'); ok(is[1] > old[1] + 60, 'yours takes what is free beside it'); equal(await high(q), low, 'on one line');
    await keys(q, 'Tab'); await q.keyboard.type(' and very many other things that would never all go on one line of this page, however wide'); equal((await wide(q))[0], old[0], 'and full'); ok(await q.evaluate(() => { const d = document.querySelector('.md-table'); return d.scrollWidth <= d.clientWidth + 1; }), 'it does not run out of the page');
  }),
  t.runner.check('an arrow comes into the column under the caret, also in a table that runs from right to left', async () => {
    const T = '| אחת | שתיים | שלוש |\n| --- | --- | --- |\n| ארבע | חמש | שש |\n', p = await lay('The first line of this page.\n\n' + T + '\nAnd its last line here.\n'), line = (s) => p.locator('.sheet > p', { hasText: s }); equal(await p.evaluate(() => getComputedStyle(document.querySelector('.sheet table')).direction), 'rtl', 'it runs that way'); const under = (y) => p.evaluate((y) => { const x = document.querySelector('.sheet table').getBoundingClientRect().left + 6; return { x, cell: [...document.querySelector('.sheet table').rows[y].cells].find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x <= r.right; }).textContent }; }, y);
    for (const [s, k, y] of [['The first', 'ArrowDown', 0], ['And its', 'ArrowUp', 1]]) { const to = await under(y), b = await line(s).boundingBox(); await p.mouse.click(Math.min(to.x, b.x + b.width - 2), b.y + b.height / 2); await keys(p, k); equal((await at(p)).replace('|', ''), to.cell, k); await keys(p, 'Escape'); }
  }),
  t.runner.check('Tab and Enter lead on, a new line comes at the end, and an empty one ends the table', async () => {
    const p = await lay(BEDS); await cell(p, 'Bed').click(); await keys(p, 'Tab', 'Tab', 'Tab'); equal(await at(p), 'Lower|', 'over the edge into the next line'); await keys(p, 'Shift+Tab'); equal(await at(p), 'Summer|', 'and back'); await keys(p, 'Enter'); equal(await at(p), 'Lower|', 'the line below, where Tab set out from');
    await cell(p, 'squash').click(); await keys(p, 'Enter'); equal(await at(p), '12|', 'below'); await keys(p, 'Tab'); equal(await at(p), '|', 'a new line'); const more = BEDS.replace('| 12 |\n', '| 12 |\n|  |  |  |\n'); equal(await now(p), more, 'in the file'); await p.keyboard.type('Upper'); await keys(p, 'Tab'); await p.keyboard.type('garlic'); equal(await now(p), more.replace('|  |  |  |', '| Upper | garlic |  |'), 'written'); await keys(p, 'Enter'); equal(await now(p), more.replace('|  |  |  |', '| Upper | garlic |  |\n|  |  |  |'), 'the next one'); await p.keyboard.type('x'); equal(await now(p), more.replace('|  |  |  |', '| Upper | garlic |  |\n| x |  |  |'), 'it begins where this one began');
    await keys(p, 'Backspace', 'Enter'); equal(await now(p), more.replace('|  |  |  |', '| Upper | garlic |  |'), 'an empty one goes'); equal(await at(p), 'not a cell: |', 'and you are below the table'); await p.keyboard.type('So.'); equal(await now(p), more.replace('|  |  |  |\n', '| Upper | garlic |  |\n\nSo.\n'), 'writing on');
    await keys(p, 'Escape', ...Array(12).fill('Control+z')); equal(await now(p), BEDS, 'all of it undone');
    await cell(p, '12').click(); await p.evaluate(() => { const data = new DataTransfer(); data.setData('text/plain', '14\tin June\r\n9\t\r\n'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }); equal(await now(p), 'Four beds.\n\n| Bed    | Spring      | Summer |  |\n| ------ | ----------- | -----: | --- |\n| Lower  | broad beans | **squash** |  |\n| Middle | onions      | 14 | in June |\n|  |  | 9 |  |\n\nThat is all.\n', 'cells of a spreadsheet go into cells'); await keys(p, 'Control+z'); equal(await now(p), BEDS, 'and one undo takes them back');
  }),
  t.runner.check('arrows go from cell to cell, into the table and out; an empty line goes with Backspace, and nothing is joined to a table', async () => {
    const p = await lay(BEDS); await p.click('.sheet > p'); await keys(p, 'Home', 'ArrowDown'); equal(await at(p), '|Bed', 'in from above'); await keys(p, 'ArrowDown', 'ArrowDown'); equal(await at(p), '|Middle', 'down'); await keys(p, 'End', 'ArrowRight'); equal(await at(p), '|onions', 'on'); await keys(p, 'ArrowLeft'); equal(await at(p), 'Middle|', 'and back');
    await keys(p, 'ArrowDown'); equal(await at(p), 'not a cell: |That is all.', 'out below'); await keys(p, 'Backspace'); ok(!(await at(p)).startsWith('not'), 'Backspace there goes into the table'); equal(await now(p), BEDS, 'and joins nothing'); await keys(p, 'Backspace', 'Control+z', 'Control+z'); equal(await now(p), BEDS, 'undone');
    await cell(p, '12').click(); await keys(p, 'Tab'); await keys(p, 'Backspace'); equal(await now(p), BEDS, 'the empty line is gone again'); equal(await at(p), '12|', 'and you are at the end of the one above'); await keys(p, 'Home', 'Backspace'); equal(await now(p), BEDS, 'one with words stays');
    await p.evaluate((t) => lay(t), '| Year | Value |\n| --- | --- |\n| Water | Tower |\n| Lower | Yarrow |\n'); for (const [a, b] of [['Water', 'Lower'], ['Tower', 'Yarrow'], ['Year', 'Water']]) { await cell(p, a).click(); await keys(p, 'Home', 'ArrowRight', 'ArrowRight', 'ArrowDown'); equal((await at(p)).replace('|', ''), b, 'one press leads down out of ' + a); }
    await p.evaluate((t) => lay(t), '| מיטה | אביב |\n| --- | --- |\n| עליונה | 12 |\n'); await cell(p, '12').click(); await keys(p, 'End', 'ArrowRight'); equal(await at(p), 'עליונה|', 'to the right is to the right'); await keys(p, 'ArrowLeft'); equal(await at(p), '12|', 'and back');
  }),
  t.runner.check('| a | b | and Enter begins a table; F2 shows its signs and goes back; a table can be chosen whole and taken out', async () => {
    const p = await lay('Beds.\n'); await p.click('.sheet-end'); await p.keyboard.type('| Bed | Spring |'); await keys(p, 'Enter'); equal(await now(p), 'Beds.\n\n| Bed | Spring |\n| --- | --- |\n|  |  |', 'begun'); await p.keyboard.type('Lower'); await keys(p, 'Tab'); await p.keyboard.type('beans'); equal(await now(p), 'Beds.\n\n| Bed | Spring |\n| --- | --- |\n| Lower | beans |', 'and written');
    await keys(p, 'Shift+Tab', 'Tab', 'Control+a'); await p.keyboard.type('--- | ---'); await keys(p, 'Enter'); equal(await now(p), 'Beds.\n\n| Bed | Spring |\n| --- | --- |\n| Lower | --- \\| --- |\n|  |  |', 'dashes beside words are words'); await keys(p, 'Backspace', 'Shift+Tab'); equal(await at(p), 'Lower|', 'in the first cell again');
    for (const line of ['| - |  |', '| - | : |', '| -:- | - |', '| - - | - |']) { await p.evaluate((t) => lay(t), '| Bed | Spring |\n| --- | --- |\n|  |  |'); await p.locator('.sheet td').first().click(); await p.keyboard.type(line); await keys(p, 'Enter'); equal(await now(p), '| Bed | Spring |\n| --- | --- |\n| ' + line.replaceAll('|', '\\|') + ' |  |\n|  |  |', 'no line of dashes: ' + line); }
    await p.evaluate((t) => lay(t), 'Beds.\n\n| Bed | Spring |\n| --- | --- |\n| Lower | beans |'); await cell(p, 'beans').click();
    await keys(p, 'Shift+Tab', 'Control+a', 'Backspace', 'Tab', 'Control+a', 'Backspace', 'Shift+Tab'); await p.keyboard.type('|:--|--:|'); await keys(p, 'Enter'); equal(await now(p), 'Beds.\n\n| Bed | Spring |\n|:--|--:|\n|  |  |', 'the line under the head, by your own hand'); await p.keyboard.type('Lower'); await keys(p, 'Tab'); await p.keyboard.type('beans');
    await keys(p, 'ArrowLeft', 'F2'); equal(await at(p), 'not a cell: | Bed | Spring |\n|:--|--:|\n| Lower | bean|s |', 'its signs, the caret where it was'); await keys(p, 'F2'); equal(await at(p), 'bean|s', 'and back');
    await keys(p, 'Shift+ArrowUp', 'Delete'); equal(await now(p), 'Beds.', 'taken out whole'); await keys(p, 'Control+z'); equal(await now(p), 'Beds.\n\n| Bed | Spring |\n|:--|--:|\n| Lower | beans |', 'and one undo gives it back');
    await cell(p, 'beans').click(); await keys(p, 'Control+a'); equal(await p.evaluate(() => { const b = document.activeElement; return b.value.slice(b.selectionStart, b.selectionEnd); }), 'beans', 'Ctrl A is the cell'); await keys(p, 'Control+a'); ok(await p.evaluate(() => /Beds[^]*beans/.test(getSelection().toString())), 'and then the note');
  }),
  t.runner.check('the note is written elsewhere while you are in a cell: you stay in it at the same letter, and what you write goes there', async () => {
    const p = await lay('Above.\n\n| Bed | Sown |\n| --- | --- |\n| leeks | May |\n| kale | June |\n\nBelow.\n'), follow = (a, b) => p.evaluate(([a, b]) => { if (!now.includes(a)) throw new Error('not there: ' + a); return s.follow(now.replace(a, b)); }, [a, b]); await p.locator('.md-table td', { hasText: 'leeks' }).click(); await keys(p, 'End'); await p.keyboard.type(' now');
    ok(await follow('Above.', 'New.\n\nAbove, again.'), 'it is taken in'); equal(await at(p), 'leeks now|', 'above the table'); await p.keyboard.type('!'); equal(await now(p), 'New.\n\nAbove, again.\n\n| Bed | Sown |\n| --- | --- |\n| leeks now! | May |\n| kale | June |\n\nBelow.\n', 'in its cell'); equal(await p.$$eval('.sheet > .md-block', (l) => l.length), 4, 'each block once');
    ok(await follow('| kale | June |', '| kale | July |\n| peas | March |'), 'in the table'); equal(await at(p), 'leeks now!|', 'the same cell'); await keys(p, 'ArrowLeft'); await p.keyboard.type('?'); ok((await now(p)).includes('| leeks now?! | May |\n| kale | July |\n| peas | March |'), 'and written on');
    await keys(p, 'Escape', 'Control+z'); ok((await now(p)).includes('| leeks now! | May |\n| kale | July |\n| peas | March |\n\nBelow.'), 'one step back is yours, and the table is whole: ' + await now(p));
  }),
  t.runner.check('one undo takes back one step, also from a paragraph you only stand in', async () => {
    const p = await lay('One.\n\nTwo.\n\nThree.\n'), para = (n) => p.locator('.sheet > p').nth(n); for (const n of [0, 1]) { await para(n).click(); await keys(p, 'End'); await p.keyboard.type('+'); await keys(p, 'Escape'); }
    await para(2).click(); await keys(p, 'Control+z'); equal(await now(p), 'One.+\n\nTwo.\n\nThree.\n', 'the last one'); await keys(p, 'Control+z'); equal(await now(p), 'One.\n\nTwo.\n\nThree.\n', 'and the one before'); await keys(p, 'Control+y', 'Control+y'); equal(await now(p), 'One.+\n\nTwo.+\n\nThree.\n', 'and both again');
  }),
]);
await t.finish();
