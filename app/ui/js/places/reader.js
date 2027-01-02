import '../book-pages-browser.js';
/* Reader: a book open, with your marks and notes on the right and the agents on the left. The book itself is ui/reader;
   this gives it the archive, the agents' words and an address. */
import { openQuickAsk } from '../ask.js';
import { voice } from '../aloud.js';
import { A, agentName, api, canOpen, defaultText, isChapter, keepChapter, openBook, openChapter } from '../archive.js';
import { askOnTurn, askOpen, closeAsk, openAsk, openQuestionHere } from '../ask.js';
import { closeExplain, explainActiveId, explainGloss, explainKey, explainOpen, explainPassageSel, openExplain } from '../explain.js';
import { on } from '../bus.js';
import { h, lead, looks } from '../dom.js';
import { takenBeside } from '../errands.js';
import { hand } from '../hand.js';
import { fold, refold } from '../mind/fold.js';
import { agentGloss, answersFor, drawFurniture, drawOpening, said } from '../page.js';
import { bookEnd } from './book-end.js';
import { announce, nothing, toast } from '../pieces.js';
import { asset, remember, stuck, unsaved } from './reader-shared.js';
export { asset, remember, stuck, unsaved };
import { readOn, readThrough } from '../read.js';
import { behind, go, readableId, readerTarget } from '../router.js';
import { fitScale, scale, textZoom } from '../scale.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { mount as openReader, waiting } from '../../reader/index.js';
import { readerCopyCitationAction } from '../../desk/copy-quote.js';
import { createEvidencePicker } from '../../desk/evidence.js';

// Kept when the place is drawn again (another theme, an agent's arrangement), so the same words stay under the eye.
let now = null; // { host, arg, reader, page, arriving, leaving, kept }; no reader yet while a book's chapters are on their way
let openBookSent = null;
const tellBookOpen = (book) => {
  const next = book || null;
  if (next === openBookSent) return;
  openBookSent = next;
  api('POST', '/api/reading/open', { book: next }, { keepalive: true }).catch(() => {});
};
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => tellBookOpen(null));

// What agents said about this chapter: the answers you asked for here.
/** A note you took: one that was proposed, or a claim from an errand or from two agents, signed by who made it. Where the other one disputes it, that
    stands beside the name, so that it is seen when the margin is folded too, and the objection hangs from it. An
    objection you took says whom it is against, and what it was said of hangs from it. */
function takenNote(x) {
  const { lead: text, rest } = lead(x.text, 34), other = x.disputed || x.against;
  const el = agentGloss(x.agent, { kind: x.disputed ? agentName(other.agent) + ' disagrees' : other ? 'against ' + agentName(other.agent) : '', text, fullText: rest ? x.text : null,
    foot: !x.from ? h('a', { href: '#proposed/' + x.id }, 'a note it proposed') : /^s-/.test(x.from) ? h('a', { href: `#two/${x.from}?note=${x.id}` }, A.get(x.from)?.two?.length > 2 ? 'asked of three agents' : 'asked of two agents') : h('a', { href: `#errands/${x.from}?note=${x.id}` }, 'from a reading report') });
  el.says = said(el.says, other?.agent, other?.note);
  if (other) el.append(h('div', { class: 'gx-other mk-agent', 'data-agent': other.agent }, h('b', { class: 'mk-name' }, agentName(other.agent)), ' ', other.note)); // in its own colour and letters, hanging from the claim
  el.dataset.taken = x.id;
  return { id: 'taken/' + x.id, agent: x.agent, target: x.target, el };
}
const beside = P => id => (P.blocks.has(id) ? id : id === P.id ? P.chapter.blocks[0]?.id : (P.chapter.footnotes || []).find(f => f.id === id && P.blocks.has(f.block))?.block);
on('taken', () => {
  if (now?.suspended) { now.dirty = true; return; }
  const flow = now?.reader?.flow, work = flow && A.get(now.reader.work);
  if (work) flow.stay(() => {
    for (const P of (work.anchorTexts || []).map(id => flow.pageOf(id)).filter(Boolean)) {
      const both = i => i.el.dataset.taken || i.el.dataset.two;
      for (const i of P.items.left.filter(both)) flow.drop(P, i.el);
      for (const g of saidBeside(P).filter(both)) flow.add(P, 'left', { el: g.el, anchor: P.blocks.get(g.target).el, block: g.target, quote: g.quote, agent: g.agent, kind: 'agent', summons: g.summons, said: g.id });
      flow.settle(P);
    }
  });
});
/** What you took, and what you asked. A claim stands there once: where you took it, the conversation it came from is
    behind it and has no note of its own. */
