/* Themes: the registry, the choice of theme and light, and the slots a theme may fill.
   What a theme may use and must provide is in docs/THEMES.md. */
import { emit } from './bus.js';
import { faces } from './faces.js';
import { announce, toast } from './pieces.js';
import { state } from './state.js';
import { store } from './store.js';

export const themes = {};
export const themeOrder = [];
export function registerTheme(manifest) { themes[manifest.id] = manifest; themeOrder.push(manifest.id); }
export const currentTheme = () => themes[state.theme];

// The light you chose is one for all themes. Until you choose one, each theme opens in its first condition,
// so a night-first theme (conditions: ['night', 'day']) opens at night.
export function lightFor(id) {
  const t = themes[id], l = followsComputer() ? (dark.matches ? 'night' : 'day') : yourLight();
  return t.conditions.includes(l) ? l : t.conditions[0];
}
/** Before there was one for all, each theme kept its own ('light.<theme>'): until you choose again it is that of the theme you wear. */
const yourLight = () => store.get('light', null) ?? store.get('light.' + store.get('theme', themeOrder[0]), null);
// Or every theme takes the light the computer is set to, and changes with it.
const dark = matchMedia('(prefers-color-scheme: dark)');
export const followsComputer = () => store.get('light.computer', false) === true;
dark.addEventListener('change', () => { if (followsComputer() && themes[state.theme]) chooseLight('computer', turn); });
const now = show => show();
/** You choose the light: 'day', 'night' or 'computer'. It is kept at once; show: how the page comes to it (turn). */
export function chooseLight(light, show = now) {
  const own = light !== 'computer'; store.set('light.computer', !own);
  if (own) { if (!currentTheme().conditions.includes(light)) return; store.set('light', light); leaveAddress('light'); }
  show(() => setLight(lightFor(state.theme), { transient: true }));
}

let turning = null, waits = null;
/** Where you ask for another light or another theme, it is laid over the old one in the manner of the theme (css/mind.css). Without View
    Transitions, over the Graph, or when you want less motion, it just happens. */
export function turn(change) {
  waits?.();
  if (!document.startViewTransition || document.hidden || state.route?.surface === 'graph' || matchMedia('(prefers-reduced-motion: reduce)').matches) { change(); return; }
  turning?.skipTransition(); document.documentElement.dataset.moves = 'light';
  // The browser asks for the change a moment later; whoever needs it before that calls waits().
  const show = waits = () => { if (waits === show) { waits = null; change(); } }, it = turning = document.startViewTransition(show);
  it.ready.catch(() => {}); // skipped, because another came
  it.finished.catch(() => {}).finally(() => { if (turning === it) { turning = null; delete document.documentElement.dataset.moves; } });
}

/** Puts a theme and a light on the page. Remembers nothing and draws nothing. */
export function wear(id, light) {
  const t = themes[id], html = document.documentElement;
  state.theme = id; html.dataset.theme = id;
  state.light = light; html.dataset.light = light;
  faces();
}

// A theme or a light named in the address holds until another is chosen; then it is what you chose that counts.
function leaveAddress(...names) {
  const u = new URL(location.href);
  names.forEach(n => u.searchParams.delete(n));
  if (u.href !== location.href) history.replaceState(history.state, '', u);
}
function keepTheme(id) {
  const light = yourLight();
  if (light && light !== store.get('light', null)) store.set('light', light);
  store.set('theme', id); leaveAddress('theme', 'light');
}
/** Changes the theme. transient: only shown, not kept. chosen: the person chose it. */
export function setTheme(id, { transient = false, chosen = false } = {}) {
  if (!themes[id]) return false;
  if (!transient) keepTheme(id);
  wear(id, lightFor(id));
  emit('theme', { id, light: state.light, chosen });
  return true;
}
export function setLight(light, { transient = false } = {}) {
  if (!currentTheme().conditions.includes(light)) return false;
  if (!transient) { store.set('light', light); leaveAddress('light'); }
  wear(state.theme, light);
  emit('theme', { id: state.theme, light, chosen: false });
  return true;
}
export function toggleLight() {
  waits?.(); const t = currentTheme();
  if (t.conditions.length < 2) { toast(t.name + ' has one condition only: ' + t.conditions[0] + '.'); return; }
  chooseLight(state.light === 'day' ? 'night' : 'day', turn);
}
/** The person chooses a theme: it is kept at once, and it stands above any an agent chose. show: how the page comes to it (turn). */
export function userSetTheme(id, { quiet = false, show = now } = {}) {
  if (!themes[id]) return;
  keepTheme(id); show(() => { setTheme(id, { transient: true, chosen: true }); if (!quiet) { toast(themes[id].name); announce('Theme: ' + themes[id].name); } });
}
export const nextTheme = () => { waits?.(); userSetTheme(themeOrder[(themeOrder.indexOf(state.theme) + 1) % themeOrder.length], { show: turn }); };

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
/** A slot in a file of its own, for what is drawn only in a part you open now and then: fetched when that is opened. */
export function later(load) {
  let fn = null, coming = null;
  const it = (el, ctx) => fn(el, ctx);
  it.coming = () => fn ? null : coming ??= load().then(f => { fn = f; }, e => { coming = null; throw e; });
  return it;
}
/** When this slot of the theme in use will be here; null when it is, or when the theme has none. */
export const coming = name => currentTheme().slots?.[name]?.coming?.() || null;
/** After a place is drawn, a theme may add to it. */
export function decorate(main, ctx) {
  const t = currentTheme();
  if (t.decorate) try { t.decorate(main, ctx); } catch (e) { console.error('decorate', e); }
}

