// What stands beside the manuscript: your notes to self and your footnotes on the right, written where they stand; what
// agents said on the left. Both are in the text itself (<!-- … -->, [^1]), so they move, undo and are kept with it.
import { longDate } from '../js/mind/dates.js';
import { signedNote, wordText } from './word-note.js';
import { h } from '../reader/set.js';
import { pattern } from '../reader/book.js';
import { layoutMargins, move } from '../reader/margin.js';
import { undo, redo } from '../vendor/codemirror/commands.js';
import { bodyOf, indexAt, places, section, sectionOf } from './text.js';
import { directionOf, languageOf, speak } from '../js/script.js';
import { directionAt, lines, pieces } from './setting.js';
import { agentName } from '../js/archive.js';
import { opened } from './caret.js';

const REF = /\[\^([^\]\s]+)\]/g, DEF = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
// The footnotes of one chapter: { no: id -> number in order of reading, cites: position -> number, defs: id -> { from, to, text } }.
// Citations that print as notes are counted with them. Kept until the text changes, or how the citations print.
const known = new WeakMap();
export function footnotes(state, s, printed) {
  const key = printed?.all?.(state) || state.doc; let all = known.get(key); if (!all) known.set(key, all = new Map()); if (all.has(s.n)) return all.get(s.n);
  const no = new Map(), cites = new Map(), defs = new Map(), notes = (printed?.notes?.(state) || []).filter((c) => c.from >= s.body && c.to <= s.end); let count = 0, next = 0;
  const upTo = (pos) => { while (next < notes.length && notes[next].from < pos) cites.set(notes[next++].from, ++count); }; const text = state.doc.sliceString(s.body, s.end, '\n'); let at = s.body;
  if (text.includes('[^')) for (const line of text.split('\n')) { const d = DEF.exec(line); if (d) { if (!defs.has(d[1])) defs.set(d[1], { from: at, to: at + line.length, start: at + line.length - d[2].length, text: d[2] }); } else if (line.includes('[^')) for (const m of line.matchAll(REF)) if (!no.has(m[1])) { upTo(at + m.index); no.set(m[1], ++count); } at += line.length + 1; }
  upTo(Infinity); const out = { no, cites, defs }; all.set(s.n, out); return out;
}
export const numberOf = (id, pos, state, printed) => { const s = section(state, indexAt(state, pos)); return s && footnotes(state, s, printed).no.get(id); };
// What parts one more footnote from the end of its chapter.
export function gapBefore(doc, body, end) {
  if (end === body) return ''; const last = doc.lineAt(end), before = last.number > 1 ? doc.line(last.number - 1) : null;
  return last.text.trim() ? (DEF.test(last.text) ? '\n' : '\n\n') : last.text ? '\n' : before.from < body || !before.text.trim() || DEF.test(before.text) ? '' : '\n';
}
const oneLine = (t) => t.replace(/\s*\n\s*/g, ' ').replace(/\u00A0/g, ' ');

