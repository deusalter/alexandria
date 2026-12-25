#!/usr/bin/env node
// The model that reads what a passage says (server/sentences.mjs): its sums, its file, and the process it reads in. With
// a small invented model, offline. When the real file is here too, three passages are set beside what its makers' own
// program says of them.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PARTS, SENTENCE_MODEL_ID, openSentences, packSentenceModel, readSentenceModel, sentenceModelPath } from '../server/sentences.mjs';
import { SENTENCE_SPEC, prepareSentenceModel } from '../server/sentences-fetch.mjs';

const REAL = [
  ["I let her know that I expected as much money with their daughter as would pay off my remaining debt for the printing-house, which I believe was not then above a hundred pounds.", '-29 107 27 11 -17 -99 6 17 -62 27 84 5 70 -79 -72 29 74 -71 -57 25 0 -22 43 17 126 88 -73 13 -41 2 28 15 52 -32 41 22 42 -25 22 -74 27 23 69 -7 -58 4 -11 -10 10 21 -13 -41 -65 -51 -44 56 94 -4 -9 -25 -39 23 -98 10 36 -15 38 21 -38 -20 49 21 -3 21 15 48 68 49 -1 5 -97 9 56 4 -44 13 21 -24 80 24 63 -78 16 65 -79 -12 -74 -54 7 10 10 103 58 -38 25 -50 70 -17 -36 -92 -6 10 65 14 -23 -25 65 23 22 -112 29 93 -74 -23 -75 -80 -28 0 -35 37 38 22 97 68 -10 71 -16 55 42 -19 39 -62 -106 61 -83 56 35 135 31 23 40 0 14 -8 -17 8 32 1 30 36 129 -108 -90 -3 18 -54 -23 58 -5 -52 97 -6 -93 -20 56 -4 -14 36 -67 -69 -51 127 -60 -12 47 -45 5 -76 10 -47 -8 -8 -82 15 27 15 -35 -10 -42 27 -7 -42 -55 48 -26 -42 77 -59 71 -6 14 89 60 61 5 -58 -17 75 -32 1 26 -58 41 0 29 -15 -54 -10 25 -48 -66 36 35 31 10 -20 -43 25 -53 -77 43 -84 92 -129 -16 28 58 140 78 -17 43 12 -43 -14 -29 -55 40 96 60 -5 -23 40 -19 0 14 -31 -21 26 35 -77 43 -59 90 48 -37 -29 42 59 -53 30 124 25 60 -10 -90 -6 -56 -24 -37 -5 -2 -50 9 24 -90 10 55 -24 42 21 -26 -27 41 -1 28 24 92 -65 28 -42 -31 -93 1 23 64 -17 102 -34 0 0 -14 29 25 -33 18 -12 112 35 -78 -31 45 -27 -42 -22 23 -70 47 -99 -28 46 -19 57 -10 -13 -64 -84 72 78 7 -51 -21 -20 -69 32 -77 -63 41 -33 6 21 -32 -2 -59 -6 127 -5 -78 -29 57 -82 13 23 -35 54 -17 -60 -16 1 -30 88 12 -97 -79 -16'],
  ["Cash closes an account; a thing you grew keeps it open, and open is what she wanted.", '-34 18 18 20 -25 -43 84 -35 34 55 84 15 -80 -80 57 73 -33 -67 -46 74 22 -19 57 -33 7 38 -27 -20 -14 24 53 54 -16 -33 41 84 0 69 35 -6 -84 -59 -9 -18 -67 21 44 55 -53 -24 -10 -33 -64 2 -2 34 120 -5 -4 6 -18 57 -43 -2 -18 -20 -56 -29 4 -80 41 23 -80 77 -33 50 62 -23 45 53 -86 22 -8 -9 -35 33 14 -139 61 -48 -9 -1 47 21 25 -100 -28 33 54 4 72 124 22 0 73 -5 28 -27 16 -38 -33 -42 40 15 -3 109 -94 17 18 -20 -6 70 -68 -51 -65 -49 27 0 -78 -35 -37 65 65 59 -12 22 -70 101 70 -7 -55 13 91 31 -46 47 68 64 24 27 30 11 27 -41 55 18 -21 0 -26 -37 97 -54 11 35 27 -67 -5 -66 -19 -3 55 17 -107 9 54 -14 -41 45 15 -41 -6 99 -95 -50 43 -41 -34 -76 29 -45 -53 14 -126 -3 160 2 -9 48 -32 76 -35 35 -70 69 -12 39 55 -37 107 -54 3 90 -59 -2 -43 -40 -26 10 -31 6 -1 30 -22 0 -33 -62 -38 8 19 7 -17 -35 19 -11 -29 -42 80 70 65 -69 41 18 1 -15 -96 18 52 42 21 38 -63 -46 -37 0 32 -109 -46 25 3 -106 -16 -97 5 18 -48 -21 66 44 29 -28 52 27 71 -14 -16 -65 114 44 -81 55 136 -38 74 -69 -2 -10 -54 62 -54 -29 32 -45 -67 20 25 29 59 -1 -47 73 -41 -105 3 -44 -8 -70 53 -18 49 -59 -54 -103 -30 21 32 -65 -54 -24 -111 0 -12 -1 86 -13 62 -26 58 4 35 50 -10 136 -78 -8 -63 -46 70 -52 29 48 24 -15 23 -3 -120 -30 79 139 52 16 72 10 53 -1 -77 28 5 8 -61 59 -3 -44 -26 12 -73 -8 -63 -34 -10 -10 -26 -15 6 -34 48 -91 35 20 -6 -28 -51 -23 3 -6'],
  ["We can know, for example, that the earth and moon and sun are in one straight line during an eclipse, though we cannot know what a physical straight line is in itself, as we know the look of a straight line in our visual space.", '-12 -42 2 10 -17 -7 -38 -77 107 -28 19 -26 -50 -40 -40 -66 -98 85 -9 14 37 -66 -83 11 16 115 60 7 -45 -53 -18 17 -31 63 22 -43 63 -20 40 -21 -8 -7 -28 -6 42 33 1 -34 -19 29 -1 -25 -66 -31 15 56 9 39 32 77 69 -54 -49 11 -51 8 -67 6 3 -47 -49 54 22 -100 16 5 37 37 -23 -34 -5 -41 -27 114 59 29 -44 54 9 30 19 -97 -75 -43 21 -22 54 -43 30 19 30 31 5 60 43 9 53 -70 32 -13 -14 -80 72 -23 23 -58 13 16 -9 -26 -69 -35 63 75 101 17 99 0 27 9 113 34 -12 81 -94 60 63 40 21 -84 84 93 31 103 8 5 -68 44 -94 -74 -10 -159 5 40 35 39 -60 -5 -44 13 26 81 -100 24 -46 31 -42 -50 11 41 -6 5 31 14 11 37 -76 84 -19 23 -9 -88 90 117 -8 37 -55 28 -47 37 -36 -35 -33 107 -111 24 35 13 -78 -46 -35 -21 -17 0 -21 38 110 73 -50 -72 58 -100 -40 3 35 1 -36 -50 -5 59 -10 32 -20 0 -71 10 -42 -21 -9 11 -67 31 -20 48 24 51 -123 6 -12 31 -34 45 57 28 -9 -32 12 9 -33 30 63 -58 -55 44 14 -99 -24 -62 13 -22 -12 19 -45 39 -80 117 14 -60 -30 -27 18 130 -5 55 -88 55 -15 21 38 -30 -79 11 -9 20 -12 -71 -30 57 71 -23 -42 -4 -15 25 -4 -34 -124 -9 60 3 26 -57 -18 21 25 -13 61 9 -26 29 -75 -7 93 -28 -42 43 -80 -36 -46 0 -53 -21 170 -46 16 34 40 42 -81 -53 -31 138 -101 55 32 12 -16 -7 -2 86 66 -14 -8 8 14 -19 -13 93 -84 25 34 -34 47 -49 -2 5 -15 38 1 -43 -51 -16 52 10 10 80 112 -93 -109 -30 -42 37 57 -84 -65 -21 11 -36 -1 15 11 40 -19 -38'],
];
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS: ' + name); } catch (e) { failed += 1; console.log(`FAIL: ${name} — ${e?.stack || e}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-sentences-')), file = path.join(dir, 'small.alxsen');
let seed = 7;
const some = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.2; };
const vocab = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]', 'the', 'lake', 'lay', 'still', 'nobody', 'came', '.'];
while (vocab.length < 110) vocab.push(`w${vocab.length}`);
const bytes = packSentenceModel({ meta: { id: SENTENCE_MODEL_ID, specialTokenIds: [0] }, vocab, tensor: (name) => {
  const p = PARTS.find(([n]) => n === name), n = p ? p[1] * (p[2] || 1) : vocab.length * 384;
  return Float32Array.from({ length: n }, () => (name.endsWith('LayerNorm.weight') ? 1 : some()));
} });
fs.writeFileSync(file, bytes);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex'), model = readSentenceModel(bytes), like = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

