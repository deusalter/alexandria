/* Themes: the registry, the choice of theme and light, and the slots a theme may fill.
   What a theme may use and must provide is in docs/THEMES.md. */
import { emit } from './bus.js';
import { dress } from './loader.js';
import { faces, facesHere } from './faces.js';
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
/** Another light or another theme is laid over the old one in the manner of the theme (css/mind.css), where you ask for it. */
export function turn(change) {
  waits?.();
  if (!moves()) { change(); return; }
  // The browser asks for the change a moment later; whoever needs it before that calls waits().
  const show = waits = () => { if (waits === show) { waits = null; change(); } }; watched('light', show);
}
export function cancelTurn() { waits?.(); turning?.skipTransition(); }

// ---------- movement ----------
// It never makes you wait. Where the last page took long to draw, or the browser takes long to begin, a change just happens.
export const pace = { long: 120, rest: 60000 }; let took = 0, rests = 0;
/** How long a page took to draw, in ms. */
export const drew = ms => { took = ms; };
export const quick = () => took < pace.long && performance.now() > rests;
/** Whether a change may be watched: not without View Transitions, not over the Graph, and not when you want less motion. */
export const moves = () => !!document.startViewTransition && !document.hidden && state.route?.surface !== 'graph' && quick() && !matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Makes a change under a picture of the page as it was, which is then taken away (css/mind.css, data-moves). The new page itself is no picture, so that it
    can be used at once. Resolves when the change is made. */
export function watched(name, change) {
  const root = document.documentElement, from = performance.now(); turning?.skipTransition(); root.style.viewTransitionName = ''; root.dataset.moves = name;
  const it = turning = document.startViewTransition(async () => { if (performance.now() - from > pace.long) rests = performance.now() + pace.rest; await change(); await facesHere(250); if (turning === it) root.style.viewTransitionName = 'none'; });
  it.ready.catch(() => {}); // skipped, because another came
  // For a frame or two the page is neither the old one nor the new, and the browser gives a click to nobody. What can be pressed there next has it.
  const pass = async e => {
    if (e.target !== root || !e.isTrusted) return;
    await it.ready.catch(() => {});
    const give = () => {
      const el = document.elementFromPoint(e.clientX, e.clientY), can = el?.closest('a[href], button, input, textarea, select, [tabindex], [role=option], [contenteditable=true]');
      if (!can && turning === it) requestAnimationFrame(give); else if (can) { can.focus(); el.dispatchEvent(new MouseEvent('click', e)); }
    };
    requestAnimationFrame(give);
  };
  document.addEventListener('click', pass, true);
  it.finished.catch(() => {}).finally(() => { document.removeEventListener('click', pass, true); if (turning === it) { turning = null; delete root.dataset.moves; root.style.viewTransitionName = ''; } });
  return it.updateCallbackDone;
}

/** Puts a theme and a light on the page. Remembers nothing and draws nothing. The page changes only once the
    theme's sheet is here, so that it never stands bare. */
export function wear(id, light, opts = {}) {
  const after = typeof opts === 'function' ? opts : opts?.after;
  const transient = typeof opts === 'object' && Boolean(opts?.transient);
  state.theme = id; state.light = light;
  const put = () => { Object.assign(document.documentElement.dataset, { theme: state.theme, light: state.light }); faces(); if (!transient) try { localStorage.setItem('alexandria.look', `${state.theme} ${state.light}`); } catch {} };
  const wait = dress(id);
  if (wait) wait.then(() => { if (state.theme === id) { put(); after?.(); } }); else put(); // another may have been chosen meanwhile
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
  const prev = store.get('themes.recent', []);
  const next = [id, ...(Array.isArray(prev) ? prev.filter(x => x !== id && themes[x]) : [])].slice(0, 6);
  store.set('themes.recent', next);
}
export function recentThemes() {
  const saved = store.get('themes.recent', []);
  return Array.isArray(saved) ? saved.filter(id => Boolean(themes[id])) : [];
}
/** Changes the theme. transient: only shown, not kept. chosen: the person chose it. */
export function setTheme(id, { transient = false, chosen = false } = {}) {
  if (!themes[id]) return false;
  if (!transient) keepTheme(id);
  wear(id, lightFor(id), { transient: transient && !chosen, after: () => emit('theme', { id, light: state.light, chosen: false, dressed: true }) });
  emit('theme', { id, light: state.light, chosen });
  return true;
}
export function setLight(light, { transient = false } = {}) {
  if (!currentTheme().conditions.includes(light)) return false;
  if (!transient) { store.set('light', light); leaveAddress('light'); }
  wear(state.theme, light, () => emit('theme', { id: state.theme, light, chosen: false, dressed: true }));
  emit('theme', { id: state.theme, light, chosen: false });
  return true;
}
export function toggleLight() {
  waits?.(); const t = currentTheme();
  if (t.conditions.length < 2) { toast(t.name + ' has one condition only: ' + t.conditions[0] + '.'); return; }
  const light = state.light === 'day' ? 'night' : 'day';
  chooseLight(light, turn); announce(light === 'day' ? 'Day' : 'Night');
}
/** The person chooses a theme: it is kept at once, and it stands above any an agent chose. show: how the page comes to it (turn). */
export function userSetTheme(id, { quiet = false, show = now } = {}) {
  if (!themes[id]) return;
  keepTheme(id); if (dress(id)) show = now; // its sheet is still on its way: it is put on when it comes, without movement
  show(() => { setTheme(id, { transient: true, chosen: true }); if (!quiet) { toast(themes[id].name); announce('Theme: ' + themes[id].name); } });
}
export const nextTheme = () => { waits?.(); userSetTheme(themeOrder[(themeOrder.indexOf(state.theme) + 1) % themeOrder.length], { show: turn }); };

// ---------- slots ----------
// A theme may draw a part of the page itself: slots[name](el, ctx). plain draws it when the theme
// has no such slot, or when its slot fails.
const pendingSlot = new WeakMap();
export function slot(name, el, ctx, plain) {
  const t = currentTheme(), fn = t.slots && t.slots[name];
  el.dataset.slot = name;
  const seq = (pendingSlot.get(el)?.seq || 0) + 1;
  pendingSlot.set(el, { seq, theme: t.id });
  const wait = fn?.coming?.();
  if (wait) {
    // Never invoke a lazy slot before its module has arrived: wait for it, then draw if still current.
    wait.then(() => {
      if (pendingSlot.get(el)?.seq !== seq || state.theme !== t.id || !el.isConnected) return;
      slot(name, el, ctx, plain);
    }, e => {
      console.error('slot', name, e);
      if (pendingSlot.get(el)?.seq !== seq || state.theme !== t.id || !el.isConnected) return;
      el.innerHTML = '';
      if (plain) plain(el, ctx);
    });
    return true;
  }
  if (fn) try { fn(el, ctx); return true; } catch (e) { console.error('slot', name, e); el.innerHTML = ''; }
  if (plain) plain(el, ctx);
  return false;
}
/** A slot in a file of its own, for what is drawn only in a part you open now and then: fetched when that is opened. */
export function later(load) {
  let fn = null, coming = null;
  const it = (el, ctx) => { if (!fn) throw new Error('slot not ready'); return fn(el, ctx); };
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

