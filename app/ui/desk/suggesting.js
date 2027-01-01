// An agent's hand on your draft: words struck and words put in, drawn over the text and never in it. The reason stands in
// the margin with the agent's name. A change becomes text when you take it, and one undo takes that back. When you have
// changed the words yourself meanwhile, it says so and cannot be taken.
import { offerSkills } from '../js/project-rules.js';
import { Prec, StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '../vendor/codemirror/view.js';
import { invertedEffects, isolateHistory } from '../vendor/codemirror/commands.js';
import { altKey, keyLabel, keyed } from '../js/commands.js';
import { h, quoted } from '../js/dom.js';
import { comingBack, NO_AGENT, toAgentsSettings } from '../js/no-agent.js';
import { yourAgents } from '../js/yours.js';
import { announce } from '../js/pieces.js';
import { newRun, stopRun } from '../js/stream.js';
import { indexAt, section, sectionOf, sections } from '../studio/text.js';
import { FURTHER } from '../team/back.js';
import { carryStandsAs, loadSnaps, readSnap } from './carry.js';
import { anchor, locate, runs } from './passage.js';

const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const set = (text) => text.split(/(\*[^*\s][^*]*\*)/).map((t) => (/^\*[^*\s][^*]*\*$/.test(t) ? h('em', null, t.slice(1, -1)) : t));

// room: { id, api, root, dock, store, view(), sides(), save(), say(text, act, long), to(pos), told(n), closed(from, what), hear, gloss, agentName, agents }
export function makeSuggesting(room) {
  const url = '/api/manuscripts/' + encodeURIComponent(room.id) + '/suggestions', put = StateEffect.define(), settle = StateEffect.define(), dismiss = StateEffect.define(); let dead = false;

  // ---- where each of them stands ----
  const right = (state, x) => x.from != null && x.to != null && x.to - x.from === x.words.length && state.doc.sliceString(x.from, x.to) === x.words;
  const reanchor = (state, x, ch) => {
    if (!ch || x.from == null || x.to == null || x.from < ch.body || x.to > ch.end) return x;
    if (!x.ok) return { ...x, at: Math.max(0, x.from - ch.body) };
    const p = anchor(state.doc.sliceString(ch.body, ch.end), x.from - ch.body, x.to - ch.body);
    return { ...x, before: p.before, after: p.after, at: p.at, snap: p.snap };
  };
  function place(state, x, extraChapters = null) {
    const own = sectionOf(state, 'chapter', x.chapter);
    const look = (s) => { const i = locate(state.doc.sliceString(s.body, s.end), x); return i < 0 ? null : reanchor(state, { ...x, chapter: s.n, from: s.body + i, to: s.body + i + x.words.length, ok: true, gone: false }, s); };
    if (!own) {
      if (extraChapters?.size) {
        for (const s of sections(state)) if (s.kind === 'chapter' && extraChapters.has(s.n)) { const y = look(s); if (y) return y; }
      }
      return { ...x, from: null, to: null, ok: false, gone: true };
    }
    let y = look(own);
    if (!y && extraChapters?.size) {
      for (const s of sections(state)) if (s.kind === 'chapter' && extraChapters.has(s.n) && (y = look(s))) break;
    }
    if (y) return y;
    if (x.from != null && !x.gone && x.from >= own.body && x.to <= own.end) return { ...x, ok: false, gone: false };
    const near = x.before.slice(-24), i = near ? state.doc.sliceString(own.body, own.end).indexOf(near) : -1, at = i < 0 ? own.body : own.body + i + near.length;
    return { ...x, from: at, to: at, ok: false, gone: false };
  }
  const inside = (state, list, was) => { const r = state.selection.main; if (!r.empty) return was && list.some((x) => x.id === was && x.state === 'open' && !x.gone) ? was : null; const here = list.filter((x) => x.state === 'open' && !x.gone && x.from <= r.head && x.to >= r.head); return (here.find((x) => x.id === was) || here[0])?.id ?? null; };
  const field = StateField.define({
    create: () => ({ list: [], cur: null }),
    update(v, tr) {
      let { list } = v; const { state } = tr;
      if (tr.docChanged && list.length) {
        const added = new Set(sections(state).filter((s) => s.kind === 'chapter' && !sectionOf(tr.startState, 'chapter', s.n)).map((s) => s.n));
        const joinedInto = new Map();
        for (const oldCh of sections(tr.startState)) {
          if (oldCh.kind !== 'chapter' || sectionOf(state, 'chapter', oldCh.n) || oldCh.end <= oldCh.body) continue;
          const a = tr.changes.mapPos(oldCh.body, 1), b = tr.changes.mapPos(oldCh.end, -1);
          if (b <= a) continue;
          const dest = section(state, indexAt(state, a));
          if (dest && dest.kind === 'chapter' && a >= dest.body && b <= dest.end) joinedInto.set(oldCh.n, dest.n);
        }
        list = list.map((x) => {
          const joined = joinedInto.get(x.chapter);
          const own = sectionOf(state, 'chapter', joined ?? x.chapter);
          if (!own) return { ...x, from: null, to: null, ok: false, gone: true };
          if (x.gone) return place(state, { ...x, chapter: own.n, from: null, to: null, gone: false }, null);
          const y = { ...x, chapter: own.n, from: tr.changes.mapPos(x.from, 1), to: tr.changes.mapPos(x.to, -1), gone: false };
          if (y.to < y.from) y.to = y.from;
          if (added.size && (y.from < own.body || y.to > own.end)) {
            const movedTo = section(state, indexAt(state, y.from));
            if (movedTo && movedTo.kind === 'chapter' && added.has(movedTo.n) && y.from >= movedTo.body && y.to <= movedTo.end) {
              y.chapter = movedTo.n;
              y.ok = right(state, y);
              return y.ok || x.state !== 'open' ? reanchor(state, y, movedTo) : place(state, y, null);
            }
          }
          y.ok = y.from >= own.body && y.to <= own.end && right(state, y);
          const out = y.ok || x.state !== 'open' ? y : place(state, y, added);
          return out.chapter !== x.chapter ? reanchor(state, out, sectionOf(state, 'chapter', out.chapter)) : out;
        });
      }
      for (const e of tr.effects) {
        if (e.is(put)) { const gone = new Set([...e.value.gone, ...e.value.items.map((x) => x.id)]); list = [...list.filter((x) => !gone.has(x.id)), ...e.value.items.map((x) => place(state, { ...x, runs: runs(x.words, x.instead) }, null)).filter((x) => x.from != null && !x.gone)]; }
        else if (e.is(settle)) list = list.map((x) => { if (!e.value.has(x.id)) return x; const y = { ...x, state: e.value.get(x.id) }; if (y.state !== 'open') return y; if (y.gone || !sectionOf(state, 'chapter', y.chapter)) return { ...y, from: null, to: null, ok: false, gone: true }; y.ok = right(state, y); return y.ok ? y : place(state, y, null); });
      }
      if (tr.effects.some((e) => e.is(dismiss))) return { list, cur: null };
      if (!tr.docChanged && !tr.selection && !tr.effects.length) return v;
      const cur = list.length ? inside(state, list, v.cur) : null; if (list === v.list && cur === v.cur) return v;
      return { list: list === v.list ? list : list.sort((a, b) => (a.from ?? Infinity) - (b.from ?? Infinity) || a.id.localeCompare(b.id)), cur };
    },
  });
  // Undo gives back what was decided as well as the words.
  const decided = invertedEffects.of((tr) => tr.effects.filter((e) => e.is(settle)).map((e) => { const was = tr.startState.field(field).list; return settle.of(new Map([...e.value.keys()].map((id) => [id, was.find((x) => x.id === id)?.state || 'open']))); }));

  // ---- in the line ----
  class In extends WidgetType {
    constructor(text, x, here, after) { super(); Object.assign(this, { text, id: x.id, agent: x.agent, here, after }); } eq(o) { return o.text === this.text && o.id === this.id && o.here === this.here && o.after === this.after; } ignoreEvent() { return false; }
    toDOM() { return h('ins', { class: 'ed-in' + (this.here ? ' here' : '') + (this.after ? ' after' : ''), 'data-agent': this.agent, 'data-id': this.id, title: room.agentName(this.agent) }, set(this.text)); }
  }
  const drawn = ({ list, cur }) => {
    const deco = []; for (const x of list) {
      if (x.state !== 'open' || x.gone || x.from == null) continue; const here = x.id === cur; if (!x.ok) { if (x.to > x.from) deco.push(Decoration.mark({ class: 'ed-since' + (here ? ' here' : ''), attributes: { 'data-agent': x.agent } }).range(x.from, x.to)); continue; }
      for (const r of x.runs) { if (r.to > r.from) deco.push(Decoration.mark({ tagName: 'del', class: 'ed-out' + (here ? ' here' : ''), attributes: { 'data-agent': x.agent, 'data-id': x.id } }).range(x.from + r.from, x.from + r.to)); if (r.insert) deco.push(Decoration.widget({ widget: new In(r.insert, x, here, r.to > r.from && !/^\s/.test(r.insert)), side: 1 }).range(x.from + r.to)); }
    }
    return Decoration.set(deco, true);
  };
  const shown = StateField.define({ create: () => Decoration.none, update: (v, tr) => (tr.state.field(field) !== tr.startState.field(field) || tr.docChanged ? drawn(tr.state.field(field)) : v), provide: (f) => Prec.low(EditorView.decorations.from(f)) });
  const press = EditorView.domEventHandlers({ mousedown(e, view) { const el = !e.button && e.target.closest?.('.ed-in'); if (!el) return false; const x = open(view.state).find((y) => y.id === el.dataset.id); if (!x) return false; e.preventDefault(); view.dispatch({ selection: { anchor: Math.min(x.to, view.posAtDOM(el)) } }); view.focus(); return true; } });
  const open = (state) => state.field(field).list.filter((x) => x.state === 'open' && !x.gone), current = (state) => { const v = state.field(field); return v.list.find((x) => x.id === v.cur && !x.gone) || null; };
  const alike = (state, x) => (x.beyond ? [x] : open(state).filter((y) => y.ok && !y.beyond && y.agent === x.agent && y.kind === x.kind));       // what goes further than you asked goes in alone

  // ---- in the margin: the reason, and what you can do where the caret is ----
  const glosses = new Map(); let due = false, count = -1; const whyOf = (x) => [x.beyond && x.story, x.why].filter(Boolean).join(' ');
  const word = (name, key, fn) => h('button', { type: 'button', class: 'word', ...key, onmousedown: (e) => e.preventDefault(), onclick: fn }, name);
  function gloss(x, here, same) {
    const el = room.gloss(x.agent, { kind: x.kind || '', inferred: false, text: x.ok ? whyOf(x) : 'You have changed these words since.' }); if (x.beyond) el.querySelector('.gx').before(h('p', { class: 'thr-how' }, FURTHER[x.beyond])); el.classList.add('sug'); el.dataset.id = x.id; el.classList.toggle('here', here); if (!x.ok) el.querySelector('.gx').append(h('p', { class: 'sug-was' }, h('s', null, x.words), ' ', h('b', null, set(x.instead))));
    if (here) el.append(h('div', { class: 'sug-acts' }, x.ok ? word('Take', keyed('Alt T'), () => take([x.id])) : '', word('Leave', keyed('Alt L'), () => leave([x.id])), same > 1 && x.ok ? word(`Take all ${same}`, keyed('Alt Shift T', x.kind || room.agentName(x.agent)), () => takeAlike()) : ''));
    else el.addEventListener('mousedown', (e) => { if (e.button) return; e.preventDefault(); const y = open(room.view().state).find((z) => z.id === x.id); if (y) see(y); }); return el;
  }
  function draw() {
    due = false; const view = room.view(), sides = room.sides(); if (dead || !view) return; const { state } = view, list = open(state), cur = state.field(field).cur; if (list.length !== count) { count = list.length; room.told(count); strip.draw(); } if (!sides) return;
    const P = sides.P, narrow = room.narrow(), { from, to } = view.viewport, want = new Map(); for (const x of list) if (x.id === cur || (!narrow && x.from >= from && x.from <= to && (x.why || !x.ok))) want.set(x.id, x);
    let changed = false; const drop = (id, g) => { P.items.left = P.items.left.filter((i) => i !== g.item); g.item.el.remove(); glosses.delete(id); changed = true; }; for (const [id, g] of [...glosses]) if (!want.has(id)) drop(id, g);
    for (const [id, x] of want) {
      const here = id === cur, same = here ? alike(state, x).length : 0, key = [x.ok, here, same, narrow, x.instead].join('|'); let g = glosses.get(id); if (g && g.key !== key) { drop(id, g); g = null; }
      if (!g) { const item = { el: gloss(x, here, same), kind: 'agent', agent: x.agent, from: x.from, fold: here ? false : undefined }; (narrow ? room.dock : P.left).append(item.el); P.items.left.push(item); glosses.set(id, g = { key, item }); changed = true; } g.item.from = x.from;
    }
    if (changed) sides.soon();
  }
  const soon = () => { if (!due) { due = true; queueMicrotask(draw); } };
  const watch = ViewPlugin.fromClass(class { update(u) { if (u.state.field(field) !== u.startState.field(field)) { for (const t of u.transactions) for (const e of t.effects) if (e.is(settle)) { tell(e.value); if (t.isUserEvent('undo')) queueMicrotask(() => after('Undone.')); else if (t.isUserEvent('redo')) queueMicrotask(() => announce('Done again.')); } const prev = new Map(u.startState.field(field).list.map((x) => [x.id, x])); const moved = new Map(); for (const x of u.state.field(field).list) { const was = prev.get(x.id); if (was && !x.gone && x.chapter !== was.chapter) { const base = x.ok ? readSnap(x.snap) : null; moved.set(x.id, x.ok ? { chapter: x.chapter, before: x.before, after: x.after, at: x.at, ...(x.snap && { snap: x.snap }), ...(base != null && { base }) } : { chapter: x.chapter, at: x.at ?? 0 }); } } if (moved.size) tellPlaces(moved); soon(); } else if (u.viewportChanged || u.geometryChanged) soon(); } });

  // ---- what was decided goes to the archive ----
  const owed = new Map(), movedOwed = new Map(); let telling = null, retry = 0;
  function tell(states) { for (const [id, s] of states) owed.set(id, s); send(); }
  function tellPlaces(places) { for (const [id, p] of places) movedOwed.set(id, p); send(); }
  function send() {
    clearTimeout(retry); if (telling || (!owed.size && !movedOwed.size)) return telling; const nowStates = new Map(owed), nowPlaces = new Map(movedOwed);
    const body = { ...(nowStates.size && { states: Object.fromEntries(nowStates) }), ...(nowPlaces.size && { places: Object.fromEntries(nowPlaces) }) };
    return telling = room.api('PATCH', url, body, { keepalive: true }).then(() => { for (const [id, s] of nowStates) if (owed.get(id) === s) owed.delete(id); for (const [id, p] of nowPlaces) if (movedOwed.get(id) === p) movedOwed.delete(id); telling = null; room.settled?.(); if (owed.size || movedOwed.size) return send(); }, () => { telling = null; if (!dead) retry = setTimeout(send, 5000); });
  }

  // ---- taking and leaving ----
  // Said when a key brings you to one, because what is drawn over the line is not heard: whose, what would change, why.
  function told() {
    const { state } = room.view(), list = open(state), x = current(state); if (!x) return '';
    const what = !x.ok ? 'You have changed these words since.' : x.instead ? `${quoted(x.words)} would become ${quoted(x.instead)}.` : `${quoted(x.words)} would be taken out.`, why = [x.beyond && FURTHER[x.beyond] + '.', whyOf(x)].filter(Boolean).join(' ');
    return `${room.agentName(x.agent)}, ${list.indexOf(x) + 1} of ${list.length}: ${what}${why ? ' ' + why : ''}`;
  }
  const after = (word) => announce([word, told() || 'No more suggestions.'].join(' '));
  const see = (x) => { room.to(x.from); };
  function next(by = 1) { const { state } = room.view(), list = open(state), cur = current(state), at = state.selection.main.head; if (!list.length) return false; const i = cur ? list.indexOf(cur) + by : by > 0 ? list.findIndex((x) => x.from >= at) : list.findLastIndex((x) => x.from < at); see(list[i < 0 ? (by > 0 ? 0 : list.length - 1) : i % list.length]); const x = current(room.view().state); announce([told(), x?.ok ? `${keyLabel('Alt T')} takes it, ${keyLabel('Alt L')} leaves it.` : x ? `${keyLabel('Alt L')} leaves it.` : ''].filter(Boolean).join(' ')); return true; }
  // On to the one that follows, if there is one further on.
  function on(from) { const view = room.view(), list = open(view.state), x = list.find((y) => y.from >= from) || list[0]; if (x) see(x); else view.focus(); }
  function take(ids) {
    const view = room.view(), want = new Set(ids); let floor = -1; const list = open(view.state).filter((x) => want.has(x.id) && x.ok && x.from >= floor && ((floor = x.to), true)); if (!list.length) return false; const at = list[0].from;
    view.dispatch({ changes: list.flatMap((x) => x.runs.map((r) => ({ from: x.from + r.from, to: x.from + r.to, insert: r.insert }))), effects: settle.of(new Map(list.map((x) => [x.id, 'taken']))), annotations: isolateHistory.of('full'), userEvent: 'suggestion.take' });
    on(at); if (list.length > 1) room.say(`${many(list.length, 'change')} taken.`); else after('Taken.'); return true;
  }
  function leave(ids) { const view = room.view(), want = new Set(ids), list = open(view.state).filter((x) => want.has(x.id)); if (!list.length) return false; view.dispatch({ effects: settle.of(new Map(list.map((x) => [x.id, 'left']))), annotations: isolateHistory.of('full'), userEvent: 'suggestion.leave' }); on(list[0].from); after('Left as it was.'); return true; }
  const takeAlike = () => { const { state } = room.view(), x = current(state); return !!x && take(alike(state, x).map((y) => y.id)); };
  const doing = { n: () => next(1), N: () => next(-1), t: () => { const x = current(room.view().state); return !!x && take([x.id]); }, T: takeAlike, l: () => { const x = current(room.view().state); return !!x && leave([x.id]); } };
  const onKey = (e) => {
    if (e.key === 'Escape' && strip.open && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); strip.close(); return; }
    const letter = altKey(e); if (!letter || !room.view() || !open(room.view().state).length) return; const k = e.shiftKey ? letter.toUpperCase() : letter; if (doing[k]) { e.preventDefault(); e.stopPropagation(); doing[k](); }
  }; room.root.addEventListener('keydown', onKey);

  // ---- asking ----
  let run = null, agents = null, agent = null, scope = 'chapter', trouble = '';
  const strip = (() => {
    let isOpen = false, by = null, drew = ''; const field = h('input', { class: 'pp-find', type: 'text', 'aria-label': 'What to look for', placeholder: 'Tighten this', spellcheck: 'true', onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); ask(); } } }), go = h('button', { type: 'button', class: 'sug-go', onclick: () => (run ? run.stop() : ask()) }), rest = h('div', { class: 'sug-rest' }), said = h('p', { class: 'sug-said', role: 'status' }), el = h('div', { class: 'type-line sug-line even', role: 'group', 'aria-label': 'Edits', tabindex: '-1', hidden: true }, h('div', { class: 'sug-ask' }, field, go), rest, said); room.root.append(el);
    offerSkills(field, room.id);
    // Chosen with the mouse, you write on in the field; by keyboard you stay in the row.
    const picks = (name, now, list, choose) => h('div', { class: 'picks', role: 'radiogroup', 'aria-label': name }, list.map(([id, label]) => h('button', { type: 'button', role: 'radio', 'data-k': name + id, 'aria-checked': String(id === now), tabindex: id === now ? '0' : '-1', onclick: (e) => { choose(id); draw(); if (e.detail) field.focus({ preventScroll: true }); }, onkeydown: (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const to = list[(list.findIndex((x) => x[0] === id) + d + list.length) % list.length][0]; choose(to); draw(); el.querySelector(`[data-k="${name + to}"]`)?.focus(); } }, label)));
    function draw() {
      if (!isOpen) return; const { state } = room.view(), chosen = !state.selection.main.empty, n = open(state).length, ready = open(state).filter((x) => x.ok && !x.beyond).length, many_ = sections(state).filter((s) => s.kind === 'chapter').length > 1, scopes = [...(chosen ? [['words', 'These words']] : []), ['chapter', many_ ? 'This chapter' : 'All of it'], ...(many_ ? [['draft', 'The whole draft']] : [])]; if (!scopes.some((x) => x[0] === scope)) scope = 'chapter';
      const key = JSON.stringify([scopes, scope, agents, agent, n, ready, !!run, trouble, run?.text]); if (key === drew) return; drew = key; const k = rest.contains(document.activeElement) && document.activeElement.dataset.k;
      go.textContent = run ? 'Stop' : 'Ask'; go.disabled = !run && !agent; said.replaceChildren(...(!run && trouble === NO_AGENT ? [toAgentsSettings(() => strip.close())] : [run ? run.text : trouble]));
      rest.replaceChildren(h('div', { class: 'sug-row' }, picks('Where', scope, scopes, (x) => { scope = x; }), agents?.length > 1 ? picks('Who', agent, agents.map((a) => [a, room.agentName(a)]), (x) => { agent = x; room.store.set('lastAgent', x); }) : ''), n ? h('div', { class: 'sug-row sug-left' }, h('span', { class: 'sug-n' }, many(n, 'suggestion')), h('button', { type: 'button', 'data-k': 'next', ...keyed('Alt N'), onclick: () => { close(true); next(1); } }, 'Next'), ready ? h('button', { type: 'button', 'data-k': 'take', onclick: () => { const ids = open(room.view().state).filter((x) => !x.beyond).map((x) => x.id); close(true); take(ids); } }, 'Take all') : '', h('button', { type: 'button', 'data-k': 'leave', onclick: () => { const ids = open(room.view().state).map((x) => x.id); close(true); leave(ids); } }, 'Leave all')) : '');
      if (k) (rest.querySelector(`[data-k="${k}"]`) || field).focus({ preventScroll: true });
    }
    async function who(force = true) { try { const have = await yourAgents({ force }); agents = room.agents.filter((id) => have.includes(id)); } catch { agents = []; } const last = room.store.get('lastAgent', null); agent = agents.includes(agent) ? agent : agents.includes(last) ? last : agents[0] || null; if (!agents.length) trouble = NO_AGENT; else if (trouble === NO_AGENT) trouble = ''; draw(); }
    const back = comingBack(() => { if (isOpen && !agents?.length) who(true); });
    function show(from) { by = from || document.activeElement; isOpen = true; drew = ''; trouble = ''; if (!room.view().state.selection.main.empty) scope = 'words'; else if (scope === 'words') scope = 'chapter'; const sel = getSelection(); if (scope === 'words' && sel.rangeCount && room.view().contentDOM.contains(sel.anchorNode)) CSS.highlights?.set('edited', new Highlight(sel.getRangeAt(0).cloneRange())); /* still seen while you write in the field */ el.hidden = false; draw(); who(); field.focus({ preventScroll: true }); field.select(); }
    function close(quiet) { if (!isOpen) return; isOpen = false; el.hidden = true; CSS.highlights?.delete('edited'); room.closed(quiet === true ? null : by, 'suggest'); }
    return { el, field, draw, show, close, back, get open() { return isOpen; }, focus: () => field.focus() };
  })();
  // The words chosen, chapter by chapter, as they can be found again.
  function chosen(state) { const { from, to } = state.selection.main; return sections(state).flatMap((s) => { const a = Math.max(from, s.body), b = Math.min(to, s.end); if (s.kind !== 'chapter' || b <= a) return []; const t = state.doc.sliceString(s.body, s.end); return t.slice(a - s.body, b - s.body).trim() ? [{ n: s.n, part: anchor(t, a - s.body, b - s.body) }] : []; }); }
  async function ask() {
    const what = strip.field.value.trim() || strip.field.placeholder, { state } = room.view(), who = agent; if (run || !who) return; const s = section(state, indexAt(state, state.selection.main.head)), where = scope === 'draft' ? null : scope === 'words' ? chosen(state) : s?.kind === 'chapter' ? [{ n: s.n }] : [];
    trouble = ''; if (where && !where.length) { trouble = 'There are no words here.'; return strip.draw(); }
    const it = hear(who, newRun()); if (!await room.save()) return it.over('These words are not in the archive yet.', true); if (run !== it || dead) return; strip.close(); room.view().focus(); it.begin({ run: it.name, agent: who, ask: what, where }, url + '/ask');
  }
  // What an agent reads goes on when you leave the Studio or close the window, and is heard again when you are back.
  function hear(who, named) {
    const ctrl = new AbortController(), name = room.agentName(who), it = run = { name: named, text: name + ' is reading.', added: 0, pieces: 1, held: 0, stop() { ctrl.abort(); stopRun(named).catch((e) => room.say(e.message)); over(it.added ? `Stopped. ${many(it.added, 'suggestion')}.` : 'Stopped.'); } };
    const over = (text, bad) => { if (run !== it) return; run = null; if (dead) return; if (bad) trouble = text; strip.draw(); room.say(text, it.added ? { word: 'Next', fn: () => next(1) } : null); }, reading = () => { if (run === it && !dead) { strip.draw(); room.say(it.text, { word: 'Stop', fn: () => it.stop() }, true); } };
    const far = (n) => `${name} has read ${n} of ${it.pieces}.`; it.over = over; it.begin = (payload, from) => { if (payload) reading(); room.hear(from, payload, {
      ctrl, otherwise: 'message', onFail(m, said) { if (payload || said?.code) return over(m, said?.code !== 'stopped'); run = null; if (!dead) start(); /* over before it was heard: what came of it is in the archive */ }, unfinished: () => over('The answer was broken off.', true),
      onEvent(kind, data) {
        if (dead) return true;
        if (kind === 'started') { it.pieces = data.pieces; it.held = Math.max(it.held, Number(data.held) || 0); if (!payload) { it.added = data.added || 0; if (data.done) it.text = far(data.done); reading(); } } else if (kind === 'suggestion') { if (data.base && data.suggestion?.snap) loadSnaps({ [data.suggestion.snap]: data.base }); it.added++; room.view().dispatch({ effects: put.of({ items: [data.suggestion], gone: data.gone || [] }) }); }
        else if (kind === 'read' && it.pieces > 1 && data.done < it.pieces) { it.text = far(data.done); reading(); }
        else if (kind === 'done') {
          it.added = Math.max(it.added, data.added || 0);
          const skipped = Math.max(it.held, Number(data.held) || 0);
          const leftAlone = skipped ? ` ${many(skipped, 'private chapter')} left alone.` : '';
          if (!payload) start();
          over((it.added ? `${name} made ${many(it.added, 'suggestion')}.` : data.dropped ? `${name} answered, but not about words that stand here.` : `${name} would change nothing.`) + leftAlone);
          return true;
        }
        return false;
      },
    }); };
    it.end = () => ctrl.abort(); return it;
  }

  let readyP = null;
  function start(seed = null) {
    return readyP = (async () => {
      let list, asked, bases;
      if (seed && Array.isArray(seed.suggestions)) {
        list = seed.suggestions;
        asked = seed.asked;
        bases = seed.bases;
      } else {
        try { ({ suggestions: list, asked, bases } = await room.api('GET', url)); } catch { return; }
      }
      if (bases) loadSnaps(bases);
      const view = room.view(); if (dead || !view) return; if (asked && !run) hear(asked.agent, room.id).begin(null, '/api/answers/' + encodeURIComponent(room.id)); const there = new Set(list.map((x) => x.id)), gone = open(view.state).filter((x) => !there.has(x.id)).map((x) => x.id); if (!list.length && !gone.length) return; view.dispatch({ effects: put.of({ items: list, gone }) });
      // Taken, but the window closed before that was written down: the new words stand where the old ones were.
      const done = open(view.state).filter((x) => {
        const s = !x.ok && x.instead && sectionOf(view.state, 'chapter', x.chapter);
        if (!s) return false;
        const text = view.state.doc.sliceString(s.body, s.end);
        const base = readSnap(x.snap);
        if (typeof base === 'string' && typeof x.at === 'number' && base.startsWith(x.words, x.at)) return carryStandsAs(base, text, x.at, x.at + x.words.length, x.instead);
        return locate(text, { ...x, words: x.instead }) >= 0;
      }); if (done.length) view.dispatch({ effects: put.of({ items: [], gone: done.map((x) => x.id) }) }), tell(done.map((x) => [x.id, 'taken']));
    })();
  }
  const focusId = (id) => { const view = room.view(); const x = view && open(view.state).find((y) => y.id === id); if (!x) return false; see(x); return true; };
  const hush = () => { const view = room.view(); if (!view || !current(view.state)) return false; view.dispatch({ effects: dismiss.of(null) }); return true; };
  return { extensions: [field, decided, shown, press, watch], start, ready: () => readyP || start(), strip, focusId, hush, get count() { return Math.max(0, count); }, again: soon, destroy() { dead = true; strip.back(); run?.end?.(); clearTimeout(retry); CSS.highlights?.delete('edited'); if (owed.size || movedOwed.size) { telling = null; send(); } room.root.removeEventListener('keydown', onKey); strip.el.remove(); } };
}
