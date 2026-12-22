import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getState } from '../writes.mjs';
import { wrapState } from '../http.mjs';

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../ui');

const THEME_ORDER = [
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

const PLACE_ENTRY = {
  library: 'js/places/library.js',
  reader: 'js/places/reader.js',
  studio: 'js/places/studio.js',
  'human-memory': 'js/places/your-memory.js',
  'agent-memory': 'js/places/agents-memory.js',
  discovery: 'js/places/discoveries.js',
  graph: 'js/places/graph.js',
  settings: 'js/places/settings.js',
  export: 'js/places/export.js',
  'bring-in': 'js/places/bring-in.js',
  sources: 'js/places/sources.js',
  questions: 'js/places/questions.js',
};

// Canonical cascade order of every place and overlay stylesheet (after css/places.css).
// Single source of truth shared with ui/js/loader.js via window.__AX_BOOT.
const PLACE_CSS_ORDER = [
  'css/library.css',
  'css/notes.css',
  'css/adding.css',
  'css/stand.css',
  'css/details.css',
  'css/studio.css',
  'css/ask.css',
  'css/arrange.css',
  'css/graph.css',
  'css/page.css',
  'css/settings.css',
  'css/agents-see.css',
  'css/backup.css',
  'css/mind.css',
  'css/search.css',
  'css/press.css',
  'css/bringin.css',
  'css/sources.css',
  'css/questions.css',
];

const PLACE_CSS_CANDIDATES = {
  library: ['css/library.css', 'css/adding.css', 'css/stand.css', 'css/details.css'],
  reader: ['css/notes.css', 'css/adding.css', 'css/page.css'],
  studio: ['css/notes.css', 'css/studio.css', 'css/page.css'],
  'human-memory': ['css/notes.css', 'css/mind.css'],
  'agent-memory': ['css/mind.css'],
  discovery: ['css/mind.css'],
  graph: ['css/graph.css', 'css/mind.css'],
  settings: ['css/settings.css', 'css/agents-see.css', 'css/backup.css'],
  export: ['css/press.css'],
  'bring-in': ['css/bringin.css'],
  sources: ['css/page.css', 'css/sources.css'],
  questions: ['css/questions.css'],
};

const TOKEN_PROP_RE = /^(?:--f-[a-z-]+|--label-case|--bar-[a-z-]+|--ground|--ground-ink|--ground-soft|--ink|--ink-soft|--leaf|--rule|--accent|color-scheme)$/;

/** Extracts a compact root-token fallback stylesheet across all themes (for scale/bar checks before full theme CSS loads). */
function buildThemeTokensCss() {
  const out = [];
  for (const id of THEME_ORDER) {
    const file = path.join(UI_DIR, 'themes', id, 'theme.css');
    if (!fs.existsSync(file)) continue;
    const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Match top-level html[data-theme="<id>"]... { ... } blocks
    const blockRe = new RegExp(`(html\\[data-theme=["']?${id}["']?\\][^{]*?)\\{([^}]*)\\}`, 'g');
    for (const m of css.matchAll(blockRe)) {
      const sel = m[1].trim();
      // Keep only root selectors (no descendant combinators like `.page` or `#head`)
      if (/[.#>~+\s]/.test(sel.replace(/\s*,\s*/g, ','))) continue;
      const decls = [];
      for (const part of m[2].split(';')) {
        const colon = part.indexOf(':');
        if (colon < 0) continue;
        const prop = part.slice(0, colon).trim();
        const val = part.slice(colon + 1).trim();
        if (val && TOKEN_PROP_RE.test(prop)) decls.push(`${prop}:${val}`);
      }
      if (decls.length) out.push(`${sel}{${decls.join(';')}}`);
    }
  }
  return out.join('\n');
}

/** Parses fonts/fonts.css to map each font-family to its primary normal-weight Latin font URL(s). */
function buildThemeFonts() {
  const fontsPath = path.join(UI_DIR, 'fonts', 'fonts.css');
  const familyUrls = new Map();
  if (fs.existsSync(fontsPath)) {
    const css = fs.readFileSync(fontsPath, 'utf8');
    for (const m of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
      const b = m[1];
      const fam = b.match(/font-family:\s*"([^"]+)"/)?.[1];
      const style = b.match(/font-style:\s*([^;]+)/)?.[1]?.trim();
      const weight = b.match(/font-weight:\s*([^;]+)/)?.[1]?.trim() || '';
      const url = b.match(/url\("([^"]+)"\)/)?.[1];
      if (!fam || !url || style !== 'normal') continue;
      if (url.includes('latin-ext') || url.includes('greek')) continue;
      const covers400 = weight === '400' || /\b400\b/.test(weight) || (() => {
        const p = weight.split(/\s+/).map(Number);
        return p.length === 2 && p[0] <= 400 && p[1] >= 400;
      })();
      if (!covers400) continue;
      if (!familyUrls.has(fam)) familyUrls.set(fam, new Set());
      familyUrls.get(fam).add(url);
    }
  }
  const byTheme = {};
  for (const id of THEME_ORDER) {
    const file = path.join(UI_DIR, 'themes', id, 'theme.css');
    const urls = new Set();
    if (fs.existsSync(file)) {
      const css = fs.readFileSync(file, 'utf8');
      for (const role of ['--f-display', '--f-text', '--f-label']) {
        const m = css.match(new RegExp(`${role}\\s*:\\s*([^;]+);`));
        if (!m) continue;
        const first = m[1].split(',')[0].trim().replace(/^["']|["']$/g, '');
        const found = familyUrls.get(first);
        if (found) for (const u of found) urls.add(u);
      }
    }
    byTheme[id] = [...urls];
  }
  return byTheme;
}

/** Statically traces ES module imports under app/ui/ (skipping dynamic import()). */
function traceModules(entryRel, exclude = new Set()) {
  const seen = new Set();
  const stack = [path.resolve(UI_DIR, entryRel)];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur.startsWith(UI_DIR)) continue;
    const rel = path.relative(UI_DIR, cur).replace(/\\/g, '/');
    if (seen.has(rel) || exclude.has(rel)) continue;
    if (!fs.existsSync(cur) || !fs.statSync(cur).isFile()) continue;
    seen.add(rel);
    const src = fs.readFileSync(cur, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    for (const m of src.matchAll(/(?:^|[\s;])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
      const spec = m[1];
      if (!spec.startsWith('.')) continue;
      stack.push(path.resolve(path.dirname(cur), spec));
    }
  }
  return [...seen];
}

function buildBootManifest() {
  const coreMods = traceModules('js/main.js');
  const coreSet = new Set(coreMods);
  const themeMods = {};
  for (const id of THEME_ORDER) {
    themeMods[id] = traceModules(`themes/${id}/theme.js`, coreSet);
  }
  const placeMods = {};
  const placeCss = {};
  for (const [surface, entry] of Object.entries(PLACE_ENTRY)) {
    placeMods[surface] = traceModules(entry, coreSet);
    placeCss[surface] = (PLACE_CSS_CANDIDATES[surface] || []).filter(
      (href) => fs.existsSync(path.join(UI_DIR, href))
    );
  }
  return {
    themes: THEME_ORDER,
    tokensCss: buildThemeTokensCss(),
    fonts: buildThemeFonts(),
    coreMods: coreMods.filter((m) => m !== 'js/main.js'),
    themeMods,
    placeMods,
    placeCss,
    cssOrder: PLACE_CSS_ORDER.filter((href) => fs.existsSync(path.join(UI_DIR, href))),
  };
}

const BOOT = buildBootManifest();
const BOOT_JSON = JSON.stringify(BOOT);

// What the page needs before its first paint: the state as you left it, your theme put on,
// the worn theme's fonts preloaded, and only the worn theme's and opening place's styles and modules queued.
const script = (state) => `{
  const state = window.ALEXANDRIA_STATE = ${JSON.stringify(state)};
  const B = ${BOOT_JSON};
  const page = document.documentElement.dataset;
  const q = new URLSearchParams(location.search), fresh = q.has('fresh');
  const askedTheme = q.get('theme') || (!fresh && typeof state.theme === 'string' ? state.theme : null);
  const theme = B.themes.includes(askedTheme) ? askedTheme : B.themes[0];
  page.theme = theme;
  const askedLight = q.get('light');
  const light = askedLight === 'day' || askedLight === 'night'
    ? askedLight
    : state['light.computer'] === true
      ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day')
      : state['light.' + theme];
  if (typeof light === 'string') page.light = light; else delete page.light;

  const rawHash = location.hash.length > 1
    ? location.hash.slice(1)
    : (!fresh && typeof state.lastPlace === 'string' && state.lastPlace.startsWith('#') ? state.lastPlace.slice(1) : 'library');
  const rawSurface = rawHash.split(/[/?]/)[0] || 'library';
  const surface = Object.prototype.hasOwnProperty.call(B.placeCss, rawSurface) ? rawSurface : 'library';
  const themeCss = 'themes/' + theme + '/theme.css';
  const placeCss = B.placeCss[surface] || [];
  window.__AX_BOOT = { theme, light: page.light || null, surface, themeCss, placeCss, allPlaceCss: B.placeCss, cssOrder: B.cssOrder };

  const head = document.head;
  if (head) {
    const st = document.createElement('style');
    st.id = 'ax-theme-faces';
    st.textContent = B.tokensCss;
    head.appendChild(st);
    const addLink = (attrs) => {
      const el = document.createElement('link');
      for (const k in attrs) el.setAttribute(k, attrs[k]);
      head.appendChild(el);
    };
    for (const href of (B.fonts[theme] || [])) {
      addLink({ rel: 'preload', as: 'font', href, crossorigin: '' });
    }
    for (const href of [themeCss, 'css/places.css', ...placeCss]) {
      addLink({ rel: 'preload', as: 'style', href });
    }
    const mods = new Set([...B.coreMods, ...(B.themeMods[theme] || []), ...(B.placeMods[surface] || [])]);
    for (const href of mods) {
      addLink({ rel: 'modulepreload', href });
    }
  }
}
`;

export const routes = [
  {
    method: 'GET',
    path: '/api/start.js',
    async handler(_req, res, { archiveDir }) {
      const { state } = wrapState(await getState(archiveDir));
      const body = Buffer.from(script(state), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    },
  },
];
