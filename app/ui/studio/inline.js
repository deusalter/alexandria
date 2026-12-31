// Pure inline prose parser and line classifiers for the Studio (no CodeMirror or DOM dependencies).
import { captioned, pictureIn } from './picture.js';

// ---- what each line is ----
export const DEF = /^\[\^([^\]\s]+)\]:(\s|$)/, LI = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+/;
// As print reads them: a number inside a paragraph begins no list unless it is 1, a row of dashes is a break, and only under another item may one stand further in.
export const item = (t, goesOn, within) => { const m = LI.exec(t); return !!m && (!!m[1] || !goesOn || m[2] === '1') && (within || !/^\s{4}/.test(t)) && !/^\s*(?:[-*]\s*){3,}$/.test(t); };
export const UNDER = /^(?: {2,4}|\t)\S/;                  // a line that goes on with the item above it
// "> [!note] Before revising" begins a callout, which goes on as long as the quotation does.
export const CALL = /^>[ \t]?\[!([\w-]+)\][+-]?[ \t]*/;
export const LEAD = { h: /^#{1,3}\s+/, q: /^(?:>\s?)+/, li: LI };

// ---- what stands inside a line ----
// em, strong, both, u, mark, strike, link: { from, to, a, b } with the signs a long before and b after; note, ref, cite: whole pieces.
// Emphasis opened at the start of a paragraph (*, **, ***, _) and not closed runs to the end of that paragraph (b = 0, open = true).
const TAG_KIND = { u: 'u', mark: 'mark', i: 'em', em: 'em', b: 'strong', strong: 'strong', s: 'strike', span: 'sc' };
const OPEN_TAG = /^<(u|mark|i|em|b|strong|s)(?:\s[^<>\n]*)?>/i, OPEN_SC = /^<span\s+[^<>\n]*\bclass=(?:"[^"]*\b(?:smallcaps|small-caps|sc)\b[^"]*"|'[^']*\b(?:smallcaps|small-caps|sc)\b[^']*')[^<>\n]*>/i, CLOSE_TAG = /^<\/(u|mark|i|em|b|strong|s|span)\s*>/i;
const NOTE_RE = /^<!--[\s\S]*?-->/, WIKI_RE = /^\[\[[^\[\]\n]+\]\]/, MD_LINK_RE = /^\[(?!\^)(?<words>[^\[\]\n]+)\]\((?<url>(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/, REF_RE = /^\[\^[^\]\s]+\]/, CITE_RE = /^\[(?:[^\[\]]*?\s)?-?@[^\[\]]+\]/, ESC_RE = /^\\[*_\\[\]<>#=~]/;
const PUNCT = /[\p{P}\p{S}]/u, FMT = new Set(['em', 'strong', 'both', 'u', 'mark', 'strike', 'sc']);
export const HAS_SIGN = /[*_=~<]/;
const CACHE_LIMIT = 512, parsedCache = new Map();
let scanCount = 0;
export const _scanStats = () => ({ scans: scanCount, cached: parsedCache.size });

function flank(prev, next) {
  const ps = !prev || /\s/.test(prev), ns = !next || /\s/.test(next), pp = !ps && PUNCT.test(prev), np = !ns && PUNCT.test(next);
  return { left: !ns && (!np || ps || pp), right: !ps && (!pp || ns || np), pp, np };
}

// Of [[target|words]] the words are read, of [[Folder/Note]] the name, of [words](address) the words. a and b: what stands
// before and after them. Nothing to read between them is no link: it stays as written.
function linked(g) {
  if (g.md) return g.words.trim() ? { a: 1, b: g.md.length - 1 - g.words.length, target: g.url } : null;
  const inner = g.wiki.slice(2, -2), bar = inner.indexOf('|');
  if (bar >= 0) return inner.slice(0, bar).trim() && inner.slice(bar + 1).trim() ? { a: bar + 3, b: 2, target: inner.slice(0, bar).replace(/\\$/, '') } : null;
  const folder = inner.split('#')[0].lastIndexOf('/') + 1, block = /#\^[\w-]+$/.exec(inner)?.[0].length || 0, a = inner[0] === '#' ? (inner[1] === '^' ? 2 : 1) : folder, b = block && block < inner.length ? block : 0;
  return inner.slice(a, inner.length - b).trim() ? { a: 2 + a, b: 2 + b, target: inner } : null;
}

function scanInline(text, open) {
  scanCount++;
  const len = text.length, raw = [], stack = [];
  let i = 0, prevEsc = false;
  while (i < len) {
    const ch = text[i];
    if (ch === '\\') {
      const m = ESC_RE.exec(text.slice(i));
      if (m) { raw.push({ kind: 'esc', from: i, to: i + 2 }); i += 2; prevEsc = true; continue; }
      i++; prevEsc = false; continue;
    }
    if (ch === '<') {
      if (text.startsWith('<!--', i)) {
        const m = NOTE_RE.exec(text.slice(i));
        if (m) { raw.push({ kind: 'note', from: i, to: i + m[0].length, text: m[0].slice(4, -3).trim() }); i += m[0].length; prevEsc = false; continue; }
      }
      if (text[i + 1] === '/') {
        const m = CLOSE_TAG.exec(text.slice(i));
        if (m) {
          const tag = m[1].toLowerCase(), cl = m[0].length;
          let k = stack.length - 1;
          while (k >= 0 && !(stack[k].type === 'tag' && stack[k].tag === tag)) k--;
          if (k >= 0) {
            const f = stack[k];
            if (i > f.pos + f.len) raw.push({ kind: f.kind, from: f.pos, to: i + cl, a: f.len, b: cl });
            stack.length = k; i += cl; prevEsc = false; continue;
          }
        }
      } else {
        const sub = text.slice(i), m = OPEN_TAG.exec(sub) || OPEN_SC.exec(sub);
        if (m) {
          const tag = m[1] ? m[1].toLowerCase() : 'span';
          stack.push({ type: 'tag', tag, kind: TAG_KIND[tag], pos: i, len: m[0].length });
          i += m[0].length; prevEsc = false; continue;
        }
      }
      i++; prevEsc = false; continue;
    }
    if (ch === '[') {
      const bang = i > 0 && text[i - 1] === '!' && !prevEsc, sub = text.slice(i);
      let m;
      if (!bang && (m = WIKI_RE.exec(sub))) {
        const l = linked({ wiki: m[0] });
        if (l) { raw.push({ kind: 'link', from: i, to: i + m[0].length, a: l.a, b: l.b, target: l.target }); pieces(m[0].slice(l.a, -l.b), i + l.a, raw); i += m[0].length; prevEsc = false; continue; }
      }
      if (!bang && (m = MD_LINK_RE.exec(sub))) {
        const l = linked({ md: m[0], words: m.groups.words, url: m.groups.url });
        if (l) { raw.push({ kind: 'link', from: i, to: i + m[0].length, a: l.a, b: l.b, target: l.target }); pieces(m[0].slice(l.a, -l.b), i + l.a, raw); i += m[0].length; prevEsc = false; continue; }
      }
      if ((m = REF_RE.exec(sub))) { raw.push({ kind: 'ref', from: i, to: i + m[0].length, id: m[0].slice(2, -1) }); i += m[0].length; prevEsc = false; continue; }
      if ((m = CITE_RE.exec(sub))) { raw.push({ kind: 'cite', from: i, to: i + m[0].length, text: m[0] }); i += m[0].length; prevEsc = false; continue; }
      i++; prevEsc = false; continue;
    }
    if ((ch === '=' || ch === '~') && text[i + 1] === ch) {
      let n = 2; while (i + n < len && text[i + n] === ch) n++;
      if (n !== 2) { i += n; prevEsc = false; continue; }
      const { left, right } = flank(i > 0 ? text[i - 1] : '', i + 2 < len ? text[i + 2] : ''), type = ch === '=' ? 'eq' : 'tilde';
      let matched = false;
      if (right) {
        let k = stack.length - 1;
        while (k >= 0 && stack[k].type !== type) k--;
        if (k >= 0 && i > stack[k].pos + 2) {
          raw.push({ kind: ch === '=' ? 'mark' : 'strike', from: stack[k].pos, to: i + 2, a: 2, b: 2 });
          stack.length = k; matched = true;
        }
      }
      if (!matched && left) stack.push({ type, pos: i, len: 2 });
      i += 2; prevEsc = false; continue;
    }
    if (ch === '_') {
      let n = 1; while (i + n < len && text[i + n] === '_') n++;
      if (n !== 1) { i += n; prevEsc = false; continue; }
      const { left, right, pp, np } = flank(i > 0 ? text[i - 1] : '', i + 1 < len ? text[i + 1] : '');
      const canOpen = left && (!right || pp), canClose = right && (!left || np);
      let matched = false;
      if (canClose) {
        let k = stack.length - 1;
        while (k >= 0 && stack[k].type !== 'under') k--;
        if (k >= 0 && i > stack[k].pos + 1) {
          raw.push({ kind: 'em', from: stack[k].pos, to: i + 1, a: 1, b: 1 });
          stack.length = k; matched = true;
        }
      }
      if (!matched && canOpen) stack.push({ type: 'under', pos: i, len: 1 });
      i += 1; prevEsc = false; continue;
    }
    if (ch === '*') {
      let n = 1; while (i + n < len && text[i + n] === '*') n++;
      if (n > 3) { i += n; prevEsc = false; continue; }
      const prev = i > 0 ? text[i - 1] : '', next = i + n < len ? text[i + n] : '';
      if (/\d/.test(prev) && /\d/.test(next)) { i += n; prevEsc = false; continue; }
      const { left: canOpen, right: canClose } = flank(prev, next);
      let rem = n, closePos = i;
      if (canClose) {
        while (rem > 0) {
          let k = -1, any = -1;
          for (let j = stack.length - 1; j >= 0; j--) {
            const f = stack[j];
            if (f.type !== 'star' || closePos <= f.pos + f.len) continue;
            if (any < 0) any = j;
            if (f.len === rem || (rem === 3 && f.len < 3) || f.len === 3) { k = j; break; }
          }
          if (k < 0) k = any;
          if (k < 0) break;
          const f = stack[k], u = Math.min(rem, f.len);
          const openAt = f.pos + f.len - u;
          raw.push({ kind: u === 1 ? 'em' : u === 2 ? 'strong' : 'both', from: openAt, to: closePos + u, a: u, b: u });
          if (f.len === u) stack.length = k; else { f.len -= u; stack.length = k + 1; }
          rem -= u; closePos += u;
        }
      }
      if (rem > 0 && canOpen) stack.push({ type: 'star', pos: closePos, len: rem });
      i += n; prevEsc = false; continue;
    }
    i++; prevEsc = false;
  }
  if (open && stack.length) {
    const f = stack[0];
    if (f.pos === 0 && (f.type === 'star' || f.type === 'under') && len > f.len && /\S/.test(text.slice(f.len))) {
      raw.push({ kind: f.len === 1 ? 'em' : f.len === 2 ? 'strong' : 'both', from: 0, to: len, a: f.len, b: 0, open: true });
    }
  }
  raw.sort((a, b) => a.from - b.from || b.to - a.to);
  return raw;
}

function cachedPieces(text, open) {
  const key = (open ? '1' : '0') + text;
  const hit = parsedCache.get(key);
  if (hit) { parsedCache.delete(key); parsedCache.set(key, hit); return hit; }
  const res = scanInline(text, open);
  parsedCache.set(key, res);
  if (parsedCache.size > CACHE_LIMIT) parsedCache.delete(parsedCache.keys().next().value);
  return res;
}

export function pieces(text, base = 0, out = [], { open = false } = {}) {
  if (!text || !/[*_=~<\[\\]/.test(text)) return out;
  const list = cachedPieces(text, open);
  for (const p of list) out.push(base ? { ...p, from: p.from + base, to: p.to + base } : { ...p });
  return out;
}

// Formatting that goes on over the end of a line, as in verse: what of it stands in each line, [{ i, kind, from, to, a, b, whole }]
// counted in that line, with the signs only where it begins and ends; null when none does. rows: the lines of one paragraph.
export function across(rows) {
  if (rows.length < 2 || !rows.some((r) => HAS_SIGN.test(r))) return null;
  const at = []; let n = 0; for (const r of rows) { at.push(n); n += r.length + 1; }
  const out = []; let over = false;
  for (const p of pieces(rows.join('\n'), 0, [], { open: true })) {
    const first = at.findLastIndex((x) => x <= p.from), last = at.findLastIndex((x) => x < p.to);
    if (first === last) { out.push({ ...p, i: first, from: p.from - at[first], to: p.to - at[first] }); continue; }
    if (!FMT.has(p.kind)) continue; over = true;
    for (let i = first; i <= last; i++) {
      const from = i === first ? p.from - at[i] : 0, to = i === last ? p.to - at[i] : rows[i].length, a = i === first ? p.a : 0, b = i === last ? p.b : 0;
      if (to > from) out.push({ i, kind: p.kind, from, to, a, b, ...(p.open && { open: true }), whole: [p.from, p.to] });
    }
  }
  return over ? out : null;
}

// The same words with multi-line or unclosed paragraph-opening formatting closed at the end of each line and begun again in the next, for those who read line by line.
const LEADS = /^(?:\s*>\s?)*(?:#{1,3}\s+|\s*(?:[-*+]|\d{1,9}[.)])\s+|\s+)?/;
const WRAP = { em: ['*', '*'], strong: ['**', '**'], both: ['***', '***'], u: ['<u>', '</u>'], mark: ['==', '=='], strike: ['~~', '~~'], sc: ['<span class="smallcaps">', '</span>'] };
export const closed = (text) => text.replace(/[^\n]*\S[^\n]*(?:\n[^\n]*\S[^\n]*)*/g, (whole) => {
  const ls = whole.split('\n'), leads = ls.map((l) => LEADS.exec(l)[0]), rows = ls.map((l, i) => l.slice(leads[i].length));
  if (ls.length === 1) {
    if (!HAS_SIGN.test(rows[0]) || /^#{1,3}\s/.test(ls[0]) || DEF.test(ls[0]) || pictureIn(ls[0])) return whole;
    const p = pieces(rows[0], 0, [], { open: true }).find((x) => x.open);
    if (!p) return whole;
    let end = rows[0].length; while (end > p.a && /\s/.test(rows[0][end - 1])) end--;
    return leads[0] + rows[0].slice(0, end) + WRAP[p.kind][1] + rows[0].slice(end);
  }
  const all = across(rows)?.filter((p) => p.whole); if (!all) return whole;
  const opens = rows.map(() => new Map()), closes = rows.map(() => new Map());
  const add = (map, k, v) => { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); };
  for (const p of all) {
    const [o, c] = WRAP[p.kind], r = rows[p.i];
    let from = p.from, to = p.to;
    if (!p.a) while (from < to - p.b && /\s/.test(r[from])) from++;
    if (!p.b) while (to > from + p.a && /\s/.test(r[to - 1])) to--;
    if (to <= from) continue;
    if (!p.a) add(opens[p.i], from, o);
    if (!p.b) add(closes[p.i], to, c);
  }
  return rows.map((r, i) => {
    const spots = [...new Set([...opens[i].keys(), ...closes[i].keys()])].sort((a, b) => b - a);
    let s = r;
    for (const k of spots) {
      const ins = (closes[i].get(k)?.toReversed().join('') || '') + (opens[i].get(k)?.join('') || '');
      s = s.slice(0, k) + ins + s.slice(k);
    }
    return leads[i] + s;
  }).join('\n');
});

// What the properties of a chapter say that is worth a line: "revised · Ilse Varnham".
const WORTH = ['status', 'pov', 'point of view', 'point-of-view', 'location', 'place', 'setting', 'date', 'when', 'summary', 'synopsis'];
export function summaryOf(text) {
  const found = new Map(); let key = null;
  const bare = (v) => v.trim().replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\[\[(?:[^\[\]|]*\|)?([^\[\]|]+)\]\]/g, (m, w) => w.slice(w.split('#')[0].lastIndexOf('/') + 1)).trim();
  const take = (v) => { const t = bare(v); if (t && !/^[|>~]|^null$/.test(t)) found.set(key, [...(found.get(key) || []), t]); };
  for (const line of text.split('\n')) {
    const m = /^([A-Za-z_][\w -]{0,40}):(.*)$/.exec(line), item = /^\s*- (.*)$/.exec(line);
    if (m) { key = m[1].trim().toLowerCase(); const v = m[2].trim(); if (/^\[(?!\[)[\s\S]*\]$/.test(v)) v.slice(1, -1).split(',').forEach(take); else take(v); } else if (item && key) take(item[1]);
  }
  const all = WORTH.flatMap((k) => found.has(k) ? [found.get(k).join(', ')] : []).join(' · ');
  return all.length > 90 ? all.slice(0, 89).trimEnd() + '…' : all;
}

// What of a line the page does not show, as [from, to]: the signs of italics, of a quotation, a heading, a dash, the stroke
// before a sign that is meant, notes and the numbers of footnotes. name: it is a chapter's, so nothing in front is a sign.
export function unseen(text, name) {
  const lead = name ? '' : (DEF.exec(text) || Object.values(LEAD).map((re) => re.exec(text)).find(Boolean))?.[0] || '', off = [[0, LI.exec(text)?.[2] ? 0 : lead.length]];
  for (const p of pieces(text.slice(lead.length), lead.length, [], { open: !name && !/^#{1,3}\s/.test(text) && !DEF.test(text) })) {
    if (p.kind === 'esc') off.push([p.from, p.from + 1]);
    else if (p.a || p.b) { if (p.a) off.push([p.from, p.from + p.a]); if (p.b) off.push([p.to - p.b, p.to]); }
    else if (p.kind !== 'cite') off.push([p.from, p.to]);
  }
  return off.sort((x, y) => x[0] - y[0]);
}

export function shown(text, off = unseen(text), from = 0, to = text.length) {
  let out = '', at = from; for (const [a, b] of off) { if (a > at) out += text.slice(at, Math.min(a, to)); at = Math.max(at, b); if (at >= to) return out; }
  return out + text.slice(at, to);
}

export const shownName = (title) => shown(title, unseen(title, true)).trim();

// The words of a text without any of its signs: of a picture its caption, of a table its cells, of a link what it is called by.
// The words of a footnote stand in the margin, and name nothing.
const RULED = /^\s*\|?\s*:?-{3,}[\s|:-]*$/;
export const unnoted = (t) => t.replace(/^\[\^[^\]\s]+\]:.*(?:\n(?:[ \t]*\n)*(?: {4}|\t).*)*/gm, '');
export const spoken = (text) => closed(unnoted(captioned(text.replace(/<!--[\s\S]*?(?:-->|$)/g, '')))).split('\n').map((l, i, all) => {
  l = l.replace(CALL, ''); if (RULED.test(l)) return ''; const row = /^\s*\|/.test(l) || (l.includes('|') && all.some((x, k) => x.includes('|') && RULED.test(x) && (k === i + 1 || (k < i && all.slice(k, i).every((y) => y.includes('|')))))), t = l.replace(/^\s*(?:(?:#{1,3}|[-*+])\s+|>\s?)+/, ''), cited = pieces(t, 0).filter((p) => p.kind === 'cite').map((p) => [p.from, p.to]);
  const out = shown(t, [...unseen(t, true), ...cited].sort((x, y) => x[0] - y[0])).replace(/!?\[([^\]]*)\]\([^()\s]*\)/g, '$1'); return row ? out.replace(/\|/g, ' ') : out;
}).join(' ').replace(/\s+/g, ' ').trim();