function saidBeside(P) {
  const has = id => P.blocks.has(id), first = P.chapter.blocks[0]?.id, taken = takenBeside(beside(P));
  const asked = answersFor(to => (has(to.ref) ? to.ref : has(to.block) ? to.block : to.textId === P.id ? first : null))
    .filter(x => !taken.some(t => t.from === x.id && (t.target === x.target || t.text === A.get(x.id)?.parting?.text)));
  return taken.map(takenNote).concat(asked.map(x => {
    const raw = A.get(x.id);
    if (raw?.kind === 'explain') {
      return { ...x, summons: x.id, explain: true, wholePage: Boolean(raw.explain?.wholePage), ...(Number.isInteger(raw.anchor?.start) ? { start: raw.anchor.start } : {}), el: explainGloss(raw, (saved) => now?.reader?.explainSaved?.(saved)) };
    }
    return { ...x, summons: x.id };
  }));
}

function bookStamp(workId) {
  const w = workId && A.get(workId);
  if (!w || !canOpen(workId)) return '';
  const ids = w.anchorTexts || [];
  return [
    w.title || '', w.author || '', w.machineReading ? 1 : 0, w.pageCount || 0, w.sourceFormat || '', ids.length,
    ...ids.map((id) => {
      const c = A.get(id);
      return `${id}\x1f${c?.title || ''}\x1f${c?.label || ''}\x1f${c?.chars || 0}\x1f${c?.words || 0}`;
    }),
  ].join('\x1e');
}

on('state:changed', () => {
  now?.reader?.syncPlace?.();
});

on('archive:changed', ({ changes } = {}) => {
  if (now?.suspended) {
    const workId = now.reader?.work;
    const structural = !workId || !canOpen(workId) || bookStamp(workId) !== now.stamp
      || (Array.isArray(changes) && changes.some((c) => {
        if (!c) return false;
        if (typeof c === 'string') return c.includes(workId);
        return c.kind !== 'annotation' && c.kind !== 'summons' && c.kind !== 'memory' && c.kind !== 'word'
          && (!c.workId || c.workId === workId || c.id === workId);
      }));
    if (structural) close();
    else now.dirty = true;
    return;
  }
  now?.reader?.flow?.ending();
});

// Tear down a suspended Reader only when the page itself unloads; store.settled() dispatches
// 'alexandria:closing' during routine in-app flushes (e.g. Morning) and suspend() has already flushed state.
window.addEventListener('pagehide', () => { if (now?.suspended) close(); });

