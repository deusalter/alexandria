// Citing while you write. Type @ and a few letters: the source is offered under the line, a comma gives the page, Enter
// puts it in. Outside the caret a citation stands as it will be printed; with the caret inside it, as you wrote it.
// The text keeps [@key, 42] and nothing else, so it is the same file without the app.
import { Prec, StateEffect, StateField } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from '../vendor/codemirror/view.js';
import { h } from '../js/dom.js';
import { pick } from '../js/pieces.js';
import { bodyOf, indexAt, section, sections } from '../studio/text.js';
import { lay, mark } from '../studio/rows.js';
import { signs } from '../studio/setting.js';
import { footnotes } from '../studio/sides.js';
import { pictureIn } from '../studio/picture.js';
import { citation, headingFor, match, rowsFrom, typed } from './find-source.js';
import { along } from './quoting.js';
import { readSource } from './sources.js';

const nn = (n) => String(n).padStart(2, '0'), url = (id) => '/api/manuscripts/' + encodeURIComponent(id) + '/citations';
const HAS = /@[\p{L}\p{N}_{]/u, MOST = 60;

// room: { id, A, api, root, view(), style(), setStyle(id), say(text), announce(words), openBook(workId), onPrinted() }
export function makeCiting(room) {
  const api = {}; let rows = [], known = null, styles = [], printed = { works: [], missing: [] }, dead = false, last = new Set();
  const sources = () => known ||= room.api('GET', '/api/sources').then((list) => { rows = rowsFrom(list, room.A.works || []); return rows; }).catch((e) => { known = null; throw e; });
  const again = () => { known = null; return sources().then(() => ask(0)); };

  // ---- how each one is printed ----
  const set = StateEffect.define(), all = StateField.define({
    create: () => [],
    update(value, tr) {
      for (const e of tr.effects) if (e.is(set)) return e.value;
      if (!tr.docChanged) return value;
      return value.flatMap((c) => { const from = tr.changes.mapPos(c.from, 1), to = tr.changes.mapPos(c.to, -1); if (to <= from) return []; if (from === c.from && to === c.to) return [c]; const raw = tr.newDoc.sliceString(from, to); if (raw === c.raw) return [{ ...c, from, to }];
        // While you change a page number its note stays in the margin, until it is known how it prints now.
        return c.note && /^\[[^[\]\n]*@[^[\]\n]*\]$/.test(raw) ? [{ ...c, from, to, raw, stale: true }] : []; });
    },
  });
  class Printed extends WidgetType {
    constructor(c, no, and = '') { super(); this.c = c; this.no = no; this.and = and; this.print = [c.html, no, and, c.missing, c.from].join(); }
    eq(o) { return o.print === this.print; }
    toDOM() {
      const { c, no, and } = this, s = h('span', { 'data-at': c.from, class: 'ed-cite' + (c.note ? ' as-note' : '') + (c.missing ? ' missing' : '') + and, role: 'button', 'aria-label': 'Citation: ' + c.plain });
      if (c.note) s.append(h('span', { class: 'cite-no' }, String(no))); else { s.innerHTML = c.html; lastOf(s); } return s;
    }
    ignoreEvent() { return false; }
  }
  const open = (state, c) => state.selection.ranges.some((r) => r.from < c.to && r.to > c.from) && state.selection.main.empty;
  // The words of a citation before its last one may part; the last is held to the number or the stop after it.
  function lastOf(el) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node, last = null; while ((node = walk.nextNode())) if (node.data.trim()) last = node; if (!last) return el;
    const r = document.createRange(), early = h('span', { class: 'cite-early' }); r.setStart(el, 0); r.setEnd(last, last.data.search(/\S+\s*$/)); early.append(r.extractContents()); if (early.textContent) el.prepend(early); return el;
  }
  // The space before a number is not shown.
  const gapOf = (state, c) => (c.note && !c.name && state.sliceDoc(c.from - 1, c.from) === ' ' ? 1 : 0);
  // A citation in the line stands where it was written. A note's number stands after the point or comma that follows, with
  // no space before it, as a printer sets it; the text keeps both. Two numbers in a row have a comma between them.
  function drawn(state) {
    const deco = [], whole = []; let number = -1;
    for (const c of state.field(all)) {
      if (open(state, c)) continue; if (!c.note) { const d = Decoration.replace({ widget: new Printed(c) }).range(c.from, c.to); deco.push(d); whole.push(d); continue; }
      const no = footnotes(state, section(state, indexAt(state, c.from)), api.printed).cites.get(c.from) || c.no, gap = gapOf(state, c), mark = /^<!-- ax-quote [^\n]*?-->/.exec(state.sliceDoc(c.to, c.to + 600))?.[0].length || 0, after = mark + (/^[.,;:!?”’)]+/.exec(state.sliceDoc(c.to + mark, c.to + mark + 4))?.[0].length || 0);
      const d = Decoration.replace(c.name ? { widget: new Named(c.name) } : {}).range(c.from - gap, c.to); deco.push(d, Decoration.widget({ widget: new Printed(c, no, (!c.name && (c.from - gap === number || /\[\^[^\]\s]+\]$/.test(state.sliceDoc(Math.max(0, c.from - gap - 40), c.from - gap))) ? ' and' : '') + (/^\[\^[^\]\s]+\](?!:)/.test(state.sliceDoc(c.to + after, c.to + after + 40)) ? ' then' : '')) }).range(c.to + after)); whole.push(d); number = c.to + after;
    }
    return { deco: Decoration.set(deco, true), whole: Decoration.set(whole, true) };
  }
  class Named extends WidgetType { constructor(n) { super(); this.n = n; } eq(o) { return o.n === this.n; } toDOM() { return lastOf(h('span', null, this.n)); } }
  const inText = StateField.define({
    create: drawn, update: (value, tr) => (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(set)) ? drawn(tr.state) : value),
    provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), EditorView.atomicRanges.of((v) => v.state.field(f).whole)],
  });

  // ---- the works, at the end ----
  class Works extends WidgetType {
    constructor() { super(); this.works = printed.works; this.style = room.style(); this.styles = styles; this.missing = printed.missing.join(); }
    eq(o) { return o.style === this.style && o.styles === this.styles && o.missing === this.missing && o.works.length === this.works.length && this.works.every((w, i) => w.html === o.works[i].html); }
    toDOM() {
      const list = h('div', { class: 'works-list' + (/note|mla|chicago|apa|author-date/.test(this.style) ? '' : ' plain') }, this.works.map((w) => h('p', { class: 'work', 'data-id': w.id, html: whole(w.html) })));
      const name = styles.length ? pick('Style', styles.map((s) => [s.id, nameOfStyle(s)]), this.style, restyle) : null;
      return h('section', { class: 'works even', 'aria-label': headingFor(this.style) }, h('div', { class: 'works-head' }, h('h2', null, headingFor(this.style)), name), list,
        printed.missing.length ? h('p', { class: 'works-missing' }, 'Not among your sources: ', printed.missing.map((k) => '@' + k).join(', ')) : null);
    }
    get estimatedHeight() { return 160 + this.works.length * 60; }
    ignoreEvent() { return true; }
  }
  const shown = StateEffect.define(), works = StateField.define({
    create: () => Decoration.none,
    update(value, tr) { if (tr.effects.some((e) => e.is(shown))) return printed.works.length || printed.missing.length ? Decoration.set([Decoration.widget({ widget: new Works(), block: true, side: 1 }).range(tr.newDoc.length)]) : Decoration.none; return tr.docChanged ? value.map(tr.changes) : value; },
    provide: (f) => EditorView.decorations.from(f),
  });

  // ---- asking how they print ----
  let timer = 0, asked = 0;
  function ask(wait = 140) { clearTimeout(timer); timer = setTimeout(print, wait); }
  async function print() {
    const view = room.view(); if (dead || !view) return; const state = view.state, texts = {}, begins = {}, now = new Set(), turn = ++asked;
    for (const s of sections(state)) { if (s.kind !== 'chapter') continue; const text = bodyOf(state, s), key = nn(s.n); if (HAS.test(text)) now.add(key); if (now.has(key) || last.has(key)) { texts[key] = text; begins[key] = s.body; } }
    if (!now.size && !last.size) { if (printed.works.length || printed.missing.length) finish(view, [], { works: [], missing: [] }); return; }
    let r; try { r = await room.api('POST', url(room.id), { texts, style: room.style() }); } catch (e) { if (dead || turn !== asked) return; const v = room.view(), old = v.state.field(all); if (old.some((c) => c.stale)) v.dispatch({ effects: set.of(old.filter((c) => !c.stale)) }); room.trouble?.(e); return; }
    if (dead || turn !== asked) return; if (view.state.doc !== state.doc) return ask(60);
    const out = []; for (const [key, list] of Object.entries(r.chapters || {})) for (const c of list) {
      const from = begins[key] + c.from, to = begins[key] + c.to, note = c.note != null, alone = note && c.noteNumber == null;
      out.push({ from, to, raw: state.sliceDoc(from, to), html: whole(note ? c.noteHtml : c.html || esc(c.text)), plain: c.note || c.text, note: note && !alone, alone, no: note && !alone ? c.noteNumber : 0, name: note && /^\D/.test(c.text) ? c.text.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/, '') : '', missing: !!c.missing });
    }
    last = now; finish(view, out.sort((a, b) => a.from - b.from), r);
  }
  // A year before Christ is one thing: its two letters never go to the next line alone.
  const whole = (html) => String(html).replace(/\b\d+ BC\b(?![^<]*>)/g, '<span class="cite-year">$&</span>');
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  function finish(view, list, r) { printed = { works: r.works || [], missing: r.missing || [] }; view.dispatch({ effects: [set.of(list), shown.of(null)] }); room.onPrinted?.(); }
  function restyle(id) { room.setStyle(id); ask(0); }
  const watch = EditorView.updateListener.of((u) => { if (u.docChanged) ask(); });

  // ---- what is offered while you type ----
  let list = [], on = 0, at = null, stood = false, above = false, shut = null, sample = 0, drew = ''; const TRY = new Map();
  const box = h('div', { class: 'cite-offer even', hidden: true, onpointerdown: (e) => { if (!e.target.closest('button')) e.preventDefault(); } }), options = h('div', { class: 'cite-rows', role: 'listbox', id: 'cite-rows', 'aria-label': 'Sources' }), foot = h('div', { class: 'cite-foot' }), print1 = h('div', { class: 'cite-print' }), acts = h('div', { class: 'cite-acts' }); foot.append(print1, acts); box.append(options, foot); room.root.append(box);
  // The words being typed, or the citation the caret stands in. Headings never take citations.
  const inBody = (state, pos) => { const s = section(state, indexAt(state, pos)); return !!s && s.kind === 'chapter' && pos > s.head; };
  function look(state) {
    const r = state.selection.main; if (!r.empty || !inBody(state, r.head)) return null; const line = state.doc.lineAt(r.head), pic = pictureIn(line.text), text = pic ? pic.caption : line.text, start = line.from + (pic ? pic.a : 0), t = r.head >= start && typed(text.slice(0, r.head - start)); if (!t) return null;   // in a caption, only its own words
    const from = start + t.at, rest = text.slice(r.head - start), within = /^[^[\]\n]*\]/.exec(rest), before = text.slice(0, t.at), opened = before.lastIndexOf('[') > before.lastIndexOf(']') && within;
    const tail = opened ? /^[^\];]*/.exec(rest)[0] : ''; let { query, place } = t; if (tail && place == null) { const c = (query + tail).indexOf(','); if (c < 0) query += tail; else { place = (query + tail).slice(c + 1).trim(); query = (query + tail).slice(0, c).trim(); } } else if (tail) place = (place + tail).trim();
    return { from, to: r.head + tail.length, query, place, inside: !!opened, begun: !within && /\[-?$/.test(before), end: opened ? r.head + within[0].length : null };
  }
  const held = (view) => view.hasFocus || box.contains(document.activeElement) || acts.contains(document.activeElement);
  function offer(view) {
    if (dead) return; const now = held(view) ? look(view.state) : null; if (!now) { shut = null; return hide(); } if (shut === now.from) return hide();
    if (!rows.length) { sources().then(() => { if (rows.length) offer(room.view()); }, () => {}); return hide(true); }
    const used = new Map(); for (const w of printed.works) used.set(w.id, 20); const same = at && at.from === now.from && at.query === now.query; at = now; list = match(rows, now.query, used).slice(0, MOST);
    if (!list.length) return hide(true); if (!same) on = 0;
    // Nothing to choose, and the margin has the note: what can be done stands under it there.
    const c = only() && inside(view.state); if (c?.note && room.sides?.()?.under(c.from, acts)) { stood = true; box.hidden = true; point(); preview(); return; }
    leave(true); if (box.hidden) side(view); draw(view);
  }
  const only = () => at.inside && list.length === 1 && list[0].key === at.query;
  function leave(stay) { if (!stood) return; const here = stay && acts.contains(document.activeElement); stood = false; room.sides?.()?.under(null); foot.append(acts); if (here) room.view()?.focus(); }
  function draw(view) {
    lay(options, list.map((r) => h('div', { class: 'cite-row' + (r.key ? '' : ' shelf'), role: 'option', id: 'cite-' + (r.key || r.workId), 'aria-label': [surname(r.author), r.title, r.year].filter(Boolean).join(', '), 'aria-selected': 'false', onclick: (e) => { on = [...options.children].indexOf(e.currentTarget); take(room.view()); } }, h('span', { class: 'cite-who' }, surname(r.author)), h('span', { class: 'cite-what' }, r.title), h('span', { class: 'cite-when' }, r.year))));
    // Inside a citation there is nothing to choose: only how it prints.
    options.hidden = only(); if (box.hidden) box.style.visibility = 'hidden'; box.hidden = false; choose(on); place(view);   // seen once it is in its place
  }
  const surname = (a) => { const l = a.split(', ').filter(Boolean).map((x) => x.trim().split(/\s+/).at(-1)); return l.length > 2 ? l[0] + ' et\u00a0al.' : l.join(' and '); };
  function choose(i) {
    on = (i + list.length) % list.length; mark([...options.children].map((el) => ({ el })), on); options.children[on].scrollIntoView({ block: 'nearest' }); point(); preview();
  }
  // The writing keeps the focus and points at the row: only at one that is on the screen, or it would have no name yet.
  function point() {
    const d = room.view()?.contentDOM, el = !box.hidden && box.style.visibility !== 'hidden' && !options.hidden && options.children[on]; if (!d) return;
    if (!el) { d.removeAttribute('aria-activedescendant'); d.removeAttribute('aria-controls'); } else if (d.getAttribute('aria-activedescendant') !== el.id) { d.setAttribute('aria-controls', 'cite-rows'); d.setAttribute('aria-activedescendant', el.id); }
  }
  // How the one chosen will be printed, with its place.
  function preview() {
    const r = list[on], mark = r?.key && citation(r.key, at.place), key = room.style() + mark, can = [r?.key, r?.workId, r?.file, at.inside].join();
    // Only when it is another one: a button you are pressing, or have gone to, must stay.
    if (can !== drew) { drew = can; acts.replaceChildren(...((r?.workId || r?.file) && at.inside ? [h('button', { type: 'button', class: 'word', onclick: () => { const end = at?.end; hide(); read(r, end); } }, 'Read')] : []), ...(r?.key && at.inside ? [h('button', { type: 'button', class: 'word', onclick: () => { const k = r.id; hide(); room.mend(k); } }, 'Change')] : [])); }
    if (stood) return; if (!mark) { print1.replaceChildren(); foot.hidden = true; return; } foot.hidden = false; if (TRY.has(key)) { print1.innerHTML = TRY.get(key); return; }
    clearTimeout(sample); sample = setTimeout(async () => { try { const x = await room.api('POST', '/api/scholar/citations/render', { markdown: mark, style: room.style() }); TRY.set(key, x.citations[0].noteHtml || x.citations[0].html); if (!box.hidden && list[on] === r) { print1.innerHTML = TRY.get(key); place(room.view()); } } catch { /* the row says enough */ } }, 60);
  }
  // A paper that came with its source is put among your books when you first read it.
  let reading = 0;
  async function read(r, end) {
    const turn = ++reading, view = room.view(), doc = view?.state.doc, sel = view?.state.selection.main, was = document.activeElement;
    let work = r.workId, fetched = false;
    if (!work || (r.file && !room.A.works?.some((w) => w.id === work))) {
      fetched = true;
      try { work = r.workId = await readSource(room.api, r.id, room.arrived); } catch (e) { if (!dead && turn === reading) room.say('It could not be opened. ' + e.message); return; }
      if (dead || turn !== reading || !room.root.isConnected) return;
    }
    const v = room.view(), on = document.activeElement;
    const wrote = !!v && !!doc && (v.state.doc !== doc || v.state.selection.main.head !== sel.head || v.state.selection.main.anchor !== sel.anchor);
    const moved = !!on && on !== document.body && on !== was && !on.closest?.('.desk-beside');
    const typing = fetched && !!on && (on.isContentEditable || on.matches?.('input, textarea, select'));
    room.openBook(work, end, { focus: !wrote && !moved && !typing });
  }
  // Under the line, or over it near the foot of the page. It stays on the side it opened on.
  function side(view) { const c = view.coordsAtPos(at.from), r = room.root.getBoundingClientRect(), row = 44 * (room.scale?.() || 1); if (!c) return; const below = r.bottom - c.bottom - 60, over = c.top - r.top; above = below < 240 && over > below; options.style.maxHeight = `calc(var(--row-h) * ${Math.max(2, Math.min(6, Math.floor(((above ? over : below) - 76) / row)))})`; }
  function place(view) {
    view.requestMeasure({ key: box, read: () => ({ c: view.coordsAtPos(at?.from ?? 0), e: view.coordsAtPos(at?.end ?? at?.to ?? 0), r: room.root.getBoundingClientRect(), s: view.contentDOM.getBoundingClientRect() }), write: ({ c, e, r, s }) => {
      if (box.hidden) return; box.style.visibility = c && c.top > r.top - 4 && c.bottom < r.bottom - 40 ? '' : 'hidden'; if (!c) return; const left = Math.max(12, s.left - r.left - 7); box.style.left = left + 'px'; box.style.width = Math.min(s.width + 14, r.width - left - 12) + 'px';
      box.style.top = above ? 'auto' : Math.max(c.bottom, e?.bottom || 0) - r.top + 6 + 'px'; box.style.bottom = above ? r.bottom - c.top + 6 + 'px' : 'auto'; point();
    } });
  }
  function hide(keep) { leave(); if (!keep) at = null; if (box.hidden) return; box.hidden = true; point(); }
  // Puts the one chosen in. A book from the Library becomes a source by being cited.
  async function take(view) {
    const r = list[on], now = at; if (!r || !now) return; hide(); if (!inBody(view.state, now.from)) return; let key = r.key;
    if (!key && now.inside) view.dispatch({ selection: { anchor: now.end } }); // what you write on while it is fetched belongs behind the bracket
    const stood = view.state.selection.main.head;
    if (!key) { try { const { source } = await room.api('POST', '/api/works/' + encodeURIComponent(r.workId) + '/source'); key = source.id; known = null; sources().catch(() => {}); } catch (e) { return room.say('It could not be cited. ' + e.message); } if (dead || !inBody(room.view().state, now.from) || room.view().state.sliceDoc(now.from, now.from + 1) !== '@') return; }
    const insert = now.inside || now.begun ? `@${key}${now.place ? ', ' + now.place : ''}${now.inside ? '' : ']'}` : citation(key, now.place), end = now.inside ? now.end - now.to : 0;
    // While the book was being made a source you may have written on: then you stay where you write.
    const wrote = !r.key && room.view().state.selection.main.head !== stood;
    view.dispatch({ changes: { from: now.from, to: now.to, insert }, ...(wrote ? {} : { selection: { anchor: now.from + insert.length + end } }), userEvent: 'input.cite', scrollIntoView: true }); view.focus(); room.announce?.('Cited.'); ask(0);
  }
  const offering = () => !box.hidden && list.length;
  const inside = (state) => { const r = state.selection.main; return r.empty ? state.field(all).find((c) => c.from < r.head && r.head < c.to) : null; };
  const keys = Prec.highest(keymap.of([
    { key: 'ArrowDown', run: () => offering() ? (choose(on + 1), true) : false }, { key: 'ArrowUp', run: () => offering() ? (choose(on - 1), true) : false },
    { key: 'Enter', run: (v) => { if (offering()) { take(v); return true; } const c = inside(v.state); if (!c) return false; v.dispatch({ selection: { anchor: c.to } }); return true; } },
    { key: 'Tab', run: (v) => { if (stood) { acts.querySelector('button')?.focus(); return true; } if (!offering()) return false; const b = acts.querySelector('button'); if (at.inside && b) b.focus(); else take(v); return true; } },
    { key: 'Escape', run: (v) => { const c = inside(v.state); if (c) { v.dispatch({ selection: { anchor: c.to } }); return true; } if (!offering()) return false; shut = at.from; hide(true); return true; } },
    // Backspace after a citation opens it, so that its page can be changed.
    { key: 'Backspace', run: (v) => { const r = v.state.selection.main, c = r.empty && v.state.field(all).find((x) => x.to === r.head); if (!c || !c.raw.endsWith(']')) return false; v.dispatch({ selection: { anchor: c.to - 1 } }); return true; } },
  ]));
  acts.addEventListener('keydown', (e) => { if (e.key === 'Tab') along(e, acts, room.view()); else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); room.view().focus(); } });
  acts.addEventListener('focusout', () => setTimeout(() => { const v = room.view(); if (v && !dead) offer(v); }));   // gone on to somewhere else
  const press = EditorView.domEventHandlers({ mousedown(e, view) { const el = e.target.closest?.('.ed-cite'); if (!el || e.button) return false; const c = view.state.field(all).find((x) => x.from === Number(el.dataset.at)); if (!c) return false; e.preventDefault(); enter(c); return true; } });
  function enter(c) { const view = room.view(); view.dispatch({ selection: { anchor: c.raw.endsWith(']') ? c.to - 1 : c.to }, scrollIntoView: true }); view.focus(); }
  const offers = ViewPlugin.fromClass(class { update(u) { if (u.docChanged || u.selectionSet || u.focusChanged) queueMicrotask(() => { const v = room.view(); if (v) offer(v); }); else if (u.geometryChanged && !box.hidden) place(u.view); } });

  Object.assign(api, {
    extensions: [all, inText, signs.of((state) => state.field(all).filter((c) => !open(state, c)).map((c) => ({ from: c.from - gapOf(state, c), to: c.to, own: !c.note || !!c.name }))), works, keys, press, offers, watch], again, ask, enter,
    // The margins have been laid: the note may be there now, or no longer. While you are elsewhere nothing changes: a page too
    // busy to hear that you went and came back would never offer it again.
    seat() { const v = room.view(); if (v && !dead && held(v) && (stood || (!box.hidden && at?.inside && options.hidden))) offer(v); },
    learnStyles: () => room.api('GET', '/api/styles').then((l) => { if (JSON.stringify(l) === JSON.stringify(styles)) return; styles = l; const v = room.view(); if (v && !dead) v.dispatch({ effects: shown.of(null) }); room.onPrinted?.(); }).catch(() => {}), start() { api.learnStyles(); ask(0); },
    // Where a source is cited; and citing one where the caret is.
    uses: (key) => { const re = new RegExp('@\\{?' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_:-])', 'u'); return (room.view()?.state.field(all) || []).filter((c) => re.test(c.raw)); },
    put(key) { const v = room.view(), at = v.state.selection.main.to, s = section(v.state, indexAt(v.state, at)); if (!s || s.kind !== 'chapter' || s.body <= s.head) return; const pos = Math.max(at, s.body), gap = pos > s.body && /[^\s[(]/.test(v.state.sliceDoc(pos - 1, pos)) ? ' ' : '', insert = gap + citation(key); v.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, userEvent: 'input.cite', scrollIntoView: true }); v.focus(); ask(0); },
    // What prints as a note, for the margin; what a citation inside a footnote prints as.
    all: (state) => state.field(all, false) || null, notes: (state) => (state.field(all, false) || []).filter((c) => c.note), at: (pos) => room.view().state.field(all).find((c) => c.from === pos) || null,
    destroy() { dead = true; clearTimeout(timer); clearTimeout(sample); box.remove(); },
  });
  api.printed = { all: api.all, notes: api.notes };
  const live = (get) => ({ get, enumerable: true });
  return Object.defineProperties(api, { works: live(() => printed.works), missing: live(() => printed.missing), styles: live(() => styles), open: live(() => stood || !box.hidden) });
}
const NAMES = { 'chicago-note-bibliography': 'Chicago, notes', 'chicago-author-date': 'Chicago, author and date', mla: 'MLA', apa: 'APA' };
export const nameOfStyle = (s) => NAMES[s.id] || s.name;
