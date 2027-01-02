// Work asked of an agent, in your notes: it is asked where the folders stand, and comes back there. What it changed in this
// note is in its ink until you have been there; the thread leads to what it did in the draft and in other notes.
import { altKey } from '../js/commands.js';
import { questionWords } from '../js/project-rules.js';
import { h } from '../js/dom.js';
import { announce } from '../js/pieces.js';
import { closed, struck } from '../desk/withheld.js';
import { anchor, locate } from '../desk/passage.js';
import { isIn } from './near.js';
import { carry, endsOf, withEnds } from '../js/mind/line-ends.js';
import { move } from '../reader/margin.js';
import { makeAsking, mendsOf } from './asking.js';
import { arrived, called, counted, drawnOf, entries, goesWith, handOf, eyeOf, inShort, makeBack, many, onWay, unseen, whoDid } from './back.js';
import { stretches, together } from './stand.js';
import { makeThread } from './thread.js';
import { leave } from './told.js';

const LOOKED = 1600, HANDS = ['claude', 'codex', 'antigravity'], plain = (t) => t.replace(/\r\n?/g, '\n'), enc = (p) => p.split('/').map(encodeURIComponent).join('/'), urlOf = (id) => `/api/manuscripts/${encodeURIComponent(id)}/asked`;
const base = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/i, ''), up = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const opened = new Map();       // the work whose thread you left open in this window: its note, while you go from one to the other. One for each note; the others are a line under it

/** The novel this note belongs to: { novel }, or { among } to choose from. */
const novelOf = (api, path) => api('GET', '/api/novel-of?path=' + encodeURIComponent(path));
/** An agent you asked wrote in a note you are writing in. was: the text both began from, now: the file, mine: gives what is on
    the page. → { text, waits: [{ ms, id, only }] } with its changes in it that stand clear of yours, or null when more than that happened. */
export async function meetNote(api, { path, was, now, mine }) {
  const { novel } = await novelOf(api, path); if (!novel) return null; const { asked } = await api('GET', urlOf(novel.id)), from = plain(was), theirs = plain(now);
  const changes = asked.flatMap((r) => r.changes.filter((c) => c.path === path && isIn(c) && theirs.includes(c.instead) && !stretches(from, c)?.length).map((c) => ({ ...c, id: r.id + '/' + c.id }))); if (!changes.length) return null;
  const got = together(from, theirs, plain(mine()), changes); if (!got) return null; const by = Map.groupBy(got.waits.map((id) => id.split('/')), ([a]) => a);
  const ends = carry(endsOf(now), theirs, got.text);
  return { text: withEnds(got.text, ends), waits: [...by].map(([id, l]) => ({ ms: novel.id, id, only: l.map((x) => x[1]) })) };
}
export const stepAside = (api, waits) => Promise.all(waits.map((w) => api('POST', `${urlOf(w.ms)}/${w.id}/beside`, { only: w.only }).catch(() => {})));

