import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { removeReading, restoreReading, sessions, trimReading } from '../server/reading/sessions.mjs';
import { resetAtomicFsHooks, setAtomicFsHooks } from '../server/fs-atomic.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-removal-'));
try {
  const dir = path.join(root, 'reading', 'sessions');
  await fs.mkdir(dir, { recursive: true });
  const file = month => path.join(dir, '2026-' + month + '.jsonl');
  const read = month => fs.readFile(file(month), 'utf8');
  const row = (id, month) => JSON.stringify({ id, book: 'w-ponds', chapter: 't-ponds-1', kind: 'read',
    start: '2026-' + month + '-11T01:00:00Z', end: '2026-' + month + '-11T01:01:00Z',
    from: 0, to: 180, words: 180, seconds: 60, pages: .72, paceWords: 180, paceSeconds: 60, extra: 'kept on disk' }) + '\n';
  const jan = row('one', '01') + 'not a record\n' + row('two', '01'), feb = row('three', '02');
  await fs.writeFile(file('01'), jan);
  await fs.writeFile(file('02'), feb);
  assert.ok(!(await sessions(root)).some(r => 'extra' in r));
  for (const body of [{}, { all: 1 }, { all: true, id: '' }, { id: 4 }]) await assert.rejects(removeReading(root, body));
  await assert.rejects(restoreReading(root, '../reading/sessions/2026-01.jsonl'));
  const single = await removeReading(root, { id: 'one' });
  assert.equal(await read('01'), 'not a record\n' + row('two', '01'));
  assert.equal(await read('02'), feb);
  await restoreReading(root, single.trash);
  assert.equal(await read('01'), jan);
  console.log('PASS remove one sitting, restore original line and preserve unknown fields and lines');

  const longRow = JSON.stringify({ id: 'away', book: 'w-ponds', chapter: 't-ponds-1', kind: 'read',
    start: '2026-02-12T20:00:00Z', end: '2026-02-12T21:00:00Z',
    from: 0, to: 3000, words: 3000, seconds: 3600, pages: 12, paceWords: 3000, paceSeconds: 3600, extra: 'kept' }) + '\n';
  await fs.appendFile(file('02'), longRow);
  const febBeforeTrim = await read('02');
  await assert.rejects(trimReading(root, { id: 'away', seconds: 30 }));
  await assert.rejects(trimReading(root, { id: 'away', seconds: 3600 }));
  const trimmed = await trimReading(root, { id: 'away', seconds: 900 });
  assert.equal(trimmed.row.seconds, 900);
  assert.equal(trimmed.row.paceSeconds, 900);
  assert.equal(trimmed.row.end, '2026-02-12T20:15:00.000Z');
  assert.ok((await read('02')).includes('"extra":"kept"'), 'preserves extra fields on trim');
  await restoreReading(root, trimmed.trash);
  await restoreReading(root, trimmed.trash);
  assert.equal(await read('02'), febBeforeTrim, 'Step back restores original untrimmed sitting');
  await fs.writeFile(file('02'), feb);
  console.log('PASS trim sitting, preserve unknown fields, and restore original with Step back');

  let writes = 0;
  setAtomicFsHooks({ writeAll: async (fh, buf) => {
    if (++writes === 3) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    await fh.writeFile(buf);
  } });
  const partial = await removeReading(root, { all: true });
  resetAtomicFsHooks();
  assert.equal(partial.incomplete, true);
  let restored = 0;
  setAtomicFsHooks({ writeAll: async (fh, buf) => { restored++; await fh.writeFile(buf); } });
  await restoreReading(root, partial.trash);
  resetAtomicFsHooks();
  assert.equal(restored, 1, 'leave the untouched month alone');
  assert.equal(await read('01'), jan);
  assert.equal(await read('02'), feb);
  console.log('PASS a full disk between months still allows Step back');

  const all = await removeReading(root, { all: true });
  assert.deepEqual(await sessions(root), []);
  await fs.appendFile(file('01'), row('new', '01'));
  await restoreReading(root, all.trash);
  await restoreReading(root, all.trash);
  assert.equal(await read('01'), jan + row('new', '01'));
  assert.equal(await read('02'), feb);
  console.log('PASS repeated Step back keeps subsequent reading and adds no duplicates');
  const saved = path.join(root, '.trash', all.trash);
  for (const raw of ['', '{', 'null', '{"month":"unknown"}', '\ufffd']) {
    await fs.writeFile(saved, raw);
    await assert.rejects(restoreReading(root, all.trash), { statusCode: 409, message: 'This reading cannot be restored.' });
  }
  await fs.unlink(saved);
  await assert.rejects(restoreReading(root, all.trash), { statusCode: 404 });
  assert.equal(await read('01'), jan + row('new', '01'));
  console.log('PASS plain errors for missing or damaged trash');
} finally {
  resetAtomicFsHooks();
  await fs.rm(root, { recursive: true, force: true });
}
console.log('Reading trash: all passed');
