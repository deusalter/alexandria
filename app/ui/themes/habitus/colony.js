// Beside a folder: its notes as a colony (polyps.js). It is drawn from the rows of the list, and again when they change.
import { api } from '../../js/archive.js';
import * as kit from '../../js/theme-kit.js';
import { grown, length, polyp, stock } from './polyps.js';

const pathOf = (a) => { const at = a.getAttribute('href').split('/n/')[1]; return at ? at.split('?')[0].split('/').map(decodeURIComponent).join('/') : null; };

export function colony(side) {
  const page = side.closest('.page'), leaf = page.querySelector('.nt-leaf'), folder = kit.state.route.arg.slice(2).split('/').map(decodeURIComponent).join('/'), el = kit.h('div', { class: 'hb-colony', 'aria-hidden': 'true' });
  let drawn = '', soon = 0, asked = 0, about = new Map(), from = null, wanted = '', known = null,  marks = new Map(), pointed = null;
  const shown = () => [...leaf.querySelectorAll('a.fp-row')].map(pathOf).filter(Boolean);
  /** How long each is and to how many it leads. Asked of the server when the list is another one, or the same one drawn afresh: something in it has changed. */
  async function ask(list, rows, again = true) {
    const mine = ++asked, more = new URLSearchParams({ folder, recursive: false, sort: 'updated', limit: list.querySelectorAll('.fp-row').length + 200 }), got = await Promise.all([api('GET', '/api/notes/list?' + more), api('GET', '/api/notes/rows')]).catch(() => null);
    if (mine !== asked || !el.isConnected) return; if (!got) { if (again) setTimeout(() => { if (mine === asked && el.isConnected) ask(list, rows, false); }, 1500); return; }
    const links = new Map(got[1].rows.map((n) => [n.path, n.links.length])); about = new Map(got[0].notes.map((n) => [n.path, { id: n.path, words: n.words, links: links.get(n.path) || 0 }])); known = rows; draw();
  }
  function draw() {
    const w = el.clientWidth, h = el.clientHeight, u = kit.scale, list = leaf.querySelector('.fp'), paths = shown(), rows = paths.join('\n'); if (!el.isConnected) return;
    if (w < 120 || h < 260 || !paths.length) { drawn = ''; el.replaceChildren(); marks = new Map(); return; }
    if (list !== from || rows !== wanted) { from = list; wanted = rows; ask(list, rows); } if (rows !== known) return;
    const notes = paths.map((p) => about.get(p) || { id: p, words: 0, links: 0 }), key = JSON.stringify([w, h, notes]); if (key === drawn) return;
    drawn = key; const most = Math.max(...notes.map((n) => n.words)), G = grown(notes.length, { w, h, u });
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
