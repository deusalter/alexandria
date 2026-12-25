// Beside a folder: its notes as a colony (polyps.js). It is drawn from the rows of the list, and again when they change.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';
import { grown, length, polyp, stock } from './polyps.js';

const pathOf = (a) => { const at = a.getAttribute('href').split('/n/')[1]; return at ? at.split('?')[0].split('/').map(decodeURIComponent).join('/') : null; };

export function colony(side) {
  const page = side.closest('.page'), leaf = page.querySelector('.nt-leaf'), folder = kit.state.route.arg.slice(2).split('/').map(decodeURIComponent).join('/'), el = kit.h('div', { class: 'hb-colony', 'aria-hidden': 'true' });
  let drawn = '', soon = 0, asked = 0, about = new Map(), rowsWere = '', marks = new Map(), pointed = null;
  const shown = () => [...leaf.querySelectorAll('a.fp-row')].map(pathOf).filter(Boolean);
  async function draw() {
    const w = el.clientWidth, h = el.clientHeight, u = kit.scale, paths = shown(), rows = paths.join('\n'), key = [w, h, rows].join('\n'); if (!el.isConnected || w < 120 || h < 260 || key === drawn) return;
    if (!paths.length) { drawn = key; el.replaceChildren(); return; }
    if (rows !== rowsWere) {
      const mine = ++asked, [list, all] = await Promise.all([api('GET', '/api/notes/list?' + new URLSearchParams({ folder, sort: 'updated', limit: leaf.querySelectorAll('.fp-row').length + 200 })), api('GET', '/api/notes/rows')]).catch(() => []);
      if (mine !== asked || !el.isConnected || !list) return; const links = new Map(all.rows.map((n) => [n.path, n.links.length]));
      about = new Map(list.notes.map((n) => [n.path, { id: n.path, words: n.words, links: links.get(n.path) || 0 }])); rowsWere = rows;
    }
    drawn = key; const notes = paths.map((p) => about.get(p) || { id: p, words: 0, links: 0 }), most = Math.max(...notes.map((n) => n.words)), G = grown(notes.length, { w, h, u });
    // Those further down the list lie under those above them.
    const all = G.at.map((o) => { const n = notes[o.i], long = o.room * length(n.words, most); return `<g data-at="${o.i}" transform="translate(${o.x.toFixed(1)} ${o.y.toFixed(1)}) rotate(${((o.a + Math.PI / 2) * 180 / Math.PI).toFixed(1)}) scale(${(long / 145).toFixed(3)})" style="--px:${(145 / long).toFixed(2)}px">${polyp(n, long * 100 / 145)}</g>`; }).reverse().join('');
    el.innerHTML = `<svg class="hb-sp" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="--px:1px">${stock(G, { w, h, u })}${all}</svg>`;
    marks = new Map([...el.querySelectorAll('g')].map((g) => [paths[g.dataset.at], g])); const at = pointed; pointed = null; point(at);
  }
  const point = (p) => { if (p === pointed) return; marks.get(pointed)?.classList.remove('is-at'); pointed = p; marks.get(p)?.classList.add('is-at'); };
  const which = (e) => { const a = e.target.closest?.('a[href*="/n/"]'); point(a ? pathOf(a) : null); };
  page.addEventListener('pointerover', which, { passive: true }); page.addEventListener('focusin', which); page.addEventListener('pointerleave', () => point(null));
  const later = () => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; draw(); }); };
  side.append(el); new ResizeObserver(later).observe(el); new MutationObserver(later).observe(leaf, { childList: true, subtree: true });
}
