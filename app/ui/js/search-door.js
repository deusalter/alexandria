/* Lightweight door to Search so boot does not pull in search.js, mind/folders.js, markdown.js and match.js. */
let impl = null;
let loading = null;

export function registerSearch(mod) {
  impl = mod;
}

function load() {
  if (impl) return Promise.resolve(impl);
  return (loading ||= import('./search.js').then(m => (impl = m)));
}

export const searching = () => (impl ? impl.searching() : !document.getElementById('finder')?.hidden);

export function searchFor(...args) {
  if (impl) return impl.searchFor(...args);
  if (args[0] === false) return;
  load().then(m => m.searchFor(...args)).catch(e => console.error(e));
}

export function openNoteFinder(...args) {
  if (impl) return impl.openNoteFinder(...args);
  load().then(m => m.openNoteFinder(...args)).catch(e => console.error(e));
}

export function warmTitles() {
  if (impl) return impl.warmTitles();
  load().then(m => m.warmTitles()).catch(() => {});
}