await check('the quick loop adds up what the plain sum does', () => {
  const { times } = model.loop, all = new Float32Array(model.loop.memory.buffer), rows = 3, k = 5, out = 64, x = 16, w = x + rows * k, b = w + out * k, dst = b + out, was = all.slice(0, dst + rows * out);
  for (let i = x; i < dst; i += 1) all[i] = some();
  times(dst * 4, x * 4, w * 4, b * 4, rows, k, out >> 5);
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < out; c += 1) {
    let s = all[b + c];
    for (let i = 0; i < k; i += 1) s += all[x + r * k + i] * all[w + ((c >> 5) * k + i) * 32 + (c & 31)];
    assert.ok(Math.abs(s - all[dst + r * out + c]) < 1e-5, `row ${r}, column ${c}`);
  }
  all.set(was, 0);
});

await check('a passage becomes 384 numbers of length 1, the same each time, and a long one too', () => {
  const v = model.encode('The lake lay still. Nobody came.');
  assert.equal(v.length, 384); assert.ok(Math.abs(like(v, v) - 1) < 1e-4); assert.deepEqual(model.encode('The lake lay still. Nobody came.'), v);
  assert.ok(like(v, model.encode('the lake lay still')) < 0.99999); assert.ok(model.encode('the lake '.repeat(500)).every(Number.isFinite)); assert.ok(model.encode('').every(Number.isFinite));
});

