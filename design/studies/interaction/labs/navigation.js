// D. Navigation — five ways to move through the whole archive without a sidebar or a tab.
// One graph of places (the house, its rooms, books, chapters, paragraphs, manuscripts, memories,
// discoveries) and five move-sets over it. Every model gets the same three tasks, a live counter,
// and an optimal planner (shortest key sequence over that model's own moves) that can demonstrate.
import { A, SPEED, esc, md, fmt, h, $, $$, lab, WHO, sigil } from '../lab.js';

/* ------------------------------------------------------------------ the place graph */
const P = new Map();
const ORDER = [];
const words = (s, n) => { const w = String(s || '').split(/\s+/); return w.length > n ? w.slice(0, n).join(' ') + '…' : String(s || ''); };
const plain = (s) => String(s || '').replace(/\*/g, '');
function add(p, parent) {
  p.parent = parent ? parent.id : null; p.kids = []; p.depth = parent ? parent.depth + 1 : 0;
  p.body = Array.isArray(p.body) ? p.body : p.body ? [p.body] : [];
  if (parent) parent.kids.push(p.id);
  P.set(p.id, p); return p;
}
const root = add({ id: 'alx', kind: 'house', voice: 'none', title: 'Alexandria', sub: 'Ines Varley’s library and archive, as of ' + fmt(A.meta.today) });
const rooms = {
  shelves: add({ id: 'room:shelves', kind: 'room', voice: 'none', title: 'The shelves', sub: 'eighty-nine books, in the order she brought them home' }, root),
  ms: add({ id: 'room:ms', kind: 'room', voice: 'none', title: 'The manuscripts', sub: 'three works in progress' }, root),
  memory: add({ id: 'room:memory', kind: 'room', voice: 'none', title: 'Her memory', sub: 'ninety-three entries, 2011–2026, by year' }, root),
  disc: add({ id: 'room:disc', kind: 'room', voice: 'none', title: 'The discoveries', sub: 'thirty connections the agents have found, newest first' }, root),
};
[...A.works].sort((a, b) => String(a.acquired || '9').localeCompare(String(b.acquired || '9'))).forEach((w) => {
  const wp = add({ id: w.id, kind: 'book', voice: 'book', title: w.short || w.title, sub: `${w.author}, ${w.yearLabel}${w.translator ? ', tr. ' + w.translator : ''}`, body: w.note || '', date: w.acquired }, rooms.shelves);
  (w.anchorTexts || []).forEach((tid) => {
    const T = A.get(tid);
    const tp = add({ id: T.id, kind: 'text', voice: 'book', title: T.title, sub: `${wp.title} · ${T.label}`, body: T.blocks[0].text }, wp);
    T.blocks.forEach((b) => add({ id: b.id, kind: 'para', voice: 'book', n: b.n, title: '¶' + b.n, head: words(b.text, 7), sub: `${wp.title} · ${T.short || T.label}`, body: b.text }, tp));
    (T.footnotes || []).forEach((f) => { const lb = A.label(f.id).split(' · ').pop(); add({ id: f.id, kind: 'note', voice: 'book', title: lb, head: words(f.paragraphs[0], 7), sub: `${wp.title} · ${T.short || T.label}`, body: f.paragraphs }, tp); });
  });
  (w.passages || []).forEach((pid) => { const p = A.get(pid); if (p) add({ id: p.id, kind: 'passage', voice: 'book', title: p.loc || 'passage ' + p.n, head: words(p.text, 7), sub: wp.title, body: String(p.text).split(/\n/).join(' / ') }, wp); });
});
A.manuscripts.forEach((m) => {
  const mp = add({ id: m.id, kind: 'manuscript', voice: 'human', title: m.title, sub: `${m.kind}, ${m.status}`, body: m.premise || m.synopsis || '' }, rooms.ms);
  m.chapters.forEach((c0) => { const c = A.get(c0.id) || c0; add({ id: c.id, kind: 'chapter', voice: 'human', n: c.n, title: `${c.n}. ${c.title}`, sub: `${m.title} · ${c.status || ''}`, body: c.text && c.text.length ? c.text : [c.summary, c.opening].filter(Boolean), date: c.lastEdited }, mp); });
});
const years = new Map();
[...A.memories].sort((a, b) => a.date.localeCompare(b.date)).forEach((m) => {
  const y = m.date.slice(0, 4);
  if (!years.has(y)) years.set(y, add({ id: 'yr:' + y, kind: 'year', voice: 'none', title: y, sub: 'her memory, ' + y }, rooms.memory));
  add({ id: m.id, kind: 'memory', voice: 'human', title: m.title, sub: `${m.kind.replace(/-/g, ' ')}, ${fmt(m.date)}`, body: m.text, date: m.date }, years.get(y));
});
[...A.discoveries].sort((a, b) => b.date.localeCompare(a.date)).forEach((d) => add({ id: d.id, kind: 'discovery', voice: d.agent, title: d.title, sub: `${WHO[d.agent].short}, ${fmt(d.date)} · ${d.status}`, body: [d.thesis], date: d.date }, rooms.disc));
years.forEach((y) => { y.sub = `her memory, ${y.title} · ${y.kids.length} ${y.kids.length === 1 ? 'entry' : 'entries'}`; });

(function flatten(id) { const p = P.get(id); p.ix = ORDER.length; ORDER.push(p); p.kids.forEach(flatten); })('alx');
for (const p of ORDER) {
  p.ltitle = plain(p.title).toLowerCase();
  p.lhead = plain(p.head || p.title).toLowerCase();
  p.lsub = plain(p.sub).toLowerCase();
  p.lsearch = (plain(p.title) + ' — ' + plain(p.body.join(' '))).toLowerCase().slice(0, 1600);
}
const path = (id) => { const out = []; for (let p = P.get(id); p; p = P.get(p.parent)) out.unshift(p); return out; };
const sibs = (id) => { const p = P.get(id); return p.parent ? P.get(p.parent).kids : [id]; };
const KIND_ORDER = { discovery: 0, memory: 1, para: 2, note: 3, chapter: 4, passage: 5, text: 6, book: 7, manuscript: 8 };
const LINKS = new Map();
function resolveRef(ref) {
  if (P.has(ref)) return ref;
  const e = A.entry(ref); if (!e) return null;
  const x = e.item;
  for (const r of [x.target, x.anchor && x.anchor.ref, x.textId]) if (r && P.has(r)) return r;
  return null;
}
function linksOf(id) {
  if (LINKS.has(id)) return LINKS.get(id);
  const me = P.get(id), out = new Map();
  const consider = (ref, rel) => {
    const r = resolveRef(ref);
    if (!r || r === id || out.has(r)) return;
    if (r === me.parent || me.kids.includes(r)) return;
    out.set(r, rel);
  };
  if (!/^(alx|room:|yr:)/.test(id)) {
    A.refsFrom(id).forEach((r) => { if (!['motif', 'with', 'text', 'work', 'host', 'footnote'].includes(r.rel)) consider(r.to, r.rel); });
    A.backlinks(id).forEach((b) => consider(b.from, b.rel));
  }
  const list = [...out.keys()].sort((a, b) => {
    const pa = P.get(a), pb = P.get(b);
    return (KIND_ORDER[pa.kind] ?? 9) - (KIND_ORDER[pb.kind] ?? 9) || String(pb.date || '').localeCompare(String(pa.date || '')) || pa.ix - pb.ix;
  }).slice(0, 9);
  LINKS.set(id, list); return list;
}

