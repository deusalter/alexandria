// Glossa's morning: the day is a rubricator's initial, vermilion, with a second pen's lines round it in blue.
import { figure, shaded } from '../../js/figure.js';
import { state, wander } from '../../js/theme-kit.js';

export function day(el, { number, seed, tall, unit: u }) {
  const night = state.light === 'night', red = night ? [232, 115, 90] : [176, 40, 18], blue = night ? [128, 156, 222] : [38, 66, 138], f = figure(number, (px) => `700 ${px}px "Newsreader"`, tall, tall * 1.06), pad = 24 * u, r = wander(seed);
  Object.assign(el.style, { width: f.w + 'px', height: f.h + 'px' });
  shaded(el, f, pad, (x, y, d) => {
    const ring = (at, w) => Math.max(0, Math.min(1, w + .5 - Math.abs(d - at))), a = Math.max(0, Math.min(1, .5 - d));
    // a white line left in the body of the letter, as a scribe leaves it
    if (d < .5) { const bare = Math.max(0, Math.min(1, .8 * u + .5 - Math.abs(d + 5.2 * u))) * (Math.sin(y / (15 * u) + r(x / (30 * u)) * 2) > -.55 ? 1 : 0); return [...red, a * (1 - bare)]; }
    const along = Math.atan2(y - f.h / 2, x - f.w / 2), beat = Math.sin(along * 14 + d * .02), pearls = d > 6.4 * u && d < 10.6 * u ? Math.max(0, Math.min(1, 1.5 * u + .5 - Math.hypot(d - 8.6 * u, ((along * 26 + 400) % 1 - .5) * 11 * u))) : 0;
    return [...blue, Math.max(ring(3.6 * u, .42 * u), ring(12.8 * u, .4 * u) * (beat > -.7 ? 1 : 0), pearls * .9)];
  });
}
