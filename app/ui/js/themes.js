/* Themes: the registry, the choice of theme and light, and the slots a theme may fill.
   What a theme may use and must provide is in docs/THEMES.md. */
import { emit } from './bus.js';
import { ensureTheme, isThemeLoaded } from './loader.js';
import { toast } from './pieces.js';
import { state } from './state.js';
import { store } from './store.js';

export const themes = {};
export const themeOrder = [];

// Lightweight metadata stubs in canonical menu order so theme switching, light lookup, and
// Settings work immediately while full theme CSS/JS loads only for the worn theme (and on demand/idle).
const STUBS = [
  ['mordant', 'Mordant', ['day', 'night'], { day: 'the impression', night: 'the plate' }, 'cloisonne'],
  ['zwischenraum', 'Zwischenraum', ['day', 'night'], { day: 'lamp', night: 'night' }, 'murmuration'],
  ['proof', 'Progressive Proof', ['day', 'night'], { day: 'positive', night: 'negative' }, 'pixelfield'],
  ['habitus', 'Habitus', ['day', 'night'], { day: 'bright field', night: 'dark field' }, 'planet'],
  ['engine', 'Paper Engine', ['day', 'night'], { day: 'rag paper', night: 'lantern' }, 'celestial'],
  ['legenda', 'Legenda', ['day', 'night'], { day: 'salt pan', night: 'night lamp' }, 'cloisonne'],
  ['glossa', 'Glossa', ['day', 'night'], { day: 'paper', night: 'night leaf' }, 'pixelfield'],
  ['fairsheet', 'Fair Sheet', ['day', 'night'], { day: 'day chart', night: 'night chart' }, 'planet'],
  ['selvedge', 'Selvedge', ['day', 'night'], { day: 'daylight', night: 'loom dusk' }, 'cloisonne'],
  ['tacet', 'TACET', ['day', 'night'], { day: 'house lights up', night: 'house lights down' }, 'murmuration'],
  ['lucubration', 'Lucubration', ['night', 'day'], { night: 'lamp', day: 'north light' }, 'celestial'],
];
for (const [id, name, conditions, conditionNames, graph] of STUBS) {
  themes[id] = { id, name, conditions, conditionNames, graph, _stub: true };
  themeOrder.push(id);
}

export function registerTheme(manifest) {
  themes[manifest.id] = manifest;
  if (!themeOrder.includes(manifest.id)) themeOrder.push(manifest.id);
}
export const currentTheme = () => themes[state.theme];

// Light is remembered per theme. A theme that has never been chosen opens in its first condition,
// so a night-first theme (conditions: ['night', 'day']) opens at night.
export function lightFor(id) {
  const t = themes[id], l = followsComputer() ? (dark.matches ? 'night' : 'day') : store.get('light.' + id, null);
  return t.conditions.includes(l) ? l : t.conditions[0];
}
// Or every theme takes the light the computer is set to, and changes with it.
const dark = matchMedia('(prefers-color-scheme: dark)');
export const followsComputer = () => store.get('light.computer', false) === true;
dark.addEventListener('change', () => { if (followsComputer() && themes[state.theme]) chooseLight('computer'); });
/** You choose the light: 'day', 'night' or 'computer'. */
export function chooseLight(light) {
  if (light !== 'computer') { store.set('light.computer', false); setLight(light); return; }
  store.set('light.computer', true);
  setLight(lightFor(state.theme), { transient: true });
}

let themeSeq = 0;
function applyDomTheme(id, light) {
  const html = document.documentElement;
  html.dataset.theme = id;
  html.dataset.light = light;
}

/** Puts a theme and a light on the page. Remembers nothing and draws nothing. */
export function wear(id, light, { silent = false } = {}) {
  state.theme = id;
  state.light = light;
  const seq = ++themeSeq;
  if (isThemeLoaded(id) || silent) {
    applyDomTheme(id, light);
    return;
  }
  // Keep the current stylesheet visible until the new theme's CSS and JS arrive (no flash).
  ensureTheme(id).then(() => {
    if (seq !== themeSeq || state.theme !== id) return;
    applyDomTheme(id, state.light);
    emit('theme', { id, light: state.light, chosen: false });
  }).catch((e) => console.error(e));
}

// A theme or a light named in the address holds until another is chosen; then it is what you chose that counts.
function leaveAddress(...names) {
  const u = new URL(location.href);
  names.forEach(n => u.searchParams.delete(n));
  if (u.href !== location.href) history.replaceState(history.state, '', u);
}
/** Changes the theme. transient: only shown, not kept. chosen: the person chose it. */
export function setTheme(id, { transient = false, chosen = false } = {}) {
  if (!themes[id]) return false;
  if (!transient) { store.set('theme', id); leaveAddress('theme', 'light'); }
  const light = lightFor(id);
  state.theme = id;
  state.light = light;
  const seq = ++themeSeq;
  if (isThemeLoaded(id)) {
    applyDomTheme(id, light);
    emit('theme', { id, light: state.light, chosen });
    return true;
  }
  ensureTheme(id).then(() => {
    if (seq !== themeSeq || state.theme !== id) return;
    applyDomTheme(id, state.light);
    emit('theme', { id, light: state.light, chosen });
  }).catch((e) => console.error(e));
  return true;
}
export function setLight(light, { transient = false } = {}) {
  if (!currentTheme().conditions.includes(light)) return false;
  if (!transient) { store.set('light.' + state.theme, light); leaveAddress('light'); }
  state.light = light;
  if (isThemeLoaded(state.theme)) applyDomTheme(state.theme, light);
  emit('theme', { id: state.theme, light, chosen: false });
  return true;
}
export function toggleLight() {
  const t = currentTheme();
  if (t.conditions.length < 2) { toast(t.name + ' has one condition only: ' + t.conditions[0] + '.'); return; }
  chooseLight(state.light === 'day' ? 'night' : 'day');
}
/** The person chooses a theme: it is kept, and it stands above any an agent chose. */
export function userSetTheme(id, { quiet = false } = {}) {
  if (setTheme(id, { chosen: true }) && !quiet) toast(themes[id].name);
}
export const nextTheme = () => userSetTheme(themeOrder[(themeOrder.indexOf(state.theme) + 1) % themeOrder.length]);

// ---------- slots ----------
// A theme may draw a part of the page itself: slots[name](el, ctx). plain draws it when the theme
// has no such slot, or when its slot fails.
export function slot(name, el, ctx, plain) {
  const t = currentTheme(), fn = t.slots && t.slots[name];
  el.dataset.slot = name;
  if (fn) try { fn(el, ctx); return true; } catch (e) { console.error('slot', name, e); el.innerHTML = ''; }
  if (plain) plain(el, ctx);
  return false;
}
/** After a place is drawn, a theme may add to it. */
export function decorate(main, ctx) {
  const t = currentTheme();
  if (t.decorate) try { t.decorate(main, ctx); } catch (e) { console.error('decorate', e); }
}
