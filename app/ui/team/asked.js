// Work asked of an agent, in the Studio: you ask beside the words, go on writing, and it comes back to the same place. What it
// changed stands in the text in its ink until you have been there; the thread beside it leads to each place, one press takes
// all of it back, and where you were writing in the same words, yours stand and its change waits.
import { StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '../vendor/codemirror/view.js';
import { altKey } from '../js/commands.js';
import { h, md } from '../js/dom.js';
import { announce } from '../js/pieces.js';
import { anchor, locate, runs } from '../desk/passage.js';
import { indexAt, section, sectionOf, structural } from '../studio/text.js';
import { makeAsking } from './asking.js';
import { makeThread } from './thread.js';

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`, LOOKED = 1600;
/** Where a change stands now, in a text it was put into: from, and the parts of it that are new. Nothing new: a cut. */
export function stretches(text, c) {
  if (!c.instead.trim()) { const l = c.before.slice(-24), r = c.after.slice(0, 24), i = text.indexOf(l + r); return i < 0 || !(l + r).trim() ? null : [{ from: i + l.length, to: i + l.length }]; }
  const at = locate(text, { ...c, words: c.instead }); if (at < 0) return null; let more = 0; const out = [];
  for (const r of runs(c.words, c.instead)) { const from = r.from + more, lead = /^\s*/.exec(r.insert)[0].length, put = r.insert.trim().length; out.push({ from: at + from + (put ? lead : 0), to: at + from + (put ? lead + put : 0) }); more += r.insert.length - (r.to - r.from); } return out;
}
/** Your text and the agent's, both begun from the same: yours, with all of its changes that stand clear of what you wrote. null: more than its changes happened there. */
export function together(was, theirs, mine, changes) {
  let rest = theirs; for (const c of [...changes].sort((a, b) => b.at - a.at)) { const s = c.instead.trim() ? locate(rest, { ...c, words: c.instead }) : stretches(rest, c)?.[0].from ?? -1; if (s < 0) return null; rest = rest.slice(0, s) + c.words + rest.slice(s + c.instead.length); }
  if (rest.trimEnd() !== was.trimEnd()) return null; let text = mine; const waits = [];
  for (const c of [...changes].sort((a, b) => b.at - a.at)) { const a = was.lastIndexOf('\n\n', Math.max(0, c.at - 1)), b = was.indexOf('\n\n', c.at + c.words.length), whole = was.slice(a < 0 ? 0 : a, b < 0 ? was.trimEnd().length : b), i = whole.trim() ? text.indexOf(whole) : -1; if (i < 0 || text.indexOf(whole, i + 1) >= 0) { waits.push(c.id); continue; } const s = i + c.at - (a < 0 ? 0 : a); text = text.slice(0, s) + c.instead + text.slice(s + c.words.length); }
  return { text, waits };
}

// room: { id, api, root, store, view(), sides(), save(), follow(), say(text, act, long), to(pos), title(), worked(n), agents, agentName, gloss, go, slot, coming, scale(), narrow() }
export function makeAsked(room) {
  const url = `/api/manuscripts/${encodeURIComponent(room.id)}/asked`, put = StateEffect.define(); let dead = false, list = [], asking = null, due = false, timer = 0, loading = null, stale = false;
  const mine = new Set(), looked = new Set(), out = new Map(), shut = new Set();   // mine: opened in this window; looked: changes you have been at in it, which stay in ink until you leave
  const entries = (r) => [...r.changes, ...r.pages, ...r.gone], shown = (r) => !shut.has(r.id) && (mine.has(r.id) || (!r.seen && (r.state === 'running' || r.state === 'stopped' || (r.state === 'done' && entries(r).some((e) => !e.seen && e.state !== 'left' && e.state !== 'back')) || (r.state === 'done' && !entries(r).length))));

  // ---- in the text ----
  const cut = (id, agent) => Decoration.widget({ widget: new (class extends WidgetType { eq(o) { return o.id === id; } get id() { return id; } ignoreEvent() { return false; } toDOM() { return h('span', { class: 'ed-cut', 'data-agent': agent, 'data-id': id }); } })(), side: 1 });
  const field = StateField.define({
    create: () => [],
    update(l, tr) {
      for (const e of tr.effects) if (e.is(put)) return e.value; if (!tr.docChanged || !l.length) return l; const typed = !tr.annotation(structural), fresh = []; if (typed) tr.changes.iterChangedRanges((_a, _b, from, to) => { if (to > from) fresh.push([from, to]); });
      return l.flatMap((x) => { const from = tr.changes.mapPos(x.from, 1), to = tr.changes.mapPos(x.to, -1); if (x.from === x.to) return [{ ...x, from, to: from }]; if (to <= from) return []; let parts = [{ ...x, from, to }]; for (const [a, b] of fresh) parts = parts.flatMap((p) => (b <= p.from || a >= p.to ? [p] : [{ ...p, to: a }, { ...p, from: b }].filter((q) => q.to > q.from))); return parts; });      // what you write into it is yours
    },
    provide: (f) => EditorView.decorations.compute([f, 'selection'], (state) => { const cur = here(state); return Decoration.set(state.field(f).filter((x) => !x.place).map((x) => (x.about ? Decoration.mark({ class: 'ed-about' }).range(x.from, x.to) : x.from === x.to ? cut(x.id, x.agent).range(x.from) : Decoration.mark({ class: 'ed-hand' + (x.id === cur ? ' here' : ''), attributes: { 'data-agent': x.agent, 'data-id': x.id } }).range(x.from, x.to))), true); }),
  });
  const marks = () => { const v = room.view(); return v ? v.state.field(field).filter((x) => x.agent) : []; };
  function here(state) { const p = state.selection.main; if (!p.empty) return null; const l = state.field(field, false) || []; return l.find((x) => x.agent && x.from <= p.head && x.to >= p.head)?.id || null; }
  /** Finds every change again in the text as it stands. */
  function mark() {
    const view = room.view(); if (!view || dead) return; const { state } = view, all = [];
    for (const r of list) if (shown(r)) for (const c of r.changes) { const id = r.id + '/' + c.id; if (!c.n || c.state !== 'made' || (c.seen && !looked.has(id))) continue; const s = sectionOf(state, 'chapter', c.n), l = s && stretches(state.doc.sliceString(s.body, s.end), c); for (const x of l || []) all.push({ id, agent: r.agent, from: s.body + x.from, to: s.body + x.to }); }
    all.push(...state.field(field).filter((x) => x.place || (x.about && asking?.words))); view.dispatch({ effects: put.of(all.sort((a, b) => a.from - b.from || a.to - b.to)) });
  }

  const lay = (fn) => { const v = room.view(); v.dispatch({ effects: put.of(fn(v.state.field(field)).sort((a, b) => a.from - b.from || a.to - b.to)) }); };

  // ---- what there is ----
  async function load() {
    if (loading) { stale = true; return loading; } return loading = (async () => { do { stale = false; let got; try { got = (await room.api('GET', url)).asked; } catch { break; } if (dead) return; const was = new Map(list.map((r) => [r.id, r])); list = got; mark(); draw(); for (const r of got) { const o = was.get(r.id); if (o?.state === 'running' && r.state !== 'running') ended(r); } } while (stale); })().finally(() => { loading = null; });
  }
  const name = (r) => room.agentName(r.agent), got = (r) => { const n = r.changes.filter((c) => ['made', 'waiting'].includes(c.state)).length, p = r.pages.filter((x) => ['made', 'waiting'].includes(x.state)).length; return [n && many(n, 'change'), p && many(p, 'page')].filter(Boolean).join(', '); };
  const beside = (r) => { if (r.changes.some((c) => c.suggestion)) room.waiting(); };      // what waits stands in the text as every suggestion does
  function ended(r) { beside(r); if (r.state !== 'done') { if (r.problem) room.say(`${name(r)}: ${r.problem}`); return; } const text = `${name(r)}: ${got(r) || 'an answer'}.`; room.follow?.(); const it = out.get(r.id); if (it && inSight(it.el)) announce(text); else room.say(text, { word: 'See', fn: () => see(r.id) }); }
  const inSight = (el) => { const a = el.getBoundingClientRect(), b = room.root.getBoundingClientRect(); return el.isConnected && !el.hidden && a.height > 0 && a.top < b.bottom - 60 && a.bottom > b.top; };
  function see(id) { const r = list.find((x) => x.id === id); if (!r) return; shut.delete(id); mine.add(id); mark(); draw(); const at = marks().find((x) => x.id.startsWith(id + '/')); if (at) room.to(at.from); else { const p = placeOf(r); if (p !== null) room.to(p); } }

  // ---- beside the text ----
  function placeOf(r) { const { state } = room.view(), a = r.about, s = a.n && sectionOf(state, 'chapter', a.n); if (!s) return null; const i = a.part ? locate(state.doc.sliceString(s.body, s.end), a.part) : -1; return i < 0 ? s.name : s.body + i; }
  /** The change you are at, else the first one in sight, else where you asked. */
  function stands(r) { const view = room.view(), all = marks().filter((x) => x.id.startsWith(r.id + '/')), cur = here(view.state), at = all.find((x) => x.id === cur); if (at) return at.from; const box = view.scrollDOM.getBoundingClientRect(), a = view.lineBlockAtHeight(view.scrollDOM.scrollTop).from, b = view.lineBlockAtHeight(view.scrollDOM.scrollTop + box.height * .8).to, near = all.find((x) => x.from >= a && x.from <= b); if (near) return near.from; const p = view.state.field(field).find((x) => x.place === r.id)?.from ?? placeOf(r); return p ?? all[0]?.from ?? null; }
  const wide = () => { const P = room.sides()?.P; if (!P) return 280; return room.narrow() ? 360 : P.left.getBoundingClientRect().width / (room.scale?.() || 1); };
  const act = async (r, what, body) => { try { if (what === 'back' || what === 'take') await room.save(); const { asked } = await room.api('POST', `${url}/${r.id}/${what}`, body || {}); list = list.map((x) => (x.id === asked.id ? asked : x)); if (what === 'back' || what === 'take') { mine.add(r.id); await room.follow?.(true); } beside(asked); if (asked.stayed?.length) room.say(`${many(asked.stayed.length, 'change')} stayed: you have written there since.`); mark(); draw(); return asked; } catch (e) { room.say(e.message || 'That did not work.'); return null; } };
  const word = (text, fn, more = {}) => h('button', { type: 'button', class: 'thr-act', onclick: fn, ...more }, text);
  function away(r) { shut.add(r.id); mine.delete(r.id); mark(); draw(); room.api('POST', `${url}/${r.id}/seen`, {}).catch(() => {}); room.view().focus(); }
  function sheet(r, p) { const text = (p.begins || '').replace(/^#+ .*\n+/, '').split(/\n{2,}/).slice(0, 5), open = () => room.go('#human-memory/n/' + p.path.split('/').map(encodeURIComponent).join('/')); return h(p.state === 'made' ? 'button' : 'div', { ...(p.state === 'made' && { type: 'button', onclick: open }), class: 'thr-sheet', 'data-agent': r.agent }, h('span', { class: 'thr-text' + (text.join(' ').length > 210 ? ' long' : '') }, h('span', { class: 'thr-title' }, p.title), text.map((t) => h('span', { class: 'thr-p', html: md(t.replace(/^#+ /gm, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')) })))); }
  function body(r, cur) {
    const c = cur && r.changes.find((x) => x.id === cur), pages = r.pages.filter((p) => ['made', 'waiting'].includes(p.state)), lost = r.changes.filter((x) => x.state === 'lost' || (x.state === 'waiting' && !x.suggestion)), out = [];
    if (r.state === 'running') return [h('p', { class: 'thr-asked' }, r.ask), h('div', { class: 'thr-acts' }, h('b', { class: 'mk-name', 'data-agent': r.agent }, name(r)), word('Stop', () => act(r, 'stop')))];
    if (r.state === 'stopped') return [h('p', { class: 'thr-asked' }, r.ask), h('p', { class: 'thr-notice' }, r.problem || 'Stopped.'), h('div', { class: 'thr-acts' }, word('Go on', () => act(r, 'go-on')))];
    if (r.state === 'back') return [h('p', { class: 'thr-asked' }, r.ask), h('div', { class: 'thr-acts' }, h('span', null, 'Taken back.'), word('Put it in again', () => act(r, 'take')))];
    if (!c && pages.length) out.push(h('div', { class: 'thr-sheets' }, pages.map((p) => sheet(r, p))));
    const says = c ? c.why : r.say; if (says || c) { const g = room.gloss(r.agent, { kind: '', inferred: false, text: says || '' }); if (c?.words.trim()) g.querySelector('.gx').append(h('p', { class: 'thr-was' }, h('s', null, c.words.length > 320 ? c.words.slice(0, 300) + '…' : c.words))); out.push(g); }
    if (!c) for (const g of r.gone.filter((x) => x.state === 'made' || x.state === 'waiting')) out.push(h('p', { class: 'thr-gone' }, h('s', null, g.title), ' ', word(g.state === 'made' ? 'Keep it' : 'Let it go', () => act(r, g.state === 'made' ? 'back' : 'take', { only: [g.id] }))));
    if (!c && lost.length) out.push(h('details', { class: 'thr-lost' }, h('summary', null, `${many(lost.length, 'change')} not put in`), lost.map((x) => h('p', null, h('i', null, x.where), ' ', h('s', null, x.words), ' ', h('b', null, x.instead)))));
    const done = entries(r).some((e) => e.state === 'made'), waits = !c && pages.some((p) => p.state === 'waiting');
    out.push(h('div', { class: 'thr-acts' }, c ? word('Take this back', () => act(r, 'back', { only: [c.id] })) : waits ? word(pages.length > 1 ? 'Keep the pages' : 'Keep the page', () => act(r, 'take', { only: pages.map((p) => p.id) })) : '', done ? word('Step back', () => act(r, 'back'), { title: 'Takes all of it back' }) : '', word('Answer', () => begin(r)))); return out;
  }
  function make(r) {
    const it = { id: r.id, r }; it.thread = makeThread({ slot: room.slot, coming: room.coming, press: (id) => { const at = marks().find((x) => x.id === r.id + '/' + id), c = it.r.changes.find((x) => x.id === id), s = c && sectionOf(room.view().state, 'chapter', c.n); if (at) room.to(at.from); else if (s) { const i = locate(room.view().state.doc.sliceString(s.body, s.end), c.state === 'made' ? { ...c, words: c.instead } : c); room.to(i < 0 ? s.name : s.body + i); } } });
    it.name = h('span', { class: 'thr-name' }); it.body = h('div', { class: 'thr-body' }); it.el = h('section', { class: 'thr even', role: 'group', tabindex: '-1' }, h('button', { type: 'button', class: 'thr-close', 'aria-label': 'Put away', title: 'Put away', onclick: () => away(it.r) }, '×'), h('div', { class: 'thr-head' }, it.name), it.thread.el, it.body);
    it.item = { id: r.id, el: it.el, kind: 'agent', agent: r.agent, fold: false, rise: room.sides().P.rise(it.el) }; it.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); room.view().focus(); } }); return it;
  }
  const called = (r) => r.name || (r.about.part ? 'These words' : r.about.n ? room.title(r.about.n) : r.about.path ? r.about.path.split('/').at(-1).replace(/\.md$/, '') : room.title());
  function draw() {
    due = false; const view = room.view(), sides = room.sides(); if (dead || !view || !sides) return; const { P } = sides, cur = here(view.state); let changed = false;
    const want = list.filter((r) => shown(r) && asking?.after?.id !== r.id && (r.about.n || marks().some((x) => x.id.startsWith(r.id + '/')) || mine.has(r.id)));
    for (const [id, it] of out) if (!want.some((r) => r.id === id)) { P.items.left = P.items.left.filter((i) => i !== it.item); it.el.remove(); out.delete(id); changed = true; }
    for (const r of want) {
      let it = out.get(r.id); if (!it) { out.set(r.id, it = make(r)); P.left.append(it.el); P.items.left.push(it.item); changed = true; } it.r = r; const at = cur?.startsWith(r.id + '/') ? cur.slice(r.id.length + 1) : null, w = Math.round(wide()), key = JSON.stringify([r.state, r.changes.map((c) => [c.id, c.state, c.suggestion]), r.pages.map((p) => [p.id, p.state, p.begins]), r.gone.map((g) => g.state), r.problem, r.say, at, w, called(r), document.documentElement.dataset.theme]);
      if (it.key !== key) { it.key = key; const on = it.body.contains(document.activeElement) && document.activeElement.textContent; it.name.textContent = called(r); it.name.classList.toggle('long', called(r).length > 20); it.el.setAttribute('aria-label', `${name(r)}: ${r.ask}`); it.el.dataset.agent = r.agent; it.el.dataset.state = r.state; it.body.replaceChildren(...body(r, at)); if (on) ([...it.body.querySelectorAll('button')].find((b) => b.textContent === on) || it.el).focus({ preventScroll: true });
        it.thread.draw(r.thread, { name: called(r), wide: w, working: r.state === 'running', knots: r.changes.filter((c) => c.f != null && ['made', 'waiting', 'back'].includes(c.state)).map((c) => ({ id: c.id, f: c.f, state: c.state, here: c.id === at, label: `${c.where}${c.why ? ': ' + c.why : ''}` })) }); changed = true; }
      const from = stands(r) ?? view.state.selection.main.head; if (it.item.from !== from) { it.item.from = from; changed = true; }
    }
    room.worked(list.filter((r) => shown(r) && r.state === 'done' && entries(r).some((e) => !e.seen && ['made', 'waiting'].includes(e.state))).length); if (changed) sides.soon(); clearTimeout(timer); if (marks().length) timer = setTimeout(been, LOOKED);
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
  function begin(after = null) {
    const view = room.view(), sides = room.sides(); if (!view || !sides) return; if (asking) { if (!after) return asking.form.focus(); close(); } const p = after ? { about: after.about, from: stands(after) ?? view.state.selection.main.head } : pointed(), it = asking = { after, words: !!p.words };
    it.form = makeAsking({ api: room.api, id: room.id, about: p.about, near: p.near, after, title: after ? called(after) : room.title(p.about.n), before: after ? [] : list.filter((r) => !shown(r)), agents: room.agentsHere, agentName: room.agentName, store: room.store, slot: room.slot, coming: room.coming, wide, open: (id) => { close(); see(id); }, close: () => { close(); view.focus(); }, grown: () => sides.soon(),
      async send(body) { if (!await room.save()) throw new Error('These words are not in the archive yet.'); const { asked } = await room.api('POST', url, body); it.form.sent(); if (after) { mine.delete(after.id); shut.add(after.id); room.api('POST', `${url}/${after.id}/seen`, {}).catch(() => {}); } mine.add(asked.id); const from = it.item.from; list = [asked, ...list.filter((r) => r.id !== asked.id)]; close(); lay((l) => [...l, { place: asked.id, from, to: from }]); view.focus(); announce(`${name(asked)} is at work.`); load(); } });
    it.item = { id: 'asking', el: it.form.el, kind: 'agent', agent: null, fold: false, stands: true, from: p.from, rise: sides.P.rise(it.form.el) }; sides.P.left.append(it.form.el); sides.P.items.left.push(it.item); if (p.words) lay((l) => [...l, p.words]); draw(); sides.place(); it.form.focus();
  }
  function close() { if (!asking) return; const it = asking, { P } = room.sides(); asking = null; P.items.left = P.items.left.filter((i) => i !== it.item); it.form.destroy(); mark(); draw(); room.sides().soon(); }

  /** The archive has another text of a chapter you have been writing in. When that is an agent's work you asked for, both are put together. */
  async function meet(n, was, theirs, text) {
    let all; try { all = (await room.api('GET', url)).asked; } catch { return null; } const from = new Map(), changes = all.flatMap((r) => r.changes.filter((c) => c.n === n && c.state === 'made' && theirs.includes(c.instead) && !stretches(was, c)?.length).map((c) => { const id = r.id + '/' + c.id; from.set(id, r.id); return { ...c, id }; })); if (!changes.length) return null;
    const got = together(was, theirs, text, changes); if (!got) return null; if (got.waits.length) owed.push(...got.waits.map((id) => id.split('/'))); return got.text;
  }
  const owed = []; async function kept() { if (!owed.length) return; const by = Map.groupBy(owed.splice(0), ([a]) => a); for (const [a, l] of by) await room.api('POST', `${url}/${a}/beside`, { only: l.map((x) => x[1]) }).catch(() => {}); room.waiting(); load(); }

  const watch = ViewPlugin.fromClass(class { update(u) { if (u.docChanged && u.transactions.some((t) => t.annotation(structural))) queueMicrotask(() => { if (!dead) { mark(); soon(); } }); else if (u.docChanged || u.selectionSet || u.viewportChanged || u.geometryChanged) soon(); } });
  const press = EditorView.domEventHandlers({ mousedown(e, view) { const el = !e.button && e.target.closest?.('.ed-cut'); if (!el) return false; e.preventDefault(); view.dispatch({ selection: { anchor: view.posAtDOM(el) } }); view.focus(); return true; } });
  const next = (by) => { const l = [...new Map(marks().map((x) => [x.id, x])).values()]; if (!l.length) return false; const view = room.view(), at = view.state.selection.main.head, cur = here(view.state), i = l.findIndex((x) => x.id === cur), j = i >= 0 ? i + by : by > 0 ? l.findIndex((x) => x.from > at) : l.findLastIndex((x) => x.from < at); room.to(l[(j + l.length) % l.length].from); return true; };
  const onKey = (e) => { if (!e.defaultPrevented && altKey(e) === 'n' && next(e.shiftKey ? -1 : 1)) { e.preventDefault(); e.stopPropagation(); } }; room.root.addEventListener('keydown', onKey);
  return { extensions: [field, watch, press], start: load, load, begin, close, meet, kept, get open() { return !!asking; }, again() { asking?.form.redraw(); soon(); }, destroy() { dead = true; clearTimeout(timer); room.root.removeEventListener('keydown', onKey); asking?.form.destroy(); asking = null; } };
}
