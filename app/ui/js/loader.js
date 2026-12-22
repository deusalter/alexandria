/* On-demand and idle loading for themes, places, and overlays.
   Preserves the exact stylesheet cascade order of index.html so no pixel differs. */
import { places, registerPlace } from './places/index.js';

export const THEME_IDS = [
  'mordant',
  'zwischenraum',
  'proof',
  'habitus',
  'engine',
  'legenda',
  'glossa',
  'fairsheet',
  'selvedge',
  'tacet',
  'lucubration',
];

// Canonical cascade order of every place and overlay stylesheet (after css/places.css).
const PLACE_CSS_ORDER = [
  'css/library.css',
  'css/notes.css',
  'css/adding.css',
  'css/stand.css',
  'css/details.css',
  'css/studio.css',
  'css/desk.css',
  'css/ask.css',
  'css/arrange.css',
  'css/graph.css',
  'css/page.css',
  'css/settings.css',
  'css/backup.css',
  'css/mind.css',
  'css/search.css',
  'css/press.css',
  'css/bringin.css',
  'css/sources.css',
  'css/questions.css',
];

const PLACE_SPECS = {
  library: { css: ['css/library.css', 'css/adding.css', 'css/stand.css', 'css/details.css'], load: () => import('./places/library.js') },
  reader: { css: ['css/notes.css', 'css/adding.css', 'css/page.css'], load: () => import('./places/reader.js') },
  studio: { css: ['css/notes.css', 'css/studio.css', 'css/page.css'], load: () => import('./places/studio.js') },
  'human-memory': { css: ['css/notes.css', 'css/mind.css'], load: () => import('./places/your-memory.js') },
  'agent-memory': { css: ['css/mind.css'], load: () => import('./places/agents-memory.js') },
  discovery: { css: ['css/mind.css'], load: () => import('./places/discoveries.js') },
  graph: { css: ['css/graph.css', 'css/mind.css'], load: null },
  settings: { css: ['css/settings.css', 'css/backup.css'], load: () => import('./places/settings.js'), allThemes: true },
  export: { css: ['css/press.css'], load: () => import('./places/export.js') },
  'bring-in': { css: ['css/bringin.css'], load: () => import('./places/bring-in.js') },
  sources: { css: ['css/sources.css'], load: () => import('./places/sources.js') },
  questions: { css: ['css/questions.css'], load: () => import('./places/questions.js') },
};

const OVERLAY_CSS = {
  search: ['css/search.css'],
  ask: ['css/ask.css', 'css/arrange.css', 'css/mind.css'],
};

const cssLoaded = new Set();
const cssPromises = new Map();
const themeLoaded = new Set();
const themePromises = new Map();
const placeLoaded = new Set();
const placePromises = new Map();

function markExistingStylesheets() {
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    const href = link.getAttribute('href');
    if (href && link.sheet) cssLoaded.add(href);
  }
}

function insertLink(link, href) {
  const head = document.head;
  if (href.startsWith('themes/')) {
    const anchor = head.querySelector('meta[name="ax-themes"]') || head.querySelector('link[href="css/places.css"]');
    if (anchor) anchor.before(link);
    else head.appendChild(link);
    return;
  }
  const rank = PLACE_CSS_ORDER.indexOf(href);
  const anchor = head.querySelector('meta[name="ax-places"]');
  if (rank >= 0) {
    for (const existing of head.querySelectorAll('link[rel="stylesheet"]')) {
      const eh = existing.getAttribute('href');
      const er = PLACE_CSS_ORDER.indexOf(eh);
      if (er > rank) { existing.before(link); return; }
    }
  }
  if (anchor) anchor.before(link);
  else head.appendChild(link);
}

export function isCssLoaded(href) {
  if (cssLoaded.has(href)) return true;
  const link = document.querySelector(`link[rel="stylesheet"][href="${href}"]`);
  if (link && link.sheet) { cssLoaded.add(href); return true; }
  return false;
}

