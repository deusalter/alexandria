/* The agents' hand on the interface.
   hand.direct(list) runs directives shaped like tool calls: { agent, verb, target, params, reason }.
   Everything an agent changes is listed in plain words, marked with that agent's name, can be stepped back
   and reverted, and U shows the interface as it was. What the limits forbid is refused, and the refusal is
   logged. window.alexandria is the same thing from outside. */
import { A, agentName, api } from './archive.js';
import { emit, on } from './bus.js';
import { command, keyed } from './commands.js';
import { h, twin } from './dom.js';
import { families, names, voices } from './typefaces.js';
import { graphLooks } from './graph-looks.js';
import { computeLibraryPull } from './library-pull.js';
import { PAINTED, known, making, worn } from './mind/compositions.js';
import { LAID } from './mind/laid.js';

let deskLay = null;
let deskPending = null;
function layDesk(laid) {
  deskPending = laid || null;
  if (deskLay) return void deskLay(deskPending);
  if (!deskPending) return;
  import('./mind/desk.js').then(({ lay }) => {
    deskLay = lay;
    deskLay(deskPending);
  }).catch(() => {});
}
import { walk } from './mind/path.js';
import { travel } from './mind/travel.js';
import { dayOf } from './morning.js';
import { calm, registerOverlay } from './overlay.js';
import { announce, toast } from './pieces.js';
import { GRAPHS, currentGraph, graphHost } from './places/graph.js';
import { backTo, go, redraw } from './router.js';
import { state } from './state.js';
import { store } from './store.js';
import { dress } from './loader.js';
import { followsComputer, lightFor, themeOrder, themes, userSetTheme, wear } from './themes.js';

const AGENT_ALIAS = { 'claude-code': 'claude', claude: 'claude', codex: 'codex', antigravity: 'antigravity' };
const whose = id => agentName(AGENT_ALIAS[id] || id || 'An agent'); // one with no hand here goes by the name it gave

// The limits (docs/THEMES.md). An agent may move within these, never past them.
const BOUNDS = {
  size: [17, 24], leading: [1.45, 1.8], measure: [56, 72], warmth: [-1, 1], contrast: [0.85, 1],
  minContrastRatio: 7, maxContrastRatio: 16,
};
const REGIONS = {
  notes: { place: ['margin', 'inline'] },
  glosses: { state: ['margin', 'folded'] },
  chrome: { state: ['normal', 'quiet'] },
  chapters: { state: ['open', 'folded'] },
  graph: { graph: null },
};
const TEXT_EDIT_VERBS = new Set(['text.edit', 'words.edit', 'memory.edit', 'note.edit', 'manuscript.edit']);
// What an agent forgot because you told it to is a step like the others, for that day. It changes nothing on the page and is
// not signed there, no look is kept with it, and "Undo all" leaves it: it comes back only when you step back to it.
const FORGET = 'memory.forget';
const forgets = e => e.d.verb === FORGET;
const YOUR_WORD_REGIONS = new Set(['your-words', 'manuscript', 'text', 'words']);
const OWN_LOOKS = {
  planet: ['atmosphere', 'plate'],
  cloisonne: ['refire', 'light'],
  murmuration: ['light', 'weather', 'gild'],
  celestial: ['ink', 'light'],
  pixelfield: ['ink', 'screen', 'plate'],
};
const ownLook = e => e.d.verb === 'graph.direct' && (e.d.params?.list || []).some(x => OWN_LOOKS[e.graph]?.includes(x.verb));
const LIBRARY_ORDERS = ['acquired', 'author', 'title', 'year', 'marked'];
const LIST_SURFACE_ALIAS = { notes: 'human-memory' };
const LIST_RULES = {
  'human-memory': {
    list: ['entries', 'notes'],
    order: ['chronological', 'reverse', 'kind', 'count', 'title'],
  },
};

function normListSurface(surf) {
  return LIST_SURFACE_ALIAS[surf] || surf;
}

function buildPullFromIds(ids, label, query, { allowUnloaded = false } = {}) {
  const seen = new Set();
  const kept = [];
  let bookCount = 0;
  let msCount = 0;
  const archiveLoaded = (A.works && A.works.length > 0) || (A.manuscripts && A.manuscripts.length > 0);
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) continue;
    if (!archiveLoaded && allowUnloaded) {
      seen.add(id);
      kept.push(id);
      if (id.startsWith('ms-')) msCount++;
      else bookCount++;
      continue;
    }
    const item = A.get(id);
    if (!item) continue;
    const isMs = id.startsWith('ms-') && (A.manuscripts || []).some(m => m.id === id);
    const isWork = !isMs && (A.works || []).some(w => w.id === id);
    if (!isMs && !isWork) continue;
    seen.add(id);
    kept.push(id);
    if (isMs) msCount++;
    else bookCount++;
  }
  const cleanLabel = typeof label === 'string' ? label.trim().slice(0, 80) : '';
  const fallbackLabel = bookCount > 0 && msCount === 0
    ? `${bookCount} ${bookCount === 1 ? 'book' : 'books'} pulled forward`
    : bookCount > 0 && msCount > 0
      ? `${bookCount} ${bookCount === 1 ? 'book' : 'books'} and ${msCount} ${msCount === 1 ? 'manuscript' : 'manuscripts'} pulled forward`
      : msCount > 0
        ? `${msCount} ${msCount === 1 ? 'manuscript' : 'manuscripts'} pulled forward`
        : '';
  return {
    query: typeof query === 'string' ? query.trim() : '',
    ids: kept,
    bookCount,
    msCount,
    count: kept.length,
    label: cleanLabel || fallbackLabel,
  };
}

function untouchedState(theme, light) {
  return {
    theme, light,
    tune: {},
    notes: null, glosses: null, chrome: null, graph: null, chapters: null,
    libraryOrder: null,
    libraryPull: null,
    lists: { 'human-memory': null },
    laid: {}, // what an agent laid out for you, by its name in mind/laid.js
    by: {},
  };
}

export const hand = {
  log: [],      // { n, batch, d, status: 'applied'|'refused'|'superseded'|'stepped-back'|'sent'|'silent'|'left', why, statusNote }
  layout: {
    notes: null, glosses: null, chrome: null, graph: null, chapters: null,
    libraryOrder: null, libraryPull: null,
    lists: { 'human-memory': null },
    laid: {}, tune: {}, by: {},
  },
  base: null,   // { theme, light } before any agent touched anything
  views: [],
  holding: false,
};
let nextBatch = 1;
let nextN = 1;
let lastTs = 0;
const nextTs = () => (lastTs = Math.max(Date.now(), lastTs + 1));
const MAX_STORED_HISTORY = 40;
const replayedOnFrame = new WeakMap(); // iframe -> Set<entry>

function cleanDirectiveForStore(d) {
  if (!d || typeof d !== 'object') return d;
  const params = {};
  for (const [k, v] of Object.entries(d.params || {})) {
    if (!k.startsWith('_')) params[k] = v;
  }
  return {
    agent: d.agent,
    verb: d.verb,
    target: d.target || {},
    params,
    ...(d.why ? { why: d.why } : {}),
    ...(d.reason ? { reason: d.reason } : {}),
  };
}

// drawn false: the page still shows what was there, and what it was taken from is still needed to draw it.
function saveState(drawn = true) {
  const isAct = e => e.status === 'applied' || e.status === 'sent';
  const activeEntries = hand.log.filter(isAct);
  const inactiveEntries = hand.log.filter(e => !isAct(e)).slice(-MAX_STORED_HISTORY);
  const keepSet = new Set([...activeEntries, ...inactiveEntries]);
  const keptLog = hand.log
    .filter(e => keepSet.has(e))
    .map(e => ({
      n: e.n,
      ...(typeof e.ts === 'number' && Number.isFinite(e.ts) ? { ts: e.ts } : {}),
      ...(typeof e.redoAt === 'number' && Number.isFinite(e.redoAt) ? { redoAt: e.redoAt } : {}),
      batch: e.batch,
      d: cleanDirectiveForStore(e.d),
      status: e.status,
      why: e.why || null,
      statusNote: e.statusNote || null,
      at: e.at || '',
      ...(e.graph ? { graph: e.graph } : {}),
      ...(e.from ? { from: e.from } : {}),
      ...(e.chosen ? { chosen: true } : {}),
      ...(e.ownFaces ? { ownFaces: e.ownFaces } : {}),
      ...(e.gave ? { gave: true } : {}),
      ...(e.light ? { light: e.light } : {}),
      ...(e.applied != null ? { applied: e.applied } : {}),
      ...(e.shellRefused ? { shellRefused: e.shellRefused } : {}),
      ...(e.graphRefused ? { graphRefused: e.graphRefused } : {}),
    }));
  const anyOn = effectiveActive().length > 0 || graphActiveAll().length > 0;
  if (!anyOn && drawn) hand.base = null;
  store.set('hand.state', { base: anyOn ? hand.base : null, nextBatch, nextN, log: keptLog }, { immediate: true });
}