/* ------------------------------------------------------------------ rendering a place */
const KIND_LABEL = { house: 'the house', room: 'a room', book: 'a book', text: 'a reading text', para: 'a paragraph', note: 'a footnote', passage: 'a passage', manuscript: 'a manuscript', chapter: 'a chapter of hers', year: 'a year', memory: 'a memory', discovery: 'a discovery' };
function voiceMark(p) { return p.voice && p.voice !== 'none' && p.voice !== 'book' ? sigil(p.voice) + ' ' : ''; }
function runningHead(id) { return path(id).slice(0, -1).map((p) => esc(p.title)).join(' <span class="sep">·</span> '); }
function bodyHTML(p, max = 120, hit = null) {
  if (['house', 'room', 'year', 'book', 'manuscript', 'text'].includes(p.kind) && p.kids.length) {
    const lead = p.body.length ? `<p class="pg-body">${md(words(p.body[0], 50))}</p>` : '';
    const shown = p.kids.slice(0, 9).map((k) => P.get(k));
    return `${lead}<ol class="pg-kids">${shown.map((k, i) => `<li><span class="kn fig">${i + 1}</span> ${voiceMark(k)}${esc(k.title)}${k.head && k.head !== k.title ? ` <span class="faint">${esc(k.head)}</span>` : ''}</li>`).join('')}${p.kids.length > 9 ? `<li class="faint more">and ${p.kids.length - 9} more</li>` : ''}</ol>`;
  }
  let out = '', budget = max;
  const paras = p.body.map(plain);
  if (hit) {
    // show the paragraph with the hit, centred on it, the match marked
    const all = (plain(p.title) + ' — ' + paras.join(' ¶ ')).toLowerCase();
    const at = all.indexOf(hit);
    const joined = plain(p.title) + ' — ' + paras.join(' ¶ ');
    if (at >= 0) {
      const s = Math.max(0, joined.lastIndexOf(' ', Math.max(0, at - 260)));
      const e = Math.min(joined.length, at + hit.length + 420);
      const seg = joined.slice(s, e);
      const k = at - s;
      return `<p class="pg-body">${s > 0 ? '… ' : ''}${esc(seg.slice(0, k))}<mark>${esc(seg.slice(k, k + hit.length))}</mark>${esc(seg.slice(k + hit.length))}${e < joined.length ? ' …' : ''}</p>`;
    }
  }
  for (const para of paras) {
    if (budget <= 0) break;
    const w = para.split(/\s+/);
    out += `<p class="pg-body">${esc(w.slice(0, budget).join(' '))}${w.length > budget ? ' …' : ''}</p>`;
    budget -= w.length;
  }
  return out;
}
function pageHTML(id, { max = 120, hit = null, head = true } = {}) {
  const p = P.get(id);
  return `<article class="pg pg-${p.kind}" data-id="${esc(id)}">
    ${head ? `<div class="pg-run">${runningHead(id) || '&nbsp;'}</div>` : ''}
    <h2 class="pg-title">${voiceMark(p)}${esc(p.title)}${p.head && p.kind !== 'passage' ? ` <span class="pg-head">${esc(p.head)}</span>` : ''}</h2>
    <div class="pg-sub"><span class="sc">${esc(KIND_LABEL[p.kind] || p.kind)}</span> · ${esc(p.sub || '')}</div>
    ${bodyHTML(p, max, hit)}
  </article>`;
}
const shortTitle = (p, n = 30) => { const t = p.kind === 'para' || p.kind === 'note' ? `${p.sub.split(' · ').pop()} ${p.title}` : p.title; return t.length > n ? t.slice(0, n - 1) + '…' : t; };

/* ------------------------------------------------------------------ tasks, counting, planning */
const TASKS = [
  { id: 'T1', from: 'alx', to: 't-moby-dick-42:26', ask: 'From the front door to ¶26 of “The Whiteness of the Whale”, the dumb blankness.', cues: ['a dumb blankness, full of meaning', 'the whiteness of the whale', 'is it that by its indefiniteness'] },
  { id: 'T2', from: 'ms-unlit/07', to: 'h-2019-03-17', ask: 'From chapter 7 of The Unlit Coast, Garrow’s blank sheet, to the snow-blind entry she dictated in March 2019.', cues: ['snow-blind (dictated)', 'flannel', 'it did not feel empty'] },
  { id: 'T3', from: 'h-2019-03-17', to: 'd-28', ask: 'From the snow-blind entry to yesterday’s new discovery, “No bottom”.', cues: ['no bottom', 'how much line we had'] },
];
const KLM = { K: 0.28, M: 1.35 }; // Card, Moran & Newell: keystroke (average typist), mental preparation
function klm(plan) {
  // one M per chunk: a run of the same key, a typed word, a number
  let chunks = 0, prev = null;
  for (const k of plan) { const cls = k.length === 1 && /[a-z0-9 ]/i.test(k) ? 'type' : k; if (cls !== prev || cls === 'Enter') chunks++; prev = cls; }
  return plan.length * KLM.K + chunks * KLM.M;
}
/** cheapest key sequence over a move function: moves(id) -> [{keys:[...], to}] */
function cheapest(from, to, moves) {
  const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
  const q = [from];
  while (q.length) {
    let bi = 0; for (let i = 1; i < q.length; i++) if (dist.get(q[i]) < dist.get(q[bi])) bi = i;
    const u = q.splice(bi, 1)[0];
    if (done.has(u)) continue; done.add(u);
    if (u === to) break;
    for (const m of moves(u)) {
      if (!P.has(m.to)) continue;
      const d = dist.get(u) + m.keys.length;
      if (d < (dist.get(m.to) ?? Infinity)) { dist.set(m.to, d); prev.set(m.to, { from: u, keys: m.keys }); q.push(m.to); }
    }
  }
  if (!prev.has(to) && from !== to) return null;
  const keys = []; for (let v = to; v !== from; v = prev.get(v).from) keys.unshift(...prev.get(v).keys);
  return keys;
}

