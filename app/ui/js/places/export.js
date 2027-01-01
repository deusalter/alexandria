/* Export: #export/<manuscript>. The pages as they will be, and Save. What it is made of is in ui/desk/press.js. */
import { nameOfCitationStyle } from '../../desk/copy-quote.js';
import { makePress } from '../../desk/press.js';
import { A, api } from '../archive.js';
import { h } from '../dom.js';
import { nothing } from '../pieces.js';
import { state } from '../state.js';
import { behind, parse } from '../router.js';
import { store } from '../store.js';
import { emit, on } from '../bus.js';
import { flushUnsent } from '../unsent.js';
import { handLine, handMark } from '../whole.js';

/** A book opened from its list has no Studio chapter to return to. */
function writing(id) {
  const hash = behind()?.hash, from = hash && parse(hash);
  if (from && from.surface !== 'studio') return null;
  const [of, n] = String(from?.arg || store.get('last.studio', '') || '').split('/');
  return of === id ? Number(n) || null : null;
}

export function mount(main, route, ctx) {
  const ms = route.arg && A.get(route.arg);
  if (!ms || !route.arg.startsWith('ms-')) { main.append(nothing('That piece is not here', h('a', { class: 'primary', href: '#studio' }, 'Studio'))); return {}; }
  const table = (async () => { const p = (await api('GET', '/api/scholar/projects')).projects.find((x) => x.manuscriptId === ms.id); if (!p) return null; const url = '/api/scholar/projects/' + encodeURIComponent(p.id), data = await api('GET', url + '/table'); return data.rows.length && data.columns.length ? { url, data } : null; })();
  // Where the style's file is gone or cannot be read, notes stand in for it until you choose.
  const url = '/api/manuscripts/' + encodeURIComponent(ms.id), cites = (async () => { const [c, styles] = await Promise.all([api('POST', url + '/citations', {}).catch(async (e) => { if (![400, 404].includes(e.status)) throw e; return { ...await api('POST', url + '/citations', { style: 'chicago-note-bibliography' }), gone: true }; }), api('GET', '/api/styles')]); return c.works.length ? { style: c.style, gone: c.gone, styles: styles.map((s) => [s.id, nameOfCitationStyle(s)]) } : null; })();
  const written = async () => {
    const words = [];
    emit('studio:words', words);
    if (words.length) {
      const ok = await Promise.race([
        Promise.all(words).then((done) => !done.includes(false), () => false),
        new Promise((go) => setTimeout(() => go(false), 5000)),
      ]);
      if (!ok) return false;
    }
    return flushUnsent(ms.id);
  };
  const press = makePress({ host: main, table, cites, line: handLine, mark: handMark, parts: new Set((ms.chapters || []).filter((c, i, all) => c.file && c.part != null && c.part !== all[i - 1]?.part && all.some((x) => x.part !== c.part)).map((c) => c.file)), first: route.query.get('as'), only: Number(route.query.get('chapter')) || null, last: writing(ms.id), written, ms: { id: ms.id, title: ms.title, kind: ms.kind || '', byline: ms.byline || '', chapters: (ms.chapters || []).map((c, i) => ({ n: c.n, file: c.file, title: c.title || (ms.kind === 'essay' ? 'Untitled' : 'Chapter ' + (i + 1)) })) }, store, light: () => state.light, still: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    sign: async (byline) => { await api('PATCH', url, { byline }); ms.byline = byline; },
    restyle: async (style) => { await api('PATCH', url, { style }); ms.style = style; store.set('citation.style', style); } });
  const off = on('theme', () => press.redraw()); // each theme has its own hand
  return { key: press.key, focus: press.focus, skip: press.skip, destroy() { off?.(); press.destroy(); }, press };
}
