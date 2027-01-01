// The questions behind a piece of writing. A question has claims; a claim stands in the middle of the page and is weighed:
// what speaks for it hangs at one end of a beam, what speaks against it at the other, so that an empty end is seen too.
// Kept as the research notes of the piece: scholar/projects/<id>/notes/<note>.md, one file for each.
import { afterYou, onFiles } from '../js/bus.js';
import { h } from '../js/dom.js';
import { inSight, putBack } from '../js/in-sight.js';
import { hang, small } from './scale.js';
import { inBook, makeTable } from './table.js';

const SIDES = [['supports', 'For'], ['contradicts', 'Against']];
/** Which side a piece of evidence is on. What contradicts anything is against. */
export const sideOf = (n) => (n.links || []).some((l) => l.relation === 'contradicts') ? 'contradicts' : 'supports';
/** Notes as they belong together: [{ …question, claims: [{ …claim, supports: [], contradicts: [] }], supports: [], contradicts: [], undecided: [] }]. Nothing is left out: a claim without a question, or evidence without a claim, stands under what is missing.
    Until a passage is said to be for or against, it is undecided. */
const kept = (all) => all.filter((n) => n.status !== 'proposed'); // what an agent found is weighed once you have taken it
/** The passage itself, when a piece of evidence has no note of yours beside it. */
const bare = (n) => (n.links || []).map((l) => l.quote).find((x) => x && x.trim() === n.title.trim()) || null;
const undecided = (n) => (n.links || []).some((l) => l.relation === 'answers' || l.relation === 'context');
export function tree(notes) {
  const by = (kind) => notes.filter((n) => n.kind === kind), has = (kind, id) => notes.some((n) => n.kind === kind && n.id === id), all = by('claim').map((c) => ({ ...c, supports: [], contradicts: [], undecided: [] }));
  const qs = by('question').map((q) => ({ ...q, claims: [], supports: [], contradicts: [], undecided: [] }));
  const lost = { id: '', kind: 'claim', title: '', parentId: null, supports: [], contradicts: [], undecided: [] };
  for (const e of by('evidence')) {
    const target = all.find((c) => c.id === e.parentId) || qs.find((q) => q.id === e.parentId) || lost;
    target[undecided(e) ? 'undecided' : sideOf(e)].push(e);
  }
  if (lost.supports.length + lost.contradicts.length + lost.undecided.length) all.push(lost);
  for (const q of qs) q.claims = all.filter((c) => c.parentId === q.id);
  const rest = all.filter((c) => !has('question', c.parentId)); if (rest.length) qs.push({ id: '', kind: 'question', title: '', claims: rest, supports: [], contradicts: [], undecided: [] }); return qs;
}
const memory = new Map(); // which claim was open, for each piece
export function focusQuestion(msId, qId, cId = null) { if (msId && qId) memory.set(msId, { q: qId, c: cId ?? null }); }
const tables = new Map(); // where you were in the table, for each piece
const queues = new Map(), unsent = new Map(), refused = new Set(), tries = new Map(); // what is still being kept; what waits for its line, when you have already left it; which of that was tried and could not be kept; and how often each line was tried

