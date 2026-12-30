/* Shared safe Markdown renderer for agent answers (Ask, Explain, Quick Ask).
   Builds DOM nodes directly with text nodes — zero raw HTML is ever parsed or let through. */
import { h } from '../dom.js';

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const HEAD_RE = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const HR_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE_RE = /^ {0,3}> ?(.*)$/;
const UL_RE = /^ {0,3}[-*+]\s+(.*)$/;
const OL_RE = /^ {0,3}(\d{1,9})[.)]\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const TABLE_SEP_ONE_RE = /^\s*\|\s*:?-{3,}:?\s*\|\s*$/;

function isTableStart(lines, i) {
  if (i + 1 >= lines.length) return false;
  const head = lines[i], sep = lines[i + 1];
  if (!head.includes('|')) return false;
  return TABLE_SEP_RE.test(sep) || TABLE_SEP_ONE_RE.test(sep);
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

/** Render inline Markdown (`code`, ***bold italic***, **bold**, *italic*) as pure DOM nodes. */
function renderInline(text) {
  const str = String(text ?? '');
  if (!str) return [];
  const out = [];
  const re = /`([^`\n]+)`|\*\*\*([^*\n]+)\*\*\*|\*\*([^*\n]+)\*\*|(?<!\*)\*([^*\n]+)\*(?!\*)/g;
  let last = 0;
  let m;
  while ((m = re.exec(str))) {
    if (m.index > last) out.push(document.createTextNode(str.slice(last, m.index)));
    if (m[1] !== undefined) {
      out.push(h('code', { class: 'ans-inline-code' }, m[1]));
    } else if (m[2] !== undefined) {
      out.push(h('strong', null, h('em', null, ...renderInline(m[2]))));
    } else if (m[3] !== undefined) {
      out.push(h('strong', null, ...renderInline(m[3])));
    } else if (m[4] !== undefined) {
      out.push(h('em', null, ...renderInline(m[4])));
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
    out.push(...renderInline(lines[i]));
  }
  return out;
}

function startsBlock(lines, i) {
  const line = lines[i];
  if (!line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (HEAD_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (QUOTE_RE.test(line)) return true;
  if (UL_RE.test(line)) return true;
  if (OL_RE.test(line)) return true;
  if (isTableStart(lines, i)) return true;
  return false;
}

/** Render a Markdown answer string into an array of safe DOM elements (no raw HTML ever parsed). */
export function renderAnswer(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return [];
  const lines = src.split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fm = FENCE_RE.exec(line);
    if (fm) {
      const fence = fm[1];
      const closeRe = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(h('pre', { class: 'ans-pre' }, h('code', null, codeLines.join('\n'))));
      continue;
    }

    // ATX heading
    const hm = HEAD_RE.exec(line);
    if (hm) {
      out.push(h('p', { class: 'ans-h', 'data-level': String(hm[1].length) }, ...renderInline(hm[2])));
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      out.push(h('hr', { class: 'ans-hr' }));
      i += 1;
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const qLines = [];
      while (i < lines.length) {
        const qm = QUOTE_RE.exec(lines[i]);
        if (!qm) break;
        qLines.push(qm[1]);
        i += 1;
      }
      const inner = renderAnswer(qLines.join('\n'));
      out.push(h('blockquote', { class: 'ans-quote' }, ...inner));
      continue;
    }

    // Pipe table
    if (isTableStart(lines, i)) {
      const headCells = splitTableRow(lines[i]);
      const aligns = splitTableRow(lines[i + 1]).map(parseAlign);
      const colCount = Math.max(headCells.length, aligns.length);
      i += 2;
      const bodyRows = [];
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim() || !cur.includes('|')) break;
        if (FENCE_RE.test(cur) || HEAD_RE.test(cur) || QUOTE_RE.test(cur) || HR_RE.test(cur)) break;
        bodyRows.push(splitTableRow(cur));
        i += 1;
      }
      const ths = Array.from({ length: colCount }, (_, c) =>
        h('th', { scope: 'col', style: aligns[c] && aligns[c] !== 'left' ? { textAlign: aligns[c] } : null }, ...renderInline(headCells[c] || '')),
      );
      const trs = bodyRows.map((row) =>
        h('tr', null, ...Array.from({ length: colCount }, (_, c) =>
          h('td', { style: aligns[c] && aligns[c] !== 'left' ? { textAlign: aligns[c] } : null }, ...renderInline(row[c] || '')),
        )),
      );
      out.push(
        h('div', { class: 'ans-table-wrap', tabindex: '0' },
          h('table', { class: 'ans-table' },
            h('thead', null, h('tr', null, ...ths)),
            trs.length ? h('tbody', null, ...trs) : null,
          ),
        ),
      );
      continue;
    }

    // Unordered list
    if (UL_RE.test(line)) {
      const items = [];
      while (i < lines.length) {
        const um = UL_RE.exec(lines[i]);
        if (!um) break;
        const itemLines = [um[1].trim()];
        i += 1;
        while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
          itemLines.push(lines[i].trim());
          i += 1;
        }
        items.push(h('li', null, ...renderInlineLines(itemLines)));
      }
      out.push(h('ul', { class: 'ans-list' }, ...items));
      continue;
    }

    // Ordered list
    const om0 = OL_RE.exec(line);
    if (om0) {
      const startNum = Number.parseInt(om0[1], 10);
      const items = [];
      while (i < lines.length) {
        const om = OL_RE.exec(lines[i]);
        if (!om) break;
        const itemLines = [om[2].trim()];
        i += 1;
        while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
          itemLines.push(lines[i].trim());
          i += 1;
        }
        items.push(h('li', null, ...renderInlineLines(itemLines)));
      }
      out.push(h('ol', { class: 'ans-list', ...(startNum > 1 ? { start: String(startNum) } : {}) }, ...items));
      continue;
    }

    // Plain paragraph
    const paraLines = [line.trim()];
    i += 1;
    while (i < lines.length && !startsBlock(lines, i)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    out.push(h('p', null, ...renderInlineLines(paraLines)));
  }

  return out;
}
