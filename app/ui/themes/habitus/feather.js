// Beside the daybook: your days as one arm of a feather star. The page draws a line for each day, as long as what you wrote, and here
// each line is a barb of the arm. Where there is room for it, a month begins at a joint. It grows at the tip, where you write, and holds on where you began.
import * as kit from '../../js/theme-kit.js';
import { arm, barb } from './barbs.js';

const NS = 'http://www.w3.org/2000/svg', { max } = Math;

/** Grows it on the lines in side, and again whenever the page draws them afresh. */
export function feather(side) {
  const stalk = document.createElementNS(NS, 'svg'); stalk.setAttribute('class', 'hb-sp hb-arm'); stalk.setAttribute('aria-hidden', 'true'); stalk.setAttribute('style', '--px:1px;width:1px;height:1px'); let edge = null;
  const grow = () => {
    const all = [...edge.children], u = kit.scale, x = 8 * u; if (!edge.offsetWidth || !all.some((c) => c.matches('i'))) { stalk.remove(); edge.classList.remove('hb-grown'); return; }
    edge.classList.add('hb-grown');   // not asked with :has(.hb-barb) i: that has every word of an open book styled again, in any theme
    // First everything is measured, then drawn.
    const at = all.map((c) => ({ c, line: c.matches('i'), month: c.matches('.fe-month, i.first'), year: c.matches('.fe-year:not(.fe-month)'), y: c.offsetTop, w: c.offsetWidth, h: c.offsetHeight, x: c.offsetLeft })), lines = at.filter((o) => o.line);
    // Months without a name of their own begin at their first line.
    const joints = at.filter((o, i) => o.month || (o.year && !at[i + 1]?.month)).map((o) => o.y + (o.line ? 0 : o.h * .55));
    at.forEach((o, i) => {
      if (!o.line) return; const up = !at[i - 1]?.line, down = !at[i + 1]?.line, name = max(0, ...[at[i - 1], at[i + 1]].filter((n) => n && !n.line).map((n) => n.w));
      const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('class', 'hb-barb'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', barb(o.w, { up, down, name }, { u, reach: o.x - x, seed: 'day' + o.w })); s.append(p); o.c.replaceChildren(s);
    });
    stalk.innerHTML = arm({ foot: lines.at(-1).y + 9 * u, joints, u, x, room: side.clientHeight - edge.offsetTop }); if (!stalk.isConnected) side.prepend(stalk);
  };
  const find = () => { const now = side.querySelector('.fe'); if (!now || now === edge) return; edge = now; new MutationObserver(grow).observe(edge, { childList: true }); grow(); };
  new MutationObserver(find).observe(side, { childList: true }); find();
}