// room: { api, col, body, scroll, path(), save(), follow(), agentsHere, agentName, gloss, store, slot, coming, go, say(text, act) }
export function makeNoted(room) {
  let left = null, novel = null, among = [], list = [], asking = null, dead = false, timer = 0, loading = null, stale = false, about = null, at = null;       // at: where you were writing when you asked
  const place = h('div', { class: 'nc-work', hidden: true }), foot = h('div', { class: 'thr nc-do even' }), looked = new Set(), shut = new Set(), mine = new Set(), out = new Map(), name = (r) => whoDid(r, room.agentName); room.col.querySelector(':scope > .nc-list').before(place);
  const of = (r) => r.about.path === room.path() || r.pages.some((p) => p.path === room.path()) || r.changes.some((c) => c.path === room.path()), news = (r) => r.state === 'running' || (r.state === 'stopped' && !r.seen) || unseen(r) || (r.state === 'done' && !r.seen && !entries(r).length);
  const shown = (r) => !shut.has(r.id) && (mine.has(r.id) || (of(r) && news(r))), url = () => urlOf(novel.id), here = (r) => r.changes.filter((c) => c.path === room.path() && c.state === 'made');
  const width = () => (place.clientWidth || room.col.clientWidth) - 6;

  // ---- on the page ----
  const paint = (by) => { if (!window.CSS?.highlights) return; for (const a of HANDS) by[a]?.length ? CSS.highlights.set('hand-' + a, new Highlight(...by[a])) : CSS.highlights.delete('hand-' + a); by.about ? CSS.highlights.set('hand-about', new Highlight(...by.about)) : CSS.highlights.delete('hand-about'); };
  function marks() { const text = plain(room.body.text()); return list.filter(shown).flatMap((r) => here(r).filter((c) => !c.seen || looked.has(r.id + '/' + c.id)).map((c) => ({ r, c, ranges: (stretches(text, c) || []).filter((x) => x.to > x.from).flatMap((x) => room.body.shown(x.from, x.to)) }))); }
  function mark() { if (dead) return; const by = {}; for (const m of marks()) (by[handOf(m.r, m.c)] ||= []).push(...m.ranges); if (about) by.about = room.body.shown(about.from, about.to); paint(by); clearTimeout(timer); timer = setTimeout(been, LOOKED); }
  const redrawn = new MutationObserver(() => mark()); redrawn.observe(room.body.el, { childList: true });
  /** What stood before your eyes for a moment, you have seen. It keeps its ink until you leave. */
  function been() {
    if (dead || document.visibilityState !== 'visible') return; const box = room.scroll.getBoundingClientRect(), by = new Map(); for (const { r, c, ranges } of marks()) { const id = r.id + '/' + c.id, at = ranges[0]?.getBoundingClientRect(); if (looked.has(id) || !at?.height || at.top < box.top || at.bottom > box.bottom) continue; looked.add(id); by.set(r.id, [...(by.get(r.id) || []), c.id]); }
    for (const [id, only] of by) { mine.add(id); room.api('POST', `${url()}/${id}/seen`, { only }).then(({ asked }) => { list = list.map((x) => (x.id === id ? asked : x)); draw(); }, () => { for (const c of only) looked.delete(id + '/' + c); }); }
  }
  room.scroll.addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(been, LOOKED); }, { passive: true });
  function toChange(c) { const l = stretches(plain(room.body.text()), c)?.[0], at = l && room.body.shown(l.from, Math.max(l.to, l.from + 1))[0]?.getBoundingClientRect(), box = room.scroll.getBoundingClientRect(); if (at) room.scroll.scrollTop += at.top - box.top - box.height * .35; }

  // ---- where the folders stand ----
  async function load() {
    if (!novel) return; if (loading) { stale = true; return loading; } return loading = (async () => { do { stale = false; let got; try { got = (await room.api('GET', url())).asked; } catch { break; } if (dead) return; const was = new Map(list.map((r) => [r.id, r])); list = got; for (const r of got.toReversed()) if (was.get(r.id)?.state === 'running' && r.state !== 'running' && shown(r) && opened.size) { const on = list.find(full); if (on && ([r.id, left].includes(on.id) || on.state !== 'done')) { left = null; openHere(r.id); } } mark(); draw(); for (const r of got) if (was.get(r.id)?.state === 'running' && r.state !== 'running' && shown(r)) announce(r.state === 'done' ? `${name(r)}: ${counted(r) || 'an answer'}.` : `${name(r)}: ${r.problem || 'Stopped.'}`); } while (stale); })().finally(() => { loading = null; });
  }
  async function act(r, what, body) { try { if (what === 'back' || what === 'take') await room.save(); const { asked } = await room.api('POST', `${url()}/${r.id}/${what}`, body || {}); list = list.map((x) => (x.id === asked.id ? asked : x)); if (what === 'back' || what === 'take') { mine.add(r.id); await room.follow(); } if (asked.stayed?.length) room.say(`${many(asked.stayed.length, 'change')} stayed: you have written there since.`); mark(); draw(); return asked; } catch (e) { room.say(e.message || 'That did not work.'); return null; } }
  function away(r) { shut.add(r.id); mine.delete(r.id); opened.delete(r.id); mark(); draw(); room.api('POST', `${url()}/${r.id}/seen`, {}).catch(() => {}); back(); }
  const back = () => { if (at == null) { const to = room.home(); to.focus({ preventScroll: true }); if (asking?.form.busy) to.addEventListener('click', (e) => { if (!e.detail && asking?.form.busy) { e.preventDefault(); e.stopImmediatePropagation(); } }, { capture: true, once: true }); /* a space you typed a moment too late is not a press */ } else room.body.back(at); if (!asking) at = null; }, full = (r) => opened.get(r.id) === room.path(), openHere = (id) => { for (const [x, path] of opened) if (path === room.path()) opened.delete(x); if (id) opened.set(id, room.path()); };
  const title = (n) => (n ? 'Chapter ' + n : novel.title);
  const there = (r, at, f) => { onWay({ ms: novel.id, id: r.id, found: f?.id, at }); room.go(at.n ? `#studio/${novel.id}/${String(at.n).padStart(2, '0')}` : '#human-memory/n/' + enc(at.path)); };
  const body = makeBack({ agentName: room.agentName, wide: () => Math.round(width()), say: room.say, gloss: room.gloss, go: room.go, at: there, act, agentsHere: room.agentsHere, answer: (r, by) => begin(r, by ? { by, ...(r.state === 'stopped' && r.ask ? { words: r.ask } : {}) } : null), get here() { return room.path(); }, to: toChange,
    there: (r, s, f) => (s.path === room.path() ? toChange({ ...s, instead: s.words }) : there(r, s, f)), mend: (r, f) => begin(null, mendsOf(r, f)), point: (r, id) => out.get(r.id)?.thread.show(id) });
  function make(r) {
    const it = { r }, open = () => { if (asking) close(); openHere(it.r.id); draw(); it.el.focus({ preventScroll: true }); };
    it.thread = makeThread({ slot: room.slot, coming: room.coming, press: (id) => { const c = it.r.changes.find((x) => x.id === id); if (c?.n) there(it.r, c); } });
    it.name = h('button', { type: 'button', class: 'thr-name', onclick: () => (full(it.r) && !asking ? (openHere(null), draw()) : open()) }); it.body = h('div', { class: 'thr-body' }); it.el = h('section', { class: 'thr even', 'data-work': novel.id + '/' + r.id, role: 'group', tabindex: '-1' }, h('button', { type: 'button', class: 'thr-close', 'aria-label': 'Put away', title: 'Put away', onclick: () => away(it.r) }), it.head = h('div', { class: 'thr-head' }, it.name, it.said = h('p', { class: 'thr-said', hidden: true })), it.thread.el, it.body);
    it.short = () => inShort(it.r, room.agentName, open, act); return it;
  }
  let was = room.path(); function renamed() { const now = room.path(); if (was && now && now !== was) for (const [id, path] of opened) if (path === was) opened.set(id, now); was = now || was; }       // what is open here stays so under the note's new name
  function draw() {
    if (dead) return; renamed(); const all_ = list.filter((r) => shown(r) && asking?.after?.id !== r.id), one = asking ? null : all_.find(full), want = [...(one ? [one] : []), ...all_.filter((r) => r !== one).sort((a, b) => (a.id < b.id ? -1 : 1))], whole = asking || one; for (const [id, it] of out) if (!want.some((r) => r.id === id)) { it.el.remove(); out.delete(id); }
    room.col.classList.toggle('working', !!whole); place.hidden = !whole && !want.length;
    let last = asking?.form?.name?.(), i = asking ? 1 : 0; for (const r of want) {
      let it = out.get(r.id); if (!it) out.set(r.id, it = make(r)); if (place.children[i] !== it.el) move(place, it.el, place.children[i] || null); i++; it.r = r; const all = r === one, w = Math.round(width()), text = called(r, title); it.head.hidden = !all && text === last; last = text; const key = JSON.stringify([r, all, w, text, document.documentElement.dataset.theme]); if (it.key === key) continue; it.key = key;
      const on = (it.body.contains(document.activeElement) || (foot.of === it && foot.contains(document.activeElement))) && document.activeElement.textContent; it.said.replaceChildren(...questionWords(r.ask, r.skills)); it.said.hidden = !all || r.state !== 'done'; it.name.textContent = text; it.name.setAttribute('aria-expanded', String(all)); it.name.classList.toggle('long', !all || text.length > 16); it.el.classList.toggle('short', !all); it.el.setAttribute('aria-label', `${name(r)}: ${r.ask}`); it.el.dataset.agent = r.agent; it.el.dataset.state = r.state; it.body.replaceChildren(...(all ? body(r, null) : it.short())); if (on) ([...it.body.querySelectorAll('button')].find((b) => b.textContent === on && !b.closest('[inert]')) || it.el).focus({ preventScroll: true });
      it.thread.draw(r.thread, { name: text, wide: w, working: r.state === 'running' && !(all && r.parts?.length), eye: eyeOf(r), ...drawnOf(r), knots: r.changes.filter((c) => c.f != null && ['made', 'waiting', 'back'].includes(c.state)).map((c) => ({ id: c.id, f: c.f, by: handOf(r, c), state: c.state, further: !!c.beyond, label: `${c.where}${c.why ? ': ' + c.why : ''}` })) });
    }
    reach(one && out.get(one.id));
  }

  /** Under an answer longer than the window, what you can do with all of it stays in sight. */
  function reach(it) {
    const own = it?.body.querySelector(':scope > .thr-acts'), acts = foot.firstChild; if (acts && (own || foot.of !== it)) acts.remove(); else if (acts) move(it.body, acts, it.body.querySelector(':scope > :is(.thr-further, .thr-finds)')); foot.remove(); const last = it?.body.querySelector(':scope > .thr-acts');
    if (last && place.clientHeight && place.scrollHeight > place.clientHeight + 2) { foot.of = it; foot.dataset.agent = it.r.agent; place.after(foot); move(foot, last); }
  }

  // ---- asking ----
  /** A note outside the folders of a novel: you say which one it is for, and its folder belongs to it from then on. */
  function which() { const l = h('div', { class: 'thr nc-which even', role: 'radiogroup', 'aria-label': 'For which novel' }, among.map((m) => h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', class: 'thr-name', onclick: async () => { try { const b = await room.api('GET', `/api/manuscripts/${encodeURIComponent(m.id)}/belongs`); novel = await room.api('PUT', `/api/manuscripts/${encodeURIComponent(m.id)}/belongs`, { folders: [...b.folders, up(room.path())] }); l.remove(); asking = null; await load(); begin(); } catch (e) { room.say(e.message); } } }, m.title))); l.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }); asking = { form: { el: l, focus: () => l.querySelector('button').focus(), destroy: () => l.remove(), redraw() {} } }; place.prepend(l); draw(); asking.form.focus(); }
  async function begin(after = null, first = null, ask = false) {
    if (asking) { if (!after && !first && !asking.form.busy) return asking.form.focus(); close(); } const pick = after || first ? null : room.body.picked(); at = room.body.at ?? at; await room.save(); if (dead || !room.path()) return room.say('Write a word first.'); if (!novel) { if (!among.length || !up(room.path())) return room.say(among.length ? 'Put it in a folder first.' : 'There is no novel in the Studio yet.'); return which(); }
    const text = plain(room.body.text()), what = after || first ? (after || first).about : { path: room.path(), ...(pick && { part: anchor(text, pick.from, pick.to) }) }, it = asking = { after }; about = pick;
    const answer = ask && room.answer?.();
    it.form = makeAsking({ place: 'notes', draft: first?.draft, answer: answer && (request => {
      close();
      if (pick && request.about.part) request.quote = closed(struck(text).slice(pick.from, pick.to));
      answer(request, next => begin(null, { ...next, draft: next, by: next.agent, about: request.about }));
    }), api: room.api, id: novel.id, about: what, near: '', after, words: first?.words, mends: first?.mends, reads: first?.reads, by: first?.by, title: after ? called(after, title) : base(room.path()), agents: room.agentsHere, agentName: room.agentName, store: room.store, slot: room.slot, coming: room.coming, wide: width, failed: room.say, grown() { if (asking === it) draw(); }, open(id) { close(); shut.delete(id); mine.add(id); openHere(id); draw(); mark(); }, close() { close(); back(); }, back,
      async send(body) { await room.save(); const { asked } = await room.api('POST', url(), body); it.form.sent(); if (after) { for (const id of goesWith(after, list)) { mine.delete(id); shut.add(id); } room.api('POST', `${url()}/${after.id}/seen`, {}).catch(() => {}); } mine.add(asked.id); const on = list.find((r) => full(r) && shown(r)); if (on && on.id !== after?.id && ['done', 'running'].includes(on.state)) left = on.id; else openHere(asked.id); list = [asked, ...list.filter((r) => r.id !== asked.id)]; if (asking === it) { close(); at = null; } announce(`${name(asked)} ${asked.agents?.length > 1 ? 'are' : 'is'} at work.`); load(); } });
    place.prepend(it.form.el); if (!after && !first) it.form.earlier(list.filter((r) => of(r) && !shown(r))); draw(); mark(); it.form.el.scrollIntoView({ block: 'nearest' }); it.form.focus();
  }
  function close() { if (!asking) return; const it = asking; asking = null; about = null; it.form.destroy(); draw(); mark(); }
  async function find() { const path = room.path(); if (!path) return; try { const got = await novelOf(room.api, path); if (dead) return; novel = got.novel || null; among = got.among || []; } catch { return; } room.belongs(!!novel); const w = arrived(novel?.id), here = w?.at.path === path; if (here) { mine.add(w.id); openHere(w.id); if (w.found) body.open(w.id, w.found); } await load(); if (here && !dead && (w.at.instead !== undefined || w.at.words !== undefined)) toChange({ instead: w.at.words, ...w.at }); }

  const onKey = (e) => { if (!e.defaultPrevented && altKey(e) === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); begin(); } }; document.addEventListener('keydown', onKey);
  const sized = new ResizeObserver(() => { for (const it of out.values()) it.key = ''; asking?.form.redraw(); draw(); }); sized.observe(room.col); find();
  return { begin: () => begin(), ask() { if (!novel) return false; begin(null, null, true); return true; }, hasNovel: () => Boolean(novel), draft(d) { if (!novel) return false; begin(null, { ...d, draft: d, by: d.agent }); return true; }, load, find, destroy() { dead = true; if (novel) leave(novel.id, list.filter((r) => mine.has(r.id))); clearTimeout(timer); redrawn.disconnect(); sized.disconnect(); document.removeEventListener('keydown', onKey); asking?.form.destroy(); paint({}); foot.remove(); place.remove(); room.col.classList.remove('working'); } };
}
