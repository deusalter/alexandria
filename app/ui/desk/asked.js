// Your questions beside the page you write: every claim on its beam, as in Questions, with the passages under it at hand.
// One goes into the text as a quotation with its citation; what stands there already leads to its place in it.
import { onFiles } from '../js/bus.js';
import { h } from '../js/dom.js';
import { inSight, putBack } from '../js/in-sight.js';
import { marksIn } from './quoting.js';
import { tree } from './questions.js';
import { hang } from './scale.js';

const PROJECTS = '/api/scholar/projects', notesOf = async (api, id) => (await api('GET', `${PROJECTS}/${encodeURIComponent(id)}/notes`)).notes;
const taken = (list) => list.filter((n) => n.status !== 'proposed'), full = (x) => x.supports.length + x.contradicts.length + x.undecided.length > 0;

/** Every question you have, those of this piece first: [{ name, by, find, question: { project, id } }]. */
export async function asked(api, msId, titleOf) {
  const { projects = [] } = await api('GET', PROJECTS), all = projects.filter((p) => p.noteCount > 0).sort((a, b) => (b.manuscriptId === msId) - (a.manuscriptId === msId));
  const each = await Promise.all(all.map(async (p) => tree(await notesOf(api, p.id).catch(() => [])).map((q) => ({
    name: q.title || 'No question', by: p.manuscriptId === msId ? '' : (p.manuscriptId && titleOf(p.manuscriptId)) || p.title, find: [q.title, ...q.claims.map((c) => c.title)].join(' '), question: { project: p.id, id: q.id } }))));
  return each.flat();
}

/** o: { api, slot, coming, question: { project, id }, top, bookOf(id) -> name, work(id) -> a book in the Library, text() -> what you have written, quote(q), read(workId, to), go(pos), rests(top), says(title), none() } */
export function open(place, o) {
  const page = h('div', { class: 'argue scroller', tabindex: '-1' }); place.replaceChildren(page); let beams = [], dead = false, was = '', used = [], wrote = '', timer = 0;
  const from = (n) => (n.links || []).find((l) => l.quote && (l.textId || l.workId)), words = (n) => from(n)?.quote || n.title;
  // Words from more than one paragraph have no mark of their own in the text: they are found by how they begin, where they stand on their own.
  const several = (l) => /\n/.test(l.quote) || Boolean(l.endBlockId && l.endBlockId !== l.blockId), begins = (l) => { const first = l.quote.split('\n').map((x) => x.trim()).find(Boolean), i = first ? wrote.indexOf('> ' + first) : -1; return i < 0 ? undefined : { from: i + 2 }; };
  const there = (l) => l?.textId && (several(l) ? begins(l) : used.find((m) => m.text === l.textId && m.block === l.blockId && m.start < l.end && m.end > l.start));
  function one(n, i) {
    const l = from(n), work = l && o.work(l.workId, l.textId), say = l && n.title.trim() !== l.quote.trim() ? n.title : '', id = 'argue-' + n.id;
    const take = work ? h('button', { type: 'button', class: 'word argue-take', 'aria-describedby': id, onclick: () => { const m = there(l); if (m) return o.go(m.from); o.quote({ text: l.quote, work, textId: l.textId, block: l.blockId, start: l.start }); } }, 'Quote') : null; if (take) take._link = l;
    return h('li', { class: 'ask-one' }, say ? h('p', { class: 'ask-body' }, say) : null, h('blockquote', { id }, words(n)), n.body?.trim() ? h('p', { class: 'ask-body' }, n.body.trim()) : null, l || take ? h('div', { class: 'ask-foot' }, work && l.textId ? h('button', { type: 'button', class: 'word argue-book', onclick: () => o.read(work.id, { text: l.textId, block: l.blockId, at: l.start, start: l.start, end: several(l) ? Infinity : l.end }) }, o.bookOf(work.id) + (l.page ? ', ' + l.page : '')) : h('span', null, o.bookOf(l.workId || l.textId)), take) : null);
  }
  const list = (all) => h('ul', null, taken(all).map(one));
  const both = (x) => { const el = h('div', { class: 'ask-both' }, [['supports', 'For'], ['contradicts', 'Against']].map(([k, name]) => h('section', { class: 'ask-' + k, 'aria-label': name }, h('h2', { 'aria-level': '3' }, name), list(x[k])))); el._hang = () => hang(el, { slot: o.slot, coming: o.coming, for: taken(x.supports).length, against: taken(x.contradicts).length }); return el; };
  const under = (x) => [taken(x.undecided).length ? h('section', { class: 'ask-undecided', 'aria-label': 'Undecided' }, list(x.undecided)) : null, taken(x.supports).length + taken(x.contradicts).length ? both(x) : null];
  function lay(q) {
    const rows = ['.ask-one', (x) => x.querySelector('blockquote').id], top = inSight(page, ...rows), at = page.contains(document.activeElement) && document.activeElement.getAttribute('aria-describedby'); for (const b of beams) b.stop();
    page.replaceChildren(...[h('section', { class: 'argue-one' }, q.id ? h('h1', { class: 'ask-claim' }, h('span', { class: 'big' }, q.title)) : null, under(q)), ...q.claims.filter((c) => c.id || full(c)).map((c) => h('section', { class: 'argue-one' }, c.title ? h('h2', { class: 'ask-claim' }, h('span', { class: 'big' }, c.title)) : null, under(c)))]);
    beams = [...page.querySelectorAll('.ask-both')].map((x) => x._hang()); mark(); putBack(page, top, ...rows); if (at) page.querySelector(`[aria-describedby="${CSS.escape(at)}"]`)?.focus({ preventScroll: true });
  }
  // What you have used already steps back a little, so that what is left stands out.
  function mark() { wrote = o.text(); used = marksIn(wrote); for (const b of page.querySelectorAll('.argue-take')) { const yes = !!there(b._link); b.textContent = yes ? 'Quoted' : 'Quote'; b.closest('.ask-one').classList.toggle('used', yes); } }
  async function load() {
    const notes = await notesOf(o.api, o.question.project).catch((e) => { if (e.status === 404) return []; throw e; }); if (dead) return; const now = JSON.stringify(notes); if (now === was) return; was = now;
    const q = tree(notes).find((x) => x.id === o.question.id); if (!q) return o.none(); o.says('Questions', q.title || 'No question'); lay(q);
  }
  const ready = load().then(() => { page.scrollTop = o.top || 0; }), heard = onFiles('research', () => load().catch(() => {}));
  page.addEventListener('scroll', () => o.rests(page.scrollTop), { passive: true });
  page.addEventListener('keydown', (e) => { const by = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = by && [...page.querySelectorAll('.argue-take')], i = all && all.indexOf(e.target); if (!by || i < 0 || !all[i + by]) return; e.preventDefault(); all[i + by].focus({ preventScroll: true }); all[i + by].closest('.ask-one').scrollIntoView({ block: 'nearest' }); });
  return { ready, asked: true, reads: () => false, busy: () => false, close() {}, follow(u) { if (u.docChanged) { clearTimeout(timer); timer = setTimeout(() => { if (!dead) mark(); }, 300); } }, look() { for (const b of beams) b.draw(); }, focus() { (page.querySelector('.argue-take') || page).focus({ preventScroll: true }); }, destroy() { dead = true; clearTimeout(timer); heard(); for (const b of beams) b.stop(); page.remove(); } };
}