function refuse(d, why) { return { ok: false, why }; }
function check(d) {
  const p = d.params || {}, t = d.target || {};
  if (!AGENT_ALIAS[d.agent]) return refuse(d, 'Unknown agent. Only Claude Code, Codex and Antigravity have a hand here.');
  if (TEXT_EDIT_VERBS.has(d.verb)) return refuse(d, 'Your own words are never changed by an agent.');
  switch (d.verb) {
    case 'theme.switch':
      if (!themes[p.theme]) return refuse(d, `There is no theme called “${p.theme}”.`);
      if (p.light && !themes[p.theme].conditions.includes(p.light)) return refuse(d, `${themes[p.theme].name} has no ${p.light} condition.`);
      return { ok: true };
    case 'tokens.tune':
      for (const k of Object.keys(p)) {
        if (Object.hasOwn(voices, k)) {
          if (p[k] !== 'theme' && !families.includes(p[k])) return refuse(d, 'Choose a bundled face or the theme.');
          continue;
        }
        if (!BOUNDS[k]) return refuse(d, `“${k}” is not a token an agent may tune. Tunable: size, leading, measure, warmth, contrast.`);
        const [lo, hi] = BOUNDS[k];
        if (typeof p[k] !== 'number' || p[k] < lo || p[k] > hi) return refuse(d, `${k} ${p[k]} is outside the limits (${lo} to ${hi}).` + (k === 'size' && p[k] < lo ? ' Body text may not be set below 17 px.' : '') + (k === 'contrast' && p[k] < lo ? ' Lowering contrast that far would fail the 7:1 reading floor.' : ''));
      }
      if (p.contrast != null || p.warmth != null) {
        const ratio = previewRatio(p);
        if (ratio < BOUNDS.minContrastRatio) return refuse(d, `That would leave body text at ${ratio.toFixed(1)}:1 against its page; the floor is 7:1.`);
      }
      return { ok: true };
    case 'layout.arrange': {
      const reg = t.region;
      if (reg === 'marks' || reg === 'provenance') return refuse(d, 'Provenance marks may never be hidden or restyled by an agent: whose words these are must always be legible.');
      if (YOUR_WORD_REGIONS.has(reg)) return refuse(d, 'Your own words are never changed by an agent.');
      if (reg === 'notes' && p.place && !REGIONS.notes.place.includes(p.place)) return refuse(d, `Your notes may not be moved to the ${p.place}: your words stand on the right or under their paragraph, never on the agents’ side.`);
      if (reg === 'glosses' && p.state === 'hidden') return refuse(d, 'Agent glosses may be folded to a mark, not hidden: what an agent said here must stay findable.');
      if (reg === 'chapters' && p.state === 'hidden') return refuse(d, 'Your chapter list may be folded to a mark, not hidden.');
      if (!REGIONS[reg]) return refuse(d, `“${reg}” is not a region an agent may arrange. Regions: notes, glosses, chrome, chapters, graph.`);
      if (reg === 'graph' && !GRAPHS[p.graph]) return refuse(d, `There is no graph called “${p.graph}”.`);
      for (const [k, allowed] of Object.entries(REGIONS[reg])) if (allowed && p[k] != null && !allowed.includes(p[k])) return refuse(d, `${reg}.${k} may be ${allowed.join(' or ')}, not ${p[k]}.`);
      return { ok: true };
    }
    case 'library.order': {
      if (!p.by || !LIBRARY_ORDERS.includes(p.by)) return refuse(d, `The shelf stands by when acquired, author, title, year, or most marked — not “${p.by ?? ''}”.`);
      return { ok: true };
    }
    case 'library.pull': {
      if (p.clear) return { ok: true };
      if (Array.isArray(p.ids) && p.ids.length) {
        const pull = buildPullFromIds(p.ids, p.label, p.query);
        if (pull.count) {
          d.params.ids = pull.ids.slice();
          d.params._pull = pull;
          return { ok: true };
        }
        if (!String(p.query || '').trim()) return refuse(d, 'None of those books or manuscripts exist in your library; nothing was invented.');
      }
      const q = String(p.query || '').trim();
      if (!q) return refuse(d, 'Pulling books forward needs a subject, question, or real book ids.');
      const pull = computeLibraryPull(q);
      if (!pull || !pull.count) return refuse(d, `No books in your library touch “${q}”; nothing was invented.`);
      d.params._pull = {
        query: pull.query || q,
        ids: Array.isArray(pull.ids) ? pull.ids.slice() : [],
        bookCount: pull.bookCount || 0,
        msCount: pull.msCount || 0,
        count: pull.count,
        label: (typeof p.label === 'string' && p.label.trim().slice(0, 80)) || pull.label || `${pull.count} book${pull.count === 1 ? '' : 's'} that touch ${q}`,
      };
      return { ok: true };
    }
    case 'list.arrange': {
      const surf = normListSurface(t.surface);
      const rules = LIST_RULES[surf];
      if (!rules) return refuse(d, `“${t.surface ?? ''}” is not a list an agent may arrange. Surfaces: human-memory, notes.`);
      const keys = Object.keys(p).filter(k => !k.startsWith('_') && p[k] != null);
      if (!keys.length) return refuse(d, `Arranging ${surf} needs at least one option (${Object.keys(rules).join(', ')}).`);
      for (const k of keys) {
        if (!rules[k]) return refuse(d, `“${k}” cannot be arranged on ${surf}. Allowed: ${Object.keys(rules).join(', ')}.`);
        if (!rules[k].includes(p[k])) return refuse(d, `${surf}.${k} may be ${rules[k].join(', ')}, not “${p[k]}”.`);
      }
      return { ok: true };
    }
    case 'graph.direct': {
      if (!Array.isArray(p.list) || !p.list.length) return refuse(d, 'graph.direct needs params.list: the directives for the graph itself.');
      const G = graphHost, g = G.spec();
      if (!g || !G.frame) return refuse(d, 'No graph is open; open the Graph first.');
      if (!g.embed) return refuse(d, `${g.name} takes no directions.`);
      if (!G.ready) return refuse(d, `${g.name} is still drawing.`);
      const val = graphLooks.validateList(G.gid, p.list);
      if (!val.ok) {
        const badIdx = new Set(val.refused.map(r => r.index));
        const kept = p.list.filter((_, idx) => !badIdx.has(idx));
        const reasons = val.refused.map(r => r.reason).filter(Boolean);
        if (!kept.length) return refuse(d, reasons.join(' ') || 'Refused by shell safety limits.');
        d.params._sendList = kept;
        d.params._shellRefused = reasons;
      }
      return { ok: true };
    }
    case 'graph.compose': {
      p.graph = p.graph || graphHost.gid || currentGraph();
      if (!PAINTED[p.graph]) return refuse(d, `${GRAPHS[p.graph]?.name || 'That'} cannot be painted. These can: ${Object.values(PAINTED).join(', ')}.`);
      if (making && !making.failed) return refuse(d, `${agentName(making.agent)} is painting one just now.`);
      return { ok: true };
    }
    case 'view.keep': if (!p.name) return refuse(d, 'A kept view needs a name.'); return { ok: true };
    case 'view.revert': return { ok: true };
    default: {
      if (!LAID[d.verb]) return refuse(d, `“${d.verb}” is not in the vocabulary. Verbs: theme.switch, tokens.tune, layout.arrange, library.order, library.pull, list.arrange, ${Object.keys(LAID).join(', ')}, graph.direct, graph.compose, view.keep, view.revert.`);
      const why = LAID[d.verb].check(p);
      return why ? refuse(d, why) : { ok: true };
    }
  }
}

