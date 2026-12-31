// Work asked of an agent, in the Studio: you ask beside the words, go on writing, and it comes back to the same place. What it
// changed stands in the text in its ink until you have been there; the thread beside it leads to each place, one press takes
// all of it back, and where you were writing in the same words, yours stand and its change waits.
import { StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '../vendor/codemirror/view.js';
import { altKey } from '../js/commands.js';
import { questionWords } from '../js/project-rules.js';
import { h } from '../js/dom.js';
import { announce } from '../js/pieces.js';
import { anchor, locate } from '../desk/passage.js';
import { indexAt, section, sectionOf, sections, structural } from '../studio/text.js';
import { move } from '../reader/margin.js';
import { makeAsking, mendsOf } from './asking.js';
import { arrived, called as calledBy, counted, drawnOf, entries, goesWith, handOf, eyeOf, inShort, makeBack, many, onWay, unseen, whoDid } from './back.js';
import { stretches, together } from './stand.js';
import { isIn, placeOf as near } from './near.js';
import { makeThread } from './thread.js';
import { leave } from './told.js';

const EDGE = 52; // Keep the finished slip clear of both fades on the writing page.
const LOOKED = 1600, NEAR = 2400;   // as many letters as a window shows of a page
// room: { id, api, root, store, view(), sides(), save(), follow(), say(text, act, long), to(pos), title(), worked(n), agents, agentName, gloss, go, slot, coming, scale(), narrow() }
export function makeAsked(room) {
  const url = `/api/manuscripts/${encodeURIComponent(room.id)}/asked`, put = StateEffect.define(); let dead = false, list = [], asking = null, due = false, timer = 0, loading = null, stale = false;
  const mine = new Set(), looked = new Set(), out = new Map(), shut = new Set(); let top = null, whole = null, left = null;   // mine: opened in this window; looked: changes you have been at in it, which stay in ink until you leave; top: of several at one place the one that is open; left: what was open when you asked for more, which makes room for what comes back; whole: the one that shows all of it also when you stand in one of its changes, until you go to another place
  const shown = (r) => !shut.has(r.id) && (mine.has(r.id) || (!r.seen && (r.state === 'running' || r.state === 'stopped' || unseen(r) || (r.state === 'done' && !entries(r).length))));

  // ---- in the text ----
  const cut = (id, agent) => Decoration.widget({ widget: new (class extends WidgetType { eq(o) { return o.id === id; } get id() { return id; } ignoreEvent() { return false; } toDOM() { return h('span', { class: 'ed-cut', 'data-agent': agent, 'data-id': id }); } })(), side: 1 });
  const field = StateField.define({
    create: () => [],
    update(l, tr) {
      for (const e of tr.effects) if (e.is(put)) return e.value; if (!tr.docChanged || !l.length) return l; const typed = !tr.annotation(structural), fresh = []; if (typed) tr.changes.iterChangedRanges((_a, _b, from, to) => { if (to > from) fresh.push([from, to]); });
      return l.flatMap((x) => { const from = tr.changes.mapPos(x.from, 1), to = tr.changes.mapPos(x.to, -1); if (x.from === x.to) return [{ ...x, from, to: from }]; if (to <= from) return []; let parts = [{ ...x, from, to }]; for (const [a, b] of fresh) parts = parts.flatMap((p) => (b <= p.from || a >= p.to ? [p] : [{ ...p, to: a }, { ...p, from: b }].filter((q) => q.to > q.from))); return parts; });      // what you write into it is yours
    },
    provide: (f) => EditorView.decorations.compute([f, 'selection'], (state) => { const cur = here(state); return Decoration.set(state.field(f).filter((x) => !x.place).map((x) => (x.about || x.seen ? Decoration.mark({ class: x.seen ? 'ed-seen' : 'ed-about', ...(x.seen && { attributes: { 'data-agent': x.by } }) }).range(x.from, x.to) : x.from === x.to ? cut(x.id, x.agent).range(x.from) : Decoration.mark({ class: 'ed-hand' + (x.id === cur ? ' here' : ''), attributes: { 'data-agent': x.agent, 'data-id': x.id } }).range(x.from, x.to))), true); }),
  });
  const marks = () => { const v = room.view(); return v ? v.state.field(field).filter((x) => x.agent) : []; };
  function here(state) { const p = state.selection.main; if (!p.empty) return null; const l = state.field(field, false) || []; return l.find((x) => x.agent && x.from <= p.head && x.to >= p.head)?.id || null; }
  /** Finds every change again in the text as it stands. */
  function mark() {
    const view = room.view(); if (!view || dead) return; const { state } = view, all = [];
    for (const r of list) if (shown(r)) for (const c of r.changes) { const id = r.id + '/' + c.id; if (!c.n || c.state !== 'made' || (c.seen && !looked.has(id))) continue; const s = sectionOf(state, 'chapter', c.n), l = s && stretches(state.doc.sliceString(s.body, s.end), c); for (const x of l || []) all.push({ id, agent: handOf(r, c), from: s.body + x.from, to: s.body + x.to }); }
    const old = state.field(field).filter((x) => x.place || (x.about && asking?.words) || (x.seen && out.has(x.seen) && !shut.has(x.seen) && (!out.get(x.seen).r.checkNotes || list.find(r => r.id === x.seen)?.found?.some(f => f.state === 'open' && spot(f.first) === x.from)))), { head } = state.selection.main; for (const r of list) if (shown(r) && placeOf(r) === null && !old.some((x) => x.place === r.id)) old.push({ place: r.id, from: head, to: head });       // about the whole novel: it stands where you are
    all.push(...old); view.dispatch({ effects: put.of(all.sort((a, b) => a.from - b.from || a.to - b.to)) });
  }

  const lay = (fn) => { const v = room.view(); v.dispatch({ effects: put.of(fn(v.state.field(field)).sort((a, b) => a.from - b.from || a.to - b.to)) }); };

  // ---- what there is ----
  async function load() {
    if (loading) { stale = true; return loading; } return loading = (async () => { do { stale = false; let got; try { got = (await room.api('GET', url)).asked; } catch { break; } if (dead) return; const was = new Map(list.map((r) => [r.id, r])); list = got; mark(); draw(); for (const r of got.toReversed()) { const o = was.get(r.id); if (o?.state === 'running' && r.state !== 'running') ended(r); } } while (stale); })().finally(() => { loading = null; });
  }
  const name = (r) => whoDid(r, room.agentName);
  const beside = (r) => { if (r.changes.some((c) => c.suggestion)) room.waiting(); };      // what waits stands in the text as every suggestion does
  function ended(r) { beside(r); if ([r.id, left].includes(top) || out.get(top)?.r.state !== 'done') { left = null; all(r); } if (r.state !== 'done') { if (r.problem) { const who = name(r); room.say(r.problem.startsWith(who) ? r.problem : `${who}: ${r.problem}`); } return; } const text = `${name(r)}: ${counted(r) || 'an answer'}.`; room.follow?.(); const it = out.get(r.id); if (it && inSight(it.el)) announce(text); else room.say(text, { word: 'See', fn: () => see(r.id) }); }
  const inSight = (el) => { const a = el.getBoundingClientRect(), b = room.root.getBoundingClientRect(); return el.isConnected && !el.hidden && a.height > 0 && a.top < b.bottom - 60 && a.bottom > b.top; };
  function see(id) { const r = list.find((x) => x.id === id); if (!r) return; shut.delete(id); mine.add(id); mark(); draw(); const at = marks().find((x) => x.id.startsWith(id + '/')); if (at) room.to(at.from); else { const p = placeOf(r); if (p !== null) room.to(p); } all(r); room.view()?.requestMeasure({ read() {}, write: () => room.sides()?.soon() }); if (room.narrow()) room.sides()?.tell?.(id); }
  const all = (r) => { top = whole = r.id; draw(); };

  // ---- beside the text ----
  function placeOf(r) { const { state } = room.view(), a = r.about, s = a.n && sectionOf(state, 'chapter', a.n); if (!s) return null; const i = a.part ? locate(state.doc.sliceString(s.body, s.end), a.part) : -1; return i < 0 ? s.name : s.body + i; }
  /** The change you are at, else the first one in sight, else where you asked. */
  function stands(r) {
    if (r.checkNotes) {
      const open = r.found?.filter(f => f.state === 'open');
      const followed = open?.find(f => f.id === out.get(r.id)?.followed);
      if (followed) return spot(followed.first);
      // A comparison may start many screens away. Keep the answer at the request
      // when the first finding is outside the rendered chapter.
      const pos = open?.length ? spot(open[0].first) : null;
      if (pos != null && room.view().coordsAtPos(pos)) return pos;
    }
    const view = room.view(), all = marks().filter((x) => x.id.startsWith(r.id + '/')), cur = here(view.state), at = all.find((x) => x.id === cur); if (at) return at.from; const box = view.scrollDOM.getBoundingClientRect(), a = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from, b = view.lineBlockAtHeight(view.scrollDOM.scrollTop + box.height * .8).to, near = all.find((x) => x.from >= a && x.from <= b); if (near) return near.from; const p = view.state.field(field).find((x) => x.place === r.id)?.from ?? placeOf(r); return p ?? all[0]?.from ?? null; }
  const wide = () => { const P = room.sides()?.P; if (!P) return 280; return room.narrow() ? 408 : P.left.getBoundingClientRect().width / (room.scale?.() || 1) - (parseFloat(getComputedStyle(P.left).getPropertyValue('--thr-in')) || 0); };
  const act = async (r, what, body) => { try { if (what === 'back' || what === 'take' || (r.checkNotes && what === 'go-on')) await room.save(); const { asked } = await room.api('POST', `${url}/${r.id}/${what}`, body || {}); list = list.map((x) => (x.id === asked.id ? asked : x)); if (what === 'back' || what === 'take') { mine.add(r.id); await room.follow?.(true); } beside(asked); if (asked.stayed?.length) room.say(`${many(asked.stayed.length, 'change')} stayed: you have written there since.`); mark(); draw(); return asked; } catch (e) { room.say(e.message || 'That did not work.'); return null; } };
  function away(r) { shut.add(r.id); mine.delete(r.id); mark(); draw(); room.api('POST', `${url}/${r.id}/seen`, {}).catch(() => {}); room.view().focus(); }
  const mending = new Set();
  function pointPair(r, f) {
    if (dead) return;
    const it = out.get(r.id);
    if (!it) return;
    f ||= it.r.found?.find(x => x.id === it.followed && x.state === 'open');
    const at = f && spot(f.first);
    const exact = at != null && room.view().state.sliceDoc(at, at + f.first.words.length) === f.first.words;
    lay(l => [...l.filter(x => x.seen !== r.id), ...(exact ? [{ seen: r.id, by: r.agent, from: at, to: at + f.first.words.length }] : [])]);
    room.sides()?.soon();
  }
  async function correct(r, f, side) {
    if (mending.has(r.id)) return;
    mending.add(r.id);
    try {
      if (!await room.save()) throw new Error('The chapter is not saved yet.');
      const s = f[side], about = { ...(s.n ? { n: s.n } : { path: s.path }), part: s };
      const { asked } = await room.api('POST', url, {
        agent: r.agent, about, ask: s.n ? 'Change the chapter to agree with the note.' : 'Change the note to agree with the chapter.',
        correct: { id: f.id, side }, mends: r.id, reads: { chapters: [f.first.n], notes: [f.second.path] },
      });
      if (dead) return;
      top = whole = asked.id; mine.add(asked.id); await load();
    } catch (e) { room.say(e.message); } finally { mending.delete(r.id); }
  }
  const body = makeBack({ correct, pointPair, agentName: room.agentName, wide: () => Math.round(wide()), say: room.say, gloss: room.gloss, go: room.go, at: go, act, agentsHere: room.agentsHere, answer: (r, by) => begin(r, by ? { by, ...(r.state === 'stopped' && r.ask ? { words: r.ask } : {}) } : null), there, no: number, mend: (r, f) => { const m = mendsOf(r, f); begin(null, m, m.at); }, point: (r, id) => out.get(r.id)?.thread.show(id), grown: (r) => { const it = out.get(r.id); if (it) it.fits = ''; room.sides()?.soon(); soon(); } });
  function number(n) { return sections(room.view().state).filter((s) => s.kind === 'chapter').findIndex((s) => s.n === n) + 1 || n; }
  /** Where words it saw stand in the draft. */
  function spot(s) { const { state } = room.view(), own = s.n && sectionOf(state, 'chapter', s.n), i = own ? near(state.doc.sliceString(own.body, own.end), s, s.words) : -1; return i < 0 ? own?.name ?? null : own.body + i; }
  const marked = (first, from) => ({ about: first.about, from: from ?? room.view().state.selection.main.head, ...(from !== null && { words: { about: true, from, to: from + first.about.part.words.length } }) });
  /** To a place it saw, whose words are marked there. What it saw comes along, so that the other place is one press away. */
  function there(r, s, f) {
    if (!s.n) { onWay({ ms: room.id, id: r.id, found: f.id, at: s }); return room.go('#human-memory/n/' + s.path.split('/').map(encodeURIComponent).join('/')); } const at = spot(s); if (at === null) return; const is = room.view().state.sliceDoc(at, at + s.words.length) === s.words; mine.add(r.id); top = r.id; const it = out.get(r.id); if (it) { it.show = true; if (r.checkNotes && f) it.followed = f.id; }
    lay((l) => [...l.filter((x) => x.place !== r.id && !x.seen), { place: r.id, from: at, to: at }, ...(!is ? [] : [{ seen: r.id, by: r.agent, from: at, to: at + s.words.length }])]); room.to(at); if (r.checkNotes && f?.second?.path) room.showNote(f.second); whole = r.id; soon(); room.view().requestMeasure({ read() {}, write: soon });       // and once more when the page stands there
  }
  function go(r, c) { const at = marks().find((x) => x.id === r.id + '/' + c.id), s = sectionOf(room.view().state, 'chapter', c.n); if (at) room.to(at.from); else if (s) { const i = near(room.view().state.doc.sliceString(s.body, s.end), c, c.state === 'made' ? c.instead : c.words); room.to(i < 0 ? s.name : s.body + i); } }
  function spotOfFirst(r) {
    const pair = r.found?.find(f => f.state === 'open');
    return pair ? spot(pair.first) : null;
  }
  function fades(b) {
    b.classList.toggle('down', b.scrollTop > 2);
    b.classList.toggle('end', b.scrollTop + b.clientHeight >= b.scrollHeight - 2);
  }
  function make(r) {
    const it = { id: r.id, r }; it.thread = makeThread({ slot: room.slot, coming: room.coming, press: (id) => { const c = it.r.changes.find((x) => x.id === id); if (c) go(r, c); } });
    it.name = h('span', { class: 'thr-name' }); it.body = h('div', { class: 'thr-body', onscroll: () => fades(it.body) }); it.body.addEventListener('toggle', () => fades(it.body), true); it.el = h('section', { class: 'thr even', 'data-work': room.id + '/' + r.id, role: 'group', tabindex: '-1' }, h('button', { type: 'button', class: 'thr-close', 'aria-label': 'Put away', title: 'Put away', onclick: () => away(it.r) }), it.head = h('div', { class: 'thr-head' }, it.name, it.said = h('p', { class: 'thr-said', hidden: true })), it.thread.el, it.body, it.foot = h('div', { class: 'thr-foot' }));
    const own = room.sides().P.rise(it.el, () => under(r.id), EDGE), high = (x) => x.item.el.getBoundingClientRect().height + 14;       // a line under another follows it, also when that one rises
    const rise = (top) => { const over = it.under && (it.under === 'asking' ? asking : out.get(it.under)); return over ? [...out.values()].reduce((y, x) => (x.under === it.under && x.item.order < it.item.order ? y + high(x) : y), over.item.rise(top) + high(over)) : own(top); };
    it.item = { id: r.id, el: it.el, kind: 'agent', agent: r.agent, fold: false, rise }; if (r.checkNotes) it.item.tether = () => {
      const view = room.view(), seen = view.state.field(field).find(x => x.seen === r.id);
      const pos = seen?.from ?? spotOfFirst(it.r);
      return pos == null ? it.item._ar : view.coordsAtPos(pos);
    };
    it.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (it.r.checkNotes && it.r.state === 'done') away(it.r); else room.view().focus(); } }); new ResizeObserver(() => {
      if (dead || !it.el.isConnected || !it.body.offsetHeight || it.under) return;
      it.fits = '';
      soon();
      room.sides()?.soon();
    }).observe(it.el); return it;
  }
  const called = (r) => r.checkNotes && r.state === 'done' ? r.ask : calledBy(r, room.title), standsAt = (r) => stands(r) ?? room.view().state.selection.main.head;
  /** Where several stand at one place, one of them is open: what you are asking for, or else what you opened, the change you are at, what is about this place before what only came along to it, what came first. The others are a line each under it. */
  function lines(want, cur) {
    const by = new Map(), at = asking?.item ? [['asking', asking.item.from]] : [], first = (r) => (r.id === whole ? 0 : cur?.startsWith(r.id + '/') ? 1 : r.id === top ? 2 : (r.state === 'done' ? 3 : r.state === 'running' ? 4 : 5) + (placeOf(r) === null ? 3 : 0)); if (room.narrow()) return by;
    for (const r of want.toSorted((a, b) => first(a) - first(b) || (a.id < b.id ? -1 : 1))) { const from = standsAt(r), over = at.find(([, x]) => Math.abs(x - from) < NEAR); if (over) by.set(r.id, [...over, by.size + 1]); else at.push([r.id, from]); } return by;
  }
  /** What stands under it: the lines of the others, and what of all of them waits for your word beside the same place. */
  const under = (id) => { const { left } = room.sides().P.items, from = (id === 'asking' ? asking : out.get(id))?.item?.from; return [...[...out.values()].filter((it) => it.under === id).map((it) => it.el), ...(id === 'asking' ? [] : left.filter((i) => i._shown && !i.rise && Math.abs(i.from - from) < NEAR).map((i) => i.el))]; };
  /** What came back is as long as there is room for it and for what stands under it; the rest of it scrolls, and what you can do with all of it stays in sight below. */
  function fit(it) {
    if (!it.body.offsetHeight) { it.fits = ''; return false; }       // not on the page yet: it is measured when it is
    // In the smaller margin, let the chapter begin above its comparison.
    const box = room.view().scrollDOM.getBoundingClientRect();
    const room_ = Math.round((it.r.checkNotes && box.width <= 1280 ? box.height * .62 : box.height - 2 * EDGE) - under(it.id).reduce((n, e) => n + 14 + e.getBoundingClientRect().height, 0)), key = room_ + it.key; if (it.fits === key) { shows(it); return false; } it.fits = key; const { body, foot } = it, tall = it.el.offsetHeight, down = body.scrollTop, acts = foot.firstChild; body.classList.remove('more', 'down', 'end'); if (acts) move(body, acts, body.querySelector(':scope > :is(.thr-further, .thr-finds)'));
    let high = Math.max(160, room_ / (room.scale?.() || 1) - body.offsetTop), last = body.querySelector(':scope > .thr-acts'); if (body.offsetHeight > high) { if (last) { move(foot, last); high = Math.max(120, high - foot.offsetHeight); } body.style.setProperty('--high', high + 'px'); body.classList.add('more'); body.scrollTop = down; fades(body); }
    shows(it); return it.el.offsetHeight !== tall;
  }
  /** The place you followed stays before you in the list. */
  function shows(it) { const l = it.show && it.body.querySelector('.thr-found.here'); if (!l) return; it.show = false; it.body.scrollTop += l.getBoundingClientRect().top - it.body.getBoundingClientRect().top - 30; fades(it.body); }
  function draw() {
    due = false; const view = room.view(), sides = room.sides(); if (dead || !view || !sides) return; const { P } = sides, cur = here(view.state); let changed = false;
    const want = list.filter((r) => shown(r) && asking?.after?.id !== r.id), short = lines(want, cur), over = (id) => (id === 'asking' ? asking.form.name() : called(list.find((r) => r.id === id)));
    for (const [id, it] of out) if (!want.some((r) => r.id === id)) { P.items.left = P.items.left.filter((i) => i !== it.item); it.el.remove(); out.delete(id); changed = true; }
    for (const r of want) {
      let it = out.get(r.id); if (!it) { out.set(r.id, it = make(r)); P.left.append(it.el); P.items.left.push(it.item); changed = true; } it.r = r; const [on_, from, nth] = short.get(r.id) || [], line = !!on_, bare = line && (r.checkNotes || over(on_) === called(r)); it.under = on_; it.item.under = line; it.item.order = nth || 0; const at = (whole !== r.id || entries(r).length < 2) && cur?.startsWith(r.id + '/') ? cur.slice(r.id.length + 1) : null, w = Math.round(wide()), key = JSON.stringify([line, bare, r.state, r.changes.map((c) => [c.id, c.state, c.suggestion]), r.pages.map((p) => [p.id, p.state, p.begins]), r.gone.map((g) => g.state), r.parts?.map((p) => p.state), r.found?.map((f) => [f.id, f.state]), r.reading, r.noteCount, r.checkNotes && r.reads.notes.length, r.eye, r.eyes, r.problem, r.say, at, w, called(r), document.documentElement.dataset.theme]);
      if (it.key !== key) { it.key = key; const on = (it.body.contains(document.activeElement) || it.foot.contains(document.activeElement)) && document.activeElement.textContent, down = it.at === at && !line ? it.body.scrollTop : 0; it.at = at; it.el.classList.toggle('short', line); it.head.hidden = bare; it.said.replaceChildren(...questionWords(r.ask, r.skills)); it.said.hidden = line || r.checkNotes || r.state !== 'done'; it.name.textContent = called(r); it.name.classList.toggle('long', !r.checkNotes && called(r).length > 20); it.el.setAttribute('aria-label', `${name(r)}: ${r.ask}`); it.el.dataset.agent = r.agent; it.el.dataset.state = r.state; it.body.replaceChildren(...(line ? inShort(r, room.agentName, () => { if (asking) close(); all(r); it.el.focus({ preventScroll: true }); }, act) : body(r, at))); it.foot.replaceChildren(); if (line) { it.fits = ''; it.body.classList.remove('more', 'down', 'end'); } it.body.scrollTop = down; if (on) ([...it.body.querySelectorAll('button')].find((b) => b.textContent === on && !b.closest('[inert]')) || it.el).focus({ preventScroll: true });
        it.thread.draw(r.thread, { name: called(r), wide: w, working: r.state === 'running' && !r.parts?.length, eye: eyeOf(r), ...drawnOf(r), knots: r.changes.filter((c) => c.f != null && ['made', 'waiting', 'back'].includes(c.state)).map((c) => ({ id: c.id, f: c.f, by: handOf(r, c), state: c.state, further: !!c.beyond, here: c.id === at, label: `${c.where}${c.why ? ': ' + c.why : ''}` })) }); changed = true; }
      const stand = from ?? standsAt(r); if (it.item.from !== stand) { it.item.from = stand; changed = true; }
    }
    if (!room.narrow()) for (const it of out.values()) if (!it.under && fit(it)) changed = true;
    room.worked(list.filter((r) => shown(r) && unseen(r)).length); if (changed) sides.soon(); clearTimeout(timer); if (marks().length) timer = setTimeout(been, LOOKED);
  }
  const soon = () => { if (!due) { due = true; requestAnimationFrame(draw); } };
  /** What stood before your eyes for a moment, you have seen: it is told to the archive, and keeps its ink until you leave. */
  function been() {
    const view = room.view(); if (dead || document.visibilityState !== 'visible' || !view?.dom.checkVisibility()) return; const box = view.scrollDOM.getBoundingClientRect(), by = new Map();
    for (const x of marks()) { if (looked.has(x.id)) continue; const r = view.coordsAtPos(x.from); if (!r || r.top < box.top || r.bottom > box.bottom) continue; looked.add(x.id); const [a, c] = x.id.split('/'); by.set(a, [...(by.get(a) || []), c]); }
    for (const [a, only] of by) room.api('POST', `${url}/${a}/seen`, { only }).then(({ asked }) => { list = list.map((x) => (x.id === a ? asked : x)); mine.add(a); soon(); }, () => { for (const c of only) looked.delete(a + '/' + c); });
  }

  // ---- asking ----
  function pointed() {
    const { state } = room.view(), sel = state.selection.main, s = section(state, indexAt(state, sel.from)); if (!s || s.kind !== 'chapter') return { about: {}, from: sel.head }; const text = state.doc.sliceString(s.body, s.end); let a = Math.max(sel.from, s.body) - s.body, b = Math.min(sel.to, s.end) - s.body;
    while (a < b && /\s/.test(text[a])) a++; while (b > a && /\s/.test(text[b - 1])) b--; if (b > a) return { about: { n: s.n, part: anchor(text, a, b) }, from: s.body + a, words: { about: true, from: s.body + a, to: s.body + b } };
    const at = Math.max(0, Math.min(text.length, sel.head - s.body)), p = text.lastIndexOf('\n\n', Math.max(0, at - 1)), q = text.indexOf('\n\n', at); return { about: { n: s.n }, near: text.slice(p < 0 ? 0 : p, q < 0 ? text.length : q), from: Math.max(s.body, sel.head) };
  }
  /** The line you began stands far from here: to it, with what you wrote. */
  function back(it) {
    room.see(it.item.from);
    it.item.el.hidden = false;
    room.sides()?.place();
    if (!it.item.el.hidden) { it.form.focus(); return; }
    if (room.view()?.hasFocus) room.view().contentDOM.blur();
    const there = (n) => requestAnimationFrame(() => { if (dead || asking !== it) return; it.item.el.hidden = false; room.sides()?.place(); if (!it.item.el.hidden || !n) it.form.focus(); else there(n - 1); });
    there(20);
  }
  /** What you have just called for stands before you: the page comes to it as far as it must, and no further. */
  function show(it) {
    const { el } = it.item, page = room.view().scrollDOM, a = el.getBoundingClientRect(), b = page.getBoundingClientRect(), over = a.top - b.top - 34, by = room.narrow() ? 0 : over < 0 ? over : Math.max(0, Math.min(over, a.bottom - b.bottom + 26));
    if (el.hidden || Math.abs(by) > b.height) return back(it); if (Math.abs(by) > 1) page.scrollTop += by; it.form.focus();
  }
  /** first: what you want mended, { about, reads, by, words, mends }, as the beginning of your line. */
  function begin(after = null, first = null, at = null, selectionOnly = false, draft = null) {
    const view = room.view(), sides = room.sides(); if (!view || !sides) return; if (asking) { if (!after && !first && !draft && !asking.form.busy) { asking.item.el.hidden = false; sides.place(); const { el } = asking.item; if (asking.form.typed || (!el.hidden && (room.narrow() || inSight(el)))) { room.onAskOpen?.(); return show(asking); } } close(); } const p = after ? { about: after.about, from: stands(after) ?? view.state.selection.main.head } : draft?.point || (first ? marked(first, spot(at)) : pointed()), it = asking = { after, words: !!p.words };
    room.onAskOpen?.();
    if (selectionOnly && p.about.part) p.about.selectionOnly = true;
    const answer = room.answer?.();
    it.form = makeAsking({ place: 'studio', draft, answer: answer && !first && !draft && (request => {
      close();
      answer(request, next => begin(null, null, null, false, { ...next, point: { ...p, about: request.about } }));
    }), api: room.api, id: room.id, about: p.about, near: p.near, after, words: draft?.words ?? first?.words, mends: first?.mends, reads: draft?.reads ?? first?.reads, by: draft?.agent ?? first?.by, title: after ? called(after) : room.title(p.about.n), agents: room.agentsHere, agentName: room.agentName, store: room.store, slot: room.slot, coming: room.coming, wide, open: (id) => { close(); see(id); }, close: () => { close(); view.focus(); }, back: () => view.focus(), failed: room.say, grown: () => { sides.soon(); soon(); }, ready: room.save,
      async send(body) { if (!await room.save()) throw new Error('These words are not in the archive yet.'); const { asked } = await room.api('POST', url, body); it.form.sent(); if (after) { for (const id of goesWith(after, list)) { mine.delete(id); shut.add(id); } room.api('POST', `${url}/${after.id}/seen`, {}).catch(() => {}); } mine.add(asked.id); left = top; if (after) top = whole = asked.id; const from = Math.min(it.item.from, view.state.doc.length); list = [asked, ...list.filter((r) => r.id !== asked.id)]; if (asking === it) close(); lay((l) => [...l, { place: asked.id, from, to: from }]); if (room.narrow()) { draw(); room.sides()?.tell?.(asked.id); } announce(`${name(asked)} ${asked.agents?.length > 1 ? 'are' : 'is'} at work.`); load(); } });
    it.item = { id: 'asking', el: it.form.el, kind: 'agent', agent: null, fold: false, stands: true, over: true, from: p.from, rise: sides.P.rise(it.form.el, () => under('asking')) }; sides.P.left.append(it.form.el); sides.P.items.left.push(it.item); if (p.words) lay((l) => [...l, p.words]); if (out.size) draw(); if (!after && !first) it.form.earlier(list.filter((r) => { const o = shown(r) && out.get(r.id); return !o || !(o.under === 'asking' || inSight(o.el)); }), true); if (at) room.to(p.from); sides.place(); show(it);
  }
  function close() { if (!asking) return; const it = asking, { P } = room.sides(); asking = null; P.items.left = P.items.left.filter((i) => i !== it.item); it.form.destroy(); mark(); draw(); room.sides().soon(); }

  /** The archive has another text of a chapter you have been writing in. When that is an agent's work you asked for, both are put together. */
  async function meet(n, was, theirs, text) {
    let all; try { all = (await room.api('GET', url)).asked; } catch { return null; } const from = new Map(), changes = all.flatMap((r) => r.changes.filter((c) => c.n === n && isIn(c) && !stretches(was, c)?.length).map((c) => { const id = r.id + '/' + c.id; from.set(id, r.id); return { ...c, id }; })); if (!changes.length) return null;
    const got = together(was, theirs, text, changes) || together(was, theirs, text, changes.filter((c) => theirs.includes(c.instead.trimEnd()))); if (!got) return null; if (got.waits.length) owed.push(...got.waits.map((id) => id.split('/'))); return got.text;
  }
  /** Your words are in the archive: what waits for them goes on, and what an agent saw is gone where you mended it. */
  const owed = []; let later = 0; async function kept() { if (!owed.length) { if (list.some((r) => shown(r) && r.found?.some((f) => f.state === 'open'))) { clearTimeout(later); later = setTimeout(load, 400); } return; } const by = Map.groupBy(owed.splice(0), ([a]) => a); for (const [a, l] of by) await room.api('POST', `${url}/${a}/beside`, { only: l.map((x) => x[1]) }).catch(() => {}); room.waiting(); load(); }

  /** When you come from a note, you came for a place. */
  async function start(seed = null) {
    const w = arrived(room.id);
    if (w?.found) body.open(w.id, w.found);
    if (Array.isArray(seed)) {
      list = seed;
      mark();
      draw();
    } else {
      await load();
    }
    const r = w && list.find((x) => x.id === w.id);
    if (!r || dead) return;
    if (w.found) return there(r, w.at);
    mine.add(r.id); mark(); go(r, w.at); all(r);
  }

  const watch = ViewPlugin.fromClass(class { update(u) { if (u.selectionSet && !u.docChanged) whole = null; if (u.docChanged && u.transactions.some((t) => t.annotation(structural))) queueMicrotask(() => { if (!dead) { mark(); soon(); } }); else if (u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged) soon(); } });
  const press = EditorView.domEventHandlers({ mousedown(e, view) { const el = !e.button && e.target.closest?.('.ed-cut'); if (!el) return false; e.preventDefault(); view.dispatch({ selection: { anchor: view.posAtDOM(el) } }); view.focus(); return true; } });
  const next = (by) => { const l = [...new Map(marks().map((x) => [x.id, x])).values()]; if (!l.length) return false; const view = room.view(), at = view.state.selection.main.head, cur = here(view.state), i = l.findIndex((x) => x.id === cur), j = i >= 0 ? i + by : by > 0 ? Math.max(0, l.findIndex((x) => x.from > at)) : l.findLastIndex((x) => x.from < at); room.to(l[(j + l.length) % l.length].from); return true; };
  const onKey = (e) => { if (!e.defaultPrevented && altKey(e) === 'n' && next(e.shiftKey ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); } }; room.root.addEventListener('keydown', onKey);
  const onScroll = () => { if (marks().length) { clearTimeout(timer); timer = setTimeout(been, LOOKED); } }; room.root.addEventListener('scroll', onScroll, { capture: true, passive: true });
  return { extensions: [field, watch, press], start, load, begin, showId: (id) => { close(); see(id); }, draft: d => begin(null, null, null, false, d), beginSelection() { close(); begin(null, null, null, true); }, close, meet, kept, get open() { return !!asking; }, get el() { return asking?.form.el || null; }, again() { asking?.form.redraw(); soon(); }, destroy() { dead = true; leave(room.id, list); clearTimeout(timer); clearTimeout(later); room.root.removeEventListener('keydown', onKey); room.root.removeEventListener('scroll', onScroll, { capture: true }); asking?.form.destroy(); asking = null; } };
}
