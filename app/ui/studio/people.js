// Who and what a manuscript names, each a line through the whole of it: from where it enters to where it is last seen, thick
// where it is much on the page. Found in the text; what you say of it stands. Choosing one opens it and shows the place.
import { enc } from '../js/address.js';
import { afterYou, onFiles } from '../js/bus.js';
import { shape } from '../js/dom.js';
import { calm, closeButton, registerOverlay } from '../js/overlay.js';
import { h } from '../reader/set.js';
import { bodyOf, indexAt, section, sectionOf, sections } from './text.js';
import { stops, thickness, yarn } from './strand.js';
import { makeDisagreements } from './disagree.js';
import { face } from '../js/mind/face.js';
import { alsoCalled, areOne, areTwo, isA, noName, same } from './said.js';

const KINDS = ['people', 'places', 'threads'], ONE = { people: 'Person', places: 'Place', threads: 'Thread' }, PITCH = 27, ROOM = 194, TOP = 88, FOOT = 18, ASK = 28;
const bare = (s) => s.replace(/^The (?=\p{Lu})/u, ''), clean = (t) => t.replace(/<!--[\s\S]*?(?:-->|$)|\[\^[^\]]*\]|\[[^[\]\n]*@[^[\]\n]*\]/g, '').replace(/[*_]{1,3}(?=\S)|(?<=\S)[*_]{1,3}/g, '').replace(/[\uE000-\uF8FF]/g, '').replace(/\s+/g, ' ');

