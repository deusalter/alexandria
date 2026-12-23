// While you write: when you pause, one passage of your own books and notes may come to stand beside the paragraph you are
// in, on a thread. Mostly nothing does. It takes only room that is free, never moves the page, does not change while you
// type, and goes with the paragraph or with Esc.
import { EditorView } from '../vendor/codemirror/view.js';
import { keyed } from '../js/commands.js';
import { h } from '../js/dom.js';
import { textOf } from '../reader/set.js';
import { pictureIn } from '../studio/picture.js';
import { indexAt, section } from '../studio/text.js';

// On once what is found is good enough to be shown: then it can be turned off under Type.
export const READY = false;

const REST = 2500, GAP = 10, SIDE = { agrees: 'for', contradicts: 'against' }, KEEP = 200;
const wordsOf = (t) => new Set(t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
/** Whether two texts are one paragraph, before and after more was written in it: most words of the shorter are in the longer. */
export function samePlace(a, b) { const x = wordsOf(a), y = wordsOf(b), [few, many] = x.size < y.size ? [x, y] : [y, x]; if (!few.size) return false; let n = 0; for (const w of few) if (many.has(w)) n++; return n / few.size >= .6; }
/** The paragraph the caret is in, when it is one of your own: { from, to, text, n } */
export function paragraph(state) {
  const r = state.selection.main, s = section(state, indexAt(state, r.head)); if (!r.empty || !s || s.kind !== 'chapter' || r.head < s.body) return null; const doc = state.doc; let a = doc.lineAt(r.head), b = a; if (!a.text.trim()) return null;
  while (a.from > s.body && doc.line(a.number - 1).text.trim()) a = doc.line(a.number - 1); while (b.to < s.end && doc.line(b.number + 1).text.trim()) b = doc.line(b.number + 1);
  const text = state.sliceDoc(a.from, b.to); return /^(?:#|>|\[\^[^\]]+\]:|\s*[*_-](?:\s*[*_-]){2,}\s*$)/.test(text) || pictureIn(a.text) ? null : { from: a.from, to: b.to, text, n: s.n };
}
/** The first free place of this height from `top` on that begins above `last`. taken: [[top, bottom]]. Or null. */
export function freeAt(top, last, height, taken) {
  let y = top; for (const [a, b] of [...taken].sort((p, q) => p[0] - q[0])) if (y + height + GAP > a && y < b + GAP) y = b + GAP; return y <= last ? y : null;
}
/** The words around a quotation, as whole sentences where they are near: [before, after]. */
export function around(text, start, end) {
  const before = text.slice(0, start), after = text.slice(end), a = Math.max(0, before.length - 180), s = a ? before.slice(a).replace(/^.*?[.!?]["”’)]*\s+|^\S*\s+/s, '') : before, t = after.length > 180 ? after.slice(0, 180).replace(/(?<=[.!?]["”’)]*)\s+[^.!?]*$|\s+\S*$/s, '') : after; return [s, t];
}