// A book that came as a PDF can show its pages as they were printed. pdf.js is only brought when they are asked for.
let lib = null;
const pdfjs = () => lib ||= import('/ui/vendor/pdfjs/pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = '/ui/vendor/pdfjs/pdf.worker.min.mjs'; return m; }).catch(e => { lib = null; throw e; });
function original(work) {
  if (work.sourceFormat !== 'pdf') return null;
  const url = `/api/works/${encodeURIComponent(work.id)}/source`, assets = '/ui/vendor/pdfjs/';
  return {
    scan: !!work.scanned && !work.machineReading, count: work.pageCount,
    bring: async () => (await pdfjs()).getDocument({ url, httpHeaders: { 'X-Alexandria-Token': localStorage.getItem('alexandria.token') || '' }, disableAutoFetch: true,
      cMapUrl: assets + 'cmaps/', cMapPacked: true, standardFontDataUrl: assets + 'standard_fonts/', wasmUrl: assets + 'wasm/' }),
    async save() {
      try { const r = await fetch(url); if (!r.ok) throw new Error('The PDF could not be opened.'); const at = URL.createObjectURL(await r.blob()); window.open(at, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(at), 60_000); }
      catch (e) { toast(e.message); }
    },
  };
}

// A line of a folded chapter was opened: the page is laid again, on the same words. Where pages turn, the keyboard turns them too.
const lay = {
  opened(P, block) { const flow = now?.reader?.flow; if (flow) flow.type.turned ? flow.reflow({ textId: P.id, block, at: 0 }) : flow.unfold(P); },
  at(P, el) { const flow = now?.reader?.flow; if (flow?.type.turned && flow.active === P) flow.reveal(P, el); },
};
const choose = () => h('button', { type: 'button', class: 'primary', onclick: () => go('#library') }, 'Choose a book');
/** Before you have a book: some lie open at their first page (first-book.js), fetched only then. Returns what to do when you leave. */
function firstPages(host, { trial = false } = {}) {
  const none = () => h('div', { class: 'page reading reader' }, nothing('No book open', choose()));
  let left = null, gone = false;
  Promise.all([import('./first-book.js'), looks('first-book')]).then(([m]) => { if (!gone) left = m.firstBook(host, none, { trial }); }).catch(e => { console.error('first book', e); if (!gone) host.append(none()); });
  return () => { gone = true; left?.(); };
}
// Taken out of the archive while it was open: the list of books may have forgotten it already, the open book has not.
async function missing(id, e) {
  if (e.message !== 'Chapter not found.') throw e;
  const work = A.get(id)?.workId || now?.reader?.work, gone = work && await api('GET', '/api/works/' + encodeURIComponent(work) + '/texts').then(() => false, x => x.status === 404);
  throw new Error(gone ? 'This book is not in the archive any more.' : 'This chapter is not in the archive any more.');
}
const isShown = id => { const el = document.getElementById(id); return el && !el.hidden; };
const evidence = createEvidencePicker({ A, api, store, go });
const trialStore = {
  get: (key, fallback) => store.get(key, fallback),
  when: (key) => store.when(key),
  seq: (key) => store.seq(key),
  hasPlace: (textId) => store.hasPlace(textId),
  hasReadingHistory: () => store.hasReadingHistory(),
  ignoresDiskHistory: () => store.ignoresDiskHistory(),
  set: () => {},
  change: () => Promise.resolve(),
  settled: () => Promise.resolve(),
  forget: () => {},
};
const context = (shell, { trial = false } = {}) => ({
  quickAsk(sel) {
    if (sel?.range) {
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(sel.range);
    }
    openQuickAsk({ unchosen: Boolean(sel?.unchosen) });
  },
  A, store: trial ? trialStore : store, trial, api, voice, chapter: id => openChapter(id).catch(e => missing(id, e)), stuck, announce, remember, glosses: P => { fold(P, lay); return saidBeside(P); }, go, original, local: window.localStorage, unsaved,
  scale: () => { fitScale(); return scale * textZoom(); },
  tuned: () => { const t = hand.layout.tune || {}; return { size: t.size, leading: t.leading, chars: t.measure }; },
  notesUnder: () => hand.layout.notes === 'inline',
  foldLeft: () => hand.layout.glosses === 'folded',
  asset,
  end: bookEnd,
  furniture: P => { if (state.route.surface === 'reader') drawFurniture(P); },
  opens: (P, work, part) => { if (state.route.surface === 'reader') drawOpening(P, work, part); },
  ask: sel => { closeExplain({ silent: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(sel.range); openAsk({ unchosen: Boolean(sel.unchosen) }); },
  openQuestion: saved => {
    if (!saved) return;
    if (saved.two) { go('#two/' + saved.id); return; }
    if (saved.kind === 'explain') { closeAsk(); now?.reader?.explainSaved?.(saved); return; }
    closeExplain({ silent: true });
    openQuestionHere(saved);
  },
  askOnTurn,
  explain: opts => { closeAsk(); return openExplain(opts); },
  explainOpen,
  explainId: explainActiveId,
  explainPassageSel,
  explainKey,
  closeExplain,
  selectionActions: (info) => [readerCopyCitationAction({ api, store, A }), evidence.action(info)],
  opened(P) {
    if (now) {
      now.page = P;
      if (!trial) tellBookOpen(now.reader?.work || null);
      if (now.kept?.id !== P.id) { now.kept?.letGo(); now.kept = { id: P.id, letGo: keepChapter(P.id) }; }
      if (now.here) {
        const done = now.here; now.here = null;
        const it = now;
        const settle = it.reader?.ready
          ? it.reader.ready.then(() => it.reader?.paceReady?.()).catch(() => {})
          : Promise.resolve();
        Promise.race([settle, new Promise(r => setTimeout(r, 150))]).then(done);
      }
    }
    P.lay = () => P.flow.settle(P);
  },
  replace: (address, more) => { if (trial || state.route.surface !== 'reader') return; shell.replace(address, more); if (now) now.arg = state.route.arg; },
  push: (address, more) => { if (trial || state.route.surface !== 'reader') return; shell.push(address, more); if (now) now.arg = state.route.arg; },
  back: () => shell.back(),
  canGoBack: () => Boolean(behind()),
  canStepBack: (textId) => { const p = behind(); return Boolean(p && p.hash === '#reader/' + textId); },
  readOn: trial ? () => null : readOn,
  readThrough: trial ? () => {} : readThrough,
  quiet: yes => document.body.classList.toggle('quiet', yes),
  over: e => ['theme-menu', 'hand'].some(isShown) || evidence.isOpen() || (askOpen() && /^([kcx]|escape)$/i.test(e.key)),
  empty: host => firstPages(host, { trial }),
});

// ---------- what to open ----------
/** What an address opens: the chapter or book it names, else the chapter you had last, else the first book with chapters. */
const readable = readableId;
const toOpen = arg => readerTarget(arg)?.id || (readable(arg) ? arg : null);
/** A book that is here, but without a word in it. No other book is opened in its place. */
const wordless = id => A.typeOf(id) === 'work' && !!A.get(id) && !readable(id);
/** Whether the list of its book's chapters is here. */
const listed = id => { const x = A.get(id); return !!x && A.isWorkTextsLoaded(x.workId || x.id); };

function open(it, route, shell) {
  if (it.wordless = wordless(route.arg)) { it.host.append(h('div', { class: 'page reading reader' }, nothing('“' + A.get(route.arg).title + '” has no chapters to read', choose()))); return; }
  const id = toOpen(route.arg);
  const openingWork = id ? (A.get(id)?.workId || (A.typeOf(id) === 'work' ? id : null)) : null;
  if (openingWork && !route.trial) tellBookOpen(openingWork);
  if (!id || listed(id)) { it.reader = openReader(it.host, id === route.arg ? route : { ...route, arg: id, query: new URLSearchParams(route.arg ? '' : route.query) }, context(shell, { trial: Boolean(route.trial) })); return; }
  // The first time a book is opened, the list of its chapters has to be brought.
  const x = A.get(id), work = x && A.get(x.workId), wait = x ? waiting(x.title, work ? work.title : x.author) : waiting(); it.host.append(wait);
  (isChapter(id) ? openChapter(id) : openBook(id)).then(() => {
    if (now !== it) return;
    if (toOpen(route.arg) === id && !listed(id)) throw new Error('The chapters of this book could not be loaded.');
    wait.remove(); open(it, route, shell); focusHere(it);
  }).catch(e => {
    if (now !== it) return;
    wait.remove(); if (!canOpen(id)) return open(it, route, shell); // not in the archive any more: open what is
    const said = stuck(e.message, () => { said.remove(); open(it, route, shell); }); it.host.append(said); said.querySelector('button').focus({ preventScroll: true });
  });
}
// The keyboard is at the page when nothing else has it.
const focusHere = it => { if (document.activeElement === document.body) it.reader?.ready?.then(() => { if (now === it && document.activeElement === document.body) it.reader.focus(); }); };

/** A chapter that stands on the page, also one you have not read on to yet. */
function pageOf(it, id) {
  const flow = it.reader?.flow, P = flow?.pageOf(id) || null;
  if (P) P.lay ||= () => flow.settle(P);
  return P;
}
// Back to where you were in the chapter that is open: a passage of it you looked at in between is left again.
// The Reader says where you were: the page itself has just been taken off and put back, and stands at its top. An opening has no paragraph (null); an address you left before you had rested there says nothing of it, and only the passage is left.
const returns = (r, to) => {
  const st = to.state;
  return !!to.restored && r.flow.active?.id === to.arg && (
    (r.visiting && !(st && 'visit' in st)) ||
    (!!st && 'leaf' in st && r.leaf !== st.leaf) ||
    (!!st && 'block' in st && (r.at?.block !== st.block || (st.at != null && r.at?.at !== st.at)))
  );
};
export function mount(main, route, shell) {
  const isTrial = Boolean(route.trial);
  const wantsStateBlock = (r, to) => Boolean(to.state && 'block' in to.state && (r.at?.block !== to.state.block || (to.state.at != null && r.at?.at !== to.state.at)));
  const awayFromPlace = (r, to) => {
    if (to.restored || to.query.get('at') || to.query.get('from')) return false;
    const askingBook = to.arg === r.work || (!to.arg && !r.visiting && !A.get(r.work)?.guide);
    if (!askingBook) return false;
    const saved = store.get('place.' + r.work, null);
    if (!saved?.textId) return false;
    const cur = r.at || r.flow?.place?.();
    return Boolean(cur && (cur.textId !== saved.textId || (saved.block != null && cur.block !== saved.block)));
  };
  const sameView = (r, to) => !returns(r, to) && !wantsStateBlock(r, to) && !awayFromPlace(r, to) && !(r.visiting && to.arg === r.work) /* the book itself, while you look something up in it: where you were reading */ && (!to.query.get('at') && !to.query.get('from') && (now.arg === to.arg || (!to.arg && !A.get(r.work)?.guide /* from the guide, the Reader is your own book */) || r.work === to.arg || r.flow.active?.id === to.arg));
  if (now && Boolean(now.trial) !== isTrial) close();
  if (now) {
    clearTimeout(now.leaving);
    const wanted = toOpen(route.arg), wantedWork = wanted && (A.get(wanted)?.workId || wanted);
    if (now.suspended && (!now.reader || !canOpen(now.reader.work) || bookStamp(now.reader.work) !== now.stamp || (wantedWork && wantedWork !== now.reader.work))) close();
  }
  if (now?.suspended) {
    main.append(now.host);
    now.suspended = false;
    if (sameView(now.reader, route)) {
      const fast = now.reader.resume();
      if (!fast) { refold(now.reader.flow, lay); now.reader.again(); }
      if (now.dirty) { now.dirty = false; now.reader.follow?.(); now.reader.flow?.ending?.(); }
      now.arg = route.arg;
      if (!isTrial && now.reader?.work) tellBookOpen(now.reader.work);
    } else if (route.query.get('from') || route.query.get('at')) {
      close();
    } else {
      const fast = now.reader.resume();
      if (!fast) { refold(now.reader.flow, lay); now.reader.again(); }
      if (now.reader.show(route)) {
        if (now.dirty) { now.dirty = false; now.reader.follow?.(); now.reader.flow?.ending?.(); }
        now.arg = route.arg;
        if (!isTrial && now.reader?.work) tellBookOpen(now.reader.work);
      } else {
        close();
      }
    }
  } else if (now) {
    main.append(now.host);
    if (now.reader?.flow) refold(now.reader.flow, lay);
    if (!now.reader && !now.wordless && now.arg === route.arg) { /* its chapters are on their way */ }
    else if (now.reader?.flow && sameView(now.reader, route)) now.reader.again();
    else if (!now.reader?.flow || !now.reader.show(route)) close();
    else now.arg = route.arg;
  }
  if (!now) {
    const it = now = { host: h('div', { class: 'reader-place' }), arg: route.arg, trial: isTrial, reader: null, page: null, arriving: null, leaving: 0, suspended: false, dirty: false, stamp: '' };
    main.append(it.host);
    open(it, route, shell);
    // Fetched late, at the start, the chapters can be here already: the keyboard goes to the page as it does when they are not.
    if (shell.from) focusHere(it);
  }
  const it = now, asked = toOpen(route.arg);
  // What wants to stand beside the words of this chapter waits until they are here, however often you have to try again.
  if (!it.page || (it.page.id !== asked && isChapter(asked))) it.arriving ||= new Promise(done => { it.here = () => { it.arriving = null; done(); }; });
  return {
    arriving: it.arriving,
    get page() { return it.page; },
    get work() { return it.reader?.work || null; },
    follow: () => it.reader?.follow?.(),
    explainSaved: saved => it.reader?.explainSaved?.(saved),
    pageLabelFor: place => it.reader?.pageLabelFor?.(place) || '',
    headingIndex: () => it.reader?.headingIndex?.() ?? -1,
    jumpTo: place => it.reader?.jumpTo?.(place) || Promise.resolve(false),
    pageAt: el => pageOf(it, el.closest('.book')?.dataset.text),
    pageOf: id => pageOf(it, id),
    key: e => (explainKey(e) || evidence.key(e, it.reader) || (it.reader?.key ? it.reader.key(e) : false)),
    focus: () => it.reader?.flow?.active?.col || it.host.querySelector('button'),
    snapshot: () => it.reader?.snapshot?.() || null,
    /** Another light, theme or arrangement, and the same book: drawn again where it stands. Whether it could be. */
    again() { const { surface, arg } = state.route, r = it.reader; if (now !== it || surface !== 'reader' || !r?.flow || (arg && ![it.arg, r.work, r.flow.active?.id].includes(arg))) return false; refold(r.flow, lay); r.again(); return true; },
    destroy() {
      if (!it.trial && now === it && state.route.surface !== 'reader' && it.reader?.canSuspend?.()) {
        tellBookOpen(null);
        evidence.close();
        it.suspended = true;
        it.stamp = bookStamp(it.reader.work);
        it.reader.suspend();
      } else {
        it.leaving = setTimeout(() => { if (now === it) close(); });
      }
    },
  };
}
function close() {
  tellBookOpen(null);
  closeExplain({ silent: true }); evidence.close(); clearTimeout(now.leaving); now.reader?.destroy(); now.kept?.letGo(); now.host.remove(); now = null;
}