// ---------- colour arithmetic for tune ----------
const hex2rgb = hx => { hx = hx.trim().replace('#', ''); if (hx.length === 3) hx = hx.split('').map(c => c + c).join(''); const n = parseInt(hx, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const rgb2hex = c => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
hand.ratio = ratio; hand.hex2rgb = hex2rgb;
function baseTokens() {
  const st = document.documentElement.style, saved = {};
  ['--leaf', '--ground', '--ink', '--ink-you'].forEach(k => { saved[k] = st.getPropertyValue(k); st.removeProperty(k); });
  const cs = getComputedStyle(document.documentElement);
  const out = { leaf: cs.getPropertyValue('--leaf'), ground: cs.getPropertyValue('--ground'), ink: cs.getPropertyValue('--ink'), you: cs.getPropertyValue('--ink-you') };
  for (const k in saved) if (saved[k]) st.setProperty(k, saved[k]);
  return out;
}
function tunedColours(tune) {
  const b = baseTokens(); const leaf = hex2rgb(b.leaf), ground = hex2rgb(b.ground), ink = hex2rgb(b.ink), you = hex2rgb(b.you);
  const dark = lum(leaf) < 0.2;
  const w = tune.warmth || 0;
  const warmT = dark ? [58, 40, 22] : [246, 214, 160], coolT = dark ? [20, 28, 40] : [214, 226, 240];
  const tgt = w >= 0 ? warmT : coolT, a = Math.abs(w) * (dark ? 0.35 : 0.3);
  const L = mix(leaf, tgt, a), G = mix(ground, tgt, a * 0.8);
  const c = tune.contrast == null ? 1 : tune.contrast;
  const I = mix(ink, L, (1 - c) * 1.6), H = mix(you, L, (1 - c) * 1.6);
  return { leaf: rgb2hex(L), ground: rgb2hex(G), ink: rgb2hex(I), you: rgb2hex(H), ratio: ratio(I, L) };
}
function previewRatio(p) { const cur = Object.assign({}, hand.layout.tune || {}, p); return tunedColours(cur).ratio; }
hand.currentRatio = () => { const b = baseTokens(); return ratio(hex2rgb(b.ink), hex2rgb(b.leaf)); };

// ---------- fold the log into a state ----------
function derive(upto) {
  const st = untouchedState(hand.base ? hand.base.theme : state.theme, hand.base ? hand.base.light : state.light);
  for (const e of hand.log.slice(0, upto == null ? hand.log.length : upto)) {
    if (e.status !== 'applied' && !(e.status === 'sent' && e.d.verb === 'graph.direct')) continue;
    const d = e.d, p = d.params || {}, t = d.target || {}, a = AGENT_ALIAS[d.agent];
    if (d.verb === 'theme.switch') { st.theme = p.theme; const has = themes[p.theme].conditions; st.light = [e.light, p.light, st.light].find(x => has.includes(x)) || has[0]; st.by.theme = a; }
    if (d.verb === 'tokens.tune') {
      for (const k of Object.keys(p)) if (!e.ownFaces?.includes(k)) st.tune[k] = p[k];
      st.by.page = a;
    }
    // What is shown in the Graph: the last of these says it. A look out of the graph's own list takes the picture off.
    if (d.verb === 'graph.wear') { st.graph = null; delete st.by.graph; }
    if (d.verb === 'layout.arrange' && t.region === 'graph') delete st.laid.worn;
    if (ownLook(e) && !e.chosen) st.laid.worn = { id: null, graph: e.graph, by: a };
    if (d.verb === 'layout.arrange') { const reg = t.region; const v = p.place || p.state || p.graph; st[reg] = v; st.by[reg] = a; }
    if (d.verb === 'graph.wear' && !p.id) p.graph = (st.laid.worn || worn())?.graph; // it is the same graph, without
    if (LAID[d.verb] && !isOver(e)) { st.laid[LAID[d.verb].as] = { ...p, by: a }; st.by[LAID[d.verb].as] = a; }
    if (d.verb === 'library.order') { delete st.laid.shelves; delete st.by.shelves; st.libraryOrder = p.by; st.by.libraryOrder = a; }
    if (d.verb === 'library.pull') {
      if (p.clear) { st.libraryPull = null; delete st.by.libraryPull; }
      else {
        const pull = p._pull || (Array.isArray(p.ids) && p.ids.length
          ? buildPullFromIds(p.ids, p.label, p.query, { allowUnloaded: true })
          : computeLibraryPull(p.query));
        if (pull && pull.count) {
          const labelled = (typeof p.label === 'string' && p.label.trim().slice(0, 80)) || pull.label;
          st.libraryPull = Object.assign({}, pull, { label: labelled, by: a });
          st.by.libraryPull = a;
        }
      }
    }
    if (d.verb === 'list.arrange') {
      const surf = normListSurface(t.surface);
      if (surf && Object.prototype.hasOwnProperty.call(st.lists, surf)) {
        const prev = Object.assign({}, st.lists[surf] || {});
        const next = Object.assign({}, prev);
        for (const [k, v] of Object.entries(p)) if (!k.startsWith('_') && v != null) next[k] = v;
        if (surf === 'human-memory' && p.list && p.list !== prev.list && p.order == null) delete next.order;
        next.by = a;
        st.lists[surf] = next;
        st.by['list:' + surf] = a;
      }
    }
  }
  return st;
}
function apply(st, opts = {}) {
  const root = document.documentElement.style;
  ['--leaf', '--ground', '--ink', '--ink-you', '--text-size', '--leading', '--measure'].forEach(k => root.removeProperty(k));
  const lists = Object.assign({ 'human-memory': null }, st.lists || {});
  hand.layout = {
    notes: st.notes || null,
    glosses: st.glosses || null,
    chrome: st.chrome || null,
    graph: st.graph || null,
    chapters: st.chapters || null,
    libraryOrder: st.libraryOrder || null,
    libraryPull: st.libraryPull || null,
    lists,
    laid: st.laid,
    tune: st.tune || {},
    by: st.by || {},
  };
  if (st.theme !== state.theme || st.light !== state.light) wear(st.theme, st.light);
  const t = st.tune || {};
  names(store, t);
  if (t.size) root.setProperty('--text-size', t.size + 'px');
  if (t.leading) root.setProperty('--leading', t.leading);
  if (t.measure) root.setProperty('--measure', t.measure + 'ch');
  if (t.warmth != null || t.contrast != null) {
    // Tuned colours start from the theme's own, so they are worked out once its sheet is on the page.
    const laid = hand.layout, colours = () => {
      if (laid !== hand.layout || !getComputedStyle(document.documentElement).getPropertyValue('--leaf') && coming) return; // overtaken, or the sheet never came
      const c = tunedColours(t); root.setProperty('--leaf', c.leaf); root.setProperty('--ground', c.ground); root.setProperty('--ink', c.ink); root.setProperty('--ink-you', c.you);
    };
    const coming = dress(state.theme);
    if (coming) coming.then(colours); else colours();
  }
  if (!opts.noRender) redraw({ waits: true });
  drawStamp(); if (!opts.keepHand && !document.getElementById('hand').hidden) draw();
}
hand.applyLayout = function () {
  document.body.classList.toggle('chrome-quiet', hand.layout.chrome === 'quiet');
  const by = hand.layout.by || {};
  const col = document.querySelector('.reading-body');
  const pageAgent = by.page || by.notes || by.glosses || by.chapters;
  if (col && pageAgent && !hand.holding) col.dataset.arrangedBy = agentName(pageAgent); else if (col) delete col.dataset.arrangedBy;
  walk(hand.layout.laid.path);
  layDesk(hand.layout.laid.desk);
  drawStamp();
};

/** What was laid out for one day (LAID, over) is done with after it, and is signed and stepped back on its own page. */
const isOver = e => (forgets(e) ? e.d.params.day !== dayOf() : !!LAID[e.d.verb]?.over?.(e.d.params || {}));
const isHere = e => (forgets(e) ? !isOver(e) : !LAID[e.d.verb]?.over || (!isOver(e) && LAID[e.d.verb].in(e.d.params)));
function active() { return hand.log.filter(e => e.status === 'applied' && !isOver(e) && !forgets(e)); }
function effectiveActive() { return active().filter(x => x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert'); }

function sentence(d) {
  const p = d.params || {}, t = d.target || {}, a = whose(d.agent);
  if (TEXT_EDIT_VERBS.has(d.verb)) return `${a} asked to edit your own words`;
  switch (d.verb) {
    case FORGET: return `${a} forgot what you asked it to`;
    case 'theme.switch': return `${a} switched the theme to ${themes[p.theme] ? themes[p.theme].name : p.theme}${p.light ? ', ' + (themes[p.theme]?.conditionNames?.[p.light] || p.light) : ''}`;
    case 'tokens.tune': return `${a} retuned the page: ` + Object.entries(p).map(([k, v]) => ({ size: `text ${v} px`, leading: `leading ${v}`, measure: `measure ${v} characters`, warmth: `${v >= 0 ? 'warmer' : 'cooler'} ground (${v})`, contrast: `contrast ×${v}` }[k] || k + ' ' + v)).join(', ');
    case 'layout.arrange': {
      const r = t.region; const v = p.place || p.state || p.graph;
      if (YOUR_WORD_REGIONS.has(r)) return `${a} asked to alter your own words`;
      return `${a} ` + ({
        notes: v === 'inline' ? 'set your notes under their paragraphs, beside the text' : v === 'margin' ? 'set your notes in the right margin' : 'tried to move your notes to the ' + v,
        glosses: v === 'folded' ? 'folded the agents’ glosses to marks' : v === 'margin' ? 'opened the agents’ glosses' : 'tried to set the agents’ glosses to ' + v,
        chapters: v === 'folded' ? 'folded your chapter list to a mark' : v === 'open' ? 'opened your chapter list' : 'tried to set your chapter list to ' + v,
        chrome: `made the navigation ${v}`,
        graph: `chose the graph ${GRAPHS[v]?.name || v}`,
      }[r] || `asked to change “${r}”`);
    }
    case 'library.order': {
      const ord = { acquired: 'as the books came', marked: 'with the most marked first' }[p.by] || 'by ' + p.by;
      return `${a} stood the Library ${ord}`;
    }
    case 'library.pull': {
      if (p.clear) return `${a} cleared the pulled set in the Library`;
      if (p._pull && p._pull.label) return `${a} pulled forward ${p._pull.label}`;
      if (p.label) return `${a} pulled forward ${p.label}`;
      if (Array.isArray(p.ids) && p.ids.length) return `${a} pulled forward ${p.ids.length} item${p.ids.length === 1 ? '' : 's'} in the Library`;
      if (p.query) {
        const pull = computeLibraryPull(p.query);
        if (pull && pull.label) return `${a} pulled forward ${pull.label}`;
      }
      return `${a} asked to pull forward books touching “${p.query || ''}”`;
    }
    case 'list.arrange': {
      const surf = normListSurface(t.surface);
      if (surf === 'human-memory') {
        const ord = { chronological: 'chronological', reverse: 'newest first', kind: 'by kind', count: 'most notes first', title: 'by title' }[p.order] || p.order;
        if (p.list === 'notes') return `${a} opened Your notes in books` + (ord ? `, ordered ${ord}` : '');
        if (p.list === 'entries') return `${a} opened Journals, letters, conversations` + (ord ? `, ordered ${ord}` : '');
        return `${a} arranged Notes` + (ord ? `: ${ord}` : '');
      }
      return `${a} asked to arrange “${t.surface || ''}”`;
    }
    case 'view.keep': return `${a} kept this arrangement as “${p.name}”`;
    case 'graph.direct': {
      const g = GRAPHS[t.graph] || graphHost.spec();
      const gName = g ? g.name : 'the graph';
      if (p.lookName) return `${a} set ${gName} to “${p.lookName}”`;
      const vs = [...new Set((p.list || []).map(x => x.verb))];
      return `${a} arranged ${gName}: ${vs.join(', ')}`;
    }
    case 'view.revert': return `${a} reverted ${p.to === 'last' ? 'its last change' : 'everything'}`;
    default: return LAID[d.verb] && !LAID[d.verb].check(p) ? `${a} ${LAID[d.verb].said(p)}` : `${a} asked for “${d.verb}”`;
  }
}
hand.sentence = sentence;

// ---------- the executor ----------
/** light: the one you chose in a view you kept, whatever the agent had asked for. stay: what is laid out elsewhere waits
    there, and you are not taken to it. */
hand.direct = function (list, { light, stay = false } = {}) {
  if (!Array.isArray(list)) list = [list];
  if (!hand.base) hand.base = { theme: state.theme, light: state.light };
  const batchId = nextBatch++;
  const results = [], was = hand.log.filter(x => x.status === 'applied');
  let painting = false;
  for (const d0 of list) {
    const d = JSON.parse(JSON.stringify(d0)); d.target = d.target || {}; d.params = d.params || {};
    if (d.verb === 'morning.compose') { delete d.why; delete d.reason; } // nothing says why there: docs/design/morning.md
    const c = check(d);
    const e = { n: nextN++, ts: nextTs(), batch: batchId, d, status: c.ok ? 'applied' : 'refused', why: c.why || null, statusNote: null, at: new Date().toTimeString().slice(0, 5) };
    if (light && d.verb === 'theme.switch') e.light = light;
    if (c.ok && d.verb === 'view.keep') {
      e.status = 'applied';
      const v = { name: d.params.name, by: AGENT_ALIAS[d.agent], ...yourLight(effectiveActive()), directives: effectiveActive().map(x => x.d) };
      hand.views = hand.views.filter(x => x.name !== v.name).concat(v);
      store.set('views', hand.views);
    }
    if (c.ok && d.verb === 'view.revert') {
      if (d.params.to === 'last') {
        const last = effectiveActive().pop();
        if (last) {
          const targets = last.batch != null
            ? hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.batch === last.batch && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert')
            : [last];
          targets.slice().reverse().forEach(x => { x.status = 'stepped-back'; if (x.d.verb === 'graph.direct') stepGraphBack(x); });
        }
      } else {
        const gids = [...new Set(hand.log.filter(x => x.d.verb === 'graph.direct' && x.graph && graphHost.frames[x.graph]).map(x => x.graph))];
        hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && !forgets(x)).forEach(x => { x.status = 'stepped-back'; });
        gids.forEach(gid => graphHost.post({ type: 'graph.control', op: 'revert' }, gid));
      }
      e.status = 'applied';
    }
    if (c.ok && d.verb === 'graph.direct') {
      e.graph = d.target.graph = graphHost.gid;
      e.status = 'sent';
      if (d.params._shellRefused && d.params._shellRefused.length) e.shellRefused = d.params._shellRefused.slice();
      const sendList = d.params._sendList || d.params.list;
      sendGraph(e, sendList.map(x => Object.assign({ agent: d.agent }, x)));
    }
    if (c.ok && d.verb === 'graph.compose' && painting) Object.assign(e, { status: 'refused', why: 'It paints one at a time.' });
    else if (c.ok && d.verb === 'graph.compose') { // it is painted while you look, and then put on by graph.wear, which can be stepped back
      const had = d.params.change === true && known().find(c => c.id === (hand.layout.laid.worn || worn())?.id);
      import('./mind/pictures.js').then(({ paintFor }) => paintFor({ agent: AGENT_ALIAS[d.agent], graph: d.params.graph, wish: String(d.params.wish || ''), from: had || null }, (id, from) => {
        hand.direct([{ agent: d.agent, verb: 'graph.wear', params: { id }, reason: d.reason }]);
        hand.log.at(-1).from = from; // Step back takes you to where you asked
        saveState();
      })).catch(err => toast(err.message, 6000));
      results.push({ n: null, batch: null, status: 'applied', said: `${agentName(AGENT_ALIAS[d.agent])} paints your graph`, why: null, shellRefused: null });
      painting = true;
      continue;
    }
    hand.log.push(e);
    results.push({ n: e.n, batch: batchId, status: e.status, said: sentence(d), why: e.why, shellRefused: e.shellRefused || null });
    if (!c.ok) console.info('[alexandria] refused:', sentence(d), '—', c.why);
  }
  // What was laid out is shown: you are taken there, and Step back takes you back.
  const laid = hand.log.filter(x => x.batch === batchId && x.status === 'applied' && LAID[x.d.verb]).pop();
  const to = laid && LAID[laid.d.verb].goes(laid.d.params);
  if (to && !stay) laid.from = state.route.hash;
  if (laid && LAID[laid.d.verb].way?.(laid.d.params, false)) laid.gave = true;
  const from = !to && !stay && whence(was.filter(x => x.status === 'stepped-back')); // an agent may take back what was laid out, too
  const only = painting && !hand.log.some(x => x.batch === batchId); // you are where it is painted already
  const nothing = results.every(r => r.status === 'refused'); // then nothing has changed, and the place you are in is not drawn again: you may be writing in it
  apply(derive(), { noRender: !!(to || from || only) || nothing });
  saveState();
  if (to && !stay) go(to);
  else if (from) backTo(from);
  const applied = hand.log.filter(x => x.batch === batchId && (x.status === 'applied' || x.status === 'sent'));
  if (applied.length) {
    const last = applied[applied.length - 1];
    announce(agentName(AGENT_ALIAS[last.d.agent] || last.d.agent) + ' arranged the page: ' + brief(last.d) + '.');
  } else {
    const refused = hand.log.filter(x => x.batch === batchId && x.status === 'refused');
    if (refused.length) announce('Refused: ' + (refused[0].why || sentence(refused[0].d)));
  }
  return results;
};

/** What gave way to these comes back. Then where you were before the first of them took you to the page you are on, or nothing. */
const giveBack = entries => entries.filter(e => e.gave).forEach(e => LAID[e.d.verb].way(e.d.params, true));
const cameFrom = entries => entries.filter(e => e.from && LAID[e.d.verb].in(e.d.params)).map(e => e.from).find(from => from !== state.route.hash);
const whence = entries => { giveBack(entries); return cameFrom(entries); };
// What is taken back is decided and saved at once. Only how it looks may wait for the page to turn
// (mind/travel.js, given as `show`), so a window closed in between loses nothing, not even the place you go back
// to. Each step is still drawn as it left things, one after another, and asks where to go only then: a step waiting
// before it may move you first.
const now = draw => draw();
function takeBack(entries, show, then) {
  giveBack(entries);
  const left = derive(), made = hand.log.length; // how this step left things
  saveState(false);
  const back = cameFrom(entries);
  if (back) { store.set('lastPlace', back); store.set('lastPlaceState', null); }
  return show(() => {
    const from = cameFrom(entries);
    apply(hand.log.length === made ? left : derive(), { noRender: !!from }); // unless an agent has acted since
    saveState();
    then();
    return from ? backTo(from) : true;
  });
}

/** ids: the entries it took back. */
hand.forgot = function (agent, ids) {
  hand.log.push({ n: nextN++, batch: nextBatch++, d: { agent, verb: FORGET, target: {}, params: { ids, day: dayOf() } }, status: 'applied', why: null, statusNote: null, at: new Date().toTimeString().slice(0, 5) });
  saveState(); hand.redraw();
};
/** The step in which these were forgotten, while it can be taken back. */
hand.forgetting = ids => (ids.length ? hand.log.find(e => forgets(e) && e.status === 'applied' && !isOver(e) && ids.every(id => e.d.params.ids.includes(id)))?.batch ?? null : null);
async function bringBack(e) {
  const set = status => { e.status = status; saveState(); hand.redraw(); };
  set('stepped-back');
  try {
    for (const id of e.d.params.ids) await api('POST', '/api/agent-memory/' + encodeURIComponent(id) + '/restore', { note: 'Stepped back.' });
    toast('Stepped back: ' + sentence(e.d));
  } catch (err) { set('applied'); toast(err.message, 6000); }
  emit('forgotten');
}

function stepBackEntries(entries, show = now) {
  if (forgets(entries[0])) return bringBack(entries[0]);
  entries.slice().reverse().forEach(e => {
    e.status = 'stepped-back';
    if (e.d.verb === 'graph.direct') stepGraphBack(e);
  });
  const last = entries[entries.length - 1];
  return takeBack(entries, show, () => toast('Stepped back: ' + sentence(last.d)));
}

hand.stepBack = function (show) {
  const candidates = hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert' && isHere(x));
  const last = candidates.pop();
  if (!last) { toast('No agent change to step back.'); return false; }
  const batchEntries = last.batch != null
    ? hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.batch === last.batch && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert')
    : [last];
  return stepBackEntries(batchEntries.length ? batchEntries : [last], show);
};

hand.stepBackBatch = function (batchId, show) {
  if (batchId == null) return hand.stepBack(show);
  const batchEntries = hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.batch === batchId && x.d.verb !== 'view.keep' && x.d.verb !== 'view.revert');
  if (!batchEntries.length) { toast('No agent change to step back.'); return false; }
  return stepBackEntries(batchEntries, show);
};

hand.revertAll = function (show = now) {
  if (!anyLook()) { toast('No agent change to undo.'); return; }
  const gids = [...new Set(hand.log.filter(x => x.d.verb === 'graph.direct' && x.graph && graphHost.frames[x.graph]).map(x => x.graph))]; /* every graph ever directed whose frame is alive, also after a Step back */
  const active = hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && !forgets(x));
  active.forEach(x => { x.status = 'stepped-back'; });
  gids.forEach(gid => graphHost.post({ type: 'graph.control', op: 'revert' }, gid));
  return takeBack(active, show, () => {
    const hp = document.getElementById('hand'); if (hp) hp.scrollTop = 0; /* the panel opens on its heading again */
    toast('Undone: as it was before any agent touched it.');
  });
};

/** The light you chose over the one an agent asked for: a kept view keeps it beside what the agents did. */
const yourLight = act => { const light = act.findLast(x => x.d.verb === 'theme.switch' && (x.light || x.d.params.light))?.light; return light ? { light } : {}; };
/** Keeps what the agents have done, under its own name: Search offers it from then on. */
hand.keep = function () {
  const act = effectiveActive().filter(e => !LAID[e.d.verb]?.over), last = act.at(-1);
  if (!last) return;
  const { title, lookName } = last.d.params, name = title || lookName || brief(last.d), by = AGENT_ALIAS[last.d.agent];
  hand.views = hand.views.filter(x => x.name !== name).concat({ name, by, ...yourLight(act), directives: act.map(x => structuredClone(x.d)) });
  store.set('views', hand.views);
  offerViews();
  drawStamp();
  if (!document.getElementById('hand').hidden) draw();
  toast('Kept as “' + name + '”.');
};
const isKept = act => hand.views.some(v => v.directives.length === act.length && v.light === yourLight(act).light && JSON.stringify(v.directives) === JSON.stringify(act.map(x => x.d)));
const offerViews = () => hand.views.forEach(v => command({ id: 'view.' + v.name, name: v.name, group: 'Kept', run: () => travel(() => hand.applyView(v.name)) }));

const graphActiveAll = () => hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.d.verb === 'graph.direct');
const anyLook = () => effectiveActive().length > 0 || graphActiveAll().length > 0;
hand.anyActive = () => anyLook() || hand.log.some(e => forgets(e) && e.status === 'applied' && !isOver(e));

