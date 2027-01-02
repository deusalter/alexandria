/* Shared safe Markdown renderer for agent answers (Ask, Explain, Quick Ask).
   Builds DOM nodes directly with text nodes — zero raw HTML is ever parsed or let through. */
import { h } from '../dom.js';

const MAX_BLOCK_DEPTH = 12;
const MAX_INLINE_DEPTH = 6;
const UL_RE = /^( {0,3})([-*+])[ \t]+(.*)$/;
const OL_RE = /^( {0,3})(\d{1,9})([.)])[ \t]+(.*)$/;

function appendNodes(parent, nodes) {
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i] != null && nodes[i] !== false) parent.append(nodes[i]);
  }
  return parent;
}

function indentOf(line) {
  let n = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === ' ') n += 1;
    else if (c === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
}

function stripIndent(line, amount) {
  if (amount <= 0) return line;
  let removed = 0;
  let i = 0;
  while (i < line.length && removed < amount) {
    if (line[i] === ' ') {
      removed += 1;
      i += 1;
    } else if (line[i] === '\t') {
      const tab = 4 - (removed % 4);
      removed += tab;
      i += 1;
    } else {
      break;
    }
  }
  return line.slice(i);
}

function parseFenceOpen(line, maxIndent = 3) {
  let p = 0;
  while (p < line.length && p < maxIndent && line[p] === ' ') p += 1;
  if (p >= line.length) return null;
  const ch = line[p];
  if (ch !== '`' && ch !== '~') return null;
  let len = 0;
  while (p + len < line.length && line[p + len] === ch) len += 1;
  if (len < 3) return null;
  if (ch === '`' && line.indexOf('`', p + len) >= 0) return null;
  return { ch, len, indent: p };
}

function isFenceClose(line, ch, len, maxIndent = 3) {
  let p = 0;
  while (p < line.length && p < maxIndent && line[p] === ' ') p += 1;
  let count = 0;
  while (p + count < line.length && line[p + count] === ch) count += 1;
  if (count < len) return false;
  for (let i = p + count; i < line.length; i++) {
    if (line[i] !== ' ' && line[i] !== '\t') return false;
  }
  return true;
}

function parseHeading(line) {
  let p = 0;
  while (p < line.length && p < 3 && line[p] === ' ') p += 1;
  let level = 0;
  while (p + level < line.length && line[p + level] === '#') level += 1;
  if (level < 1 || level > 6) return null;
  let after = p + level;
  if (after >= line.length || (line[after] !== ' ' && line[after] !== '\t')) return null;
  while (after < line.length && (line[after] === ' ' || line[after] === '\t')) after += 1;
  let end = line.length;
  while (end > after && (line[end - 1] === ' ' || line[end - 1] === '\t')) end -= 1;
  let hashEnd = end;
  while (hashEnd > after && line[hashEnd - 1] === '#') hashEnd -= 1;
  if (hashEnd < end && (hashEnd === after || line[hashEnd - 1] === ' ' || line[hashEnd - 1] === '\t')) {
    end = hashEnd;
    while (end > after && (line[end - 1] === ' ' || line[end - 1] === '\t')) end -= 1;
  }
  if (end <= after) return null;
  return { level, text: line.slice(after, end) };
}

function isHorizontalRule(line) {
  let p = 0;
  while (p < line.length && p < 3 && line[p] === ' ') p += 1;
  if (p >= line.length) return false;
  const ch = line[p];
  if (ch !== '-' && ch !== '*' && ch !== '_') return false;
  let count = 0;
  for (let i = p; i < line.length; i++) {
    const c = line[i];
    if (c === ch) count += 1;
    else if (c !== ' ' && c !== '\t') return false;
  }
  return count >= 3;
}

function parseQuote(line) {
  let p = 0;
  while (p < line.length && p < 3 && line[p] === ' ') p += 1;
  if (line[p] !== '>') return null;
  p += 1;
  if (line[p] === ' ') p += 1;
  return line.slice(p);
}

function isTableSepCell(cell, minDashes) {
  const s = cell.trim();
  if (!s) return false;
  let a = 0;
  let b = s.length;
  if (s[a] === ':') a += 1;
  if (b > a && s[b - 1] === ':') b -= 1;
  if (b - a < minDashes) return false;
  for (let i = a; i < b; i++) {
    if (s[i] !== '-') return false;
  }
  return true;
}

function isTableSep(line) {
  const s = line.trim();
  if (!s || !s.includes('-')) return false;
  const outer = s.startsWith('|') && s.endsWith('|') && s.length >= 5;
  const body = (s.startsWith('|') ? s.slice(1) : s);
  const trimmed = body.endsWith('|') ? body.slice(0, -1) : body;
  const parts = trimmed.split('|');
  if (parts.length === 1) return outer && isTableSepCell(parts[0], 3);
  for (let i = 0; i < parts.length; i++) {
    if (!isTableSepCell(parts[i], 2)) return false;
  }
  return true;
}