// printed(pos) -> { no, html, missing } for a citation that begins there and prints as a note, or in a note; press(pos) goes into it.
// o: { view, page, narrow(), printed, press, dock, remarks() -> [{ id, agent, n, quote, el }], furniture(P), title(), seen() before one of them takes the keyboard, placed() when they have been laid }
// The text runs under what a theme draws around the page. What it draws at a note goes into page.layer, which runs with
// the text: page.onNotes is called whenever page.notes() have moved.
export function makeSides(o) {
  const { view } = o, SVG = 'http://www.w3.org/2000/svg';
  const left = h('div', { class: 'margin left' }), col = h('div', { class: 'column', 'aria-hidden': 'true' }), right = h('div', { class: 'margin right' }), tethers = document.createElementNS(SVG, 'svg'); tethers.setAttribute('class', 'tethers'); tethers.setAttribute('aria-hidden', 'true');
  const layer = h('div', { class: 'note-layer', 'aria-hidden': 'true' }), body = h('div', { class: 'reading-body desk-sides' }, layer, tethers, left, col, right), furniture = h('div', { class: 'furniture', 'aria-hidden': 'true' }); o.page.prepend(furniture); view.scrollDOM.append(body); let openings = null; import('./openings.js').then((m) => { if (dead) return; openings = m.makeOpenings(o); view.scrollDOM.append(openings.layer); openings.place(); }).catch(() => { /* then the names stand by themselves */ });
  const P = { view, page: o.page, furniture, body, col, left, right, tethers, items: { left: [], right: [] }, progress: 0, title: '' };
  let mine = [], said = [], frame = 0, dead = false;
  const at = (it) => ({ nodeType: 1, isConnected: true, closest: () => null, matches: () => false, getClientRects() { const r = view.coordsAtPos(Math.min(it.from, view.state.doc.length), 1); return r ? [new DOMRect(r.left, steady(it, r.top), 1, r.bottom - r.top)] : []; } });
  // A citation stands a hair higher as you wrote it than as its number: its note does not move for that.
  const steady = (it, top) => { if (it.what !== 'cite') return top; const from = body.getBoundingClientRect().top; if (!(Math.abs(it.high - (top - from)) <= 2)) it.high = top - from; return from + it.high; };

  // ---- yours ----
  // The citations between two places, in brackets or with the name in your sentence: @key, @key [42].
  const citedIn = (from, to) => (o.printed?.all?.(view.state) || []).filter((c) => c.from >= from && c.to <= to);
  function collect() {
    const st = view.state, out = [], seen = new Set();
    for (const { from, to } of view.visibleRanges) for (const x of lines(st, from, to)) {
      if (x.hidden || x.e || x.kind === 'blank' || !/<!--|\[\^|@/.test(x.line.text)) continue;
      for (const c of citedIn(x.line.from, x.line.to)) { const key = 'c' + c.from; if (!c.note || seen.has(key)) continue; seen.add(key); const s = section(st, indexAt(st, c.from)); out.push({ kind: 'cite', key, from: c.from, to: c.to, text: c.html, no: footnotes(st, s, o.printed).cites.get(c.from), missing: c.missing }); }
      for (const p of pieces(x.line.text, x.line.from)) {
        if (p.kind === 'note') {
          if (p.text.startsWith('ax-')) continue;
          const signed = signedNote(p.text, x.line.text.slice(p.to - x.line.from));
          out.push({ kind: 'note', key: 'n' + p.from, from: p.from, to: p.to, text: signed?.text ?? p.text, signed });
        }
        else if (p.kind === 'ref') { const s = section(st, indexAt(st, p.from)), key = 'f' + s.n + ':' + p.id, f = footnotes(st, s, o.printed), d = f.defs.get(p.id); if (!seen.has(key)) { seen.add(key); out.push({ kind: 'foot', key, id: p.id, n: s.n, no: f.no.get(p.id), from: p.from, to: p.to, text: d?.text ?? '', def: d, prints: prints(d) }); } }
      }
    }
    return out;
  }
  // What the citations in a footnote print as: it comes later than the words, and another style changes it alone.
  const prints = (d) => d?.text.includes('@') ? citedIn(d.start, d.to).map((c) => c.html).join('\n') : '';
  // Whether it is still in the text: an undo, or a change from elsewhere, can take it out while you are in it.
  const stands = (it) => { const t = view.state.doc.sliceString(it.from, it.to); return it.what === 'note' ? /^<!--[\s\S]*-->$/.test(t) : t === `[^${it.id}]`; };
  // It runs the way of its own words, and an empty one the way of the paragraph it belongs to.
  const runs = (it) => { it.el.dir = directionOf(it.what === 'cite' ? it.words.textContent || '' : it.text) || directionAt(view.state, Math.min(it.from, view.state.doc.length)); speak(it.el, languageOf(it.what === 'cite' ? it.words.textContent : it.text)); };
  function make(x) {
    if (x.kind === 'cite') { const words = h('div', { class: 'nt' }), el = h('div', { class: 'fnote cited', role: 'button', onclick: (e) => { if (!e.target.closest('.cite-acts')) o.press?.(it.from); } }, h('span', { class: 'fnmark', 'aria-hidden': 'true' }), words), it = { ...x, el, words, block: x.key, kind: 'book', what: 'cite', order: 1 }; it.anchor = at(it); show(it, true); return it; }
    const words = h('div', { class: 'nt', contenteditable: 'plaintext-only', role: 'textbox', spellcheck: 'true', 'aria-label': x.kind === 'note' ? 'Note to self' : 'Footnote' });
    const el = x.kind === 'note' ? h('div', { class: 'note mk-you k-note' }, words) : h('div', { class: 'fnote' }, h('span', { class: 'fnmark', 'aria-hidden': 'true' }), words);
    if (x.signed) {
      el.classList.add('word-note');
      const by = [x.signed.author, x.signed.date && longDate(x.signed.date)].filter(Boolean).join(', ');
      words.setAttribute('aria-label', by ? 'Comment by ' + by : 'Comment');
      if (by) el.append(h('small', { class: 'word-signed' }, by));
      if (x.signed.parent != null) el.classList.add('word-reply');
    }
    const it = { ...x, el, words, block: x.key, anchor: null, kind: x.kind === 'note' ? 'yours' : 'book', what: x.kind, order: 1 }; it.anchor = at(it);
    words.addEventListener('input', () => write(it));
    words.addEventListener('focus', () => { it.open = true; show(it); mark(it, true); soon(); });
    words.addEventListener('blur', () => { it.open = false; mark(it, false); if (!dead) { if (!it.text.trim() && !it.gone && !it.signed) remove(it); show(it); soon(); } });
    const step = (again) => { (again ? redo : undo)(view); it.gone = !stands(it); place(); if (it.gone) view.focus(); else show(it, true); };
    // The browser would undo in a note you have left, out of sight, or against the text. There is one history, the manuscript's.
    words.addEventListener('beforeinput', (e) => { if (!/^history/.test(e.inputType)) return; e.preventDefault(); if (document.activeElement === words) step(e.inputType === 'historyRedo'); });
    words.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); view.dispatch({ selection: { anchor: Math.min(it.to, view.state.doc.length) } }); view.focus(); }
      else if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) { e.preventDefault(); e.stopPropagation(); step(e.key.toLowerCase() === 'y' || e.shiftKey); }
    });
    show(it, true); return it;
  }
  // Set as it will print, and as it is written while you write it. A citation inside your sentence gives up its full stop.
  const inside = (c, after) => c.alone && /^(?:[.,;:!?\])”’"']|[ \t]+\p{Ll})/u.test(after) ? c.html.replace(/\.((?:<\/[^>]+>)*)$/, '$1') : c.html;
  const wrapSide = (kind, kids) => kind === 'both' ? h('strong', null, h('em', null, ...kids)) : kind === 'sc' ? h('span', { class: 'sc' }, ...kids) : h({ em: 'em', strong: 'strong', u: 'u', mark: 'mark', strike: 's' }[kind], null, ...kids);
  function renderSide(text, cites, base, open) {
    const out = [], localCites = cites.filter((x) => x.from >= base && x.to <= base + text.length).map((x) => ({ kind: 'cite', from: x.from - base, to: x.to - base, c: x.c }));
    const signs = [...pieces(text, 0, [], { open }).filter((p) => p.kind !== 'cite'), ...localCites].sort((a, b) => a.from - b.from || b.to - a.to);
    let i = 0;
    for (const p of signs) {
      if (p.from < i) continue;
      if (p.kind === 'esc') { out.push(text.slice(i, p.from), text.slice(p.from + 1, p.to)); i = p.to; continue; }
      if (p.kind === 'cite') { const s = h('span'); s.innerHTML = inside(p.c, text.slice(p.to)); out.push(text.slice(i, p.from), s); i = p.to; continue; }
      if (!p.a && !p.b) continue;
      out.push(text.slice(i, p.from));
      const inner = renderSide(text.slice(p.from + p.a, p.to - p.b), cites, base + p.from + p.a, false);
      if (p.kind === 'link') out.push(...inner); else out.push(wrapSide(p.kind, inner));
      i = p.to;
    }
    if (i < text.length) out.push(text.slice(i));
    return out;
  }
  function show(it, force) {
    runs(it);
    if (it.what === 'cite') { it.words.innerHTML = it.text; runs(it); it.el.firstChild.textContent = it.no + ' '; it.el.classList.toggle('missing', !!it.missing); return; }
    if (it.signed) { if (it.words.textContent !== it.text) it.words.textContent = it.text; return; }
    const now = document.activeElement === it.words; if (now && !force) { if (it.words.textContent !== it.text) it.words.textContent = it.text; return; }
    if (now) { it.words.textContent = it.text; getSelection().selectAllChildren(it.words); getSelection().collapseToEnd(); return; }
    const cites = it.def ? citedIn(it.def.start, it.def.to).map((c) => ({ from: c.from - it.def.start, to: c.to - it.def.start, c })) : [];
    it.words.replaceChildren(...renderSide(it.text, cites, 0, true));
    if (it.what === 'foot') it.el.firstChild.textContent = (it.no ?? '') + ' ';
  }
  function write(it) {
    const typed = it.signed ? it.words.textContent : oneLine(it.words.textContent), text = !it.signed && it.what === 'note' ? typed.replaceAll('-->', '→') : typed, st = view.state; if (typed !== it.words.textContent) { it.words.textContent = text; getSelection().selectAllChildren(it.words); getSelection().collapseToEnd(); }
    const at = it.from, here = stands(it);   // one that is gone is put in again, and nothing else is written over
    if (it.what === 'note') { const insert = '<!-- ' + (it.signed ? it.signed.prefix + wordText(text) : text) + ' -->'; it.text = text; view.dispatch({ changes: { from: at, to: here ? it.to : at, insert }, userEvent: 'input.note' }); it.from = at; it.to = at + insert.length; runs(it); it.key = 'n' + at; return; }
    const s = sectionOf(st, 'chapter', it.n), d = s && footnotes(st, s, o.printed).defs.get(it.id), ref = `[^${it.id}]`; it.text = text; if (!s) return;
    view.dispatch({ changes: [...(here ? [] : [{ from: at, insert: ref }]), d ? { from: d.start, to: d.to, insert: text } : { from: s.end, insert: defLine(st, s, it.id, text) }], userEvent: 'input.note' }); if (!here) { it.from = at; it.to = at + ref.length; } runs(it);
  }
  // Footnotes are kept together at the end of their chapter, one to a line.
  const defLine = (st, s, id, text) => gapBefore(st.doc, s.body, s.end) + '[^' + id + ']: ' + text;
  function remove(it) {
    const there = stands(it); it.gone = true; if (!there) return; const st = view.state, changes = [{ from: it.from, to: it.to }];
    if (it.what === 'note') { const s = section(st, indexAt(st, it.from)); if (it.from === s?.body && /^\n\n\[\^/.test(st.doc.sliceString(it.to, it.to + 4))) changes[0].to += 2; }   // the line made for it above a footnote
    if (it.what === 'foot') { const s = sectionOf(st, 'chapter', it.n), d = s && footnotes(st, s, o.printed).defs.get(it.id); if (d) changes.push({ from: Math.max(s.body, d.from - 1), to: d.to }); }
    view.dispatch({ changes, userEvent: 'delete.note' });
  }
  const mark = (it, yes) => { const e = [...view.contentDOM.querySelectorAll('.ed-mark, .ed-ref')].find((x) => view.posAtDOM(x) === it.from); e?.classList.toggle('lit', yes); };

  // ---- laying it out ----
  function place({ deferOpenings = false } = {}) {
    cancelAnimationFrame(frame); frame = 0; if (dead) return; const st = view.state, narrow = o.narrow(), want = collect(), old = new Map(), kept = new Set(), next = [];
    for (const it of mine) if (!old.has(it.key)) old.set(it.key, it);
    for (const x of want) { const it = old.get(x.key); if (it && it.signed?.prefix === x.signed?.prefix && it.signed?.parent === x.signed?.parent) { old.delete(x.key); kept.add(it); const changed = it.text !== x.text || it.no !== x.no || it.prints !== x.prints; Object.assign(it, { from: x.from, to: x.to, text: x.text, no: x.no, def: x.def, prints: x.prints }); if (changed && document.activeElement !== it.words) show(it); next.push(it); } else { const made = make(x); right.append(made.el); next.push(made); } }
    for (const it of mine) { if (kept.has(it)) continue; if (it.el.contains(document.activeElement) && !it.gone) next.push(it); else it.el.remove(); }
    mine = next; body.style.height = view.contentDOM.offsetHeight + 'px'; openings?.place({ defer: deferOpenings });
    // The dock displays one item. Keep a comment and its replies together
    // while the keyboard moves between them, then restore their margin places.
    const roots = new Map(), active = new Set();
    if (narrow) {
      const chain = new Map();
      let end;
      for (const it of mine) {
        if (!it.signed) continue;
        if (it.from !== end) chain.clear();
        const root = chain.get(it.signed.parent) || it;
        chain.set(it.signed.key, root);
        roots.set(it, root);
        if (it.open) active.add(root);
        end = it.to + it.signed.endLength;
      }
    }
    for (const it of mine) {
      const root = roots.get(it);
      const host = active.has(root) ? (root === it ? o.dock : root.el) : narrow && it.open && it.what !== 'cite' ? o.dock : right;
      if (it.el.parentNode !== host) { move(host, it.el); it.el.style.top = ''; it.el.hidden = false; }
    }
    const all = [...new Set([...P.items.left, ...said])], open = all.find((it) => talk(it) && it.el.isConnected); if (!narrow || open || all.some((it) => lost(it) && named(it) === told) || !all.some((it) => named(it) === told) || [...o.dock.children].some((e) => !under.has(e) && e !== what())) told = null;
    for (const it of all) { const docked = narrow && (talk(it) || (told && named(it) === told)); if (it.el && (said.includes(it) && !talk(it) || (it.el.isConnected && (talk(it) || named(it)))) && docked !== (it.el.parentNode === o.dock)) { move(docked ? o.dock : left, it.el); it.el.style.top = ''; it.el.hidden = false; } if (it.show && narrow && it.open !== docked) it.show(docked, false); } const foot = [...o.dock.children], fresh = foot.filter((e) => !came.includes(e)), on = document.activeElement, none = on === document.body || foot.some((e) => e.hidden && e.contains(on)), here = foot.find((e) => !e.hidden && e.contains(on)) || (none && foot.find((e) => !e.hidden && came.includes(e) && e.matches('.note, .fnote, .dlg, .thr-asking'))) || null, asked = fresh.includes(here) && here.matches('.note, .fnote, .dlg, .thr-asking') ? null : fresh.findLast((e) => e.matches('.note, .fnote, .dlg, .thr-asking')); came = [...came.filter((e) => foot.includes(e)), ...fresh]; const top = asked || here || what() || came.at(-1); if (open?.el.parentNode === o.dock && open.el !== top && top.matches('.sug')) queueMicrotask(() => { if (!dead && open.el.hidden) o.letGo?.(); }); for (const e of foot) e.hidden = e !== top; o.dock.hidden = !foot.length;   // one thing at a time: what you have just opened, what you are in (also while the keyboard is on its way there), or the newest; a question you left for an edit is closed, and its words are kept. An edit that has only just been drawn is not something you have opened, also with the keyboard on it
    const v = view.viewport; for (const it of said) { if (it.find) it.rise = it.open ? (it.up ||= P.rise(it.el, () => [], FADE)) : undefined; const s = sectionOf(st, 'chapter', it.n), show = !!s && !lost(it) && it.from >= v.from && it.from <= v.to; if (show && !it.el.isConnected) left.append(it.el); else if (!show && it.el.parentNode === left && !talk(it)) it.el.remove(); it.on = show || talk(it); it.anchor = at(it); }
    const others = P.items.left.filter((it) => !said.includes(it) && it.el?.isConnected); for (const it of others) { it.from ??= P.asked ?? st.selection.main.head; it.anchor = at(it); } P.items.left = [...others, ...said.filter((it) => it.on)]; P.items.right = mine.filter((it) => it.el.parentNode === right);
    spot(narrow); if (open) talked = named(open) || true; else if (talked) { const b = spots.get(talked); talked = null; if (document.activeElement === document.body) (b && b === spots.get(pressed) ? b : view).focus({ preventScroll: true }); pressed = null; }   // it is closed: you are back where you opened it, its mark or your words
    if (narrow) tethers.replaceChildren(); else { lay(); body.style.minHeight = ''; } makeRoom(narrow); seat(); P.onNotes?.();
    light(); P.title = o.title?.() || ''; const sc = view.scrollDOM; P.progress = sc.scrollTop / Math.max(1, sc.scrollHeight - sc.clientHeight); o.placed?.();
  }
  // The words of the remark you have open are lit, as far as they are on the screen.
  function light() {
    const it = said.find((x) => x.find && x.on && (x.open || named(x) === told) && x.to > x.from), v = view.viewport; if (!globalThis.CSS?.highlights) return;
    if (!it || it.from >= v.to || it.to <= v.from) { if (lit) CSS.highlights.delete('remark'); lit = false; return; }
    const r = document.createRange(), a = view.domAtPos(Math.max(it.from, v.from)), b = view.domAtPos(Math.min(it.to, v.to)); r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset);
    o.page.dataset.lit = it.agent; CSS.highlights.set('remark', new Highlight(r)); lit = true;
  }
  let lit = false;
  // What can be done with the citation you stand in hangs under its note. The notes below make room for it; nothing else moves.
  let held = null; const cited = (from) => (from == null || o.narrow() ? null : mine.find((it) => it.what === 'cite' && it.from === from && it.el.parentNode === right && !it.el.hidden));
  const seen = (it) => it.el.checkVisibility({ visibilityProperty: true }), inSight = (it) => { const r = it.el.getBoundingClientRect(), b = o.page.getBoundingClientRect(), t = seen(it) && r.top >= b.top && r.bottom + 48 * (it.el.currentCSSZoom || 1) <= b.bottom && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && o.page.contains(t); };
  // Whether it hangs there now: hang(null) takes it away again.
  function hang(from, acts) {
    const it = cited(from), was = held?.it; if (it && it === was && inSight(it)) return true; const next = it && it !== was && inSight(it) ? it : null; if (!next && !was) return false;
    if (was) { was.open = false; was.el.classList.remove('stood'); was.el.setAttribute('role', 'button'); } held = next && { it: next, acts };
    if (next) { next.open = true; next.el.classList.add('stood'); next.el.append(acts); } soon(); return !!next;
  }
  function makeRoom(narrow) {
    if (held && !mine.includes(held.it)) held = null; const notes = P.items.right.filter((it) => it._shown).sort((a, b) => a._top - b._top), first = held && !narrow ? notes.indexOf(held.it) : -1, z = held?.it.el.currentCSSZoom || 1; let floor = -Infinity, moved = false;
    if (first >= 0) { const { it, acts } = held, w = it.words; it.el.setAttribute('role', 'group'); acts.style.insetInlineStart = (it.el.dir === 'rtl' ? it.el.clientWidth - w.offsetLeft - w.offsetWidth : w.offsetLeft) + 'px'; floor = it._top + it._h + acts.getBoundingClientRect().height + 14 * z; }
    for (const it of [...mine.filter((x) => !notes.includes(x)), ...notes]) { const by = first >= 0 && notes.indexOf(it) > first ? Math.max(0, floor - it._top) : 0; if (by) { it._top += by; floor = it._top + it._h + 14 * z; moved = true; } it.el.style.translate = by ? `0 ${by / z}px` : ''; }
    if (moved) P._drawn?.();
  }
  // In a window too narrow for margins a mark stands beside the words an agent spoke about. Pressed, what it said stands at the foot.
  const spots = new Map(), marks = h('div', { class: 'said-spots' }), named = (it) => it.id || it.summons || null; body.append(marks); let told = null, talked = null, pressed = null, under = new Set(), came = [], seated = null, size = '', stood = 0; // talked: the conversation that stands open; under: what stood at the foot before; came: what stands there, in the order it came; stood: where the foot began
  function tell(id) { if (id) { const here = document.activeElement; if (talked) o.letGo?.(); o.clear?.(); if (here?.matches('.said-spot')) here.focus({ preventScroll: true }); under = new Set(o.dock.children); } told = id; place(); }
  // The foot begins between two lines of the page, and the words it is about stand above it: when it opens, when it grows with an answer, and in a window of another size.
  const grown = new ResizeObserver(() => { if (!dead) seat(); });
  function seat() {
    const el = [...o.dock.children].find((e) => !e.hidden) || null, now = el ? [el.offsetHeight, o.page.clientWidth, o.page.clientHeight, view.defaultLineHeight, col.clientWidth].join() : ''; if (el === seated && now === size) return;
    const same = el === seated, css = o.dock.style, read = o.dock.scrollTop, line = view.defaultLineHeight, edge = () => o.dock.getBoundingClientRect().top; if (!same) { grown.disconnect(); if (el) grown.observe(el); } seated = el; size = now; css.paddingTop = css.maxHeight = ''; if (!el) return;
    const row = (pos) => { const r = pos != null && view.coordsAtPos(pos, 1), mid = r && (r.top + r.bottom) / 2; return r && { top: Math.min(r.top, mid - line / 2), bottom: Math.max(r.bottom, mid + line / 2) }; };
    const about = row([...mine, ...P.items.left, ...said].find((it) => it.el === el)?.from); if (about && about.bottom > edge() && (!same || about.bottom <= stood + 1)) view.scrollDOM.scrollTop += about.bottom - edge() + line;   // if you have gone on from there, the page stays where you are
    const at = col.getBoundingClientRect(), y = edge(), cut = [at.left + 1, at.right - 1].map((x) => row(view.posAtCoords({ x, y }, false))).find((r) => r && r.top + 1 < y && y < r.bottom - 1 && r.bottom - r.top < 4 * line);
    if (cut) { const more = y - cut.top, out = o.dock.scrollHeight - o.dock.clientHeight; css.maxHeight = o.dock.offsetHeight + more + 'px'; if (out < more) css.paddingTop = `calc(var(--s-3) + ${more - out}px)`; } o.dock.scrollTop = read; stood = edge();
  }
  const what = () => [...P.items.left, ...said].find((it) => told && named(it) === told)?.el;
  const first = () => what()?.querySelector('button, a[href], input, textarea, [tabindex="0"]');
  function spot(narrow) {
    const here = narrow ? P.items.left.filter((it) => named(it) && it.from != null && !talk(it)).sort((a, b) => a.from - b.from) : [], rows = []; for (const [id, b] of spots) if (!here.some((it) => named(it) === id)) { b.remove(); spots.delete(id); } if (!here.length) return;
    const from = body.getBoundingClientRect(), x = col.getBoundingClientRect().left - from.left;
    for (const it of here) {
      const id = named(it); let b = spots.get(id); if (!b) { b = h('button', { type: 'button', class: 'said-spot', 'data-agent': it.agent, 'data-sign': it.sign ? '' : null, 'aria-label': it.label || `What ${agentName(it.agent)} said`, onclick: () => { pressed = id; tell(told === id ? null : id); }, onkeydown: (e) => { const to = e.key === 'Tab' && !e.shiftKey && told === id && first(); if (to) { e.preventDefault(); to.focus(); } } }, it.sign?.()); spots.set(id, b); }
      b.setAttribute('aria-expanded', String(told === id)); const r = view.coordsAtPos(Math.min(it.from, view.state.doc.length), 1); b.hidden = !r; if (!r) continue;
      const tall = r.bottom - r.top, mid = Math.round(r.top + tall / 2 - from.top); rows.push({ b, half: tall / 2, mid: Math.max(mid, rows.length ? rows.at(-1).mid + Math.max(18, tall * .6) : mid) });   // two about the same line stand one under the other
    }
    rows.forEach(({ b, mid, half }, i) => { half = Math.min(half, ...[rows[i - 1], rows[i + 1]].map((r) => r ? Math.abs(r.mid - mid) / 2 : half)); Object.assign(b.style, { left: x - 27 + 'px', top: mid - half + 'px', height: 2 * half + 'px' }); });
    let next = null; for (const it of here.reverse()) { const b = spots.get(named(it)); if (b.parentNode !== marks || b.nextSibling !== next) marks.insertBefore(b, next); next = b; }   // Tab goes down the page
  }
  // From the mark, Tab goes into what was said, and back.
  o.dock.addEventListener('keydown', (e) => { if (e.key === 'Tab' && e.shiftKey && told && e.target === first()) { e.preventDefault(); const b = spots.get(told); (b?.isConnected && !b.hidden ? b : view).focus(); } });
  // Esc in it or on the page, or a press anywhere on the page, puts it away again. In a panel or a note Esc is theirs.
  function hush(target) { const inIt = !!what()?.contains(target); if (!told || !(inIt || o.page.contains(target))) return false; const b = spots.get(told); tell(null); if (inIt) (b?.isConnected && !b.hidden ? b : view).focus(); return true; }
  const still = () => { if (told) tell(null); };
  o.page.addEventListener('pointerdown', (e) => { if (told && !e.target.closest('.said-spot')) tell(null); });
  const soon = (deferOpenings = false) => { deferNext ||= deferOpenings; frame ||= requestAnimationFrame(() => { const d = deferNext; deferNext = false; place({ deferOpenings: d }); }); }, lay = () => { layoutMargins(P); openings?.beside(P.items.left.filter((it) => it._shown).map((it) => it.el)); }; let deferNext = false;
  // One that is asked to keep in sight rises from the foot of the window as far as it must, with what stands under it, and goes away with its words.
  P.rise = (el, under = () => [], edge = 0) => (top) => {
    const box = view.scrollDOM.getBoundingClientRect(), high = under().reduce((n, e) => n + 14 + e.getBoundingClientRect().height, el.getBoundingClientRect().height);
    const last = Math.max(box.bottom - (edge || 26), top - edge) - high;
    return Math.max(Math.min(top, last), Math.min(box.top + (edge || 34), top + 60));
  };
  let rising = 0; view.scrollDOM.addEventListener('scroll', () => { if (!rising && !o.narrow() && P.items.left.some((it) => it.rise)) rising = requestAnimationFrame(() => { rising = 0; if (!dead) lay(); }); }, { passive: true });
  // What a letter says of words that are gone goes with them, and is there again when you step back to them.
  const FADE = 52, lost = (it) => it.find && it.to != null && it.to <= it.from; let again = 0;
  function update(u) {
    let over = false; if (u.docChanged) { for (const it of new Set([...mine, ...said, ...P.items.left])) { if (it.from == null) continue; if (it.find && it.to > it.from) u.changes.iterChangedRanges((a, b) => { if (a <= it.from && b >= it.to) { it.to = it.from; over = true; } }); it.from = u.changes.mapPos(it.from, it.what ? 1 : -1); if (it.to != null) it.to = Math.max(it.from, u.changes.mapPos(it.to, -1)); if (it.what === 'note') it.key = 'n' + it.from; if (it.what === 'cite') it.key = 'c' + it.from; } }
    // Written over in one go, its words may still be there: put in bold, or pasted back.
    if (over || u.docChanged && u.transactions.some((t) => t.isUserEvent('undo') || t.isUserEvent('redo'))) { clearTimeout(again); again = setTimeout(() => { if (!dead) remarks(); }, 120); }
    if (u.docChanged || u.viewportChanged || u.geometryChanged) soon();
  }
  // What agents said, each beside the words it was about, wherever those are now.
  // A conversation that is open stays open where it is, and one you have just closed stands there once.
  const talk = (it) => it.stands || it.el.classList.contains('dlg');
  function where(n, quote) { const st = view.state, s = sectionOf(st, 'chapter', n); if (!s) return null; const re = quote && pattern(quote.slice(0, 200)), m = re && re.exec(bodyOf(st, s)); return m ? s.body + m.index : s.name; }
  // What a letter says stands only beside its words. Once it does, it stays there while you work on them.
  function found(r) {
    const st = view.state, s = sectionOf(st, 'chapter', r.n), m = s && r.find(bodyOf(st, s)); if (m) { r.to = s.body + m.to; return s.body + m.from; }
    return s && said.includes(r) && r.to > r.from && r.from >= s.body && r.to <= s.end ? r.from : null;
  }
  function remarks() {
    const all = o.remarks?.() || [], had = [...new Set([...said, ...P.items.left])], open = had.filter(talk), shown = new Set(open.map((it) => it.summons)), known = new Set(all.map((r) => r.id)); const stay = had.filter((it) => talk(it) || (!said.includes(it) && !known.has(it.summons)));
    said = all.flatMap((r) => { const from = shown.has(r.id) ? null : r.find ? found(r) : where(r.n, r.quote); if (from == null) return []; const it = r.find ? Object.assign(r, { summons: r.id, from, kind: 'agent' }) : { ...r, summons: r.id, from, kind: 'agent' }; it.anchor = at(it); return [it]; }); for (const it of had) if (!stay.includes(it) && !said.includes(it)) it.el.remove(); P.items.left = stay; soon();
  }
  body.addEventListener('lt-moved', () => soon()); o.dock.addEventListener('lt-moved', () => soon()); o.dock.addEventListener('lt-shut', (e) => hush(e.target));
  // The line a conversation is about, to stand beside it.
  P.lineOf = ({ textId, quote } = {}) => { const from = where(Number(String(textId || '').split('/')[1]) || 1, quote); if (from == null) return null; P.asked = from; const n = view.domAtPos(from).node; return (n.nodeType === 1 ? n : n.parentElement).closest('.cm-line') || col; };

  const focus = (it) => { it.open = true; o.seen?.(); place(); it.words.focus({ preventScroll: true }); if (it.el.parentNode === o.dock) it.el.scrollIntoView({ block: 'nearest' }); };
  // A mark never stands inside a word, nor inside another mark: it goes after the one the caret is in.
  function after(st, pos) {
    const line = st.doc.lineAt(pos), text = line.text, x = pos - line.from; for (const m of text.matchAll(/<!--.*?-->|\[\^[^\]\s]+\]|\[[^\[\]]*@[^\[\]]+\]/g)) if (m.index < x && x < m.index + m[0].length) return line.from + m.index + m[0].length;
    if (!/[\p{L}\p{M}\p{N}'’\-‑]/u.test(text[x - 1] || '') && !/[\uD800-\uDFFF]/.test(text[x - 1] || '')) return pos;
    const all = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text), word = (i) => { const w = all.containing(i); return w?.isWordLike ? w : null; }; let w = word(x), end = x; if (!w || (w.index === x && !/['’\-‑]/.test(text[x - 1]))) return pos;
    for (;;) { end = w.index + w.segment.length; if (!/['’\-‑]/.test(text[end] || '') || !(w = word(end + 1))) return line.from + end; }
  }
  // A note to self where you are writing, or after the words chosen; a footnote the same way.
  function note() {
    const st = view.state, s = section(st, indexAt(st, st.selection.main.to)); let pos = after(st, st.selection.main.to); if (!s || s.kind !== 'chapter') return; let gap = ''; if (pos < s.body) ({ at: pos, gap } = opened(st, s));
    view.dispatch({ changes: { from: pos, insert: '<!--  -->' + gap }, selection: { anchor: pos + 9 }, userEvent: 'input.note', scrollIntoView: true }); place(); const it = mine.find((x) => x.what === 'note' && x.from === pos); if (it) focus(it);
  }
  function foot() {
    const st = view.state, s = section(st, indexAt(st, st.selection.main.to)), pos = after(st, st.selection.main.to); if (!s || s.kind !== 'chapter' || pos < s.body) return;
    const f = footnotes(st, s, o.printed); let id = 1; while (f.defs.has(String(id)) || f.no.has(String(id))) id++; const ref = `[^${id}]`;
    view.dispatch({ changes: [{ from: pos, insert: ref }, { from: s.end, insert: defLine(st, s, id, '') }], selection: { anchor: pos + ref.length }, userEvent: 'input.note', scrollIntoView: true }); place(); const it = mine.find((x) => x.what === 'foot' && x.from === pos); if (it) focus(it);
  }
  // Pressing a mark in the text goes to its words. Intercept in capture phase before CodeMirror starts a selection drag that would steal focus back on mouseup when the dock scrolls the page.
  view.dom.addEventListener('mousedown', (e) => {
    const m = e.target.closest?.('.ed-mark, .ed-ref'); if (!m || !view.contentDOM.contains(m)) return;
    const pos = view.posAtDOM(m), find = () => mine.find((x) => x.from === pos);
    const it = find() || (place(), find()) || mine.find((x) => x.id === m.dataset.id && x.what === 'foot');
    if (it) { e.preventDefault(); e.stopPropagation(); focus(it); }
  }, true);
  remarks();
  return { P, place, soon, tell, under: hang, update, remarks, note, foot, hush, still, get open() { return mine.some((x) => x.open && x.what !== 'cite'); }, dress() { P.furniture.replaceChildren(); layer.replaceChildren(); const page = Object.assign(Object.create(P), { items: { left: [], right: [] }, notes: () => P.items.right, layer, onProgress: null, onNotes: null }); o.furniture?.(page); P.onProgress = page.onProgress; P.onNotes = page.onNotes; }, destroy() { dead = true; if (lit) CSS.highlights.delete('remark'); cancelAnimationFrame(frame); grown.disconnect(); openings?.clear(); openings?.layer.remove(); body.remove(); furniture.remove(); o.dock.replaceChildren(); } };
}