// ---------- the graph's half of the log ----------
// The graph answers each list once, in order; replies are matched first in, first out.
// One queue per graph frame (a graph you left may still be alive, holding its arrangement).
const graphQueues = {};
const queueOf = gid => graphQueues[gid] || (graphQueues[gid] = []);
const graphActive = (gid) => { gid = gid || (graphHost.gid); return hand.log.filter(x => (x.status === 'applied' || x.status === 'sent') && x.d.verb === 'graph.direct' && x.graph === gid); };
hand.graphHeld = gid => graphActive(gid).length > 0;
function markReplayed(frame, e) {
  if (!frame) return;
  let set = replayedOnFrame.get(frame);
  if (!set) { set = new Set(); replayedOnFrame.set(frame, set); }
  set.add(e);
}
function sendGraph(e, list, gid = graphHost.gid, isReplay = false, opts = {}) {
  const q = queueOf(gid);
  const undone = Boolean(isReplay && opts.undone);
  q.push({ entry: e, replay: isReplay, undone });
  const fr = graphHost.frames[gid] && graphHost.frames[gid].frame;
  markReplayed(fr, e);
  if (!isReplay) {
    let cleared = false;
    for (const x of hand.log) {
      if (x.d.verb === 'graph.direct' && x.graph === gid && x.redoAt != null) {
        delete x.redoAt;
        cleared = true;
      }
    }
    if (cleared) saveState();
  }
  const at = typeof e?.ts === 'number' && Number.isFinite(e.ts) ? e.ts : (isReplay ? (Number(e?.n) || 0) : nextTs());
  graphHost.post({
    type: 'graph.direct',
    list,
    entryId: e?.n ?? null,
    at,
    replay: isReplay,
    ...(undone ? { undone: true, redoAt: opts.redoAt } : {}),
  }, gid);
  if (e && !isReplay) setTimeout(() => { if (e.status === 'sent') { e.status = 'silent'; const i = q.findIndex(x => x.entry === e); if (i >= 0) q.splice(i, 1); saveState(); hand.redraw(); } }, 45000);
}
/** Replays any active (and on Atlas, Ctrl+Z-undone redoable) graph.direct arrangements onto a freshly loaded frame. */
hand.replayGraph = function (gid) {
  const rec = graphHost.frames[gid];
  if (!rec || !rec.frame || !rec.ready) return;
  const seen = replayedOnFrame.get(rec.frame);
  if (!seen) graphQueues[gid] = [];
  const forGraph = hand.log.filter(
    x =>
      x.d.verb === 'graph.direct' &&
      x.graph === gid &&
      (x.status === 'applied' || (gid === 'atlas' && x.status === 'stepped-back' && typeof x.redoAt === 'number' && Number.isFinite(x.redoAt))),
  );
  for (const e of forGraph) {
    if (seen && seen.has(e)) continue;
    const rawList = (e.d.params && (e.d.params._sendList || e.d.params.list)) || [];
    if (!rawList.length) continue;
    const val = graphLooks.validateList(gid, rawList);
    const badIdx = new Set((val.refused || []).map(r => r.index));
    const sendList = rawList.filter((_, idx) => !badIdx.has(idx));
    if (!sendList.length) continue;
    const undone = e.status === 'stepped-back';
    sendGraph(e, sendList.map(x => Object.assign({ agent: e.d.agent }, x)), gid, true, undone ? { undone: true, redoAt: e.redoAt } : {});
  }
};
function graphControl(msg) { graphHost.post(Object.assign({ type: 'graph.control' }, msg)); }
// Step back inside the graph: one agent request is one step, in every graph; one stepBack undoes it whole.
function stepGraphBack(e) {
  if (e.applied === 0) return; // refused whole; a reply still on its way still counts (the graph takes messages in order)
  if (!graphHost.frames[e.graph]) return;
  graphHost.post({ type: 'graph.control', op: 'stepBack', entryId: e?.n ?? null }, e.graph);
}
// Your graph was let go with an arrangement still on it: say so in the log, once.
hand.graphLeft = function (gid) {
  let any = false;
  hand.log.forEach(e => { if (e.d.verb === 'graph.direct' && e.graph === gid && (e.status === 'applied' || e.status === 'sent')) { e.status = 'left'; any = true; } });
  if (any) { saveState(); drawStamp(); hand.redraw(); }
};
hand.redraw = () => { if (!document.getElementById('hand').hidden) draw(); };
// Every graph answers in one shape: { type:'graph.directed', ok, applied, refused:[{ index, verb, reason }] }.
// Atlas also notifies the shell when Ctrl+Z / Ctrl+Shift+Z inside the map undoes or redoes an agent's entry.
window.addEventListener('message', ev => {
  const m = ev.data || {};
  if (m.type === 'graph.branched') {
    const gid = graphHost.gidOf(ev.source); if (!gid) return;
    let cleared = false;
    for (const x of hand.log) {
      if (x.d.verb === 'graph.direct' && x.graph === gid && x.redoAt != null) {
        delete x.redoAt;
        cleared = true;
      }
    }
    if (cleared) saveState();
    return;
  }
  if (m.type === 'graph.undid' || m.type === 'graph.redid') {
    const gid = graphHost.gidOf(ev.source); if (!gid) return;
    const entry = m.entryId != null
      ? hand.log.find(x => x.n === m.entryId && x.d.verb === 'graph.direct' && x.graph === gid)
      : (m.type === 'graph.undid'
          ? [...hand.log].reverse().find(x => (x.status === 'applied' || x.status === 'sent') && x.d.verb === 'graph.direct' && x.graph === gid)
          : [...hand.log].reverse().find(x => x.status === 'stepped-back' && x.d.verb === 'graph.direct' && x.graph === gid));
    if (!entry) return;
    const nextStatus = m.type === 'graph.undid' ? 'stepped-back' : 'applied';
    const nextRedoAt = m.type === 'graph.undid'
      ? (typeof m.redoAt === 'number' && Number.isFinite(m.redoAt) ? m.redoAt : nextTs())
      : undefined;
    if (entry.status !== nextStatus || entry.redoAt !== nextRedoAt) {
      entry.status = nextStatus;
      if (nextRedoAt !== undefined) entry.redoAt = nextRedoAt;
      else delete entry.redoAt;
      saveState();
      drawStamp();
      hand.redraw();
    }
    return;
  }
  if (m.type !== 'graph.directed') return;
  const gid = graphHost.gidOf(ev.source); if (!gid) return;
  const item = queueOf(gid).shift(); if (!item) return;
  const e = item.entry;
  if (!e) return;
  if (!item.replay) {
    e.applied = +m.applied || 0;
    e.graphRefused = (m.refused || []).map(r => r.reason);
    e.refusedIdx = (m.refused || []).map(r => r.index);
    if (e.status === 'sent') {
      e.status = e.applied > 0 ? 'applied' : 'refused';
      if (e.status === 'refused') {
        e.why = (GRAPHS[gid] || {}).name + ' refused it.';
        if (ownLook(e)) apply(derive()); // the picture it had taken off is put on again
      }
    }
    saveState();
  } else {
    const appliedNow = +m.applied || 0;
    if (appliedNow === 0 && e.status === 'applied') {
      e.applied = 0;
      e.graphRefused = (m.refused || []).map(r => r.reason);
      e.refusedIdx = (m.refused || []).map(r => r.index);
      e.status = 'refused';
      e.why = (GRAPHS[gid] || {}).name + ' refused it.';
      saveState();
    }
  }
  drawStamp(); hand.redraw(); hand.applyLayout();
});