/* ---------- model move-sets (shared by the live models and the planner) */
const MOVES = {
  bearings(id) {
    const p = P.get(id), s = sibs(id), i = s.indexOf(id), out = [];
    if (p.parent) out.push({ keys: ['ArrowUp'], to: p.parent });
    if (p.kids.length) out.push({ keys: ['ArrowDown'], to: p.kids[0] });
    if (i > 0) out.push({ keys: ['ArrowLeft'], to: s[i - 1] });
    if (i < s.length - 1) out.push({ keys: ['ArrowRight'], to: s[i + 1] });
    linksOf(id).forEach((l, k) => out.push({ keys: [String(k + 1)], to: l }));
    return out;
  },
  rings(id) {
    const p = P.get(id), s = sibs(id), i = s.indexOf(id), out = [];
    if (p.parent) out.push({ keys: ['-'], to: p.parent });
    if (p.kids.length) out.push({ keys: ['='], to: ringsChild(id) });
    if (i > 0) out.push({ keys: ['ArrowLeft'], to: s[i - 1] });
    if (i < s.length - 1) out.push({ keys: ['ArrowRight'], to: s[i + 1] });
    // a number picks the nth on this ring; a letter the next whose name starts with it
    s.forEach((sid, n) => { if (sid !== id && s.length > 2) out.push({ keys: String(n + 1).split(''), to: sid }); });
    for (const ch of 'abcdefghijklmnopqrstuvwxyz') { const t = ringsLetter(id, ch); if (t && t !== id) out.push({ keys: [ch], to: t }); }
    return out;
  },
  strip(id) {
    const p = P.get(id), out = [];
    if (p.ix > 0) out.push({ keys: ['ArrowLeft'], to: ORDER[p.ix - 1].id });
    if (p.ix < ORDER.length - 1) out.push({ keys: ['ArrowRight'], to: ORDER[p.ix + 1].id });
    const nt = stripTown(p.ix, 1), pt = stripTown(p.ix, -1), nr = stripRoom(p.ix, 1), pr = stripRoom(p.ix, -1);
    if (nt != null) out.push({ keys: ['Shift+ArrowRight'], to: ORDER[nt].id });
    if (pt != null) out.push({ keys: ['Shift+ArrowLeft'], to: ORDER[pt].id });
    if (nr != null) out.push({ keys: ['PageDown'], to: ORDER[nr].id });
    if (pr != null) out.push({ keys: ['PageUp'], to: ORDER[pr].id });
    linksOf(id).forEach((l, k) => out.push({ keys: [String(k + 1)], to: l }));
    return out;
  },
};
const ringsMemory = new Map(); // ring remembers where you were inside it
const ringsChild = (id) => { const k = ringsMemory.get(id); return k && P.get(id).kids.includes(k) ? k : P.get(id).kids[0]; };
function ringsLetter(id, ch) {
  const s = sibs(id), i = s.indexOf(id);
  for (let k = 1; k <= s.length; k++) { const c = P.get(s[(i + k) % s.length]); const name = c.kind === 'para' || c.kind === 'note' || c.kind === 'passage' ? c.lhead : c.ltitle.replace(/^\d+\.\s*/, '').replace(/^the\s+/, ''); if (name.startsWith(ch)) return c.id; }
  return null;
}
const TOWN = 2;
function stripTown(ix, dir) { for (let i = ix + dir; i >= 0 && i < ORDER.length; i += dir) if (ORDER[i].depth <= TOWN) return i; return null; }
function stripRoom(ix, dir) { for (let i = ix + dir; i >= 0 && i < ORDER.length; i += dir) if (ORDER[i].depth <= 1) return i; return null; }

