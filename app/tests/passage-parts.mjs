// One note belongs to all the paragraphs it covers, whichever one is chosen first.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createAnnotation } from '../server/writes.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { buildArchivePromptContext } from '../server/vocab/archive-index.mjs';
import { checkRefsPrivacy } from '../server/connections/judge.mjs';
import { filterPriorTurnsForPrivacy } from '../server/agents/threads.mjs';
import { chaptersIn, placeMarks } from '../server/import/place-marks.mjs';
import { id, workId, prepare, ending } from './looks/note-passage.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-parts-'));
const parts = ending.map((words, i) => ({ block: id + ':' + (9 + i), start: 0, end: words.length }));
const note = 'Quayside observations from the summer of the great flood.';
try {
  for (const { block } of parts) for (const before of [true, false]) {
    const dir = path.join(root, block.split(':')[1] + String(before));
    await ensureArchiveLayout(dir);
    prepare(dir, true);
    const mcp = createMcpDispatcher({ archiveDir: dir });
    const call = async (name, args) => (await mcp.handleMessage({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
    })).result.content.map(c => c.text).join('\n');
    const find = () => call('search_archive', { query: 'Quayside', kind: 'note' });
    if (before) await setExclusion(dir, block, true);
    await find();
    const { annotation: a } = await createAnnotation(dir, {
      textId: id, workId, ...parts[0], further: parts.slice(1), quote: ending.join('\n\n'), kind: 'note', note,
    });
    const check = async wanted => {
      const ref = { ref: a.id };
      for (const [what, text] of [
        ['read', await call('read_passage', ref)], ['list', await call('list_notes', {})],
        ['find', await find()], ['context', await buildArchivePromptContext(dir)],
      ]) {
        assert.equal(text.includes('Quayside'), wanted, what + ' ' + block + ' ' + before + ' ' + text.slice(0, 300));
        if (!wanted && what !== 'context') for (const p of ending) assert.ok(!text.includes(p));
      }
      assert.equal((await checkRefsPrivacy(dir, [ref])).allowed, wanted);
      const turns = [{ id: 'one', by: 'you', text: note }, { id: 'two', by: 'you', text: 'Go on.', anchor: ref }];
      assert.deepEqual((await filterPriorTurnsForPrivacy(dir, null, turns)).allowed.map(t => t.id), wanted ? ['one', 'two'] : []);
    };
    await check(!before);
    await setExclusion(dir, block, !before);
    await check(before);
  }
  const dir = path.join(root, 'figures');
  await ensureArchiveLayout(dir);
  prepare(dir, true);
  for (const [n, quote] of [[7, 'Tuesday\tFour feet\nFriday\tSeven feet'], [8, 'The old landing']]) {
    await createAnnotation(dir, { textId: id, workId, block: id + ':' + n, quote, note });
  }
  const texts = await chaptersIn(path.join(dir, 'books', workId, 'text'));
  assert.deepEqual(await placeMarks(dir, workId, texts, { before: texts }), { moved: 0, waiting: 0 });
  console.log('PASS: a note over several paragraphs, a table and a picture caption');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