// Hold: as it was, before any agent. On while U (or a pointer on a hold button) is down; off on its release,
// and also whenever the release could be lost: the window or tab loses focus (focus went into the graph frame).
let graphHeld = false;
hand.untouched = function (on) {
  on = !!on;
  if (on === hand.holding) return;
  if (on && (!hand.base || !hand.anyActive())) return;
  hand.holding = on;
  document.body.classList.toggle('holding', on);
  if (on && graphActive().length) { graphControl({ op: 'untouched', on: true }); graphHeld = true; }
  else if (!on && graphHeld) { graphControl({ op: 'untouched', on: false }); graphHeld = false; }
  const was = on && untouchedState(hand.base.theme, hand.base.light);
  if (was && state.route.surface === 'gathered') was.laid.gathered = hand.layout.laid.gathered; // that page is an agent's altogether: there is nothing it was before
  apply(was || derive(), { keepHand: true });
  announce(on ? 'As it was.' : 'Agent changes back.');
};
const release = () => { if (hand.holding) hand.untouched(false); };
addEventListener('blur', release);
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
document.addEventListener('pointerup', release, true);
document.addEventListener('pointercancel', release, true);
// A button held by the pointer (the stamp's and the hand's): down holds; any pointer release anywhere lets go.
const holdBtn = (label, cls, disabled = false) => h('button', { type: 'button', class: cls || null, title: 'While held (U)', disabled, onpointerdown: e => { if (e.button !== 0 || disabled) return; e.preventDefault(); hand.untouched(true); }, // the frame lets the pointer through while held (shell.css), so the release is heard
  onkeydown: e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !disabled) { e.preventDefault(); hand.untouched(true); } },
  onkeyup: e => { if (e.key === ' ' || e.key === 'Enter') release(); }, onblur: release }, label);
