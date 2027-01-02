/* Studio: a manuscript open where you left it, saved as you write. The writing itself is ui/studio; this gives it the
   archive, what agents said about it, and an address. */
import { chapterId } from '../address.js';
import { A, AGENTS, agentName, api, openChapter, refresh } from '../archive.js';
import { agentsHere, answerHere, askOpen, closeAsk, openAsk } from '../ask.js';
import { emit, on } from '../bus.js';
import { h } from '../dom.js';
import { announce } from '../pieces.js';
import { searchFor, searching } from '../search.js';
import { hand } from '../hand.js';
import { toast } from '../pieces.js';
import { agentGloss, answersFor, drawFurniture, drawOpeningAt } from '../page.js';
import { behind, go, guardAutoScroll, isAutoPicked, studioTarget } from '../router.js';
import { revealRail } from '../rail.js';
import { scale, textZoom } from '../scale.js';
import { state } from '../state.js';
import { coming, slot } from '../themes.js';
import { store } from '../store.js';
import { drawn } from '../live.js';
import { askServer } from '../stream.js';
import { hasUnsavedPlans, mountFolderHome, settleUnsavedPlans } from '../../studio/home.js';
import { mountFront } from '../../studio/front.js';
import { mountLetters } from '../../studio/letter-page.js';
import { lettersNear } from '../../studio/letters-near.js';
import { mountProjects } from '../../studio/projects.js';
import { awaited, nn } from '../../studio/basics.js';
import '../project-rules.js';
import { asset, remember, stuck, unsaved } from './reader-shared.js';

// Whether the keyboard has gone to something else since `from` had it. The bar draws its rows again while a chapter opens: the row you pressed is then another element that leads to the same page.
const wentElsewhere = (e, from, host) => !!e && e !== from && !e.contains(host) && !(from && !from.isConnected && from.closest('a[href]') && e.matches('a[href]') && e.getAttribute('href') === from.closest('a[href]').getAttribute('href'));

// Load CodeMirror, the writing editor, desk and aloud only when opening a writing route or warming in idle.
let editorMod = null, editorLoading = null;
function loadEditor() {
  if (editorMod) return Promise.resolve(editorMod);
  if (!editorLoading) {
    editorLoading = Promise.all([
      import('../../studio/index.js'),
      import('../../studio/text.js'),
      import('../../vendor/codemirror/commands.js'),
      import('../../desk/index.js'),
      import('../../desk/near.js'),
      import('../../desk/copy-quote.js'),
      import('../aloud.js'),
    ]).then(([studio, text, , desk, near, copyQuote, aloud]) => (editorMod = {
      openStudio: studio.mount,
      bodyOf: text.bodyOf,
      sections: text.sections,
      makeDesk: desk.makeDesk,
      READY: near.READY,
      readerCopyCitationAction: copyQuote.readerCopyCitationAction,
      voice: aloud.voice,
    }), (e) => { editorLoading = null; throw e; });
  }
  return editorLoading;
}

// Kept when the place is drawn again (another theme, an agent's arrangement), so the caret stays where it was.
let now = null; // { host, arg, studio, page, leaving }
let parked = null; // { id, host, studio, page, desk, mutated } — kept alive while the same manuscript's dashboard stands
let warmTimer = 0;
let deskNow = null;
let wrote = false;
let syncedDoc = null, syncedTitle = null;

