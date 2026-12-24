// You went elsewhere while an agent was at work for you: when it is done, one line says so, wherever you are, and leads there.
import { agentName, api } from '../js/archive.js';
import { on } from '../js/bus.js';
import { toast } from '../js/pieces.js';
import { go } from '../js/router.js';
import { counted, whoDid } from './back.js';

const left = new Map(); let listens = false;       // id → { ms, r }
const placeOf = (ms, { about }) => (about.path ? '#human-memory/n/' + about.path.split('/').map(encodeURIComponent).join('/') : '#studio/' + ms + (about.n ? '/' + String(about.n).padStart(2, '0') : ''));
async function hear({ changes }) {
  for (const [id, { ms }] of left) if (!changes || changes.some((c) => c.kind === 'asked' && c.id === ms)) {
    let r; try { r = (await api('GET', `/api/manuscripts/${encodeURIComponent(ms)}/asked/${id}`)).asked; } catch { continue; } if (r.state === 'running' || !left.delete(id)) continue;
    if (document.querySelector(`.thr[data-work="${ms}/${id}"]`)) continue;       // you are back, and it says so itself
    toast(`${whoDid(r, agentName)}: ${r.state === 'done' || r.state === 'asks' ? counted(r) || 'an answer' : r.problem || 'stopped'}.`.replace('..', '.'), 9000, { label: 'See', run: () => go(placeOf(ms, r)) });
  }
}
/** Called by a place that closes, with the work that is still going on there. */
export function leave(ms, list) { for (const r of list) if (r.state === 'running') left.set(r.id, { ms, r }); if (left.size && !listens) { listens = true; on('elsewhere', hear); } }
