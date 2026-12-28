// Two texts of the same chapter, word by word: what was taken out and what was put in, as an editor marks a proof.
// The signs behind italics are not shown; a word that only changed its dress counts as changed.
import { closed, item, LEAD, LI, pieces, UNDER } from './setting.js';
import { pictureIn } from './picture.js';

const MOST = 1200;                                   // more differences than this in one place: the old words, then the new
// The shortest way from one list to another (Myers). Lists of numbers -> [[op, from, to]], op: 0 same, -1 only in a, 1 only in b.
export function walk(a, b) {
  let s = 0, e = 0; const least = Math.min(a.length, b.length); while (s < least && a[s] === b[s]) s++; while (e < least - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const N = a.length - s - e, M = b.length - s - e, out = [], put = (op, x, y) => { const l = out.at(-1); if (l && l[0] === op && l[2] === x) l[2] = y; else if (y > x) out.push([op, x, y]); };
  const middle = [];
  if (!N || !M) { if (N) middle.push([-1, s, s + N]); if (M) middle.push([1, s, s + M]); }
  else {
    const max = Math.min(N + M, MOST), v = new Int32Array(2 * max + 3), trace = []; let found = -1; const o = max + 1;
    for (let d = 0; d <= max && found < 0; d++) {
      trace.push(v.slice(o - d - 1, o + d + 2));
      for (let k = -d; k <= d; k += 2) { let x = k === -d || (k !== d && v[o + k - 1] < v[o + k + 1]) ? v[o + k + 1] : v[o + k - 1] + 1, y = x - k; while (x < N && y < M && a[s + x] === b[s + y]) { x++; y++; } v[o + k] = x; if (x >= N && y >= M) { found = d; break; } }
    }
    if (found < 0) middle.push([-1, s, s + N], [1, s, s + M]);
    else {
      let x = N, y = M; const back = [];
      for (let d = found; d > 0; d--) { const t = trace[d], at = (k) => t[k + d + 1], k = x - y, up = k === -d || (k !== d && at(k - 1) < at(k + 1)), pk = up ? k + 1 : k - 1, px = at(pk), py = px - pk; while (x > px && y > py) { x--; y--; back.push([0, s + x]); } if (up) back.push([1, s + --y]); else back.push([-1, s + --x]); }
      while (x > 0) { x--; back.push([0, s + x]); }
      for (const [op, i] of back.reverse()) { const l = middle.at(-1); if (l && l[0] === op && l[2] === i) l[2]++; else middle.push([op, i, i + 1]); }
    }
  }
  if (s) put(0, 0, s); out.push(...middle); if (e) out.push([0, a.length - e, a.length]); return out;
}

const WORD = /\s+|[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu, DEF = /^\[\^([^\]\s]+)\]:\s*/;
// One line -> its kind, and its words, each with how it is dressed. An item of a list: its sign, and how far in it stands.
function read(line, listed) {
  if (listed) { const li = LI.exec(line + ' ')[0], sign = li.trim(), deep = Math.min(3, li.slice(0, li.search(/\S/)).replace(/\t/g, '  ').length >> 1), dot = !/\d/.test(sign); return [{ kind: 'li', sign: dot ? '•' : sign, deep, key: '\nli' + deep + dot }, ...read(line.slice(li.length)).slice(1)]; }
  const kind = /^\s*(\*\s?\*\s?\*|#)\s*$/.test(line) ? 'break' : LEAD.h.test(line) ? 'h' : LEAD.q.test(line) ? 'q' : DEF.test(line) ? 'def' : 'p', out = [{ kind, key: '\n' + kind }], put = (text, c) => out.push({ text, c, key: c + '\u0001' + text });
  if (kind === 'break') { put('* * *', ''); return out; }
  const picture = pictureIn(line); if (picture) put(picture.name + ' ', 'picture');
  let text = picture ? picture.caption : line; if (kind === 'h' || kind === 'q') text = line.replace(LEAD[kind], ''); if (kind === 'def') { put(DEF.exec(line)[1], 'ref'); text = line.replace(DEF, ''); }
  const dress = new Array(text.length).fill(''), whole = new Map(), gone = new Set();
  for (const p of pieces(text)) {
    if (p.kind === 'note' || p.kind === 'ref' || p.kind === 'cite') whole.set(p.from, p); else if (p.kind === 'esc') gone.add(p.from);
    else if (p.kind === 'link') continue;   // as written: where it leads is part of what changed
    else { for (let i = 0; i < p.a; i++) gone.add(p.from + i); for (let i = 0; i < p.b; i++) gone.add(p.to - 1 - i); for (let i = p.from + p.a; i < p.to - p.b; i++) dress[i] = [...new Set((dress[i] + ' ' + (p.kind === 'both' ? 'em strong' : p.kind)).trim().split(' '))].sort().join(' '); }
  }
  let run = '', c = ''; const shut = () => { for (const w of run.match(WORD) || []) put(w, c); run = ''; };
  for (let i = 0; i < text.length; i++) { const w = whole.get(i); if (w) { shut(); put(w.kind === 'ref' ? w.id : w.text, w.kind); i = w.to - 1; continue; } if (gone.has(i)) continue; if (dress[i] !== c) { shut(); c = dress[i]; } run += text[i]; }
  shut(); return out;
}
const long = (ts) => ts.reduce((n, t) => n + (t.text?.length ?? 1), 0);
// Two changes with only a scrap between them read better as one.
function calm(runs) {
  for (let again = true; again;) {
    again = false; const out = []; let i = 0;
    while (i < runs.length) {
      if (!runs[i].op) { out.push(runs[i++]); continue; }
      let del = [], ins = [], j = i; const take = () => { while (j < runs.length && runs[j].op) { (runs[j].op < 0 ? del : ins).push(...runs[j].ts); j++; } };
      take();
      while (j + 1 < runs.length && !runs[j].op) { const L = long(runs[j].ts); let k = j + 1, d = 0, n = 0; while (k < runs.length && runs[k].op) { if (runs[k].op < 0) d += long(runs[k].ts); else n += long(runs[k].ts); k++; } if (L > Math.max(long(del), long(ins)) || L > Math.max(d, n)) break; del.push(...runs[j].ts); ins.push(...runs[j].ts); j++; take(); again = true; }
      if (del.length) out.push({ op: -1, ts: del }); if (ins.length) out.push({ op: 1, ts: ins }); i = j;
    }
    runs = out;
  }
  return runs;
}
// then, now: the words of a chapter -> [{ kind, op, parts: [{ op, text, c }] }], one for each paragraph. op: 0, -1 gone, 1 new.
// names: they are titles, and "1. Arrival" is no item of a list.
export function compare(then, now, names = false) {
  const LISTED = '\u0002', norm = (t) => { const s = t.replace(/\r\n?/g, '\n'); return names ? s : closed(s); }, full = (t) => { const out = []; let goesOn = false, within = false; for (const l of norm(t).split('\n')) { if (!l.trim()) { goesOn = false; continue; } const li = !names && item(l, goesOn && !within, within); within = li || (within && (goesOn || UNDER.test(l))); goesOn = true; out.push((li ? LISTED : '') + l.trimEnd()); } return out; }, set = (l) => (l[0] === LISTED ? read(l.slice(1), true) : read(l)), A = full(then), B = full(now), ids = new Map(), id = (k) => ids.get(k) ?? (ids.set(k, ids.size), ids.size - 1);
  const rough = walk(A.map(id), B.map(id)), runs = [];
  for (let i = 0; i < rough.length; i++) {
    const [op, x, y] = rough[i]; if (!op) { runs.push({ op: 0, ts: A.slice(x, y).flatMap(set) }); continue; }
    const n = rough[i + 1], both = op < 0 && n?.[0] > 0, a = op < 0 ? A.slice(x, y).flatMap(set) : [], b = both ? B.slice(n[1], n[2]).flatMap(set) : op > 0 ? B.slice(x, y).flatMap(set) : []; if (both) i++;
    runs.push(...calm(walk(a.map((t) => id(t.key)), b.map((t) => id(t.key))).map(([o, p, q]) => ({ op: o, ts: (o > 0 ? b : a).slice(p, q) }))));
  }
  const out = []; let last = null;
  for (const { op, ts } of runs) for (const t of ts) {
    if (t.kind) { last = { kind: t.kind, op, parts: [], ...(t.sign && { sign: t.sign, deep: t.deep }) }; out.push(last); continue; }
    if (!last) { last = { kind: 'p', op, parts: [] }; out.push(last); }
    const p = last.parts.at(-1); if (p && p.op === op && p.c === t.c && !/ref|note|cite/.test(t.c)) p.text += t.text; else last.parts.push({ op, text: t.text, c: t.c });
  }
  return out;
}
export const same = (then, now) => then.replace(/\r\n?/g, '\n') === now.replace(/\r\n?/g, '\n');
