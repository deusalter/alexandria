// Measures body-ink contrast on every ground, the two secondary inks (--ink-2, --ink-3), and voice-text contrast.
// node lab/contrast.mjs        (secondary inks are OKLab mixes toward the ground: INK2, INK3 below must match js/app.js)
import { BAND, voiceInk, AGENTS } from '../js/tokens.js';
import { contrast, mix } from '../js/color.js';
export const INK2 = 0.2, INK3 = 0.3;
let worst = 99;
for (const b of BAND) for (const cond of ['day', 'night']) {
  const g = b[cond]; if (!g) continue;
  const c2 = contrast(mix(g.ink, g.ground, INK2), g.ground), c3 = contrast(mix(g.ink, g.ground, INK3), g.ground);
  worst = Math.min(worst, c3);
  const vs = ['human', ...AGENTS].map(v => `${v}:${contrast(voiceInk(v, g.ground), g.ground).toFixed(1)}`).join(' ');
  console.log(b.id.padEnd(13), cond.padEnd(5), g.ground.hex, 'ink', contrast(g.ink, g.ground).toFixed(2), 'ink-2', c2.toFixed(2), 'ink-3', c3.toFixed(2), '|', vs);
}
console.log('worst ink-3', worst.toFixed(2));
