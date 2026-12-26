// Two versions of one page: where they part, and one page made of both, without losing a letter.
import assert from 'node:assert/strict';
import { computeLineDiff } from '../server/line-diff.mjs';
import { cutting } from '../ui/js/cut.js';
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
  const SAID = 'Nobody asked.|The lamp was out.|She counted ninety steps!|“Who is there?”|It came at noon.|No.|He laughed, and went.|Sand as far as the post.|潮が満ちる。|She said she couldn’t.|The hat was Hale’s.|Mr. Hale left at noon.|Mr. Voss arrived.|I saw Dr. Hale.|I saw Dr. Voss.|See https://y.example/watch?v=abc now.|See https://y.example/watch?v=xyz now.|It is in Sect. 4 of [the book](b.md?a=1).|It is in Sect. 5 of [the book](b.md?a=2).|The rope froze… and held.|Seven gannets.|Why?'.split('|'), times = (t) => { const n = new Map(); for (const s of SAID) n.set(s, t.split(s).length - 1); return n; };
  const para = () => (rnd(9) ? '' : one(['- ', '# ', '> '])) + Array.from({ length: 1 + rnd(3) }, () => one(SAID)).map((s) => (rnd(6) ? s : '**' + s + '**')).join(' ').replaceAll('** **', () => (rnd(2) ? ' ' : '** **')), page = () => Array.from({ length: rnd(9) }, () => (rnd(8) ? para() : ''));
  const edited = (a) => { const b = [...a]; for (let k = rnd(5); k--;) { const i = rnd(b.length + 1), [x] = rnd(2) ? b.splice(i, 1) : [para()]; if (x !== undefined && rnd(3)) b.splice(rnd(b.length + 1), 0, x); } return rnd(6) ? b : page(); };
  const text = (p) => p.join(rnd(12) ? '\n\n' : '\n') + (rnd(2) ? '\n' : '');
  for (let n = 0; n < 4000; n++) {
    const p = page(), a = text(p), b = text(edited(p)), parts = forks(computeLineDiff(a, b, { maxLcsLines: rnd(10) ? 1500 : 3 })), at = parts.filter(x => !('same' in x));
    const picks = at.map(() => [{ mine: true }, { theirs: true }, { mine: true, theirs: true }, undefined][rnd(4)]), out = together(parts, picks), [ina, inb, there] = [a, b, out].map(times), where = JSON.stringify({ a, b, picks, out });
    for (const s of SAID) { assert.ok(there.get(s) >= Math.min(ina.get(s), inb.get(s)), `${s} is lost: ${where}`); assert.ok(there.get(s) <= ina.get(s) + inb.get(s), `${s} is there too often: ${where}`); }
    assert.ok(!/[\p{L}\p{N}]/u.test(SAID.reduce((t, s) => t.replaceAll(s, ''), out)), 'a piece of a sentence is there: ' + where);
    for (const line of out.split('\n')) assert.equal((line.split('**').length - 1) % 2, 0, 'bold that nothing closes: ' + where);
    at.forEach((x, i) => { for (const side of ['mine', 'theirs']) if (x[side] && (!picks[i] || picks[i][side])) assert.ok(out.includes(x[side]), 'what you took is not as it was: ' + where); });
    assert.equal(together(parts, all(parts, 'mine')), a); assert.equal(together(parts, all(parts, 'theirs')), b);
  }
});
check('no piece of a sentence that you turned down is put into the page', () => {
  const put = (a, b, ...picks) => together(forks(computeLineDiff(a.join('\n\n'), b.join('\n\n'))), picks.map(p => ({ [p]: true })));
  for (const [mine, theirs] of [['Mr. Hale left at noon.', 'Mr. Voss arrived.'], ['I saw Dr. Hale.', 'I saw Dr. Voss.'], ['Geoffroy St. Hilaire left.', 'Geoffroy St. Croix came.'], ['H. C. Hale left.', 'H. C. Voss came.'], ['**Sgt.** Hale left.', '**Sgt.** Voss came.'],
    ['See Sect. 4 of it.', 'See Sect. 5 of it.'], ['It is in No. 4 now.', 'It is in No. 5 now.'], ['Er kam am 3. Mai.', 'Er kam am 3. Juni.'], ['https://y.example/watch?v=abc', 'https://y.example/watch?v=xyz'], ['See [What? Who?](a.md) for it.', 'See [What? Where?](b.md) for it.'], ['Insp. Hale left.', 'Insp. Voss came.'], ['Er lebte im 19. Jahrhundert in Wien.', 'Er lebte im 19. Jahrhundert in Berlin.'], ['It says `Go. Stay.` there.', 'It says `Go. Leave.` there.']])
    assert.equal(put(['The boat came in.', mine, 'It was cold.', 'Nobody spoke.'], ['The boat came in.', 'It was cold.', theirs, 'Nobody spoke.'], 'theirs', 'mine'), 'The boat came in.\n\nIt was cold.\n\nNobody spoke.', mine);
});
check('a sentence stays also after one that ends in a letter or a short word', () => {
  for (const end of ['She said she couldn’t.', "She said she couldn't.", 'The hat was Hale’s.', 'It was I.', 'We took Plan B.', 'We watched TV.', 'He came at 5 p.m.', 'It is 5 km.', 'She was 19.', 'She lives in Baker St.'])
    assert.equal(together(forks(computeLineDiff(`${end} Nobody asked.\n\nMid.\n\nIt left.`, `${end}\n\nMid.\n\nIt left. Nobody asked.`)), [{ theirs: true }, { mine: true }]), `${end}\n\nNobody asked.\n\nMid.\n\nIt left.`, end);
  const t = performance.now(); for (const one of ['[', '`', '**a ', '$a']) cutting([one.repeat(20000)])(one.repeat(20000)); assert.ok(performance.now() - t < 20000, 'a strange line takes too long');
});
check('a sentence that stays is as bold as it was', () => {
  const put = (a, b) => together(forks(computeLineDiff(a, b)), [{ theirs: true }, { mine: true }]);
  assert.equal(put('**Nobody asked.** Then rain.\n\nMid.\n\nIt left.', 'Then rain.\n\nMid.\n\nIt left. **Nobody asked.**'), 'Then rain.\n\n**Nobody asked.**\n\nMid.\n\nIt left.');
  assert.equal(put('**Nobody asked. It rained.** Then sun.\n\nMid.\n\nIt left.', 'Then sun.\n\nMid.\n\nIt left. **Nobody asked. It snowed.**'), 'Then sun.\n\n**Nobody asked.**\n\nMid.\n\nIt left.');
  assert.equal(put('_It ~~never~~ rained. Nobody asked._ Then sun.\n\nMid.\n\nIt left.', 'Then sun.\n\nMid.\n\nIt left. *Nobody asked.*'), 'Then sun.\n\n_Nobody asked._\n\nMid.\n\nIt left.');
  assert.deepEqual(cutting([])('No. 2 * 3 is six. Snake_case_name is a word. It cost $500. He paid.').all.map(s => s.key), ['No. 2 * 3 is six.', 'Snake_case_name is a word.', 'It cost $500.', 'He paid.']);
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
