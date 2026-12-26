#!/usr/bin/env node
// Regression checks for English old elisions/spellings/compounds and irregular Latin forms (#32).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { lookup } from '../server/dictionary/english.mjs';
import { headwords } from '../server/dictionary/latin.mjs';
import { languageOf } from '../server/dictionary/lookup.mjs';
import { lookupYours, releaseYours } from '../server/dictionary/yours.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${String(err?.message || err).replace(/\s+/g, ' ').trim()}`);
  }
}

const answered = (word) => [...new Set(lookup(word).map((e) => `${e.form ? '>' : ''}${e.word.toLowerCase()}`))];

await check('archaic contractions and elisions resolve to their headwords', () => {
  for (const [word, want] of [
    ["thou'lt", ['>thou', '>will']],
    ["thou'rt", ['>thou', '>be']],
    ["thou'st", ['>thou', '>have']],
    ["thou'dst", ['>thou']],
    ["ye've", ['>ye', '>have']],
    ["ye'll", ['>ye', '>will']],
    ["walk'dst", ['>walk']],
    ["lov'dst", ['>love']],
    ["stopp'dst", ['>stop']],
    ["unborrow'd", ['>unborrowed']],
    ["lov'st", ['>love']],
    ["mad'st", ['>make']],
  ]) {
    const got = answered(word);
    for (const expected of want) {
      assert.ok(got.includes(expected), `${word}: expected ${expected} in ${JSON.stringify(got)}`);
    }
  }
  // Regression: existing 'st and 'd forms must not regress to silent-e homographs.
  for (const [word, want, not] of [
    ["can'st", '>can', '>cane'],
    ["had'st", '>have', '>hade'],
    ["sat'st", '>sit', '>sate'],
    ["sit'st", '>sit', '>site'],
    ["win'st", '>win', '>wine'],
    ["man'd", '>man', '>maned'],
  ]) {
    const got = answered(word);
    assert.equal(got[0], want, `${word}: expected ${want} first, got ${JSON.stringify(got)}`);
    assert.ok(!got.includes(not), `${word}: unexpected ${not} in ${JSON.stringify(got)}`);
  }
  assert.equal(answered("lov'd")[0], '>love');
  assert.deepEqual(lookup("thou'qq"), []);
});

await check('old English spellings resolve without inventing words', () => {
  for (const [word, expected] of [
    ['antient', '>ancient'],
    ['antiently', '>anciently'],
    ['antients', '>ancient'],
    ['compleat', '>complete'],
    ['compleatly', '>completely'],
    ['compleated', '>complete'],
    ['incompleat', '>incomplete'],
    ['cœlestial', '>celestial'],
    ['almanack', '>almanac'],
  ]) {
    const got = answered(word);
    assert.ok(got.includes(expected), `${word}: expected ${expected} in ${JSON.stringify(got)}`);
  }
  assert.ok(!answered('foes').includes('>fes'), `foes gave fes: ${JSON.stringify(answered('foes'))}`);
  assert.deepEqual(lookup('aræ'), []);
  assert.deepEqual(lookup('animæ'), []);
  assert.deepEqual(lookup('xyzzyq'), []);
});

await check('unlisted hyphenated compounds resolve by their parts only when every part is known', () => {
  const wf = answered('whale-fishers');
  assert.ok(wf.includes('>whale') && wf.includes('>fisher'), `whale-fishers: ${JSON.stringify(wf)}`);
  const wfp = answered("whale-fisher's");
  assert.ok(wfp.includes('>whale') && wfp.includes('>fisher'), `whale-fisher's: ${JSON.stringify(wfp)}`);
  // Inflected closed-up compounds resolve as themselves rather than splitting into parts.
  assert.deepEqual(answered('to-morrows'), ['>tomorrow']);
  assert.deepEqual(answered('by-gones'), ['>bygone']);
  // Known compounds still answer directly as themselves.
  assert.ok(answered('well-known').includes('well-known'));
  // A compound with an unknown part is never guessed.
  assert.deepEqual(lookup('whale-xyzzyq'), []);
  assert.deepEqual(lookup('foo--bar'), []);
});

await check('irregular Latin paradigms and compound pronouns reach their headwords', () => {
  for (const [form, head] of [
    ['uult', 'uolo'],
    ['uultis', 'uolo'],
    ['mauis', 'malo'],
    ['mauult', 'malo'],
    ['nonuult', 'nolo'],
    ['bobus', 'bos'],
    ['bubus', 'bos'],
    ['boum', 'bos'],
    ['pessimus', 'malus'],
    ['pessima', 'malus'],
    ['pessimum', 'malus'],
    ['specum', 'specus'],
    ['specui', 'specus'],
    ['specuum', 'specus'],
    ['specubus', 'specus'],
    ['quodam', 'quidam'],
    ['quendam', 'quidam'],
    ['quaedam', 'quidam'],
    ['quemque', 'quisque'],
    ['cuiusque', 'quisque'],
    ['eiusdem', 'idem'],
    ['eidem', 'idem'],
    ['eundem', 'idem'],
    ['eadem', 'idem'],
    ['di', 'deus'],
    ['dii', 'deus'],
    ['dis', 'deus'],
    ['diis', 'deus'],
  ]) {
    const heads = headwords(form);
    assert.equal(heads[0], head, `${form}: expected ${head} first, got ${JSON.stringify(heads)}`);
  }
});

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-dict-forms-'));
const archive = path.join(root, 'archive');
try {
  await ensureArchiveLayout(archive);
  const laDir = path.join(archive, 'dictionaries', 'la');
  await fs.mkdir(laDir, { recursive: true });
  await fs.writeFile(
    path.join(laDir, 'mini.tsv'),
    [
      'volo\tto wish, to will',
      'malo\tto prefer',
      'bos\tox, cow',
      'boa\tserpent',
      'malus\tbad, evil',
      'specus\tcave, cavern',
      'quidam\ta certain one',
      'quisque\teach, every',
      'idem\tthe same',
      'deus\tgod',
      'quoque\talso',
    ].join('\n') + '\n',
    'utf8'
  );

  await check('Latin lookups through your dictionary find the right headwords first', async () => {
    for (const [word, head] of [
      ['vult', 'volo'],
      ['mavis', 'malo'],
      ['bobus', 'bos'],
      ['boum', 'bos'],
      ['pessimus', 'malus'],
      ['specubus', 'specus'],
      ['quodam', 'quidam'],
      ['quemque', 'quisque'],
      ['eiusdem', 'idem'],
      ['di', 'deus'],
      ['dii', 'deus'],
      ['dis', 'deus'],
    ]) {
      const { entries } = await lookupYours(archive, ['la'], word, languageOf);
      assert.equal(entries[0]?.word, head, `${word}: got ${JSON.stringify(entries.map((e) => e.word))}`);
      assert.equal(entries[0]?.form, word);
    }
    // Direct headword "quoque" ("also") stays first ahead of "quisque".
    const { entries: quoque } = await lookupYours(archive, ['la'], 'quoque', languageOf);
    assert.equal(quoque[0]?.word, 'quoque');
    assert.equal(quoque[0]?.form, undefined);
  });
} finally {
  releaseYours();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