hand.userChangedTheme = function (id) {
  if (!hand.base) return;
  hand.base.theme = id; hand.base.light = state.light;
  let any = false;
  hand.log.forEach(e => { if (e.status === 'applied' && e.d.verb === 'theme.switch') { e.status = 'superseded'; e.statusNote = STATUS.supersededTheme; any = true; } });
  if (any) { apply(derive(), { noRender: true }); saveState(); } else { saveState(); drawStamp(); }
};
hand.userSuperseded = function (verb, surface, opts = {}) {
  const normSurf = surface ? normListSurface(surface) : null;
  let any = false;
  hand.log.forEach(e => {
    if (e.status !== 'applied') return;
    if (verb && e.d.verb !== verb) return;
    if (opts.of && !opts.of(e.d.params || {})) return;
    if (opts.graph && e.graph !== opts.graph) return;
    if (normSurf) {
      const t = e.d.target || {};
      const tSurf = t.surface ? normListSurface(t.surface) : null;
      if (tSurf !== normSurf && t.region !== normSurf) return;
    }
    e.status = 'superseded';
    e.statusNote = STATUS.superseded;
    any = true;
  });
  if (any) { apply(derive(), opts); saveState(); }
};
/** You chose what the Graph shows. That comes before the pictures and the graphs agents chose; what one did to the look of a
    graph stays on that graph, and no longer says which one is shown. */
