#!/usr/bin/env node
// The edge of days, by numbers: every line is there, in order, inside the height, however many there are; and which days count as a change.
import { createRunner } from './ui-harness.mjs';
import { lay } from '../ui/js/edge.js';
import { changes, words } from '../ui/js/two.js';

const runner = createRunner(), must = (ok, what) => { if (!ok) throw new Error(what); };
await runner.check('a few lines stand at their full height, from the top', () => {
  const p = lay(5, 0, 600);
  must(p.length === 5 && p[0].y === 0 && p.slice(1).every(x => x.tall === 22) && p.at(-1).y + 22 < 200, JSON.stringify(p));
});
await runner.check('three hundred, or three thousand, fill the height and no more, wherever the open one is', () => {
  for (const n of [60, 300, 3000]) for (const open of [0, 7, n >> 1, n - 1]) {
    const p = lay(n, open, 560), end = p.at(-1).y + p.at(-1).tall;
    must(p.length === n && end <= 560.5 && end > 555, `${n}, open ${open}: ends at ${end}`);
    must(p.every((x, i) => !i || x.y >= p[i - 1].y + p[i - 1].tall - .01), 'out of order');
    must([open - 1, open, open + 1].every(i => !p[i] || p[i].tall >= 22), 'the open one and those beside it can be read');
  }
});
await runner.check('a name, and what lies beneath a day, keep their room among three hundred', () => {
  const more = i => (i % 60 === 5 ? 19 : 0) + (i === 40 ? 200 : 0);
  let last = -1;
  for (let open = 0; open < 300; open++) {
    const p = lay(300, open, 720, undefined, more), end = p.at(-1).y + p.at(-1).tall;
    must(end <= 720.5 && [5, 40, 65].every(i => Math.abs(p[i].tall - p[i].line - more(i)) < .01), `open ${open}: ends at ${end}`);
    must(p[open].y + p[open].tall > last, 'line ' + open + ' stands above the one before'); last = p[open].y + p[open].tall;
  }
});
await runner.check('the open line goes down as you go down, so the pointer always has one under it', () => {
  let last = -1;
  for (let i = 0; i < 300; i++) { const p = lay(300, i, 560)[i], mid = p.y + p.tall / 2; must(mid > last, 'line ' + i + ' stands above the one before'); last = mid; }
});
await runner.check('only days on which the page changed are lines, and today’s page is not one of them', () => {
  const v = (id, sha256, sameAsCurrent = false) => ({ id, sha256, sameAsCurrent });
  const versions = [v(6, 'c', true), v(5, 'c', true), v(4, 'b'), v(3, 'b'), v(2, 'c', true), v(1, 'a')];
  must(changes({ versions, currentExists: true }).map(x => x.id).join() === '3,2,1', changes({ versions, currentExists: true }).map(x => x.id).join());
  must(changes({ versions: versions.map(x => ({ ...x, sameAsCurrent: false })), currentExists: false }).map(x => x.id).join() === '5,3,2,1', 'a page that was removed');
});
await runner.check('what stands above a day of the daybook in its file is not shown, and nothing else is lost', () => {
  const line = (type, text) => ({ type, text });
  const got = words([line('same', '---'), line('removed', 'title: a'), line('added', 'title: b'), line('same', '---'), line('same', 'Fog.'), line('added', '---'), line('same', 'Rain.')]);
  must(got.map(x => x.text).join('|') === 'Fog.|---|Rain.', got.map(x => x.text).join('|'));
  must(words([line('same', 'Fog.')]).length === 1, 'a page with nothing above it');
});
process.exit(runner.finish() ? 1 : 0);
