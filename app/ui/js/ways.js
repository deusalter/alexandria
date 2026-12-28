/* Back and forward at the far left of the bar: always in the same place, faint when there is nowhere to go,
   never vanishing. Each theme draws its own arrows; right-click or a long press opens the last ten places. */
import { isMac, keyed } from './commands.js';
import { openMenu } from './menu.js';
import { ahead, back, behind, forward, goToTrail, historyList, parse, placeName, stepName, trail } from './router.js';

const NS = 'http://www.w3.org/2000/svg';
const HOLD_MS = 420;
const MOVE_PX = 8;

// Each theme's arrows are drawn facing left (Back); Forward mirrors the same glyph horizontally.
// Clean 18x16 viewBox: crisp at 1x and 2x, legible when faint, each crafted in its theme's material.
const GLYPHS = {
  // Progressive Proof: crisp letterpress register pointer with square pressman stop
  proof: [
    ['path', { d: 'M14 8H6.5', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'square' }],
    ['polygon', { points: '9.5,3.5 3.5,8 9.5,12.5 8.1,8', fill: 'currentColor' }],
    ['rect', { x: '14.4', y: '6.8', width: '1.8', height: '2.4', fill: 'currentColor' }],
  ],
  // Mordant: drypoint etching needle chevron with fine tapered shaft
  mordant: [
    ['path', { d: 'M14.5 8H4.5', stroke: 'currentColor', 'stroke-width': '1.25', 'stroke-linecap': 'round' }],
    ['path', { d: 'M9 3.5 4.2 8l4.8 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ['path', { d: 'M14.5 6.4v3.2', stroke: 'currentColor', 'stroke-width': '1.1', 'stroke-linecap': 'round' }],
  ],
  // Legenda: calligraphic quill arrow with barbed nib and diamond finial
  legenda: [
    ['path', { d: 'M13.5 8H4.8', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linecap': 'round' }],
    ['path', { d: 'M9.8 3.4C7.8 5.5 6 7 3.8 8c2.2 1 4 2.5 6 4.6-.9-1.8-1.3-3.2-1.3-4.6s.4-2.8 1.3-4.6Z', fill: 'currentColor' }],
    ['polygon', { points: '14.5,6.6 15.9,8 14.5,9.4 13.1,8', fill: 'currentColor' }],
  ],
  // Zwischenraum: Leica contact-sheet film advance mark (razor hairline + frame stop)
  zwischenraum: [
    ['path', { d: 'M14.5 8H5', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linecap': 'square' }],
    ['path', { d: 'M9.2 3.8 4.8 8l4.4 4.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.25', 'stroke-linecap': 'square', 'stroke-linejoin': 'miter' }],
    ['path', { d: 'M3.2 4.5v7', stroke: 'currentColor', 'stroke-width': '1.1', 'stroke-linecap': 'square' }],
  ],
  // Habitus: lithographic botanical specimen drafting caliper (open hollow triangle head)
  habitus: [
    ['path', { d: 'M15 8H9.2', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linecap': 'butt' }],
    ['polygon', { points: '9.2,4.2 3.8,8 9.2,11.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.25', 'stroke-linejoin': 'miter' }],
  ],
  // Paper Engine: copperplate engraved scientific vernier pointer with cross-tick
  engine: [
    ['path', { d: 'M15 8H4.5', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linecap': 'square' }],
    ['polygon', { points: '9.6,4.2 3.6,8 9.6,11.8 7.8,8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linejoin': 'miter' }],
    ['path', { d: 'M12.5 5.8v4.4', stroke: 'currentColor', 'stroke-width': '1.05', 'stroke-linecap': 'square' }],
  ],
  // Glossa: austere Swiss-Talmudic typographic hairline and crisp mitered angle
  glossa: [
    ['path', { d: 'M14.8 8H4.4', stroke: 'currentColor', 'stroke-width': '1.15', 'stroke-linecap': 'square' }],
    ['path', { d: 'M8.8 3.6 4.4 8l4.4 4.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.15', 'stroke-linecap': 'square', 'stroke-linejoin': 'miter' }],
  ],
  // Fair Sheet: Admiralty hydrographic chart bearing dart with tail fletching
  fairsheet: [
    ['path', { d: 'M14.2 8H4.5', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linecap': 'round' }],
    ['polygon', { points: '9.8,4 3.6,8 9.8,12 8.2,8', fill: 'currentColor' }],
    ['path', { d: 'M15.4 5.8 13.4 8l2 2.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.15', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
  ],
  // Selvedge: woven loom shuttle / stitched chevron with thread stop
  selvedge: [
    ['path', { d: 'M9.6 3.5 4.6 8l5 4.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter' }],
    ['path', { d: 'M13.6 5.2 10.6 8l3 2.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.15', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter' }],
  ],
  // Tacet: engraved musical score wedge with vertical barline tail
  tacet: [
    ['path', { d: 'M13.8 8H5.5', stroke: 'currentColor', 'stroke-width': '1.15' }],
    ['polygon', { points: '10,3.6 3.6,8 10,12.4 8.8,8', fill: 'currentColor' }],
    ['path', { d: 'M14.6 4.6v6.8', stroke: 'currentColor', 'stroke-width': '1.45', 'stroke-linecap': 'butt' }],
  ],
  // Lucubration: lamplit fountain-pen nib with ink-drop finial
  lucubration: [
    ['path', { d: 'M13 8H4.6', stroke: 'currentColor', 'stroke-width': '1.25', 'stroke-linecap': 'round' }],
    ['path', { d: 'M9.4 3.6C7.8 5.8 6.2 7.1 4.1 8c2.1.9 3.7 2.2 5.3 4.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ['circle', { cx: '14.7', cy: '8', r: '1.15', fill: 'currentColor' }],
  ],
};

function makeSvg(theme, dir) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 18 16');
  svg.setAttribute('aria-hidden', 'true');
  const g = document.createElementNS(NS, 'g');
  if (dir === 'forward') g.setAttribute('transform', 'translate(18 0) scale(-1 1)');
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

/** Draws the Back and Forward glyphs in the active theme's manner. */
export function paintWays(theme) {
  const b = document.getElementById('back'), f = document.getElementById('forward');
  if (b) b.replaceChildren(makeSvg(theme, 'back'));
  if (f) f.replaceChildren(makeSvg(theme, 'forward'));
}

/** Updates Back and Forward enabled state, hover titles, and screen-reader labels. */
export function drawWays() {
  const b = document.getElementById('back'), f = document.getElementById('forward');
  if (!b || !f) return;
  const prev = behind(), next = ahead(), beside = Boolean(history.state?.besideNote);
  b.disabled = !prev && !beside;
  const backLabel = beside ? 'Back to ' + (trail.entries[trail.at] ? stepName(trail.entries[trail.at]) : 'page') : prev ? 'Back to ' + stepName(prev) : 'Back';
  put(b, { ...keyed(navKey('back'), backLabel), 'aria-label': backLabel });
  f.disabled = !next;
  const fwdLabel = next ? 'Forward to ' + stepName(next) : 'Forward';
  put(f, { ...keyed(navKey('forward'), fwdLabel), 'aria-label': fwdLabel });
}

/** Wires click, right-click, long-press, and keyboard history-menu access for Back and Forward. */
export function wireWays() {
  for (const [id, dir, act] of [['back', 'back', back], ['forward', 'forward', forward]]) {
    const btn = document.getElementById(id);
    if (!btn) continue;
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
