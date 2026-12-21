/* Themes: the registry, the choice of theme and light, the slots a theme may fill, and the theme menu.
   What a theme may use and must provide is in docs/THEMES.md. */
import { emit } from './bus.js';
import { h } from './dom.js';
import { toast } from './pieces.js';
import { state } from './state.js';
import { store } from './store.js';

export const themes = {};
export const themeOrder = [];
export function registerTheme(manifest) { themes[manifest.id] = manifest; themeOrder.push(manifest.id); }
export const currentTheme = () => themes[state.theme];

// Light is remembered per theme. A theme that has never been chosen opens in its first condition,
// so a night-first theme (conditions: ['night', 'day']) opens at night.
export function lightFor(id) {
  const t = themes[id], l = store.get('light.' + id, null);
  return t.conditions.includes(l) ? l : t.conditions[0];
}

/** Puts a theme and a light on the page. Remembers nothing and draws nothing. */
export function wear(id, light) {
  const t = themes[id], html = document.documentElement;
  state.theme = id; html.dataset.theme = id;
  state.light = light; html.dataset.light = light;
  document.getElementById('theme-name').textContent = t.short || t.name;
  document.getElementById('theme-btn').setAttribute('aria-label', 'Theme: ' + (t.short || t.name));
  document.getElementById('theme-chip').replaceChildren(...chipsOf(t).map(x => h('i', { style: { background: x } })));
}
const chipsOf = t => { const sw = t.swatch || {}; return sw.chips || [sw.ground, sw.ink, sw.accent].filter(Boolean); };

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
  wear(id, lightFor(id));
  emit('theme', { id, light: state.light, chosen });
  return true;
}
export function setLight(light, { transient = false } = {}) {
  if (!currentTheme().conditions.includes(light)) return false;
  if (!transient) { store.set('light.' + state.theme, light); leaveAddress('light'); }
  wear(state.theme, light);
  emit('theme', { id: state.theme, light, chosen: false });
  return true;
}
export function toggleLight() {
  const t = currentTheme();
  if (t.conditions.length < 2) { toast(t.name + ' has one condition only: ' + t.conditions[0] + '.'); return; }
  setLight(state.light === 'day' ? 'night' : 'day');
}
/** The person chooses a theme: it is kept, and it stands above any an agent chose. */
export function userSetTheme(id) {
  menuFrom = null;
  if (setTheme(id, { chosen: true })) toast('Theme: ' + themes[id].name);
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

// ---------- the menu ----------
// Name and swatch only, in a grid. Arrow keys move through it and show each theme as they go;
// Enter keeps the one shown, Esc goes back to the one before.
let menuFrom = null;
export function themeMenu(show) {
  const m = document.getElementById('theme-menu');
  show = show == null ? m.hidden : show;
  if (show) {
    m.innerHTML = ''; menuFrom = state.theme;
    for (const id of themeOrder) {
      const t = themes[id];
      m.append(h('button', { class: 'theme-opt' + (id === state.theme ? ' on' : ''), 'data-id': id, role: 'menuitemradio', 'aria-checked': id === state.theme ? 'true' : 'false',
        onclick: () => { menuFrom = null; themeMenu(false); userSetTheme(id); } },
        h('span', { class: 'swatch' }, chipsOf(t).map(c => h('i', { style: { background: c } }))),
        h('span', { class: 'tn' }, t.name, id === themeOrder[0] ? h('small', null, 'default') : null)));
    }
    // Light, for the mouse: the theme's own condition names where it has them.
    const ct = currentTheme();
    m.append(h('div', { class: 'light-row', role: 'group', 'aria-label': 'Light' }, ['day', 'night'].map(l => h('button', {
      class: 'light-opt' + (state.light === l ? ' on' : ''), 'aria-pressed': state.light === l ? 'true' : 'false', disabled: !ct.conditions.includes(l),
      onclick: e => { e.stopPropagation(); menuFrom = null; setLight(l); themeMenu(false); } },
      l === 'day' ? 'Day' : 'Night', ct.conditionNames && ct.conditionNames[l] && ct.conditionNames[l].toLowerCase() !== l ? h('small', null, ct.conditionNames[l]) : null))));
    m.hidden = false;
    const on = m.querySelector('.theme-opt.on'); if (on) on.focus({ preventScroll: true });
    return;
  }
  if (m.hidden) return;
  m.hidden = true;
  // Closed without choosing: put back the theme you had.
  if (menuFrom && menuFrom !== state.theme) setTheme(menuFrom, { transient: true });
  menuFrom = null;
}
/** Keys while the menu is open. Returns true when it used the key. */
export function menuKeys(e) {
  const m = document.getElementById('theme-menu'); if (m.hidden) return false;
  const opts = [...m.querySelectorAll('.theme-opt')]; if (!opts.length) return false;
  const cols = Math.max(1, Math.round(m.clientWidth / opts[0].offsetWidth));
  let i = opts.indexOf(document.activeElement); if (i < 0) i = opts.findIndex(o => o.classList.contains('on'));
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
  if (step) {
    e.preventDefault();
    const j = Math.max(0, Math.min(opts.length - 1, i + step)); if (j === i) return true;
    opts[j].focus({ preventScroll: true });
    setTheme(opts[j].dataset.id, { transient: true });
    opts.forEach(o => o.classList.toggle('on', o === opts[j]));
    return true;
  }
  if (e.key === 'Enter' && !(document.activeElement && document.activeElement.classList.contains('theme-opt'))) return false;
  if (e.key === 'Enter') { e.preventDefault(); const id = opts[Math.max(0, i)].dataset.id; menuFrom = null; themeMenu(false); userSetTheme(id); return true; }
  if (e.key === 'Escape') { e.preventDefault(); themeMenu(false); return true; }
  return false;
}
