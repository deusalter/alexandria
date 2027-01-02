import { chapterId } from '../js/address.js';
import { chosenFace, family, resolveFace } from '../js/typefaces.js';
// The Studio: one manuscript, open where you left it. mount(host, route, ctx) puts it in a place and returns
// { ready, destroy, focus, show(route) }. Everything it needs from the app comes in ctx; it knows no theme and no server.
import { EditorSelection, StateEffect, StateField, Transaction } from '../vendor/codemirror/state.js';
import { Decoration, EditorView, WidgetType } from '../vendor/codemirror/view.js';
import { redo, undo } from '../vendor/codemirror/commands.js';
import { fitLow } from '../js/scale.js';
import { altKey, keyLabel, macsPress, keyed, optionWrites } from '../js/commands.js';
import { closeMenu, menuOpen, openMenu } from '../js/menu.js';
import { looks, quoted } from '../js/dom.js';
import { partSheet } from '../js/loader.js';
import { h } from '../reader/set.js';
import { makeTypeLine, fit, fits } from '../reader/type.js';
import { letters, TYPE } from './letters.js';
import { add, again as saidTwice, bodyOf, indexAt, joinUp, places, propsEnd, section, sectionOf, sections, split, structural, unseen, wordsIn } from './text.js';
import { shownName } from './setting.js';
import { selectionBar } from './selection-bar.js';
import { makeEditor } from './editor.js';
import { CALL } from './setting.js';
import { enter } from './keys.js';
import { opened as begun } from './caret.js';
import { openDraft } from './draft.js';
import { makeSides, numberOf } from './sides.js';
import { blank } from './blank.js';
import { lone } from './setting.js';
import { makeContents } from './contents.js';
import { folderTier, isOldPaper } from './living.js';
import { makePlanCards } from './plan-card.js';
import { hits, makeFind } from './find.js';
import { makeBeside } from './beside.js';
import { hiddenIn } from './picture.js';
import { apart } from './carry.js';
import { begin } from './begin.js';
import { blankSheet, firstWords } from './sheet.js';
import { draftPage, draftText } from '../aloud/draft.js';
import { makeReading } from '../aloud/reading.js';
import { closed, NOTES, struck } from '../desk/withheld.js';

const REST = 2400, EDGE = 50, SOFT = 36;
export const two = (n) => String(n).padStart(2, '0');