hand.graphChosen = function () {
  let any = false;
  for (const e of hand.log) {
    if (e.status !== 'applied' && e.status !== 'sent') continue;
    if (e.d.verb === 'graph.wear' || (e.d.verb === 'layout.arrange' && e.d.target?.region === 'graph')) {
      e.status = 'superseded';
      e.statusNote = STATUS.superseded;
    } else if (ownLook(e) && !e.chosen) e.chosen = true;
    else continue;
    any = true;
  }
  if (any) { apply(derive(), { noRender: true }); saveState(); }
};
hand.applyView = function (name) {
  const v = hand.views.find(x => x.name === name); if (!v) return;
  effectiveActive().forEach(x => { x.status = 'stepped-back'; });
  hand.direct(structuredClone(v.directives), { light: v.light });
  toast('View “' + name + '” restored.');
};

hand.describe = function () {
  const st = derive(); const r = state.route || { surface: 'library', arg: null };
  const lines = [
    `place: ${r.surface}${r.arg ? ' (' + r.arg + ')' : ''}`,
    `theme: ${st.theme} [${themeOrder.join(', ')}]; condition: ${st.light}`,
    `body contrast now: ${hand.currentRatio().toFixed(1)}:1 (limits 7–16)`,
    `tokens tunable: size ${BOUNDS.size.join('–')} px, leading ${BOUNDS.leading.join('–')}, measure ${BOUNDS.measure.join('–')} ch, warmth −1–1, contrast 0.85–1`,
    `tuned: ${JSON.stringify(st.tune)}`,
    `regions: notes=${st.notes || 'margin'} glosses=${st.glosses || 'margin'} chrome=${st.chrome || 'normal'} chapters=${st.chapters || 'open'} graph=${st.graph || currentGraph()}`,
    `library: order=${st.libraryOrder || 'default'} pull=${st.libraryPull ? st.libraryPull.label : 'none'}`,
    `lists: ${JSON.stringify(st.lists)}`,
    `never: edit the person's words; hide provenance; move their notes to the agents' side; hide glosses or chapters; text < 17 px; contrast < 7:1; move navigation; change keys`,
    `laid out: ${Object.keys(st.laid).join(', ') || 'nothing'}`,
    `log: ${hand.log.length} directives, ${effectiveActive().length} in force; views: ${hand.views.map(v => v.name).join('; ') || 'none'}`,
  ];
  return lines.join('\n');
};

