#!/usr/bin/env node
// A heading in a note stands nearer to its own words than to what is above it: at every level, whatever stands above, also
// while you write in it.
import { openBare, ok } from './helpers/bare.mjs';

const ABOVE = {
  words: '<p class="md-block">Above it.</p>',
  table: '<div class="md-block md-table"><table><tbody><tr><td>Lower</td><td>squash</td></tr></tbody></table></div>',
  list: '<ul class="md-block"><li>Turn it in March.</li><li>Keep it wet.</li></ul>',
  picture: '<p class="md-block"><img alt="" width="60" height="40" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></p>',
};
const heads = (n) => [`<h${n} class="md-block">A heading</h${n}>`, `<textarea class="md-edit is-head n${n - 1}" rows="1">A heading</textarea>`];
const t = await openBare(['css/shell.css', 'css/scale.css', 'css/mind.css']);
const body = [2, 3, 4, 5, 6].flatMap((n) => Object.entries(ABOVE).flatMap(([name, above]) => heads(n).map((head) => above + head.replace('class="', `data-after="${name}" class="`) + '<p class="md-block">Its words.</p>'))).join('');
const p = await t.page({ body: `<div class="mind"><div class="sheet">${body}</div></div>` });
await t.runner.check('the space above a heading is at least twice the space below it', async () => {
  const seen = await p.evaluate(() => [...document.querySelectorAll('.sheet > [data-after]')].map((x) => { const [a, r, b] = [x.previousElementSibling, x, x.nextElementSibling].map((y) => y.getBoundingClientRect()); return [`${x.localName} ${x.className} after ${x.dataset.after}`, Math.round(r.top - a.bottom), Math.round(b.top - r.bottom)]; }));
  const wrong = seen.filter(([, above, below]) => below <= 0 || above < below * 2); ok(seen.length === 40 && !wrong.length, `${seen.length} headings, wrong: ${JSON.stringify(wrong)}`);
});
await t.finish();
