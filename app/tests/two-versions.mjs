// Two versions of one page: where they part, and one page made of both, without losing a letter.
import assert from 'node:assert/strict';
import { computeLineDiff } from '../server/sync/names.mjs';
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
