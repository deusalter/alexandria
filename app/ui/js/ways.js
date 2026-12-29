/* Back and forward at the far left of the bar: always in the same place, faint when there is nowhere to go,
   never vanishing. Each theme draws its own arrows; right-click or a long press opens the last ten places. */
import { isMac, keyed } from './commands.js';
import { openMenu } from './menu.js';
import { ahead, back, behind, forward, goToTrail, historyList, parse, placeName, stepName, trail } from './router.js';

const NS = 'http://www.w3.org/2000/svg';
const HOLD_MS = 420;
const MOVE_PX = 8;

// Each theme's arrows are drawn facing left (Back); Forward mirrors the same glyph horizontally.
// Clean 20x18 viewBox: crisp at 1x and 2x, legible when faint, each crafted in its theme's material.
const GLYPHS = {
  // Progressive Proof: crisp letterpress register pointer with square pressman stop
  proof: [
    ['path', { d: 'M15.4 9H6.4', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'square' }],
    ['polygon', { points: '10.6,3.8 3.4,9 10.6,14.2 8.9,9', fill: 'currentColor' }],
    ['rect', { x: '15.8', y: '7.5', width: '2.1', height: '3', fill: 'currentColor' }],
  ],
  // Mordant: drypoint etching needle chevron with fine tapered shaft
  mordant: [
    ['path', { d: 'M16.2 9H4.8', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linecap': 'round' }],
    ['path', { d: 'M10.2 3.8 4.4 9l5.8 5.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ['path', { d: 'M16.2 6.8v4.4', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }],
  ],
  // Legenda: calligraphic quill arrow with barbed nib and diamond finial
  legenda: [
    ['path', { d: 'M15 9H5.2', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }],
    ['path', { d: 'M11 3.6C8.8 6 6.8 7.7 4 9c2.8 1.3 4.8 3 7 5.4-1-2.1-1.5-3.7-1.5-5.4S10 5.7 11 3.6Z', fill: 'currentColor' }],
    ['polygon', { points: '16.2,7.3 17.9,9 16.2,10.7 14.5,9', fill: 'currentColor' }],
  ],
  // Zwischenraum: Leica contact-sheet film advance mark (razor hairline + frame stop)
  zwischenraum: [
    ['path', { d: 'M16.2 9H5.6', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'square' }],
    ['path', { d: 'M10.4 4.2 5.4 9l5 4.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linecap': 'square', 'stroke-linejoin': 'miter' }],
    ['path', { d: 'M3.4 4.8v8.4', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'square' }],
  ],
  // Habitus: lithographic botanical specimen drafting caliper (open hollow triangle head)
  habitus: [
    ['path', { d: 'M16.8 9H10.2', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linecap': 'butt' }],
    ['polygon', { points: '10.2,4.4 3.8,9 10.2,13.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linejoin': 'miter' }],
  ],
  // Paper Engine: copperplate engraved scientific vernier pointer with cross-tick
  engine: [
    ['path', { d: 'M16.6 9H4.6', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'square' }],
    ['polygon', { points: '10.8,4.4 3.8,9 10.8,13.6 8.8,9', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linejoin': 'miter' }],
    ['path', { d: 'M13.8 6.4v5.2', stroke: 'currentColor', 'stroke-width': '1.25', 'stroke-linecap': 'square' }],
  ],
  // Glossa: austere Swiss-Talmudic typographic hairline and crisp mitered angle
  glossa: [
    ['path', { d: 'M16.5 9H4.6', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'square' }],
    ['path', { d: 'M9.8 3.8 4.6 9l5.2 5.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'square', 'stroke-linejoin': 'miter' }],
  ],
  // Fair Sheet: Admiralty hydrographic chart bearing dart with tail fletching
  fairsheet: [
    ['path', { d: 'M15.8 9H4.8', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }],
    ['polygon', { points: '10.8,4.2 3.8,9 10.8,13.8 9,9', fill: 'currentColor' }],
    ['path', { d: 'M17.2 6.4 14.8 9l2.4 2.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
  ],
  // Selvedge: single stitched textile arrow with running-stitch tail
  selvedge: [
    ['path', { d: 'M10.4 4 4.6 9l5.8 5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter' }],
    ['path', { d: 'M5.4 9h6', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'butt' }],
    ['path', { d: 'M13.6 9h3.4', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'butt' }],
  ],
  // Tacet: engraved musical score wedge with vertical barline tail
  tacet: [
    ['path', { d: 'M15 9H5.6', stroke: 'currentColor', 'stroke-width': '1.35' }],
    ['polygon', { points: '11,3.8 3.8,9 11,14.2 9.6,9', fill: 'currentColor' }],
    ['path', { d: 'M16.2 4.8v8.4', stroke: 'currentColor', 'stroke-width': '1.65', 'stroke-linecap': 'butt' }],
  ],
  // Lucubration: lamplit fountain-pen nib with ink-drop finial
  lucubration: [
    ['path', { d: 'M14.4 9H4.8', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linecap': 'round' }],
    ['path', { d: 'M10.6 3.8C8.8 6.4 7 7.9 4.4 9c2.6 1.1 4.4 2.6 6.2 5.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.55', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ['circle', { cx: '16.5', cy: '9', r: '1.35', fill: 'currentColor' }],
  ],
};

function makeSvg(theme, dir) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 18');
  svg.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(NS, 'g');
  if (dir === 'forward') g.setAttribute('transform', 'translate(20 0) scale(-1 1)');
  for (const [tag, attrs] of GLYPHS[theme] || GLYPHS.mordant) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    g.append(el);
  }
  svg.append(g);
  return svg;
}

const put = (el, given) => { for (const k in given) el.setAttribute(k, given[k]); };
const navKey = dir => (isMac ? (dir === 'back' ? 'Ctrl [' : 'Ctrl ]') : (dir === 'back' ? 'Alt ←' : 'Alt →'));

function showMenu(btn, dir) {
  if (btn.disabled) return false;
  const items = [];
  if (dir === 'back' && history.state?.besideNote) {
    const cur = trail.entries[trail.at];
    items.push({ label: cur ? stepName(cur) : placeName(parse(location.hash)), act: () => back() });
  }
  const limit = Math.max(0, 10 - items.length);
  for (const entry of historyList(dir, limit)) {
    items.push({ label: entry.label, act: () => goToTrail(entry.index) });
  }
  if (!items.length) return false;
  openMenu(btn, items, { label: dir === 'back' ? 'Back history' : 'Forward history' });
  return true;
}

let paintedTheme = '';
const waysPairs = (root = document) => {
  if (root === document) {
    const out = [];
    const main = [document.getElementById('back'), document.getElementById('forward')];
    if (main[0] || main[1]) out.push(main);
    const rail = [document.getElementById('rail-back'), document.getElementById('rail-forward')];
    if (rail[0] || rail[1]) out.push(rail);
    return out;
  }
  const b = root.querySelector('#back, #rail-back'), f = root.querySelector('#forward, #rail-forward');
  return b || f ? [[b, f]] : [];
};

/** Draws the Back and Forward glyphs in the active theme's manner. */
export function paintWays(theme, root = document) {
  const name = theme || document.documentElement.dataset.theme || 'mordant';
  const pairs = waysPairs(root);
  if (root === document && name === paintedTheme && pairs.length && pairs.every(([b, f]) => (!b || b.firstElementChild) && (!f || f.firstElementChild))) return;
  if (root === document) paintedTheme = name;
  for (const [b, f] of pairs) {
    if (b) b.replaceChildren(makeSvg(name, 'back'));
    if (f) f.replaceChildren(makeSvg(name, 'forward'));
  }
}

/** Updates Back and Forward enabled state, hover titles, and screen-reader labels. */
export function drawWays(root = document) {
  const pairs = waysPairs(root);
  if (!pairs.length) return;
  const prev = behind(), next = ahead(), beside = Boolean(history.state?.besideNote);
  const backLabel = beside ? 'Back to ' + (trail.entries[trail.at] ? stepName(trail.entries[trail.at]) : 'page') : prev ? 'Back to ' + stepName(prev) : 'Back';
  const fwdLabel = next ? 'Forward to ' + stepName(next) : 'Forward';
  for (const [b, f] of pairs) {
    if (b) {
      b.disabled = !prev && !beside;
      put(b, { ...keyed(navKey('back'), backLabel), 'aria-label': backLabel });
    }
    if (f) {
      f.disabled = !next;
      put(f, { ...keyed(navKey('forward'), fwdLabel), 'aria-label': fwdLabel });
    }
  }
}

let observingTheme = false;
/** Places the history control group into `host` (moving the existing #ways if present, or creating it). */
export function mountWays(host, { prepend = true } = {}) {
  if (!host) return null;
  let el = document.getElementById('ways');
  if (!el) {
    el = document.createElement('div');
    el.id = 'ways';
    el.className = 'ways';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'History');
    const mk = (id, label) => {
      const btn = document.createElement('button');
      btn.id = id; btn.type = 'button'; btn.disabled = true; btn.setAttribute('aria-label', label);
      return btn;
    };
    el.append(mk('back', 'Back'), mk('forward', 'Forward'));
  }
  if (prepend) host.prepend(el); else host.append(el);
  wireWays(el);
  paintWays(document.documentElement.dataset.theme, el);
  drawWays(el);
  return el;
}

/** Wires click, right-click, long-press, and keyboard history-menu access for Back and Forward. */
export function wireWays(root = document) {
  if (!observingTheme) {
    observingTheme = true;
    new MutationObserver(() => paintWays(document.documentElement.dataset.theme)).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  }
  const pairs = waysPairs(root);
  for (const [b, f] of pairs) for (const [btn, dir, act] of [[b, 'back', back], [f, 'forward', forward]]) {
    if (!btn || btn._waysWired) continue;
    btn._waysWired = true;
    let hold = 0, start = null, held = false;
    const cancel = () => { clearTimeout(hold); hold = 0; start = null; };
    btn.addEventListener('pointerdown', e => {
      if (e.button !== 0 || btn.disabled) return;
      held = false;
      start = { x: e.clientX, y: e.clientY };
      clearTimeout(hold);
      hold = setTimeout(() => {
        hold = 0;
        start = null;
        if (showMenu(btn, dir)) held = true;
      }, HOLD_MS);
    });
    btn.addEventListener('pointermove', e => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > MOVE_PX) cancel();
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(ev, cancel);
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (held) { held = false; e.preventDefault(); return; }
      act();
    });
    btn.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      showMenu(btn, dir);
    });
    btn.addEventListener('keydown', e => {
      if ((e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey) || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        if (showMenu(btn, dir)) { e.preventDefault(); e.stopPropagation(); }
      }
    });
  }
}