const TYPABLE = /^[a-z0-9 ,.;:'"!?()-]+$/;
/* ---------- leap: incremental search forward through the archive as one continuous text */
function leapFind(fromIx, q, dir = 1) {
  if (!q) return null;
  const n = ORDER.length;
  for (let k = 1; k <= n; k++) { const p = ORDER[(fromIx + dir * k + n * 2) % n]; if (p.lsearch.includes(q)) return p; }
  return null;
}
/** what a reader would actually type: prefixes, from any word start, of the phrases she remembers */
function cuePrefixes(cues, min = 2) {
  const out = new Set();
  for (const c0 of cues) { const c = c0.toLowerCase(); const starts = [0]; for (let i = 1; i < c.length; i++) if (c[i - 1] === ' ') starts.push(i); for (const s of starts) for (let L = min; L <= c.length - s; L++) out.add(c.slice(s, s + L)); }
  return [...out].filter((q) => !/\s$/.test(q) && /^[a-z0-9]/.test(q) && TYPABLE.test(q)).sort((a, b) => a.length - b.length);
}
function leapPlan(from, to, task) {
  let best = null;
  for (const q of cuePrefixes(task.cues)) {
    if (best && q.length + 2 >= best.length) break;
    let at = P.get(from).ix;
    for (let tabs = 0; tabs < 6; tabs++) {
      const hit = leapFind(at, q); if (!hit) break;
      if (hit.id === to) { const k = ['`', ...q.split(''), ...Array(tabs).fill('Tab'), 'Enter']; if (!best || k.length < best.length) best = k; break; }
      at = hit.ix;
    }
  }
  return best;
}

/* ---------- the command line: type anywhere, ranked completions */
const KIND_BONUS = { room: 6, book: 5, text: 5, manuscript: 5, discovery: 4, memory: 4, chapter: 4, year: 3, house: 3, para: 1, note: 1, passage: 0 };
function rankPlaces(q0) {
  const q = q0.toLowerCase().replace(/\s+/g, ' ').trimStart();
  if (!q.trim()) return [];
  const out = [];
  // "white 26", "circles ¶3": a paragraph by number within a text
  const m = q.match(/^(.*?)\s*¶?\s*(\d{1,3})$/);
  if (m && m[1].trim() && +m[2] < 200) {
    const want = m[1].trim();
    for (const p of ORDER) if (p.kind === 'para' && p.n === +m[2]) { const t = P.get(p.parent); if (t.ltitle.includes(want) || t.lsub.includes(want)) out.push({ p, s: 130 }); }
  }
  const qt = q.trim();
  for (const p of ORDER) {
    let s = 0;
    const t = p.ltitle.replace(/^\d+\.\s*/, '');
    if (t.startsWith(qt) || p.ltitle.startsWith(qt)) s = 100;
    else if ((' ' + t).includes(' ' + qt)) s = 75;
    else if (t.includes(qt)) s = 45;
    else if (p.lhead.startsWith(qt)) s = 40;
    else if (p.lsub.includes(qt)) s = 18;
    else if (qt.length >= 4 && p.lsearch.includes(qt)) s = 8;
    if (!s) continue;
    out.push({ p, s: s + (KIND_BONUS[p.kind] || 0) });
  }
  const seen = new Set();
  return out.sort((a, b) => b.s - a.s || a.p.ix - b.p.ix).filter((x) => (seen.has(x.p.id) ? false : seen.add(x.p.id))).map((x) => x.p);
}
function commandPlan(from, to, task) {
  const t = P.get(to);
  const cands = cuePrefixes(task.cues, 1);
  if (t.kind === 'para') { const tx = P.get(t.parent); tx.ltitle.split(' ').filter((w) => w.length > 3).forEach((w) => { for (let L = 3; L <= w.length; L++) cands.push(w.slice(0, L) + ' ' + t.n); }); }
  cands.sort((a, b) => a.length - b.length);
  for (const c of cands) { const r = rankPlaces(c); if (r[0] && r[0].id === to) return [...c.split(''), 'Enter']; }
  return null;
}

const PLANNERS = {
  leap: leapPlan,
  bearings: (f, t) => cheapest(f, t, MOVES.bearings),
  rings: (f, t) => cheapest(f, t, MOVES.rings),
  strip: (f, t) => cheapest(f, t, MOVES.strip),
  command: commandPlan,
};
const PLANS = {};
for (const v of Object.keys(PLANNERS)) { PLANS[v] = {}; for (const t of TASKS) { const keys = PLANNERS[v](t.from, t.to, t); PLANS[v][t.id] = keys ? { keys, klm: klm(keys) } : null; } }
const planCell = (v, t) => { const p = PLANS[v][t]; return p ? `${p.keys.length} keys · ≈${p.klm.toFixed(1)} s` : 'not reachable'; };
const keyName = (k) => ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', 'Shift+ArrowRight': '⇧→', 'Shift+ArrowLeft': '⇧←', PageDown: 'PgDn', PageUp: 'PgUp', Enter: '⏎', ' ': '␣' }[k] || k);
function planText(keys) {
  // compress runs: → → → → becomes →×4; a typed string becomes “dumb bl”
  const out = []; let i = 0;
  while (i < keys.length) {
    const k = keys[i];
    if (k.length === 1 && /[a-z ]/i.test(k)) { let s = ''; while (i < keys.length && keys[i].length === 1 && /[a-z0-9 ]/i.test(keys[i])) s += keys[i++]; out.push(`“${esc(s)}”`); continue; }
    let n = 1; while (keys[i + n] === k) n++;
    out.push(`<kbd>${esc(keyName(k))}</kbd>${n > 1 ? `×${n}` : ''}`); i += n;
  }
  return out.join(' ');
}

/* ------------------------------------------------------------------ the shared harness */
const STORE = 'alx-nav-v1';
const loadRuns = () => { try { return JSON.parse(sessionStorage.getItem(STORE) || '{}'); } catch { return {}; } };
function harness(ctx, model) {
  const runs = loadRuns();
  const panel = h(`<aside class="nav-panel">
    <div class="np-sec"><div class="np-h sc">Three standard tasks</div>
      <ol class="np-tasks">${TASKS.map((t, i) => `<li data-t="${t.id}"><div class="np-ask"><span class="np-n">${t.id}</span> ${esc(t.ask)}</div>
        <div class="np-res"><span class="you"></span><span class="opt"></span></div>
        <div class="np-act"><button class="verb" data-begin="${t.id}">begin</button> <kbd>⇧${i + 1}</kbd> · <button class="verb" data-demo="${t.id}">watch it done</button></div></li>`).join('')}</ol></div>
    <div class="np-live" hidden><span class="np-tid"></span> <span class="np-k fig">0</span> <span class="faint">keys</span> · <span class="np-s fig">0.0</span> <span class="faint">s</span><div class="np-goal faint"></div></div>
    <div class="np-sec np-keys"><div class="np-h sc">This model’s keys</div>${model.legend}</div>
  </aside>`);
  ctx.el.appendChild(panel);
  let task = null, keys = 0, t0 = 0, demo = false, tick = null;
  const paint = () => {
    for (const t of TASKS) {
      const li = $(`li[data-t="${t.id}"]`, panel);
      const r = runs[`${model.id}:${t.id}`];
      $('.you', li).innerHTML = r ? `yours: <b class="fig">${r.keys}</b> keys · <b class="fig">${(r.ms / 1000).toFixed(1)}</b> s` : '<span class="faint">yours: not yet tried</span>';
      const pl = PLANS[model.id][t.id];
      $('.opt', li).innerHTML = pl ? `fewest: <b class="fig">${pl.keys.length}</b> keys, ≈${pl.klm.toFixed(1)} s by KLM<div class="np-plan">${planText(pl.keys)}</div>` : 'not reachable in this model';
      li.classList.toggle('on', task && task.id === t.id);
    }
  };
  paint();
  function begin(id, isDemo = false) {
    const t = TASKS.find((x) => x.id === id);
    task = t; keys = 0; demo = isDemo; t0 = performance.now(); ringsMemory.clear();
    model.go(t.from, { reset: true });
    $('.np-live', panel).hidden = false;
    $('.np-tid', panel).textContent = t.id + (isDemo ? ' · watching' : ' · under way');
    $('.np-goal', panel).innerHTML = `to: ${voiceMark(P.get(t.to))}${esc(shortTitle(P.get(t.to), 44))}`;
    $('.np-k', panel).textContent = '0';
    if (tick) clearInterval(tick);
    tick = ctx.interval(() => { if (task) $('.np-s', panel).textContent = ((performance.now() - t0) / 1000).toFixed(1); }, 100);
    ctx.status(`${t.id}: ${t.ask}`);
    paint();
  }
  function arrived(id) {
    if (!task || id !== task.to) return;
    const ms = performance.now() - t0;
    $('.np-tid', panel).textContent = `${task.id} · arrived`;
    $('.np-s', panel).textContent = (ms / 1000).toFixed(1);
    if (!demo) {
      const k = `${model.id}:${task.id}`;
      if (!runs[k] || keys < runs[k].keys || (keys === runs[k].keys && ms < runs[k].ms)) runs[k] = { keys, ms };
      sessionStorage.setItem(STORE, JSON.stringify(runs));
      ctx.status(`${task.id} in ${keys} keys and ${(ms / 1000).toFixed(1)} s. The fewest possible here is ${PLANS[model.id][task.id]?.keys.length ?? '—'}.`);
    } else ctx.status(`${task.id} demonstrated: the shortest route this model allows.`);
    clearInterval(tick); task = null; paint();
  }
  async function demonstrate(id) {
    const pl = PLANS[model.id][id]; if (!pl) return;
    begin(id, true);
    await new Promise((r) => ctx.timeout(r, 700 / SPEED));
    let prev = null;
    for (const k of pl.keys) {
      if (!ctx.el.isConnected) return;
      const pause = (prev !== k && !(k.length === 1 && prev && prev.length === 1)) ? 420 : 170;
      await new Promise((r) => ctx.timeout(r, pause / SPEED));
      press(k); prev = k;
    }
  }
  ctx.listen(window, 'keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.shiftKey && /^Digit[1-3]$/.test(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); begin('T' + e.code.slice(5)); return; }
    if (e.shiftKey && e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); const cur = task ? task.id : 'T1'; demonstrate(cur); return; }
    if (task && !['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) { keys++; $('.np-k', panel).textContent = keys; }
  }, true);
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-begin]'); if (b) { begin(b.dataset.begin); b.blur(); }
    const d = e.target.closest('[data-demo]'); if (d) { demonstrate(d.dataset.demo); d.blur(); }
  });
  return { arrived, begin, demonstrate };
}
function press(spec) {
  const shift = spec.startsWith('Shift+');
  const key = shift ? spec.slice(6) : spec;
  const code = /^\d$/.test(key) ? 'Digit' + key : key === '`' ? 'Backquote' : key.length === 1 ? 'Key' + key.toUpperCase() : key;
  (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey: shift, bubbles: true, cancelable: true }));
}
/** common: current place, history, mount the model's surface */
function nav(ctx, id, { legend, render, start = 'alx' }) {
  const m = { id, cur: start, legend, back: [] };
  const hn = harness(ctx, m);
  m.go = (to, o = {}) => { if (!P.has(to)) return; if (!o.reset && m.cur !== to) m.back.push(m.cur); if (o.reset) m.back = []; m.cur = to; render(m, o); if (!o.reset && !o.preview) hn.arrived(to); };
  m.hn = hn;
  return m;
}
const printable = (e) => e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

