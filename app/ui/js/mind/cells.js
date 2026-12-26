/* A table on the page of a note, written one cell at a time: where each cell stands in the Markdown, how one is changed
   while the rest of the table stays to the letter, and the keys that lead from cell to cell. */
import { h } from '../dom.js';
import { sourceOffset, TABLE_RULE } from './markdown.js';

// ---------- the Markdown ----------
/* A line of a cell's own ends it, also between two backticks. Only a row that would have too many cells then is read with
   the lines inside its code as part of the code, as markdown.js draws it. → [[from, to]], spaces and all */
function split(line, code) {
  const from = /^\s*\|?/.exec(line)[0].length,
    end = Math.max(from, line.trimEnd().replace(/(?<!\\)\|$/, '').length),
    out = [];
  let a = from,
    inCode = false;
  for (let i = from; i < end; i++) {
    const c = line[i];
    if (c === '\\' && line[i + 1] === '|') i++;
    else if (code && c === '`') {
      if (inCode || line.slice(0, end).indexOf('`', i + 1) >= 0) inCode = !inCode;
    } else if (c === '|' && !inCode) {
      out.push([a, i]);
      a = i + 1;
    }
  }
  out.push([a, end]);
  return out;
}
/** → [{ at: where the line begins, line, cells }], the line of dashes under the head among them, and `cols`. */
export function rowsOf(src) {
  let at = 0;
  const rows = src.split('\n').map(whole => {
    const row = { at, line: whole.replace(/\r$/, '') };
    at += whole.length + 1;
    return row;
  });
  const wide = split(rows[1].line, false).length;
  for (const r of rows) {
    r.cells = split(r.line, false);
    if (r.cells.length > wide) r.cells = split(r.line, true);
  }
  rows.cols = Math.max(...rows.map((r, i) => (i === 1 ? 0 : r.cells.length)));
  return rows;
}
/** What stands in a cell, as you write it: a line of its own needs no sign. */
export const readCell = ({ line, cells }, c) => (cells[c] ? line.slice(...cells[c]).trim().replaceAll('\\|', '|') : '');
const empty = row => row.cells.every((_, c) => !readCell(row, c));