// o: { host, api, ms?: { id, title }, projectId?: string, at?: the line to begin at, bookOf(textId or workId) -> name, draftTitle?(msId) -> title|null, store, works, chapter(textId), agentName, go(hash), toast(text, undo) }
// A line as it is kept: without the spaces around it, and in one piece.
const asKept = (v) => v.replace(/\s*\n\s*/g, ' ').trim(), changed = (t) => asKept(t.value) !== asKept(t.defaultValue);
export async function makeQuestions(o) {
  const base = '/api/scholar/projects'; let scopeId = o.ms?.id || o.projectId || 'research';
  const placeOf = (p) => p.manuscriptId || p.id;
  let project = null, others = [], loose = [], notes = [], sources = null, open = memory.get(scopeId) || {}, gone = null, dead = false, drawing = false, lost;
  // Opened by its piece or by itself, these are the same questions: where you were in them, and what still waits, is one thing.
  // Words that wait belong to the project they were written in: another one can have a note of the same number.
  const unsentOf = (scope, id) => { const k = scope + ' ' + id; if (!unsent.has(k)) unsent.set(k, new Map()); return unsent.get(k); };
  function own(p) {
    const from = scopeId, before = unsentOf(from, ''), to = p ? placeOf(p) : from; if (to !== from) { queues.set(to, Promise.all([queues.get(to), queues.get(from)])); scopeId = to; }
    lost = unsentOf(to, p?.id || ''); if (p) { for (const [k, v] of before) { if (!lost.has(k)) lost.set(k, v); if (refused.delete(from + ' ' + k)) refused.add(mine(k)); } before.clear(); }
  }
  own(null);
  const heading = () => o.ms?.title || project?.title || 'Research';
  const otherHref = (p) => '#questions/' + encodeURIComponent((p.manuscriptId && o.draftTitle?.(p.manuscriptId)) ? p.manuscriptId : p.id);
  const otherLinks = () => others.length
    ? h('nav', { class: 'ask-others', 'aria-label': 'Other questions' }, others.map((p) => h('a', { href: otherHref(p) }, (p.manuscriptId && o.draftTitle?.(p.manuscriptId)) || p.title)))
    : null;
  const side = h('aside', { class: 'ask-side', 'aria-label': 'Questions' }), list = h('div', { class: 'ask-scroll' }), main = h('div', { class: 'ask-main scroller' }), say = h('p', { class: 'ask-say', role: 'status' }), root = h('div', { class: 'page asking even' }, side, main); o.host.append(root);
  const url = (id = '') => `${base}/${encodeURIComponent(project.id)}/notes${id ? '/' + encodeURIComponent(id) : ''}`;
  // One after another, so that what you write is kept in the order you wrote it, also when the page is drawn anew meanwhile.
  let underWay = 0; // how much of what you did is still on its way there, also from a line that is not on the page any more
  const run = (what) => { underWay++; const at = project?.id, next = (queues.get(scopeId) || Promise.resolve()).then(async () => { try { if (at && project?.id !== at) throw new Error('These questions are not here any more.'); return await what(); } finally { underWay--; } }); queues.set(scopeId, next.catch(() => {})); return next.then((x) => { hush(); return x; }, (e) => { if (!dead) tell('It could not be kept. ' + e.message); throw e; }); };
  // Undo stands beside whatever is said, until you write something new. While you press it, it stays, and does what it says.
  // What was taken away before it waits behind it, the last first.
  const behind = (x) => { let b = x?.before; while (b?.done) b = b.before; return b || null; };
  let said = 0; const hush = () => { const at = said, now = () => { if (!dead && at === said) tell(); }; if (down) down.then(now); else now(); };
  const tell = (text = '') => { said++; const back = gone; say.replaceChildren((text || (gone ? (gone.move || gone.sent ? 'Moved' : 'Taken away') : '')) + (gone ? ' ' : ''), gone ? h('button', { type: 'button', class: 'word', onclick: () => undo(back) }, 'Undo') : ''); };
  // The name of a book that is not in the Library is asked for once, when a passage of it stands here.
  const named = async (all = notes) => { if (all.some((n) => (n.links || []).some((l) => l.sourceId && !l.workId && !l.textId && !sources?.has(l.sourceId)))) sources = new Map((await o.api('GET', '/api/sources').catch(() => [])).map((s) => [s.id, s.title])); };
  // The whole project was taken away elsewhere while you wrote in it: it is there again, with what your words stand under.
  const post = async (note) => {
    try { return (await o.api('POST', url(), note)).note; }
    catch (e) {
      if (e.status !== 404) throw e; const { id, title, description, manuscriptId } = project, up = [], above = (x) => notes.find((y) => y.id === x.parentId); for (let p = above(note); p && !up.includes(p); p = above(p)) up.unshift(p);
      await o.api('POST', base, { id, title, description, manuscriptId }); for (const x of up) await o.api('POST', url(), whole(x)); return (await o.api('POST', url(), note)).note;
    }
  };
  const baseOf = new Map();
  const syncBase = (list, keep = new Set()) => { for (const x of list) if (x?.id && !keep.has(x.id)) baseOf.set(x.id, { title: x.title || '', updated: x.updated || '' }); };
  const add = (note) => { gone = null; return run(async () => { if (!project) { project = (await o.api('POST', base, o.ms ? { title: o.ms.title, manuscriptId: o.ms.id } : { title: 'Research' })).project; own(project); } const made = await post(note); notes.push(made); baseOf.set(made.id, { title: made.title || '', updated: made.updated || '' }); return made; }); };
  const change = (n, patch, guard = false) => { gone = null; return run(async () => {
    const base = guard ? baseOf.get(n.id) : null;
    const body = base ? { ...patch, expectedTitle: base.title, ...(base.updated ? { expectedUpdated: base.updated } : {}) } : patch;
    let now; try { now = (await o.api('PATCH', url(n.id), body)).note; }
    catch (e) { const x = notes.find((y) => y.id === n.id); if (e.status !== 404 || !x) throw e; /* taken away elsewhere while you wrote in it: it is there again, with your words */ now = await post({ ...whole(x), ...patch }); }
    notes = notes.map((x) => x.id === n.id ? now : x);
    baseOf.set(now.id, { title: now.title || '', updated: now.updated || '' });
  }); };
  const whole = ({ id, kind, title, body, links, tags, status, proposedBy, proposedTitle, parentId, relatedIds }) => ({ id, kind, title, body, links, tags, status, proposedBy, proposedTitle, parentId, relatedIds });
  // Taking away a question takes what stands under it, and Undo brings all of it back; so it does a note you emptied.
  const under = (id, seen = new Set([id])) => notes.filter((n) => n.parentId === id && !seen.has(n.id)).flatMap((n) => { seen.add(n.id); return [n, ...under(n.id, seen)]; });
  const offer = (text) => { tell(text); say.querySelector('button')?.focus(); };
  async function remove(n) {
    const was = { ...open }, taken = []; let failed = '';
    try { await run(async () => { for (const { id } of [n, ...under(n.id)].reverse()) { const x = notes.find((y) => y.id === id); /* as it is now: you may have written in it on the way to Remove */ if (!x) continue; await o.api('DELETE', url(id)); notes = notes.filter((y) => y.id !== id); noting.delete(id); taken.unshift(x); } }); } catch (e) { failed = 'Not all of it could be taken away. ' + e.message; if (!dead && !taken.length) tell('It could not be taken away. ' + e.message); }
    if (dead || !taken.length) return; gone = { all: taken, was, before: gone }; draw(); offer(failed);
  }
  async function undo(back) {
    if (back.busy || back.done) return; gone ||= back; /* leaving a line to press it may have taken away something else */ back.busy = true; let failed = '';
    try { await run(async () => { if (back.note) { const there = notes.find((x) => x.id === back.note.id); if (there && !bare(there)) throw new Error('There is a new note in its place.'); const now = (await o.api('PATCH', url(back.note.id), { title: back.note.title })).note; notes = notes.map((x) => x.id === now.id ? now : x); } if (back.sent) { const { renumbered: anew } = await send(back.sent.to, back.sent.id, back.sent.from), went = back.sent.renumbered, now = (id) => { const at = went[id] || id; return anew[at] || at; }; back.was = { q: now(back.was.q), c: now(back.was.c) }; /* the steps before it follow the numbers */ const refs = (n) => ({ ...n, parentId: now(n.parentId), links: n.links?.map((l) => ({ ...l, ref: now(l.ref) })) }); for (let b = back.before; b; b = b.before) { b.was = { q: now(b.was.q), c: now(b.was.c) }; b.all = b.all?.map(refs); if (b.move) b.move = { ...refs(b.move), id: now(b.move.id) }; if (b.note) b.note = { ...b.note, id: now(b.note.id) }; if (b.sent) b.sent = { ...b.sent, id: now(b.sent.id), renumbered: Object.fromEntries(Object.entries(b.sent.renumbered).map(([x, y]) => [x, now(y)])) }; } [project, others, notes] = await found(); } if (back.move) { const { id, ...where } = back.move, now = (await o.api('PATCH', url(id), where)).note; notes = notes.map((x) => x.id === id ? now : x); } while (back.all?.length) { notes.push(await post(whole(back.all[0]))); back.all.shift(); } syncBase(notes); }); } catch (e) { failed = 'It could not be brought back. ' + e.message; }
    back.busy = false; if (dead) return; if (failed) { gone = back; draw(); offer(failed); return; } back.done = true; if (gone === back) gone = behind(back); tell(); open = back.was; draw(); if (document.activeElement === document.body) (back.note ? root.querySelector(`[data-key="evidence:${CSS.escape(back.note.id)}"]`) : back.move ? root.querySelector(`[data-one="${CSS.escape(back.move.id)}"] .ask-move`) : list.querySelector('.on'))?.focus();
  }

  // A passage is hung elsewhere: on the other side, or under another claim. What it says, and where it is from, goes along.
  const sideNow = (n) => undecided(n) ? 'undecided' : sideOf(n), SIDED = ['supports', 'contradicts', 'answers', 'context'];
  async function move(id, to, way) {
    const n = notes.find((x) => x.id === id), side = way === 'undecided' ? 'context' : way; if (!n || (n.parentId === to && sideNow(n) === way)) return;
    const was = { ...open }, from = { id, parentId: n.parentId || null, links: n.links || [] }, links = from.links.map((l) => ({ ...l, ...(l.ref && l.ref === n.parentId ? { ref: to } : {}), ...(SIDED.includes(l.relation) ? { relation: side } : {}) })); if (!links.some((l) => SIDED.includes(l.relation))) links.push({ ref: to, relation: side });
    const before = gone; try { await change(n, { parentId: to, links }); } catch (e) { if (before && !gone) { gone = before; tell('It could not be kept. ' + e.message); } return; } if (down) await down; if (dead) return; const at = document.activeElement, goes = n.parentId !== to && (at === document.body || main.contains(at)); /* you go on writing where you are by now */ gone = { move: from, was, before }; draw(); if (goes) offer('Moved'); else tell('Moved');
  }
  function moving(n) {
    if (!n.parentId && !tree(notes).some((q) => q.id || q.claims.some((c) => c.id))) return null; // there is nowhere to go
    const button = h('button', { type: 'button', class: 'ask-off ask-move', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: async () => {
      const now = notes.find((x) => x.id === n.id) || n, side = sideNow(now), to = (x, cls) => x.id && x.id !== now.parentId ? [{ label: h('span', { class: cls }, called(x)), act: () => move(n.id, x.id, side) }] : [], others = tree(notes).flatMap((q) => [...to(q, 'to-q'), ...q.claims.flatMap((c) => to(c, 'to-c'))]);
      const { openMenu } = await import('../js/menu.js'); if (button.isConnected) openMenu(button, [...(now.parentId ? SIDES.filter(([key]) => key !== side).map(([key, name]) => ({ label: name, act: () => move(n.id, now.parentId, key) })) : []), ...(now.parentId && others.length ? [null] : []), ...others], { within: root });
    } }, 'Move'); return button;
  }
  // A question goes to another piece, or to questions of no piece, and what stands under it goes along.
  const elsewhere = () => [...(o.pieces?.() || []).filter((x) => x.id !== o.ms?.id && x.id !== project?.manuscriptId).map((x) => ({ ms: x.id, title: x.title })), ...loose.map((p) => ({ id: p.id, title: p.title }))];
  // What you wrote in it and could not be kept does not stay behind: it is kept first.
  const unkept = (q) => { const ids = new Set([q.id, ...under(q.id).map((n) => n.id)]); return [...lost.keys(), ...[...root.querySelectorAll('textarea[data-key]')].filter((t) => !t.readOnly && t.value.trim() && changed(t)).map((t) => t.dataset.key)].some((k) => k.split(':').some((x) => ids.has(x))); };
  const send = (from, id, to) => o.api('POST', `${base}/${encodeURIComponent(from)}/notes/${encodeURIComponent(id)}/move`, { projectId: to });
  async function away(q, to) {
    const was = { ...open }, before = gone; let sent; try {
      await run(async () => {
        await new Promise((r) => setTimeout(r)); /* what was kept just now says so on its line first */ if (unkept(q)) return; const at = (await o.api('GET', base)).projects.find((p) => to.ms ? p.manuscriptId === to.ms : p.id === to.id) || (await o.api('POST', base, { title: to.title, ...(to.ms ? { manuscriptId: to.ms } : {}) })).project;
        sent = { ...await send(project.id, q.id, at.id), from: project.id, to: at.id }; memory.set(placeOf(at), { q: sent.id, c: null }); [project, others, notes] = await found(); syncBase(notes);
      });
    } catch { return; } if (down) await down; if (dead) return; if (!sent) { tell('It could not be kept.'); return; } gone = { sent, was, before }; draw(); offer('');
  }
  function sending(q) {
    if (!elsewhere().length) return null; const button = h('button', { type: 'button', class: 'ask-off ask-send', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: async () => { const { openMenu } = await import('../js/menu.js'); if (button.isConnected) openMenu(button, elsewhere().map((to) => ({ label: to.title, act: () => away(q, to) })), { within: root }); } }, 'Move'); return button;
  }
  // Or it is taken up with the mouse, and let go over a side, or over a claim or question at the left.
  let carried = null; const zone = (e) => { const b = carried && e.target.closest?.('.ask-q, .ask-c, .ask-both > section'); if (!b) return null; const n = notes.find((x) => x.id === carried), to = b.dataset.id || b.closest('.ask-both').dataset.of, way = b.dataset.id ? n && sideNow(n) : b.classList.contains('ask-supports') ? 'supports' : 'contradicts'; return n && to && !(to === n.parentId && way === sideNow(n)) ? { b, to, way } : null; };
  const lit = (b) => { for (const x of root.querySelectorAll('.over')) if (x !== b) x.classList.remove('over'); b?.classList.add('over'); };
  root.addEventListener('pointerdown', (e) => { const li = e.target.closest?.('.ask-one[draggable]'); if (li) li.draggable = !e.target.closest('textarea, blockquote, .ask-body'); });   // over its words the mouse chooses words; it is taken up beside and under them
  root.addEventListener('dragstart', (e) => { const li = e.target.closest?.('.ask-one[draggable=true]'); if (!li || e.target !== li) return; carried = li.dataset.one; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', li.querySelector('blockquote, .ask-body')?.textContent || li.querySelector('textarea')?.value || ''); li.classList.add('carried'); });
  root.addEventListener('dragover', (e) => { const x = zone(e); lit(x?.b); if (x) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } });
  root.addEventListener('drop', (e) => { const x = zone(e), id = carried; if (!x) return; e.preventDefault(); lit(); move(id, x.to, x.way); });
  root.addEventListener('dragend', () => { carried = null; lit(); root.querySelector('.carried')?.classList.remove('carried'); });

  // Words that could not be kept wait for their line to be on the page again.
  // A line that has them again keeps them until they are kept, or the page goes: then they wait anew.
  const going = new WeakSet(), wait = () => { for (const t of root.querySelectorAll('textarea[data-key]')) { const v = t.value.replace(/\s*\n\s*/g, ' ').trim(); if (v && v !== t.defaultValue && !going.has(t)) lost.set(t.dataset.key, v); } };
  const mine = (key) => scopeId + ' ' + key;
  const hold = (t, v, its) => { refused.add(mine(t.dataset.key)); if (dead || !t.isConnected) (its || lost).set(t.dataset.key, v); };

  // A title on its way to be kept is what every line and list says, until the archive has it, or will not have it.
  const writing = new Map(), called = (n) => writing.get(n.id) ?? n.title, has = (n) => { const x = { ...n, ...notes.find((y) => y.id === n.id) }; x.title = called(x); return bare(x) ? '' : x.title; };

  // ---- what is written stands where it is read ----
  function words(n, cls, name, after) {
    const t = h('textarea', { class: 'ask-words ' + cls, rows: 1, 'aria-label': name, spellcheck: 'true', 'data-key': n.kind + ':' + n.id }), quote = n.kind === 'evidence' && n.links?.find((l) => l.quote)?.quote, k = t.dataset.key, was = () => n.id ? has(n) : n.title; t.defaultValue = was();
    // The line as it stands on the page now: it may have been drawn again since.
    const line = () => root.querySelector(`textarea[data-key="${CSS.escape(k)}"]`), settle = () => { writing.delete(n.id); const l = line(); if (l) { const v = l.value; l.defaultValue = was(); l.value = v; } };
    const keep = () => {
      const v = t.value.replace(/\s*\n\s*/g, ' ').trim(), old = was(); if (v === old || !n.id) return; if (!v && !quote) { t.value = old; return; }
      const before = v ? null : gone, there = { ...open }, its = lost, key = mine(k), nth = (tries.get(key) || 0) + 1, last = () => tries.get(key) === nth; tries.set(key, nth); writing.set(n.id, v || quote); refused.delete(key); its.delete(k); going.add(t); after?.(v);
      // What comes back for words you have changed again since says nothing any more.
      change(n, { title: v || quote }, true).finally(() => going.delete(t)).then(() => {
        if (its.get(k) === v) its.delete(k); if (!last()) return; settle(); after?.(v); if (v) return;
        noting[line() === document.activeElement ? 'add' : 'delete'](n.id); /* you may be in it again, writing another */ gone = { note: { id: n.id, title: old }, was: there, before: gone || before }; const nowhere = document.activeElement === document.body; again('', () => false).then(() => { if (dead) return; tell(); if (nowhere) say.querySelector('button')?.focus(); });
      }, (e) => { if (!last()) return; settle(); if (v) { refused.add(key); if (dead || !line()) its.set(k, v); } if (dead) return; after?.(was()); if (v) return; if (its.get(k) === '') its.delete(k); if (before && !gone) { gone = before; tell('It could not be kept. ' + e.message); } const l = line(); if (!l) return; /* a note that could not go is there as it was */ if (!l.value.trim()) l.value = was(); if (document.activeElement === document.body) { l.focus(); l.setSelectionRange(l.value.length, l.value.length); } });
    };
    t.addEventListener('blur', () => { if (!drawing) keep(); }); t.readOnly = !n.id;
    // Enter goes on to the next line, Esc puts the words back as they were, and pressed again goes to their place in the list. A note left empty goes away, and says itself where you are then.
    t.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); const goes = quote && !t.value.trim(); t.blur(); if (!goes) onward(t); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); const old = was(), back = old && t.value !== old; t.value = old; lost.delete(k); if (back) return; t.blur(); if (t.isConnected) list.querySelector('.on')?.focus(); }
    }); return t;
  }
  function onward(t) { const all = [...main.querySelectorAll('textarea:not([readonly])')], to = all[all.indexOf(t) + 1]; if (!to) return void list.querySelector('.on')?.focus(); to.focus(); to.setSelectionRange(to.value.length, to.value.length); }
  // A note beside a passage that has none: one word opens it, and left empty it goes again.
  const noting = new Set(), keyOf = (n) => 'evidence:' + n.id;
  function noted(n) {
    const button = h('button', { type: 'button', class: 'ask-off', onclick: () => { noting.add(n.id); button.closest('li').prepend(write()); button.hidden = true; button.closest('li').querySelector('textarea').focus(); } }, 'Note');
    function write() { const t = words(n, '', 'A note'); t.placeholder = 'A note'; const shut = () => { noting.delete(n.id); t.remove(); button.hidden = false; }; t.addEventListener('blur', () => { if (!drawing && !t.value.trim() && !writing.has(n.id)) shut(); }); /* one that is kept goes when the archive has let it go */ t.addEventListener('keydown', (e) => { if (!t.isConnected && document.activeElement === document.body) button.focus(); }); return t; }
    if (lost.has(keyOf(n))) noting.add(n.id); const open = noting.has(n.id); button.hidden = open; return { button, field: open ? write() : null };
  }
  function field(name, make, cls = '') {
    const t = h('textarea', { class: 'ask-words ask-new ' + cls, rows: 1, 'aria-label': name, placeholder: name, spellcheck: 'true', 'data-key': /^new-question/.test(cls) ? 'new-question' : [cls.trim(), open.q, open.c].join(':') }); let busy = false;
    const done = async (stays) => { const v = t.value.replace(/\s*\n\s*/g, ' ').trim(); if (!v || busy) return; busy = true; const its = project && lost; refused.delete(mine(t.dataset.key)); going.add(t); t.readOnly = true; try { await make(v, () => stays && (document.activeElement === t || document.activeElement === document.body)); } catch { t.readOnly = false; hold(t, v, its); } busy = false; going.delete(t); };
    t.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (t.value) { t.value = ''; lost.delete(t.dataset.key); return; }
        t.blur();
        if (t.isConnected) list.querySelector('.on')?.focus();
      }
    }); t.addEventListener('blur', () => { if (!drawing) done(false); }); return t;
  }
  // Not while the mouse is down: what you are pressing would be gone before you let go.
  let down = null; root.addEventListener('pointerdown', () => { down = new Promise((r) => { const all = ['pointerup', 'pointercancel', 'dragend'], up = (e) => { if (e.type === 'pointercancel' && carried) return; /* so the browser says that a passage has been taken up: it is still in your hand */ for (const t of all) removeEventListener(t, up, true); down = null; setTimeout(r); }; for (const t of all) addEventListener(t, up, true); /* what you carry off is let go without a word of the first */ }); }, true);
  const again = async (sel, stay) => { if (down) await down; if (dead) return; const on = stay(); draw(); if (on) root.querySelector(sel)?.focus(); };
  const newQuestion = (cls) => field('A question', async (title, stay) => { const n = await add({ kind: 'question', title }); if (stay()) choose({ q: n.id, c: null }); again('.new-claim', stay); }, 'new-question ' + cls);
  const newClaim = (q) => field('A claim', async (title, stay) => { const n = await add({ kind: 'claim', title, parentId: q.id || null }); if (stay()) choose({ q: q.id, c: n.id }); again('.new-supports', stay); }, 'new-claim');
  // What stands under nothing: the first words you write over it are what it belongs to from then on.
  const belong = (name, kind, all) => field(name, async (title, stay) => {
    const n = await add({ kind, title }), c = kind === 'claim'; try { for (const x of all) await change(x, { parentId: n.id, links: (x.links || []).map((l) => (l.ref && l.ref === x.parentId ? { ...l, ref: n.id } : l)) }); } catch { /* it is said, and what is left stands here still */ }
    if (stay()) choose(c ? { q: '', c: n.id } : { q: n.id, c: null }); again(c ? '.new-supports' : '.new-claim', stay);
  }, `lost-${kind} big`);
  const choose = (to) => { open = to; memory.set(scopeId, to); };
  const goto = (q, c, focus = true) => { choose({ q: q.id, c: c?.id ?? null }); draw(); if (focus) side.querySelector('.on')?.focus(); };

  // How a claim stands, beside it under its question: what is for it hangs at the left, what is against it at the right.
  const balance = (c) => { const a = kept(c.supports).length, b = kept(c.contradicts).length; return h('span', { class: 'ask-hangs', ...(a || b ? { role: 'img', 'aria-label': `${a} for, ${b} against` } : {}) }, small(a, b, o)); };
  function evidence(n, name) {
    const from = (n.links || []).filter((l) => l.textId || l.workId || l.sourceId), l = from[0], book = l && (l.textId && o.bookOf(l.textId) || l.workId && o.bookOf(l.workId) || sources?.get(l.sourceId)), where = book + (l?.page ? ', ' + l.page : '');
    const waits = n.status === 'proposed', note = bare(n) && !waits ? noted(n) : null; return h('li', { class: 'ask-one' + (waits ? ' waits' : ''), 'data-agent': n.proposedBy, 'data-one': n.id, draggable: waits || !n.id ? null : 'true' }, note ? note.field : bare(n) ? null : waits ? h('p', { class: 'ask-body' }, n.title) : words(n, '', name), l?.quote ? h('blockquote', null, l.quote) : null, n.body.trim() ? h('p', { class: 'ask-body' }, n.body.trim()) : null, h('div', { class: 'ask-foot' }, !book ? null : l.textId || l.workId ? h('a', { href: l.textId ? inBook(l) : '#library', draggable: 'false' }, where) : h('span', null, where), n.proposedBy ? h('b', null, o.agentName(n.proposedBy)) : null, waits ? h('span', { class: 'ask-take' }, h('button', { type: 'button', class: 'word', onclick: async () => { try { await change(n, { status: 'verified' }); } catch { return; } again('.ask-side .on', () => true); } }, 'Take'), h('button', { type: 'button', class: 'word', onclick: () => remove(n) }, 'Leave')) : h('span', { class: 'ask-do' }, h('span', null, note?.button, moving(n)), h('button', { type: 'button', class: 'ask-off', onclick: () => remove(n) }, 'Remove'))));
  }
  // Something else wrote among these notes. They are drawn as they are now, but nothing you are writing in goes meanwhile.
  let waiting = false;
  const lacks = (now, other) => {
    if (other) return writing.size > 0 || [...root.querySelectorAll('textarea')].some((t) => t === document.activeElement || t.value !== t.defaultValue);
    const there = new Set(now.map((n) => n.id)), went = (id) => notes.some((n) => n.id === id) && !there.has(id), used = [...root.querySelectorAll('textarea[data-key]')].filter((t) => !t.readOnly && (t === document.activeElement || t.value !== t.defaultValue));
    return used.some((t) => { const k = t.dataset.key, id = k.slice(k.indexOf(':') + 1); return went(id); }) || (used.length > 0 && [open.q, open.c].some(went));
  };
  function follow() {
    if (dead) return; if (table) return table.follow(); if (turning) { setTimeout(follow, 300); return; }
    const next = (queues.get(scopeId) || Promise.resolve()).then(async () => {
      if (down) await down; if (dead || table) return; const [p, more, now] = await found(); await named(now); if (down) await down; if (dead || table) return;
      // From here on nothing is waited for: what is on the page, and what you write in it, belongs to one project all the time.
      if (underWay) return void follow(); /* it is kept first, where you wrote it, and leads you on to the next line */ const other = Boolean(project) && p?.id !== project.id; // the open one is gone: these are the questions of another
      if (lacks(now, other)) { if (!waiting) { waiting = true; afterYou(700, () => { waiting = false; follow(); }); } return; }
      // The list adds a note count to the project we just saved. Replacing
      // the scale for that alone can stop a swing before its first frame.
      const shown = (p, rest, rows) => JSON.stringify([p?.id, p?.manuscriptId, p?.title, rest, rows]);
      if (shown(p, more, now) === shown(project, others, notes)) {
        project = p; // A recovery after a 404 also needs the latest description.
        return;
      }
      if (other) { open = {}; gone = null; tell(); }
      const dirty = new Set([...root.querySelectorAll('textarea[data-key]')].filter((t) => !t.readOnly && t.value !== t.defaultValue).map((t) => t.dataset.key.slice(t.dataset.key.indexOf(':') + 1)));
      project = p; others = more; notes = now; syncBase(notes, dirty); own(p);
      const at = document.activeElement, name = (x) => side.contains(x) + (x.dataset.id ?? x.className + x.textContent), was = root.contains(at) && at.matches('button, a') && name(at), at_ = [main, '[data-one], [data-id]', (x) => x.dataset.one || x.dataset.id], top = inSight(...at_); draw(); putBack(main, top, ...at_.slice(1));
      if (was) ([...root.querySelectorAll('button, a')].find((x) => name(x) === was) || side.querySelector('.on'))?.focus({ preventScroll: true });
    }).catch(() => {}); // with the next news
    queues.set(scopeId, next);
  }
  const heard = onFiles('research', follow);
  // The same questions as a table, against the books: one word turns the page over, and back.
  let table = null, turning = false;
  async function over() {
    if (turning || table || dead) return; turning = true; document.activeElement?.blur?.();
    try {
      await queues.get(scopeId); if (dead) return; const piece = o.ms?.id || (o.draftTitle?.(project.manuscriptId) ? project.manuscriptId : null), t = await makeTable({ host: o.host, api: o.api, url: `${base}/${encodeURIComponent(project.id)}`, title: heading(), works: o.works, marked: o.marked, at: tables.get(scopeId) || { r: null, q: open.q || null }, called: o.bookOf, chapter: o.chapter, agentName: o.agentName, go: o.go, keep: (at) => tables.set(scopeId, { ...at }), say: o.toast, hear: o.hear, store: o.store, agents: o.agents, slot: o.slot, coming: o.coming, list: (q) => back(q), gone: () => back(), ways: [['List', () => back()], ...(piece ? [['Export', () => o.go(`#export/${piece}?as=table`)]] : [])] });
      if (dead) return t.destroy(); table = t; root.remove(); o.store.set('table.' + scopeId, true); t.arrive();
    } catch (e) { if (!dead) { if (!root.isConnected) o.host.append(root); tell('The table could not be drawn. ' + e.message); } } finally { turning = false; }
  }
  async function back(q) {
    if (turning || !table) return; turning = true; const t = table;
    try { await t.settled(); [project, others, notes] = await found(); syncBase(notes); own(project); await named(); } catch (e) { turning = false; if (!dead) o.toast('The questions could not be read. ' + e.message); return; }
    turning = false; if (dead) return; table = null; t.destroy(); o.store.set('table.' + scopeId, false); o.host.append(root); if (q) choose({ q, c: null }); draw(); (q ? side.querySelector('.on') : side.querySelector('.ask-ways button'))?.focus();
  }
  // Whatever you are in the middle of writing is still there, with the caret where it was, when the page is drawn again.
  // Drawing takes the focus away for a moment; that is not you leaving a line. A button you are at is found again by what it is.
  const mark = (x) => [side.contains(x), x.classList[0], x.dataset.id ?? x.textContent, x.closest('[data-one]')?.dataset.one].join(' ');
  function draw() {
    const kept = [...root.querySelectorAll('textarea')].filter((t) => !t.readOnly && t.value !== t.defaultValue).map((t) => ({ key: t.dataset.key, value: t.value, waits: changed(t) })), at = document.activeElement, key = at?.dataset?.key, sel = key && [at.selectionStart, at.selectionEnd], on = !key && at !== root && root.contains(at) ? mark(at) : '';
    for (const k of kept) if (k.value.trim() && k.key.startsWith('evidence:')) noting.add(k.key.slice(9)); drawing = true; lay(); drawing = false; for (const k of kept) { const t = root.querySelector(`textarea[data-key="${CSS.escape(k.key)}"]`); if (t) t.value = k.value; else if (k.waits && k.value.trim()) lost.set(k.key, asKept(k.value)); /* one you emptied and left is on its way already, and nothing waits for you in it */ }
    for (const [key, value] of lost) { const t = root.querySelector(`textarea[data-key="${CSS.escape(key)}"]`); if (t && t.value === t.defaultValue) { t.value = value; lost.delete(key); if (refused.has(mine(key)) && !say.textContent) tell('It could not be kept.'); } }
    if (key) { const t = root.querySelector(`textarea[data-key="${CSS.escape(key)}"]`); if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(...sel); } }
    if (on && document.activeElement === document.body) [...root.querySelectorAll('button, a')].find((x) => !x.hidden && mark(x) === on)?.focus({ preventScroll: true });
  }
  function lay() {
    const all = tree(notes); if (!all.length) { root.classList.add('empty'); side.replaceChildren(); main.replaceChildren(...[h('div', { class: 'ask-claim' }, h('h1', null, heading()), newQuestion('big')), h('div', { class: 'ask-both', 'aria-hidden': 'true' }, h('section', { class: 'ask-supports' }), h('section', { class: 'ask-contradicts' })), otherLinks(), say].filter(Boolean)); weigh({ id: '', supports: [], contradicts: [] }); return; } root.classList.remove('empty');
    const q = all.find((x) => x.id === open.q) || all[0], c = open.c === null && open.q === q.id ? null : q.claims.find((x) => x.id === open.c) || q.claims[0] || null; open = { q: q.id, c: c ? c.id : null };
    const asked = all.some((x) => x.id), top = inSight(list), on = (x) => ({ 'aria-current': x ? 'true' : null, tabindex: x ? '0' : '-1' });
    list.replaceChildren(h('h1', null, heading()), asked ? h('div', { class: 'ask-ways' }, h('button', { type: 'button', class: 'word', onclick: over }, 'Table')) : '', h('div', { class: 'ask-list' }, all.map((x) => h('section', null, h('button', { type: 'button', class: 'ask-q' + (x === q && !c ? ' on' : ''), ...on(x === q && !c), 'data-id': x.id, onclick: () => goto(x, null) }, h('span', null, called(x) || 'No question')), x.claims.map((y) => h('button', { type: 'button', class: 'ask-c' + (y === c ? ' on' : ''), ...on(y === c), 'data-id': y.id, onclick: () => goto(x, y) }, h('span', null, called(y) || 'No claim')))))), newQuestion('')); side.replaceChildren(...[list, otherLinks(), say].filter(Boolean)); putBack(list, top);
    const label = (v) => { for (const b of root.querySelectorAll(`[data-id="${CSS.escape((c || q).id)}"]`)) (b.querySelector('span') || b).textContent = v; };
    const unsaid = (x) => x.undecided?.length ? h('section', { class: 'ask-undecided', 'aria-label': 'Undecided' }, h('ul', null, x.undecided.map((n) => evidence(n, 'Undecided')))) : null;
    const both = (parent) => h('div', { class: 'ask-both', 'data-of': parent.id || null }, SIDES.map(([key, name]) => h('section', { class: 'ask-' + key, 'aria-label': name }, h('h2', null, name, ' ', h('span', { class: 'sr-only' }, kept(parent[key]).length || '')), h('ul', null, parent[key].map((n) => evidence(n, name))), parent.id ? field(name === 'For' ? 'What speaks for it' : 'What speaks against it', async (title, stay) => { await add({ kind: 'evidence', title, parentId: parent.id, links: [{ ref: parent.id, relation: key }] }); again('.new-' + key, stay); }, 'new-' + key) : null)));
    if (!c) { main.replaceChildren(...[h('div', { class: 'ask-claim' }, q.id ? words(q, 'big', 'Question', label) : belong('A question', 'question', q.claims.flatMap((y) => y.id ? [y] : [...y.undecided, ...y.supports, ...y.contradicts])), q.id ? h('div', { class: 'ask-foot' }, sending(q), h('button', { type: 'button', class: 'ask-off', onclick: () => remove(q) }, 'Remove')) : null), h('div', { class: 'ask-claims' }, q.claims.map((y) => h('button', { type: 'button', class: 'ask-c', 'data-id': y.id, onclick: () => goto(q, y) }, h('span', null, called(y) || 'No claim'), balance(y))), newClaim(q)), unsaid(q), q.supports.length || q.contradicts.length ? both(q) : null].filter(Boolean)); weigh(q); return; }
    main.replaceChildren(...[h('div', { class: 'ask-claim' }, q.title ? h('button', { type: 'button', class: 'ask-up', 'data-id': q.id, onclick: () => goto(q, null) }, called(q)) : null, c.id ? words(c, 'big', 'Claim', label) : belong('A claim', 'claim', [...c.undecided, ...c.supports, ...c.contradicts]), c.id ? h('div', { class: 'ask-foot' }, h('button', { type: 'button', class: 'ask-off', onclick: () => remove(c) }, 'Remove')) : null), unsaid(c), both(c)].filter(Boolean)); weigh(c);
  }
  // The beam is hung when the two sides stand on the page. It swings when you have laid something on it, not when you come to it.
  let beam = null, weighed = null;
  function weigh(parent) {
    beam?.stop(); beam = null; const el = main.querySelector('.ask-both'), id = parent.id; if (el) { const a = kept(parent.supports).length, b = kept(parent.contradicts).length; beam = hang(el, { slot: o.slot, coming: o.coming, for: a, against: b, was: weighed?.id === id ? weighed.lean : null }); weighed = { id, lean: beam.lean }; } else weighed = null;
  }
  side.addEventListener('keydown', (e) => { const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!by || !e.target.matches('.ask-q, .ask-c')) return; e.preventDefault(); const all = [...side.querySelectorAll('.ask-q, .ask-c')], to = all[all.indexOf(e.target) + by]; to?.click(); });
  // As the archive has it now: [the project of these questions, the others, its notes].
  async function found() {
    const all = (await o.api('GET', base)).projects;
    const p = o.ms
      ? all.find((x) => x.manuscriptId === o.ms.id) || null
      : (o.projectId ? all.find((x) => x.id === o.projectId) : null) || (project && all.find((x) => x.id === project.id)) || all.find((x) => !x.manuscriptId) || all[0] || null;
    loose = all.filter((x) => x.id !== p?.id && !x.manuscriptId); return [p, all.filter((x) => x.id !== p?.id && x.noteCount > 0), p ? (await o.api('GET', `${base}/${encodeURIComponent(p.id)}/notes`)).notes : []];
  }
  try {
    await queues.get(scopeId); let now = await found();
    if (now[0] && placeOf(now[0]) !== scopeId) { own(now[0]); await queues.get(scopeId); open = memory.get(scopeId) || open; now = await found(); }
    [project, others, notes] = now; syncBase(notes); own(project); await named();
    const by = (id) => notes.find((n) => n.id === id), asked = by(o.at), at = asked?.kind === 'evidence' ? by(asked.parentId) || asked : asked;
    if (at) choose(at.kind === 'question' ? { q: at.id, c: null } : { q: by(at.parentId)?.id || '', c: at.kind === 'claim' ? at.id : '' });
    if (!dead) draw(); if (!dead && !at && o.store?.get('table.' + scopeId, false) && notes.some((n) => n.kind === 'question')) await over();
  }
  catch (e) { if (!dead) { root.classList.add('empty'); main.replaceChildren(h('div', { class: 'ask-none' }, h('h1', null, heading()), say)); say.textContent = 'The questions could not be read. ' + e.message; } }
  const flushUnload = () => {
    if (dead || !project) return;
    for (const t of root.querySelectorAll('textarea[data-key]')) {
      if (t.readOnly) continue;
      const v = t.value.replace(/\s*\n\s*/g, ' ').trim();
      if (!v || v === t.defaultValue.replace(/\s*\n\s*/g, ' ').trim()) continue;
      const k = t.dataset.key;
      const colon = k.indexOf(':');
      const kind = colon >= 0 ? k.slice(0, colon) : k;
      const rest = colon >= 0 ? k.slice(colon + 1) : '';
      if (kind === 'question' || kind === 'claim' || kind === 'evidence') {
        const n = notes.find((x) => x.id === rest);
        if (!n || v === (called(n) || '').trim()) continue;
        const base = baseOf.get(n.id) || { title: n.title || '', updated: n.updated || '' };
        const patch = {
          title: v,
          expectedTitle: base.title,
          ...(base.updated ? { expectedUpdated: base.updated } : {}),
        };
        if (JSON.stringify(patch).length < 60000) {
          t.defaultValue = v;
          o.api('PATCH', url(n.id), patch, { keepalive: true })
            .then((res) => { if (res?.note) { Object.assign(n, res.note); baseOf.set(n.id, { title: res.note.title || '', updated: res.note.updated || '' }); } })
            .catch(() => {});
        }
      } else {
        let payload = null;
        if (k === 'new-question') payload = { kind: 'question', title: v };
        else if (kind === 'new-claim') payload = { kind: 'claim', title: v, parentId: rest.split(':')[0] || null };
        else if (kind === 'new-supports' || kind === 'new-contradicts') {
          const [qId, cId] = rest.split(':');
          const parentId = cId || qId || null;
          const rel = kind === 'new-supports' ? 'supports' : 'contradicts';
          if (parentId) payload = { kind: 'evidence', title: v, parentId, links: [{ ref: parentId, relation: rel }] };
        }
        if (payload && JSON.stringify(payload).length < 60000) {
          t.defaultValue = v;
          o.api('POST', url(), payload, { keepalive: true }).catch(() => {});
        }
      }
    }
  };
  const onPageHide = () => flushUnload();
  const onVis = () => { if (document.visibilityState === 'hidden') flushUnload(); };
  addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVis);

  return { focus: () => table ? table.root.querySelector('[data-r][tabindex="0"]') : root.querySelector('.on, .ask-new'), look() { table?.look(); if (beam) beam.draw(); for (const x of main.querySelectorAll('.ask-small')) x._draw(); }, destroy() { removeEventListener('pagehide', onPageHide); document.removeEventListener('visibilitychange', onVis); heard(); beam?.stop(); table?.destroy(); const at = document.activeElement; if (root.contains(at)) at.blur(); wait(); dead = true; root.remove(); } };
}