export function ensureCss(href) {
  if (isCssLoaded(href)) return Promise.resolve();
  const pending = cssPromises.get(href);
  if (pending) return pending;
  let link = document.querySelector(`link[rel="stylesheet"][href="${href}"]`);
  const p = new Promise((resolve) => {
    const done = () => { cssLoaded.add(href); resolve(); };
    if (link) {
      if (link.sheet) { done(); return; }
      link.addEventListener('load', done, { once: true });
      link.addEventListener('error', done, { once: true });
      return;
    }
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    insertLink(link, href);
  });
  cssPromises.set(href, p);
  return p;
}

export const isThemeLoaded = (id) => themeLoaded.has(id);

export function ensureTheme(id) {
  if (!THEME_IDS.includes(id)) return Promise.resolve();
  if (themeLoaded.has(id)) return Promise.resolve();
  const pending = themePromises.get(id);
  if (pending) return pending;
  const p = Promise.all([
    ensureCss(`themes/${id}/theme.css`),
    import(`../themes/${id}/theme.js`),
  ]).then(() => {
    themeLoaded.add(id);
  }).catch((e) => {
    themePromises.delete(id);
    throw e;
  });
  themePromises.set(id, p);
  return p;
}

export function ensureAllThemes() {
  return Promise.all(THEME_IDS.map((id) => ensureTheme(id)));
}

export const isKnownPlace = (surface) => Object.prototype.hasOwnProperty.call(PLACE_SPECS, surface);

export function isPlaceLoaded(surface) {
  const s = isKnownPlace(surface) ? surface : 'library';
  return placeLoaded.has(s);
}

export function ensurePlace(surface) {
  const s = isKnownPlace(surface) ? surface : 'library';
  if (placeLoaded.has(s)) return Promise.resolve(places[s]);
  const pending = placePromises.get(s);
  if (pending) return pending;
  const spec = PLACE_SPECS[s];
  const tasks = spec.css.map(ensureCss);
  if (spec.load) tasks.push(spec.load().then((mod) => registerPlace(s, mod)));
  if (spec.allThemes) tasks.push(ensureAllThemes());
  const p = Promise.all(tasks).then(() => {
    placeLoaded.add(s);
    return places[s];
  }).catch((e) => {
    placePromises.delete(s);
    throw e;
  });
  placePromises.set(s, p);
  return p;
}

export function isOverlayLoaded(name) {
  return (OVERLAY_CSS[name] || []).every(isCssLoaded);
}

export function ensureOverlay(name) {
  return Promise.all((OVERLAY_CSS[name] || []).map(ensureCss));
}

/** Runs fn synchronously so focus and keystrokes are never dropped, while ensuring overlay CSS without FOUC. */
export function withOverlay(name, fn, hostId = null) {
  if (isOverlayLoaded(name)) { fn(); return; }
  const host = hostId && document.getElementById(hostId);
  if (host) host.style.opacity = '0';
  fn();
  ensureOverlay(name).finally(() => { if (host) host.style.opacity = ''; });
}

// ---------- idle preloading ----------
// Quietly warms remaining overlays, places, and themes after first paint so switching feels instant.
let idleScheduled = false;
export function scheduleIdlePreload() {
  if (idleScheduled) return;
  idleScheduled = true;
  markExistingStylesheets();
  const idle = typeof requestIdleCallback === 'function'
    ? (fn) => requestIdleCallback(fn, { timeout: 2000 })
    : (fn) => setTimeout(fn, 120);

  const stages = [
    () => Promise.all(['search', 'ask'].map(ensureOverlay)),
    () => Promise.all(['library', 'reader', 'human-memory', 'agent-memory', 'discovery', 'graph'].map(ensurePlace)),
    ...Array.from({ length: Math.ceil(THEME_IDS.length / 3) }, (_, i) =>
      () => Promise.all(THEME_IDS.slice(i * 3, i * 3 + 3).map(ensureTheme))
    ),
    () => Promise.all(['studio', 'settings', 'export', 'bring-in', 'sources', 'questions'].map(ensurePlace)),
  ];

  const runNext = (idx) => {
    if (idx >= stages.length) return;
    idle(() => {
      stages[idx]().catch(() => {}).finally(() => {
        setTimeout(() => runNext(idx + 1), 80);
      });
    });
  };

  requestAnimationFrame(() => requestAnimationFrame(() => {
    setTimeout(() => runNext(0), 250);
  }));
}