/** The table with other words in one cell. r counts its lines, c its cells from the left. */
export function writeCell(src, r, c, words) {
  const rows = rowsOf(src),
    was = rows[r],
    said = words.replace(/\s*[\r\n]+\s*/g, ' ').trim().replace(/\\?\|/g, '\\|');
  if (words.trim() === readCell(was, c)) return src;
  const next = put(src, rows, r, c, said),
    now = rowsOf(next)[r];
  if (Array.from({ length: rows.cols }, (_, k) => readCell(now, k) === (k === c ? said.replaceAll('\\|', '|') : readCell(was, k))).every(Boolean)) return next;
  // Lines inside code counted as code only beside what was here: from now on they say so themselves.
  const from = was.at + was.cells[0][0],
    to = was.at + was.cells.at(-1)[1],
    sure = was.cells.map(x => was.line.slice(...x).replace(/\\?\|/g, '\\|')).join('|');
  return sure === src.slice(from, to) ? next : writeCell(src.slice(0, from) + sure + src.slice(to), r, c, words);
}
function put(src, rows, r, c, said) {
  const { at, line, cells } = rows[r],
    over = (from, to, s) => src.slice(0, at + from) + s + src.slice(at + to);
  if (!cells[c]) {
    // a line that ends before this cell
    const end = line.trimEnd().length,
      shut = end > cells.at(-1)[1];
    return over(end, line.length, (shut ? '' : ' |') + ' |'.repeat(c - cells.length) + ' ' + said + (shut ? ' |' : ''));
  }
  const [a, z] = cells[c],
    was = line.slice(a, z),
    old = was.trim();
  let lead = /^\s*/.exec(was)[0],
    tail = old ? /\s*$/.exec(was)[0] : '';
  if (!old) (tail = lead.slice(1)), (lead = lead.slice(0, 1));
  // Columns that stand in line in the file go on standing in line, while there is room.
  if (rows.length > 2 && rows.every(x => x.cells[c] && x.cells[c][1] - x.cells[c][0] === z - a)) {
    const right = lead.length > 1 && tail.length < 2,
      room = z - a - said.length - (right ? tail : lead).length;
    if (right) lead = ' '.repeat(Math.max(1, room));
    else tail = ' '.repeat(Math.max(tail ? 1 : 0, room));
  }
  if (!tail && (!said || said.endsWith('\\'))) tail = ' '; // a stroke before the line would make it a letter
  if (!c && !line.trimStart().startsWith('|') && !/^[\p{L}\p{N}]/u.test(said)) lead = '| '; // or the next cell would be the first, or the line a list
  return over(a, z, lead + said + tail);
}
/** The table with an empty line at its end. */
export function addRow(src) {
  const rows = rowsOf(src);
  return src + (src.includes('\r\n') ? '\r\n' : '\n') + '|' + '  |'.repeat(rows.cols);
}
/** The table with an empty column at its end. */
export function addColumn(src) {
  const { cols } = rowsOf(src);
  return rowsOf(src)
    .map(({ line, cells }, r) => {
      const end = /\r?$/.exec(src.split('\n')[r])[0],
        said = line.trimEnd(),
        shut = said.length > cells.at(-1)[1],
        more = Array(Math.max(1, cols + 1 - cells.length)).fill(r === 1 ? ' --- ' : '  ');
      return said + (shut ? more.join('|') + '|' : ' |' + more.join('|') + (r === 1 ? '' : '|')) + end;
    })
    .join('\n');
}
/** The table with these lines of cells written into it from one cell on; it grows to hold them. */
export function fill(src, r, c, lines) {
  for (const [i, words] of lines.entries()) {
    const at = r || !i ? r + i : i + 1; // from the head on past the line of dashes
    while (rowsOf(src).length <= at) src = addRow(src);
    for (const [k, w] of words.entries()) {
      while (rowsOf(src).cols <= c + k) src = addColumn(src);
      src = writeCell(src, at, c + k, w);
    }
  }
  return src;
}
const dropRow = (src, r) => src.split('\n').toSpliced(r, 1).join('\n');
/** Where the letter n of a cell is in the table. */
export function placeIn(src, r, c, n) {
  const { at, line, cells } = rowsOf(src)[r],
    [a, z] = cells[c] || [line.length, line.length];
  let i = a + (/^\s*/.exec(line.slice(a, z))[0].length % (z - a + 1 || 1));
  for (; n > 0 && i < z; n--) i += line[i] === '\\' && line[i + 1] === '|' ? 2 : 1;
  return at + i;
}
/** Which cell a place in the table belongs to → { r, c, n } */
export function cellAt(src, pos) {
  const rows = rowsOf(src);
  let r = Math.max(0, rows.findLastIndex(x => x.at <= pos));
  if (r === 1) return { r: 0, c: 0, n: 0 };
  const { at, line, cells } = rows[r],
    k = cells.findIndex(x => pos - at <= x[1]),
    c = k < 0 ? cells.length - 1 : k;
  return { r, c, n: Math.min(readCell(rows[r], c).length, line.slice(cells[c][0], Math.max(cells[c][0], pos - at)).trimStart().replaceAll('\\|', '|').length) };
}
/** What you have written so far, if it is the head of a table: the table it begins. */
export function begun(text) {
  const [head, rule, more] = text.split('\n'),
    line = head.trim();
  if (more != null || !/^\|.*[^\s|\\].*\|$/.test(line)) return null;
  const n = split(line, false).length;
  if (n < 2 || (rule != null && (!TABLE_RULE.test(rule) || split(rule, false).length !== n))) return null;
  return addRow(head + '\n' + (rule ?? '|' + ' --- |'.repeat(n)));
}

