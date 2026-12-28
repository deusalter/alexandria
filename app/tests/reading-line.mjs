import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { readingLine } from '../server/reading/line.mjs';
import { restoreReading, sessions, trimReading } from '../server/reading/sessions.mjs';

const SEED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dev-archive', 'books');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-line-'));

try {
  await fs.cp(path.join(SEED, 'w-moby-dick'), path.join(root, 'books', 'w-moby-dick'), { recursive: true });
  await fs.cp(path.join(SEED, 'w-walden-and-on-the-duty-of-civil-disobedience'), path.join(root, 'books', 'w-walden-and-on-the-duty-of-civil-disobedience'), { recursive: true });

  const sessDir = path.join(root, 'reading', 'sessions');
  await fs.mkdir(sessDir, { recursive: true });
  const rowA = {
    id: 'sit-moby',
    book: 'w-moby-dick',
    chapter: 't-moby-dick-1',
    kind: 'read',
    start: '2026-12-26T20:00:00.000Z',
    end: '2026-12-26T21:30:00.000Z',
    from: 0,
    to: 800,
    words: 800,
    seconds: 5400,
    pages: 3.2,
    printed: false,
    paceWords: 800,
    paceSeconds: 5400,
    extra: 'preserved',
  };
  const rowB = {
    id: 'sit-walden',
    book: 'w-walden-and-on-the-duty-of-civil-disobedience',
    chapter: 't-walden-and-on-the-duty-of-civil-disobedience-1',
    kind: 'read',
    start: '2026-12-26T22:00:00.000Z',
    end: '2026-12-26T22:15:00.000Z',
    from: 0,
    to: 600,
    words: 600,
    seconds: 900,
    pages: 2.4,
    printed: false,
    paceWords: 600,
    paceSeconds: 900,
  };
  const rowMissing = {
    id: 'sit-gone',
    book: 'w-no-such-book',
    chapter: 't-no-such-book-1',
    kind: 'read',
    start: '2026-12-25T20:00:00.000Z',
    end: '2026-12-25T20:20:00.000Z',
    from: 0,
    to: 400,
    words: 400,
    seconds: 1200,
    pages: 1.6,
    printed: false,
    paceWords: 400,
    paceSeconds: 1200,
  };

  await fs.writeFile(
    path.join(sessDir, '2026-12.jsonl'),
    [rowMissing, rowA, rowB].map(r => JSON.stringify(r)).join('\n') + '\n',
  );

  // Exclude Walden via privacy/exclusions.json
  await fs.mkdir(path.join(root, 'privacy'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'privacy', 'exclusions.json'),
    JSON.stringify({
      version: 1,
      updated: '2026-12-26T12:00:00Z',
      items: [{ ref: 'w-walden-and-on-the-duty-of-civil-disobedience', kind: 'work', label: 'Walden' }],
      allow: [],
    }),
  );

  const loaded = await sessions(root);
  const { snippets, books } = await readingLine(root, loaded);

  assert.equal(snippets['sit-moby'].closed, false);
  assert.ok(snippets['sit-moby'].open.includes('Call me Ishmael'), 'opening words extracted');
  assert.equal(snippets['sit-moby'].open, 'Call me Ishmael.', 'cuts cleanly at natural sentence boundary');
  assert.ok(snippets['sit-moby'].close.length > 0, 'closing words extracted');
  assert.ok(!/\b(a|an|the|of|to|and|or)$/i.test(snippets['sit-moby'].close), 'does not break on dangling function word');
  assert.ok(snippets['sit-moby'].open.length <= 52 && snippets['sit-moby'].close.length <= 52, 'short snippets only');
  assert.equal(snippets['sit-moby'].block, 't-moby-dick-1:1', 'exact starting block');
  assert.ok(books['w-moby-dick'].remainingWords > 100000, 'remaining words calculated');
  console.log('PASS short whole-clause snippets, exact block anchor, and remaining words extracted locally');

  assert.equal(snippets['sit-walden'].closed, true, 'excluded book is closed');
  assert.equal(snippets['sit-walden'].open, undefined, 'no opening words for private book');
  assert.equal(snippets['sit-walden'].close, undefined, 'no closing words for private book');
  assert.equal(books['w-walden-and-on-the-duty-of-civil-disobedience'].closed, true);
  assert.equal(snippets['sit-gone'].missing, true, 'missing book flagged without words');
  console.log('PASS private/excluded and missing books leak no words');

  // Test trimReading and Step back restore
  await assert.rejects(trimReading(root, { id: 'sit-moby', seconds: 30 }), { statusCode: 400 });
  await assert.rejects(trimReading(root, { id: 'sit-moby', seconds: 5400 }), { statusCode: 400 });
  await assert.rejects(trimReading(root, { id: 'no-such-id', seconds: 300 }), { statusCode: 404 });

  const trimmed = await trimReading(root, { id: 'sit-moby', seconds: 900 });
  assert.ok(trimmed.trash);
  const afterTrim = (await sessions(root)).find(r => r.id === 'sit-moby');
  assert.equal(afterTrim.seconds, 900, 'trimmed to 15 min');
  assert.equal(afterTrim.paceSeconds, 0, 'manual trim clears measured pace');
  assert.equal(afterTrim.paceWords, 0);

  await restoreReading(root, trimmed.trash);
  const restoredRaw = await fs.readFile(path.join(sessDir, '2026-12.jsonl'), 'utf8');
  assert.ok(restoredRaw.includes('"extra":"preserved"'), 'extra fields preserved after Step back');
  const afterRestore = (await sessions(root)).find(r => r.id === 'sit-moby');
  assert.equal(afterRestore.seconds, 5400, 'original duration restored');
  assert.equal(afterRestore.paceSeconds, 5400, 'original measured pace restored');
  console.log('PASS trimReading and Step back restore original sitting verbatim');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log('Reading line: all passed');