// ctx: { A, api, local, store, go(address), replace(address), furniture(P), opens(P, what), remarks(id), ask(), scale(), tuned(), opened(P), quiet(yes), announce(words), over(e), kept(manuscript), bring: an address, ways(id): [[name, address]] }
// `…/history` is the address of History; Days and Versions were two and are that one.
const panelOf = (r) => { const p = /\/history$/.test(String(r.arg || '')) ? 'history' : r.query?.get?.('panel'); return p === 'days' || p === 'history' ? 'versions' : p; };
const inHistory = () => /^#studio\/[^/]+\/history(\?|$)/.test(location.hash);
const RENAMED = StateEffect.define();   // the names drawn on the page are drawn again
export function mount(host, route, ctx) {
  const { store } = ctx, wanted = String(route.arg || store.get('last.studio', '') || '').split('/'), all = ctx.A.manuscripts || [];
  const ms = all.find((m) => m.id === wanted[0]) || (route.arg ? null : all[0]);
  if (!ms || route.arg === 'new') return all.length ? begin(host, { ctx, all }) : blankSheet(host, { ctx, open: (id) => mount(host, { arg: id, query: route.query }, ctx), table: (all) => begin(host, { ctx, all }) });
  const essay = /^essays?$/.test(ms.kind || ''), PLACE = 'place.' + ms.id;
  let selection;
  let desk = null, deskStarted = false, type = { ...TYPE, near: true, ...fit({ ...TYPE, ...store.get('type.studio', {}) }) }, dead = false, parked = Boolean(ctx.startParked), draft = null, ed = null, view = null, sides = null, geo = null, plans = null;

  // ---- the parts ----
  const page = h('div', { class: 'page reading studio writing-page even', 'data-ms': ms.id }), run = h('div', { class: 'desk-run' }), place = h('div', { class: 'read-place' }), status = h('div', { class: 'read-status', role: 'status' }), dock = h('div', { class: 'desk-dock', hidden: true }); page.append(run);
  const word = (name, key, fn) => h('button', { type: 'button', ...(key ? keyed(key, name) : {}), onclick: (e) => fn(e.currentTarget) }, name);
  const splitHere = (fromKey = true) => {
    if (!view) return;
    const n = draft.newN(), s = split(st(), n);
    if (s) { view.dispatch(s); view.focus(); contents?.started(n); return; }
    if (fromKey) { enter(view); view.focus(); return; }
    view.focus();
    say(essay ? 'Place the cursor in a section to start a new one here.' : 'Place the cursor in a chapter to start a new one here.');
  };
  const insertMenu = (b) => openMenu(b, [
    { label: 'Margin note', act: () => onPage(() => sides?.note()) },
    { label: 'Footnote', act: () => onPage(() => sides?.foot()) },
    ...(ctx.desk ? [{ label: 'Picture', act: () => onPage(() => desk?.pictures.choose()) }] : []),
    null,
    { label: essay ? 'New section here' : 'New chapter here', act: () => onPage(() => splitHere(false)) },
  ], { within: root, label: 'Insert' });
  const LAND = StateEffect.define();
  const LAND_MARK = Decoration.mark({ class: 'ed-hit here ed-land' });
  const landed = StateField.define({
    create: () => Decoration.none,
    update(v, tr) {
      for (const e of tr.effects) {
        if (e.is(LAND)) return e.value && e.value.to > e.value.from ? Decoration.set([LAND_MARK.range(e.value.from, e.value.to)]) : Decoration.none;
      }
      if (tr.docChanged || tr.selection) return Decoration.none;
      return v;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const buttons = {
    contents: word('Contents', 'Alt C', (b) => toggle('contents', b)),
    beside: word('Beside', 'Alt B', (b) => next(b)),
    ask: word('Ask', 'Alt K', () => work()),
    suggest: h('button', { type: 'button', hidden: true, ...keyed('Alt G', 'Edits'), onclick: (e) => toggle('suggest', e.currentTarget) }, 'Edits'),
    find: word('Find', 'Ctrl F', (b) => toggle('find', b)),
    insert: h('button', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: (e) => insertMenu(e.currentTarget) }, 'Insert'),
    type: word('Type', 'Alt Y', (b) => toggle('type', b)),
  };
  const far = h('div', { class: 'acts far' }, buttons.find, buttons.insert, buttons.type), foot = h('div', { class: 'read-foot even' }, h('div', { class: 'acts' }, buttons.contents, buttons.beside, ...(ctx.desk ? [buttons.ask, buttons.suggest] : [])), h('div', { class: 'middle' }, place, status), far); const spare = [buttons.find];
  const label = h('div', { class: 'thread-label', hidden: true }), thread = h('div', { class: 'read-thread', 'aria-hidden': 'true' }), named = h('h1', { class: 'sr-only' }, ms.title), root = h('div', { class: 'reading-host desk-host' }, named, page, dock, foot, thread, label);
  if (ms.title) place.textContent = ms.title;
  host.append(root);


  function setFace(id = chosenFace(store, 'writing'), cut = family(id)) {
    if (cut) {
      page.style.setProperty('--f-you', cut + ', var(--theme-you)');
    } else {
      page.style.removeProperty('--f-you');
      resolveFace(id, () => { if (!dead && chosenFace(store, 'writing') === id) { setFace(); dress(anchored); } });
    }
  }
  setFace();
  function faceOptions() {
    const state = st(), caret = state.selection.main.head;
    const at = view.coordsAtPos(caret), box = page.getBoundingClientRect();
    const pos = at && at.top >= box.top && at.bottom <= box.bottom ? caret : stood().from;
    const part = section(state, indexAt(state, pos)), props = part && propsEnd(state, part);
    const first = props ? wordsFrom(props, part) : (part?.body ?? 0);
    const start = Math.max(first, state.doc.lineAt(pos).from);
    const passage = at => {
      const lines = state.doc.sliceString(at, Math.min(at + 400, part?.end ?? state.doc.length)).split(/\r?\n/);
      return lines.find(l => { const t = l.trim(); return t && !/^#{1,6}(?:\s|$)|^[-*_]{3,}$/.test(t); })?.trim() || '';
    };
    const words = passage(start) || passage(first) || part?.title;
    return { store, voice: 'writing', words, size: geo.write,
      preview(id, cut) { const here = stood(); setFace(id, cut); dress(here); },
      done() { const here = stood(); setFace(); dress(here); },
    };
  }
  const pageVars = Object.create(null);
  function measure() {
    const W = page.clientWidth, H = page.clientHeight, { scale, write, line, wide: room } = letters(page, type, ctx);
    const css = getComputedStyle(page), rail = Math.max(parseFloat(css.getPropertyValue('--rail-l')) || 0, parseFloat(css.getPropertyValue('--rail-r')) || 0) * scale, edge = 24 * scale + rail, gutter = Math.round((W < 1200 ? 30 : 46) * scale);
    let wide = room; const narrow = W - 2 * edge < wide + 2 * (gutter + 188 * scale); if (narrow) wide = Math.max(120, Math.min(wide, W - 2 * edge - 24));
    const prev = geo;
    const textChanged = !prev || prev.write !== write || prev.line !== line || prev.measure !== wide || prev.gutter !== gutter || prev.narrow !== narrow || prev.scale !== scale;
    geo = { W, H, scale, write, line, measure: wide, wide: room, gutter, narrow, margin: Math.round(Math.max(0, Math.min(320 * scale, (W - wide) / 2 - gutter - edge))) };
    for (const [k, v] of Object.entries({ write, line, measure: wide, gutter, 'margin-w': geo.margin })) {
      const next = v + 'px';
      if (pageVars[k] !== next) { pageVars[k] = next; page.style.setProperty('--' + k, next); }
    }
    if (page.classList.contains('narrow') !== narrow) page.classList.toggle('narrow', narrow);
    if (page.classList.contains('lone') !== !!type.lone) page.classList.toggle('lone', !!type.lone);
    roomy(); brief(); if (view) beside?.dress();
    return textChanged;
  }
  /** How wide the one number is that is left when the others have given way, with the room between it and the name. */
  let leastCache = null;
  function least() {
    const n = place.querySelector('.read-n'), first = yields.slice(0, numbers.length - 1), last = numbers.find((x) => !first.includes(x));
    if (!n || !last) return 0;
    const key = last + '\0' + (geo?.scale || 1);
    if (leastCache?.key === key) return leastCache.w;
    const was = n.textContent; n.textContent = last; const w = n.offsetWidth + (parseFloat(getComputedStyle(n).marginInlineStart) || 0); n.textContent = was;
    leastCache = { key, w };
    return w;
  }
  // The words of the foot have the room they need: in a small window, or with a book beside it, they stand closer, and then
  // one after another steps aside, no more than must, until there is more of it (they have their keys).
  function roomy() {
    fitLow(); if (!geo) return; const small = geo.W < 860 * geo.scale; if (foot.classList.contains('saying')) return void root.classList.toggle('tight', small || Boolean(beside?.open));
    root.classList.remove('closer', 'cramped'); for (const b of spare) b.classList.remove('aside'); root.classList.toggle('tight', small);
    const wb = place.querySelector('.way-back'), wbRoom = wb ? (wb.scrollWidth || wb.offsetWidth) / geo.scale + 16 + Math.min(place.querySelector('.read-name')?.scrollWidth || 0, nameLeast()) / geo.scale + 12 : 0;
    const wordsRoom = Math.max(24 + least() / geo.scale, wbRoom), middle = Math.max(120, wordsRoom), [near, , far] = foot.children, wide = (el) => { const l = [...el.children].filter((b) => b.offsetWidth); return l.length ? l.at(-1).offsetLeft + l.at(-1).offsetWidth - l[0].offsetLeft : 0; };
    const steps = wb ? ['tight', ...spare, 'closer', 'cramped'] : ['tight', 'closer', ...spare, 'cramped'];
    for (const more of steps) { const css = getComputedStyle(foot), out = parseFloat(getComputedStyle(near).marginInlineStart) + parseFloat(getComputedStyle(far).marginInlineEnd); if (wide(near) + wide(far) + (root.classList.contains('closer') ? 6 : root.classList.contains('tight') ? wordsRoom : middle) * geo.scale <= foot.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - out) return; if (more.classList) more.classList.add('aside'); else root.classList.add(more); }   // out: the words begin at the edge, so the room around the first and the last stands outside it
  }
  const full = new ResizeObserver(() => { if (!dead && !parked) { roomy(); brief(); } }); full.observe(foot.children[0]); full.observe(far);
  // Only while something comes to stand beside the page: at any other time a new width or a new face leaves the page where you have it.
  let making = false, besideSpot = null, besideClearFrame = 0;
  function captureBesideSpot() {
    if (dead || parked || !view || !shown() || aimed) return;
    if (!besideSpot) besideSpot = wordPlace();
    cancelAnimationFrame(besideClearFrame);
    besideClearFrame = requestAnimationFrame(() => requestAnimationFrame(() => {
      besideClearFrame = 0;
      if (!dressing && !resizeFrame) besideSpot = null;
    }));
  }
  function openingTop(s) {
    if (!view || !s) return null;
    const pos = Math.min(s.pos, st().doc.length);
    const dom = view.domAtPos(pos).node;
    const el = (dom?.nodeType === 1 ? dom : dom?.parentElement)?.closest?.('.cm-line');
    if (el) {
      const r = el.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
      return r.top + pad;
    }
    return view.coordsAtPos(pos)?.top ?? null;
  }
  function besides(show) {
    if (beside.open) return show();
    captureBesideSpot();
    making = true; show();
    requestAnimationFrame(() => requestAnimationFrame(() => { if (!dead && beside.open) keepHeadingInView(); making = false; }));
  }
  function keepHeadingInView() {
    if (!view || !shown()) return false;
    const s = now();
    if (!s) return false;
    const topY = openingTop(s), end = view.coordsAtPos(s.head), box = view.scrollDOM.getBoundingClientRect();
    if (topY == null || !end) return false;
    if (topY < box.top + 12 && end.bottom > box.top) {
      cancelAnimationFrame(restoreFrame); restoreFrame = 0;
      view.scrollDOM.scrollTop = Math.max(0, view.scrollDOM.scrollTop + (topY - box.top - 16));
      anchored = null; anchored = { ...stood(), top: view.scrollDOM.scrollTop };   // the place it has now, not the one it was led away from
      return true;
    }
    return false;
  }
  let dressFrame = 0;
  function dress(where, { deferOpenings = false, uncut: keepUncut = false } = {}) {
    if (!view) { measure(); return; }
    requestAnimationFrame(() => fits(foot, status));
    if (aimed && missed(aimed)) return again();
    const keepSpot = besideSpot;
    const uncut = making || keepUncut, { from, off } = where?.from <= st().doc.length ? where : stood();
    anchored = { top: view.scrollDOM.scrollTop, from, off };
    dressing = true;
    const textChanged = measure();
    if (aimed && textChanged) { dressing = false; return again(); }
    const rest = () => { if (from > st().doc.length) return; const target = view.lineBlockAt(from).top + inset() + off * geo.line; if (Math.abs(target - view.scrollDOM.scrollTop) >= 1) view.scrollDOM.scrollTop = target; anchored = { top: view.scrollDOM.scrollTop, from, off }; if (uncut) keepHeadingInView(); };
    if (textChanged && !keepSpot) {
      view.requestMeasure();
      if (from < view.viewport.from || from > view.viewport.to) view.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: 0 }) });
      // At once, not only with the next frame: a press in between would find the words of another place under it.
      if (shown()) { view.coordsAtPos(from); rest(); }
    } else if (keepSpot) {
      view.requestMeasure();
    }
    cancelAnimationFrame(dressFrame);
    dressFrame = requestAnimationFrame(() => {
      dressFrame = 0;
      if (dead) return;
      const spot = besideSpot;
      besideSpot = null;
      if (!aimed && spot) restoreWordPlace(spot, { uncut });
      else if (!aimed && textChanged) rest();
      else if (!aimed && uncut) keepHeadingInView();
      dressing = false;
      sides.dress();
      sides.soon(deferOpenings);
      desk?.near.again();
      panelWidth();
      paint();
    });
  }
  // Where the page is on its way to, until it is there: a face or a new width that comes in between does not lead it back.
  let aimed = null, aiming = 0, glances = 0;
  function aim(a, more = 2) {
    aimed = a; glances = more; cancelAnimationFrame(aiming);
    const soon = (n) => {
      aiming = requestAnimationFrame(() => {
        if (dead) return;
        if (n) return soon(n - 1);
        if (!shown()) return;
        if (glances && missed(a)) {
          ctx.guardScroll?.(350);
          view.dispatch({ effects: EditorView.scrollIntoView(Math.min(a.pos, st().doc.length), a.how) });
          return aim(a, glances - 1);
        }
        if (a.section) {
          const s = sectionOf(st(), a.section.kind, a.section.n);
          if (s) {
            const b = view.scrollDOM.getBoundingClientRect(), topY = openingTop(s), end = view.coordsAtPos(Math.min(s.head, st().doc.length));
            if (topY != null && topY < b.top + 12 && (a.opening || (end && end.bottom > b.top))) {
              const shift = topY - (b.top + 20);
              const caretR = a.caret != null ? view.coordsAtPos(Math.min(a.caret, st().doc.length)) : null;
              if (a.opening || !caretR || caretR.bottom - shift <= b.bottom - 24) {
                ctx.guardScroll?.(350);
                view.scrollDOM.scrollTop = Math.max(0, view.scrollDOM.scrollTop + shift);
              }
            }
          }
        }
        aimed = null;
        anchored = { ...stood(), top: view.scrollDOM.scrollTop };
      });
    };
    soon(2);
  }
  // The editor lets a way go when it cannot measure the place at that moment, as while the letters are being changed: then once more, unless you have turned the wheel yourself since.
  const missed = (a) => {
    const pos = typeof a === 'number' ? a : a.pos;
    const r = view.coordsAtPos(Math.min(pos, st().doc.length)), b = view.scrollDOM.getBoundingClientRect();
    if (!r || r.bottom < b.top || r.top > b.bottom) return true;
    if (a?.opening && a.section) {
      const s = sectionOf(st(), a.section.kind, a.section.n);
      const topY = openingTop(s);
      if (topY != null && topY < b.top + 12) return true;
    }
    return false;
  };
  function again() { const a = aimed; measure(); view.requestMeasure(); view.dispatch({ effects: EditorView.scrollIntoView(Math.min(a.pos, st().doc.length), a.how) }); aim(a); requestAnimationFrame(() => { if (dead) return; sides.dress(); sides.soon(); desk?.near.again(); panelWidth(); paint(); }); }
  // The line at the head of the page and how far into it the page begins, in lines. Kept through several changes in a row.
  // While the page is set anew it is nowhere for a moment, and what it shows then is not your place.
  let anchored = null, dressing = false; const shown = () => page.isConnected && page.clientHeight > 0, inset = () => parseFloat(getComputedStyle(view.contentDOM).paddingTop) || 0;
  function stood() {
    const y = view.scrollDOM.scrollTop;
    if (anchored && (dressing || Math.abs(anchored.top - y) < 2) && anchored.from <= st().doc.length) return anchored;
    const b = view.lineBlockAtHeight(Math.max(0, y - inset() + 4));
    const lb = view.lineBlockAt(b.from);
    return { from: lb.from, off: Math.max(-inset() - (lb.top - b.top), y - inset() - lb.top) / (geo?.line || 1) };
  }

  // ---- names ----
  const st = () => view.state, now = () => section(st(), indexAt(st(), st().selection.main.head));
  const chapterNo = (i, state) => state.field(places).slice(0, i + 1).filter((e) => e.kind === 'chapter').length;
  const generic = (i, state) => { const s = section(state, i); return s.kind === 'part' ? 'Part ' + (state.field(places).slice(0, i + 1).filter((e) => e.kind === 'part').length) : essay ? (sections(state).filter((x) => x.kind === 'chapter').length === 1 && (draft?.meta?.title || ms.title)?.trim()) || 'Untitled' : 'Chapter ' + chapterNo(i, state); };
  const nameOf = (s, state = st()) => shownName(s.title) || generic(s.i, state);
  function over(i, state) { const s = section(state, i); if (essay || !s.title.trim()) return ''; const g = generic(i, state); return s.title.trim().toLowerCase() === g.toLowerCase() ? '' : g; }
  // The title of the whole stands over its first page until that has a name of its own, or a novel has more chapters.
  const titled = (i, state, here) => { const t = (draft?.meta?.title || ms.title || '').trim(); return i || !t || t === 'Untitled' || (!essay && (here || state.field(places).length > 1)) ? '' : t; };

  // ---- how long it is ----
  const counted = new Map();
  function words(s, state = st()) { const text = state.doc.slice(s.body, s.end), was = counted.get(s.n); if (was && was.text.eq(text)) return was.n; const n = wordsIn(text.toString()); counted.set(s.n, { text, n }); return n; }
  const total = () => sections(st()).reduce((n, s) => n + (s.kind === 'chapter' ? words(s) : 0), 0);
  const date = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

  // ---- what you want of it, if you want anything: a length, a day to have it by, so many words in a day ----
  const goals = () => { const a = ctx.aim?.(ms.id), m = draft.meta; return { words: a?.words || m.targetWords || null, until: (a?.words && a.until) || m.targetDate || null, day: a?.day || m.dayTarget || null, hand: a }; };
  // What an agent laid here and you leave as it is becomes yours with what you change.
  const want = (what) => { const { words, until, day, hand } = goals(); return draft.patch({ ...(hand && { targetWords: words, targetDate: until, dayTarget: day }), ...what }).then(() => { ctx.aimed?.(ms.id); noteDay(); tell(); }); };
  // What you wrote today by hand, as the archive counts it. Live edits move the count at once; saves reconcile it with the archive.
  let written = null, asking = 0, handDay = '', handAdded = 0, savingHand = 0, savedHand = 0;
  const counts = () => { const g = goals(); return !!(contents?.open || g.day || (g.words && g.until)); };
  const resetHandIfNewDay = () => { const k = date(); if (handDay !== k) { handDay = k; handAdded = savingHand = savedHand = 0; } };
  function noteDay(wait = 0) { clearTimeout(asking); if (!dead && counts()) asking = setTimeout(async () => { resetHandIfNewDay(); const k = date(), at = savedHand; try { const { days, words } = await draft.days(k), d = days.find((x) => x.day === k), came = Object.values(d?.came || {}).reduce((a, b) => a + b, d?.elsewhere || 0), hand = (d?.written || 0) + (d?.untold?.added || 0); written = { day: k, n: hand, at, began: words - (hand + came - (d?.out || 0) - (d?.untold?.out || 0)) }; } catch { written = null; } if (!dead) { tell(); contents?.sums(); } }, wait); }
  const today = () => { if (written?.day !== date()) return null; resetHandIfNewDay(); return Math.max(0, written.n + (handAdded - written.at)); };
  function inHtmlComment(doc, body, pos) {
    if (pos <= body) return false;
    const before = doc.sliceString(body, pos);
    const open = before.lastIndexOf('<!--');
    return open >= 0 && open > before.lastIndexOf('-->');
  }
  function frontmatterEnd(doc, s) {
    if (s.end <= s.body || doc.sliceString(s.body, Math.min(s.end, s.body + 4)) !== '---\n') return 0;
    const head = doc.sliceString(s.body, Math.min(s.end, s.body + 8192));
    const m = /^---\n(?=[A-Za-z_][\w -]{0,40}:(?:\s|$))(?:[\s\S]*?\n)??---[ \t]*(?=\n|$)/.exec(head);
    return m ? s.body + m[0].length : 0;
  }
  function wordsDelta(u) {
    let minA = Infinity, maxA = -1, minB = Infinity, maxB = -1;
    u.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (fromA < minA) minA = fromA;
      if (toA > maxA) maxA = toA;
      if (fromB < minB) minB = fromB;
      if (toB > maxB) maxB = toB;
    });
    if (maxA < 0) return 0;
    const oldState = u.startState, newState = u.state;
    const iOldA = indexAt(oldState, minA), iOldB = indexAt(oldState, maxA);
    const iNewA = indexAt(newState, minB), iNewB = indexAt(newState, maxB);
    if (iOldA === iOldB && iNewA === iNewB) {
      const sOld = section(oldState, iOldA), sNew = section(newState, iNewA);
      if (sOld && sNew && sOld.n === sNew.n && sOld.kind === 'chapter' && sNew.kind === 'chapter') {
        if (maxA <= sOld.body && maxB <= sNew.body) return 0;
        if (minA >= sOld.body && maxA <= sOld.end && minB >= sNew.body && maxB <= sNew.end) {
          const lineA1 = Math.max(sOld.body, oldState.doc.lineAt(minA).from);
          const lineA2 = Math.min(sOld.end, oldState.doc.lineAt(maxA).to);
          const lineB1 = Math.max(sNew.body, newState.doc.lineAt(minB).from);
          const lineB2 = Math.min(sNew.end, newState.doc.lineAt(maxB).to);
          const oldSlice = oldState.doc.sliceString(lineA1, lineA2);
          const newSlice = newState.doc.sliceString(lineB1, lineB2);
          const pOld = frontmatterEnd(oldState.doc, sOld);
          const pNew = frontmatterEnd(newState.doc, sNew);
          const complex = oldSlice.includes('<!--') || oldSlice.includes('-->') || newSlice.includes('<!--') || newSlice.includes('-->')
            || (pOld && minA <= pOld) || (pNew && minB <= pNew)
            || inHtmlComment(oldState.doc, sOld.body, lineA1) || inHtmlComment(newState.doc, sNew.body, lineB1)
            || ((lineA1 === sOld.body || lineB1 === sNew.body) && (oldSlice.startsWith('---') || newSlice.startsWith('---')))
            || oldSlice.includes('\uE000') || newSlice.includes('\uE000');
          if (!complex) return wordsIn(newSlice) - wordsIn(oldSlice);
        }
        const before = words(sOld, oldState);
        return words(sNew, newState) - before;
      }
    }
    const sum = (state) => sections(state).reduce((n, s) => n + (s.kind === 'chapter' ? words(s, state) : 0), 0);
    const before = sum(oldState);
    return sum(newState) - before;
  }
  function trackToday(u) {
    if (!u.docChanged) return;
    const trs = (u.transactions || []).filter((t) => t.docChanged);
    if (!trs.length) return;
    const isWholeOnly = trs.every((t) => ['input.quote', 'suggestion.take', 'input.replace', 'structure.kept', 'undo', 'redo'].some((ev) => t.isUserEvent(ev)));
    if (isWholeOnly) return;
    const isHand = trs.some((t) => t.isUserEvent('input') || t.isUserEvent('delete'));
    if (!isHand) return;
    resetHandIfNewDay();
    const delta = wordsDelta(u);
    if (!delta) return;
    const isLargePaste = delta >= 250 && trs.every((t) => t.isUserEvent('input.paste') || t.isUserEvent('input.drop'));
    if (isLargePaste) return;
    if (delta > 0) handAdded += delta;
    else handAdded = Math.max(written?.day === date() ? written.at - written.n : 0, handAdded + delta);
  }
  /** So many words today: what you set, or the share of what is left until your day, which stands still while you write. */
  function share() { const g = goals(); if (g.day) return g.day; if (!g.words || !g.until || written?.day !== date()) return null; const days = Math.round((Date.parse(g.until) - Date.parse(written.day)) / 864e5) + 1, left = g.words - written.began; return days > 0 && left > 0 ? Math.ceil(left / days) : null; }
  const num = (n) => n.toLocaleString('en');

  // Without what is never seen of a picture: its caption alone is words. And footnotes, out of sight at the chapter's end, are chosen with their numbers.
  const outOfSight = (text, from, to) => { const { notes } = apart(text), its = notes.length && apart(text.slice(from, to)).shown; return [...hiddenIn(text), ...notes.filter((n) => !its.has(n.id)).map((n) => [n.from, n.to])].sort((x, y) => x[0] - y[0]); };
  const shownIn = (a, b, from, to) => { let out = '', at = from; for (const [x, y] of outOfSight(st().sliceDoc(a, b), from - a, to - a)) if (a + y > at && a + x < to) { out += st().sliceDoc(at, Math.max(at, a + x)); at = a + y; } return at < to ? out + st().sliceDoc(at, to) : out; };
  const read = (s) => { const u = unseen(st(), s); return u ? [[s.body, u.from], [u.to, s.end]] : [[s.body, s.end]]; };   // the words of a chapter without the name said once more that nobody sees
  const chosen = () => { const { from, to, empty } = st().selection.main; return empty ? 0 : sections(st()).reduce((n, s) => n + (s.end < from || s.name > to ? 0 : [[s.name, s.head], ...read(s)].reduce((k, [a, b]) => k + (Math.min(b, to) > Math.max(a, from) ? wordsIn(shownIn(a, b, Math.max(a, from), Math.min(b, to))) : 0), 0)), 0); };

  // ---- the foot ----
  let telling = 0, sayTimer = 0, numbers = [], yields = []; const AND = '  ·  ';
  // What stands at the foot: a name, and its numbers. Where there is no room for all of them, the first to go are those in `first`; none is ever cut.
  const adjacentChapters = () => {
    if (!view) return { prev: null, next: null, count: 0 };
    const state = st(), chs = sections(state).filter((x) => x.kind === 'chapter');
    if (chs.length < 2) return { prev: null, next: null, count: chs.length };
    const cur = now();
    if (!cur) return { prev: null, next: null, count: chs.length };
    const idx = chs.findIndex((x) => x.i === cur.i);
    if (idx >= 0) return { prev: chs[idx - 1] || null, next: chs[idx + 1] || null, count: chs.length };
    const prev = chs.findLast((x) => x.i < cur.i) || null;
    const next = chs.find((x) => x.i > cur.i) || null;
    return { prev, next, count: chs.length };
  };
  const jumpChapter = (target) => {
    if (!target || !view) return;
    shut(null); uncover(); sides?.soon(true);
    go(target.body, { immediate: true });
    if (!naming()) ctx.announce?.(nameOf(target));
  };
  const stepBtn = (dir) => h('button', {
    type: 'button',
    class: `ch-step ${dir < 0 ? 'ch-prev' : 'ch-next'}`,
    onclick: () => {
      const { prev, next } = adjacentChapters();
      jumpChapter(dir < 0 ? prev : next);
    },
  }, h('span', { 'aria-hidden': 'true' }, dir < 0 ? '‹' : '›'));
  const prevChapterBtn = stepBtn(-1), nextChapterBtn = stepBtn(1);
  const syncStepBtn = (btn, target, kind) => {
    btn.disabled = !target;
    const label = target ? nameOf(target) : '';
    btn.title = label;
    btn.setAttribute('aria-label', label ? `${kind} chapter: ${label}` : `${kind} chapter`);
  };
  function told(name, all, first) {
    numbers = all ? all.split(AND) : []; yields = first || numbers.slice(1).reverse();
    const to = gone(), back = to ? wayBack(to) : null, named = place.querySelector('.read-name') || h('bdi', { class: 'read-name' });   // the name stays; the way back stands beside it
    if (named.textContent !== name) named.textContent = name;
    const wasWb = !!place.querySelector('.way-back');
    const { prev, next, count } = adjacentChapters();
    const showSteps = count > 1;
    if (showSteps) {
      syncStepBtn(prevChapterBtn, prev, 'Previous');
      syncStepBtn(nextChapterBtn, next, 'Next');
    }
    const existingNum = place.querySelector('.read-n');
    const numEl = existingNum || h('span', { class: 'read-n' });
    const want = [...(showSteps ? [prevChapterBtn, named, nextChapterBtn] : [named]), ...(back ? [back] : []), numEl];
    const same = place.children.length === want.length && want.every((el, i) => place.children[i] === el);
    if (same) numEl.textContent = '';
    else place.replaceChildren(...want);
    if (wasWb !== !!to) roomy();
    brief();
  }
  const nameLeast = () => 110 * geo.scale;
  function brief() {
    const n = place.querySelector('.read-n'); if (!n) return;
    let left = numbers; n.textContent = left.join(AND);
    const wb = place.querySelector('.way-back'), named = wb && place.querySelector('.read-name');
    const over = () => place.scrollWidth > place.clientWidth || (named && named.clientWidth < Math.min(named.scrollWidth, nameLeast()));   // beside the way back, numbers give way before the name is cut to nothing
    for (const x of yields) {
      if ((!wb && left.length < 2) || !over()) return;
      left = left.filter((y) => y !== x); n.textContent = left.join(AND);
    }
    if (wb && over() && left.length) n.textContent = '';
  }
  /** Your place, for the next time and for the morning page. */
  // ---- the way back ----
  // Where you wrote last, or where you were when the Studio opened. Gone from there to look at something, by whichever way,
  // you are led back at the foot, as in the Reader; until you write where you are now, which is more than to mend a word there.
  const WROTE = 'wrote.' + ms.id; let left = null, since = 0, mine = 0;   // mine: how much you may write elsewhere before that is your place: much when you wrote there just now, a few words when it was an earlier time, none when you only were there
  const inChapter = (pos, state = st()) => { const s = section(state, indexAt(state, pos)); return { n: s.n, kind: s.kind, at: pos - s.pos }; }, stands = (p, state = st()) => { const s = p && sectionOf(state, p.kind || 'chapter', p.n); return s ? Math.min(s.end, s.pos + Math.max(0, p.at || 0)) : null; };
  function gone() { if (left === null || !view) return null; const here = st().selection.main.head, a = indexAt(st(), Math.min(left, st().doc.length)), b = indexAt(st(), here); return Math.abs(left - here) > 2000 || Math.abs(a - b) > 1 ? section(st(), a) : null; }
  function keepUp(u) {
    if (left === null) return; const moved = u.transactions.some((t) => t.annotation(structural));
    if (u.docChanged) left = moved ? stands(inChapter(Math.min(left, u.startState.doc.length), u.startState), u.state) ?? Math.min(left, u.state.doc.length) : u.changes.mapPos(left, 1);
    if (moved || !u.docChanged || !u.transactions.some((t) => (t.isUserEvent('input') && !t.isUserEvent('input.replace')) || t.isUserEvent('delete'))) return;   // a word replaced everywhere is not written here
    const today = new Date().toDateString();
    if (store.get('writtenDay.' + ms.id, '') !== today) store.set('writtenDay.' + ms.id, today);
    const here = () => { left = st().selection.main.head; since = 0; mine = 240; }; if (!mine || !gone()) return here();
    u.changes.iterChanges((a, b, c, d) => { since += Math.max(b - a, d - c); }); if (since > mine) here();
  }
  function goBack() {
    const to = gone();
    if (!to) return false;
    shut(null); uncover(); since = 0;
    const targetAt = Math.max(0, Math.min(left, st().doc.length) - to.pos);
    if (to.kind === 'chapter' && ctx.canStepBack?.(`#studio/${ms.id}/${two(to.n)}`, targetAt)) { ctx.announce?.(nameOf(to)); ctx.back?.(); return true; }
    go(left, { y: geo.H * .42, immediate: true }); ctx.announce?.(nameOf(to)); return true;
  }
  const wayBack = (s) => { const says = 'Back to ' + (s.i === now()?.i ? 'where you were' : s.kind === 'chapter' && !essay ? generic(s.i, st()) : nameOf(s)), was = place.querySelector('.way-back'); if (was?.textContent === says) return was; return h('button', { type: 'button', class: 'way-back', ...(keyLabel('Alt ←') === 'Alt ←' ? keyed('Alt ←', nameOf(s)) : { title: nameOf(s) }) /* on a Mac ⌥ ← moves by a word */, onclick: goBack }, says); };
  const keepPlace = (s) => { store.set(PLACE, { n: s.n, kind: s.kind, at: st().selection.main.head - s.pos }); if (mine) store.set(WROTE, inChapter(Math.min(left, st().doc.length))); if (s.kind === 'chapter') store.set('last.studio', ms.id + '/' + two(s.n)); };
  const stateAt = (pos = st().selection.main.head) => { const s = section(st(), indexAt(st(), Math.min(pos, st().doc.length))); return s ? { hash: `#studio/${ms.id}/${two(s.n)}`, state: { n: s.n, kind: s.kind, at: Math.max(0, Math.min(pos, st().doc.length) - s.pos) } } : null; };
  function tellFoot() {
    if (dead || !view) return;
    const s = now(); if (!s) return;
    const t = s.kind === 'chapter' && draft.more.get(s.n)?.target, bits = [], some = chosen(); if (some) bits.push(`${num(some)} chosen`);
    const long = bits.length; if (s.kind === 'chapter') { const n = words(s); bits.push(t ? `${num(n)} of ${num(t)}` : `${num(n)} ${n === 1 ? 'word' : 'words'}`); }
    const d = share(); if (d && today() !== null) bits.push(`${num(today())} of ${num(d)} today`);
    told(nameOf(s), bits.join(AND), [...bits.slice(long)]);
  }
  function tell() {
    if (telling) return; telling = setTimeout(tellNow, 250);
  }
  const closing = () => { if (telling) { clearTimeout(telling); tellNow(); } }; addEventListener('alexandria:closing', closing);   // store.js
  function tellNow() {
      telling = 0; if (dead || parked || !view) return; const s = now(); if (!s) return;
      tellFoot(); paint(); contents?.syncHere?.();
      const planHash = plans?.isOpen?.(s.n) && /[?&]panel=plan(?:&|$)/.test(location.hash) ? '?panel=plan' : '';
      keepPlace(s); if (s.kind === 'chapter' && !inHistory()) ctx.replace?.(`#studio/${ms.id}/${two(s.n)}${planHash}`, { state: { n: s.n, kind: s.kind, at: Math.max(0, st().selection.main.head - s.pos) } });
  }
  // What the foot offers goes away with its message: a keyboard that stood on it goes into the panel or line that is open, and to the text when none is.
  let wasInText = false;
  root.addEventListener('focusin', (e) => { if (!status.contains(e.target)) wasInText = Boolean(view?.dom.contains(e.target)); }, true);
  const PANELS = '.desk-panel:not(.embedded), .sug-line, .desk-export', opened = () => root.querySelector(`:is(${PANELS}):not([hidden])`), stops = (el) => [...el.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex], [contenteditable]')].filter((x) => (x.tabIndex >= 0 || x.isContentEditable) && !x.disabled && x.checkVisibility({ visibilityProperty: true }));
  const home = () => { if (wasInText && view?.contentDOM.isConnected && !root.querySelector('.desk-export:not([hidden]), .people-page:not([hidden])')) { view.focus(); return; } const el = opened() || root.querySelector('.people-page:not([hidden])'), to = el && (stops(el).find((x) => x.matches('#desk-list, .pp-list')) || stops(el)[0]); if (to) to.focus({ preventScroll: true }); else view?.focus(); };
  function say(text, act, long) { const on = status.contains(document.activeElement) && document.activeElement.textContent; clearTimeout(sayTimer); status.replaceChildren(text, ...[].concat(act || []).map((x) => h('button', { type: 'button', onclick: () => { hush(); x.fn(); } }, x.word))); foot.classList.add('saying'); fits(foot, status); wake(); const wait = () => { sayTimer = setTimeout(() => (status.contains(document.activeElement) ? wait() : hush()), act ? 9000 : Math.max(2200, 80 * String(text).length)); }; if (!long) wait(); if (on) { if (act?.word === on) status.querySelector('button').focus(); else home(); } const first = status.querySelector('button'); return () => (first?.isConnected ? first : null); }   // -> while what you can press there still stands, the first of them
  function hush() { const on = status.contains(document.activeElement); clearTimeout(sayTimer); foot.classList.remove('saying', 'tall'); status.replaceChildren(); roomy(); brief(); if (draft?.trouble) say(draft.trouble, draft.lost.length ? [{ word: 'Bring back', fn: () => draft.bringBack() }, { word: 'Leave empty', fn: () => draft.leaveEmpty() }] : { word: 'Try now', fn: () => draft.save() }, true); if (on) home(); }

  // ---- the line of the manuscript, along the very edge: a stretch for each chapter, as long as it is ----
  let spans = [];
  function paint() {
    if (!view) return; const W = root.clientWidth || 1280, list = sections(st()).filter((s) => s.kind === 'chapter'), len = list.map((s) => Math.max(1, s.end - s.body)), sum = len.reduce((a, b) => a + b, 0), whole = Math.max(sum, goals().words ? sum * goals().words / Math.max(1, total()) : 0), gaps = W / list.length > 14; let at = 0;
    spans = list.map((s, i) => { const a = at / whole; at += len[i]; return { s, a, b: at / whole }; }); const d = spans.map(({ a, b }, i) => { const x = a * W + (i && gaps ? .75 : 0); return `M${x.toFixed(1)},0h${Math.max(.5, b * W - (gaps ? .75 : 0) - x).toFixed(1)}`; }).join(''), line = (cls) => `<svg class="${cls}" width="${W}" height="3" viewBox="0 0 ${W} 3" preserveAspectRatio="none"><path d="${d}" stroke="currentColor" stroke-width="6" fill="none"/></svg>`;
    thread.innerHTML = line('all') + line('read'); const s = now(), x = spans.find((y) => y.s.i === s?.i); thread.style.setProperty('--at', x ? (x.a + (x.b - x.a) * Math.max(0, st().selection.main.head - s.body) / Math.max(1, s.end - s.body)).toFixed(4) : 0);
  }
  const under = (e) => { const f = (e.clientX - root.getBoundingClientRect().left) / root.clientWidth; return spans.find((x) => f >= x.a && f <= x.b); };
  thread.addEventListener('pointermove', (e) => { const x = under(e); label.hidden = !x; if (!x) return; label.textContent = nameOf(section(st(), x.s.i) || x.s); const r = root.getBoundingClientRect(), w = label.offsetWidth; label.style.left = Math.max(8, Math.min(r.width - w - 8, e.clientX - r.left - w / 2)) + 'px'; });
  thread.addEventListener('pointerleave', () => { label.hidden = true; });
  thread.addEventListener('click', (e) => { const x = under(e); if (x) onPage(() => go(x.s.body, { jumpFrom: st().selection.main.head })); });

  // ---- going somewhere ----
  // The opening of a chapter comes to the head of the page, with air above its name; a place inside one to its upper third.
  const air = (s) => s?.pos > sections(st()).find((x) => x.kind === 'chapter')?.pos ? Math.round(Math.min(geo.H * .23, geo.line * (parseFloat(getComputedStyle(page).getPropertyValue('--title-air')) || 5) + 30 * geo.scale)) : Math.round(geo.H * .7);   // so the whole opening is seen: the empty lines over a name, and what stands over it, but in a low window the words come first; the first page is seen from its upper edge, and a part's name over it
  // The first line of the text itself after a chapter's properties: past the empty lines and a remark that stands before it.
  // Without one, the last line there is.
  function wordsFrom(props, s) {
    if (props >= s.end) return props; const doc = st().doc, end = doc.lineAt(s.end).number; let remark = false;
    for (let n = doc.lineAt(Math.max(props, saidTwice(st(), s)?.to ?? 0)).number + 1; n <= end; n++) { const t = doc.line(n).text; if (CALL.test(t)) remark = true; else if (!t.trim()) remark = false; else if (!(remark && t.startsWith('>'))) return doc.line(n).from; }
    return s.end;
  }
  function go(pos, { focus = true, to = pos, markTo = null, y, jumpFrom = null, immediate = false } = {}) {
    if (returnHome && !closingPanels) returnHome = null;
    coverSpot = null; besideSpot = null; cancelAnimationFrame(restoreFrame); restoreFrame = 0;
    pos = Math.min(pos, st().doc.length); const s = section(st(), indexAt(st(), pos)), opening = s && pos <= s.body, props = s && pos === s.body && to === pos && markTo == null ? propsEnd(st(), s) : 0; if (props) pos = to = wordsFrom(props, s);   // to the words below the properties and the name, which stay folded
    const a = { pos: opening ? s.pos : pos, caret: pos, opening: Boolean(opening), section: s ? { kind: s.kind, n: s.n } : null, how: { y: 'start', yMargin: y ?? (opening ? air(s) : geo.H * .3) } };
    const effects = [EditorView.scrollIntoView(a.pos, a.how)];
    if (markTo != null && markTo > pos) effects.push(LAND.of({ from: pos, to: Math.min(markTo, st().doc.length) }));
    view.dispatch({ selection: { anchor: pos, head: Math.min(to, st().doc.length) }, effects }); aim(a); if (focus) view.focus();
    let toldNow = false;
    if (jumpFrom != null && ctx.push) {
      const from = stateAt(jumpFrom), dest = stateAt(pos);
      if (from && dest && (from.hash !== dest.hash || Math.abs(pos - jumpFrom) > 120)) {
        ctx.push(dest.hash, { state: dest.state, from });
        clearTimeout(telling); tellNow(); toldNow = true;
      }
    }
    if (immediate && !toldNow) { clearTimeout(telling); tellNow(); }
  }
  // Coming to the writing with Tab, the caret is where you see it.
  function sight() { if (dead || !shown()) return; const pos = st().selection.main.head, r = view.coordsAtPos(pos), box = page.getBoundingClientRect(); if (r && r.top >= box.top && r.bottom <= box.bottom) return; const a = { pos, how: { y: 'start', yMargin: geo.H * .42 } }; view.dispatch({ effects: EditorView.scrollIntoView(a.pos, a.how) }); aim(a); }
  let restoreFrame = 0;
  function wordPlace() {
    if (view && shown()) {
      const r = view.scrollDOM.getBoundingClientRect();
      if (r.height > 0) {
        const probeY = r.top + Math.min(r.height * 0.25, 160);
        const pos = view.posAtCoords({ x: r.left + r.width / 2, y: probeY }, false);
        if (pos != null) {
          const p = Math.min(pos, st().doc.length);
          const c = view.coordsAtPos(p);
          const s = section(st(), indexAt(st(), p));
          if (c && s) return { kind: s.kind, n: s.n, at: Math.max(0, p - s.pos), screenY: c.top - r.top };
        }
      }
    }
    const { from, off } = stood(), s = section(st(), indexAt(st(), from));
    return s ? { kind: s.kind, n: s.n, at: Math.max(0, from - s.pos), off } : null;
  }
  function wordPlacePos(place) {
    if (!place || !view) return null;
    const s = sectionOf(st(), place.kind, place.n);
    return s ? Math.min(s.end, s.pos + place.at) : null;
  }
  function mapWordPlace(p, u) {
    if (!p || !u.docChanged || u.transactions.some((t) => t.annotation(structural))) return p;
    const oldS = sectionOf(u.startState, p.kind, p.n), newS = sectionOf(u.state, p.kind, p.n);
    if (!oldS || !newS) return p;
    const mapped = u.changes.mapPos(Math.min(oldS.end, oldS.pos + p.at), 1);
    return { ...p, at: Math.max(0, Math.min(newS.end - newS.pos, mapped - newS.pos)) };
  }
  function restoreWordPlace(place, { uncut = false } = {}) {
    if (!place || !view) return;
    const s = sectionOf(st(), place.kind, place.n);
    if (!s) return;
    const pos = Math.min(s.end, s.pos + place.at);
    cancelAnimationFrame(aiming); aimed = null;
    cancelAnimationFrame(restoreFrame); restoreFrame = 0;
    const yMargin = Math.max(0, Math.round(place.screenY ?? 0));
    let tries = 0, steady = 0, heldHeading = false;
    const setTop = () => {
      if (dead || !view || !shown()) return false;
      const cur = sectionOf(st(), place.kind, place.n);
      if (!cur) return false;
      const p = Math.min(cur.end, cur.pos + place.at);
      if (p < view.viewport.from || p > view.viewport.to) {
        view.dispatch({ effects: EditorView.scrollIntoView(p, { y: 'start', yMargin }) });
      }
      const c = view.coordsAtPos(p);
      let diff = 0;
      if (place.screenY != null && c) {
        const r = view.scrollDOM.getBoundingClientRect();
        const delta = (c.top - r.top) - place.screenY;
        diff = Math.abs(delta);
        if (diff >= 1) view.scrollDOM.scrollTop += delta;
      } else {
        const target = view.lineBlockAt(p).top + inset() + (place.off || 0) * geo.line;
        diff = Math.abs(target - view.scrollDOM.scrollTop);
        if (diff >= 1) view.scrollDOM.scrollTop = target;
      }
      if (uncut && keepHeadingInView()) { heldHeading = true; return true; }
      anchored = { ...stood(), top: view.scrollDOM.scrollTop };
      return diff < 1 && p >= view.viewport.from && p <= view.viewport.to;
    };
    const settle = () => {
      restoreFrame = 0;
      if (dead || !view || heldHeading) return;
      view.requestMeasure();
      const ok = setTop();
      steady = ok ? steady + 1 : 0;
      if (!heldHeading && steady < 2 && ++tries < 8) restoreFrame = requestAnimationFrame(settle);
    };
    view.requestMeasure();
    if (pos < view.viewport.from || pos > view.viewport.to) {
      view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin }) });
    }
    setTop();
    if (!heldHeading) restoreFrame = requestAnimationFrame(settle);
  }
  let kept = null;
  const spot = () => {
    const head = st().selection.main.head, s = section(st(), indexAt(st(), head));
    return (kept = { sel: st().selection, selRef: s ? { kind: s.kind, n: s.n, at: Math.max(0, head - s.pos) } : null, place: wordPlace() });
  };
  function back(p) {
    let sel = p.sel;
    if (p.selRef) {
      const s = sectionOf(st(), p.selRef.kind, p.selRef.n);
      if (s && sel.main.empty) sel = EditorSelection.single(Math.min(s.end, s.pos + p.selRef.at));
    }
    if (p.place && sectionOf(st(), p.place.kind, p.place.n)) {
      view.dispatch({ selection: sel });
      restoreWordPlace(p.place);
      return;
    }
    go(sel.main.head, { focus: false, y: geo.H * .42 });
  }
  function hold() { const r = view.coordsAtPos(st().selection.main.head); if (r) view.scrollDOM.scrollTop += r.top - page.getBoundingClientRect().top - geo.H * .42; }

  // ---- what stays while you write ----
  let resting = 0, typing = 0; const away = (yes) => { if (root.classList.contains('away') !== yes) { root.classList.toggle('away', yes); ctx.quiet?.(yes); } };
  const busy = () => (contents?.open && !contents?.embedded) || people?.open || find?.open || versions?.open || desk?.sources.open || line.open || desk?.open || plans?.anyOpen?.() || Boolean(exportBox) || foot.classList.contains('saying') || foot.contains(document.activeElement);
  function wake() { away(false); clearTimeout(resting); clearTimeout(typing); typing = 0; }
  function wrote() { if (!typing && !root.classList.contains('away')) typing = setTimeout(() => { typing = 0; if (!dead && !busy()) away(true); }, REST); }
  root.addEventListener('pointerdown', () => { tabbed = false; }, true);
  let px = 0, py = 0; const onMove = (e) => { if (parked || e.pointerType === 'touch' || (e.pointerType === 'pen' && e.buttons)) return; /* a finger is never quite still: see onTap */ if (Math.abs(e.clientX - px) + Math.abs(e.clientY - py) > 6) { px = e.clientX; py = e.clientY; wake(); } }; document.addEventListener('pointermove', onMove, { passive: true });
  // A finger comes down without having moved. What it brings back can be pressed a moment later: the tap itself, and the second of a double one, belong to the page. Where there is no text under it, the caret stays.
  // On a slow computer the second one is heard late: what counts is when the finger came down.
  page.addEventListener('wheel', () => { if (type.lone) wake(); }, { passive: true });   // to read again what you wrote is to see it
  // What stands beside the page, and every control in the bar, the foot, or the way back, answers on the first press —
  // even while hidden or coming back into sight. A tap on the paper or hidden margin still only wakes the page.
  const CHROME = '#head, #ways, #rail-corner, #rail-edge, .read-foot, .read-thread, .way-back, .desk-panel, .page-panel, :not(html)[data-nav]';
  const onChrome = (e) => !!e.target?.closest?.(CHROME);
  let tapped = -Infinity; const twice = (e) => e.timeStamp - tapped < 500, hidden = (e) => root.classList.contains('away') || root.classList.contains('waking') || twice(e), onDown = (e) => { if (parked) return; if (onChrome(e)) { wake(); return; } if (hidden(e) && view?.hasFocus && !e.target.closest?.('.cm-content, .desk-beside :is(input, textarea)')) e.preventDefault(); }; document.addEventListener('mousedown', onDown, true);
  let waking = 0; const onTap = (e) => { if (parked) return; if (onChrome(e)) { wake(); return; } if (!root.classList.contains('away')) { if (e.detail && twice(e) && !e.target.closest?.('.cm-content, .desk-beside')) { e.preventDefault(); e.stopImmediatePropagation(); } return; } tapped = e.timeStamp; root.classList.add('waking'); clearTimeout(waking); waking = setTimeout(() => root.classList.remove('waking'), 500); wake(); }; document.addEventListener('click', onTap, true);

  // ---- contents, find, type ----
  const press = (b, yes) => b?.setAttribute('aria-expanded', String(yes)), refocus = (from) => { if (from?.isConnected && foot.contains(from)) from.focus({ preventScroll: true }); else view?.focus(); };
  // The panels at the left leave free the mark that hangs before a quotation (.ed-from), also where a scroll bar moves the page a little. The foot stands beside them (--panel).
  let rootPanel = null, rootWidth = 0;
  const leftRoom = () => { const g = geo, W = (rootWidth = root.clientWidth || g.W), w = Math.round(Math.min(340 * g.scale, Math.max(260 * g.scale, W * 0.24))); if (rootPanel !== w) { rootPanel = w; root.style.setProperty('--panel', w + 'px'); } return w; }; let contents = null, people = null, find = null, versions = null;
  // One rule for every left sheet of the writing page (Contents, History, Find, Sources):
  // - free margin: (W - M) / 2 >= P + GAP -> sheet stands clear of the words; no shift, full light.
  // - beside: otherwise, if W - P >= MIN_BESIDE -> column moves beside the sheet; full light.
  // - narrow: W - P < MIN_BESIDE -> sheet lies over the page, and the theme's veil dims it.
  const syncPanels = () => {
    const g = geo;
    const openLeft = Boolean((contents?.open && !contents?.embedded) || versions?.open || find?.open || desk?.sources?.open);
    if (!openLeft || !g) {
      root.classList.remove('panel-beside', 'panel-over', 'contents-open');
      return;
    }
    const W = root.clientWidth || rootWidth || g.W;
    const P = leftRoom();
    const M = (g.wide || g.measure || 640) + 12;
    const GAP = Math.round(24 * g.scale);
    const MIN_BESIDE = Math.round(420 * g.scale);
    const freeMargin = (W - M) / 2 >= P + GAP;
    const canBeside = !freeMargin && W - P >= MIN_BESIDE;
    const mustOver = !freeMargin && !canBeside;
    root.classList.toggle('panel-beside', canBeside);
    root.classList.toggle('panel-over', mustOver);
    root.classList.toggle('contents-open', Boolean(contents?.open && !contents?.embedded && canBeside));
  };
  const panelWidth = () => { rootWidth = root.clientWidth; contents?.resize(); people?.resize(); find?.resize(); versions?.resize(); desk?.sources.resize(); syncPanels(); };
  let exportBox = null, exportPress = null, exportGen = 0;
  function closeExport(quiet) {
    exportGen++;
    if (!exportBox) return;
    exportPress?.destroy?.(); exportPress = null;
    exportBox.remove(); exportBox = null;
    page.inert = foot.inert = dock.inert = false;
    if (beside?.el) beside.el.inert = false;
    if (!quiet) view?.focus();
  }
  async function openExport() {
    if (!view || exportBox) return;
    shut(null); wake();
    const gen = ++exportGen;
    const closeBtn = h('button', { type: 'button', class: 'desk-export-close', onclick: () => closeExport() }, 'Close');
    const body = h('div', { class: 'desk-export-body' });
    exportBox = h('div', { class: 'desk-export', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Export' }, h('div', { class: 'desk-export-head' }, closeBtn), body);
    page.inert = foot.inert = dock.inert = true;
    if (beside?.el) beside.el.inert = true;
    root.append(exportBox);
    closeBtn.focus({ preventScroll: true });
    try {
      const [{ makePress }, { nameOfCitationStyle }, { handLine, handMark }] = await Promise.all([
        import('../desk/press.js'),
        import('../desk/copy-quote.js'),
        import('../js/whole.js'),
        partSheet('press'),
      ]);
      if (dead || gen !== exportGen || !exportBox) return;
      const cur = (ctx.A.manuscripts || []).find((m) => m.id === ms.id) || ms;
      const url = '/api/manuscripts/' + encodeURIComponent(ms.id);
      const table = (async () => {
        const p = (await ctx.api('GET', '/api/scholar/projects').catch(() => ({ projects: [] }))).projects?.find((x) => x.manuscriptId === ms.id);
        if (!p) return null;
        const u = '/api/scholar/projects/' + encodeURIComponent(p.id), data = await ctx.api('GET', u + '/table').catch(() => null);
        return data?.rows?.length && data?.columns?.length ? { url: u, data } : null;
      })();
      const cites = (async () => {
        const [c, styles] = await Promise.all([
          ctx.api('POST', url + '/citations', {}).catch(async (e) => { if (![400, 404].includes(e.status)) return { works: [] }; return { ...await ctx.api('POST', url + '/citations', { style: 'chicago-note-bibliography' }).catch(() => ({ works: [] })), gone: true }; }),
          ctx.api('GET', '/api/styles').catch(() => []),
        ]);
        return c?.works?.length ? { style: c.style, gone: c.gone, styles: (styles || []).map((s) => [s.id, nameOfCitationStyle(s)]) } : null;
      })();
      exportPress = makePress({
        host: body, table, cites, line: handLine, mark: handMark,
        parts: new Set((cur.chapters || []).filter((c, i, all) => c.file && c.part != null && c.part !== all[i - 1]?.part && all.some((x) => x.part !== c.part)).map((c) => c.file)),
        first: null, only: null, last: now()?.n || null,
        written: () => draft.save().catch(() => false),
        ms: { id: ms.id, title: cur.title || ms.title, kind: cur.kind || '', byline: cur.byline || '', chapters: (cur.chapters || []).map((c, i) => ({ n: c.n, file: c.file, title: c.title || (essay ? 'Untitled' : 'Chapter ' + (i + 1)) })) },
        store, light: () => ctx.light?.() || 'day', still: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
        sign: async (byline) => { await ctx.api('PATCH', url, { byline }); cur.byline = byline; },
        restyle: async (style) => { await ctx.api('PATCH', url, { style }); cur.style = style; store.set('citation.style', style); },
      });
      if (exportBox.contains(document.activeElement) || document.activeElement === document.body) {
        (exportPress.focus?.() || closeBtn).focus?.({ preventScroll: true });
      }
    } catch {
      if (exportBox && gen === exportGen) body.replaceChildren(h('p', { class: 'desk-gone' }, 'Export could not be opened.'));
    }
  }
  const line = makeTypeLine({ host: root, face: faceOptions, more: () => aloud?.choice(), get: () => type, choices: [['curl', 'Curly quotes'], ['held', 'Hold the line'], ['lone', 'Only the paragraph'], ...(ctx.near ? [['near', 'While you write']] : [])], set: (t) => { const c = t.curl !== type.curl; type = { ...type, ...t }; store.set('type.studio', type); if (c) ed.setCurl(type.curl); desk?.near.retune(); dress(); if (type.held) requestAnimationFrame(hold); }, onClose: (from) => { press(buttons.type, false); refocus(from); } });
  let returnHome = null, closingPanels = false;
  function leaveToHome(what) {
    if (closingPanels || !returnHome || returnHome.panel !== what) return false;
    const homeHash = returnHome.hash;
    returnHome = null;
    ctx.backFromPanel?.(homeHash);
    return true;
  }
  const shut = (but) => {
    const was = closingPanels;
    closingPanels = true;
    try {
      asked = null; pendingKeys = []; sides?.still(); closeExport(true);
      if (but !== contents && !contents?.embedded) contents?.close();
      if (but !== people) people?.close();
      if (but !== find) find?.close();
      if (but !== versions) versions?.close();
      
      if (but !== line) line.close();
      if (but !== desk?.sources) desk?.sources.close();
      if (but !== desk?.suggest) desk?.suggest.close();
    } finally { closingPanels = was; syncPanels(); }
  };
  const work = draft => { if (desk) { returnHome = null; ctx.letGo?.(); shut(null); wake(); onPage(() => draft ? desk.asked.draft(draft) : desk.asked.begin()); } };
  const uncover = () => { returnHome = null; asked = null; pendingKeys = []; const was = closingPanels; closingPanels = true; try { people?.close(true); versions?.close(); } finally { closingPanels = was; } }, onPage = (fn) => { uncover(); fn(); };
  // Whatever changes the words, or goes to a place in them, does it where you can see it. Not the words of a note you had just written, nor what comes from the archive.
  const seen = (t) => (t.docChanged || t.selection || t.isUserEvent('suggestion')) && t.annotation(Transaction.addToHistory) !== false && !['input.note', 'delete.note', 'structure.kept'].some((x) => t.isUserEvent(x));
  // People, Versions, Days and the second chapter are fetched when you first open them, or once the Studio has stood open for a
  // moment. Until one is there nothing on the page changes; its key pressed again opens it once, and whatever else you do holds.
  let later = {}, asked = null, pendingKeys = []; const fetched = (load, make) => { let coming = null; return () => coming ??= load().then((m) => { if (!dead) make(m); }).catch((e) => { coming = null; throw e; }); };
  const still = (mine) => asked === mine && !dead, soon = () => { if (!dead) for (const f of [...Object.values(later), beside?.prepare]) f?.().catch(() => { /* asked for again when you open it */ }); };
  function flushPending(queued) {
    if (!queued.length) return;
    const at = document.activeElement;
    if (!at || !root.contains(at) || view?.contentDOM.contains(at) || !at.matches?.('input:not([type=button]):not([type=checkbox]):not([type=radio]), textarea')) return;
    const end = at.value.length;
    at.value += queued.join('');
    at.setSelectionRange(end + queued.length, end + queued.length);
    at.dispatchEvent(new Event('input', { bubbles: true }));
  }
  let coverSpot = null, switchingCover = false;
  const COVER_NAV_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
  const onCoverWheel = (e) => { if (coverSpot && view?.scrollDOM.contains(e.target)) coverSpot = null; };
  const onCoverTouch = (e) => { if (coverSpot && view?.scrollDOM.contains(e.target)) coverSpot = null; };
  const onCoverPointer = (e) => { if (coverSpot && view && (e.target === view.scrollDOM || e.target === page)) coverSpot = null; };
  const onCoverKey = (e) => {
    if (!coverSpot || !view || !COVER_NAV_KEYS.has(e.key)) return;
    if (e.target?.closest?.('input, textarea')) return;
    const inPanel = e.target?.closest?.('.desk-panel, .people-page');
    if (inPanel && !(e.ctrlKey || e.metaKey)) return;
    coverSpot = null;
  };
  document.addEventListener('wheel', onCoverWheel, { capture: true, passive: true });
  document.addEventListener('touchstart', onCoverTouch, { capture: true, passive: true });
  document.addEventListener('touchmove', onCoverTouch, { capture: true, passive: true });
  document.addEventListener('pointerdown', onCoverPointer, { capture: true, passive: true });
  document.addEventListener('mousedown', onCoverPointer, { capture: true, passive: true });
  document.addEventListener('keydown', onCoverKey, { capture: true });
  function toggle(what, by, more, opts) {
    if (what === 'days' || what === 'history') what = 'versions';
    if (!view) return; asked = null; pendingKeys = [];
    const isCover = what === 'people' || what === 'versions';
    if (isCover && !coverSpot && !people?.open && !versions?.open) coverSpot = wordPlace();
    if (later[what] && !{ people, versions }[what]) {
      if (view.hasFocus) view.contentDOM.blur();
      else if (document.activeElement && page.contains(document.activeElement)) document.activeElement.blur();
      const mine = asked = {};
      later[what]().then(() => {
        if (!still(mine)) return;
        const queued = pendingKeys.splice(0);
        toggle(what, by, more, opts);
        flushPending(queued);
      }, () => {
        if (!still(mine)) return;
        asked = null; pendingKeys = []; coverSpot = null;
        say((what === 'versions' ? 'History' : buttons[what]?.textContent || (what[0].toUpperCase() + what.slice(1))) + ' could not be opened.');
        if (document.activeElement === document.body) view.focus();
      });
      return;
    }
    const x = { contents, people, find, versions, type: line, sources: desk?.sources, suggest: desk?.suggest }[what]; if (!x) return;
    if (what === 'contents' && contents.embedded) { wake(); ctx.reveal?.(); if (more === 'notes') contents.setTab('notes', true); else if (more) contents.show(by, more); else contents.focus(); return; }
    if (x.open && !more) {
      if (opts?.open) { wake(); x.el?.focus?.({ preventScroll: true }); return; }
      return x.close();
    }
    if (returnHome && returnHome.panel !== what) returnHome = null;
    if (isCover) switchingCover = true;
    shut(x);
    switchingCover = false;
    wake(); x.show(by, more); press(buttons[what], true); syncPanels();
  }

  // ---- a page with nothing on it but your lines ----
  // Everything else keeps its room and is only out of sight, so nothing on the page moves. What you call for comes, and goes
  // again; a message that your words are not saved is still told.
  const heard = h('div', { class: 'only-heard', role: 'status' }); root.append(heard); let only = null;
  const openNow = () => Object.entries({ contents: contents?.embedded ? null : contents, find, versions, sources: desk?.sources, suggest: desk?.suggest, type: line }).find(([, x]) => x?.open)?.[0];
  function onlyPage(yes = !only) {
    if (!view || yes === !!only) return; if (yes) {
      const held = document.activeElement, panel = openNow(), book = !!beside?.open;
      shut(null); plans?.closeAll(); selection?.hide(); desk?.asked.close(); if (book) stand(false); only = { held, panel, book }; root.classList.add('only'); ctx.only?.(true); view.focus(); const a = { pos: st().selection.main.head, how: { y: 'nearest', yMargin: 0 } }; view.dispatch({ effects: EditorView.scrollIntoView(a.pos, a.how) }); aim(a);
      if (store.get('only.told', false)) heard.textContent = 'Only the page. Esc brings the rest back.'; else { store.set('only.told', true); say('Esc brings the rest back.'); }
    } else {
      const { held, panel, book } = only; only = null; root.classList.remove('only', 'aside'); ctx.only?.(false); wake(); if (book) stand(true); shut(null); if (panel) toggle(panel);
      const there = held?.isConnected && root.contains(held) && held.getClientRects().length ? held : null; if (panel && there) there.focus({ preventScroll: true }); else view.focus(); heard.textContent = 'Everything is back.';
    }
    desk?.seat(); selection?.later();   // what can be done with a citation, or with the words you chose, stands where it can be seen now
  }
  // What is out of sight takes no focus, and a note needs it before the first letter: the margins are there while you write in one.
  const aside = () => { if (only) root.classList.add('aside'); }, clear = EditorView.scrollMargins.of(() => (only ? { top: EDGE, bottom: EDGE } : { top: SOFT, bottom: SOFT })); /* the line you write is never in the soft edge */ page.addEventListener('focusin', (e) => { if (view?.contentDOM.contains(e.target)) root.classList.remove('aside'); });
  // Esc closes what you called for, and only then the page alone.
  root.addEventListener('keydown', (e) => { if (!only || e.key !== 'Escape' || e.defaultPrevented || ctx.over?.(e)) return; e.preventDefault(); e.stopPropagation(); if (plans?.anyOpen?.()) { plans.closeAll(); view.focus(); } else if (openNow()) { shut(null); view.focus(); } else onlyPage(false); });

  // ---- a book beside it, or another chapter ----
  const refs = (id, pos, state) => String(numberOf(id, pos, state, desk?.printed) || id);
  const leaf = { of: st, geo: () => geo, at: () => { const p = st().selection.main.head, r = view.coordsAtPos(p), b = page.getBoundingClientRect(); return r && r.top >= b.top && r.bottom <= b.bottom ? p : stood().from; }, go: (pos) => go(pos), name: (s) => nameOf(s), over: (s) => over(s.i, st()), within: (s) => { const e = s.kind === 'chapter' && sections(st()).findLast((x) => x.kind === 'part' && x.i < s.i); return e ? nameOf(e) : draft.meta.title || ms.title; }, set: { label: over, unnamed: generic, titled, refs, picture: (...a) => desk?.pictures.draw(...a) }, lang: ms.lang || 'en', kept: 'second.' + ms.id, ms: ms.id, get essay() { return essay ? draft.meta.title || ms.title : ''; } };
  const chapterNotes = () => {
    if (!view || !draft) return Promise.resolve([]);
    const s = now();
    if (!s || s.kind !== 'chapter') return Promise.resolve([]);
    const sum = draft.more.get(s.n)?.summary || '';
    const haystack = [s.title || '', sum, bodyOf(st(), s)].join('\n');
    const others = (ctx.A.manuscripts || []).map((m) => m.id).filter((id) => id !== ms.id).slice(0, 12);
    return ctx.api('POST', '/api/studio/notes', { id: ms.id, title: s.title || '', haystack, others, everywhere: true })
      .then((r) => (r?.notes || []).map((n) => ({ name: n.title || String(n.path || '').split('/').pop().replace(/\.md$/i, ''), by: 'This chapter', note: n.path })))
      .catch(() => []);
  };
  const bookNotes = () => {
    if (!draft) return Promise.resolve({ folders: [], notes: [] });
    return ctx.api('POST', '/api/studio/notes', { id: ms.id, find: true })
      .then((r) => {
        const roots = r?.belongs?.folders || [];
        const rel = (folder) => {
          let label = folder || '';
          for (const root of roots) {
            const prefix = root.replace(/\/+$/, '') + '/';
            if (label.toLowerCase() === root.toLowerCase()) { label = root.split('/').pop() || root; break; }
            if (label.toLowerCase().startsWith(prefix.toLowerCase())) { label = label.slice(prefix.length); break; }
          }
          return label || (folder ? folder.split('/').pop() : '');
        };
        const notes = (r?.notes || []).map((n) => {
          const folder = n.folder || '', label = rel(folder), tier = isOldPaper(folder, roots) ? 2 : folderTier(folder, roots);
          const name = n.title || String(n.path || '').split('/').pop().replace(/\.md$/i, '');
          return { name, by: label, note: n.path, folder, tier, opening: n.opening || '', own: true };
        }).sort((a, b) => a.tier - b.tier || a.by.localeCompare(b.by, undefined, { numeric: true }) || a.name.localeCompare(b.name, undefined, { numeric: true }));
        return { folders: roots, notes };
      })
      .catch(() => ({ folders: [], notes: [] }));
  };
  let asideOrder = [];
  const noteAside = (kind) => { asideOrder = [...asideOrder.filter((k) => k !== kind), kind]; };
  function closeLastAside() {
    const live = { ask: () => Boolean(desk?.asked?.open), beside: () => Boolean(beside?.open) };
    for (let i = asideOrder.length - 1; i >= 0; i--) {
      const k = asideOrder[i];
      if (!live[k]?.()) { asideOrder.splice(i, 1); continue; }
      asideOrder.splice(i, 1);
      if (k === 'ask') { desk.asked.close(); view?.focus(); return true; }
      if (k === 'beside') { beside.close(); view?.focus(); return true; }
    }
    if (live.ask()) { desk.asked.close(); view?.focus(); return true; }
    if (live.beside()) { beside.close(); view?.focus(); return true; }
    return false;
  }
  const beside = ctx.reader && makeBeside({ project: ms.id, page: leaf, host, root, ctx: ctx.reader, store, chapterNotes, bookNotes, onBeforeResize: captureBesideSpot, onNoteCreated: () => contents?.refreshNotes?.(), scale: () => ctx.scale?.() || 1, get: () => draft.meta.beside, set: (v) => draft.patch({ beside: v }).catch(() => say('It could not be kept for next time.')), quote: (q) => desk?.quote ? desk.quote(q) : take(q), onClose: (from) => { press(buttons.beside, beside.open); store.set('beside.' + ms.id, beside.open); refocus(from); } });
  function readAt(id, to, opts) { if (beside.editing?.() || (opts?.focus === false && beside.whole?.())) return; if (opts?.focus !== false) shut(null); wake(); noteAside('beside'); besides(() => beside.at(id, to, opts)); press(buttons.beside, true); store.set('beside.' + ms.id, true); }
  // What a link in the page names stands beside it: your note, or the chapter it has become.
  async function follow(target) {
    if (/^(https?|mailto):/i.test(target)) { window.open(target, '_blank', 'noopener'); return; }
    let r; try { r = await ctx.api('GET', '/api/notes/resolve?' + new URLSearchParams({ target })); } catch { return say('That note could not be looked for.'); }
    if (dead) return; const path = r.resolvedPath, [id, n] = r.chapter?.id.split('/') || [];
    const called = target.split('#')[0].trim().toLowerCase(), own = !path && !id && called && sections(st()).find((x) => x.kind === 'chapter' && x.title.trim().toLowerCase() === called);   // a chapter you have made here
    if (own && beside) { shut(null); wake(); noteAside('beside'); besides(() => beside.bring({ chapter: own.n })); press(buttons.beside, true); store.set('beside.' + ms.id, true); return; }
    if (!path && !id) return say(`No note is called ${target.split('#')[0].split('/').pop() || target}.`);
    if (!beside || (!path && id !== ms.id)) return ctx.go(path ? '#human-memory/n/' + path.split('/').map(encodeURIComponent).join('/') : '#studio/' + r.chapter.id);
    shut(null); wake(); noteAside('beside'); besides(() => beside.bring(path ? { note: path } : { chapter: Number(n) })); press(buttons.beside, true); store.set('beside.' + ms.id, true);
  }
  // Opened or closed by another hand than yours: you go on typing where you were. True if that changed anything. both: only
  // where there is room for the book and the page, as when the Studio opens. The room is measured around the Studio: what the
  // book comes back for still takes some of it.
  function stand(yes, both = false) { if (!view || !beside || beside.open === yes || (yes && both && host.parentElement.clientWidth < 1000 * (ctx.scale?.() || 1))) return false; const held = document.activeElement, there = beside.el.contains(held); if (yes) next(null, there); else beside.close(); if (!there) held?.focus?.({ preventScroll: true }); return true; }
  function next(by, to) { if (!view) return; if (beside.open) { beside.close(); return ctx.announce?.('The notes are closed.'); } shut(null); wake(); noteAside('beside'); besides(() => beside.show(by, to)); press(buttons.beside, true); store.set('beside.' + ms.id, true); }
  // A quotation goes in where the caret is: within the line when it is short, on its own when it is long or verse.
  function take({ text }) {
    const long = /\n/.test(text) || text.split(/\s+/).length > 40; let at = st().selection.main.to; const s = section(st(), indexAt(st(), at)); if (s.kind !== 'chapter') return say('A part has no text of its own.'); let gap = ''; if (at < s.body) ({ at, gap } = begun(st(), s)); let insert = '“' + text + '”';
    if (long) { gap = ''; at = Math.max(s.body, st().doc.lineAt(at).to); const before = st().sliceDoc(Math.max(s.body, at - 2), at), after = st().sliceDoc(at, Math.min(s.end, at + 2)); insert = (at === s.body || before === '\n\n' ? '' : before.endsWith('\n') ? '\n' : '\n\n') + text.split('\n').map((l) => l.trim() ? '> ' + l : '>').join('\n') + (after && !after.startsWith('\n') ? '\n\n' : ''); }
    else if (/[\p{L}\p{N},;:.]/u.test(st().sliceDoc(Math.max(s.body, at - 1), at))) insert = ' ' + insert;
    view.dispatch({ changes: { from: at, insert: insert + gap }, selection: { anchor: at + insert.length }, userEvent: 'input.quote', scrollIntoView: true }); view.focus(); ctx.announce?.('Quoted ' + quoted(text));
  }

  // An agent may open the contents, or close them.
  let set = null, laid = null; function arranged() { const a = ctx.aim?.(ms.id) || null; if (a !== laid) { laid = a; noteDay(); tell(); contents?.sums(); } const want = ctx.chapters?.() || null; if (want === set) return; set = want; if (want === 'open' && !contents.open) toggle('contents'); else if (want === 'folded') contents.close(); }

  // A name nobody has written yet is seen as a faint "Chapter 1"; what you write there becomes the name, so it is said when you come to it.
  let nameless = null; const naming = () => { const s = now(), at = st().selection.main.head; return s && !s.title.trim() && at >= s.pos && at <= s.head ? s : null; };
  function atName(anew) { const s = naming(), k = s && s.kind + s.n; if (s && view.hasFocus && (anew || k !== nameless)) ctx.announce?.(essay && s.kind === 'chapter' ? 'Its name' : 'The name of ' + generic(s.i, st())); nameless = k; }

  const entitle = (title) => draft.patch({ title }).catch(() => say('The title could not be saved.'));
  // ---- keys ----
  const doing = {
    'alt+h': () => ctx.go?.('#studio/' + ms.id + '/home'), 'alt+m': () => ctx.go?.('#studio/' + ms.id + '/table'), 'alt+c': () => toggle('contents'), 'alt+i': () => { const s = now(); if (s?.kind === 'chapter') plans?.toggle(s.n, true); }, 'alt+o': () => toggle('people'), 'alt+v': () => toggle('versions'), 'alt+j': () => toggle('versions'), 'alt+s': () => toggle('sources'), 'alt+g': () => toggle('suggest'), 'alt+k': () => work(), 'alt+b': () => next(), 'alt+y': () => toggle('type'), 'mod+f': () => find.open ? find.focus() : toggle('find'), 'mod+h': () => find.open ? find.swap() : toggle('find', null, 'replace'), 'mod+alt+r': () => find.open ? find.swap() : toggle('find', null, 'replace'), 'mod+alt+m': () => onPage(() => sides.note()), 'mod+alt+f': () => onPage(() => sides.foot()), 'mod+alt+p': () => onPage(() => desk?.pictures.choose()), 'alt+z': () => desk?.pictures.look(), 'alt+w': () => { onlyPage(false); desk?.near.open(); }, 'alt+a': () => ctx.ask?.(), ...(ctx.voice && { 'alt+r': () => aloud?.press() }),
    'mod+g': (back) => onPage(() => find.next(back ? -1 : 1)), 'f3': (back) => onPage(() => find.next(back ? -1 : 1)), 'mod+s': () => { contents?.commit(); const bad = draft.trouble; draft.save(true).then((kept) => kept && !bad && !dead && ctx.announce?.('Saved.')); }, 'mod+enter': () => splitHere(true), 'alt+pageup': () => contents.leap(-1) || onPage(() => step(-1)), 'alt+pagedown': () => contents.leap(1) || onPage(() => step(1)),
  };
  const step = (d) => { const l = sections(st()), i = now()?.i ?? 0, s = l[i + d]; if (s) { sides?.soon(true); go(s.kind === 'chapter' ? s.body : s.name, { immediate: true }); if (!naming()) ctx.announce?.(nameOf(s)); } };
  // In a panel Tab goes round, as it does in Search: past the end of the window the keyboard would be nowhere. What the foot offers just now, like Undo, belongs to it.
  function round(e) {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return false;
    const offers = [...status.querySelectorAll('button')], at = e.target, i = offers.indexOf(at), el = i >= 0 ? opened() : at.closest?.(PANELS); if (!el || (i >= 0 && offers[i + (e.shiftKey ? -1 : 1)])) return false; const all = stops(el);
    const way = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING, inside = i < 0; if (inside && all.some((x) => at.compareDocumentPosition(x) & way)) return false;   // the window's own way
    const to = (inside && offers.at(e.shiftKey ? -1 : 0)) || (e.shiftKey ? all.at(-1) : all[0]); if (!to) return false; to.focus(); return true;
  }
  function key(e) {
    if (dead || !view || (e.target.closest?.('.faces') && !e.altKey && !e.ctrlKey && !e.metaKey) || ctx.over?.(e) || (e.key.length === 1 && e.getModifierState?.('AltGraph'))) return false; /* AltGr types a sign */
    if (e.key === 'Escape' && menuOpen()) { closeMenu(); return true; }
    if (exportBox) { if (exportPress?.key?.(e)) return true; if (e.key === 'Escape') { closeExport(); return true; } if (round(e)) return true; return !exportBox.contains(e.target); }
    if (selection?.key(e)) return true;
    if (desk?.pictures.key(e)) return true; if (macsPress(e)) return false;
    if (asked) {
      if (e.key === 'Escape') { asked = null; pendingKeys = []; if (document.activeElement === document.body) view.focus(); return true; }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing && (document.activeElement === document.body || document.activeElement === root)) {
        if (e.key === 'Backspace') { pendingKeys.pop(); return true; }
        if (e.key.length === 1) { pendingKeys.push(e.key); return true; }
      }
    }
    if (round(e)) return true;
    if (optionWrites(e) && (e.key.length === 1 || e.key === 'Dead')) return false; if (beside?.key(e)) return true; if (beside?.holds(e)) return false;
    const alt = altKey(e), cap = e.altKey && e.metaKey && /^Key([A-Z])$/.exec(e.code || '')?.[1];   // ⌥ changes what a Mac says even beside ⌘
    const k = alt ? 'alt+' + alt : [(e.ctrlKey || e.metaKey) && 'mod', e.altKey && 'alt', (cap || e.key).toLowerCase()].filter(Boolean).join('+');
    if (e.key === 'Escape' && !e.target.closest?.('.tp-names')) {
      if (line.open) { line.close(); return true; }
      if (desk?.suggest?.open) { desk.suggest.close(); return true; }
      const ownEsc = [contents?.embedded ? null : contents?.el, people?.el, find?.el, versions?.el, versions?.then, desk?.sources?.el, desk?.asked?.el].some((el) => el?.contains?.(e.target)) || Boolean(e.target.closest?.('.ch-plan-slot'));
      if (!ownEsc) {
        const cover = [people, versions, desk?.sources, contents?.embedded ? null : contents].find((x) => x?.open);
        if (cover) { (cover.dismiss || cover.close)(); return true; }
        if (root.contains(e.target)) {
          if (!only && (sides?.hush(e.target) || desk?.near.hush(e.target))) return true;
          if (desk?.near.holds(e.target)) return false;
          if (desk?.citingOpen) return false;
          if (desk?.hushSuggestion?.()) return true;
          const { main } = st().selection, chose = !only && e.target === view.contentDOM && !main.empty;
          if (chose) { view.dispatch({ selection: { anchor: main.head } }); if (root.classList.contains('away')) wake(); return true; }
        }
        if (find?.open) { find.close(true); return true; }
        if (!only && closeLastAside()) { wake(); return true; }
        if (e.target === document.body) {
          if (only) { onlyPage(false); return true; }
          if (sides?.hush(page)) return true;
          return false;
        }
        if (root.contains(e.target)) {
          if (!only && root.classList.contains('away')) { wake(); return view.hasFocus; }
          setTimeout(() => { const s = now(); if (!dead && s && document.activeElement === document.body) ctx.announce?.(nameOf(s)); });
        }
      }
      return false;
    }
    if (k === 'alt+arrowleft' && !optionWrites(e) && !history.state?.besideNote && goBack()) return true;
    if (k === 'alt+o' || k === 'alt+j' || k === 'alt+v' || k === 'alt+s') {
      const ownPanel = { 'alt+o': people, 'alt+j': versions, 'alt+v': versions, 'alt+s': desk?.sources }[k];
      const inOwnPanel = Boolean(ownPanel?.open && (ownPanel.el?.contains(e.target) || ownPanel.then?.contains(e.target)));
      const menuUp = Boolean(e.target?.closest?.('.menu, [role="menu"]') || document.querySelector('.menu:not([hidden]), [role="menu"]:not([hidden])'));
      if (menuUp) return false;
      if (!inOwnPanel && e.target?.closest?.('input, textarea, select')) return false;
    }
    const back = e.shiftKey && (k === 'f3' || k === 'mod+g'); if (!doing[k] || (e.shiftKey && !back) || (k === 'mod+enter' && !view.hasFocus)) return false; desk?.pictures.back(); doing[k](back); return true;   // a chapter begins where you write; in a panel or a note the same keys are theirs
  }
  let tabbed = false; const onKey = (e) => { if (parked) return; tabbed = e.key === 'Tab'; if (!e.defaultPrevented && key(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }; document.addEventListener('keydown', onKey, true);

  // ---- read aloud ----
  let aloud = null, draftVoice = null, voicePage = null, drawing = 0;
  function speaking() {
    const { voice } = ctx, near = foot.firstElementChild; if (!voice) return; const text = draftVoice = draftText({ id: ms.id, title: draft.meta.title || ms.title, lang: ms.lang, store, voice }); text.open(view);
    voicePage = draftPage({ voice, text, store, foot, view: () => view, bring(pos) { const a = { pos, how: { y: 'start', yMargin: geo.H * .3 } }; view.dispatch({ effects: EditorView.scrollIntoView(a.pos, a.how) }); aim(a); } });
    const { free } = voicePage; voicePage.free = () => { if (!voice.now?.on || voice.now.text.key !== text.key) uncover(); free(); };   // begun or gone on with, it reads where you can follow it
    aloud = makeReading({ voice, text, say, page: voicePage, key: 'Alt R', root, near, onVoice() { if (line.open) line.draw(); } });
    spare.unshift(near.lastElementChild);   // Listen is the first to step aside, then Find: both have their keys
  }

  // ---- opening it ----
  let lastVisible = null;
  function refreshVisible() {
    if (!view || !shown()) return;
    const sc = view.scrollDOM.getBoundingClientRect();
    if (!sc.height) return;
    const cx = sc.left + sc.width / 2;
    const a = view.posAtCoords({ x: cx, y: sc.top + 4 }, false);
    const b = view.posAtCoords({ x: cx, y: sc.bottom - 4 }, false);
    if (a != null && b != null) lastVisible = { from: Math.min(a, b), to: Math.max(a, b) };
  }
  function checkEmptiedChapters(u) {
    if (!u.docChanged) return;
    const trs = (u.transactions || []).filter((t) => t.docChanged);
    if (!trs.length) return;
    const userEdit = trs.some((t) => (t.isUserEvent('delete') || t.isUserEvent('input')) && !t.isUserEvent('input.replace') && !t.isUserEvent('undo') && !t.isUserEvent('redo') && !t.annotation(structural));
    if (!userEdit) return;
    const oldSel = u.startState.selection.main;
    const selStart = section(u.startState, indexAt(u.startState, oldSel.from));
    const selEnd = section(u.startState, indexAt(u.startState, oldSel.to));
    const multiChapter = Boolean(selStart && selEnd && (selStart.kind !== selEnd.kind || selStart.n !== selEnd.n));
    const vis = lastVisible;
    const gone = [];
    for (const sOld of sections(u.startState)) {
      if (sOld.kind !== 'chapter') continue;
      if (!bodyOf(u.startState, sOld).trim()) continue;
      const sNew = sectionOf(u.state, 'chapter', sOld.n);
      if (!sNew || bodyOf(u.state, sNew).trim()) continue;
      const seenAll = !multiChapter && vis && sOld.body >= vis.from && sOld.end <= vis.to;
      if (!seenAll) gone.push(nameOf(sOld, u.startState));
    }
    if (!gone.length) return;
    draft?.persistUndo?.();
    const msg = `Emptied ${gone.join(', ')}.`;
    say(msg, { word: 'Undo', fn: () => { undo(view); view.focus(); } });
    ctx.announce?.(msg);
  }
  function update(u) {
    if (u.docChanged) returnHome = null;
    selection?.update(u);
    if (u.docChanged) beside?.follow(u);
    if (kept && u.docChanged) {
      kept.sel = kept.sel.map(u.changes);
      kept.place = mapWordPlace(kept.place, u);
      if (kept.selRef) kept.selRef = mapWordPlace(kept.selRef, u);
    }
    if (coverSpot && u.docChanged) coverSpot = mapWordPlace(coverSpot, u);
    if (besideSpot && u.docChanged) besideSpot = mapWordPlace(besideSpot, u);
    keepUp(u);
    if ((asked || versions?.covers) && u.transactions.some(seen)) uncover();
    else if (versions?.open && u.transactions.some((t) => (t.docChanged || t.isUserEvent('suggestion')) && seen(t))) uncover();
    if (u.docChanged && draft && chapterless()) queueMicrotask(aChapter); // an undo history kept from before it was so
    if (u.docChanged) { anchored = null; trackToday(u); }
    draft.changed(u); checkEmptiedChapters(u); draftVoice?.changed(u); if (aloud && !drawing) drawing = requestAnimationFrame(() => { drawing = 0; if (!dead) aloud.draw(); }); sides?.update(u); if (view && u.selectionSet) atName(); if (u.transactions.some((t) => t.scrollIntoView)) aim({ pos: st().selection.main.head, how: { y: 'nearest', yMargin: u.transactions.some((t) => t.isUserEvent('structure')) ? 96 : 5 } }); if (u.docChanged || u.selectionSet) { const s = now(); if (s && s.end - s.body < 60000) tellFoot(); tell(); }
    if (u.docChanged) {
      const orderChanged = u.startState.field(places).map((e) => e.kind + e.n).join(',') !== u.state.field(places).map((e) => e.kind + e.n).join(',');
      contents?.later(orderChanged);
      if (contents?.open) contents.sums();
      find?.later();
      if (u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete') || t.isUserEvent('undo') || t.isUserEvent('redo'))) { wrote(); voicePage?.wrote(); }
    }
    if (type.held && u.transactions.some((t) => t.isUserEvent('input') || t.isUserEvent('delete') || (t.isUserEvent('select') && !t.isUserEvent('select.pointer')))) requestAnimationFrame(() => !dead && !find.open && hold());
    refreshVisible();
  }
  // Words are kept chapter by chapter, so there is always one: the first is not yours to undo.
  const chapterless = () => !sections(st()).some((s) => s.kind === 'chapter');
  function aChapter() { if (dead || !chapterless()) return; const spec = add(st(), st().field(places).length - 1, 'chapter', draft.newN()); view.dispatch({ ...spec, annotations: [].concat(spec.annotations || [], Transaction.addToHistory.of(false)) }); }
  function showNote(s) {
    const path = typeof s === 'string' ? s : s.path;
    if (!beside) return ctx.go('#human-memory/n/' + path.split('/').map(encodeURIComponent).join('/'));
    shut(null); wake(); noteAside('beside'); besides(() => beside.bring({ note: path }, typeof s === 'string' ? undefined : s)); press(buttons.beside, true); store.set('beside.' + ms.id, true);
  }
  async function start() {
    measure(); draft = await openDraft(ms.id, { api: ctx.api, local: ctx.local, initialDraft: ctx.initialDraft, editingTitle: (state) => { if (!view || document.activeElement !== view.contentDOM) return null; const { head } = state.selection.main, s = section(state, indexAt(state, head)); return s && head >= s.pos && head <= s.head ? { kind: s.kind, n: s.n } : null; }, apply: (s) => view.dispatch(s), onTrouble: (t) => { hush(); if (!t) ctx.announce?.('Saved.'); }, onMeta: (m, others) => { if (named.textContent !== m.title) { named.textContent = m.title; if (view) { view.dispatch({ effects: RENAMED.of(null) }); tell(); } } if (draftVoice) draftVoice.title = m.title; ctx.kept?.(m); if (others) contents?.later(); }, onKept: () => ctx.unsaved?.(), onSaving: () => { resetHandIfNewDay(); savingHand = handAdded; }, onSaved: () => { savedHand = savingHand; noteDay(150); desk?.asked?.kept(); }, meet: (...a) => desk?.asked?.meet(...a) ?? null, onOutside: () => say('A chapter was changed somewhere else. Both texts are kept.') }); if (dead) return draft.close();
    desk = ctx.desk?.({ showNote, id: ms.id, root, essay, view: () => view, meta: () => draft.meta, patch: (what) => draft.patch(what), say, hush, saying: () => foot.classList.contains('saying'), words, announce: ctx.announce, printed: () => sides?.soon(), width: leftRoom, scale: () => geo.scale, see: (pos) => go(pos, { focus: false }), readAt, open: (what, more) => toggle(what, null, more), closed: (from, what = 'sources', opts) => { press(buttons[what], false); syncPanels(); if (opts?.stay) { returnHome = null; } else if (leaveToHome(what)) return; refocus(from); }, onAskOpen: () => noteAside('ask'), dock, narrow: () => geo.narrow, sides: () => sides, save: () => draft.save(), follow: () => draft.check(true), title: (n) => { const s = n && sectionOf(st(), 'chapter', n); return s ? nameOf(s) : draft.meta.title || ms.title; }, worked: (n) => { const label = 'Ask' + (n ? ' ' + n : ''); if (buttons.ask.textContent !== label) { buttons.ask.textContent = label; roomy(); } }, to: (pos) => { sides?.still(); onPage(() => go(pos)); }, told: (n) => { const hide = !n, label = n === 1 ? '1 edit' : `${n} edits`; if (buttons.suggest.hidden !== hide || buttons.suggest.textContent !== label) { buttons.suggest.hidden = hide; buttons.suggest.textContent = label; roomy(); } } }); await desk?.pictures.learn(draft.doc); if (dead) return;
    plans = makePlanCards({ msId: ms.id, api: ctx.api, draft, view: () => view, say, onOpen: () => { cancelAnimationFrame(aiming); cancelAnimationFrame(dressFrame); dressFrame = 0; dressing = false; aimed = null; anchored = null; }, scrollTo: (pos) => { const a = { pos, how: { y: 'start', yMargin: 48 } }; view.dispatch({ effects: EditorView.scrollIntoView(a.pos, a.how) }); aim(a); }, onPlansChange: () => { contents?.later(); if (/[?&]panel=plan(?:&|$)/.test(location.hash)) tell(); }, onReturnFocus: () => view?.focus() });
    class ChapterTail extends WidgetType {
      constructor(nextN, label) { super(); this.nextN = nextN; this.label = label; }
      eq(other) { return other.nextN === this.nextN && other.label === this.label; }
      toDOM() {
        const btn = h('button', {
          type: 'button',
          class: 'ch-tail-next',
          title: 'Next chapter: ' + this.label,
          'aria-label': 'Next chapter: ' + this.label,
          onmousedown: (e) => e.preventDefault(),
          onclick: (e) => {
            e.preventDefault(); e.stopPropagation();
            const target = sectionOf(st(), 'chapter', this.nextN);
            if (target) jumpChapter(target);
          },
        }, h('span', { class: 'ch-tail-title' }, this.label), h('span', { class: 'ch-tail-arrow', 'aria-hidden': 'true' }, ' →'));
        return h('div', { class: 'ch-tail' }, btn);
      }
      ignoreEvent() { return true; }
    }
    const buildTails = (state) => {
      const chs = sections(state).filter((x) => x.kind === 'chapter');
      if (chs.length < 2) return { deco: Decoration.none, sig: '' };
      const ranges = [], sigParts = [];
      for (let i = 0; i < chs.length - 1; i++) {
        const cur = chs[i], nxt = chs[i + 1];
        const hasWords = cur.end > cur.body && /\S/.test(state.doc.sliceString(cur.body, Math.min(cur.end, cur.body + 256)));
        if (!hasWords) continue;
        const label = nameOf(nxt, state);
        sigParts.push(`${cur.n}:${nxt.n}:${label}`);
        ranges.push(Decoration.widget({ widget: new ChapterTail(nxt.n, label), block: true, side: 1 }).range(cur.end));
      }
      return { deco: ranges.length ? Decoration.set(ranges, true) : Decoration.none, sig: sigParts.join('\n') };
    };
    const chapterTails = StateField.define({
      create: (state) => buildTails(state),
      update(val, tr) {
        if (!tr.docChanged) return val;
        if (tr.startState.field(places) !== tr.state.field(places)) return buildTails(tr.state);
        const rebuilt = buildTails(tr.state);
        if (rebuilt.sig !== val.sig) return rebuilt;
        return { deco: val.deco.map(tr.changes), sig: val.sig };
      },
      provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
    });
    ed = makeEditor({ parent: run, doc: draft.doc, undo: draft.undo, newN: () => draft.newN(), curl: type.curl, lang: ms.lang || 'en', label: over, unnamed: generic, titled, refs, cites: (state) => desk?.printed?.all(state), picture: desk?.pictures.draw, follow, onChange: update, extensions: [hits, landed, clear, lone, plans.ext, chapterTails, desk?.extensions || [], blank(() => ({ ...draft.meta, id: ms.id }))] }); view = ed.view;
    aChapter();
    selection = selectionBar({ root, view, say, enabled: () => !only && store.get('studio.selectionBar', true), ask: desk ? () => { shut(null); wake(); onPage(() => desk.asked.beginSelection()); } : null, note: () => onPage(() => sides.note()) });
    sides = makeSides({ printed: desk?.printed, press: desk?.press, placed: desk?.seat, seen: aside, view, page, dock, narrow: () => geo.narrow, remarks: () => ctx.remarks?.(ms.id) || [], letGo: () => ctx.letGo?.(), clear: () => shut(null), furniture: (P) => ctx.furniture?.(P), id: ms.id, opens: (what) => ctx.opens?.({ page }, what), title: () => { const s = now(); return s ? nameOf(s) : ''; } });
    sides.P.getEditorSelection = () => { const r = st().selection.main, seen = view.coordsAtPos(r.head), box = page.getBoundingClientRect(); let { from, to } = r, seenFrom = r.head; if (r.empty && !(seen && seen.top > box.top && seen.bottom < box.bottom)) seenFrom = from = to = view.posAtCoords({ x: box.left + box.width / 2, y: box.top + 2 * geo.line }, false); const s = section(st(), indexAt(st(), from)), open = struck(st().sliceDoc(s?.pos ?? 0, section(st(), indexAt(st(), to))?.end ?? st().doc.length), NOTES), told = (a, b) => open.slice(a - (s?.pos ?? 0), b - (s?.pos ?? 0)); if (r.empty) { const l = st().doc.lineAt(from), t = told(l.from, l.to), a = Math.max(t.lastIndexOf('. ', from - l.from - 1) + 1, 0), b = t.indexOf('. ', from - l.from); from = l.from + a; to = b < 0 ? l.to : l.from + b + 1; } sides.P.asked = r.empty ? Math.max(from, seenFrom) : from; const el = view.domAtPos(from).node, own = told(from, to), nth = own ? open.slice(0, from - (s?.pos ?? 0)).split(own).length : 0; return { nth, el: (el.nodeType === 1 ? el : el.parentElement).closest('.cm-line') || page, quote: bodyless(closed(own)), near: r.empty, block: null, textId: s ? chapterId(ms.id, s.n) : ms.id }; };
    view.contentDOM.addEventListener('pointerdown', () => { returnHome = null; });
    view.contentDOM.addEventListener('focus', () => { atName(true); if (tabbed) requestAnimationFrame(sight); });
    view.contentDOM.addEventListener('blur', () => { if (document.activeElement === view.contentDOM) return; draft.flushHeldTitle?.(); });
    const room = { ways: ctx.ways?.(ms.id) || [], everywhere: ctx.everywhere, host: root, page, view, draft, essay, width: leftRoom, go, back, spot, nameOf, generic, words, total, today, goals, want, share, noteDay, num, say, hush, announce: ctx.announce, meta: () => draft.meta, undo: () => undo(view), redo: () => redo(view) };
    contents = makeContents({
      ...room,
      msId: ms.id,
      api: ctx.api,
      home: '#studio/' + ms.id + '/home',
      embedded: Boolean(ctx.drawerHost),
      embedHost: ctx.drawerHost || null,
      projects: () => ctx.A.manuscripts || [],
      openProject: (id) => ctx.go?.('#studio/' + encodeURIComponent(id)),
      newProject: () => ctx.go?.('#studio/new'),
      openNote: (p) => {
        if (!beside) return ctx.go?.('#human-memory/n/' + p.split('/').map(encodeURIComponent).join('/'));
        if (!contents?.embedded && host.clientWidth < 1500 * (ctx.scale?.() || 1)) contents?.close(true);
        wake(); noteAside('beside'); besides(() => beside.bring({ note: p })); press(buttons.beside, true); store.set('beside.' + ms.id, true);
      },
      newNote: (called = '') => {
        if (!beside) return ctx.go?.('#human-memory/new');
        if (!contents?.embedded && host.clientWidth < 1500 * (ctx.scale?.() || 1)) contents?.close(true);
        wake(); noteAside('beside'); besides(() => beside.bring({ called })); press(buttons.beside, true); store.set('beside.' + ms.id, true);
      },
      openTool: (what) => (what === 'export' ? openExport() : toggle(what)),
      bringDraft: ctx.bring,
      bringNotes: '#human-memory/movein',
      triggers: () => [buttons.contents, status],
      onLayout: syncPanels,
      onClose: (from, info) => { press(buttons.contents, false); syncPanels(); if (info?.restoreFocus !== false) refocus(from); },
    }); find = makeFind({ ...room, onClose: (from) => { press(buttons.find, false); syncPanels(); refocus(from); } });
    const out = (what) => (from, opts) => {
      press(buttons[what], false);
      syncPanels();
      if (opts?.stay) { returnHome = null; coverSpot = null; }
      else if (leaveToHome(what)) { coverSpot = null; return; }
      if (what === 'versions' && inHistory() && !dead && now()?.kind === 'chapter') ctx.replace?.(`#studio/${ms.id}/${two(now().n)}`);
      const isCover = what === 'people' || what === 'versions';
      const keepSpot = isCover && !switchingCover && !people?.open && !versions?.open ? coverSpot : null;
      if (keepSpot) coverSpot = null;
      if (opts?.focus !== false) refocus(from);
      if (keepSpot && view) restoreWordPlace(keepSpot);
    };
    later = {
      people: fetched(() => Promise.all([import('./people.js'), looks('people', 'aloud'), ctx.coming?.('strand')?.catch(() => { /* then the plain one */ })]), ([m]) => { people = m.makePeople({ ...room, newNote: beside && ((called, cast) => { returnHome = null; shut(null); wake(); noteAside('beside'); besides(() => beside.bring({ called, cast })); press(buttons.beside, true); store.set('beside.' + ms.id, true); }), api: ctx.api, id: ms.id, store, scale: () => geo.scale, slot: ctx.slot || ((_name, el, c, plain) => plain(el, c)), coming: ctx.coming, agents: ctx.agents, open: () => { if (!people.open) toggle('people'); }, onClose: out('people') }); }),
      versions: fetched(() => import('./versions.js'), (m) => { versions = m.makeVersions({ ...room, onClose: out('versions') }); }),
    };
    await draft.start(st()); if (dead) return; if (!parked) plans.load(); speaking(); const wrote = stands(store.get(WROTE, null)), was = stands(store.get(PLACE, null)); if (!parked) { ctx.guardScroll?.(500); landing(route, false); if ((!route.arg || !route.arg.includes('/')) && now()?.kind === 'chapter') ctx.replace?.(`#studio/${ms.id}/${two(now().n)}`, { state: { n: now().n, kind: now().kind, at: Math.max(0, st().selection.main.head - now().pos) } }); } mine = wrote === null ? 0 : 40; left = wrote ?? was ?? st().selection.main.head; noteDay(0); aloud?.start(); sides.dress(); sides.place(); paint(); tell(); if (!parked && desk && !deskStarted) { deskStarted = true; desk.start(); } ctx.opened?.(sides.P); arranged(); if (!parked && beside && store.get('beside.' + ms.id, false) && host.clientWidth >= 1000 * (ctx.scale?.() || 1)) { noteAside('beside'); beside.show(null, false); press(buttons.beside, true); } view.scrollDOM.addEventListener('scroll', onScroll, { passive: true }); for (const by of ['wheel', 'touchmove']) view.scrollDOM.addEventListener(by, () => { glances = 0; besideSpot = null; cancelAnimationFrame(restoreFrame); restoreFrame = 0; }, { passive: true }); if (draft.trouble) hush(); if (!parked) (window.requestIdleCallback || setTimeout)(soon); if (!parked) firstWords(view, ms, store, entitle);
    if (!parked) {
      const wantPanel = panelOf(route), wantItem = route.query?.get?.('item'), wantAsked = route.query?.get?.('asked');
      const fromHome = route.query?.get?.('from') === 'home';
      if (wantAsked && desk?.asked?.showId) desk.asked.load().then(() => !dead && desk.asked.showId(wantAsked));
      else if (wantPanel === 'plan') { const s = now(); if (s?.kind === 'chapter') plans?.open?.(s.n, true); }
      else if (wantPanel === 'notes') { contents.show(null, 'notes'); press(buttons.contents, true); syncPanels(); }
      else if (wantPanel === 'suggest' && wantItem && desk?.suggestFocus) desk.suggestReady?.().then(() => !dead && (desk.suggestFocus(wantItem) || toggle('suggest', buttons.suggest)));
      else if (wantPanel && ['contents', 'people', 'versions', 'sources', 'suggest'].includes(wantPanel)) {
        returnHome = fromHome && ['people', 'versions', 'sources'].includes(wantPanel) ? { panel: wantPanel, hash: `#studio/${ms.id}/home` } : null;
        toggle(wantPanel, buttons[wantPanel]);
      }
      if (route.query?.has?.('plan')) { const s = now(); if (s?.kind === 'chapter') plans.open(s.n, false); }
    }
  }
  const bodyless = (t) => t.replace(/\[\^[^\]]*\]/g, '').replace(/[*_]{1,3}(?=\S)|(?<=\S)[*_]{1,3}/g, '').trim();
  let scrolled = 0; const onScroll = () => { if (!scrolled) scrolled = requestAnimationFrame(() => { scrolled = 0; if (dead || !shown()) return; refreshVisible(); page.classList.toggle('cut', view.scrollDOM.scrollTop > 8); if (!dressing && !aimed) anchored = { ...stood(), top: view.scrollDOM.scrollTop }; sides.P.onProgress?.(sides.P.progress = view.scrollDOM.scrollTop / Math.max(1, view.scrollDOM.scrollHeight - view.scrollDOM.clientHeight)); }); };
  // The chapter asked for, or the very place you left. While it opens you may have gone to something else, so then it is
  // the place that says whether the keyboard comes here (focus()).
  function landing(r, focus = true) {
    if (r.restored && r.state && typeof r.state.at === 'number') {
      const rs = sectionOf(st(), r.state.kind || 'chapter', r.state.n);
      if (rs) {
        const pos = Math.min(rs.end, rs.pos + Math.max(0, r.state.at));
        go(pos, { focus, y: pos <= rs.body + 1 ? air(rs) : geo.H * .42 });
        return;
      }
    }
    const n = Number(String(r.arg || '').split('/')[1]) || 0, kept = store.get(PLACE, null), k = kept && sectionOf(st(), kept.kind || 'chapter', kept.n), s = n && sectionOf(st(), 'chapter', n); let pos = null, words = r.query?.get?.('at');
    const line = Number(r.query?.get('line'));
    if (s && Number.isSafeInteger(line) && line > 0) {
      const n = st().doc.lineAt(s.body).number + line - 1;
      if (n <= st().doc.lineAt(s.end).number) return go(st().doc.line(n).from, { focus });
    }
    if (words && s) { const all = bodyOf(st(), s), open = struck(all), body = open.includes(words) ? open : all; let i = body.indexOf(words); for (let k = Number(r.query.get('nth')) || 0, j = i; k > 0 && (j = body.indexOf(words, j + 1)) >= 0; k--) i = j; if (i >= 0) return go(s.body + i, { focus, markTo: s.body + i + words.length }); }
    if (k && (!n || (n === kept.n && store.get('last.studio', '') === r.arg))) pos = Math.min(k.end, k.pos + Math.max(0, kept.at || 0)); else if (s) pos = s.body; else { const x = sections(st()).find((x) => x.kind === 'chapter'); pos = !essay && !x.title.trim() && !st().sliceDoc(x.body, x.end).trim() ? x.head : x.body; }   // you begin with the chapter's name, and Enter goes on into the text
    const inside = section(st(), indexAt(st(), pos)); go(pos, { focus, y: inside && pos <= inside.body + 1 ? air(inside) : geo.H * .42 });
  }
  let resizeFrame = 0, resizeAnchor = null, resizeUncut = false, resizeLastW = 0, resizeLastH = 0;
  function scheduleResizeDress() {
    if (parked || !geo || !shown()) return;
    const w = page.clientWidth, h = page.clientHeight;
    if (w === geo.W && h === geo.H) return;
    if (!resizeAnchor && view) {
      const cp = wordPlacePos(coverSpot);
      resizeAnchor = cp != null && coverSpot.off != null ? { from: cp, off: coverSpot.off } : stood();
    }
    if (making) resizeUncut = true;
    resizeLastW = w; resizeLastH = h;
    if (resizeFrame) return;
    // Wait until the panel or window finishes moving, then run one dress() for what is in sight.
    const check = () => {
      resizeFrame = 0;
      if (dead || parked || !geo || !shown()) { resizeAnchor = null; resizeUncut = false; return; }
      const cw = page.clientWidth, ch = page.clientHeight;
      if (cw !== resizeLastW || ch !== resizeLastH) {
        resizeLastW = cw; resizeLastH = ch;
        resizeFrame = requestAnimationFrame(check);
        return;
      }
      const anchor = resizeAnchor, uncut = resizeUncut;
      resizeAnchor = null; resizeUncut = false;
      if (cw !== geo.W || ch !== geo.H) dress(anchor, { deferOpenings: true, uncut });
    };
    resizeFrame = requestAnimationFrame(check);
  }
  const ro = new ResizeObserver(scheduleResizeDress); ro.observe(page); const wider = new ResizeObserver(() => { if (!parked) beside?.resize(); }); wider.observe(host); const faces = () => { if (dead || parked || !geo || !shown()) return; const next = letters(page, type, ctx); if (next.wide === geo.measure && next.write === geo.write && next.line === geo.line && next.scale === geo.scale) { sides?.soon(); return; } dress(); }; document.fonts.addEventListener('loadingdone', faces); const going = () => contents?.commit(); addEventListener('pagehide', going, true);
  if (!parked) measure();
  const ready = start().catch((e) => { if (dead) return; run.replaceChildren(h('p', { class: 'desk-gone' }, e.status === 404 ? 'This manuscript is not in the archive.' : 'The manuscript could not be opened. ' + e.message)); });

  function park(yes, deskSeed = null) {
    parked = Boolean(yes);
    if (parked) {
      returnHome = null;
      if (view) contents?.commit();
      if (view && telling && !dead && now()) keepPlace(now());
      clearTimeout(resting); clearTimeout(typing); clearTimeout(telling); clearTimeout(waking);
      cancelAnimationFrame(aiming); cancelAnimationFrame(drawing); cancelAnimationFrame(dressFrame); cancelAnimationFrame(resizeFrame); cancelAnimationFrame(besideClearFrame); dressFrame = 0; resizeFrame = 0; besideClearFrame = 0; resizeAnchor = null; resizeUncut = false; besideSpot = null;
      shut(null); plans?.closeAll(); plans?.resetIfClean?.(); closeExport(true); selection?.hide(); desk?.asked?.close?.();
      if (only) onlyPage(false);
      away(false);
      ctx.quiet?.(false); ctx.only?.(false);
    } else if (view && !dead) {
      // Detaching while parked cleared the browser's DOM selection while CodeMirror kept its cached
      // observer range; force the next focus/update to write state.selection back to the DOM.
      view.observer?.readSelectionRange?.();
      if (view.docView) view.docView.forceSelection = true;
      if (!deskStarted && desk) { deskStarted = true; desk.start(deskSeed); }
      plans?.load();
      tell();
      (window.requestIdleCallback || setTimeout)(soon);
    }
  }

  function snapshotDraft() {
    if (!view || !draft) return null;
    const state = st(), all = sections(state);
    const parts = [], chapters = [], texts = {};
    let curPart = null, totalWords = 0;
    const prevByN = new Map((draft.meta.chapters || []).map((c) => [Number(c.n), c]));
    for (const s of all) {
      if (s.kind === 'part') {
        curPart = Number(s.n);
        parts.push({ n: curPart, title: s.title || '' });
      } else if (s.kind === 'chapter') {
        const n = Number(s.n), body = bodyOf(state, s), prev = prevByN.get(n), more = draft.more.get(n);
        const w = !draft.isTouched?.(n) && prev?.words != null ? Number(prev.words) : words(s, state);
        totalWords += w;
        chapters.push({
          ...(prev || {}),
          n,
          title: s.title || '',
          part: curPart,
          words: w,
          summary: more?.summary ?? prev?.summary ?? '',
          target: more?.target ?? prev?.target ?? null,
        });
        texts[two(n)] = { text: body, rev: '' };
      }
    }
    return {
      manuscript: { ...draft.meta, parts, chapters, words: totalWords },
      texts,
      nextN: Math.max(Number(draft.meta.nextN || 1), ...chapters.map((c) => c.n + 1)),
      orderRev: undefined,
      provisional: true,
    };
  }

  let drawerRef = null;
  const drawer = () => (contents ? (drawerRef ||= { el: contents.el, placeIn: (target) => contents.placeIn(target), setTab: (t, f) => contents.setTab(t, f), refreshNotes: () => contents.refreshNotes(), get open() { return contents.open; }, get embedded() { return contents.embedded; } }) : null);
  return {
    ready, key, entitle, park, snapshotDraft, panel: (what, opts) => toggle(what, buttons[what], undefined, opts), ask: draft => (desk ? (work(draft), true) : false), name: () => toggle('contents', null, 'title'), reloadPlans: () => { if (!parked) plans?.load(); }, id: ms.id, get view() { return view; }, get draft() { return draft; }, get sides() { return sides; }, get drawer() { return drawer(); }, only: onlyPage, clear() { asked = null; pendingKeys = []; for (const x of [contents, people, find, versions, desk?.sources]) if (x?.open && !x?.embedded) x.close(); }, beside: { readAt, showNote, quote: (q) => desk?.quote(q), focus: () => view?.focus(), stand }, get book() { return beside; },
    snapshot() { const s = view ? stateAt() : null; return s ? { state: s.state } : null; },
    show(r, opts = {}) {
      const fromTable = Boolean(opts?.fromTable);
      const id = String(r.arg || ms.id).split('/')[0];
      if (id !== ms.id) return false;
      // Gone straight to a chapter: History, and the page as it stood, are put away first.
      if (versions?.open && !panelOf(r) && /\/\d+$/.test(String(r.arg || ''))) versions.close({ stay: true });
      if (r.arg && view) {
        const s = now();
        if (fromTable || chapterId(ms.id, s?.n ?? 0) !== r.arg || r.query?.get?.('at') || r.query?.get?.('line') || (r.restored && r.state && typeof r.state.at === 'number')) {
          landing({ ...r, fresh: true });
          if (fromTable && !mine) { left = st().selection.main.head; tellFoot(); }
        }
      }
      const wantPanel = panelOf(r), wantItem = r.query?.get?.('item'), wantAsked = r.query?.get?.('asked');
      const fromHome = r.query?.get?.('from') === 'home';
      if (wantAsked && desk?.asked?.showId) desk.asked.load().then(() => !dead && desk.asked.showId(wantAsked));
      else if (wantPanel === 'plan') { const s = now(); if (s?.kind === 'chapter') plans?.open?.(s.n, true); }
      else if (wantPanel === 'notes') { contents?.show(null, 'notes'); press(buttons.contents, true); }
      else if (wantPanel === 'suggest' && wantItem && desk?.suggestFocus) desk.suggestReady?.().then(() => !dead && (desk.suggestFocus(wantItem) || toggle('suggest', buttons.suggest)));
      else if (wantPanel === 'contents' && !contents?.open) { contents?.show(null); press(buttons.contents, true); }
      else if (wantPanel && ['people', 'versions', 'sources', 'suggest'].includes(wantPanel)) {
        returnHome = fromHome && ['people', 'versions', 'sources'].includes(wantPanel) ? { panel: wantPanel, hash: `#studio/${ms.id}/home` } : null;
        toggle(wantPanel, buttons[wantPanel]);
      }
      if (r.query?.has?.('plan')) { const s = now(); if (s?.kind === 'chapter') plans?.open(s.n, false); }
      return true;
    },
    leave() { if (view) contents?.commit(); if (view && telling && !dead && now()) keepPlace(now()); }, again() { if (!view) return; if (!store.get('studio.selectionBar', true)) selection?.hide(); setFace(); desk?.pictures.back(); aloud?.draw(); contents?.commit(true); beside?.resize(); dress(anchored); beside?.again(); sides.remarks(); arranged(); desk?.asked?.again(); exportPress?.redraw?.(); ctx.only?.(!!only); }, retune() { setFace(); if (view) dress(); }, focus() { if (versions?.open) { if (!versions.el.contains(document.activeElement)) versions.el.focus({ preventScroll: true }); return; } if (plans?.anyOpen?.()) { plans.focusOpen?.(); return; } view ? view.focus() : page.focus?.(); }, save: () => { if (!draft || !view) return null; contents?.commit(); const more = desk?.pictures.still(); const draftSave = more ? draft.last().then(() => more).then(() => draft.last()) : draft.last(); return plans ? Promise.all([draftSave, plans.settle()]).then(([a, b]) => Boolean(a) && Boolean(b)) : draftSave; },
    destroy() { returnHome = null; if (view) contents?.commit(); plans?.destroy(); closeExport(true); removeEventListener('pagehide', going, true); removeEventListener('alexandria:closing', closing); dead = true; const closed = draft?.close(), late = desk?.pictures.leave(closed), left = late ? Promise.all([closed, late]).then(([ok]) => ok) : closed; cancelAnimationFrame(aiming); cancelAnimationFrame(drawing); cancelAnimationFrame(dressFrame); cancelAnimationFrame(resizeFrame); cancelAnimationFrame(restoreFrame); cancelAnimationFrame(besideClearFrame); aloud?.destroy(); clearTimeout(resting); clearTimeout(typing); clearTimeout(telling); clearTimeout(asking); clearTimeout(sayTimer); document.removeEventListener('pointermove', onMove); document.removeEventListener('mousedown', onDown, true); document.removeEventListener('click', onTap, true); document.removeEventListener('wheel', onCoverWheel, true); document.removeEventListener('touchstart', onCoverTouch, true); document.removeEventListener('touchmove', onCoverTouch, true); document.removeEventListener('pointerdown', onCoverPointer, true); document.removeEventListener('mousedown', onCoverPointer, true); document.removeEventListener('keydown', onCoverKey, true); view?.scrollDOM?.removeEventListener('scroll', onScroll); clearTimeout(waking); document.removeEventListener('keydown', onKey, true); document.fonts.removeEventListener('loadingdone', faces); ro.disconnect(); full.disconnect(); wider.disconnect(); beside?.destroy(); contents?.destroy(); people?.destroy(); find?.destroy(); versions?.destroy(); selection?.destroy(); desk?.destroy(); line.destroy(); sides?.destroy(); ed?.destroy(); ctx.quiet?.(false); ctx.only?.(false); root.remove(); return left; },
  };
}
