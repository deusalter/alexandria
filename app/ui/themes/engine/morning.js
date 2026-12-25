// Engine's morning: the day as a medal is engraved, by one set of ruled lines that rise over it.
import { figure, shaded } from '../../js/figure.js';
import { state } from '../../js/theme-kit.js';

export function day(el, { number, seed, tall, unit: u }) {
  const night = state.light === 'night', ink = night ? [214, 206, 190] : [30, 27, 24], red = night ? [227, 106, 82] : [179, 42, 28], f = figure(number, (px) => `700 ${px}px "Junicode"`, tall, tall * 1.06), pad = 26 * u, gap = 3.9 * u;
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  shaded(el, f, pad, (x, y, d) => {
    const rise = d < 0 ? Math.min(1, -d / (7 * u)) : 0, relief = Math.sin(rise * Math.PI / 2) * 7 * u, fade = d > 0 ? Math.max(0, 1 - d / (24 * u)) : 1;
    const t = (y + relief + Math.sin(x / (26 * u) + seed) * 2.2 * u) / gap, off = Math.abs(t - Math.round(t)) * gap, w = d < 0 ? (.72 + .85 * (1 - rise) + .35 * Math.max(0, y / f.h)) * u : .34 * u * fade;
    const line = Math.max(0, Math.min(1, w + .5 - off)) * (d > 0 ? .75 * fade : 1), edge = Math.max(0, Math.min(1, .55 * u + .5 - Math.abs(d)));
    return edge > line ? [...red, edge] : [...ink, line];
  });
}
