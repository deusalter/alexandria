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
check('two thousand made-up changes', !wrong, wrong + ' wrong');
const big = n => Array.from({ length: 9000 }, (_, i) => `Sounding ${i * n}`).join('\n'), t = performance.now(), at = big(1).indexOf('Sounding 42\n');
check('a very long page, all of it different but for some lines', samePlace(big(1), big(7))(at) === big(7).indexOf('Sounding 42\n') && performance.now() - t < 3000, String(performance.now() - t));
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
