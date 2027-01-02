/* What loads only when it is wanted: a screen's modules and sheets, and the themes you are not wearing.
   index.html lists every stylesheet where it stands in the cascade. One marked data-lazy has no address until it is
   wanted, so the order is the same whenever it comes. */
import { looks } from './dom.js';
import { facesToCome } from './faces.js';
import { places } from './places/index.js';

const links = () => [...document.querySelectorAll('link[data-lazy]')];
const coming = new Map(), here = new Map(), fetching = new Map(); // sheets on their way; screens ready; screens on their way

// A sheet that failed to load still has a .sheet, with nothing in it.
const isHere = link => { try { return Boolean(link.sheet?.cssRules.length); } catch { return false; } };

/** Nothing if the sheet is here, otherwise a promise for it. It never rejects: a sheet that fails is asked for again
    the next time it is wanted. */
function sheet(link) {
  if (isHere(link)) return null;
  if (!coming.has(link)) coming.set(link, new Promise(done => {
    const end = () => { coming.delete(link); clearTimeout(late); if (!isHere(link)) link.removeAttribute('href'); done(); };
    const late = setTimeout(end, 8000);
    if (link.sheet) link.removeAttribute('href'); // it has already failed: ask afresh
    link.addEventListener('load', end, { once: true });
    link.addEventListener('error', end, { once: true });
    if (!link.getAttribute('href')) link.href = link.dataset.lazy;
  }));
  return coming.get(link);
}

/** The sheet of a theme, when it is not here yet. */
export function dress(theme) {
  const link = links().find(l => l.dataset.lazy === `themes/${theme}/theme.css`);
  return link ? sheet(link) : null;
}

/** The sheets a screen waits for: all of them, but for the opening screens, which name theirs. A screen uses what
    another one styles more often than anybody would remember to write down. One given as its module gets the themes too. */
function wanted(name) {
  const spec = places[name];
  return links().filter(l => {
    const href = l.dataset.lazy;
    if (href.startsWith('themes/')) return spec.themes || !spec.load;
    return !spec.only || spec.only.includes(href.slice('css/'.length, -'.css'.length));
  });
}

/** A sheet of the screen itself: it is not drawn without it, and says so instead (js/shell.js), then tries again. */
const needed = link => sheet(link)?.then(() => { if (!isHere(link)) throw new Error(link.dataset.lazy + ' did not come'); });

/** A part of a screen can wait for its own sheet at its usual place in the cascade. */
export const partSheet = name => {
  const link = document.querySelector(`link[data-lazy="css/${name}.css"]`);
  return link && needed(link);
};

/** Brings them: the ones index.html lists where they stand there, and one it does not list as js/dom.js puts it. */
function dressed(name) {
  const unlisted = (places[name].css || []).filter(n => !document.querySelector(`link[href="css/${n}.css"], link[data-lazy="css/${n}.css"]`));
  return [...wanted(name).map(link => (link.dataset.lazy.startsWith('themes/') ? sheet(link) : needed(link))), ...unlisted.map(n => looks(n))];
}

/** A screen's module, once everything it needs has been here. A sheet of its that failed is asked for again. */
export function screen(name) {
  if (here.has(name)) dressed(name).forEach(p => p?.catch(() => {}));
  return here.get(name);
}

export function fetchScreen(name) {
  if (!fetching.has(name)) {
    const spec = places[name], module = spec.mount ? spec : spec.load();
    fetching.set(name, Promise.all([module, ...dressed(name)]).then(([m]) => (here.set(name, m), m))
      .catch(e => { fetching.delete(name); throw e; }));
  }
  return fetching.get(name);
}

let lastAct = -Infinity;
if (typeof window !== 'undefined') {
  const bump = () => { lastAct = performance.now(); };
  for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'scroll', 'hashchange']) {
    window.addEventListener(ev, bump, { capture: true, passive: true });
  }
}
const IDLE_GAP = 800;
const quiet = () => new Promise(done => {
  const go = () => {
    const left = IDLE_GAP - (performance.now() - lastAct);
    if (left > 0) { setTimeout(go, Math.ceil(left) + 16); return; }
    (window.requestIdleCallback || (f => setTimeout(f, 200)))(() => {
      if (performance.now() - lastAct < IDLE_GAP) setTimeout(go, IDLE_GAP);
      else done();
    }, { timeout: 2000 });
  };
  go();
});

/** Once the first screen is up and the app is quiet, brings the rest, a little at a time. */
export async function fetchRest() {
  await quiet(); await facesToCome();
  for (const name of Object.keys(places)) { await quiet(); await fetchScreen(name).catch(() => {}); }
  for (const link of links()) { await quiet(); await sheet(link); }
}
