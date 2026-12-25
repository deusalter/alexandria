#!/usr/bin/env node
// A place in a text, after the text was written elsewhere: against many made-up changes, a line that is still there keeps its place.
import { samePlace } from '../ui/js/mind/same-place.js';

let failed = 0, seed = 7;
const check = (name, ok, what = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' — ' + what)); if (!ok) failed++; };
const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
const mark = (was, now) => { const at = was.indexOf('^'), plain = was.replace('^', ''), to = samePlace(plain, now)(at); return to == null ? null : now.slice(0, to) + '^' + now.slice(to); };
for (const [was, now, want] of [
  ['# A\n\nmi^lk\n', '# A, longer\n\nmilk\n\nmore\n', '# A, longer\n\nmi^lk\n\nmore\n'],
  ['- bread\n- ^milk\n', '- bread\n- eggs\n- milk\n', '- bread\n- eggs\n- ^milk\n'],
  ['The wi^nd.\n', 'The tide.\n\nThe wind.\n', 'The tide.\n\nThe wi^nd.\n'],
  ['Four fathoms over s^and.\n', 'Up.\nFour or five fathoms over sand.\n', 'Up.\nFour or five fathoms over s^and.\n'],
  ['We meet the harbour master with the long rope at the old ^pier today.', 'We meet the harbour warden with the very long and heavy rope at the old pier today.', 'We meet the harbour warden with the very long and heavy rope at the old ^pier today.'],
  ['- [ ] buy milk^\n', '- [ ] buy eggs\n- [ ] buy milk and two loaves of bread\n', '- [ ] buy eggs\n- [ ] buy milk^ and two loaves of bread\n'],
  ['- [ ] call Anna^\n- [ ] call Omar\n', '- [ ] call Omar today\n', null],
  ['The wind.^\n', 'The wind. It turned at noon, and the boats came in.\n', 'The wind.^ It turned at noon, and the boats came in.\n'],
  ['Teh ferry did not runn to^day.', 'The ferry did not run today.', 'The ferry did not run to^day.'],
  ['One two three. Four f^ive six.', 'One two three.\n\nFour five six.', 'One two three.\n\nFour f^ive six.'],
  ['One two.\n\nThree fo^ur.', 'One two. Three four.', 'One two. Three fo^ur.'],
  ['On^e.\n\nTwo.\n\nThree.', 'Two.\n\nThree.\n\nOne.', 'Two.\n\nThree.\n\nOn^e.'],
  ['Ask at the mill.^', 'Ask at the mill, early.', 'Ask at the mill, early.^'],
  ['Four fath^oms.', 'Four fathms.', 'Four fath^ms.'],
  ['a\nthe ferry^ ran\nb\n', 'a\nb\n', null],
  ['^', 'New.\n', 'New.\n^'], ['One.^', 'One.', 'One.^'], ['One.\n^', 'Nought.\nOne.\n', 'Nought.\nOne.\n^'],
]) { const got = mark(was, now); check(JSON.stringify(was), got === want, JSON.stringify(got)); }

let wrong = 0;
for (let round = 0; round < 2000; round++) {
  const lines = Array.from({ length: 2 + rnd(20) }, (_, i) => (rnd(3) ? `Line ${i} of ${rnd(1000)} fathoms` : '')), i = rnd(lines.length);
  if (!lines[i]) continue;
  const next = [], was = lines.join('\n'), col = rnd(lines[i].length + 1);
  let row = -1;
  lines.forEach((l, k) => { while (!rnd(4)) next.push(rnd(2) ? '' : `New ${rnd(1e6)}`); if (k === i) { row = next.length; next.push(l); } else if (rnd(5)) next.push(rnd(4) ? l : l + ' changed'); });
  const start = list => list.reduce((t, l) => t + l.length + 1, 0);
  if (samePlace(was, next.join('\n'))(start(lines.slice(0, i)) + col) !== start(next.slice(0, row)) + col) wrong++;
}
// Words come and go, lines are parted, joined and moved: the place is the right one, or not known.
let other = 0, unknown = 0;
for (let round = 0; round < 3000; round++) {
  let id = 0;
  const word = () => ({ s: 'w' + rnd(1e5) + 'x', id: id++ }), draw = lines => { let s = ''; const at = new Map(); lines.forEach((l, i) => { if (i) s += '\n'; l.forEach((x, k) => { if (k) s += ' '; at.set(x.id, s.length); s += x.s; }); }); return [s, at]; };
  const lines = Array.from({ length: 1 + rnd(5) }, () => Array.from({ length: 1 + rnd(12) }, word)), all = lines.flat(), mine = all[rnd(all.length)], [was, from] = draw(lines), col = rnd(mine.s.length + 1);
  for (let e = 0; e <= rnd(6); e++) {
    const i = rnd(lines.length), l = lines[i], k = rnd(l.length + 1), what = rnd(5);
    if (what === 0) l.splice(k, 0, word(), word());
    else if (what === 1 && l[k] && l[k] !== mine && l.length > 1) l.splice(k, 1);
    else if (what === 2) lines.splice(i, 0, [word(), word(), word()]);
    else if (what === 3 && k && k < l.length) lines.splice(i, 1, l.slice(0, k), l.slice(k));
    else if (what === 4 && lines[i + 1]) lines.splice(i, 2, [...l, ...lines[i + 1]]);
  }
  const [now, into] = draw(lines), got = samePlace(was, now)(from.get(mine.id) + col);
  if (got === null) unknown++; else if (got !== into.get(mine.id) + col) other++;
}
check('three thousand times words come and go around yours', !other && unknown < 150, `${other} wrong, ${unknown} not known`);
check('two thousand made-up changes', !wrong, wrong + ' wrong');
const big = n => Array.from({ length: 9000 }, (_, i) => `Sounding ${i * n}`).join('\n'), t = performance.now(), at = big(1).indexOf('Sounding 42\n');
check('a very long page, all of it different but for some lines', samePlace(big(1), big(7))(at) === big(7).indexOf('Sounding 42\n') && performance.now() - t < 3000, String(performance.now() - t));
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
