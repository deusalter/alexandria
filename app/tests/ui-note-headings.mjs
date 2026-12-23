#!/usr/bin/env node
// A heading in a note stands nearer to its own words than to those above it, at every level, also while you write in it.
import { openBare, ok } from './helpers/bare.mjs';

const t = await openBare(['css/shell.css', 'css/scale.css', 'css/mind.css']);
const p = await t.page({ body: `<div class="mind"><div class="sheet">${[2, 3, 4, 5, 6].map((n) => `<p>Above it.</p><h${n}>A heading</h${n}><p>Its words.</p><p>Above it.</p><textarea class="md-edit is-head n${n - 1}" rows="1">A heading</textarea><p>Its words.</p>`).join('')}</div></div>` });
await t.runner.check('the space above a heading is larger than the one below it', async () => {
  const seen = await p.evaluate(() => [...document.querySelectorAll('.sheet > :is(h2, h3, h4, h5, h6, textarea)')].map((x) => { const [a, r, b] = [x.previousElementSibling, x, x.nextElementSibling].map((y) => y.getBoundingClientRect()); return [x.className || x.localName, Math.round(r.top - a.bottom), Math.round(b.top - r.bottom)]; }));
  ok(seen.length === 10 && seen.every(([, above, below]) => above >= below * 2), JSON.stringify(seen));
});
await t.finish();
