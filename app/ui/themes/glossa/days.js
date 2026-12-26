// The days of your daybook: the number of each is a large italic numeral, the heavier the more you wrote on that day, beside the
// day on which you wrote most, or a day of a few lines when none has more. It gains weight while you write.
import { on } from '../../js/bus.js';
import { isYours } from '../../js/mind/daybook.js';
import * as kit from '../../js/theme-kit.js';

const LIGHT = 200, HEAVY = 800, FULL = 300; // letters: a day of a few lines, so that your first word is not a full day
/** How many letters you wrote on each day: in the daybook, and beside your books. */
export function written(memories, annotations) {
  const days = new Map(), add = (date, text) => { const n = String(text || '').trim().length; if (date && n) days.set(date, (days.get(date) || 0) + n); };
  for (const m of memories) if (isYours(m)) add(m.date, (m.text || []).join(' '));
  for (const a of annotations) add(a.date, a.note);
  return days;
}
/** The weight of a day. By the root, so that one very long day does not make all the others alike. */
export const weight = (n, most) => Math.round(LIGHT + (HEAVY - LIGHT) * Math.sqrt(n / most));

export function days(main) {
  const leaf = main.querySelector('.nts.days > .nt-leaf'); if (!leaf) return;
  function draw() {
    if (!leaf.isConnected || document.documentElement.dataset.theme !== 'glossa') { watch.disconnect(); for (const off of offs) off(); return; }
    const all = written(kit.A.memories, kit.A.annotations); let most = FULL; for (const n of all.values()) most = Math.max(most, n);
    for (const b of leaf.querySelectorAll('.db-day > .db-date > b')) b.style.setProperty('--gl-heavy', weight(all.get(b.closest('.db-day').dataset.date) || 0, most));
  }
  const watch = new MutationObserver(draw), offs = [on('notes:changed', draw), on('archive:changed', draw)]; // the first words of a day make its file, and later ones change it
  // Looking for words among your marks draws the list again; another place takes the page away.
  for (const at of [main, leaf, leaf.querySelector('.db')]) if (at) watch.observe(at, { childList: true });
  draw();
}