/* ------------------------------------------------------------------ I. Leap */
function mountLeap(ctx) {
  const surf = h(`<div class="surf leap"><div class="lp-ruler"></div><div class="lp-col"><div class="lp-stream"></div><div class="lp-line" hidden></div></div></div>`);
  ctx.el.appendChild(surf);
  const ruler = $('.lp-ruler', surf), streamEl = $('.lp-stream', surf), line = $('.lp-line', surf);
  // a ruler of the whole archive: four rooms as lengths of the one text
  const total = ORDER.length;
  ruler.innerHTML = Object.values(rooms).map((r) => { const a = r.ix, b = (stripRoom(r.ix, 1) ?? total); return `<div class="lp-room" style="top:${(a / total) * 100}%;height:${((b - a) / total) * 100}%"><span>${esc(r.title)}</span></div>`; }).join('') + '<div class="lp-here"></div><div class="lp-ghost" hidden></div>';
  let leap = null; // {q, origin, hit, dir}
  const m = nav(ctx, 'leap', {
    legend: `<p><kbd>\`</kbd> starts a leap; type and the page leaps as you type to the next place the words occur, forward through the whole archive as one continuous text. <kbd>\`</kbd> or <kbd>⏎</kbd> lands. <kbd>⇧</kbd><kbd>\`</kbd> leaps backward. <kbd>Tab</kbd> next occurrence, <kbd>Esc</kbd> springs back.</p><p><kbd>↑</kbd> <kbd>↓</kbd> creep one place at a time.</p><p class="faint">After Jef Raskin’s Canon Cat (1987), where the leap keys were held under the thumbs. Here the key latches; holding it also works.</p>`,
    render: draw,
  });
  function draw(mm = m, o = {}) {
    const p = P.get(m.cur), ix = p.ix;
    const near = [];
    for (let i = Math.max(0, ix - 3); i <= Math.min(total - 1, ix + 4); i++) near.push(ORDER[i]);
    streamEl.innerHTML = near.map((q) => q.ix === ix ? `<div class="lp-cur">${pageHTML(q.id, { max: 150, hit: leap && leap.hit === q.id ? leap.q.toLowerCase() : null })}</div>`
      : `<div class="lp-far ${q.ix < ix ? 'before' : 'after'}"><span class="lp-ix fig">${q.ix + 1}</span> ${voiceMark(q)}<b>${esc(q.title)}</b> <span class="faint">${esc(words(q.head && q.head !== q.title ? q.head : q.body[0] || q.sub, 12))}</span></div>`).join('');
    $('.lp-here', ruler).style.top = (ix / total) * 100 + '%';
    const g = $('.lp-ghost', ruler);
    if (leap) { g.hidden = false; const o2 = P.get(leap.origin).ix; g.style.top = (Math.min(o2, ix) / total) * 100 + '%'; g.style.height = Math.max(2, (Math.abs(ix - o2) / total) * 100) + '%'; } else g.hidden = true;
    line.hidden = !leap;
    if (leap) {
      const dist = ix - P.get(leap.origin).ix;
      line.innerHTML = `<span class="sc lp-lbl">leap ${leap.dir < 0 ? 'back' : ''}</span> <span class="lp-q">${esc(leap.q)}</span><span class="lp-caret"></span>
        <span class="lp-meta">${leap.q ? (leap.hit ? `${dist > 0 ? '+' : ''}${dist} places · ${esc(path(m.cur).slice(1, 3).map((x) => x.title).join(' · '))}` : '<i>not found</i>') : 'type what you remember'}</span>`;
    }
    ctx.status(`${p.ix + 1} of ${total} in one continuous text · ${path(m.cur).map((x) => x.title).join(' · ')}`);
  }
  function startLeap(dir) { leap = { q: '', origin: m.cur, hit: null, dir }; draw(); }
  function land() { if (!leap) return; const at = m.cur, from = leap.origin; leap = null; m.cur = from; m.go(at); }
  function retarget() {
    const hit = leapFind(P.get(leap.origin).ix, leap.q.toLowerCase(), leap.dir);
    leap.hit = hit ? hit.id : null;
    m.cur = hit ? hit.id : leap.origin; draw();
  }
  let heldAt = 0;
  ctx.keys((e) => {
    if (e.key === '`' || e.key === '~' || e.code === 'Backquote') {
      e.preventDefault();
      if (e.repeat) return;
      if (!leap) { startLeap(e.shiftKey ? -1 : 1); heldAt = performance.now(); } else land();
      return;
    }
    if (leap) {
      if (e.key === 'Enter') { e.preventDefault(); land(); return; }
      if (e.key === 'Escape') { e.preventDefault(); m.cur = leap.origin; leap = null; draw(); return; }
      if (e.key === 'Backspace') { e.preventDefault(); leap.q = leap.q.slice(0, -1); retarget(); return; }
      if (e.key === 'Tab') { e.preventDefault(); if (leap.hit) { const hit = leapFind(P.get(leap.hit).ix, leap.q.toLowerCase(), leap.dir); if (hit) { leap.hit = hit.id; m.cur = hit.id; draw(); } } return; }
      if (printable(e)) { e.preventDefault(); leap.q += e.key; retarget(); }
      return;
    }
    if (e.key === 'ArrowDown' && P.get(m.cur).ix < total - 1) { e.preventDefault(); m.go(ORDER[P.get(m.cur).ix + 1].id); }
    if (e.key === 'ArrowUp' && P.get(m.cur).ix > 0) { e.preventDefault(); m.go(ORDER[P.get(m.cur).ix - 1].id); }
  });
  // holding the key: releasing it after typing lands (the Cat’s quasimode)
  ctx.listen(window, 'keyup', (e) => { if ((e.code === 'Backquote') && leap && leap.q && performance.now() - heldAt > 350) land(); });
  draw();
}