await check('a file that is not whole, or not such a file, is said to be so', () => {
  assert.throws(() => readSentenceModel(Buffer.from('something else entirely'))); assert.throws(() => readSentenceModel(Buffer.concat([bytes, Buffer.from('x')])));
});

await check('another process reads, with the same numbers, and ends when it is closed', async () => {
  const reader = await openSentences(dir, { file, sha256 }); assert.ok(reader);
  assert.deepEqual([...await reader.encode('nobody came')], [...model.encode('nobody came')]);
  const half = reader.encode('the lake lay still'); reader.close(); assert.ok([null, 384].includes((await half)?.length ?? null)); assert.equal(await reader.encode('the lake'), null);
});

await check('without the file, or with another than the one we ship, there is no reader', async () => {
  assert.equal(await openSentences(dir, { file: null }), null); assert.equal(await openSentences(dir, { file: path.join(dir, 'none.alxsen') }), null); assert.equal(await openSentences(dir, { file }), null);
});

await check('it is not fetched twice, and not kept when it is not the one expected', async () => {
  const outPath = path.join(dir, 'models', 'x.alxsen'), never = () => { throw new Error('fetched'); };
  fs.mkdirSync(path.dirname(outPath)); fs.copyFileSync(file, outPath);
  assert.equal((await prepareSentenceModel({ outPath, spec: { ...SENTENCE_SPEC, expectedSha256: sha256 }, fetchImpl: never })).reused, true);
  await assert.rejects(prepareSentenceModel({ outPath: path.join(dir, 'models', 'y.alxsen'), fetchImpl: async () => new Response('something else') }), /Checksum/); assert.ok(!fs.existsSync(path.join(dir, 'models', 'y.alxsen')));
});

const real = sentenceModelPath(null);
if (!real) console.log('SKIP the real one: its file is not here');
if (real) await check('the real one says what its makers’ program says', async () => {
  const reader = await openSentences(null); assert.ok(reader, 'it is not the one we ship');
  for (const [text, said] of REAL) { const n = like(await reader.encode(text), said.split(' ').map((x) => x / 1000)); assert.ok(n > 0.995, `${n}: ${text}`); }
  reader.close();
});
fs.rmSync(dir, { recursive: true, force: true });
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