// ---------- drawing ----------
/** What was done, beside the signature and under an answer: at most six words. */
function brief({ agent, verb, target: t, params: p }) {
  t = t || {}; p = p || {};
  if (LAID[verb]) return LAID[verb].short(p, AGENT_ALIAS[agent] || agent);
  const page = { notes: 'your notes moved', glosses: 'glosses folded', chapters: 'chapters folded', chrome: 'a quieter bar', graph: 'another drawing' };
  const what = {
    'theme.switch': () => (themes[p.theme] || {}).name, 'tokens.tune': () => 'the page retuned', 'layout.arrange': () => page[t.region],
    'library.order': () => ({ acquired: 'as they came', author: 'by author', marked: 'most marked first' })[p.by],
    'library.pull': () => (p.clear ? 'the shelf as it was' : p._pull && p._pull.label), 'graph.direct': () => p.lookName || 'the graph arranged',
  }[verb];
  return (what && what()) || 'the list rearranged';
}
hand.brief = brief;
let stampWas = null; // the button that had the keyboard when "As it was" took its place
function drawStamp() {
  const s = document.getElementById('stamp'), on = document.activeElement, at = s.contains(on) ? on.className : on === document.body && stampWas;
  stampWas = null;
  // A page made for the day takes the place of the one before it: only the last is signed.
  const act = effectiveActive().filter(isHere).filter((e, i, all) => !LAID[e.d.verb]?.over || !all.slice(i + 1).some(x => x.d.verb === e.d.verb)), last = act.at(-1);
  // What you pressed here is drawn again, or gone with the last change: then you are on the page.
  const goOn = () => { if (at) (s.getElementsByClassName(at)[0] || document.getElementById('main')).focus({ preventScroll: true }); };
  if (!act.length) { s.hidden = true; s.replaceChildren(); document.body.removeAttribute('data-arranged'); goOn(); return; }
  const agents = [...new Set(act.map(x => AGENT_ALIAS[x.d.agent]).reverse())]; // the latest first: it is the one you would step back
  document.body.dataset.arranged = agents[0];
  s.hidden = false; s.dataset.agent = agents[0]; s.innerHTML = '';
  // In the bar, on every place: whose it is (press it for the list), what was done, and the way back.
  if (hand.holding) { s.append(h('span', null, 'As it was')); stampWas = at; return; }
  const pull = state.route && state.route.surface === 'library' && hand.layout.libraryPull;
  s.append(h('button', { type: 'button', class: 'st-name', onclick: () => hand.toggle(true), ...keyed('H', 'What the agents changed') }, agentName(agents[0]),
    agents.length > 1 ? [h('span', { class: 'st-rest' }, ', ' + agents.slice(1).map(agentName).join(', ')), h('span', { class: 'st-few' }, ' +' + (agents.length - 1))] : null),
    h('span', { class: 'st-what', title: sentence(last.d) }, pull && pull.label ? pull.label : brief(last.d)),
    h('button', { type: 'button', class: 'st-back', onclick: () => hand.stepBack(travel) }, 'Step back'),
    isKept(act) || LAID[last.d.verb]?.over ? '' : h('button', { type: 'button', class: 'st-keep', onclick: hand.keep }, 'Keep'));
  goOn();
}
const STATUS = {
  superseded: 'Superseded by your choice.',
  supersededTheme: 'Superseded: you chose a theme yourself.',
  'stepped-back': 'Stepped back.',
  sent: 'With the graph…',
  silent: 'The graph did not answer.',
  left: 'Gone with the graph you left.',
};
function draw() {
  const el = document.getElementById('hand'), idle = !anyLook(), word = (words, more) => h('button', { type: 'button', class: 'word', ...more }, words);
  const at = el.contains(document.activeElement) && document.activeElement !== el ? document.activeElement.textContent : null;
  el.replaceChildren(h('div', { class: 'hand-head' }, h('h2', null, 'The agents’ hand'), word('Close', { title: 'Close (Esc)', onclick: () => hand.toggle(false) })));
  if (!hand.log.length) el.append(h('p', { class: 'hand-none' }, 'Nothing yet'));
  else el.append(
    h('div', { class: 'hand-ctl' },
      word('Step back', { disabled: !hand.anyActive(), onclick: () => hand.stepBack(travel) }),
      word('Undo all', { disabled: idle, onclick: () => hand.revertAll(travel) }),
      holdBtn('As it was', 'word hand-was', idle)),
    // The latest first: it is the one you would step back.
    h('ol', { class: 'hlog', reversed: true }, hand.log.map(e => {
      const a = AGENT_ALIAS[e.d.agent], name = whose(e.d.agent), said = sentence(e.d);
      const no = [...(e.shellRefused || []).map(w => 'Refused: ' + w), ...(e.graphRefused || []).map(w => 'Refused by ' + (GRAPHS[e.graph] || {}).name + ': ' + w)];
      // Part refused, part applied: say both, so "Refused" is not read as "nothing happened".
      if (no.length && e.applied > 0) no.unshift(e.applied + ' applied, ' + no.length + ' refused');
      if (e.status === 'refused' && !(e.graphRefused || []).length) no.push('Refused: ' + e.why);
      return h('li', { class: 'he st-' + e.status, 'data-agent': a },
        h('p', { class: 'hs' }, h('b', { class: 'mk-name', 'data-agent': a }, name), said.startsWith(name) ? said.slice(name.length) : ' ' + said),
        h('time', { class: 'he-at' }, e.at),
        e.d.reason ? h('p', { class: 'hr', dir: 'auto' }, '“' + e.d.reason + '”') : null,
        no.map(w => h('p', { class: 'hw' }, w)),
        ['applied', 'refused'].includes(e.status) ? null : h('p', { class: 'ho' }, e.statusNote || STATUS[e.status] || e.status));
    }).reverse()));
  if (hand.views.length) el.append(h('h3', { class: 'hand-part caps' }, 'Kept views'),
    h('div', { class: 'views' }, hand.views.map(v => word(v.name, { onclick: () => hand.applyView(v.name) }))));
  // Drawn again under your fingers: the same word has the focus, so that you can step back once more.
  if (at != null) ([...el.querySelectorAll('button:enabled')].find(b => b.textContent === at) || el.querySelector('button')).focus({ preventScroll: true });
}
let handFrom = null, handReg = null;
function ensureHandReg(el) {
  if (handReg) return handReg;
  calm(el, { from: 'right' });
  handReg = registerOverlay({
    el,
    group: 'hand',
    coexist: true,
    dismissOutside: true,
    ignoreOutside: (t) => Boolean(t?.closest?.('#stamp')),
    handleFocus: false,
    isOpen: () => !el.hidden,
    onClose: ({ restoreFocus }) => hideHand(el, restoreFocus),
  });
  return handReg;
}
function hideHand(el, restoreFocus = true) {
  if (el.hidden) return;
  el.hidden = true;
  document.body.classList.toggle('hand-open', false);
  dispatchEvent(new Event('resize'));
  if (restoreFocus && (el.contains(document.activeElement) || document.activeElement === document.body)) {
    const back = (handFrom && handFrom.isConnected && !handFrom.closest('[hidden]') && handFrom) || twin(handFrom) || document.getElementById('main');
    handFrom = null;
    back?.focus({ preventScroll: true });
  } else {
    handFrom = null;
  }
}
hand.toggle = function (show, { restoreFocus = true } = {}) {
  const el = document.getElementById('hand');
  const reg = ensureHandReg(el);
  show = show == null ? el.hidden : show;
  if (show) {
    if (el.hidden) handFrom = document.activeElement;
    draw();
    el.hidden = false; document.body.classList.toggle('hand-open', true);
    reg.open({ from: handFrom });
    dispatchEvent(new Event('resize')); // the place is narrower now, or as wide as it was
    (el.querySelector('button:not([disabled])') || el).focus({ preventScroll: true });
  } else {
    if (!reg.close({ reason: 'program', restoreFocus })) hideHand(el, restoreFocus);
  }
};
/** Once, when the app starts: the views and active arrangements you kept, and the way in from outside. */
hand.start = function () {
  names(store, {});
  on('face:chosen', voice => {
    // A personal choice replaces just that part of a signed change, never its size or spacing.
    for (const e of hand.log) if (e.status === 'applied' && e.d.verb === 'tokens.tune' && Object.hasOwn(e.d.params, voice)) {
      e.ownFaces = [...new Set([...(e.ownFaces || []), voice])];
      if (Object.keys(e.d.params).every(k => e.ownFaces.includes(k))) { e.status = 'superseded'; e.statusNote = STATUS.superseded; }
    }
    apply(derive(), { noRender: true }); saveState();
  });
  hand.views = store.get('views', []);
  offerViews();
  const saved = store.get('hand.state', null);
  if (saved && Array.isArray(saved.log) && saved.log.length) {
    hand.log = saved.log
      .filter(e => e && typeof e === 'object' && e.d && typeof e.d.verb === 'string' && !isOver(e))
      .map((e, idx) => {
        const ts = typeof e.ts === 'number' && Number.isFinite(e.ts) ? e.ts : idx + 1;
        if (ts > lastTs) lastTs = ts;
        const redoAt = typeof e.redoAt === 'number' && Number.isFinite(e.redoAt) ? e.redoAt : null;
        if (redoAt != null && redoAt > lastTs) lastTs = redoAt;
        return {
          n: Number(e.n) || idx + 1,
          ts,
          ...(redoAt != null ? { redoAt } : {}),
          batch: Number(e.batch) || 1,
          d: Object.assign({ target: {}, params: {} }, e.d),
          status: e.status === 'sent' && e.d.verb === 'graph.direct' ? 'applied' : (e.status || 'applied'),
          why: e.why || null,
          statusNote: e.statusNote || null,
          at: e.at || '',
          ...(e.graph ? { graph: e.graph } : {}),
          ...(e.from ? { from: e.from } : {}),
          ...(e.chosen ? { chosen: true } : {}),
          ...(Array.isArray(e.ownFaces) ? { ownFaces: e.ownFaces.filter(k => Object.hasOwn(voices, k)) } : {}),
          ...(e.gave ? { gave: true } : {}),
          ...(e.light ? { light: e.light } : {}),
          ...(e.applied != null ? { applied: e.applied } : {}),
          ...(e.shellRefused ? { shellRefused: e.shellRefused } : {}),
          ...(e.graphRefused ? { graphRefused: e.graphRefused } : {}),
        };
      });
    const maxBatch = hand.log.reduce((m, e) => Math.max(m, Number(e.batch) || 0), 0);
    const maxN = hand.log.reduce((m, e) => Math.max(m, Number(e.n) || 0), 0);
    nextBatch = Math.max(1, Number(saved.nextBatch) || 1, maxBatch + 1);
    nextN = Math.max(1, Number(saved.nextN) || 1, maxN + 1);
    const hasActive = effectiveActive().length > 0 || graphActiveAll().length > 0;
    if (hasActive) {
      const b = saved.base;
      hand.base = b && themes[b.theme]
        ? { theme: b.theme, light: followsComputer() ? lightFor(b.theme) : themes[b.theme].conditions.includes(b.light) ? b.light : themes[b.theme].conditions[0] }
        : { theme: state.theme, light: state.light };
      apply(derive(), { noRender: true });
    } else {
      hand.base = null;
      drawStamp();
    }
  }
  on('theme', ({ id, light, chosen, dressed }) => {
    if (dressed) return;
    if (chosen) hand.userChangedTheme(id);
    else if (hand.base && light) {
      // Light toggled (D / Settings / OS appearance): the agent's theme stays, in your light. What the agent asked for
      // stays as it was in the log and in a kept view, and Step back matches reload.
      if (themes[hand.base.theme]) hand.base.light = lightFor(hand.base.theme);
      hand.log.forEach(e => {
        if (e.status === 'applied' && e.d.verb === 'theme.switch') e.light = e.d.params.light === light ? undefined : light;
      });
      saveState();
    }
  });
  on('archive:changed', () => {
    if (hand.anyActive()) apply(derive(), { noRender: true });
  });
  window.alexandria = {
    direct: list => hand.direct(list), describe: hand.describe,
    get log() { return hand.log.map(e => ({ n: e.n, batch: e.batch, status: e.status, said: sentence(e.d), reason: e.d.reason, refused: e.why, shellRefused: e.shellRefused, graphRefused: e.graphRefused })); },
    stepBack: () => hand.stepBack(), stepBackBatch: id => hand.stepBackBatch(id), revert: () => hand.revertAll(), views: () => hand.views, bounds: BOUNDS,
    theme: id => userSetTheme(id), themes: () => themeOrder.slice(),
  };
};