// room: { id, A, api, go, store, agentName, view(), sides(), narrow(), readAt(workId, { text, block, start, end }), quote(q), busy() }
export function makeNear(room) {
  const key = 'near.' + room.id; let timer = 0, turn = 0, dead = false, here = null, asked = '', quiet = false, it = null, el = null, thread = null, whole = false, dy = 0, none = false, away = [];
  const on = () => READY && !none && room.store.get('type.studio', {}).near !== false;
  const kept = () => room.store.get(key, []), put = (list, x) => [...list, { ref: x.ref, beside: here.text.slice(0, 600) }].slice(-KEEP);
  const not = (text) => [...new Set([...kept(), ...away].filter((x) => samePlace(x.beside, text)).map((x) => x.ref))];

  function under(on) { for (const x of room.sides()?.P?.items.right || []) x.el.classList.toggle('under-near', !!on?.(x.el.getBoundingClientRect())); }   // a footnote the open slip would cut in two steps aside
  function take() { under(); el?.remove(); thread?.remove(); el = thread = it = null; whole = false; }
  function leave() { clearTimeout(timer); turn++; here = null; asked = ''; quiet = false; take(); }
  function update(u) {
    if (!on()) { if (here || el) leave(); return; }
    if (u.docChanged && here) { here.from = u.changes.mapPos(here.from, 1); here.to = u.changes.mapPos(here.to, -1); }
    const r = u.state.selection.main, inside = !u.docChanged && !r.empty && here && r.from >= here.from && r.to <= here.to;   // words chosen in the same paragraph: you are still there
    if ((u.docChanged || u.selectionSet) && !inside) {
      const p = paragraph(u.state), same = p && here && p.from <= here.to && p.to >= here.from && p.n === here.n, wrote = !same || p.text !== here.text; if (!same) leave(); if (p) here = p;
      if (p && u.docChanged && wrote) {   /* what changes elsewhere in the draft is no reason to ask, or not to */ clearTimeout(timer); turn++; if (!quiet && !it && u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete'))) timer = setTimeout(ask, REST); }
    }
    if (el && (u.docChanged || u.geometryChanged)) settle();
  }
  async function ask() {
    const view = room.view(); if (dead || !here || it || !view?.hasFocus || room.narrow() || here.text === asked || wordsOf(here.text).size < 8) return; const mine = ++turn, p = here; asked = p.text;
    let found; try { found = (await room.api('POST', '/api/connections/while-writing', { paragraph: p.text.slice(0, 6000), manuscriptId: room.id, chapterId: `${room.id}/${String(p.n).padStart(2, '0')}`, dismissedRefs: not(p.text), limit: 1 })).items?.[0]; } catch (e) { if (e.status === 404) none = true; return; }
    if (!found || dead || mine !== turn) return; let rest = ['', '']; if (found.textId && found.blockId && found.kind === 'book') try { const t = await room.A.loadText(found.textId, { prefetch: false }), b = t.blocks.find((x) => x.id === found.blockId), text = b && textOf(b); if (text?.slice(found.start, found.end) === found.quote) rest = around(text, found.start, found.end); } catch { /* the words alone are enough */ }
    if (dead || mine !== turn || !here || room.busy()) return; it = { ...found, rest }; draw(); settle(true);
  }

  // ---- how it stands ----
  const from = () => [it.author, it.title].filter(Boolean).join(', '), word = (name, fn) => h('button', { type: 'button', class: 'word', onclick: (e) => { e.stopPropagation(); fn(); } }, name);
  // How it bears on the paragraph is said only by an agent that has read both, and signs it.
  function draw() {
    const held = el?.contains(document.activeElement), agent = it.judged && it.agent, side = agent && SIDE[it.relation] || 'for', by = h('div', { class: 'near-by' }, h('span', null, from()), agent ? h('b', null, room.agentName(agent)) : null), cls = `near even ${side}${agent ? ' signed' : ''}${whole ? ' whole' : ''}`, P = room.sides()?.P; if (!P) return take();
    if (!el) { el = h('div'); thread = h('div', { class: 'near-thread', 'aria-hidden': 'true' }); P.body.append(thread, el); el.addEventListener('mousedown', (e) => { if (!whole) e.preventDefault(); }); el.addEventListener('click', () => { if (!whole) open(); }); el.addEventListener('keydown', keys); el.addEventListener('focusout', (e) => { if (whole && !el.contains(e.relatedTarget) && document.hasFocus()) fold(); }); }
    el.className = cls; if (agent) el.dataset.agent = agent; for (const [k, v] of Object.entries(whole ? { role: 'group', tabindex: '-1', 'aria-label': from(), title: '', 'aria-keyshortcuts': '' } : { role: 'button', tabindex: '-1', 'aria-label': `${from()}: ${it.quote}`, ...keyed('Alt W') })) if (v) el.setAttribute(k, v); else el.removeAttribute(k);
    el.replaceChildren(...(whole ? [h('p', { class: 'near-words' }, it.rest[0] ? h('span', null, it.rest[0]) : null, it.quote, it.rest[1] ? h('span', null, it.rest[1]) : null), by, h('div', { class: 'near-acts' }, word('Open', read), it.kind === 'book' && it.workId && it.textId ? word('Quote', quote) : null, word('Not this', never))] : [h('p', { class: 'near-words' }, it.quote), by])); if (held) el.querySelector('button')?.focus({ preventScroll: true });
  }
  // Beside its paragraph, where nothing else stands. A footnote that needs the place has it.
  function settle(first) {
    if (!el) return; const mine = it; if (first) el.style.width = Math.min(room.sides().P.right.getBoundingClientRect().width, 300) + 'px'; room.view().requestMeasure({ key: keys, read: (view) => {
      if (!el || it !== mine || !here) return null; const P = room.sides().P, body = P.body.getBoundingClientRect(), m = P.right.getBoundingClientRect(), a = view.coordsAtPos(here.from, 1), b = view.coordsAtPos(Math.min(here.to, view.state.doc.length), -1); if (!a || !b) return first ? { gone: true } : null; if (room.narrow() || m.width < 150) return { gone: true };
      const top = a.top - body.top, end = b.bottom - body.top, page = view.scrollDOM.getBoundingClientRect(), H = el.offsetHeight, taken = P.items.right.filter((x) => x.el.isConnected && !x.el.hidden).map((x) => { const r = x.el.getBoundingClientRect(); return [r.top - body.top, r.bottom - body.top]; }), bottom = page.bottom - body.top - 64;
      if (first) { const from = Math.max(top, page.top - body.top + GAP); let y = freeAt(from, Math.max(top, end - 24, end > from ? from : 0), H, taken); if (y != null && y + H > bottom) { y = bottom - H; if (y + H < from || taken.some(([p, q]) => y < q + GAP && y + H + GAP > p)) y = null; } if (y == null) return { gone: true }; dy = y - top; }   /* near the foot of the page it stands a little higher */ else if (!whole && taken.some(([p, q]) => top + dy < q && top + dy + H > p)) return { gone: true };
      const y = top + dy; return { x: m.left - body.left, w: m.width, top, end, y: whole ? Math.min(y, Math.max(page.top - body.top + GAP, bottom - H)) : y };
    }, write: (g) => { if (!g || !el || it !== mine) return; if (g.gone) { const held = el.contains(document.activeElement); take(); if (held) room.view().focus(); return; } el.style.left = g.x + 'px'; el.style.width = Math.min(g.w, 300) + 'px'; el.style.top = Math.round(g.y) + 'px'; Object.assign(thread.style, { left: g.x + 'px', top: Math.round(Math.min(g.top, g.y)) + 'px', height: Math.round(g.end - Math.min(g.top, g.y)) + 'px' }); el.classList.add('there'); thread.classList.add('there'); const o = whole && el.getBoundingClientRect(); under(o ? (r) => r.top < o.bottom && r.bottom > o.top : null); } });
  }

  // ---- what you do with it ----
  function open() { if (!it || !el) return false; whole = true; draw(); settle(); el.querySelector('button').focus({ preventScroll: true }); return true; }
  function fold() { if (!whole || !it) return; whole = false; draw(); settle(); }
  function keys(e) {
    const all = [...el.querySelectorAll('button')], i = all.indexOf(document.activeElement), d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); room.view().focus(); fold(); } else if (d) { e.preventDefault(); e.stopPropagation(); all[(i + d + all.length) % all.length]?.focus(); }
    else if (e.key === 'Tab') { const to = i + (e.shiftKey ? -1 : 1); if (!all[to]) { e.preventDefault(); room.view().focus(); } }
  }
  const back = () => { room.view().focus(); take(); };
  function read() { const x = it; if (x.kind === 'book' && x.workId) { room.view().focus(); fold(); room.readAt(x.workId, { text: x.textId, block: x.blockId, start: x.start, end: x.end }); } else room.go(x.open); }
  function quote() { const x = it, work = room.A.get(x.workId) || { id: x.workId }; quiet = true; back(); room.quote({ text: x.quote, work, textId: x.textId, block: x.blockId }); }
  function never() { room.store.set(key, put(kept(), it)); quiet = true; back(); }
  // Esc: this one goes, and nothing else comes beside this paragraph until you have been somewhere else.
  function hush(target) { if (!it || whole || !room.view().contentDOM.contains(target)) return false; away = put(away, it); quiet = true; take(); return true; }
  return { extensions: [EditorView.updateListener.of(update)], hush, open: () => (whole ? (room.view().focus(), fold(), true) : open()), get up() { return !!it; }, get whole() { return whole; }, retune() { if (!on()) leave(); }, again() { if (el) settle(); }, destroy() { dead = true; leave(); } };
}