// o: { page, view, draft, essay, api, id, store, scale(), slot(name, el, ctx, plain), coming(name) when a slot will be here, go(pos, how), nameOf(section), num(n), say(text, act), hush(), agents, open(), onClose(from) }
export function makePeople(o) {
  const st = () => o.view.state, url = `/api/manuscripts/${encodeURIComponent(o.id)}/people`, KEPT = 'people.' + o.id; let open = false, from = null, asked = 0, data = null, rows = [], on = null, stop = 0, drawn = new Set(o.store.get(KEPT, [])), whole = null, geo = null, typed = '', typing = 0, lettered = false, told = false; const before = [];
  const odd = makeDisagreements({ id: o.id, api: o.api, view: o.view, draft: o.draft, store: o.store, agents: o.agents, say: o.say, shown: () => open, drawn: (name) => { if (open && data) { if (name && on === name) { stop = null; small = null; } draw(); } }, see: (name) => { o.open(); odd.load().then(() => { if (open && data) openOne(name); }); } });
  const rule = shape('svg', { class: 'pl-rule', 'aria-hidden': 'true' }), list = h('div', { class: 'pl-list', role: 'listbox', tabindex: '0', 'aria-label': 'People, places and threads' }), tie = shape('svg', { class: 'pl-tie', 'aria-hidden': 'true' }), more = h('div', { class: 'pl-more', hidden: true });
  const closeBtn = closeButton(() => close(), { label: 'Close' });
  const el = calm(h('section', { class: 'people-page even', 'aria-label': 'People', hidden: true }, rule, list, tie, more, closeBtn), { fadeOnly: true }); o.page.append(el);

  // ---- who of them has a note of yours ----
  // The name is the way to it, and its picture stands under the name. Asked again whenever the names have been counted.
  let notes = {}, meeting = 0; const noteOf = (l) => (l.kind === 'people' && Object.hasOwn(notes, l.name) ? notes[l.name] : null), toNote = (n) => '#human-memory/n/' + enc(n.path);
  async function meet() {
    const mine = ++meeting, got = await o.api('GET', url + '/notes').then((r) => r.notes, () => null); if (mine !== meeting || !got || JSON.stringify(got) === JSON.stringify(notes)) return; notes = got; if (!open || !data || !rows.length) return;
    const was = more.contains(document.activeElement) ? document.activeElement : null, typed = more.querySelector('.pl-add'), alike = () => (was.matches('.pl-add') ? more.querySelector('.pl-add') : [...more.querySelectorAll('button, a')].find((b) => b.className === was.className && b.textContent === was.textContent) || list);
    const [words, at] = typed ? [typed.value, typed.selectionStart] : ['', 0]; settle(); const add = more.querySelector('.pl-add'); if (add && words) { add.value = words; add.setSelectionRange(at, at); } if (was) alike().focus({ preventScroll: true });   // what you were writing there goes on
  }

  // ---- what there is ----
  async function load() {
    const mine = ++asked, alike = (a, b) => a?.fresh && ['rev', 'chapters', 'lines', 'perhaps', 'offered'].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k])), fits = (d) => { if (mine !== asked || !open) return false; const drawn = rows.length && alike(data, d); data = d; meet(); if (d.unread && !told) { told = true; o.say(d.unread === 'part' ? 'Part of people.json could not be read.' : 'people.json could not be read.'); } if (!drawn) draw(); meetAgain(); return true; };
    try { const kept = await o.api('GET', url), all = odd.load().then(() => { if (open && data && data.lines.some((l) => odd.of(l).length)) draw(); }); if (!fits(kept)) return; await o.draft.save(); if (mine === asked && open) fits(await o.api('GET', url + '?now=1')); await all; } catch { if (mine === asked && open && !data) { list.replaceChildren(h('p', { class: 'pl-none' }, 'The names could not be read.')); } }
  }
  // people.json was written elsewhere: it is read again, but not while you write in a line here or press something.
  let down = false, waits = false; el.addEventListener('pointerdown', () => { down = true; addEventListener('pointerup', () => setTimeout(() => { down = false; }), { once: true }); }, true);
  const heard = onFiles('people', follow, o.id);
  function follow() {
    if (!open || waits) return; const at = document.activeElement;
    if (down || making || (el.contains(at) && at.value)) { waits = true; afterYou(700, () => { waits = false; follow(); }); return; }
    const next = (turn || Promise.resolve()).then(() => (open ? load() : null));
    turn = next;
    next.finally(() => { if (turn === next) turn = null; });
  }
  // What you say is kept at once, one thing after the other, and counted properly after. Each step back knows what it takes
  // back: when people.json has been changed since by another hand, that stands.
  let turn = null;
  const tell = (says, what, fresh) => {
    const run = () => keep(says(data.said), what, false, fresh);
    const next = turn ? turn.then(run) : run();
    turn = next;
    next.finally(() => { if (turn === next) turn = null; });
  };
  async function keep(said, what, undoing, fresh) {
    const was = data.said, mine = ++asked;
    const payload = { rev: data.rev, said };
    const ka = JSON.stringify(payload).length < 60000 ? { keepalive: true } : undefined;
    let r; try { r = await o.api('PUT', url, payload, ka); } catch (e) { o.say(e.status === 409 ? 'This was changed somewhere else.' : 'It could not be kept.'); making = null; load(); return; }
    data = { ...data, rev: r.rev, said: r.said }; if (!undoing) { before.push({ was, rev: r.rev }); if (what) o.say(what, { word: 'Undo', fn: () => back() }); else o.hush(); /* an Undo that still stood there was for the change before */ } else { const last = before.findLast((s) => !s.back); if (last) last.rev = r.rev; } count(mine, fresh);
  }
  let making = null;   // a thread you have just named: it stays open while its line is looked for
  async function count(mine, fresh) {
    try { const now = await o.api('GET', url + '?now=1'); if (mine === asked && open) { data = now; meet(); if (!fresh || fresh === making) making = null; if (fresh && !now.lines.some((l) => l.name === fresh && hitsOf(l).length)) o.say(`“${fresh}” is not in the text yet.`); draw(); } } catch { /* the lines stay as they are until the next time */ }
  }
  function back() {
    const run = () => { const step = before.pop(); if (!step) return; o.hush(); if (step.back) return step.back(); if (step.rev === data.rev) return keep(step.was, '', true); before.splice(0, before.length, ...before.filter((s) => s.back)); o.say('This was changed somewhere else.'); };
    const next = turn ? turn.then(run) : Promise.resolve().then(run);
    turn = next;
    next.finally(() => { if (turn === next) turn = null; });
    list.focus({ preventScroll: true });
  }

  // The name that is open is never cut short: smaller where the page is narrow, then over two lines.
  function entire(r) {
    const u = geo.u, e = r.label, may = r.x[0] - 14 * u - geo.edge, big = parseFloat(getComputedStyle(e).fontSize), wide = e.scrollWidth + 2, size = (px) => { e.style.fontSize = px + 'px'; }; e.style.maxWidth = may + 'px';
    if (wide <= may) return; if (big * may / wide >= 26 * u || !/[\s-]/.test(r.l.name)) { size(Math.max(geo.name, big * may / wide)); if (e.scrollWidth <= may + 1) return; }
    const lines = document.createRange(); lines.selectNodeContents(e); e.classList.add('two'); for (let px = 26 * u; ; px -= u) { size(Math.max(geo.name, px)); if (px <= geo.name) { e.style.overflowWrap = 'anywhere'; if (lines.getClientRects().length > 2) e.style.maxHeight = 50 * u + 'px'; return; } if ((e.scrollWidth <= may + 1 && lines.getClientRects().length < 3)) return; }
  }

  // ---- where everything goes ----
  function measure() {
    const W = o.page.clientWidth, H = o.page.clientHeight, u = o.scale(), chapters = data.chapters.filter((c) => sectionOf(st(), 'chapter', Number(c.n))), all = chapters.reduce((n, c) => n + Math.max(1, c.size), 0); let at = 0; const start = new Map(); for (const c of chapters) { start.set(c.n, { from: at / all, long: Math.max(1, c.size) / all }); at += Math.max(1, c.size); }
    geo = { W, H, u, chapters, start, right: W - (W < 760 * u ? 42 : 52) * u, edge: (W < 760 * u ? 42 : 52) * u, ink: document.createElement('canvas').getContext('2d') };
  }
  const place = (n, offset) => { const c = geo.start.get(n), size = Math.max(1, geo.chapters.find((x) => x.n === n).size); return c.from + c.long * Math.min(1, offset / size); }, X = (f) => geo.left + f * (geo.right - geo.left);
  const wideIn = (cls) => { const x = h('span', { class: cls }, 'M'); list.append(x); const s = getComputedStyle(x), font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`, probe = h('span', { class: cls }, 'Hamburgefonstiv'); list.append(probe); geo.ink.font = font; const by = probe.getBoundingClientRect().width / Math.max(1, geo.ink.measureText('Hamburgefonstiv').width); x.remove(); probe.remove(); return (t) => { geo.ink.font = font; return geo.ink.measureText(t).width * by; }; };

  // Which get a line: those who are most on the page, and any you have drawn out. The others stand after them as names.
  function choose() {
    const u = geo.u, by = Object.fromEntries(KINDS.map((k) => [k, data.lines.filter((l) => l.kind === k && hitsOf(l).length)])), small = wideIn('pl-small'), across = geo.right - geo.edge, runs = {};
    const tall = (names) => { let x = 0, n = 1; for (const w of names) { const wide = small(w) + 22 * u; if (x + wide > across) { n++; x = 0; } x += wide; } return n; };
    const need = (k, taken) => { const rest = by[k].filter((l) => !taken.has(l)).map((l) => l.name), extra = k === 'threads' ? [...data.offered.map((x) => x.name), 'Another thread'] : [], n = rest.length + extra.length ? tall([...rest, ...extra]) : 0; return whole === k ? n : Math.min(n, k === 'people' ? 2 : 1); };
    const free = geo.H - (TOP + FOOT) * u - 2 * 16 * u; const more = geo.W >= 900 * u ? 0 : data.lines.some((l) => odd.of(l).length) ? 104 : ASK; let lines = Math.max(4, Math.floor((free - (ROOM + more) * u) / (PITCH * u))), pick = null;
    for (; lines >= 3; lines--) {
      const n = { threads: Math.min(by.threads.length, Math.max(2, Math.round(lines * .26))), places: Math.min(by.places.length, Math.max(2, Math.round(lines * .28))) }; n.people = Math.min(by.people.length, Math.max(1, lines - n.threads - n.places)); let left = lines - n.people - n.places - n.threads; for (const k of ['places', 'threads', 'people']) { const add = Math.min(Math.max(0, left), by[k].length - n[k]); n[k] += add; left -= add; }
      const taken = new Set(); for (const k of KINDS) { const mine = by[k].filter((l) => l.name === on || drawn.has(l.name) || odd.of(l).length).slice(0, n[k]); for (const l of [...mine, ...by[k].filter((l) => !mine.includes(l))].slice(0, n[k])) taken.add(l); } pick = taken; let used = taken.size * PITCH * u; for (const k of KINDS) { runs[k] = need(k, taken); used += runs[k] * 24 * u + (runs[k] ? 6 * u : 0); } if (used <= free) break;
    }
    return { by, pick, runs, small, across };
  }
  const hitsOf = (l) => Object.keys(l.at).filter((n) => geo.start.has(n)).sort((a, b) => geo.start.get(a).from - geo.start.get(b).from).flatMap((n) => l.at[n].map((off) => ({ n, off, f: place(n, off) })));

  // ---- drawing it ----
  function draw(plain) {
    if (!open || !data || !o.page.clientWidth) return; const coming = !plain && o.coming?.('strand'); if (coming) { coming.then(() => draw(), () => draw(true)); return; }   // a theme you have just changed to: its own line first
    const was = document.activeElement, field = el.contains(was) && was.matches('input') && [was.className, was.value], held = more.contains(was), old = stop !== null && rows.find((r) => !r.run && r.l.name === on), stood = old && typeof old.stops[stop] === 'number' ? old.hits[old.stops[stop]] : null; measure(); const u = geo.u, { by, pick, runs, small, across } = choose(), name = wideIn('pl-name'); rows = []; const lines = [];
    for (const k of KINDS) { const mine = by[k].filter((l) => pick.has(l)).map((l) => ({ l, kind: k, hits: hitsOf(l) })).sort((a, b) => a.hits[0].f - b.hits[0].f); lines.push(...mine); rows.push(...mine); const rest = by[k].filter((l) => !pick.has(l)), offers = k === 'threads' ? data.offered : []; if (rest.length || offers.length || (k === 'threads' && data.lines.length)) rows.push({ run: k, rest, offers }); }
    // The names stand before their lines, so the lines begin where the longest of them leaves room.
    let left = Math.min(geo.W * .17, 210 * u); for (const r of lines) { const f = r.hits[0].f, wants = Math.min(name(r.l.name), geo.W * .3) + 14 * u + geo.edge; if (f < .6) left = Math.max(left, (wants - f * geo.right) / (1 - f)); } geo.left = Math.min(left, geo.W * .36);
    const sigma = (geo.right - geo.left) * (geo.chapters.length > 6 ? .0061 : .011); let most = 0; for (const r of lines) { r.x = r.hits.map((x) => X(x.f)); r.dens = thickness(r.x, sigma); for (let x = r.x[0]; x <= r.x.at(-1); x += 4 * u) most = Math.max(most, r.dens(x)); } const gain = Math.max(1.25, Math.min(3.1, 6.2 / Math.pow(Math.max(1, most), .62))) * u;
    list.replaceChildren(); let i = 0; for (const r of rows) {
      if (r.run) { drawRun(r, runs[r.run], small, across); continue; } r.half = (x) => Math.min(6.4 * u, gain * Math.pow(r.dens(x), .62)); r.pairs = odd.of(r.l).map((p) => ({ ...p, x: X(place(p.first.n, p.first.off)), far: X(place(p.second.n, p.second.off)) })); r.stops = inLine(r, [...stops(r.x, r.dens, 15 * u), ...r.pairs]); r.label = h('span', { class: 'pl-name' }, r.l.name); const svg = shape('svg', { class: 'pl-strand', 'aria-hidden': 'true' }), g = shape('g'); svg.append(g);
      r.el = h('div', { class: 'pl-line is-' + r.kind, role: 'option', id: 'pl-' + i++, 'aria-selected': 'false', 'aria-label': inWords(r) }, r.label, svg); r.el._r = r; list.append(r.el); o.slot('strand', g, { from: r.x[0], to: r.x.at(-1), hits: r.x, half: r.half, seed: seedOf(r.l.name), unit: u, kind: r.kind, scale: u }, yarn); for (const p of r.pairs) svg.append(shape('path', { class: 'pl-odd', 'data-agent': p.d.agent, d: `M${p.x.toFixed(1)} ${-10 * u}v${20 * u}M${p.far.toFixed(1)} ${-10 * u}v${20 * u}` }));
    }
    if (lines.length) geo.name = parseFloat(getComputedStyle(lines[0].label).fontSize); const none = !lines.length && data.fresh; if (none) list.append(h('p', { class: 'pl-none' }, 'Nobody is named yet.'), h('div', { class: 'pl-first' }, naming('Name', 'people'))); list.ariaDescription = none ? 'Nobody is named yet.' : null; if (on && on !== making && !lines.some((r) => r.l.name === on)) on = null; const same = stood && lines.find((r) => r.l.name === on); if (same) { const i = into(same, stood.n), k = same.stops.findIndex((s) => typeof s === 'number' && same.hits[s].n === stood.n && same.hits[s].off === stood.off); stop = k >= 0 ? k : i >= 0 ? i : null; } ruler(); settle(); const again = field && el.querySelector('.' + field[0]); if (again) { again.value = field[1]; again.focus({ preventScroll: true }); } else if (held || field) list.focus({ preventScroll: true });
  }
  // Going along a line you meet the places where it is thick, and the pairs that do not agree where the first of the two stands.
  const inLine = (r, all) => { const x = (s) => (typeof s === 'number' ? r.x[s] : s.x); return all.sort((a, b) => x(a) - x(b)); }, first = (r) => { const pair = r.stops.findIndex((s) => typeof s !== 'number'); return pair < 0 ? near(r) : pair; }, roomOf = (r) => (typeof r.stops[stop] !== 'number' ? ROOM + (tight() ? 104 : 0) : ROOM + ((tight() || r.below === stop) && asks(r) ? ASK : 0)) * geo.u, tight = () => geo.right - geo.left < 700 * geo.u, asks = (r) => odd.who.length > 0 && r.hits.length > 1;
  // Every place in a chapter is one to stop at once you are in it. -> the first of them, or -1
  function into(r, n) { const its = r.hits.flatMap((x, i) => (x.n === n && !r.stops.includes(i) ? [i] : [])); if (its.length) r.stops = inLine(r, [...r.stops, ...its]); return r.stops.findIndex((s) => typeof s === 'number' && r.hits[s].n === n); }
  // Opened, a name shows the chapter you write in, or the last one before it where it stands, or where it enters.
  function near(r) { const s = section(st(), indexAt(st(), st().selection.main.head)), i = s ? geo.chapters.findLastIndex((c) => sectionOf(st(), 'chapter', Number(c.n))?.i <= s.i) : -1, c = geo.chapters.slice(0, i + 1).findLast((c) => r.hits.some((x) => x.n === c.n)); return c ? into(r, c.n) : 0; }
  // The open one in the chapter of this number. True if it is there.
  function chapter(k) { const r = rows.find((x) => !x.run && x.l.name === on), c = geo.chapters[k - 1], i = r && c ? into(r, c.n) : -1; if (i < 0) return false; stop = i; settle(); return true; }
  const seedOf = (s) => { let n = 7; for (const c of s) n = (n * 31 + c.codePointAt(0)) % 997; return n; };
  function drawRun(r, high, small, across) {
    const u = geo.u, items = [...r.rest.map((l) => ({ l, name: l.name })), ...r.offers.map((x) => ({ offer: x, name: x.name }))]; r.el = h('div', { class: 'pl-run is-' + r.run, role: 'presentation' }); r.names = []; let x = 0, row = 1; const last = r.run === 'threads' ? small('Another thread') + 40 * u : 0, room = (wide, tail) => { if (x + wide > across) { if (row >= high) return false; row++; x = 0; } if (row >= high && x + wide + tail > across) return false; x += wide; return true; };
    for (const [i, it] of items.entries()) { const left = items.length - i - 1; if (!room(small(it.name) + 22 * u, (left && whole !== r.run ? small(left + ' more') + 26 * u : 0) + last)) { r.hidden = items.slice(i); break; } it.run = r; it.el = h('span', { class: 'pl-small' + (it.offer ? ' offer' : ''), role: 'option', id: `pl-${r.run}-${i}`, 'aria-selected': 'false' }, it.name); it.el._it = it; r.names.push(it); r.el.append(it.el); }
    if (r.hidden || whole === r.run) r.el.append(h('button', { type: 'button', class: 'pl-all', onclick: () => { whole = whole === r.run ? null : r.run; on = null; draw(); list.focus({ preventScroll: true }); } }, whole === r.run ? 'Fewer' : r.hidden.length + ' more'));
    if (r.run === 'threads') { r.el.append(naming('Another thread', 'threads')); }
    if (!items.length) r.el.style.paddingLeft = geo.left + 'px'; r.high = Math.max(high, 1); list.append(r.el);
  }
  const DRAFT_KEY = 'people.draft.' + o.id;
  const readDraft = () => { const d = o.store?.get(DRAFT_KEY, null); return d && typeof d === 'object' ? d : {}; };
  const writeDraft = (patch) => {
    const next = { ...readDraft(), ...patch };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    o.store?.set(DRAFT_KEY, Object.keys(next).length ? next : null);
  };
  const naming = (word, kind) => {
    const saved = readDraft().newText || '';
    const f = h('input', {
      type: 'text', class: 'pl-new', 'aria-label': word, placeholder: word, autocomplete: 'off', maxlength: '120',
      oninput: () => writeDraft({ newText: f.value }),
      onkeydown: (e) => {
        if (e.key === 'Enter' && f.value.trim()) {
          e.preventDefault(); e.stopPropagation();
          writeDraft({ newText: '' });
          take(f.value.trim(), kind);
        }
      },
    });
    if (saved) f.value = saved;
    return f;
  };
  // Something that is no line yet becomes a thread, or somebody, because you say so.
  function take(name, kind = 'threads') { const there = data.lines.find((l) => [l.name, ...l.also].some((n) => same(n, name))); on = there ? there.name : name; drawn.add(on); if (there) { draw(); list.focus({ preventScroll: true }); return; } making = name; tell((said) => isA(said, { name, also: [], kind }, kind), '', name); list.focus({ preventScroll: true }); }

  const no = (n) => geo.chapters.findIndex((c) => c.n === n) + 1;
  function ruler() {
    const u = geo.u, top = 46 * u, n = geo.chapters.length; rule.setAttribute('width', geo.W); rule.setAttribute('height', 70 * u); const step = [1, 2, 5, 10, 20, 50, 100].find((s) => (geo.right - geo.left) / Math.max(1, n / s) > 52 * u) || 200, out = []; let shown = -99;
    if (n > 1) geo.chapters.forEach((c, i) => { const x = X(geo.start.get(c.n).from), ten = i === 0 || (i + 1) % step === 0; out.push(shape('path', { d: `M${x.toFixed(1)} ${top}v${(ten ? 9 : 4) * u}`, opacity: ten ? .7 : .38 })); if (ten && x - shown > 24 * u && x < geo.right - 8 * u) { shown = x; const t = shape('text', { x: x.toFixed(1), y: top - 8 * u, 'text-anchor': 'middle' }); t.textContent = String(i + 1); out.push(t); } });
    rule.replaceChildren(...out);
  }
  // Lines lie further apart while none is open. The open one makes room for its place, and those who are only names step back.
  function settle() {
    const u = geo.u, lines = rows.filter((r) => !r.run), opened = lines.find((r) => r.l.name === on); if (opened && (stop === null || !(stop in opened.stops))) stop = first(opened); const runs = opened ? 0 : rows.filter((r) => r.run).reduce((n, r) => n + (r.high * 24 + 6) * u, 0), gaps = 16 * u * Math.max(0, new Set(lines.map((r) => r.kind)).size - 1), room = geo.H - (TOP + FOOT) * u - runs - gaps, pitch = Math.max(PITCH * u, Math.min((lines.length < 9 ? 62 : 40) * u, opened ? (room - roomOf(opened)) / Math.max(1, lines.length - 1) : room / Math.max(1, lines.length))); const air = opened ? Math.max(0, Math.min(20 * u, room - 12 * u - roomOf(opened) - pitch * (lines.length - 1))) : 0; let y = TOP * u, last = null; list.classList.toggle('one', !!opened);   // air: what is open stands clear of the next line where the page has room
    for (const r of rows) { const kind = r.kind || r.run; if (last && kind !== last) y += 16 * u; last = kind; if (r === opened) y += 12 * u; r.y = y; r.el.style.transform = `translateY(${y.toFixed(1)}px)`; if (r.run) { r.el.toggleAttribute('inert', !!opened); if (!opened) y += (r.high * 24 + 6) * u; continue; } r.el.classList.toggle('on', r === opened); r.el.classList.toggle('noted', !!noteOf(r.l)); r.label.style.right = geo.W - r.x[0] + (r === opened ? 14 : 10) * u + 'px'; r.el.setAttribute('aria-selected', String(r === opened)); y += r === opened ? roomOf(r) + air : pitch; }
    for (const r of lines) { Object.assign(r.label.style, { fontSize: '', overflowWrap: '', maxHeight: '', maxWidth: r.x[0] - 10 * u - geo.edge * .5 + 'px' }); r.label.classList.remove('two'); if (r === opened) entire(r); }
    if (opened) { list.setAttribute('aria-activedescendant', opened.el.id); detail(opened); } else { list.removeAttribute('aria-activedescendant'); more.hidden = true; tie.replaceChildren(); }
  }

  // ---- the open one: where it is, the place you are at in it, and what you say of it ----
  function passage(l, { n, off, long: given }, most = 190) {
    const s = sectionOf(st(), 'chapter', Number(n)); if (!s) return null; const t = bodyOf(st(), s), names = [bare(l.name), ...l.also.map(bare)].sort((a, b) => b.length - a.length), here = names.find((x) => t.slice(off, off + x.length).replace(/\s/g, ' ').toLowerCase() === x.toLowerCase()), long = given || (here ? here.length : /^[\p{L}\p{M}\p{N}'’\-]*/u.exec(t.slice(off, off + 60))[0].length); if (!long) return null;
    const end = off + long, stopAt = /[.!?…]["”’)*_]*\s+|\n\s*\n/g; let a = Math.max(0, off - 400), b = Math.min(t.length, end + 400), cutA = a > 0, cutB = b < t.length; const head = t.slice(a, off); for (const m of head.matchAll(stopAt)) { a = off - head.length + m.index + m[0].length; cutA = false; } const tail = new RegExp(stopAt.source).exec(t.slice(end, b)); if (tail) { b = end + tail.index + tail[0].trimEnd().length; cutB = false; }
    let pre = clean(t.slice(a, off)), post = clean(t.slice(end, b)); if (pre.length + post.length > most) { const keep = Math.max(50, Math.min(pre.length, most - Math.min(post.length, 70))); if (pre.length > keep) { pre = pre.slice(-keep).replace(/^\S*\s/, ''); cutA = true; } if (pre.length + post.length > most) { post = post.slice(0, most - pre.length).replace(/\s\S*$/, ''); cutB = true; } }
    return { s, pos: s.body + off, long, pre: (cutA ? '… ' : '') + pre.trimStart(), word: clean(t.slice(off, end)), post: post.trimEnd() + (cutB ? ' …' : '') };
  }
  const runsOf = (r) => { const out = []; for (const n of new Set(r.hits.map((x) => x.n))) { const k = no(n), l = out.at(-1); if (l && l[1] === k - 1) l[1] = k; else out.push([k, k]); } return out; };
  function detail(r) {
    const u = geo.u, l = r.l, pair = typeof r.stops[stop] === 'number' ? null : r.stops[stop], y = r.y, known = noteOf(l), aside = known && geo.left - geo.edge < 156 * u, right = geo.right - (aside ? 98 * u : 0), left = geo.left + 40 * u, room = right - left, two = !!pair && !tight(), wide = Math.min((two ? 400 : 430) * u, two ? (room - 44 * u) / 2 : room), within = (x, a, b) => Math.max(Math.min(a, b), Math.min(x - 40 * u, b)), hit = !pair && r.hits[r.stops[stop]];
    const hung = (pair ? [{ at: pair.first, x: pair.x }, { at: pair.second, x: pair.far }] : [{ at: hit, x: X(hit.f) }]).map((s, i, all) => ({ ...s, px: two ? 0 : within(s.x, left, right - wide), k: no(s.at.n), p: passage(l, s.at) })); if (two) { hung[0].px = within(hung[0].x, left, right - 2 * wide - 44 * u); hung[1].px = within(hung[1].x, hung[0].px + wide + 44 * u, right - wide); } else if (pair) hung[1].px = hung[0].px; const here = new Set(hung.map((s) => s.k)), k = hung[0].k;
    const jump = (n) => { clearTimeout(typing); typed = ''; stop = into(r, n); settle(); list.focus({ preventScroll: true }); }, num = (i) => h('button', { type: 'button', tabindex: '-1', class: here.has(i) ? 'here' : '', onclick: () => jump(geo.chapters[i - 1].n) }, String(i));
    const index = h('div', { class: 'pl-index' }, ...(geo.chapters.length > 1 ? runsOf(r).flatMap(([a, b], i, all) => { const comma = i < all.length - 1 ? ',' : ''; return b > a + 1 ? [h('span', null, num(a), '–', num(b), comma), ' '] : b > a ? [h('span', null, num(a), ','), ' ', h('span', null, num(b), comma), ' '] : [h('span', null, num(a), comma), ' ']; }) : [])); const inside = runsOf(r).some(([a, b]) => k > a && k < b); if (inside) index.append(' ', h('span', { class: 'here' }, `(${k})`));
    for (const s of hung) if (s.p) { const title = o.nameOf(s.p.s); s.el = h('button', { type: 'button', class: 'pl-passage', title: s === hung[0] ? 'Go there (Enter)' : 'Go there', onclick: () => leave(s.p) }, h('span', { class: 'pl-where' }, o.essay || title === 'Chapter ' + s.k ? title : s.k + '  ' + title), h('span', { class: 'pl-words', dir: 'auto' })); }
    const kinds = h('div', { class: 'pl-kinds', role: 'radiogroup', 'aria-label': 'What it is' }, ...KINDS.map((kind) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(kind === l.kind), onclick: () => { if (kind !== l.kind) { on = l.name; drawn.add(on); tell((said) => isA(said, l, kind), `${l.name}: a ${ONE[kind].toLowerCase()}.`); } } }, ONE[kind])));
    const draftAdd = readDraft();
    const add = h('input', {
      type: 'text', class: 'pl-add', 'aria-label': 'Also called', placeholder: 'Also called', autocomplete: 'off', maxlength: '120',
      oninput: () => writeDraft(add.value ? { addFor: l.name, addText: add.value } : { addFor: '', addText: '' }),
      onkeydown: (e) => {
        if (e.key !== 'Enter' || !add.value.trim()) return;
        e.preventDefault(); e.stopPropagation();
        writeDraft({ addFor: '', addText: '' });
        joined(l, add.value.trim());
      },
    });
    if (draftAdd.addFor === l.name && draftAdd.addText) add.value = draftAdd.addText;
    const maybe = data.perhaps.filter((x) => x.includes(l.name)).map((x) => x.find((n) => n !== l.name)), also = h('div', { class: 'pl-also' }, ...l.also.map((n) => h('span', { class: 'pl-other' }, n, h('button', { type: 'button', 'aria-label': `${n} is not ${l.name}`, title: 'Not the same', onclick: () => tell((said) => areTwo(said, l, n), `${n} is not ${l.name}.`) }, '×'))), ...maybe.map((n) => h('span', { class: 'pl-other maybe' }, h('button', { type: 'button', class: 'yes', 'aria-label': `${n} is ${l.name}`, title: 'The same', onclick: () => joined(l, n) }, n + '?'), h('button', { type: 'button', 'aria-label': `${n} is not ${l.name}`, title: 'Not the same', onclick: () => tell((said) => areTwo(said, l, n), `${n} is not ${l.name}.`) }, '×'))), add);
    const never = h('button', { type: 'button', class: 'pl-never', onclick: () => { on = null; tell((said) => noName(said, l), `${l.name} is left out.`); list.focus({ preventScroll: true }); } }, 'Not a name'), acts = h('div', { class: 'pl-acts' }, also, !known && o.newNote && l.kind !== 'threads' ? h('button', { type: 'button', onclick: () => o.newNote(l.name, l.kind) }, 'New note') : null, kinds, never), ask = pair ? signed(pair, l) : asks(r) ? asking(l) : null;
    const plate = known ? h('a', { class: 'pl-face', href: toNote(known), 'aria-label': `${l.name}, your note` }, face(known.title || l.name, known.picture)) : null;
    more.replaceChildren(plate || '', index, ...hung.map((s) => s.el || ''), ask || '', pair ? '' : acts); more.hidden = false; const set = (e, s) => Object.assign(e.style, s); const by = plate && !aside ? 98 * u : 0; if (plate) set(plate, { left: (aside ? geo.right - 84 * u : geo.edge) + 'px', top: y + 34 * u + 'px' }); set(index, { left: geo.edge + by + 'px', top: y + 34 * u + 'px', width: Math.max(90 * u, geo.left - geo.edge + 14 * u - by) + 'px' }); index.classList.toggle('many', index.scrollHeight > 139 * u); let top = y + 38 * u; for (const s of hung) if (s.el) { set(s.el, { left: s.px + 'px', top: (s.top = top) + 'px', width: wide + 'px' }); const text = s.el.lastChild; let p = s.p; for (let most = 190; ; most -= 20) { text.replaceChildren(p.pre, h('u', null, p.word), p.post); if (text.offsetHeight < 84 * u || most < 60) break; p = passage(l, s.at, most - 20); } if (pair && !two) top += s.el.offsetHeight + 10 * u; }
    const last = hung.at(-1), end = (s) => s.top + s.el.offsetHeight, actsAt = y + roomOf(r) - 48 * u; set(acts, { left: left + 'px', top: actsAt + 'px', right: geo.W - geo.right + 'px' });
    if (ask && pair) set(ask, { left: last.px + 16 * u + 'px', top: (last.el ? end(last) + 5 * u : top) + 'px', width: wide - 16 * u + 'px' }); else if (ask) { const after = hung[0].px + wide + 30 * u, free = right - after, needs = ask.offsetWidth; if (!tight() && r.below !== stop && Math.max(free, hung[0].px - left - 14 * u) < needs) { r.below = stop; return settle(); }      // neither side has room: it stands in a row of its own
      if (tight() || r.below === stop) set(ask, { left: left + 'px', top: actsAt - 28 * u + 'px' }); else if (free >= needs) set(ask, { right: geo.W - right + 'px', top: y + 38 * u + 'px' }); else set(ask, { left: left + 'px', top: y + 38 * u + 'px' }); }
    tie.setAttribute('width', geo.W); tie.setAttribute('height', geo.H); tie.replaceChildren(...hung.filter((s) => s.el).map(({ x, px, top: t, el: w }, i) => shape('path', { d: i && !two ? `M${px.toFixed(1)} ${t + 8 * u}V${t + w.offsetHeight}` : `M${x.toFixed(1)} ${y + 9 * u}C${x.toFixed(1)} ${y + 32 * u} ${px.toFixed(1)} ${y + 20 * u} ${px.toFixed(1)} ${y + 46 * u}V${t + w.offsetHeight}` })));
  }
  // Who says that the two do not agree, and about what; and your word that they need not.
  const signed = ({ d }, l) => h('div', { class: 'pl-by' }, h('span', { class: 'pl-who', 'data-agent': d.agent }, o.agents.nameOf(d.agent), d.about ? h('i', null, ' · ' + d.about) : ''), h('button', { type: 'button', title: 'This is meant (Del)', onclick: () => meant(d) }, 'This is meant'));
  function meant(d) { odd.settle(d, 'meant'); before.push({ back() { odd.settle(d, 'open'); if (open) openOne(d.name); } }); o.say('Put away.', { word: 'Undo', fn: () => back() }); list.focus({ preventScroll: true }); }
  // Asking somebody to look for it, about this one name.
  const asking = (l) => { const run = odd.run; if (run) return run.name === l.name ? h('div', { class: 'pl-ask' }, h('span', { role: 'status' }, run.text), h('button', { type: 'button', onclick: () => { run.stop(); list.focus({ preventScroll: true }); } }, 'Stop')) : null; return h('div', { class: 'pl-ask', role: 'group', 'aria-label': 'Look for contradictions' }, h('span', null, 'Look for contradictions'), ...odd.who.map((id) => h('button', { type: 'button', 'data-agent': id, 'aria-label': `${o.agents.nameOf(id)}: look for contradictions about ${l.name}`, onclick: () => { odd.ask(l.name, id); list.focus({ preventScroll: true }); } }, o.agents.nameOf(id)))); };
  function joined(l, name) { const other = data.lines.find((x) => x !== l && [x.name, ...x.also].some((n) => same(n, name))); on = l.name; drawn.add(on); if (other) tell((said) => areOne(said, l, other), `${other.name} is ${l.name}.`); else tell((said) => alsoCalled(said, l, name), ''); list.focus({ preventScroll: true }); }
  // Open at whom you ask for: the name chosen in the text, or the one you went from to a place in it.
  let left = null, wanted = null; const picked = () => { const { from, to } = st().selection.main; return to > from && to - from < 80 ? bare(st().sliceDoc(from, to).trim()) : ''; };
  function meetAgain() { if (!wanted || !data) return; if (on || small) { wanted = null; return; } const l = wanted.map((w) => w && data.lines.find((x) => [x.name, ...x.also].some((n) => same(bare(n), w)))).find(Boolean); if (l) { wanted = null; openOne(l.name); } }
  function leave(p) { left = on; close(true, { stay: true }); o.go(p.pos, { to: p.pos + p.long }); }
  // The same in words: “Ahab, from chapter 28 to the end, most in 36 to 48”.
  function inWords(r) {
    const all = geo.chapters.length, word = o.essay ? 'section' : 'chapter', a = no(r.hits[0].n), b = no(r.hits.at(-1).n), n = r.hits.length, times = n === 1 ? 'once' : o.num(n) + ' times', odds = r.pairs.length ? `, ${r.pairs.length === 1 ? 'one contradiction' : r.pairs.length + ' contradictions'}` : ''; if (all < 2) return `${r.l.name}, ${times}${odds}`; if (a === b) return `${r.l.name}, ${times}, in ${word} ${a}${odds}`;
    const count = Array(all + 1).fill(0); for (const x of r.hits) count[no(x.n)]++; let best = [a, b]; for (let i = a, j = a, sum = 0; j <= b; j++) { sum += count[j]; while (sum - count[i] >= n * .4) sum -= count[i++]; if (sum >= n * .4 && j - i < best[1] - best[0]) best = [i, j]; }
    return `${r.l.name}, ${a === 1 ? 'from the beginning' : `from ${word} ${a}`} to ${b === all ? 'the end' : `${word} ${b}`}` + (best[1] - best[0] < (b - a) * .7 ? `, most in ${best[0] === best[1] ? best[0] : best[0] + ' to ' + best[1]}` : '') + odds;
  }

  // ---- by keyboard, by mouse ----
  function openOne(name, at = null) { const l = data.lines.find((x) => x.name === name); on = name; stop = at; whole = null; if (l && !rows.some((r) => r.l === l)) { drawn.add(name); o.store.set(KEPT, [...drawn].slice(-24)); draw(); } else settle(); }
  const walk = () => rows.flatMap((r) => (r.run ? (r.names.length ? [r] : []) : [r])); let small = null;   // small: the name you are at in a run
  function point(it) { small?.el.classList.remove('here'); small?.el.setAttribute('aria-selected', 'false'); small = it; if (!it) return; it.el.classList.add('here'); it.el.setAttribute('aria-selected', 'true'); list.setAttribute('aria-activedescendant', it.el.id); }
  const at = () => (small ? small.run : rows.find((r) => !r.run && r.l.name === on)), draws = (it) => { point(null); if (it.offer) take(it.name); else openOne(it.name); };
  function step(d) { const all = walk(), i = all.indexOf(at()), r = all[i < 0 ? (d > 0 ? 0 : all.length - 1) : Math.max(0, Math.min(all.length - 1, i + d))]; if (!r || r === at()) return; point(null); if (r.run) { on = null; settle(); point(r.names[0]); } else openOne(r.l.name); }
  function jumpTo(letters) { if (on && !small && /^\d+$/.test(letters)) return void chapter(Number(letters)); const name = [...rows.filter((r) => !r.run).map((r) => r.l), ...rows.filter((r) => r.run).flatMap((r) => r.rest)].find((l) => bare(l.name).toLowerCase().startsWith(letters)); if (name) { point(null); openOne(name.name); } }
  let atFirst = null; const absent = (k) => o.say(`${on} is not in chapter ${k}.`);   // atFirst: where you were before the 1 of 12, which is a chapter too
  const here = (k) => rows.find((x) => !x.run && x.l.name === on)?.hits.some((x) => x.n === geo.chapters[k - 1]?.n);
  el.addEventListener('keydown', (e) => {
    const k = e.key, inList = e.target === list, done = () => { e.preventDefault(); e.stopPropagation(); }; if (k === 'Escape') { done(); if (e.target === closeBtn) return close(); if (!inList) return list.focus({ preventScroll: true }); if (small || on) { point(null); on = null; whole = null; return draw(); } return close(); }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z' && !e.target.matches('input')) { done(); return back(); } if (!inList || e.ctrlKey || e.metaKey || e.altKey || !data) return; const r = at();
    if (k === 'Backspace' && lettered) { done(); typed = typed.slice(0, -1); if (typed) jumpTo(typed); return; } if (k.length > 1 && k !== 'Shift') lettered = false; if (/^(?:Arrow|Home$|End$|Enter$)/.test(k)) { clearTimeout(typing); typed = ''; }   // after letters it takes back a letter, and puts nothing away
    if (k === 'ArrowDown' || k === 'ArrowUp') { done(); step(k === 'ArrowDown' ? 1 : -1); } else if (k === 'Home' || k === 'End') { done(); point(null); on = null; step(k === 'Home' ? 1 : -1); }
    else if ((k === 'ArrowRight' || k === 'ArrowLeft') && r) { done(); const d = k === 'ArrowRight' ? 1 : -1; if (small) point(r.names[Math.max(0, Math.min(r.names.length - 1, r.names.indexOf(small) + d))]); else { const n = Math.max(0, Math.min(r.stops.length - 1, stop + d)); if (n !== stop) { stop = n; settle(); } } }
    else if (k === 'Enter' && r) { done(); if (small) draws(small); else { const s = r.stops[stop], p = passage(r.l, typeof s === 'number' ? r.hits[s] : s.first); if (p) leave(p); } } else if ((k === 'Delete' || k === 'Backspace') && r && !small && typeof r.stops[stop] !== 'number') { done(); meant(r.stops[stop].d); } else if (k.length === 1 && k !== ' ') { done(); clearTimeout(typing); if (!typed) atFirst = r && !small ? r.stops[stop] : null; typed += k.toLowerCase(); lettered = true; typing = setTimeout(() => { if (on && /^\d+$/.test(typed) && !here(Number(typed))) { const i = at()?.stops?.indexOf(atFirst) ?? -1; if (i >= 0) { stop = i; settle(); } absent(Number(typed)); } typed = ''; }, 900); jumpTo(typed); }
  });
  list.addEventListener('click', (e) => {
    clearTimeout(typing); typed = '';   // what was typed is over: nothing leads back to where you were before it
    const it = e.target.closest('.pl-small')?._it; if (it) return draws(it); const r = e.target.closest('.pl-line')?._r; if (r && r.l.name === on && noteOf(r.l) && e.target.closest('.pl-name')) return more.querySelector('.pl-face')?.click(); if (!r) { const box = o.page.getBoundingClientRect(), k = on && e.clientY - box.top < 70 * geo.u ? geo.chapters.findLastIndex((c) => X(geo.start.get(c.n).from) - 3 * geo.u <= e.clientX - box.left) + 1 : 0; if (k) { if (!chapter(k)) absent(k); return; } /* on the scale of chapters the open one goes to that chapter */ if (!e.target.closest('.pl-run')) { point(null); if (on) { on = null; settle(); } } return; }
    const x = e.clientX - o.page.getBoundingClientRect().left; let near = 0; r.x.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(r.x[near] - x)) near = i; }); const p = r.pairs.find((q) => Math.min(Math.abs(q.x - x), Math.abs(q.far - x)) < 7 * geo.u), to = p || (x < r.x[0] - 4 ? null : near); if (typeof to === 'number') into(r, r.hits[to].n); point(null); openOne(r.l.name, to === null ? null : r.stops.indexOf(to)); list.focus({ preventScroll: true });
  });
  let closeOpts = null;
  function shut(quiet, opts) { if (!open) return; open = false; asked++; clearTimeout(typing); el.hidden = true; o.page.classList.remove('names'); o.onClose(quiet ? null : from, opts); }
  const reg = registerOverlay({ el, group: 'panel', dismissOutside: false, handleFocus: false, isOpen: () => open, onClose: ({ restoreFocus }) => { const opts = closeOpts; closeOpts = null; shut(restoreFocus === false, opts); } });
  function resize() { if (open) draw(); }
  function show(by) { from = by || null; open = true; told = false; typed = ''; lettered = false; el.hidden = false; reg.open({ from }); o.page.classList.add('names'); on = making = null; whole = null; small = null; list.replaceChildren(); rule.replaceChildren(); tie.replaceChildren(); more.hidden = true; wanted = [picked(), left && bare(left)]; left = null; if (data) { draw(); meetAgain(); } load(); list.focus({ preventScroll: true }); }
  function close(quiet, opts) { if (!open) return; closeOpts = opts || null; if (!reg.close({ reason: 'program', restoreFocus: !quiet })) { const o2 = closeOpts; closeOpts = null; shut(quiet, o2); } }
  // Keep unfinished names/aliases as local drafts on hide or unload; never commit them until Enter.
  function saveDraftFields() {
    if (!open) return;
    const addEl = more.querySelector('.pl-add');
    const newEl = list.querySelector('.pl-new');
    const patch = {};
    if (newEl) patch.newText = newEl.value || '';
    if (addEl && on) {
      patch.addFor = addEl.value ? on : '';
      patch.addText = addEl.value || '';
    }
    if (Object.keys(patch).length) writeDraft(patch);
  }
  const onPageHide = () => saveDraftFields();
  const onVis = () => { if (document.visibilityState === 'hidden') saveDraftFields(); };
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);

  return { el, show, close, resize, get open() { return open; }, destroy() { removeEventListener('pagehide', onPageHide); document.removeEventListener('visibilitychange', onVis); reg.destroy(); asked++; heard(); odd.destroy(); clearTimeout(typing); el.remove(); } };
}
