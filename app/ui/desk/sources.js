// The sources: a page of their own, or beside a piece of writing, where those it cites come first. One line finds them, and
// takes a DOI, an ISBN, or references pasted from another program. The one chosen opens into its own printed entry, and is
// mended there. Another service is asked only when you press the line that names it.
import { afterYou } from '../js/bus.js';
import { h, shape } from '../js/dom.js';
import { inSight, putBack } from '../js/in-sight.js';
import { pick } from '../js/pieces.js';
import { match, rowsFrom } from './find-source.js';
import { familyOf, peopleIn, spoken } from './names.js';
import { KINDS, kindOf, makeEntry, missingIn, wordsOf } from './entry.js';
import { drawAxis } from './axis.js';
import { loadSourceQuotations, renderSourceQuotations } from './copy-quote.js';

const DOI = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i, ISBN = /^(?:isbn(?:-?1[03])?[:\s-]*)?((?:97[89][\s-]?)?(?:\d[\s-]?){9}[\dxX])$/i;
const REFS = /^\s*(?:@\w+\s*\{|TY {2}-|\[\s*\{|\{\s*")/, STORE = '/api/scholar/sources';
// Still true when the page has been drawn anew: what is being kept, and what was written and could not be.
let keeping = Promise.resolve(), busy = 0, draft = null; const unsent = new Map(); // draft: a new source, kept as soon as it has a title
const renamed = new Map(); let news = 0;
const alive = (body) => ({ keepalive: JSON.stringify(body).length < 60000 });
const keep = (what, now = false) => {
  const run = () => {
    busy++;
    let p;
    try { p = Promise.resolve(what()); } catch (e) { p = Promise.reject(e); }
    return p.finally(() => { busy--; });
  };
  const prev = keeping, next = now ? run() : prev.then(run);
  keeping = now ? Promise.allSettled([prev, next]) : next.catch(() => {});
  return next;
};
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);

// On a page of its own: { host, A, api, page: true, read(workId), bound(workId) -> the book as the theme draws it, slot, coming }. Beside a piece, also:
// { width(), style(), styles(), restyle(id), works() -> [{ id }], missing() -> [key], uses(key) -> [{ from, to }], see(place), cite(key), read(workId), changed(), say(text, act), onClose(from) }
const READS = /\.(pdf|epub|docx|md|txt|html?)$/i;
/** The book that a source's own file is, put in your Library if it is not there. */
export async function readSource(api, id, arrived) { const { workId } = await api('POST', STORE + '/' + encodeURIComponent(id) + '/read'); await arrived?.(); return workId; }

export function makeSources(given) {
  const o = { works: () => [], missing: () => [], uses: () => [], changed: async () => {}, onClose() {}, say: tell, ...given };
  let open = false, unfinished = false, from = null, list = [], shown = [], on = -1, entry = null, chosen = null, dead = false, turn = 0, shelf = null; // shelf: there were none when you came, so the books of your Library stand below until you leave
  const field = h('input', { type: 'text', class: 'pp-find', 'aria-label': 'Find or add a source', placeholder: 'Find, DOI or ISBN', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'src-list' });
  const styled = h('div', { class: 'src-style' }), top = h('div', { class: 'pp-top' }, field, styled), rows = h('div', { class: 'pp-list', id: 'src-list', role: 'listbox', tabindex: '-1', 'aria-label': 'Sources' });
  const file = h('input', { type: 'file', multiple: true, hidden: true, accept: '.bib,.ris,.json,.zip,.csl,.txt', onchange: () => { bring([...file.files]); file.value = ''; } });
  const act = (word, fn) => h('button', { type: 'button', onclick: fn }, word), foot = h('div', { class: 'pp-foot' }, act('New', () => fresh()), act('Import', () => file.click()), act('Bibliography', () => out()), file), taking = foot.children[2];
  const lacking = h('button', { type: 'button', class: 'src-lacking', 'aria-pressed': 'false', hidden: true, onclick: () => { unfinished = !unfinished; chosen = null; draw(); } }), said = h('p', { class: 'src-said', role: 'status' });
  const el = o.page ? h('div', { class: 'page sources even' }, h('aside', { class: 'src-side', 'aria-label': 'Sources' }, h('h1', null, 'Sources'), top, lacking, foot, said), rows)
    : h('aside', { class: 'page-panel even desk-panel src-panel', 'aria-label': 'Sources', tabindex: '-1', hidden: true }, top, rows, foot);
  o.host.append(el);
  function tell(text, then) { said.replaceChildren(text + (then ? ' ' : ''), then ? h('button', { type: 'button', class: 'word', onclick: () => { said.replaceChildren(); then.fn(); } }, then.word) : ''); }

  const once = (fn) => { let busy = false; return async (...a) => { if (busy) return; busy = true; try { await fn(...a); } finally { busy = false; } }; }; // a second press while the first is at work does nothing
  // The list is asked for in line with what is written: what you add or take away while it is on its way comes after it,
  // and a late answer never puts it back as it was before. (Not through keep(): nothing is being written.)
  let quoted = null; // draws the quotations of the source that is open
  const load = async () => { const got = keeping.then(() => o.api('GET', STORE)); keeping = got.catch(() => {}); list = (await got).sources; shelf ??= !!o.page && !list.length; if (draft) list.push(draft); };
  const row = (s) => ({ s, names: (s.author?.length ? s.author : s.editor || []).map((n) => n.literal || n.family || n.given), key: s['citation-key'] || s.id, author: (s.author?.length ? s.author : s.editor || []).map((n) => n.literal || n.family || n.given).join(', '), by: (s.author?.length ? s.author : s.editor || []).map((n) => n.literal || [n.family, n.given].filter(Boolean).join(', ')).join('; '), year: wordsOf(s, 'issued'), title: s.title || '', workId: s['x-alexandria']?.workId || null });
  const who = (names) => { const l = names.filter(Boolean); return l.length > 2 ? l[0] + ' et\u00a0al.' : l.join(' and '); };

  // On a page of its own an entry is set large, and what is missing is written where it is missing, as one who reads proofs does.
  const caret = () => { const g = shape('svg', { viewBox: '0 0 12 14' }); g.append(shape('path', { d: 'M1 13C3 9 5 5 6.4 1.2C7.4 5 9 9 11.4 12.4', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })); return g; };
  const lack = (words) => words.length ? h('span', { class: 'src-lack', 'aria-hidden': 'true' }, caret(), words.map((w) => h('span', null, w, h('i', null, '/')))) : null;
  const bound = new Map(), book = (r) => { const id = r.s.id; if (!r.workId || !o.bound) return null; if (!bound.has(id)) bound.set(id, o.bound(r.workId)); return bound.get(id); };
  const full = (s) => { const l = s.author?.length ? s.author : s.editor || []; return l.length === 1 && l[0].family && l[0].given ? l[0].given : ''; };
  const spelt = (t) => t.length > 5 ? h('span', { class: 'src-spell', style: { fontSize: Math.min(.62, 4.6 / Math.max(...t.split(/\s/).map((w) => w.length))) + 'em' } }, t) : t; // a year in words, or with a word before it
  const years = (t) => / BC$/.test(t) ? [spelt(t.slice(0, -3)), h('small', null, ' BC')] : spelt(t);
  const set = (r) => {
    const gaps = r.shelf ? [] : missingIn(r.s), here = (...f) => lack(gaps.filter((g) => f.includes(g))), given = full(r.s), name = who(r.names), long = Math.max(0, ...name.split(/[\s-]/).map((w) => w.length)); // a long word is set smaller, never broken
    return [h('span', { class: 'src-who' }, r.names.length ? h('b', { style: { fontSize: long > 13 ? Math.max(.5, 13 / long) + 'em' : null } }, name) : null, given ? h('small', null, h('span', { class: 'sr-only' }, ', '), given) : null, here('author', 'editor')),
      h('span', { class: 'src-when' }, years(String(r.year)), here('year')),
      h('span', { class: 'src-what' }, r.title, lack(gaps.filter((g) => !['author', 'editor', 'year'].includes(g)))),
      gaps.length ? h('span', { class: 'src-gaps sr-only' }, 'no ' + gaps.join(', ')) : null, book(r)].filter(Boolean);
  };
  const cells = (r) => { if (o.page) return set(r); const gaps = missingIn(r.s), n = o.uses(r.key).length; return [h('span', { class: 'src-who' }, who(r.names)), h('span', { class: 'src-when' }, String(r.year)), h('span', { class: 'src-what' }, r.title), gaps.length ? h('span', { class: 'src-gaps' }, 'no ' + gaps.join(', ')) : null, n > 1 ? h('span', { class: 'src-n', title: count(n, 'citation', 'citations') }, String(n)) : null].filter(Boolean); };
  function tally() { const n = list.filter((s) => (s !== draft || s.touched) && missingIn(s).length).length; lacking.hidden = !n && !unfinished; lacking.replaceChildren(h('span', null, n + ' unfinished')); lacking.setAttribute('aria-pressed', String(unfinished)); taking.hidden = !list.some((s) => s !== draft); return n; }

  // Only the list moves: scrollIntoView would move the page beside it too.
  const near = (x) => { const a = x.getBoundingClientRect(), b = rows.getBoundingClientRect(); if (a.top < b.top || a.height > b.height) rows.scrollTop += a.top - b.top; else if (a.bottom > b.bottom) rows.scrollTop += a.bottom - b.bottom; };

  // Words that could not be kept wait for you, also when you have gone to another source or the page is drawn anew.
  const leave = () => { entry?.commit(); const l = entry?.left() || []; if (l.length) unsent.set(entry.id, l); entry = null; };

  // The books of your Library that are not sources yet, set as the sources are.
  const unread = (all) => rowsFrom(all, o.A.works).filter((b) => !b.key && b.title).map((b) => { const people = peopleIn(b.author); return { shelf: true, s: { id: 'library ' + b.workId }, names: people.map(spoken), by: b.author, author: familyOf(people[0] || ''), year: b.year, title: b.title, workId: b.workId }; })
    .sort((a, b) => (a.author || a.title).localeCompare(b.author || b.title) || a.title.localeCompare(b.title));

  // ---- the list ----
  function draw(keep) {
    if (dead || !open) return; const q = field.value.trim(), all = list.map(row), partial = (r) => !unfinished || r.s.id === keep || missingIn(r.s).length, cited = new Map(o.works().map((w, i) => [w.id, i])); leave(); shown = []; const out = [];
    if (!tally() && !keep && unfinished) { unfinished = false; tally(); }
    if (o.styles) styled.replaceChildren(pick('Style', [...o.styles().map((s) => [s.id, s.name]), ['+', 'Add a style…']], o.style(), (id) => { if (id === '+') { file.click(); return; } o.restyle(id); draw(chosen); }));
    const put = (it, cls, ...kids) => { it.el = h('div', { class: 'pp-row src ' + cls, role: 'option', id: 'src-' + shown.length, 'data-id': it.id || null, 'aria-selected': 'false', onclick: (e) => { if (!e.target.closest('.src-entry, button, a')) { select(shown.indexOf(it)); it.go(); } } }, ...kids); if (it.r) { it.el.dataset.source = it.r.s.id; it.el.dataset.type = it.r.s.type || ''; if (it.r.workId) it.el.dataset.work = it.r.workId; } shown.push(it); out.push(it.el); };
    const doi = DOI.exec(q), isbn = !doi && ISBN.exec(q);
    if (doi || isbn) { const service = doi ? 'Crossref' : 'Open Library'; put({ go: () => ask(doi ? { doi: doi[1] } : { isbn: isbn[1] }, service) }, 'ask', h('span', { class: 'pp-t' }, 'Ask ' + service)); }
    else {
      if (!q) for (const key of o.missing()) put({ id: 'missing ' + key, go: () => fresh({ id: key }) }, 'lost', h('span', { class: 'pp-t' }, '@' + key), h('span', { class: 'src-gaps' }, 'not among your sources'));
      const byKey = new Map(all.map((r) => [r.s.id, r])), found = (q ? match(rowsFrom(all).map((r, i) => ({ ...r, own: all[i] })), q).map((r) => r.own) : all).filter(partial);
      const mine = found.filter((r) => cited.has(r.s.id)).sort((a, b) => cited.get(a.s.id) - cited.get(b.s.id)), others = found.filter((r) => !cited.has(r.s.id)).sort((a, b) => (a.author || a.title).localeCompare(b.author || b.title) || String(a.year).localeCompare(String(b.year)));
      const group = (rs) => rs.forEach((r) => put({ id: r.s.id, r, go: () => expand(r.s.id) }, 'one', ...cells(r)));
      const books = shelf && !q && !unfinished ? unread(all) : [], n = all.length + books.length; if (o.page) rows.dataset.many = n <= 3 ? 'few' : n <= 40 ? 'some' : 'many';
      group(mine); if (mine.length && others.length) out.push(h('div', { class: 'src-rest', role: 'presentation' })); group(others);
      if (books.length) { out.push(h('h2', { class: 'src-shelf', role: 'presentation' }, 'In your Library')); for (const r of books) put({ id: r.s.id, r, go: () => take(r.workId) }, 'one', ...set(r)); }
      // A book in your Library that is not a source yet is made one when it is chosen.
      if (q && !unfinished) for (const b of match(rowsFrom(all, o.A.works), q).filter((x) => !x.key).slice(0, 6)) put({ go: () => take(b.workId) }, 'one shelf', h('span', { class: 'src-who' }, who(peopleIn(b.author).map(spoken))), h('span', { class: 'src-when' }, o.page ? years(b.year) : String(b.year)), h('span', { class: 'src-what' }, b.title), h('span', { class: 'src-from' }, 'Library'));
      if (q && !unfinished && !byKey.has(q)) put({ go: () => fresh({ title: q }) }, 'new', h('span', { class: 'pp-t' }, 'New: ', h('i', null, q)));
    }
    rows.replaceChildren(...out); same(); let i = shown.findIndex((x) => x.id && x.id === (keep || chosen)); if (keep && i >= 0) { select(i); expand(keep, false); } else { chosen = null; select(q && shown.length ? 0 : -1); }
    if (!shown.length) rows.append(o.nothing && !list.length ? o.nothing(h('p', null, 'No sources yet')) : h('p', { class: 'pp-none' }, list.length ? 'Nothing found' : 'No sources yet'));
  }
  // Several by one author stand under one name. The years stand along one line, broken where an entry is open.
  const line = o.page ? shape('svg', { class: 'src-axis', 'aria-hidden': 'true' }) : null; let drawing = 0;
  function same() { if (!line) return; let was = null, on = false; for (const x of shown) { if (!x.r) { was = null; continue; } if (!!x.r.shelf !== on) { on = !on; was = null; } x.el.classList.toggle('again', !!x.r.by && x.r.by === was); was = x.r.by; } if (shown.some((x) => x.r)) rows.prepend(line); for (const x of shown) tall.observe(x.el); axis(); }
  function axis() { if (line && !drawing) drawing = requestAnimationFrame(() => { drawing = 0; const c = o.coming?.('strand'); if (c) c.then(axis, () => trace(yarnOnly)); else trace(o.slot); }); }
  const yarnOnly = (_n, g, c, plain) => plain(g, c);
  function trace(slot) {
    if (dead || !line.isConnected) return; const top = rows.getBoundingClientRect(), wide = line.getBoundingClientRect().width, u = wide / 24, parts = []; let part = null, x = 0, low = false;
    for (const it of shown) { const when = it.r && !it.el.classList.contains('open') && it.el.querySelector('.src-when'), b = it.el.getBoundingClientRect(), y = b.top - top.top + rows.scrollTop; if (!when) { part = null; continue; } if (!!it.r.shelf !== low) { low = !low; part = null; } if (!part) parts.push(part = { from: y, to: y, hits: [] }); part.to = y + b.height; const w = when.getBoundingClientRect(); x ||= w.right - top.left + wide / 2; if (it.r.year !== '') { const f = document.createRange(); f.selectNodeContents(when); const t = f.getClientRects()[0] || w; part.hits.push(t.top + t.height / 2 - top.top + rows.scrollTop); } }
    if (rows.dataset.many === 'few' && parts.length === 1 && shown.every((it) => it.r && !it.el.classList.contains('open'))) { if (!low) parts[0].from = 0; parts[0].to = rows.scrollHeight; }
    drawAxis(line, { x: 0, parts, unit: u, slot }); line.style.left = x + 'px';
  }
  const tall = new ResizeObserver(() => { for (const [, b] of bound) if (b?.isConnected) b._settle?.(); axis(); });
  // The citations have been read, or read again. The list is drawn anew, but not under your hand, nor while you write in it.
  let down = false; el.addEventListener('pointerdown', () => { down = true; addEventListener('pointerup', () => setTimeout(() => { down = false; }), { once: true }); }, true);
  function renew() { if (!open || dead) return; const at = document.activeElement; if (down || (el.contains(at) && at !== field && at !== el)) return tidy(); anew(); }
  // You stay where you are in it, whatever came above: at the row you look at, not at the one that is chosen.
  let calm = false; function anew() { const was = shown[on]?.id, at = inSight(rows); calm = true; draw(chosen); if (!chosen && was) select(shown.findIndex((x) => x.id === was)); calm = false; putBack(rows, at); }
  // Something else changed your sources. The rows say so at once; the list is drawn anew as soon as it is not in your hands.
  let waiting = false; const held = () => { const at = document.activeElement; return down || rows.contains(at) || styled.contains(at); };
  let later = false; const quotes = () => { if (!open || dead || !chosen) return; if (!rows.querySelector('.src-quotes')?.contains(document.activeElement)) quoted?.(); else if (!later) { later = true; afterYou(700, () => { later = false; quotes(); }); } };
  async function follow() {
    if (!open || dead) return; const said = new Map(list.map((s) => [s.id, JSON.stringify(s)])); try { await load(); } catch { return; /* with the next news */ } quotes();
    if (open && !dead && (list.length !== said.size || list.some((s) => s !== draft && said.get(s.id) !== JSON.stringify(s)))) catchUp();
  }
  function catchUp() {
    if (!open || dead) return; if (!held()) return anew();
    for (const s of list) { const it = shown.find((x) => x.r && x.id === s.id); if (it && it.r.s !== s && JSON.stringify(it.r.s) !== JSON.stringify(s)) settle(s.id, s); }
    if (!waiting) { waiting = true; afterYou(700, () => { waiting = false; catchUp(); }); }
  }
  // What was missing and no longer is goes, also while you are writing in another one.
  function tidy() { const still = new Set(o.missing().map((k) => 'missing ' + k)), at = shown[on]; shown = shown.filter((x) => { if (!String(x.id).startsWith('missing ') || still.has(x.id)) return true; x.el.remove(); return false; }); on = shown.indexOf(at); }
  function select(i) { shown[on]?.el.setAttribute('aria-selected', 'false'); on = i; const x = shown[on]; if (!x) { field.removeAttribute('aria-activedescendant'); return; } x.el.setAttribute('aria-selected', 'true'); field.setAttribute('aria-activedescendant', x.el.id); near(x.el); }

  // ---- one of them, open ----
  function expand(id, focus = true) {
    if (chosen === id && entry && focus) { entry.open(); return; } turn++; for (const x of shown) if (x.el.classList.contains('open')) { x.el.classList.remove('open'); x.el.querySelector('.src-open')?.remove(); }
    const it = shown.find((x) => x.id === id && x.r); if (!it) return; leave(); chosen = id; if (draft && id !== draft.id && !draft.touched) { list = list.filter((x) => x !== draft); const i = shown.findIndex((x) => x.id === draft.id); if (i >= 0) { shown[i].el.remove(); shown.splice(i, 1); on = -1; select(shown.indexOf(it)); } draft = null; tally(); }
    const s = it.r.s, uses = o.uses(it.r.key), work = it.r.workId; let at = -1;
    let own = null;
    own = entry = makeEntry(s, { change: (f, v, urgent) => mend(it.id, { [f]: v }, urgent, own), done: () => field.focus({ preventScroll: true }) }); entry.id = id;
    for (const [f, text] of unsent.get(id) || []) entry.write(f, text); unsent.delete(id);
    const acts = h('div', { class: 'src-acts' }, o.cite ? act('Cite', () => { close({ stay: true }); o.cite(it.r.key); }) : null, uses.length ? act('Find', () => { at = (at + 1) % uses.length; o.see(o.uses(it.r.key)[at]); }) : null, work || canRead(s) ? reads(it, work) : null, h('span', { class: 'src-end' }, h('span', { class: 'src-kind' }, pick('Kind', Object.entries(KINDS).map(([k, x]) => [k, x.name]), kindOf(s), async (type) => { if (await mend(it.id, { type }) !== false) draw(it.id); })), act('Remove', () => remove(it.id))));
    acts.querySelector('.src-kind').addEventListener('focusin', () => { const l = acts.querySelector('.menu-list'); if (l) near(l); });
    const box = h('div', { class: 'src-open' }, entry.el, acts);
    it.el.classList.add('open'); it.el.append(box); axis(); near(it.el); if (focus && missingIn(s).length) entry.open(); near(it.el);
      quoted = null;
    if (s !== draft) {
      const mine = turn, stays = calm; let listEl = null, was = '[]';
      quoted = () => loadSourceQuotations(o.api, it.r.s).then((qs) => {
        if (dead || mine !== turn || chosen !== it.id || !box.isConnected || JSON.stringify(qs) === was) return; const first = was === '[]'; was = JSON.stringify(qs);
        const now = renderSourceQuotations(qs, { source: it.r.s, api: o.api, store: o.store, A: o.A, style: o.style, say: o.say });
        listEl?.remove(); listEl = now; if (now) { box.append(now); if (first && !stays) near(it.el); }
      });
      quoted();
    }
  }
  // A paper that came with its source is put among your books when you first read it.
  const gone = (id) => !o.A.works?.some((w) => w.id === id); // taken out of the Library since
  const canRead = (s) => (s['x-alexandria']?.attachments || []).some((f) => READS.test(f.filename));
  function reads(it, work) {
    const b = act('Read', once(async () => {
      let fetched = false;
      if (!work || (gone(work) && canRead(it.r.s))) { fetched = true; b.classList.add('working'); b.setAttribute('aria-busy', 'true'); try { work = await readSource(o.api, it.id, o.arrived); await load(); } catch (e) { o.say('It could not be opened. ' + e.message); return; } finally { b.classList.remove('working'); b.removeAttribute('aria-busy'); } if (dead || !open) return; }
      const on = document.activeElement, kept = !fetched || !on || on === document.body || on === b;
      if (!kept && o.page) return;
      if (kept) close({ stay: true });
      o.read(work, { focus: kept });
    })); return b;
  }
  // A part that is kept changes its own row and nothing else: the list is not drawn anew under your hands.
  async function mend(id, what, urgent = false, owner = null) {
    const [f, v] = Object.entries(what)[0], one = () => list.find((x) => x.id === id), was = one() || shown.find((x) => x.r && x.id === id)?.r.s; let made = null, back = false;
    if (draft?.id === id) { Object.assign(draft, what, { touched: true }); if (!draft.title) { settle(id, draft); return true; } }
    try {
      const r = await keep(async () => {
        if (draft?.id !== id) try { return await o.api('PATCH', STORE + '/' + encodeURIComponent(renamed.get(id) || id), what, alive(what)); } catch (e) {
          if (e.status !== 404 || !was) throw e; const all = { ...was, ...what }, r = await o.api('POST', STORE, all, alive(all)); back = true; return r; // taken away elsewhere while you wrote in it: it is there again, with your words
        }
        const { touched, id: own, wanted, ...rest } = draft, body = { ...rest, ...(wanted ? { id: wanted } : {}), renameOnDuplicate: true };
        made = await o.api('POST', STORE, body, alive(body)); renamed.set(id, made.source.id); draft = null; return made;
      }, urgent && (draft?.id !== id || !busy));
      if (back) list = [...list.filter((x) => x.id !== r.source.id), r.source]; settle(id, r.source); if (back && !shown.some((x) => x.id === r.source.id)) catchUp(); if (!dead) await o.changed(); return true;
    } catch (e) {
      if ((dead || (owner && entry !== owner)) && f !== 'type') {
        const text = wordsOf({ ...one(), [f]: v }, f);
        if (!dead && entry && entry.id === id) entry.write(f, text, true);
        else unsent.set(id, [...(unsent.get(id) || []).filter(([k]) => k !== f), [f, text]]);
      }
      o.say('It could not be changed. ' + e.message); return false;
    }
  }
  function settle(id, source) {
    list = list.map((x) => x.id === id || x.id === source.id ? source : x); if (dead) return; const it = shown.find((x) => x.r && (x.id === id || x.id === source.id)); 
    if (!tally() && unfinished && !chosen) { draw(); return; } if (!it) return; // the last one is finished: all of them again
    if (chosen === it.id) { chosen = source.id; if (entry) { entry.id = source.id; entry.now(source); } } it.id = source.id; it.r = row(source); for (const c of [...it.el.children]) if (!c.classList.contains('src-open')) c.remove(); it.el.prepend(...cells(it.r)); same();
  }
  const add = once(async (what) => { try { const { source } = await keep(() => o.api('POST', STORE, { type: 'book', ...what, renameOnDuplicate: true })); list.push(source); field.value = ''; await o.changed(); draw(source.id); entry?.open(what.title ? 'author' : 'title'); } catch (e) { o.say('It could not be added. ' + e.message); } });
  const take = once(async (workId) => { try { const { source } = await keep(() => o.api('POST', STORE + '/from-work/' + encodeURIComponent(workId), {})); await load(); field.value = ''; await o.changed(); draw(source.id); } catch (e) { o.say('It could not be added. ' + e.message); } });
  // Without a title there is nothing to keep yet: it stands open in the list until it has one.
  function fresh(what = {}) { turn++; if (what.title) return add(what); if (draft?.touched) { field.value = ''; draw(draft.id); entry?.open('title'); return; } if (draft) list = list.filter((x) => x !== draft); const { id: wanted } = what; draft = { id: 'new ' + ++news, type: 'book', wanted }; list.push(draft); field.value = ''; unfinished = false; draw(draft.id); entry?.open('author'); }
  const remove = once(async (id) => {
    turn++;
    // A new one whose title is just being kept is taken away after that, like any other.
    const drop = () => { list = list.filter((x) => x !== draft); draft = null; return true; }; let never = draft?.id === id && !draft.title && drop();
    try { if (!never) await keep(async () => { if (draft?.id === id) never = drop(); else await o.api('DELETE', STORE + '/' + encodeURIComponent(renamed.get(id) || id)); }); } catch (e) { return o.say('It could not be removed. ' + e.message); }
    unsent.delete(id); entry = null; if (never) { chosen = null; draw(); field.focus({ preventScroll: true }); return; }
    const s = list.find((x) => x.id === (renamed.get(id) || id)); list = list.filter((x) => x !== s); chosen = null; await o.changed(); draw(); field.focus({ preventScroll: true });
    const undo = { word: 'Undo', fn: once(async () => { const mine = ++turn; try { await keep(() => o.api('POST', STORE, s)); } catch (e) { o.say('It could not be put back. ' + e.message, undo); return; } await load(); await o.changed(); if (dead) return; if (turn === mine) draw(s.id); else if (!chosen) draw(); else tally(); }) }; o.say('Removed.', undo);
  });

  // ---- bringing them in ----
  const ask = once(async (what, service) => {
    const it = shown[on]; it?.el.classList.add('working'); try { const r = await o.api('POST', '/api/scholar/lookup', { ...what, confirm: true, save: true, onDuplicate: 'skip' }), s = r.saved?.source || r.saved || r.source; await load(); field.value = ''; await o.changed(); draw(s?.id); }
    catch (e) { it?.el.classList.remove('working'); it?.el.querySelector('.pp-t')?.replaceChildren(e.status === 404 ? `${service} does not have it.` : e.message); }
  });
  const told = (r) => { const n = r.imported?.length ?? 0, had = r.skipped?.length ?? 0, bad = r.errors?.length ?? 0, more = r.completed || []; if (n || more.length) o.imported?.(); o.say([n || (!had && !more.length) ? count(n, 'source', 'sources') + ' added' : '', more.length ? more.length + ' completed' : '', had ? count(had, 'was', 'were') + ' here already' : '', bad ? count(bad, 'could not be read', 'could not be read') : ''].filter(Boolean).join(', ') + '.', more.length ? undoing(more) : undefined); };
  // What a list added to sources that were here is taken out again, but for what you have changed since.
  const undoing = (more) => ({ word: 'Undo', fn: once(async () => {
    try {
      await load(); for (const { id, added } of more) { const s = list.find((x) => x.id === id), out = s ? Object.keys(added).filter((k) => JSON.stringify(s[k]) === JSON.stringify(added[k])) : []; if (out.length) await keep(() => o.api('PATCH', STORE + '/' + encodeURIComponent(id), Object.fromEntries(out.map((k) => [k, null])))); }
    } catch (e) { o.say('It could not be undone. ' + e.message, undoing(more)); return; }
    await load(); await o.changed(); if (dead) return; draw(chosen); o.say(count(more.length, 'source is', 'sources are') + ' as before.');
  }) });
  async function paste(content, filename) { const r = await o.api('POST', '/api/scholar/import', { content, filename, onDuplicate: 'complete' }); await load(); await o.changed(); field.value = ''; draw(r.imported?.[0]?.id); told(r); }
  async function bring(files) {
    for (const f of files) try {
      if (/\.(pdf|epub|docx?|html?|md)$/i.test(f.name)) { o.say(`${f.name} is not a list of sources. Add it to the Library, and it can be cited from there.`); continue; }
      if (/\.csl$/i.test(f.name)) { const { style } = await o.api('POST', '/api/scholar/styles', { xml: await f.text(), filename: f.name }); await o.restyled?.(style.id); draw(chosen); if (!o.restyled || o.page) o.say((style.title || style.name || f.name) + ' added.'); }
      else if (/\.zip$/i.test(f.name)) { const r = await o.api('POST', '/api/scholar/import?onDuplicate=complete', f, { raw: true, headers: { 'Content-Type': 'application/zip' } }); await load(); await o.changed(); draw(); told(r); }
      else await paste(await f.text(), f.name);
    } catch (e) { o.say(`${f.name} could not be read. ${e.message}`); }
  }
  async function out() { try { const x = await o.api('GET', '/api/scholar/export?format=bibtex'), url = URL.createObjectURL(new Blob([x.content], { type: x.mimeType })), a = h('a', { href: url, download: 'sources' + x.extension, hidden: true }); el.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); } catch (e) { o.say('They could not be saved. ' + e.message); } }
  field.addEventListener('paste', (e) => { const t = e.clipboardData.getData('text/plain'); if (REFS.test(t)) { e.preventDefault(); paste(t).catch((x) => o.say(x.message)); } });
  el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); el.classList.add('over'); } }); el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', (e) => { el.classList.remove('over'); if (e.dataTransfer.files.length) { e.preventDefault(); bring([...e.dataTransfer.files]); } });

  // ---- by keyboard ----
  field.addEventListener('input', () => { turn++; chosen = null; draw(); });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (o.page && e.target === field && !field.value) field.blur(); else if (e.target === field && field.value) { field.value = ''; draw(); } else if (e.target !== field) field.focus({ preventScroll: true }); else close(); return; }
    if (e.target !== field || e.ctrlKey || e.metaKey || e.altKey) return; const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (d) { e.preventDefault(); e.stopPropagation(); if (shown.length) select(Math.max(0, Math.min(shown.length - 1, on + d))); } else if (e.key === 'Enter' && shown[on]) { e.preventDefault(); e.stopPropagation(); shown[on].go(); }
  });
  const commit = (urgent = false) => entry?.commit(urgent);
  const going = () => commit(true); addEventListener('pagehide', going, true);
  function resize() { if (open && !o.page) el.style.width = o.width() + 'px'; }
  async function show(by, id) { from = by || null; open = true; el.hidden = false; resize(); field.value = ''; select(-1); field.focus({ preventScroll: true }); try { await load(); } catch (e) { rows.replaceChildren(h('p', { class: 'pp-none' }, e.message)); return; } if (!open) return;
    if (!id && chosen) { tally(); return; }   // you have opened one of them meanwhile
    id ||= [...unsent.keys()].find((k) => list.some((s) => s.id === k)); const was = shown[on]?.id; draw(id); if (id) entry?.open(); else { const i = was ? shown.findIndex((x) => x.id === was) : -1; if (i >= 0) select(i); } }
  function close(opts) { if (!open || o.page) return; commit(); if (el.contains(document.activeElement)) document.activeElement.blur(); leave(); open = false; el.hidden = true; chosen = null; o.onClose(from, opts); }
  return { el, look() { bound.clear(); if (open) for (const it of shown) if (it.r) { it.el.querySelector('.mn-plate')?.remove(); const b = book(it.r); if (b) it.el.querySelector('.src-open') ? it.el.querySelector('.src-open').before(b) : it.el.append(b); } axis(); }, show, close, commit, resize, focus: () => field, draw: renew, follow, get open() { return open; }, destroy() { dead = true; tall.disconnect(); removeEventListener('pagehide', going, true); commit(); const at = document.activeElement; if (el.contains(at)) at.blur(); leave(); if (draft && !draft.touched) draft = null; el.remove(); } };
}