/** What you wrote last is in a manuscript, and no longer in a note (mind/folders.js). */
const here = () => { if (store.get('last.note', null)) store.set('last.note', null); };
/** The manuscript as it stands in the Studio now, or null. */
const standing = () => {
  const s = now?.studio.view && now.studio.id ? now.studio : parked?.studio.view && parked.studio.id ? parked.studio : null;
  return s ? { id: s.id, st: s.view.state, title: s.draft?.meta?.title } : null;
};
let left = null; // the one you have just left, until the archive was read with its last words
function syncLive(force = false) {
  const it = standing();
  if (!it || (!force && syncedDoc === it.st.doc && syncedTitle === it.title)) return;
  syncedDoc = it.st.doc; syncedTitle = it.title;
  put(it);
}
function put({ id, st, title }) {
  if (!editorMod) return;
  const x = A.manuscripts.find(y => y.id === id);
  if (!x) return;
  title ||= x.title;
  const byN = new Map((x.chapters || []).map(c => [c.n, c]));
  x.title = title;
  x.chapters = editorMod.sections(st).filter(s => s.kind === 'chapter').map(s => {
    const old = byN.get(s.n) || {}, body = editorMod.bodyOf(st, s);
    return { ...old, id: chapterId(id, s.n), manuscriptId: id, n: s.n, title: s.title || '', rawText: body, text: body ? body.split(/\n\n+/).filter(Boolean) : [] };
  });
  emit('manuscripts:changed', { id });
}
on('search:open', () => syncLive());
on('studio:only', () => now?.studio.only?.());
on('studio:panel', (arg) => {
  const what = typeof arg === 'string' ? arg : arg?.which;
  now?.studio.panel?.(what, typeof arg === 'object' ? arg : undefined);
});
on('ask:beside', ({ P }) => { if (P && P === now?.page) now.studio.clear?.(); });
// A reading may have begun before your last words were saved, and bring the older ones: what stands here, or stood here a moment ago, is newer.
on('archive:changed', () => { if (left) put(left); syncLive(true); });
// Its words changed elsewhere: what you have not touched follows, and what you are writing meets it when it is saved.
on('elsewhere', ({ changes, own }) => {
  const id = now?.studio.id;
  if (id && (!changes || changes.some(c => c.kind === 'manuscript' && c.id === id))) {
    now.studio.draft?.follow(own);
    if (!own) now.studio.reloadPlans?.();
    if (now.studio.table) now.studio.follow?.(own);
    else if (now.studio.home && !own) now.studio.follow?.();
  }
  if (id && changes && now?.studio.table && changes.some(c => c.kind === 'manuscript' && c.id !== id)) {
    now.studio.followProjects?.();
  }
  if (id && (!changes || changes.some(c => c.kind === 'letters' && c.id === id))) { near.load(id); now.studio.letters && now.studio.followLetters(); }
  if (id && (!changes || changes.some(c => c.kind === 'asked' && c.id === id))) {
    deskNow?.asked.load();
    if (now?.studio.table) now.studio.follow?.(own);
  }
  if (id && (!changes || changes.some(c => c.kind === 'note' || c.kind === 'note-doc' || c.kind === 'note-file' || (c.kind === 'manuscript' && c.id === id)))) {
    now.studio.drawer?.refreshNotes?.();
    if (now?.studio.table && changes?.some(c => c.kind === 'note' || c.kind === 'note-doc' || c.kind === 'note-file')) now.studio.followNotes?.();
  }
  if (parked && (!changes || changes.some(c => c.kind === 'manuscript' && c.id === parked.id))) {
    parked.studio.draft?.follow(own);
  }
});

