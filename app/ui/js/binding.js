/* A binder's tools. The publisher and set decide the pattern. A copy keeps its own wear. */
import { h, shape } from './dom.js';

const number = s => {
  let n = 19;
  for (const c of s) n = (Math.imul(n, 31) + c.codePointAt(0)) >>> 0;
  return n;
};
const editions = new WeakMap();
function edition(w) {
  if (editions.has(w)) return editions.get(w);
  const set = w.series || String(w.title || '').replace(/\s*[,:;-]?\s*\b(?:vol(?:ume)?\.?|part|book)\s+[ivxlcdm\d]+.*$/i, '');
  const old = w.year && w.year < 1850, modern = w.year > 1930;
  const die = number([set, w.publisher, w.place, w.author].join('|')), copy = number(w.id);
  const styles = old ? ['calf', 'vellum', 'calf', 'gilt'] : modern ? ['jacket', 'linen', 'case', 'paper'] : ['linen', 'gilt', 'case', 'calf', 'paper', 'vellum'];
  const type = styles[die % styles.length], faded = copy % 5 === 1;
  const e = { type, faded, old, modern, die };
  editions.set(w, e); return e;
}
const rules = y => 'M1 ' + y + 'h30m-30 3h30';
const leaf = 'M16 0C7 12 25 12 16 0M16 12Q4 12 5 4Q12 4 16 12Q20 4 27 4Q28 12 16 12M16 8v9';
const dies = [leaf, 'M16 0L25 8L16 16L7 8ZM2 8H30M16 0V16', 'M2 7Q9 -5 16 7T30 7Q23 19 16 7T2 7M16 7V16', 'M4 14Q16 -11 28 14Q16 1 4 14M16 3V17'];
const raised = [9, 38, 161, 197].map(rules).join('');
/** Draw on the working book itself, only when its row comes into sight. */
export function bind(it, w, b) {
  if (w.offered || w.id.startsWith('ms-')) return;
  if (b.face) {
    if (b.pocket) it.classList.add('lib-pocket');
    if (w.progress > 0 && w.progress < 1) it.append(h('i', { class: 'lib-ribbon', 'aria-hidden': 'true', style: { left: (8 + 80 * w.progress) + '%' } }));
    return;
  }
  if (b.flat) { it.classList.add('lib-stack'); return; }
  const { type, old, modern, faded, die } = edition(w);
  it.dataset.bound = type;
  if (old || modern) it.dataset.era = old ? 'old' : 'new';
  const gold = type === 'calf' || type === 'gilt', vellum = type === 'vellum';
  const thread = shape('svg', { class: 'lib-tool', viewBox: '0 0 32 220', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const line = (d, width, other) => thread.append(shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': width, ...other }));
  if (faded) thread.classList.add('faded');
  if (gold || vellum) {
    line(type === 'calf' ? raised : rules(6) + rules(188) + rules(211), 1);
    line(dies[die % dies.length], 1, { transform: 'translate(0 169)' });
    if (type === 'calf') line(dies[(die >> 3 & 3)], .9, { transform: 'translate(0 17)' });
    if (type === 'gilt') line('M4 14V183M28 14V183', .7);
  } else if (type === 'linen') {
    line('M3 4V216H29V4Z', .7);
    line('M6 5V215M26 5V215', .65, { 'stroke-dasharray': '1 2' });
  } else if (type === 'case') line('M1 0V220M28 0V220M2 11H28M2 205H28', 2);
  else line(type === 'paper' ? 'M6 2V218M9 2V218' : 'M0 13H32M0 210H32', 1.3);
  it.prepend(thread);
}
