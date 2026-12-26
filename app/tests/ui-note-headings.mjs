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
const heads = (n) => [`<h${n} class="md-block md-h">A heading</h${n}>`, `<textarea class="md-edit is-head n${n - 1}" rows="1">A heading</textarea>`];
const t = await openBare(['css/shell.css', 'css/scale.css', 'css/mind.css']);
const body = [2, 3, 4, 5, 6].flatMap((n) => Object.entries(ABOVE).flatMap(([name, above]) => heads(n).map((head) => above + head.replace('class="', `data-after="${name}" class="`) + '<p class="md-block">Its words.</p>'))).join('');
const p = await t.page({ body: `<div class="mind"><div class="sheet">${body}</div></div>` });
await t.runner.check('the space above a heading is at least twice the space below it', async () => {
  const seen = await p.evaluate(() => [...document.querySelectorAll('.sheet > [data-after]')].map((x) => { const [a, r, b] = [x.previousElementSibling, x, x.nextElementSibling].map((y) => y.getBoundingClientRect()); return [`${x.localName} ${x.className} after ${x.dataset.after}`, Math.round(r.top - a.bottom), Math.round(b.top - r.bottom)]; }));
  const wrong = seen.filter(([, above, below]) => below <= 0 || above < below * 2); ok(seen.length === 40 && !wrong.length, `${seen.length} headings, wrong: ${JSON.stringify(wrong)}`);
});
await t.runner.check('it is so in a callout, in a quotation and in a note shown within another too', async () => {
  const inner = (n) => `<p>Above it.</p><h${n} class="in md-h">A heading</h${n}><p>Its words.</p><p>And more.</p>`, all = [2, 3, 4, 5, 6].map(inner).join('');
  const q = await t.page({ body: `<div class="mind"><div class="sheet"><blockquote class="md-block md-call"><p class="md-call-name">Note</p><div class="md-call-body">${all}</div></blockquote><blockquote class="md-block">${all}</blockquote><div class="md-block md-embed" data-kind="note"><div class="md-embed-body">${all}</div></div></div></div>` });
  const seen = await q.evaluate(() => [...document.querySelectorAll('.in')].map((x) => { const [a, r, b, c] = [x.previousElementSibling, x, x.nextElementSibling, x.nextElementSibling.nextElementSibling].map((y) => y.getBoundingClientRect()); return [`${x.localName} in ${x.parentElement.className}`, Math.round(r.top - a.bottom), Math.round(b.top - r.bottom), Math.round(c.top - b.bottom)]; }));
  const wrong = seen.filter(([, above, below, between]) => below <= 0 || above < below * 2 || between <= 0); ok(seen.length === 15 && !wrong.length, `${seen.length} headings, wrong: ${JSON.stringify(wrong)}`);
  const first = await q.evaluate(() => ['md-call-body', 'md-embed-body'].flatMap((c) => [2, 3, 4, 5, 6].map((n) => { const box = document.querySelector('.' + c); box.innerHTML = `<h${n}>First</h${n}><p>Its words.</p>`; return getComputedStyle(box.firstChild).marginTop; }))); ok(first.every((x) => x === '0px'), 'the first of them stands off from its top: ' + first);
});
await t.runner.check('the paragraphs of an answer, and of a quotation in the daybook, stand apart', async () => {
  const two = '<p>One.</p><p>Two.</p>', q = await t.page({ body: `<div class="mind"><div class="dl-a"><div class="ans-body">${two}</div></div><div class="dl-side"><div class="ans-body">${two}</div></div><div class="db-text"><div class="sheet"><blockquote class="md-block">${two}</blockquote></div></div></div>` });
  const apart = await q.evaluate(() => [...document.querySelectorAll('p + p')].map((x) => Math.round((x.getBoundingClientRect().top - x.previousElementSibling.getBoundingClientRect().bottom) / parseFloat(getComputedStyle(x).fontSize) * 100) / 100)); ok(apart.length === 3 && apart.every((x, i) => Math.abs(x - [.6, .6, .7][i]) < .02), 'in letters: ' + apart);
});
await t.finish();