// Answers you asked agents for here, each beside the words it was about: { n: the chapter, quote, el }.
const near = lettersNear({ api, go, announce, changed: id => { if (now?.studio.id === id) now.studio.sides?.remarks(); } });
const remarks = id => [...answersFor(to => {
  const [ms, n] = String(to.textId || to.block || to.ref || '').split(/[:#]/)[0].split('/');
  return ms === id ? { n: Number(n) || 1, quote: to.quote || '' } : null;
}).map(({ target, ...x }) => ({ ...x, ...target })), ...(id ? near.of(id) : [])];

const isShown = id => { const el = document.getElementById(id); return el && !el.hidden; };
const context = shell => ({
  A, store, local: window.localStorage, api, voice: editorMod?.voice, remarks, go, announce,
  // The Reader beside the manuscript: the same book, the same marks.
  reader: { A, store, api, chapter: openChapter, stuck, announce, go, asset, remember, unsaved, slot, coming, local: window.localStorage, scale: () => scale * textZoom(), selectionActions: () => (editorMod ? [editorMod.readerCopyCitationAction({ api, store, A, style: () => deskNow?.style?.() })] : []), empty() {} },
  scale: () => scale * textZoom(), slot, coming,
  light: () => state.light,
  drawerHost: shell.drawerHost || null,
  bring: '#bring-in',
  ways: id => [['Sources', '#sources'], ['Questions', '#questions/' + id], ['Export', '#export/' + id]],
  tuned: () => { const t = hand.layout.tune || {}; return { size: t.size, leading: t.leading, chars: t.measure }; },
  chapters: () => hand.layout.chapters || null,
  // A target an agent has laid over your own: yours again as soon as you set one yourself.
  aim: id => (hand.layout.laid.aim?.manuscript === id ? hand.layout.laid.aim : null),
  aimed: id => hand.userSuperseded('draft.aim', null, { noRender: true, of: p => p.manuscript === id }),
  furniture: P => { if (state.route.surface === 'studio') drawFurniture(P); },
  opens: (P, what) => { if (state.route.surface === 'studio') drawOpeningAt(P, what); },
  near: editorMod?.READY,
  agents: { ids: AGENTS, nameOf: agentName, hear: askServer, here: agentsHere },
  agentGloss,
  desk: room => (deskNow = editorMod?.makeDesk({ ...room, answer: answerHere, A, api, go, store, arrived: () => refresh(), toast, hear: askServer, gloss: agentGloss, agentName, agents: AGENTS, agentsHere, slot, coming, scale: () => scale * textZoom() })),
  ask: () => openAsk({ direct: true }),
  everywhere: words => searchFor(true, false, words),
  letGo: closeAsk,
  opened(P) { if (!now) return; now.page = P; if (isAutoPicked()) guardAutoScroll(500); P.lay = () => now?.studio.sides?.place(); Object.defineProperty(P, 'drawer', { get: () => now?.studio.drawer || null, configurable: true }); emit('studio:drawer', now.studio.drawer || null); },
  guardScroll: (ms = 400) => { if (isAutoPicked()) guardAutoScroll(ms); },
  reveal: () => revealRail(),
  /** The blank sheet became a manuscript under your hand. */
  became: studio => { if (now) now.studio = studio; },
  replace: (address, more) => { if (state.route.surface !== 'studio') return; if (isAutoPicked()) guardAutoScroll(500); shell.replace(address, more); if (now) now.arg = state.route.arg; },
  push: (address, more) => { if (state.route.surface !== 'studio') return; shell.push(address, more); if (now) now.arg = state.route.arg; },
  back: () => shell.back(),
  backFromPanel: (homeHash) => { const p = behind(); if (p && p.hash === homeHash) shell.back(); else shell.go(homeHash); },
  canStepBack: (hash, at) => { const p = behind(); return Boolean(p && p.hash === hash && p.state && p.state.at === at); },
  quiet: yes => document.body.classList.toggle('writing', yes),
  only: yes => document.body.classList.toggle('only-page', yes),
  // A conversation stands beside the writing: Esc closes it and Enter sends in it, every other key is the Studio's.
  over: e => searching() || isShown('hand') || (askOpen() && (e.key === 'Escape' || (e.key === 'Enter' && !!e.target.closest?.('.dlg')))),
  made: () => refresh(),
  pending: () => (partings.size ? Promise.allSettled([...partings]) : Promise.resolve()),
  unsaved,
  kept(m) { wrote = true; if (now) here(); const x = A.manuscripts.find(y => y.id === m.id); if (x) Object.assign(x, { title: m.title, words: m.words, targetWords: m.targetWords }); syncLive(true); },
});


const isProjectsRoute = (route) => String(route.arg || '') === 'projects';
const isFolderRoute = (route) => String(route.arg || '').startsWith('folder/');
const isTableRoute = (route) => String(route.arg || '').endsWith('/table');
const isLettersRoute = (route) => /^[^/]+\/letters(\/|$)/.test(String(route.arg || ''));
function isHomeRoute(route, manuscripts) {
  const arg = String(route.arg || '');
  if (arg === 'new' || arg === 'projects' || arg.startsWith('folder/') || arg.endsWith('/table') || isLettersRoute(route)) return false;
  if (arg.endsWith('/home')) return true;
  const id = studioTarget()?.ms?.id || '';
  return !arg && manuscripts?.length && !(id && store.get('writtenDay.' + id, '') === new Date().toDateString());
}

const homeManuscriptId = () => studioTarget()?.ms?.id || '';

const targetMsId = (route) => {
  const arg = String(route.arg || '');
  if (!arg) return String(store.get('last.studio', '') || '').split('/')[0] || (A.manuscripts || [])[0]?.id || '';
  if (arg.endsWith('/table')) return arg.slice(0, -6);
  if (arg.endsWith('/home')) return arg.slice(0, -5);
  return arg.split('/')[0];
};

function cancelWarm() {
  if (!warmTimer) return;
  if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(warmTimer);
  else clearTimeout(warmTimer);
  warmTimer = 0;
}

function dropParked() {
  cancelWarm();
  if (!parked) return;
  const old = parked;
  parked = null;
  const saved = old.studio.destroy(), p = Promise.resolve(saved).finally(() => partings.delete(p));
  partings.add(p);
  old.host.remove();
}

function isDashboardRoute(route) {
  if (isProjectsRoute(route) || isFolderRoute(route) || isTableRoute(route) || isLettersRoute(route)) return true;
  const begun = route.arg ? null : awaited(A.manuscripts, store);
  return !begun && isHomeRoute(route, A.manuscripts);
}

export function prepare(route) {
  if (editorMod || isDashboardRoute(route)) return null;
  return loadEditor();
}

function scheduleWarm(it, msId, shell) {
  cancelWarm();
  if (!msId || parked) return;
  const run = () => {
    warmTimer = 0;
    if (parked || now !== it || !it.studio?.table || it.studio.id !== msId) return;
    loadEditor().then((mod) => {
      if (parked || now !== it || !it.studio?.table || it.studio.id !== msId) return;
      const snap = it.studio.snapshotDraft?.();
      if (!snap?.manuscript?.chapters?.length) return;
      const offHost = h('div', { class: 'reader-place' });
      let warmPage = null, warmDesk = null;
      const warmCtx = {
        ...context(shell),
        initialDraft: snap,
        startParked: true,
        desk: room => (warmDesk = mod.makeDesk({ ...room, answer: answerHere, A, api, go, store, arrived: () => refresh(), toast, hear: askServer, gloss: agentGloss, agentName, agents: AGENTS, agentsHere, slot, coming, scale: () => scale * textZoom() })),
        opened(P) {
          warmPage = P;
          P.lay = () => now?.studio.sides?.place();
          Object.defineProperty(P, 'drawer', { get: () => now?.studio.drawer || null, configurable: true });
        },
      };
      const warmStudio = mod.openStudio(offHost, { arg: msId, query: new URLSearchParams() }, warmCtx);
      const entry = { id: msId, host: offHost, studio: warmStudio, page: null, desk: null, mutated: false };
      parked = entry;
      warmStudio.ready.then(() => {
        if (parked !== entry) return;
        entry.page = warmPage;
        entry.desk = warmDesk;
      }).catch(() => { if (parked === entry) dropParked(); });
    }, () => {});
  };
  warmTimer = typeof window.requestIdleCallback === 'function'
    ? window.requestIdleCallback(run, { timeout: 600 })
    : setTimeout(run, 200);
}
export function mount(main, route, shell) {
  let settling = null; // until the writing, or the title of a new piece, has the caret
  // Days and Versions were two pages once: their addresses lead to History.
  const was = /^([^/]+)\/(?:days|versions)$/.exec(String(route.arg || ''));
  if (was) { shell.replace('#studio/' + was[1] + '/history'); route = state.route; }
  const wantProjects = isProjectsRoute(route);
  const wantFolder = isFolderRoute(route);
  const wantTable = isTableRoute(route);
  const wantLetters = isLettersRoute(route);
  // The window was closed before your first words were in the archive: the piece they began opens, and they go into it.
  const begun = route.arg ? null : awaited(A.manuscripts, store);
  if (begun) store.set('last.studio', begun.id + '/' + nn(1));
  const wantHome = !wantProjects && !wantFolder && !wantTable && !wantLetters && !begun && isHomeRoute(route, A.manuscripts);
  if (wantHome && !route.arg) {
    const msId = homeManuscriptId();
    if (msId) {
      shell.replace('#studio/' + msId + '/home', { picked: false });
      route = state.route;
    }
  }
  const wantOther = wantHome || wantProjects || wantFolder || wantTable || wantLetters;
  const wantDash = wantTable || wantHome;
  const wantId = targetMsId(route);
  if (now) { clearTimeout(now.leaving); main.append(now.host); }
  const at = route.query.get('at') || route.query.get('line');
  const restoringAt = Boolean(route.restored && route.state && typeof route.state.at === 'number');
  if (!wantOther && now && now.studio.view && !at && !restoringAt && (now.arg === route.arg || (!route.arg && now.studio.id))) { now.studio.again(); if (now.studio.drawer) emit('studio:drawer', now.studio.drawer); }
  else if (!wantOther && now && now.studio.view && now.studio.show(route)) { now.arg = route.arg; if (now.studio.drawer) emit('studio:drawer', now.studio.drawer); }
  else if (!wantOther && parked && !parked.mutated && parked.id === wantId && parked.studio.view) {
    // Returning from Dashboard to Write for the same manuscript: unpark the living editor immediately.
    const coming = parked;
    const deskSeed = now?.studio?.snapshotDesk?.() || null;
    parked = null;
    if (now) close({ keepParked: true });
    now = { host: coming.host, arg: route.arg, studio: coming.studio, page: coming.page, leaving: 0 };
    deskNow = coming.desk;
    main.append(now.host);
    now.studio.park(false, deskSeed);
    now.studio.show(route, { fromTable: true });
    now.studio.again();
    if (now.studio.drawer) emit('studio:drawer', now.studio.drawer);
    now.studio.draft?.check?.(true);
    const from = shell.from || document.activeElement;
    const gone = (e) => wentElsewhere(e, from, now.host);
    if (!searching() && !askOpen() && !gone(document.activeElement)) now.studio.focus();
  } else {
    let initialDraft = null;
    let pendingSave = null;
    if (wantDash && now && now.studio.view && now.studio.id === wantId) {
      // Leaving Write for the same manuscript's Dashboard: save as today, snapshot live text, and park the editor.
      dropParked();
      const leaving = now;
      clearTimeout(leaving.leaving);
      initialDraft = leaving.studio.snapshotDraft?.() || null;
      leaving.studio.park(true);
      const saved = leaving.studio.save?.();
      if (saved) {
        const p = Promise.resolve(saved).finally(() => partings.delete(p));
        partings.add(p);
        pendingSave = p;
      }
      leaving.host.remove();
      emit('studio:drawer', null);
      parked = { id: leaving.studio.id, host: leaving.host, studio: leaving.studio, page: leaving.page, desk: deskNow, mutated: false };
      now = null;
      deskNow = null;
      syncedDoc = null;
      syncedTitle = null;
    } else {
      if (!wantOther && now?.studio?.table && now.studio.id === wantId) {
        initialDraft = now.studio.snapshotDraft?.() || null;
      }
      dropParked();
      if (now) close();
    }
    const it = now = { host: h('div', { class: 'reader-place' }), arg: route.arg, studio: null, page: null, leaving: 0 };
    main.append(it.host);
    const from = shell.from || document.activeElement;
    const baseCtx = context(shell);
    if (initialDraft) baseCtx.initialDraft = initialDraft;
    if (pendingSave) baseCtx.pending = () => pendingSave;
    if (wantDash) baseCtx.onDraftMutated = (id) => { if (parked && parked.id === id) parked.mutated = true; };
    it.studio = wantProjects
      ? mountProjects(it.host, route, baseCtx)
      : wantFolder
        ? mountFolderHome(it.host, route, baseCtx)
        : wantLetters
          ? mountLetters(it.host, route, baseCtx)
        : wantDash
          ? mountFront(it.host, route, baseCtx)
          : editorMod
            ? editorMod.openStudio(it.host, route, baseCtx)
            : {
                ready: loadEditor().then((mod) => {
                  if (now !== it) return;
                  if (isAutoPicked()) guardAutoScroll(600);
                  const live = mod.openStudio(it.host, route, baseCtx);
                  it.studio = live;
                  return live.ready;
                }),
                again() {},
                destroy() {},
                focus() {},
              };
    // It takes the keyboard when it is ready, unless you have gone to something else meanwhile, in the bar or at its own foot: what you press is meant for that.
    const gone = (e) => wentElsewhere(e, from, it.host);
    settling = it.studio.ready.then(() => {
      if (now === it && isAutoPicked()) guardAutoScroll(400);
      if (now === it && !searching() && !askOpen() && !gone(document.activeElement)) it.studio.focus();
      if (now === it && wantDash && !parked) scheduleWarm(it, it.studio.id, shell);
    });
  }
  const it = now;
  // Come to give it a name: the contents open with the caret in its title, once the writing has settled.
  if (!wantOther && route.query.has('name')) settling = Promise.resolve(settling).then(() => it.studio.ready).then(() => { if (now !== it || !it.studio.view) return; shell.replace('#studio/' + it.studio.id); it.studio.name(); });
  return {
    settling,
    get id() { return it.studio?.id || null; },
    get page() { return it.page; },
    get drawer() { return it.studio.drawer || null; },
    get desk() { return it.studio.view ? it.studio.beside : null; }, // for the leaves an agent laid beside it (mind/desk.js)
    work: async draft => {
      await it.studio.ready;
      if (now !== it || !it.studio.view || (draft.id && draft.id !== it.studio.id)) return false;
      return it.studio.ask({ ...draft, point: { about: {}, from: it.studio.view.state.selection.main.head } });
    },
    ask: () => (it.studio.view ? !!it.studio.ask?.() : false),
    // An answer that came from elsewhere stands beside its words, and a mark in the book beside the manuscript.
    follow() {
      if (it.studio.beginning) { it.studio.follow(A.manuscripts); return; }
      if (it.studio.home || it.studio.projects || it.studio.table) { it.studio.follow(); return; }
      it.studio.book?.reader?.follow?.();
      const said = it.studio.sides && JSON.stringify(remarks(it.studio.id).map(r => [r.id, r.n, r.quote, r.find ? '' : r.el.textContent]));
      if (said && said !== it.said) { it.said = said; it.studio.sides.remarks(); }
    },
    get arriving() { return it.studio.view ? null : it.studio.ready; },
    focus: () => it.studio.view?.contentDOM || it.host.querySelector('.sh-chapter[tabindex="0"], .sp-row, .sp-continue-btn, .blank-text, .page.studio-front, .page.studio-letters, .page.studio-table') || it.host.querySelector('input, a, button'),
    snapshot: () => it.studio?.snapshot?.() || null,
    /** Another light, theme or arrangement, and the same manuscript: drawn again where it stands. Whether it could be. */
    again() { const { surface, arg } = state.route; if (now !== it || surface !== 'studio' || !(it.studio.view || it.studio.beginning || it.studio.home || it.studio.projects || it.studio.table) || (arg && arg !== it.arg)) return false; it.studio.again(); return true; },
    destroy() { it.studio.leave?.(); if (it.studio.draft && !it.studio.draft.settled()) here(); document.body.classList.remove('only-page'); it.leaving = setTimeout(() => { if (now === it) close(); }); },
  };
}
function close({ keepParked = false } = {}) {
  emit('studio:drawer', null);
  if (!keepParked) dropParked();
  deskNow = null;
  const id = now.studio.id;
  const it = left = standing(), over = () => { if (left === it) left = null; };
  clearTimeout(now.leaving); syncLive(); const saved = now.studio.destroy(), p = Promise.resolve(saved).finally(() => partings.delete(p)); partings.add(p); now.host.remove(); now = null; syncedDoc = null; syncedTitle = null;
  const named = () => A.manuscripts.find(m => m.id === id)?.title, was = named();
  const after = async () => { if (!wrote) return over(); wrote = false; await refresh([], { unless: () => { over(); return false; } }).finally(over); if (now?.studio.id === id) { now.studio.draft?.check(true); if (now.studio.table || now.studio.home) now.studio.follow?.(false); } if (named() !== was) drawn(); }; // a new title may still be on its way, and may not be taken
  Promise.resolve(saved).then(after, after).catch(e => console.error(e));
}

/* The desktop app asks for the last words before its window closes, with 'ax:save'. The answer stands on the page:
   data-saved is "no" while they are on their way, then "yes" or "error". Words that are not in the archive are kept in
   localStorage under alexandria.unsaved.<manuscript> <window>, notes under alexandria.unsaved-notes, and sent by ui/js/unsent.js when the Studio is not open; 'ax:unsaved' says that they changed, and the desktop app keeps a copy. */
const partings = new Set(); // all in-flight parting saves from manuscripts you have left
const lastWords = () => [...partings, now?.studio.save?.(), parked?.studio.save?.()].filter(Boolean);
on('studio:words', list => list.push(...lastWords())); // Export waits for them
addEventListener('ax:save', async () => {
  const words = lastWords(), root = document.documentElement;
  if (!words.length && !hasUnsavedPlans()) return;
  root.dataset.saved = 'no';
  const all = hasUnsavedPlans() ? [...words, settleUnsavedPlans()] : words;
  const done = await Promise.all(all).catch(() => [false]);
  root.dataset.saved = done.includes(false) || hasUnsavedPlans() ? 'error' : 'yes';
});
