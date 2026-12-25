/* Export: #export/<manuscript>. The pages as they will be, and Save. What it is made of is in ui/desk/press.js. */
import { makePress } from '../../desk/press.js';
import { A, api } from '../archive.js';
import { emptyState } from '../pieces.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { on } from '../bus.js';
import { handLine, handMark } from '../whole.js';

export function mount(main, route, ctx) {
  const ms = route.arg && A.get(route.arg);
  if (!ms || !route.arg.startsWith('ms-')) { main.append(emptyState('That piece is not here.', { label: 'Studio', href: '#studio' })); return {}; }
  const table = (async () => { const p = (await api('GET', '/api/scholar/projects')).projects.find((x) => x.manuscriptId === ms.id); if (!p) return null; const url = '/api/scholar/projects/' + encodeURIComponent(p.id), data = await api('GET', url + '/table'); return data.rows.length && data.columns.length ? { url, data } : null; })();
  const press = makePress({ host: main, table, line: handLine, mark: handMark, parts: new Set((ms.chapters || []).filter((c, i, all) => c.file && c.part != null && c.part !== all[i - 1]?.part && all.some((x) => x.part !== c.part)).map((c) => c.file)), first: route.query.get('as'), ms: { id: ms.id, title: ms.title, kind: ms.kind || '', byline: ms.byline || '' }, store, light: () => state.light, still: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    sign: async (byline) => { await api('PATCH', '/api/manuscripts/' + encodeURIComponent(ms.id), { byline }); ms.byline = byline; } });
  ctx.onKey(['Escape'], () => ctx.back()); const off = on('theme', () => press.redraw()); // each theme has its own hand
  return { key: press.key, focus: press.focus, destroy() { off?.(); press.destroy(); }, press };
}
