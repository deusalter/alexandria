// The questions behind a piece of writing. A question has claims; a claim stands across the page, with what speaks for it
// and what speaks against it in two columns of the same width, so that an empty one is seen as well as a full one.
// Kept as the research notes of the piece: scholar/projects/<id>/notes/<note>.md, one file for each.
import { h } from '../js/dom.js';

const SIDES = [['supports', 'For'], ['contradicts', 'Against']];
/** Which side a piece of evidence is on. What contradicts anything is against. */
export const sideOf = (n) => (n.links || []).some((l) => l.relation === 'contradicts') ? 'contradicts' : 'supports';
/** Notes as they belong together: [{ …question, claims: [{ …claim, supports: [], contradicts: [] }] }]. Nothing is left out: a claim without a question, or evidence without a claim, stands under what is missing. */
export function tree(notes) {
  const by = (kind) => notes.filter((n) => n.kind === kind), has = (kind, id) => notes.some((n) => n.kind === kind && n.id === id), all = by('claim').map((c) => ({ ...c, supports: [], contradicts: [] }));
  const lost = { id: '', kind: 'claim', title: '', parentId: null, supports: [], contradicts: [] }; for (const e of by('evidence')) (all.find((c) => c.id === e.parentId) || lost)[sideOf(e)].push(e); if (lost.supports.length + lost.contradicts.length) all.push(lost);
  const out = by('question').map((q) => ({ ...q, claims: all.filter((c) => c.parentId === q.id) })), rest = all.filter((c) => !has('question', c.parentId)); if (rest.length) out.push({ id: '', kind: 'question', title: '', claims: rest }); return out;
}
const memory = new Map(); // which claim was open, for each piece