// ---------- the page ----------
/* page: { el, src, blocks, open, edit, close, swap, replace, write, step, onEdgeLine } of sheet.js */
export function grid(page) {
  const { el } = page;
  /* While you write in a cell the columns stay as wide as they are. Yours may take what is free beside the table, and is
     never narrower than its longest word; after that its line grows taller. → sets your column, by the words in `as`. */
  function hold(d, td, as) {
    const table = d.querySelector('table'),
      long = [...table.rows].reduce((a, b) => (b.cells.length > a.cells.length ? b : a)),
      wide = [...long.cells].map(x => x.getBoundingClientRect().width),
      cols = wide.map(w => h('col', { style: `width:${w}px` })),
      sum = wide.reduce((a, b) => a + b, 0),
      c = td.cellIndex,
      room = wide[c] + Math.max(0, d.clientWidth - parseFloat(getComputedStyle(d).paddingInlineEnd) - sum),
      beside = parseFloat(getComputedStyle(td).paddingInlineEnd),
      size = w => ((as.style.width = w), as.getBoundingClientRect().width + beside);
    table.prepend(h('colgroup', null, cols));
    table.style.tableLayout = 'fixed';
    return () => {
      const own = Math.max(wide[c], Math.min(size('max-content'), room), size('min-content'));
      as.style.width = '';
      cols[c].style.width = own + 'px';
      table.style.width = sum - wide[c] + own + 'px';
    };
  }
  /** Opens a cell of the block i for writing; the caret after n letters, or after the last. from: the column a line of cells began in. */
  function go(i, r, c, n, from = c) {
    const b = page.blocks[i],
      d = el.children[i],
      was = page.src.slice(b.start, b.end),
      rows = rowsOf(was),
      words = readCell(rows[r], c),
      td = d.querySelector('table').rows[r && r - 1].cells[c],
      as = h('span', { class: 'md-cell-as' }),
      room = h('span', { class: 'md-cell' }, as),
      wide = hold(d, td, as);
    d.reads = null; // it is drawn anew when you leave it
    page.edit(b, n ?? words.length, d, {
      r,
      c,
      from,
      td,
      words,
      write: v => writeCell(was, r, c, v),
      put: box => (room.append(box), td.replaceChildren(room)),
      fit: box => ((as.textContent = box.value + '\u200b'), (room.dir = box.dir), room.classList.toggle('long', /\S{30}/.test(box.value)), wide()),
    });
    const [x, y] = [td.getBoundingClientRect(), d.getBoundingClientRect()];
    if (x.right > y.right) d.scrollLeft += Math.min(x.right - y.right, x.left - y.left);
    else if (x.left < y.left) d.scrollLeft -= y.left - x.left;
  }
  const at = start => page.blocks.findIndex(b => b.start === start);
  /** To another cell of the table you are in; `src`: the table as it is from now on. */
  function move(r, c, n, from, src) {
    const { start, end } = page.open;
    page.close();
    if (src != null) page.swap(start, end, src);
    go(at(start), r, c, n, from);
  }
  return {
    /** Opens the block i where its source has this place, or under x on the page. */
    enter(i, pos, x) {
      const b = page.blocks[i],
        src = page.src.slice(b.start, b.end);
      let { r, c, n } = cellAt(src, pos);
      if (x != null) {
        const off = td => {
            const b = td.getBoundingClientRect();
            return Math.max(b.left - x, x - b.right, 0);
          },
          over = [...el.children[i].querySelector('table').rows[r && r - 1].cells].reduce((a, td, k, all) => (off(td) < off(all[a]) ? k : a), 0); // whichever way the columns go
        if (over !== c) (c = over), (n = pos ? null : 0);
      }
      go(i, r, c, n);
    },
    /** A press on a table. → what opens the cell under it, once the page is drawn. */
    press(e, d, pos) {
      const all = [...d.querySelectorAll('th, td')],
        off = td => {
          const b = td.getBoundingClientRect();
          return Math.max(b.top - e.clientY, 0, e.clientY - b.bottom) * 1000 + Math.max(b.left - e.clientX, 0, e.clientX - b.right);
        },
        td = e.target.closest('th, td') || all.reduce((a, b) => (off(b) < off(a) ? b : a)),
        k = td.parentNode.rowIndex,
        c = td.cellIndex;
      let drawn = null;
      if (pos && td.contains(pos.offsetNode)) {
        const r = document.createRange();
        r.setStart(td, 0);
        r.setEnd(pos.offsetNode, pos.offset);
        drawn = r.toString();
      }
      return i => {
        const b = page.blocks[i],
          r = k && k + 1;
        go(i, r, c, drawn == null ? null : sourceOffset(readCell(rowsOf(page.src.slice(b.start, b.end))[r], c), drawn));
      };
    },
    /** From the signs of a whole table to the cell you are at. */
    leaveSigns() {
      const { start, box } = page.open,
        pos = box.selectionStart;
      page.close();
      const i = at(start);
      if (page.blocks[i]?.kind === 'table') this.enter(i, pos);
      else if (i >= 0) page.edit(page.blocks[i], pos, el.children[i]);
    },
    /** What is pasted into a cell: lines of cells go into cells, other lines become one. → whether it was that. */
    paste(e) {
      const { r, c } = page.open.cell,
        { start, end } = page.open,
        words = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
      if (!words.includes('\t')) return false;
      const lines = words.split('\n').map(l => l.split('\t')),
        src = fill(page.src.slice(start, end), r, c, lines),
        last = lines.length - 1;
      e.preventDefault();
      move(r || !last ? r + last : last + 1, c + lines.at(-1).length - 1, null, undefined, src);
      return true;
    },
    /** A key in a cell. → whether it was for the table. */
    key(e) {
      const { box, cell, start, end } = page.open,
        { r, c, from } = cell,
        src = page.src.slice(start, end),
        rows = rowsOf(src),
        cols = rows.cols,
        last = rows.length - 1,
        n = box.selectionStart,
        flat = n === box.selectionEnd,
        bare = !e.ctrlKey && !e.metaKey && !e.altKey,
        up = r > 2 ? r - 1 : r ? 0 : -1,
        down = r ? r + 1 : 2;
      if (e.key === 'F2' && bare && !e.shiftKey) {
        // the signs of the whole table
        const pos = placeIn(src, r, c, n);
        page.close();
        page.edit(page.blocks[at(start)], pos, el.children[at(start)]);
      } else if (e.key === 'Tab' && bare) {
        const k = c + (e.shiftKey ? -1 : 1);
        if (k >= 0 && k < cols) move(r, k, null, from);
        else if (!e.shiftKey) down > last ? move(last + 1, 0, null, 0, addRow(src)) : move(down, 0, null, 0);
        else if (up >= 0) move(up, cols - 1, null, from);
      } else if (e.key === 'Enter' && bare) {
        const rule = r === 2 && last === 2 && !c && rows[2].cells.every((_, k) => !k || !readCell(rows[2], k)) && box.value.includes('|') && begun(rows[0].line + '\n' + box.value);
        if (rule) move(2, 0, 0, 0, rule); // you wrote the line under the head yourself
        else if (down <= last) move(down, from, null);
        else if (r && empty(rows[r])) {
          // an empty line ends the table, as it ends a list
          const words = dropRow(src, r) + '\n\n',
            to = start + words.length;
          page.replace(start, end, words, to, page.src.slice(0, start) + words.trimEnd() + page.src.slice(end));
        } else move(last + 1, from, null, from, addRow(src));
      } else if (/^Arrow(Up|Down)$/.test(e.key) && bare && !e.shiftKey && flat && page.onEdgeLine(box, n, e.key === 'ArrowUp' ? -1 : 1)) {
        const to = e.key === 'ArrowUp' ? up : down;
        if (to < 0 || to > last) page.step(to < 0 ? -1 : 1);
        else move(to, c, Math.min(n, readCell(rows[to], c).length));
      } else if (/^Arrow(Left|Right)$/.test(e.key) && !e.altKey && !e.metaKey && !e.shiftKey && flat) {
        const right = e.key === 'ArrowRight',
          rtl = x => getComputedStyle(x).direction === 'rtl',
          on = right !== rtl(cell.td.closest('table')); // the way the columns go, whatever the words in this one do
        if (n !== (right !== rtl(box) ? box.value.length : 0)) return false;
        if (on && (c < cols - 1 || down <= last)) c < cols - 1 ? move(r, c + 1, 0) : move(down, 0, 0);
        else if (!on && (c || up >= 0)) c ? move(r, c - 1) : move(up, cols - 1);
        const to = page.open.box; // in at the side you come from
        if (to !== box && rtl(to) !== rtl(to.closest('table'))) to.setSelectionRange(...(on ? [to.value.length, to.value.length] : [0, 0]));
      } else if (e.key === 'Backspace' && flat && !n) {
        if (rows.every((x, i) => i === 1 || empty(x))) {
          const above = page.src.slice(0, start).trimEnd(),
            below = page.src.slice(end),
            rest = below.trimStart();
          page.replace(start, end, '', start, above && rest ? above + '\n\n' + rest : above ? above + below : rest);
        } else if (r && empty(rows[r])) move(up, cols - 1, null, undefined, dropRow(src, r));
      } else return false;
      e.preventDefault();
      return true;
    },
  };
}