/* ------------------------------------------------------------------ II. Bearings */
function mountBearings(ctx) {
  const surf = h(`<div class="surf bearings"><div class="br-n edge"></div><div class="br-w edge"></div><div class="br-page"></div><div class="br-e edge"></div><div class="br-s edge"></div><div class="br-rose"></div></div>`);
  ctx.el.appendChild(surf);
  const m = nav(ctx, 'bearings', {
    legend: `<p>You stand on one place. Its four neighbours lie at its edges: <kbd>↑</kbd> out to what holds it, <kbd>↓</kbd> in, <kbd>←</kbd> <kbd>→</kbd> along. Everything it is <i>connected</i> to is a numbered bearing on the rose: <kbd>1</kbd>–<kbd>9</kbd> follows one.</p><p class="faint">Book north, her manuscripts east, her memory south, discoveries west. The direction tells you what kind of place you will arrive in before you read the name.</p>`,
    render: draw,
  });
  function edge(sel, id, arrow, verb) {
    const el = $(sel, surf);
    if (!id) { el.innerHTML = `<span class="faint">${arrow} ${verb} nothing</span>`; el.classList.add('none'); return; }
    el.classList.remove('none');
    const p = P.get(id);
    el.innerHTML = `<span class="br-arrow">${arrow}</span> <span class="br-lab">${verb ? `<span class="sc faint">${verb}</span> ` : ""}${voiceMark(p)}<span class="br-t">${esc(shortTitle(p, 34))}</span></span>`;
    el.dataset.to = id;
  }
  function draw() {
    const p = P.get(m.cur), s = sibs(m.cur), i = s.indexOf(m.cur);
    $('.br-page', surf).innerHTML = pageHTML(m.cur, { max: 130 });
    edge('.br-n', p.parent, '↑', 'out to');
    edge('.br-s', p.kids[0], '↓', 'in to');
    edge('.br-w', i > 0 ? s[i - 1] : null, '←', '');
    edge('.br-e', i < s.length - 1 ? s[i + 1] : null, '→', '');
    const L = linksOf(m.cur);
    // the rose
    const R = 118, cx = 160, cy = 150;
    const bySector = {};
    const SECT = (q) => ({ book: 0, text: 0, para: 0, note: 0, passage: 0, chapter: 90, manuscript: 90, memory: 180, discovery: 270 }[q.kind] ?? 315);
    L.forEach((id) => { const b = SECT(P.get(id)); bySector[b] = (bySector[b] || 0) + 1; });
    const seen = {};
    const rays = L.map((id, k) => { const q = P.get(id); const base = SECT(q); const n = (seen[base] = (seen[base] || 0) + 1); const c = bySector[base]; return { id, k, q, ang: c === 1 ? base + 8 : base - 36 + ((n - 0.5) * 72) / c }; });
    const pt = (ang, r) => [cx + r * Math.sin((ang * Math.PI) / 180), cy - r * Math.cos((ang * Math.PI) / 180)];
    let svg = `<svg viewBox="0 0 320 300" class="rose-svg" aria-hidden="true"><circle cx="${cx}" cy="${cy}" r="${R}" class="rr"/><circle cx="${cx}" cy="${cy}" r="${R - 8}" class="rr2"/>`;
    for (let a = 0; a < 360; a += 10) { const [x1, y1] = pt(a, R), [x2, y2] = pt(a, R - (a % 90 === 0 ? 14 : a % 30 === 0 ? 8 : 4)); svg += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="tick"/>`; }
    [['N', 0, 'the books'], ['E', 90, 'her work'], ['S', 180, 'her memory'], ['W', 270, 'discoveries']].forEach(([c, a, w]) => { const [x, y] = pt(a, R + 14); svg += `<text x="${x}" y="${y + 4}" class="card">${c}</text>`; const [x2, y2] = pt(a, R - 24); svg += `<text x="${x2}" y="${y2 + 3}" class="cardw">${w}</text>`; });
    rays.forEach((r) => { const [x, y] = pt(r.ang, R - 30); const [lx, ly] = pt(r.ang, R - 44); svg += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="ray v-${r.q.voice}"/><circle cx="${x}" cy="${y}" r="7.5" class="rayend v-${r.q.voice}"/><text x="${x}" y="${y + 3.6}" class="rayn">${r.k + 1}</text>`; });
    svg += `<circle cx="${cx}" cy="${cy}" r="3" class="hub"/></svg>`;
    $('.br-rose', surf).innerHTML = `<div class="sc faint br-rh">Bearings from here · ${L.length || 'none'}</div>${svg}<ol class="br-list">${rays.map((r) => `<li data-to="${r.id}"><span class="fig br-k">${r.k + 1}</span> <span class="br-deg fig faint">${String(Math.round(((r.ang % 360) + 360) % 360)).padStart(3, '0')}°</span> ${voiceMark(r.q)}${esc(shortTitle(r.q, 36))} <span class="faint">${esc(KIND_LABEL[r.q.kind].replace(/^an? /, ''))}</span></li>`).join('')}</ol>`;
    ctx.status(path(m.cur).map((x) => x.title).join(' · '));
  }
  surf.addEventListener('click', (e) => { const t = e.target.closest('[data-to]'); if (t) m.go(t.dataset.to); });
  ctx.keys((e) => {
    const p = P.get(m.cur), s = sibs(m.cur), i = s.indexOf(m.cur);
    const k = e.key;
    let to = null;
    if (k === 'ArrowUp') to = p.parent; else if (k === 'ArrowDown') to = p.kids[0];
    else if (k === 'ArrowLeft') to = s[i - 1]; else if (k === 'ArrowRight') to = s[i + 1];
    else if (/^[1-9]$/.test(k)) to = linksOf(m.cur)[+k - 1];
    if (to) { e.preventDefault(); m.go(to); }
  });
  draw();
}

/* ------------------------------------------------------------------ III. Rings */
function mountRings(ctx) {
  const surf = h(`<div class="surf rings"><div class="rg-nest"></div></div>`);
  ctx.el.appendChild(surf);
  const m = nav(ctx, 'rings', {
    legend: `<p>Scale is the only axis. Each ring is a level of the archive (house, room, book, text, paragraph) drawn around the one inside it. <kbd>−</kbd> steps out a ring, <kbd>=</kbd> steps in (to where you last were inside it). <kbd>←</kbd> <kbd>→</kbd> move round the ring you are on.</p><p>On a ring, a number picks the <i>n</i>th place (<kbd>2</kbd><kbd>6</kbd> is ¶26) and a letter the next place whose name begins with it.</p><p class="faint">After the zoomable interfaces of Raskin and Perlin, with the zoom made discrete and the rings kept on screen.</p>`,
    render: draw,
  });
  let digits = '', dt = null;
  function draw() {
    const pp = path(m.cur);
    let html = '';
    pp.forEach((p, d) => {
      const s = sibs(p.id), i = s.indexOf(p.id), last = d === pp.length - 1;
      const span = last ? 4 : 1;
      const from = Math.max(0, i - span), to = Math.min(s.length - 1, i + span);
      const row = [];
      if (from > 0) row.push(`<span class="rg-more faint">${from} before</span>`);
      for (let k = from; k <= to; k++) { const q = P.get(s[k]); row.push(`<span class="rg-s ${k === i ? 'on' : ''}" data-to="${q.id}"><span class="fig rg-i">${k + 1}</span> ${k === i ? voiceMark(q) : ''}${esc(k === i ? q.title : shortTitle(q, last ? 22 : 18))}</span>`); }
      if (to < s.length - 1) row.push(`<span class="rg-more faint">${s.length - 1 - to} after</span>`);
      html += `<div class="rg ring-${d} ${last ? 'focus' : ''}"><div class="rg-head"><span class="sc rg-lvl">${esc(levelName(p))}</span> ${row.join('<span class="rg-dot">·</span>')}</div>`;
    });
    html += `<div class="rg-core">${pageHTML(m.cur, { max: 90, head: false })}</div>` + '</div>'.repeat(pp.length);
    $('.rg-nest', surf).innerHTML = html;
    ctx.status(`ring ${pp.length} of the archive · ${sibs(m.cur).length} ${sibs(m.cur).length === 1 ? "place" : "places"} on this ring`);
  }
  function levelName(p) { return p.parent ? ({ room: 'rooms', book: 'books', text: 'texts', para: 'paragraphs', note: 'paragraphs', passage: 'passages', manuscript: 'manuscripts', chapter: 'chapters', year: 'years', memory: 'entries', discovery: 'discoveries' }[p.kind] || p.kind) : 'the house'; }
  surf.addEventListener('click', (e) => { const t = e.target.closest('[data-to]'); if (t) m.go(t.dataset.to); });
  ctx.keys((e) => {
    const p = P.get(m.cur), s = sibs(m.cur), i = s.indexOf(m.cur);
    const k = e.key;
    let to = null;
    if (!/^[0-9]$/.test(k)) digits = '';
    if (k === '-' || k === '_') to = p.parent;
    else if (k === '=' || k === '+') to = p.kids.length ? ringsChild(m.cur) : null;
    else if (k === 'ArrowLeft') to = s[i - 1]; else if (k === 'ArrowRight') to = s[i + 1];
    else if (/^[0-9]$/.test(k)) {
      digits += k; clearTimeout(dt); dt = ctx.timeout(() => (digits = ''), 1100);
      let n = +digits; if (n > s.length) { digits = k; n = +k; }
      if (n >= 1 && n <= s.length) to = s[n - 1];
    } else if (/^[a-z]$/i.test(k) && !e.ctrlKey) to = ringsLetter(m.cur, k.toLowerCase());
    if (to) { e.preventDefault(); if (p.parent) ringsMemory.set(p.parent, m.cur); const tp = P.get(to); if (tp.parent) ringsMemory.set(tp.parent, to); m.go(to); }
  });
  draw();
}