// o: { host, api, ms: { id, title }, bookOf(textId or workId) -> name }
export async function makeQuestions(o) {
  const base = '/api/scholar/projects'; let project = null, notes = [], open = memory.get(o.ms.id) || {}, gone = null, dead = false, drawing = false, saving = Promise.resolve();
  const side = h('aside', { class: 'ask-side', 'aria-label': 'Questions' }), main = h('div', { class: 'ask-main scroller' }), say = h('p', { class: 'ask-say', role: 'status' }), root = h('div', { class: 'page asking even' }, side, main); o.host.append(root);
  const url = (id = '') => `${base}/${encodeURIComponent(project.id)}/notes${id ? '/' + encodeURIComponent(id) : ''}`;
  // One after another, so that what you write is kept in the order you wrote it.
  const run = (what) => { const next = saving.then(what); saving = next.catch(() => {}); return next.then((x) => { if (!dead) say.replaceChildren(); return x; }, (e) => { if (!dead) say.textContent = 'It could not be kept. ' + e.message; throw e; }); };
  const add = (note) => run(async () => { project ||= (await o.api('POST', base, { title: o.ms.title, manuscriptId: o.ms.id })).project; const made = (await o.api('POST', url(), note)).note; notes.push(made); return made; });
  const change = (n, patch) => run(async () => { const now = (await o.api('PATCH', url(n.id), patch)).note; notes = notes.map((x) => x.id === n.id ? now : x); });
  // Taking away a question takes what stands under it, and Undo brings all of it back.
  const under = (id) => notes.filter((n) => n.parentId === id).flatMap((n) => [n, ...under(n.id)]);
  async function remove(n) { const all = [n, ...under(n.id)], was = { ...open }; try { await run(async () => { for (const x of [...all].reverse()) { await o.api('DELETE', url(x.id)); notes = notes.filter((y) => y.id !== x.id); } }); } catch { draw(); return; } gone = { all, was }; draw(); say.replaceChildren('Taken away ', h('button', { type: 'button', class: 'word', onclick: undo }, 'Undo')); say.querySelector('button').focus(); }
  async function undo() { const { all, was } = gone; gone = null; try { await run(async () => { for (const { id, kind, title, body, links, tags, status, parentId, relatedIds } of all) notes.push((await o.api('POST', url(), { id, kind, title, body, links, tags, status, parentId, relatedIds })).note); }); } catch { /* said */ } open = was; draw(); }

  // ---- what is written stands where it is read ----
  function words(n, cls, name, after) {
    const t = h('textarea', { class: 'ask-words ' + cls, rows: 1, 'aria-label': name, spellcheck: 'true', 'data-key': n.kind + ':' + n.id }); t.defaultValue = n.title; let was = n.title;
    const keep = () => { const v = t.value.replace(/\s*\n\s*/g, ' ').trim(); if (v === was || !n.id) return; if (!v) { t.value = was; return; } const old = was; was = v; t.defaultValue = v; change(n, { title: v }).then(() => after?.(v), () => { was = old; t.defaultValue = old; }); };
    t.addEventListener('blur', () => { if (!drawing) keep(); }); t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); t.blur(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); t.value = was; t.blur(); } }); t.readOnly = !n.id; return t;
  }
  function field(name, make, cls = '') {
    const t = h('textarea', { class: 'ask-words ask-new ' + cls, rows: 1, 'aria-label': name, placeholder: name, spellcheck: 'true', 'data-key': [cls.trim(), open.q, open.c].join(':') }); let busy = false;
    const done = async (stay) => { const v = t.value.replace(/\s*\n\s*/g, ' ').trim(); if (!v || busy) return; busy = true; t.readOnly = true; try { await make(v, stay); } catch { t.readOnly = false; } busy = false; };
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(true); } else if (e.key === 'Escape' && t.value) { e.preventDefault(); e.stopPropagation(); t.value = ''; } }); t.addEventListener('blur', () => { if (!drawing) done(false); }); return t;
  }
  // Not while the mouse is down: what you are pressing would be gone before you let go.
  let down = null; root.addEventListener('pointerdown', () => { down = new Promise((r) => addEventListener('pointerup', () => { down = null; setTimeout(r); }, { once: true })); }, true);
  const again = async (sel, stay) => { if (down) await down; if (dead) return; draw(); if (stay) root.querySelector(sel)?.focus(); };
  const newQuestion = (cls) => field('A question', async (title, stay) => { const n = await add({ kind: 'question', title }); if (stay) choose({ q: n.id, c: null }); again('.new-claim', stay); }, 'new-question ' + cls);
  const newClaim = (q) => field('A claim', async (title, stay) => { const n = await add({ kind: 'claim', title, parentId: q.id || null }); if (stay) choose({ q: q.id, c: n.id }); again('.new-supports', stay); }, 'new-claim');
  const choose = (to) => { open = to; memory.set(o.ms.id, to); };
  const goto = (q, c, focus = true) => { choose({ q: q.id, c: c?.id ?? null }); draw(); if (focus) side.querySelector('.on')?.focus(); };

  // How a claim stands: what is for it goes left from the middle, what is against it goes right.
  const balance = (c, most) => h('span', { class: 'ask-scale', role: 'img', 'aria-label': `${c.supports.length} for, ${c.contradicts.length} against` }, h('i', { style: { width: c.supports.length / most * 50 + '%' } }), h('b', { style: { width: c.contradicts.length / most * 50 + '%' } }));
  function evidence(n, name) {
    const from = (n.links || []).filter((l) => l.textId || l.workId), l = from[0], book = l && o.bookOf(l.textId || l.workId);
    return h('li', { class: 'ask-one' }, words(n, '', name), l?.quote ? h('blockquote', null, l.quote) : null, n.body.trim() ? h('p', { class: 'ask-body' }, n.body.trim()) : null, h('div', { class: 'ask-foot' }, book ? h('a', { href: l.textId ? '#reader/' + l.textId + (l.blockId ? '?at=' + encodeURIComponent(l.blockId) : '') : '#library' }, book + (l.page ? ', ' + l.page : '')) : null, h('button', { type: 'button', class: 'ask-off', onclick: () => remove(n) }, 'Remove')));
  }
  // Whatever you are in the middle of writing is still there, with the caret where it was, when the page is drawn again.
  // Drawing takes the focus away for a moment; that is not you leaving a line.
  function draw() {
    const kept = [...root.querySelectorAll('textarea')].filter((t) => !t.readOnly && t.value !== t.defaultValue).map((t) => ({ key: t.dataset.key, value: t.value })), at = document.activeElement, key = at?.dataset?.key, sel = key && [at.selectionStart, at.selectionEnd];
    drawing = true; lay(); drawing = false; for (const k of kept) { const t = root.querySelector(`textarea[data-key="${CSS.escape(k.key)}"]`); if (t) t.value = k.value; }
    if (key) { const t = root.querySelector(`textarea[data-key="${CSS.escape(key)}"]`); if (t) { t.focus({ preventScroll: true }); t.setSelectionRange(...sel); } }
  }
  function lay() {
    const all = tree(notes); if (!all.length) { root.classList.add('empty'); side.replaceChildren(); main.replaceChildren(h('div', { class: 'ask-none' }, h('h1', null, o.ms.title), newQuestion('big'), say)); return; } root.classList.remove('empty');
    const q = all.find((x) => x.id === open.q) || all[0], c = open.c === null && open.q === q.id ? null : q.claims.find((x) => x.id === open.c) || q.claims[0] || null; open = { q: q.id, c: c ? c.id : null };
    const most = Math.max(3, ...all.flatMap((x) => x.claims.flatMap((y) => [y.supports.length, y.contradicts.length]))), top = side.scrollTop, on = (x) => ({ 'aria-current': x ? 'true' : null });
    side.replaceChildren(h('h1', null, o.ms.title), h('div', { class: 'ask-list' }, all.map((x) => h('section', null, h('button', { type: 'button', class: 'ask-q' + (x === q && !c ? ' on' : ''), ...on(x === q && !c), onclick: () => goto(x, null) }, x.title || 'No question'), x.claims.map((y) => h('button', { type: 'button', class: 'ask-c' + (y === c ? ' on' : ''), ...on(y === c), onclick: () => goto(x, y) }, h('span', null, y.title || 'No claim'), balance(y, most)))))), newQuestion(''), say); side.scrollTop = top;
    const label = (v) => { const b = side.querySelector('.on'); if (b) (b.querySelector('span') || b).textContent = v; };
    if (!c) { main.replaceChildren(h('div', { class: 'ask-claim' }, words(q, 'big', 'Question', label), q.id ? h('div', { class: 'ask-foot' }, h('button', { type: 'button', class: 'ask-off', onclick: () => remove(q) }, 'Remove')) : null), h('div', { class: 'ask-claims' }, q.claims.map((y) => h('button', { type: 'button', class: 'ask-c', onclick: () => goto(q, y) }, h('span', null, y.title || 'No claim'), balance(y, most))), newClaim(q))); return; }
    main.replaceChildren(h('div', { class: 'ask-claim' }, q.title ? h('button', { type: 'button', class: 'ask-up', onclick: () => goto(q, null) }, q.title) : null, words(c, 'big', 'Claim', label), c.id ? h('div', { class: 'ask-foot' }, h('button', { type: 'button', class: 'ask-off', onclick: () => remove(c) }, 'Remove')) : null),
      h('div', { class: 'ask-both' }, SIDES.map(([key, name]) => h('section', { class: 'ask-' + key, 'aria-label': name }, h('h2', null, name, h('span', null, c[key].length ? String(c[key].length) : '')), h('ul', null, c[key].map((n) => evidence(n, name))), c.id ? field(name === 'For' ? 'What speaks for it' : 'What speaks against it', async (title, stay) => { await add({ kind: 'evidence', title, parentId: c.id, links: [{ ref: c.id, relation: key }] }); again('.new-' + key, stay); }, 'new-' + key) : null))));
  }
  side.addEventListener('keydown', (e) => { const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!by || !e.target.matches('.ask-q, .ask-c')) return; e.preventDefault(); const all = [...side.querySelectorAll('.ask-q, .ask-c')], to = all[all.indexOf(e.target) + by]; to?.click(); });
  try { const list = (await o.api('GET', base)).projects; project = list.find((p) => p.manuscriptId === o.ms.id) || null; if (project) notes = (await o.api('GET', url())).notes; if (!dead) draw(); }
  catch (e) { if (!dead) { root.classList.add('empty'); main.replaceChildren(h('div', { class: 'ask-none' }, h('h1', null, o.ms.title), say)); say.textContent = 'The questions could not be read. ' + e.message; } }
  return { focus: () => root.querySelector('.on, .ask-new'), destroy() { const at = document.activeElement; if (root.contains(at)) at.blur(); dead = true; root.remove(); } };
}
