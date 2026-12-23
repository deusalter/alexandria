#!/usr/bin/env node
// Words you choose are tinted by the theme and stay readable, in every theme, by day and by night.
import fs from 'node:fs';
import { openBare, equal, ok } from './helpers/bare.mjs';

const THEMES = fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const t = await openBare(['css/shell.css', ...THEMES.map((name) => `themes/${name}/theme.css`)]);
const p = await t.page({ body: `<p id="words">Words you choose</p>${['', 'margin'].map((c) => `<div class="${c}">${['claude', 'codex', 'antigravity'].map((a) => `<article class="mk-agent gloss" data-agent="${a}"><p class="on" data-on="${a}${c && ', beside a page'}">Its words</p><div class="your-reply"><p class="on" data-on="your reply to ${a}">Yours</p></div></article>`).join('')}</div>`).join('')}` });
const blue = await p.evaluate(() => getComputedStyle(document.createElement('p'), '::selection').backgroundColor);

/** What is painted, asked of a canvas: the paper, the tint over it, and each ink against that. */
const seen = (theme, light) => p.evaluate(([theme, light]) => {
  Object.assign(document.documentElement.dataset, { theme, light });
  const words = document.getElementById('words'), pen = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const real = (role) => { words.style.color = `var(${role})`; return getComputedStyle(words).color; };
  const tint = getComputedStyle(words, '::selection').backgroundColor;
  const painted = (...layers) => { pen.clearRect(0, 0, 1, 1); for (const c of layers) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); } return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const bright = (rgb) => { const [r, g, b] = rgb.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const against = (a, b) => { const [x, y] = [bright(a), bright(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const inks = {}; let apart = Infinity;
  for (const [paper, ...on] of [['--leaf', '--ink', '--ink-soft', '--ink-you'], ['--ground', '--ground-ink', '--ground-soft']]) {
    const bare = real(paper), under = painted(bare, tint);
    apart = Math.min(apart, Math.hypot(...painted(bare).map((v, i) => v - under[i])));
    for (const ink of on) inks[ink] = +against(painted(bare, tint, real(ink)), under).toFixed(2);
  }
  // Words that stand on a ground of their own: what an agent wrote, and your reply to it.
  const clear = (c) => /^rgba\(.*, 0\)$/.test(c), groundOf = (el) => { for (let x = el; x; x = x.parentElement) { const b = getComputedStyle(x, '::before'), laid = b.content !== 'none' && b.position === 'absolute' && ['top', 'right', 'bottom', 'left'].every((k) => parseFloat(b[k]) <= 0); if (laid && !clear(b.backgroundColor)) return b.backgroundColor; const own = getComputedStyle(x).backgroundColor; if (!clear(own)) return own; } return real('--leaf'); };
  for (const el of document.querySelectorAll('.on')) { const its = getComputedStyle(el, '::selection').backgroundColor, g = groundOf(el), under = painted(real('--leaf'), g, its), bare = painted(real('--leaf'), g); inks[el.dataset.on] = +against(painted(real('--leaf'), g, its, getComputedStyle(el).color), under).toFixed(2); const far = Math.hypot(...bare.map((v, i) => v - under[i])); if (far < apart) apart = far; }
  return { tint, inks, apart: Math.round(apart) };
}, [theme, light]);

for (const theme of THEMES) for (const light of ['day', 'night']) await t.runner.check(`${theme} by ${light}: chosen words can be seen and read`, async () => {
  const { tint, inks, apart } = await seen(theme, light);
  console.log(`  ${theme} ${light}: ${JSON.stringify(inks)}, ${apart} from the paper`);
  ok(tint !== blue && tint !== 'rgba(0, 0, 0, 0)', 'the theme has no colour for them: ' + tint);
  ok(apart >= 20, 'they hardly differ from the paper: ' + apart);
  equal(Object.entries(inks).filter(([, n]) => n < 4.5), [], 'too faint to read');
});
await t.finish();