/* ------------------------------------------------------------------ IV. The strip */
function mountStrip(ctx) {
  const surf = h(`<div class="surf strip"><div class="st-over"></div><div class="st-detail"></div><div class="st-page"></div></div>`);
  ctx.el.appendChild(surf);
  const m = nav(ctx, 'strip', {
    legend: `<p>The whole archive as one long road, after the Peutinger Table: a route, not a map. <kbd>←</kbd> <kbd>→</kbd> one station. <kbd>⇧←</kbd> <kbd>⇧→</kbd> one town (a book, a manuscript, a year). <kbd>PgUp</kbd> <kbd>PgDn</kbd> one province (a room).</p><p>Roads leave the strip where places are connected: <kbd>1</kbd>–<kbd>9</kbd> takes one, and the arc shows how far it carries you.</p>`,
    render: draw,
  });
  const W = 1180, total = ORDER.length, x = (ix) => 20 + (ix / (total - 1)) * (W - 40);
  function draw() {
    const p = P.get(m.cur), L = linksOf(m.cur);
    // overview: the whole road, provinces, here, and the roads that leave it
    let o = `<svg viewBox="0 0 ${W} 120" class="st-svg"><line x1="20" y1="80" x2="${W - 20}" y2="80" class="road"/>`;
    Object.values(rooms).forEach((r) => { const b = stripRoom(r.ix, 1) ?? total - 1; o += `<line x1="${x(r.ix)}" y1="74" x2="${x(r.ix)}" y2="92" class="prov"/><text x="${x(r.ix) + 4}" y="104" class="provt">${esc(r.title)} <tspan class="provn">${b - r.ix}</tspan></text>`; });
    ORDER.forEach((q) => { if (q.depth === TOWN) o += `<line x1="${x(q.ix)}" y1="77" x2="${x(q.ix)}" y2="83" class="town"/>`; });
    L.forEach((id, k) => { const q = P.get(id); const x1 = x(p.ix), x2 = x(q.ix); const hgt = Math.min(66, 14 + Math.abs(x2 - x1) / 8); o += `<path d="M${x1} 80 Q ${(x1 + x2) / 2} ${80 - hgt * 2} ${x2} 80" class="arc v-${q.voice}"/><circle cx="${x2}" cy="80" r="7" class="arcend v-${q.voice}"/><text x="${x2}" y="83.5" class="arcn">${k + 1}</text>`; });
    o += `<circle cx="${x(p.ix)}" cy="80" r="5" class="here"/></svg>`;
    $('.st-over', surf).innerHTML = `<div class="sc faint st-h">The whole road · ${total} stations · you are at ${p.ix + 1}</div>${o}`;
    // detail: stations either side
    const span = 13, from = Math.max(0, p.ix - span), to = Math.min(total - 1, p.ix + span);
    const gap = 44, cx0 = 600;
    let d = `<svg viewBox="0 0 1200 210" class="st-dsvg"><line x1="0" y1="120" x2="1200" y2="120" class="road2"/>`;
    for (let i = from; i <= to; i++) {
      const q = ORDER[i], xx = cx0 + (i - p.ix) * gap, cur = i === p.ix;
      const big = q.depth <= TOWN;
      d += `<line x1="${xx}" y1="${big ? 108 : 114}" x2="${xx}" y2="${big ? 132 : 126}" class="${big ? 'stown' : 'sstat'}"/>`;
      d += `<text transform="translate(${xx + 3},${big ? 102 : 108}) rotate(-38)" class="slab ${cur ? 'cur' : ''} v-${q.voice}">${esc(shortTitle(q, cur ? 34 : 22))}</text>`;
      if (big && !cur) d += `<text x="${xx}" y="150" class="stownt" text-anchor="middle">${esc(q.kind === 'year' ? q.title : q.kind === 'room' ? 'room' : '')}</text>`;
      const li = L.indexOf(q.id);
      if (li >= 0) d += `<text x="${xx}" y="170" class="snum" text-anchor="middle">${li + 1}</text>`;
    }
    d += `<circle cx="${cx0}" cy="120" r="6" class="here"/><text x="${cx0}" y="194" text-anchor="middle" class="sfoot">${esc(path(m.cur).slice(1, -1).map((q) => q.title).join(' · ') || 'Alexandria')}</text></svg>`;
    $('.st-detail', surf).innerHTML = d;
    $('.st-page', surf).innerHTML = pageHTML(m.cur, { max: 110 }) + (L.length ? `<p class="st-roads"><span class="sc faint">roads from here</span> ${L.map((id, k) => `<span class="st-road" data-to="${id}"><span class="fig">${k + 1}</span> ${voiceMark(P.get(id))}${esc(shortTitle(P.get(id), 30))}</span>`).join(' ')}</p>` : '');
    ctx.status(`station ${p.ix + 1} of ${total}`);
  }
  surf.addEventListener('click', (e) => { const t = e.target.closest('[data-to]'); if (t) m.go(t.dataset.to); });
  ctx.keys((e) => {
    const p = P.get(m.cur);
    let to = null;
    if (e.key === 'ArrowRight') to = e.shiftKey ? ORDER[stripTown(p.ix, 1)]?.id : ORDER[p.ix + 1]?.id;
    else if (e.key === 'ArrowLeft') to = e.shiftKey ? ORDER[stripTown(p.ix, -1)]?.id : ORDER[p.ix - 1]?.id;
    else if (e.key === 'PageDown') to = ORDER[stripRoom(p.ix, 1)]?.id;
    else if (e.key === 'PageUp') to = ORDER[stripRoom(p.ix, -1)]?.id;
    else if (e.key === 'Home') to = 'alx';
    else if (/^[1-9]$/.test(e.key)) to = linksOf(m.cur)[+e.key - 1];
    if (to) { e.preventDefault(); m.go(to); }
  });
  draw();
}

