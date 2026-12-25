// Two versions of one page: where they part, and one page made of both, without losing a letter.
import assert from 'node:assert/strict';
import { computeLineDiff } from '../server/line-diff.mjs';
import { apartIn, forks, together } from '../ui/js/two.js';

let failed = 0;
const check = (name, fn) => { try { fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ' — ' + e.message); } };
const all = (parts, name) => parts.filter(x => !('same' in x)).map(() => ({ [name]: true }));
const A = '# Bar\n\nNine feet.\n\nThe pilot laughed.\n\nEnd.', B = '# Bar\n\nSeven feet.\n\nThe pilot laughed.\n\nEnd.\n\nBox 14.';

check('all of one side is that side, to the letter', () => {
  for (const [a, b] of [[A, B], [B, A], ['', 'x'], ['x', ''], ['\n\na\n', 'a'], ['a\n\n\nb', 'a\nb'], ['  a', 'a  '], [A, A], ['', '']]) {
    const parts = forks(computeLineDiff(a, b));
    assert.equal(together(parts, all(parts, 'mine')), a);
    assert.equal(together(parts, all(parts, 'theirs')), b);
  }
});
check('they part only where they differ', () => {
  const parts = forks(computeLineDiff(A, B)), at = parts.filter(x => !('same' in x));
  assert.equal(at.length, 2);
  assert.deepEqual(at[0], { mine: 'Nine feet.', theirs: 'Seven feet.' });
  assert.equal(at[1].mine, null);
});
check('a sentence that both have is not said to differ for the sake of the empty lines around it', () => {
  const parts = forks(computeLineDiff('Midnight.\n\nNobody asked.\n\nThe lamp was out.\n', 'Dawn.\n\nShe counted ninety steps.\n\nNobody asked.\n'));
  assert.deepEqual(parts.filter(x => /asked/.test(x.mine) || /asked/.test(x.theirs)), []);
  assert.equal(together(parts, [{ mine: true }, { theirs: true }, { mine: true }]), 'Midnight.\n\nShe counted ninety steps.\n\nNobody asked.\n\nThe lamp was out.\n');
  const long = Array.from({ length: 600 }, (_, i) => `Line ${i}.`), cut = long.filter((_, i) => i !== 300); cut[0] = 'Another first.'; cut[598] = 'Another last.';
  assert.equal(forks(computeLineDiff(cut.join('\n\n'), long.join('\n\n'))).filter(x => !('same' in x)).length, 3, 'a long chapter is gone through too');
});
check('one that both have in another place stays, whichever passages you take', () => {
  const put = (a, b, ...picks) => together(forks(computeLineDiff(a, b)), picks.map(p => ({ [p]: true })));
  assert.equal(put('The boat came. Nobody asked.\n\nIt left.', 'A boat came.\n\nIt left. Nobody asked.', 'theirs', 'mine'), 'A boat came.\n\nNobody asked.\n\nIt left.');
  assert.equal(put('- rope\n- tar\n\nEnd.', '- tar\n- oakum\n\nEnd. Rope.', 'mine', 'mine', 'mine'), '- rope\n- tar\n\nEnd.');
  assert.equal(put('One.\n\nTwo.\n\nThree.', 'Two.\n\nThree.\n\nOne.', 'theirs', 'mine'), 'One.\n\nTwo.\n\nThree.');
});
check('whatever two versions are put together, no sentence that both have is lost', () => {
  let seed = 7; const rnd = n => (seed = (seed * 48271) % 2147483647) % n, one = list => list[rnd(list.length)];
  const SAID = 'Nobody asked.|The lamp was out.|She counted ninety steps!|“Who is there?”|It came at noon.|No.|He laughed, and went.|Sand as far as the post.|潮が満ちる。|The rope froze… and held.|Seven gannets.|Why?'.split('|'), times = (t) => { const n = new Map(); for (const s of SAID) n.set(s, t.split(s).length - 1); return n; };
  const para = () => (rnd(9) ? '' : one(['- ', '# ', '> '])) + Array.from({ length: 1 + rnd(3) }, () => one(SAID)).join(' '), page = () => Array.from({ length: rnd(9) }, () => (rnd(8) ? para() : ''));
  const edited = (a) => { const b = [...a]; for (let k = rnd(5); k--;) { const i = rnd(b.length + 1), [x] = rnd(2) ? b.splice(i, 1) : [para()]; if (x !== undefined && rnd(3)) b.splice(rnd(b.length + 1), 0, x); } return rnd(6) ? b : page(); };
  const text = (p) => p.join(rnd(12) ? '\n\n' : '\n') + (rnd(2) ? '\n' : '');
  for (let n = 0; n < 4000; n++) {
    const p = page(), a = text(p), b = text(edited(p)), parts = forks(computeLineDiff(a, b, { maxLcsLines: rnd(10) ? 1500 : 3 })), at = parts.filter(x => !('same' in x));
    const picks = at.map(() => [{ mine: true }, { theirs: true }, { mine: true, theirs: true }, undefined][rnd(4)]), out = together(parts, picks), [ina, inb, there] = [a, b, out].map(times), where = JSON.stringify({ a, b, picks, out });
    for (const s of SAID) { assert.ok(there.get(s) >= Math.min(ina.get(s), inb.get(s)), `${s} is lost: ${where}`); assert.ok(there.get(s) <= ina.get(s) + inb.get(s), `${s} is there too often: ${where}`); }
    at.forEach((x, i) => { for (const side of ['mine', 'theirs']) if (x[side] && (!picks[i] || picks[i][side])) assert.ok(out.includes(x[side]), 'what you took is not as it was: ' + where); });
    assert.equal(together(parts, all(parts, 'mine')), a); assert.equal(together(parts, all(parts, 'theirs')), b);
  }
});
check('what you did not choose between is kept twice', () => {
  const one = together(forks(computeLineDiff(A, B)));
  assert.ok(one.includes('Nine feet.\n\nSeven feet.') && one.endsWith('Box 14.'), one);
  assert.equal(together(forks(computeLineDiff('- a\n- b', '- a\n- c'))), '- a\n- b\n- c');
});
check('the words that differ are marked, and all of them are there', () => {
  const [a, b] = ['had seven. Nobody could say when the other two had gone.', 'had seven and a half. Nobody could say in which gale.'];
  for (const [x, y] of [[a, b], [b, a]]) assert.equal(apartIn(x, y).map(p => p[0]).join(''), x);
  assert.deepEqual(apartIn('had seven.', 'had seven and a half.'), [['had seven.', false]]);
  assert.deepEqual(apartIn('had seven and a half.', 'had seven.'), [['had seven ', false], ['and a half', true], ['.', false]]);
  assert.deepEqual(apartIn('潮が満ちる', null), [['潮が満ちる', true]]);
  const long = 'word '.repeat(5000); assert.deepEqual(apartIn(long, 'x'), [[long, true]]);
});
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
