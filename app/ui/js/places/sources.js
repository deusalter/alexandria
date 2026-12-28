/* What you cite: #sources, or #sources/<source> with that one open. In ui/desk/sources.js. */
import { BUILTIN_STYLES, chosenCitationStyle, nameOfCitationStyle } from '../../desk/copy-quote.js';
import { makeSources } from '../../desk/sources.js';
import { A, api, refresh } from '../archive.js';
import { emit, onFiles } from '../bus.js';
import { go } from '../router.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { nothing } from '../pieces.js';
import { coming, slot } from '../themes.js';
import { plate } from './plate.js';

export function mount(main, route, ctx) {
  let styles = [...BUILTIN_STYLES];
  const loadStyles = () => api('GET', '/api/styles').then((l) => {
    if (!Array.isArray(l) || !l.length) return false;
    const next = l.map((s) => ({ id: s.id, name: nameOfCitationStyle(s) }));
    const changed = next.length !== styles.length || next.some((s, i) => s.id !== styles[i].id || s.name !== styles[i].name);
    styles = next;
    return changed;
  }).catch(() => false);
  // A book is drawn when its entry comes into sight.
  const near = new IntersectionObserver(l => { for (const x of l) if (x.isIntersecting) { near.unobserve(x.target); x.target._draw(); } }, { rootMargin: '300px' });
  const bound = (id) => { const w = (A.works || []).find(x => x.id === id); if (!w) return null; const el = plate(w); near.observe(el); return el; };
  const page = makeSources({
    host: main, A, api, store, page: true, bound, slot, coming, nothing, imported: () => emit('import:kept'),
    style: () => chosenCitationStyle(store, A),
    styles: () => styles,
    restyle: (id) => { store.set('citation.style', id); },
    restyled: async (id) => { await loadStyles(); store.set('citation.style', id); },
    read: (workId) => go('#reader/' + workId), arrived: () => refresh(),
  });
  page.show(null, route.arg);
  const styled = () => loadStyles().then((changed) => { if (changed) page.draw(); });
  styled();
  const stop = onFiles('research', () => { page.follow(); styled(); });
  ctx.onKey(['Escape'], () => ctx.back());
  /** Another light or theme is the stylesheet's affair: it stays as it is, with what you are writing. */
  const again = () => { const same = state.route.surface === 'sources' && state.route.arg === route.arg; if (same) page.look(); return same; };
  return { focus: page.focus, again, destroy() { stop(); near.disconnect(); page.destroy(); } };
}