/* ------------------------------------------------------------------ V. The command line, set in the page */
function mountCommand(ctx) {
  const surf = h(`<div class="surf command"><div class="cm-col"><div class="cm-page"></div><div class="cm-line"><span class="cm-typed"></span><span class="cm-caret"></span><span class="cm-ghost"></span></div><ol class="cm-alts"></ol></div></div>`);
  ctx.el.appendChild(surf);
  const m = nav(ctx, 'command', {
    legend: `<p>Type anywhere. Whatever you type is set at the foot of the page, in the page’s own face, and the best completion is written after it in grey. <kbd>⏎</kbd> goes; <kbd>Tab</kbd> takes the grey words; <kbd>↓</kbd> <kbd>↑</kbd> choose another; <kbd>Esc</kbd> clears.</p><p>A paragraph by number: <i>white 26</i>, <i>circles 3</i>. An empty line and <kbd>⌫</kbd> goes back.</p>`,
    render: draw,
  });
  let q = '', sel = 0, res = [];
  function draw() {
    $('.cm-page', surf).innerHTML = pageHTML(m.cur, { max: 170 });
    line();
  }
  function line() {
    res = q.trim() ? rankPlaces(q).slice(0, 6) : [];
    if (sel >= res.length) sel = 0;
    $('.cm-typed', surf).textContent = q;
    const best = res[sel];
    let ghost = '';
    if (best) {
      const t = plain(best.title);
      const lq = q.toLowerCase().trim();
      const at = t.toLowerCase().indexOf(lq);
      ghost = at === 0 && lq ? t.slice(lq.length) : `  → ${shortTitle(best, 48)}`;
    }
    $('.cm-ghost', surf).textContent = q ? ghost : '';
    surf.classList.toggle('empty', !q);
    $('.cm-alts', surf).innerHTML = res.map((p, i) => `<li class="${i === sel ? 'on' : ''}" data-to="${p.id}">${voiceMark(p)}<span class="cm-t">${esc(shortTitle(p, 52))}</span> <span class="cm-path faint">${esc(path(p.id).slice(1, -1).map((x) => x.title).join(' · ') || KIND_LABEL[p.kind])}</span></li>`).join('');
    ctx.status(q ? `${res.length ? res.length + (res.length === 1 ? " place matches" : " places match") : "nothing matches"} “${q}”` : 'type anywhere to go anywhere');
  }
  surf.addEventListener('click', (e) => { const t = e.target.closest('[data-to]'); if (t) { q = ''; m.go(t.dataset.to); } });
  ctx.keys((e) => {
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter') { e.preventDefault(); if (res[sel]) { const to = res[sel].id; q = ''; sel = 0; m.go(to); } return; }
    if (e.key === 'Escape') { e.preventDefault(); q = ''; sel = 0; line(); return; }
    if (e.key === 'Tab') { e.preventDefault(); if (res[sel]) { const t = plain(res[sel].title); if (t.toLowerCase().startsWith(q.toLowerCase().trim())) q = t; line(); } return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (res.length) sel = (sel + 1) % res.length; line(); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); if (res.length) sel = (sel - 1 + res.length) % res.length; line(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); if (q) { q = q.slice(0, -1); sel = 0; line(); } else if (m.back.length) { const b = m.back.pop(); m.cur = b; draw(); m.hn.arrived(b); } return; }
    if (printable(e)) { e.preventDefault(); if (e.key === ' ' && !q) return; q += e.key; sel = 0; line(); }
  });
  draw();
}

/* ------------------------------------------------------------------ the lab */
lab({
  letter: 'D', id: 'navigation', title: 'Navigation',
  question: 'How does she move through a whole archive (eighty-nine books, three manuscripts, fifteen years of memory, thirty discoveries) without a sidebar, a tab or a tree, and how many keystrokes does it cost?',
  verdictNote: 'The keystroke figures are not estimates: each is the shortest key sequence the model allows, found by searching its own moves over the real archive (469 places). Seconds are Keystroke-Level Model predictions: 0.28 s a key and 1.35 s for each decision. *Your* times are recorded in each model’s panel.',
  extraCols: TASKS.map((t) => ({ key: t.id, label: `${t.id}: ${{ T1: 'door → ¶26', T2: 'chapter → memory', T3: 'memory → discovery' }[t.id]}` })),
  variants: [
    { id: 'leap', title: 'Leap', mount: mountLeap,
      good: 'The cheapest way to reach anything you can quote. Nothing to learn but one key.',
      bad: 'Useless for what you cannot remember the words of, and the archive has no shape on screen.',
      strengths: 'Memory of words is the strongest memory a reader has; leap spends it directly. Moves are previewed live, so a wrong leap costs nothing (Esc springs back). The archive as one text means no modes: a paragraph, a memory and a discovery are all just further on.',
      weaknesses: 'You must know a phrase *unique ahead of you*: common words land on the wrong place, and the next-occurrence key becomes a slot machine. It shows nothing about structure or connection.',
      best: 'Returning to a sentence she half remembers; writers moving inside their own manuscript.',
      breaks: 'When the target is known by kind or date, not by words (“yesterday’s discovery”), or the words are shared by twenty places.',
      extra: Object.fromEntries(TASKS.map((t) => [t.id, planCell('leap', t.id)])) },
    { id: 'bearings', title: 'Bearings', mount: mountBearings,
      good: 'Connections become directions: the agents’ links are as near as the next paragraph.',
      bad: 'Deep trees cost a key per level; the rose is only as good as the links.',
      strengths: 'Every move is one key and can be seen before it is taken. Kind is encoded as direction (west is always a discovery), so she learns the archive’s geography. Cross-references, which a tree hides, are first-class.',
      weaknesses: 'More than nine links must be truncated, and the choice of which nine is editorial. Long sibling runs (89 books) are walked one at a time.',
      best: 'Following a thought across kinds: chapter → memory → discovery.',
      breaks: 'Going a long way *down* a single list, or to a place nothing links to.',
      extra: Object.fromEntries(TASKS.map((t) => [t.id, planCell('bearings', t.id)])) },
    { id: 'rings', title: 'Rings', mount: mountRings,
      good: 'Always shows where you are at every scale at once; numbers address paragraphs exactly.',
      bad: 'Crossing between rooms means climbing out and back down; connections are invisible.',
      strengths: 'The nested rings are the breadcrumb made spatial: house, room, book, text, paragraph are visible together. Numbers and initials make long rings short (2 6 is ¶26). Rings remember where you were inside them.',
      weaknesses: 'A strict hierarchy: the snow-blind entry and the chapter it fed sit in different rooms, so the trip goes up to the house and down again. It teaches the filing, not the thinking.',
      best: 'Orientation; reading in order; citing a paragraph by number.',
      breaks: 'When the question is about connection rather than containment.',
      extra: Object.fromEntries(TASKS.map((t) => [t.id, planCell('rings', t.id)])) },
    { id: 'strip', title: 'The strip', mount: mountStrip,
      good: 'One road with mileage: you always know how far you are from everything.',
      bad: 'A road is linear; without the arcs most places are hundreds of stations off.',
      strengths: 'Absolute position never changes, so spatial memory works (“the snow-blind entry is about two-thirds along”). Three step sizes (station, town, province) and the arcs (roads leaving the strip) together are surprisingly short.',
      weaknesses: 'The overview at 469 stations is near the limit of legibility; the detail band shows only twenty-seven names. Order is an editorial choice (acquisition order, chronological memory) that the strip makes feel natural.',
      best: 'Browsing, and a sense of the whole archive’s proportions: how much is memory, how much is book.',
      breaks: 'When the archive grows by an order of magnitude: the road would need to be zoomable, and then it is the rings.',
      extra: Object.fromEntries(TASKS.map((t) => [t.id, planCell('strip', t.id)])) },
    { id: 'command', title: 'Command line in the page', mount: mountCommand,
      good: 'Names anything, including by number; the completion is visible before Enter.',
      bad: 'Needs a name or a phrase; gives no sense of where the place sits.',
      strengths: 'Typing anywhere means no summoning gesture. The ghost completion makes the result legible *before* the jump, and the alternatives show their paths. “white 26” is a citation that works as an address.',
      weaknesses: 'Ranking is opaque and must be stable or her muscle memory breaks. It hides the archive’s shape completely; it is a teleporter.',
      best: 'Any known destination; the expert’s default.',
      breaks: 'When she does not know what she is looking for, or the archive has two things with the same name.',
      extra: Object.fromEntries(TASKS.map((t) => [t.id, planCell('command', t.id)])) },
  ],
  bar(bar) {
    bar.insertAdjacentHTML('beforeend', `<span class="grp hint"><kbd>⇧1</kbd> <kbd>⇧2</kbd> <kbd>⇧3</kbd> begin a task · <kbd>⇧⏎</kbd> watch it done · the counter counts every key</span>`);
  },
});
window.__nav = { P, ORDER, PLANS, linksOf, rankPlaces };
