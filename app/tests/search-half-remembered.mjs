#!/usr/bin/env node
// A line you half remember: two or three of its words, in other forms and in another order, find the page it stands on first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { searchForgiving } from '../server/search.mjs';
import { loosely } from '../ui/js/match.js';
import { equal, ok } from './helpers/bare.mjs';
import { createRunner } from './ui-harness.mjs';

const { check, finish } = createRunner(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-half-'));
const plain = 'The boats lay on the shingle and nobody went near them that day, for the wind had gone round. ';
const book = (id, title, chapters) => {
  const at = path.join(dir, 'books', 'w-' + id); fs.mkdirSync(path.join(at, 'text'), { recursive: true });
  fs.writeFileSync(path.join(at, 'meta.json'), JSON.stringify({ id: 'w-' + id, title, author: 'Ada Wick', language: 'English', textIds: chapters.map((_, i) => `t-${id}-${i + 1}`), toc: [] }));
  chapters.forEach((paragraphs, i) => fs.writeFileSync(path.join(at, 'text', `00${i + 1}.json`), JSON.stringify({ id: `t-${id}-${i + 1}`, title: `Part ${i + 1}`, blocks: paragraphs.map((text, n) => ({ id: `t-${id}-${i + 1}:${n + 1}`, n: n + 1, kind: 'p', text })), footnotes: [] })));
};
const far = (...words) => words.map((w) => plain.repeat(3) + w).join(' ');
book('letters', 'On Letters', [
  [plain, 'I cannot help feeling that writing is unfortunately like a painting; for its creations have the attitude of life, and yet if you ask them a question they preserve a solemn silence.', plain],
  [plain, 'This gift of yours will breed forgetfulness in those who learn their letters.', plain],
  [plain, 'Midway along the road of our life I came to myself in a forest dark.', plain],
  [plain, 'It is a sin to let ambition near the lamp.', plain],
  [plain, 'A sinister ambition, and an ambition without end.', 'The sin was his.'],
]);
book('harbour', 'The Harbour', [
  [far('They would paint the hulls in silence.', 'He stays until the tide.', 'She went on writing.')],
  [plain, far('Letters came on Mondays.', 'He could not forget the lamp.', 'They learn slowly.', 'Gulls breed there.')],
  [far('It was halfway to noon.'), plain],
  ...Array.from({ length: 12 }, (_, i) => [plain, ['Life is long.', 'It was dark.', 'The forest is near.'].filter((_, k) => k !== i % 3).join(` ${plain}`)]),
]);
const first = async (words) => (await searchForgiving(dir, { q: words, typed: words, near: words, kind: 'passage' })).hits[0]?.blockId;

try {
  await check('the words that stand in one breath come before the same words scattered over a long page', async () => {
    equal(await first('writing is like painting it stays silent'), 't-letters-1:2');
  });
  await check('silent finds silence and absence finds absent', () => {
    const finds = (typed, text) => loosely(typed).some((w) => { w.rx.lastIndex = 0; return w.rx.test(text); });
    ok(finds('silent harbour', 'a solemn silence')); ok(finds('absence harbour', 'he was absent')); ok(!finds('silent harbour', 'silt and silage')); ok(finds('forget harbour', 'forgetfulness'));
  });
  await check('an answer whose last word has an ending of its own is not put behind the rest', async () => {
    equal(await first('learn letters breed forget'), 't-letters-2:2');
  });
  await check('a last word of three letters is not answered first by longer ones that begin with it', async () => {
    equal(await first('ambition is a sin'), 't-letters-4:2');
  });
  await check('three words of four are enough when the fourth, remembered otherwise, is the rarest', async () => {
    equal(await first('halfway through life in a dark forest'), 't-letters-3:2');
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(finish() ? 1 : 0);