function syncTableEdges(wrap) {
  if (!wrap?.isConnected) return;
  const max = wrap.scrollWidth - wrap.clientWidth;
  const can = max > 2;
  wrap.toggleAttribute('data-scroll-left', can && wrap.scrollLeft > 2);
  wrap.toggleAttribute('data-scroll-right', can && max - wrap.scrollLeft > 2);
}

function makeTableWrap(table) {
  const wrap = h('div', { class: 'ans-table-wrap', tabindex: '0' }, table);
  wrap.addEventListener('scroll', () => syncTableEdges(wrap), { passive: true });
  return wrap;
}

function isTableStart(lines, i) {
  if (i + 1 >= lines.length) return false;
  const head = lines[i];
  if (!head.includes('|')) return false;
  return isTableSep(lines[i + 1]);
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += s[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseAlign(cell) {
  const s = cell.trim();
  const left = s.startsWith(':');
  const right = s.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  return 'left';
}

function parseOl(line) {
  const m = OL_RE.exec(line);
  if (!m) return null;
  const num = Number.parseInt(m[2], 10);
  return { indent: m[1].length, num, delim: m[3], text: m[4] };
}

function hasFollowingOlItem(lines, i, delim) {
  let j = i + 1;
  while (j < lines.length) {
    const cur = lines[j];
    if (!cur.trim()) {
      let k = j + 1;
      while (k < lines.length && !lines[k].trim()) k += 1;
      if (k >= lines.length) return false;
      const nextOl = parseOl(lines[k]);
      if (nextOl && nextOl.delim === delim && nextOl.num < 1000) return true;
      if (indentOf(lines[k]) >= 2) { j = k; continue; }
      return false;
    }
    const nextOl = parseOl(cur);
    if (nextOl && nextOl.delim === delim && nextOl.num < 1000) return true;
    if (indentOf(cur) >= 2) { j += 1; continue; }
    return false;
  }
  return false;
}

/** Ordered lists never start on a 4-digit year (e.g. "1816. That was..."), and only "1." interrupts a paragraph. */
function isOrderedListStart(lines, i, inParagraph = false) {
  const om = parseOl(lines[i]);
  if (!om || om.num >= 1000) return null;
  if (inParagraph) return om.num === 1 ? om : null;
  if (om.num === 1) return om;
  return hasFollowingOlItem(lines, i, om.delim) ? om : null;
}

/** Render inline Markdown (`code`, ***bold italic***, **bold**, *italic*) as pure DOM nodes. */
function renderInline(text, depth = 0) {
  const str = String(text ?? '');
  if (!str) return [];
  if (depth >= MAX_INLINE_DEPTH) return [document.createTextNode(str)];
  const out = [];
  const re = /`([^`\n]+)`|\*\*\*([^*\n]+)\*\*\*|\*\*([^*\n]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)/g;
  let last = 0;
  let m;
  while ((m = re.exec(str))) {
    if (m.index > last) out.push(document.createTextNode(str.slice(last, m.index)));
    if (m[1] !== undefined) {
      out.push(h('code', { class: 'ans-inline-code' }, m[1]));
    } else if (m[2] !== undefined) {
      const em = appendNodes(h('em'), renderInline(m[2], depth + 1));
      out.push(h('strong', null, em));
    } else if (m[3] !== undefined) {
      out.push(appendNodes(h('strong'), renderInline(m[3], depth + 1)));
    } else if (m[4] !== undefined) {
      out.push(appendNodes(h('em'), renderInline(m[4], depth + 1)));
    }
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push(document.createTextNode(str.slice(last)));
  return out;
}

function renderInlineLines(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) out.push(h('br'));
    const parts = renderInline(lines[i], 0);
    for (let j = 0; j < parts.length; j++) out.push(parts[j]);
  }
  return out;
}

function startsBlock(lines, i, inParagraph = false, depth = 0) {
  const line = lines[i];
  if (!line.trim()) return true;
  if (parseFenceOpen(line)) return true;
  if (parseHeading(line)) return true;
  if (isHorizontalRule(line)) return true;
  if (depth < MAX_BLOCK_DEPTH && parseQuote(line) !== null) return true;
  if (UL_RE.test(line)) return true;
  if (isOrderedListStart(lines, i, inParagraph)) return true;
  if (isTableStart(lines, i)) return true;
  return false;
}

function nextNonBlank(lines, i) {
  let k = i;
  while (k < lines.length && !lines[k].trim()) k += 1;
  return k;
}

function collectListItem(lines, i, baseIndent, firstText, depth) {
  const childIndent = baseIndent + 2;
  const subLines = [];
  let inFence = null;
  let j = i + 1;

  while (j < lines.length) {
    const cur = lines[j];
    if (inFence) {
      subLines.push(cur);
      if (isFenceClose(cur, inFence.ch, inFence.len, 64)) inFence = null;
      j += 1;
      continue;
    }
    if (!cur.trim()) {
      const next = nextNonBlank(lines, j + 1);
      if (next < lines.length && indentOf(lines[next]) >= childIndent) {
        subLines.push('');
        j += 1;
        continue;
      }
      break;
    }
    const ind = indentOf(cur);
    if (ind >= childIndent) {
      const f = parseFenceOpen(cur, 64);
      if (f) inFence = f;
      subLines.push(cur);
      j += 1;
      continue;
    }
    const nextOl = parseOl(cur);
    if ((nextOl && nextOl.num < 1000) || startsBlock(lines, j, true, depth)) break;
    subLines.push(cur);
    j += 1;
  }

  // Determine the minimum indentation among indented sub-lines so 2- or 4-space nested lists and fences dedent cleanly.
  let minInd = Infinity;
  let hasIndented = false;
  for (let k = 0; k < subLines.length; k++) {
    if (!subLines[k].trim()) continue;
    const ind = indentOf(subLines[k]);
    if (ind >= childIndent) {
      hasIndented = true;
      if (ind < minInd) minInd = ind;
    }
  }

  const dedented = hasIndented
    ? subLines.map((l) => (l.trim() && indentOf(l) >= childIndent ? stripIndent(l, minInd) : l))
    : subLines;

  let splitAt = -1;
  if (depth < MAX_BLOCK_DEPTH) {
    for (let k = 0; k < dedented.length; k++) {
      if (!dedented[k].trim() || startsBlock(dedented, k, k === 0, depth + 1)) {
        splitAt = k;
        break;
      }
    }
  }

  const li = h('li');
  if (splitAt < 0) {
    const inlineLines = [firstText.trim()];
    for (let k = 0; k < dedented.length; k++) {
      if (dedented[k].trim()) inlineLines.push(dedented[k].trim());
    }
    appendNodes(li, renderInlineLines(inlineLines));
    return { li, next: j };
  }

  const headLines = [firstText.trim()];
  for (let k = 0; k < splitAt; k++) {
    if (dedented[k].trim()) headLines.push(dedented[k].trim());
  }
  const restLines = dedented.slice(splitAt);
  const restNodes = renderBlocks(restLines, depth + 1);
  if (headLines.some(Boolean)) {
    const hasBlankBeforeRest = !dedented[splitAt].trim();
    if (hasBlankBeforeRest) li.append(appendNodes(h('p'), renderInlineLines(headLines)));
    else appendNodes(li, renderInlineLines(headLines));
  }
  appendNodes(li, restNodes);
  return { li, next: j };
}

function renderBlocks(lines, depth = 0) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fm = parseFenceOpen(line);
    if (fm) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !isFenceClose(lines[i], fm.ch, fm.len)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(h('pre', { class: 'ans-pre' }, h('code', null, codeLines.join('\n'))));
      continue;
    }

    // ATX heading
    const hm = parseHeading(line);
    if (hm) {
      out.push(appendNodes(h('p', { class: 'ans-h', 'data-level': String(hm.level) }), renderInline(hm.text, 0)));
      i += 1;
      continue;
    }

    // Horizontal rule
    if (isHorizontalRule(line)) {
      out.push(h('hr', { class: 'ans-hr' }));
      i += 1;
      continue;
    }

    // Blockquote (bounded depth so thousands of ">" never overflow the stack)
    if (depth < MAX_BLOCK_DEPTH && parseQuote(line) !== null) {
      const qLines = [];
      while (i < lines.length) {
        const q = parseQuote(lines[i]);
        if (q === null) break;
        qLines.push(q);
        i += 1;
      }
      const bq = h('blockquote', { class: 'ans-quote' });
      appendNodes(bq, renderBlocks(qLines, depth + 1));
      out.push(bq);
      continue;
    }

    // Pipe table
    if (isTableStart(lines, i)) {
      const headCells = splitTableRow(lines[i]);
      const aligns = splitTableRow(lines[i + 1]).map(parseAlign);
      const colCount = Math.max(headCells.length, aligns.length);
      i += 2;
      const headTr = h('tr');
      for (let c = 0; c < colCount; c++) {
        const th = h('th', { scope: 'col', style: aligns[c] && aligns[c] !== 'left' ? { textAlign: aligns[c] } : null });
        appendNodes(th, renderInline(headCells[c] || '', 0));
        headTr.append(th);
      }
      const tbody = h('tbody');
      let rowCount = 0;
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim() || !cur.includes('|')) break;
        if (parseFenceOpen(cur) || parseHeading(cur) || parseQuote(cur) !== null || isHorizontalRule(cur)) break;
        const row = splitTableRow(cur);
        const tr = h('tr');
        for (let c = 0; c < colCount; c++) {
          const td = h('td', { style: aligns[c] && aligns[c] !== 'left' ? { textAlign: aligns[c] } : null });
          appendNodes(td, renderInline(row[c] || '', 0));
          tr.append(td);
        }
        tbody.append(tr);
        rowCount += 1;
        i += 1;
      }
      const table = h('table', { class: 'ans-table' }, h('thead', null, headTr));
      if (rowCount > 0) table.append(tbody);
      out.push(makeTableWrap(table));
      continue;
    }

    // Unordered list
    const um0 = UL_RE.exec(line);
    if (um0) {
      const ul = h('ul', { class: 'ans-list' });
      const baseIndent = um0[1].length;
      while (i < lines.length) {
        const um = UL_RE.exec(lines[i]);
        if (!um) break;
        const item = collectListItem(lines, i, baseIndent, um[3], depth);
        ul.append(item.li);
        i = item.next;
        const next = nextNonBlank(lines, i);
        if (next > i && next < lines.length && UL_RE.test(lines[next])) i = next;
      }
      out.push(ul);
      continue;
    }

    // Ordered list
    const om0 = isOrderedListStart(lines, i, false);
    if (om0) {
      const ol = h('ol', { class: 'ans-list', ...(om0.num > 1 ? { start: String(om0.num) } : {}) });
      const baseIndent = om0.indent;
      while (i < lines.length) {
        const om = parseOl(lines[i]);
        if (!om || om.num >= 1000) break;
        const item = collectListItem(lines, i, baseIndent, om.text, depth);
        ol.append(item.li);
        i = item.next;
        const next = nextNonBlank(lines, i);
        const nextOm = next < lines.length ? parseOl(lines[next]) : null;
        if (next > i && nextOm && nextOm.num < 1000) i = next;
      }
      out.push(ol);
      continue;
    }

    // Plain paragraph
    const paraLines = [line.trim()];
    i += 1;
    while (i < lines.length && !startsBlock(lines, i, true, depth)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    out.push(appendNodes(h('p'), renderInlineLines(paraLines)));
  }

  return out;
}

/** Render a Markdown answer string into an array of safe DOM elements (no raw HTML ever parsed). */
export function renderAnswer(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return [];
  return renderBlocks(src.split('\n'), 0);
}

/** Preserves horizontal scroll position (and focus) of tables and code blocks across streaming re-renders. */
export function preserveAnswerScroll(container, fn) {
  if (!container) return fn();
  const tables = [...container.querySelectorAll('.ans-table-wrap')];
  const pres = [...container.querySelectorAll('.ans-pre')];
  const tableScrolls = tables.map((el) => el.scrollLeft);
  const preScrolls = pres.map((el) => el.scrollLeft);
  const ae = document.activeElement;
  const focusedTable = ae ? tables.indexOf(ae) : -1;
  const res = fn();
  const nextTables = container.querySelectorAll('.ans-table-wrap');
  if (tableScrolls.some((x) => x > 0) || focusedTable >= 0) {
    for (let i = 0; i < tableScrolls.length && i < nextTables.length; i++) {
      if (tableScrolls[i] > 0) nextTables[i].scrollLeft = tableScrolls[i];
    }
    if (focusedTable >= 0 && nextTables[focusedTable] && document.activeElement !== nextTables[focusedTable]) {
      nextTables[focusedTable].focus({ preventScroll: true });
    }
  }
  for (let i = 0; i < nextTables.length; i++) syncTableEdges(nextTables[i]);
  if (preScrolls.some((x) => x > 0)) {
    const nextPres = container.querySelectorAll('.ans-pre');
    for (let i = 0; i < preScrolls.length && i < nextPres.length; i++) {
      if (preScrolls[i] > 0) nextPres[i].scrollLeft = preScrolls[i];
    }
  }
  return res;
}

export function syncAnswerTables(root) {
  if (!root) return;
  for (const wrap of root.querySelectorAll('.ans-table-wrap')) syncTableEdges(wrap);
}

/** Renders Markdown safely into container without argument-spread limits and preserves horizontal scroll. */
export function renderAnswerInto(container, text) {
  if (!container) return container;
  return preserveAnswerScroll(container, () => {
    const frag = document.createDocumentFragment();
    appendNodes(frag, renderAnswer(text));
    container.textContent = '';
    container.append(frag);
    return container;
  });
}

/** Quieter, shorter receipt label for what an agent read ("This page · 1 earlier" instead of "knows: this page, 1 earlier question"). */
export function quietKnows(summary) {
  const parts = String(summary || '')
    .split(/,\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s
      .replace(/^(\d+)\s+earlier questions?$/i, '$1 earlier')
      .replace(/^the story so far$/i, 'story so far'));
  if (!parts.length) return '';
  const joined = parts.join(' · ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}
