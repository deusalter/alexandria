/* Where you are, and where Escape leads: one table for every address of the app.
   The bar (top or left), the window title, Back/Forward labels, and Escape all read this table.
   Every surface registered in places/index.js has an entry here. */

const LIBRARY_SUBS = new Set(['classics', 'calibre', 'waiting']);
const ORIGIN_PLACES = new Set(['library', 'reader', 'studio', 'human-memory', 'graph', 'settings', 'ask']);

/** Nearest place in `trail` behind `trail.at` whose surface is not in `skip`. */
export function originPlace(trail, skip = new Set()) {
  if (!trail || !Array.isArray(trail.entries)) return null;
  for (let i = Math.min(trail.at - 1, trail.entries.length - 1); i >= 0; i--) {
    const h = (trail.entries[i]?.hash || '').replace(/^#/, '');
    const [path] = h.split('?');
    const [surface, ...rest] = path.split('/');
    if (!surface || skip.has(surface)) continue;
    const owned = placeOf({ surface, arg: rest.join('/') || null, query: new URLSearchParams(h.split('?')[1] || '') });
    if (owned && ORIGIN_PLACES.has(owned)) return owned;
  }
  return null;
}

const isLibrarySub = r => Boolean(r.arg && (LIBRARY_SUBS.has(r.arg) || r.arg.endsWith('/details')));
const isGraphSub = r => Boolean(r.arg === 'days' || r.arg === 'pictures');
const isNotesMoveIn = r => Boolean(r.arg && (r.arg === 'movein' || r.arg.startsWith('movein/')));

function daysPlace(r, ctx) {
  const head = r.arg ? r.arg.split('/')[0] : '';
  if (head === 'manuscripts') return 'studio';
  if (head === 'notes') return 'reader';
  if (head === 'memory' || (r.arg && !r.arg.includes('/'))) return 'human-memory';
  const from = originPlace(ctx?.trail, new Set(['days']));
  return from || 'settings';
}

function daysFallback(r, ctx) {
  const owned = daysPlace(r, ctx);
  return { studio: '#studio', reader: '#reader', 'human-memory': '#human-memory', settings: '#settings', library: '#library', graph: '#graph' }[owned] || '#settings';
}

function versionsPlace(r, ctx) {
  const from = originPlace(ctx?.trail, new Set(['versions']));
  return from || 'human-memory';
}

const backOr = fallback => (r, ctx) => {
  const prev = ctx?.behind?.();
  if (prev && prev.hash && prev.hash !== r.hash) return 'back';
  return typeof fallback === 'function' ? fallback(r, ctx) : fallback;
};

/** One entry per surface in places/index.js:
    - main: boolean | (route) => boolean (true only for the five main places)
    - place: string | null | (route, ctx) => string | null (bar/column ownership: library, reader, studio, human-memory, graph, ask, settings, morning, or null)
    - title: string | (route, helpers) => string (window title and Back/Forward label)
    - escape: null | string | (route, ctx) => 'back' | string | null (where first Escape leads) */
export const WHERE = {
  library: {
    main: r => !isLibrarySub(r),
    place: 'library',
    title: (r, h) => {
      if (!r.arg) return 'Library';
      const sub = { classics: 'Ten classics', calibre: 'A Calibre library', waiting: 'Waiting for their book' }[r.arg];
      if (sub) return 'Library · ' + sub;
      if (r.arg.endsWith('/details')) {
        const what = h?.bookName?.(r.arg.split('/')[0]) || '';
        return what ? 'Library · ' + what : 'Library';
      }
      return 'Library';
    },
    escape: (r, ctx) => {
      if (!isLibrarySub(r)) return null;
      const prev = ctx?.behind?.();
      if (r.arg?.endsWith('/details')) {
        if (prev && (/^#reader(\/|$)/.test(prev.hash) || (/^#library(\/|$)/.test(prev.hash) && !prev.hash.endsWith('/details')))) return 'back';
        return '#library/' + r.arg.split('/')[0];
      }
      if (prev && /^#library(\/|$)/.test(prev.hash) && prev.hash !== r.hash) return 'back';
      return '#library';
    },
  },
  reader: {
    main: true,
    place: 'reader',
    title: (r, h) => {
      const what = h?.bookName?.(r.arg || h?.lastText?.('reader')) || '';
      return what ? 'Reader · ' + what : 'Reader';
    },
    escape: null,
  },
  studio: {
    main: true,
    place: 'studio',
    title: (r, h) => {
      const raw = r.arg || h?.lastText?.('studio');
      let what = '';
      if (raw === 'projects') what = 'All projects';
      else if (raw && raw.startsWith('folder/')) what = h?.dec?.(raw.slice('folder/'.length)) || '';
      else if (raw) {
        const c = h?.A?.get(raw) || h?.A?.get(raw.split('/')[0]);
        const m = c && (c.manuscriptId ? h?.A?.get(c.manuscriptId) : c);
        what = (m && m.title) || '';
      }
      return what ? 'Studio · ' + what : 'Studio';
    },
    escape: null,
  },
  'human-memory': {
    main: r => !isNotesMoveIn(r),
    place: 'human-memory',
    title: (r, h) => {
      const what = r.arg ? (h?.noteName?.(r.arg) || '') : '';
      return what ? 'Notes · ' + what : 'Notes';
    },
    escape: (r, ctx) => (isNotesMoveIn(r) ? backOr('#human-memory')(r, ctx) : null),
  },
  graph: {
    main: r => !isGraphSub(r),
    place: 'graph',
    title: r => (r.arg ? 'Graph · ' + (r.arg === 'days' ? 'Days' : 'Pictures') : 'Graph'),
    escape: r => (isGraphSub(r) ? '#graph' : null),
  },
  'your-reading': {
    main: false,
    place: 'library',
    title: 'Your reading',
    escape: backOr('#library'),
  },
  days: {
    main: false,
    place: daysPlace,
    title: 'Earlier days',
    escape: backOr(daysFallback),
  },
  errands: {
    main: false,
    place: 'ask',
    title: 'Reading reports',
    escape: backOr(r => (r.arg ? '#errands' : '#library')),
  },
  proposed: {
    main: false,
    place: 'ask',
    title: 'Proposed notes',
    escape: backOr('#library'),
  },
  two: {
    main: false,
    place: 'ask',
    title: 'Agents together',
    escape: backOr('#library'),
  },
  gathered: {
    main: false,
    place: 'ask',
    title: 'Side by side',
    escape: backOr('#library'),
  },
  settings: {
    main: false,
    place: 'settings',
    title: r => (r.arg ? 'Settings · ' + r.arg[0].toUpperCase() + r.arg.slice(1) : 'Settings'),
    escape: backOr('#library'),
  },
  export: {
    main: false,
    place: 'studio',
    title: 'Export',
    escape: backOr('#studio'),
  },
  'bring-in': {
    main: false,
    place: 'studio',
    title: 'Your draft',
    escape: backOr('#studio'),
  },
  sources: {
    main: false,
    place: 'studio',
    title: 'Sources',
    escape: backOr('#studio'),
  },
  questions: {
    main: false,
    place: 'studio',
    title: 'Questions',
    escape: backOr('#studio'),
  },
  versions: {
    main: false,
    place: versionsPlace,
    title: 'Two versions',
    escape: backOr((r, ctx) => (versionsPlace(r, ctx) === 'studio' ? '#studio' : '#human-memory')),
  },
  morning: {
    main: false,
    place: 'morning',
    title: 'Morning page',
    escape: backOr('#library'),
  },
  pharos: {
    main: false,
    place: r => (r.query?.get?.('from') === 'settings' ? 'settings' : null),
    title: 'The Pharos',
    escape: backOr(r => (r.query?.get?.('from') === 'settings' ? '#settings' : '#library')),
  },
  nowhere: {
    main: false,
    place: null,
    title: 'No such page',
    escape: backOr('#library'),
  },
};

export const whereFor = route => WHERE[route?.surface] || WHERE.library;
export const isMainPlace = route => { const w = whereFor(route); return typeof w.main === 'function' ? w.main(route) : Boolean(w.main); };
export const placeOf = (route, ctx = null) => { const w = whereFor(route); return typeof w.place === 'function' ? w.place(route, ctx) : w.place; };
export const routeTitle = (route, helpers = null) => { const w = whereFor(route); return typeof w.title === 'function' ? w.title(route, helpers) : w.title; };
/** An open menu comes before the panel or the address it belongs to, in every place. */
export function escapeTarget(route, ctx = null) {
  if (ctx?.menuOpen) return 'menu';
  if (!route) return null; // the first page is still opening
  const w = whereFor(route);
  return typeof w.escape === 'function' ? w.escape(route, ctx) : w.escape;
}
