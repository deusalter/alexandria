/* What loads only when it is wanted: a screen's modules and sheets, and the themes you are not wearing.
   index.html lists every stylesheet where it stands in the cascade. One marked data-lazy has no address until it is
   wanted, so the order is the same whenever it comes. */
import { places } from './places/index.js';

const links = () => [...document.querySelectorAll('link[data-lazy]')];
const coming = new Map(), here = new Map(), fetching = new Map(); // sheets on their way; screens ready; screens on their way

/** Nothing if the sheet is here, otherwise a promise for it. It never rejects: a sheet that fails is asked for again. */
function sheet(link) {
  if (link.sheet) return null;
  if (!coming.has(link)) coming.set(link, new Promise(done => {
    const end = () => { coming.delete(link); clearTimeout(late); if (!link.sheet) link.removeAttribute('href'); done(); };
    const late = setTimeout(end, 8000);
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

/** A screen's module, once everything it needs is here. */
export const screen = name => here.get(name);

/** Brings a screen. One that does not say which sheets it needs gets them all: slower, never bare. */
export function fetchScreen(name) {
  if (!fetching.has(name)) {
    const spec = places[name];
    const wanted = links().filter(l => {
      const href = l.dataset.lazy;
      if (!spec.css) return true;
      return href.startsWith('themes/') ? spec.themes : spec.css.includes(href.slice('css/'.length, -'.css'.length));
    });
    const module = spec.mount ? spec : spec.load();
    fetching.set(name, Promise.all([module, ...wanted.map(sheet)]).then(([m]) => (here.set(name, m), m))
      .catch(e => { fetching.delete(name); throw e; }));
  }
  return fetching.get(name);
}

const quiet = () => new Promise(done => (window.requestIdleCallback || (f => setTimeout(f, 200)))(() => done(), { timeout: 2000 }));

/** Once the first screen is up and the app is quiet, brings the rest, a little at a time. */
export async function fetchRest() {
  for (const name of Object.keys(places)) { await quiet(); await fetchScreen(name).catch(() => {}); }
  for (const link of links()) { await quiet(); await sheet(link); }
}
