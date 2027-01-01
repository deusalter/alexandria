// A stretch of a draft as it will stand: its lines, lists, tables, quotations and footnotes, and none of the signs that say so.
import { h } from '../js/dom.js';
import { renderFormattedInline } from '../studio/table-plan.js';
import { DEF, item } from '../studio/inline.js';

const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(?=\S)/, PIPE = /(?<!\\)\|/, RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/, QUOTE = /^(?:>\s?)+/;

/** The number each footnote of a chapter will carry: in the order they are called. */
export function noteNumbers(text) {
  const out = new Map(); for (const m of text.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) if (!out.has(m[1])) out.set(m[1], out.size + 1);
  return out;
}

const cells = (l) => l.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

/** The blocks of a chunk that stands between two blank lines. A block that is a plain paragraph is { p: fragment }. */
export function blocksOf(chunk, numbers) {
  const words = (t) => renderFormattedInline(t.replace(/\\\n/g, '\n'), { open: true, breaks: true, ref: (id) => h('sup', null, String(numbers.get(id) || id)) });
  const lines = chunk.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd()).filter((l) => l.trim()), out = []; let i = 0;
  const table = (k) => PIPE.test(lines[k] || '') && PIPE.test(lines[k + 1] || '') && RULE.test(lines[k + 1] || '');
  const run = (own) => { const from = i++; while (i < lines.length && own(lines[i], i)) i++; return lines.slice(from, i); };
  while (i < lines.length) {
    const l = lines[i], def = DEF.exec(l);
    if (def) { const [first, ...rest] = run((x) => !DEF.test(x) && /^\s/.test(x)); out.push(h('div', { class: 'bring-note' }, h('sup', null, String(numbers.get(def[1]) || def[1])), h('span', null, words([first.slice(def[0].length), ...rest.map((x) => x.trim())].join('\n').trim())))); }
    else if (table(i)) { const top = lines[i]; i += 2; const rows = []; while (i < lines.length && PIPE.test(lines[i]) && !DEF.test(lines[i]) && !QUOTE.test(lines[i])) rows.push(lines[i++]); out.push(h('div', { class: 'bring-table', tabindex: '0' }, h('table', null, h('thead', null, h('tr', null, cells(top).map((c) => h('th', null, words(c))))), h('tbody', null, rows.map((r) => h('tr', null, cells(r).map((c) => h('td', null, words(c))))))))); }
    else if (QUOTE.test(l)) out.push(h('blockquote', null, words(run((x) => QUOTE.test(x)).map((x) => x.replace(QUOTE, '')).join('\n').trim())));
    else if (item(l, false, false)) out.push(...listsOf(run((x) => item(x, false, true) || /^\s/.test(x)), words));
    else { const t = run((x, k) => !(DEF.test(x) || QUOTE.test(x) || item(x, true, false) || table(k))); out.push({ p: words(t.map((x) => x.trim()).join('\n')) }); }
  }
  return out;
}

function listsOf(rows, words) {
  const its = []; for (const x of rows) { const m = ITEM.exec(x); if (m) its.push({ deep: m[1].replace(/\t/g, '    ').length, ordered: m[2] !== undefined, n: m[2] !== undefined ? Number(m[2]) : null, t: x.slice(m[0].length) }); else its.at(-1).t += '\n' + x.trim(); }
  const open = [], tops = [];
  for (const { deep, ordered, n, t } of its) {
    const tag = ordered ? 'ol' : 'ul'; while (open.length && open.at(-1).deep > deep) open.pop(); if (open.length && open.at(-1).deep === deep && open.at(-1).el.localName !== tag) open.pop();
    if (!open.length || open.at(-1).deep < deep) { const el = h(tag, ordered && n !== 1 ? { start: String(n) } : null); if (open.length) open.at(-1).el.lastChild.append(el); else tops.push(el); open.push({ deep, el }); }
    open.at(-1).el.append(h('li', null, words(t)));
  }
  return tops;
}
