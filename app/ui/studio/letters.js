// The measure is counted in real characters of the face you write in.
import { h } from '../reader/set.js';

export const TYPE = { size: 20, leading: 1.6, chars: 64, curl: true, held: false };
const SAMPLE = 'the whole of that afternoon was spent by the window, and when the light went nobody got up to find the lamp but they sat on ';
/** How large the words are on this page, how far apart its lines, and how wide the text is when there is room. */
export function letters(page, type, ctx) {
  const scale = ctx.scale?.() || 1, t = { ...type, ...Object.fromEntries(Object.entries(ctx.tuned?.() || {}).filter(([, v]) => v != null)) }, write = Math.round(t.size * scale * 2) / 2, line = Math.round(write * t.leading);
  const probe = h('span', { style: `position:absolute;visibility:hidden;white-space:nowrap;font-family:var(--f-you);font-size:${write}px` }, SAMPLE); page.append(probe); const wide = Math.round(probe.getBoundingClientRect().width / SAMPLE.length * t.chars); probe.remove(); return { scale, write, line, wide };
}
