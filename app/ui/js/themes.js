/* Themes: the registry, the choice of theme and light, and the slots a theme may fill.
   What a theme may use and must provide is in docs/THEMES.md. */
import { emit } from './bus.js';
import { dress } from './loader.js';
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
dark.addEventListener('change', () => { if (followsComputer() && themes[state.theme]) chooseLight('computer'); });
/** You choose the light: 'day', 'night' or 'computer'. */
export function chooseLight(light) {
  if (light !== 'computer') { store.set('light.computer', false); setLight(light); return; }
  store.set('light.computer', true);
  setLight(lightFor(state.theme), { transient: true });
}

/** Puts a theme and a light on the page. Remembers nothing and draws nothing. The page changes only once the
    theme's sheet is here, so that it never stands bare. */
export function wear(id, light) {
  state.theme = id; state.light = light;
  const put = () => { Object.assign(document.documentElement.dataset, { theme: state.theme, light: state.light }); faces(); };
  const wait = dress(id);
  if (wait) wait.then(() => { if (state.theme === id) put(); }); else put(); // another may have been chosen meanwhile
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
  if (!transient) {
    const light = yourLight();
    if (light && light !== store.get('light', null)) store.set('light', light);
    store.set('theme', id); leaveAddress('theme', 'light');
  }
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
  const t = currentTheme();
  if (t.conditions.length < 2) { toast(t.name + ' has one condition only: ' + t.conditions[0] + '.'); return; }
  chooseLight(state.light === 'day' ? 'night' : 'day');
}
/** The person chooses a theme: it is kept, and it stands above any an agent chose. */
export function userSetTheme(id, { quiet = false } = {}) {
  if (setTheme(id, { chosen: true }) && !quiet) { toast(themes[id].name); announce('Theme: ' + themes[id].name); }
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

