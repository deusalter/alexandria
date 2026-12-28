// A question keeps its paragraphs, also on a second reading and in an older archive.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { ArchiveIndex } from '../server/index-db.mjs';
import { previewOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { filterPriorTurnsForPrivacy, previewConversationOutbound, saveThreadRecord } from '../server/agents/threads.mjs';
import { gatherContext } from '../server/agents/knows.mjs';
import { buildConversationPrompt } from '../server/agents/prompt.mjs';
import { passageBlocks } from '../server/passage-blocks.mjs';

const work = 'w-bell', one = 't-bell-1', two = 't-bell-2', rang = 'The bell rang.';
const first = one + ':1', second = one + ':2', last = one + ':11', next = two + ':1';
const table = { kind: 'table', caption: 'The low water mark', rows: [['Monday', 'Three feet'], ['Tuesday', 'Four feet'], ['Friday', 'Seven feet']] };
const chapter = (id, rows) => rows.map((row, i) => ({ id: id + ':' + (i + 1), n: i + 1, ...(typeof row === 'string' ? { kind: 'p', text: row } : row) }));
const blocks = chapter(one, [
  rang + ' ' + rang, rang, 'alpha beta alpha', 'beta alpha', 'beta',
  '"The ship\'s log, 1900-1910," he read.', table, { kind: 'image', caption: 'The old landing' },
  'A late arrival.', 'All was quiet again.', 'The ferryman looked up.',
]);
const more = chapter(two, ['It was Sunday morning.', 'He went back to sleep.']);
const three = 't-bell-3', dawn = chapter(three, ['The first boat had come.', 'No one stepped ashore.']);
const foot = { id: one + ':fn1', mark: '1', block: one + ':6', paragraphs: ['A sailor\'s account of the storm.'] };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-bell-'));
const write = (file, value) => fs.writeFile(path.join(dir, file), JSON.stringify(value));
const saw = (ref, quote, blockRefs) => ({ ref, textId: one, block: ref, quote, ...(blockRefs && { blockRefs }) });
const across = saw(last, 'looked up.\n\nIt was Sunday', [last, next]);
const preview = async anchor => (await previewOutbound(dir, { anchor })).allowed;
try {
  await ensureArchiveLayout(dir);
  await fs.mkdir(path.join(dir, 'books', work, 'text'), { recursive: true });
  await write('books/w-bell/meta.json', { id: work, title: 'The bell', textIds: [one, two, three] });
  await write('books/w-bell/text/001.json', { id: one, workId: work, n: 1, title: 'At night', blocks, footnotes: [foot] });
  await write('books/w-bell/text/002.json', { id: two, workId: work, n: 2, title: 'By day', blocks: more, footnotes: [] });
  await write('books/w-bell/text/003.json', { id: three, workId: work, n: 3, title: 'The ferry', blocks: dawn, footnotes: [] });
  const threadId = 's-12';
  await saveThreadRecord(dir, { id: threadId, surface: 'reader', prompt: 'What day?', anchor: across, turns: [] });
  await saveThreadRecord(dir, { id: 's-13', surface: 'reader', prompt: 'When?', anchor: saw(last, across.quote), turns: [] });
  await write('notes/w-bell.jsonl', { id: 'a-1', workId: work, textId: one, target: first, start: 0, end: 1, quote: rang + '\n\n' + rang, further: [{ block: second, start: 0, end: rang.length }] });
  const index = new ArchiveIndex(dir).open();
  try {
    await index.sync({ force: true });
    index.db.exec("UPDATE annotations SET data_json = json_remove(data_json, '$.unplacedBlocks'); UPDATE summons SET data_json = json_remove(data_json, '$.anchor.blockRefs')");
    index.setMeta('schema_version', '11');
  } finally { index.close(); }
  const archive = await loadArchive(dir);
  assert.deepEqual(archive.annotations[0].unplacedBlocks, [second]);
  assert.deepEqual(archive.summons.find(s => s.id === threadId).anchor.blockRefs, [last, next]);
  // Ask over three paragraphs sends three, also when the passage crosses chapters.
  for (const chosen of [blocks.slice(-3), [blocks.at(-1), ...more], [blocks.at(-1), ...more, dawn[0]]]) {
    const refs = chosen.map(b => b.id);
    const anchor = saw(refs[0], chosen.map(b => b.text).join('\n\n'), refs);
    const knowsCtx = await gatherContext(dir, { mode: 'ask', anchor, blind: true });
    assert.deepEqual(knowsCtx.passageBlocks.map(b => b.ref), refs);
    const ask = ctx => buildConversationPrompt({ agent: 'claude', prompt: 'When?', anchor, knowsCtx: ctx });
    const prompt = ask(knowsCtx).split('Anchored passage:').at(-1);
    for (const b of chosen) assert.ok(prompt.includes(b.text));
    assert.ok(!prompt.includes(dawn[1].text));
    assert.ok(ask({ ...knowsCtx, passageBlocks: knowsCtx.passageBlocks.slice(0, 1) }).includes(anchor.quote));
  }
  const earlier = async mode => {
    const context = await gatherContext(dir, { mode, anchor: { textId: two, block: two + ':2' } });
    return context.earlierThreads.map(t => t.id).sort();
  };
  assert.deepEqual(await earlier('ask'), ['s-12', 's-13']);
  await setExclusion(dir, next, true);
  for (const mode of ['ask', 'explain']) assert.deepEqual(await earlier(mode), []);
  await setExclusion(dir, next, false);
  for (const gap of [' ', '\n\n']) {
    assert.deepEqual(passageBlocks(saw(first, [rang, rang].join(gap)), blocks), [first, second]);
    assert.deepEqual(passageBlocks(saw(one + ':3', ['alpha', 'beta alpha', 'beta'].join(gap)), blocks), blocks.slice(2, 5).map(b => b.id));
  }
  await setExclusion(dir, second, true);
  assert.ok(await preview(saw(one + ':6', '“The ship’s log, 1900–1910,” he read.')));
  assert.ok(await preview(saw(foot.id, 'A sailor’s account')));
  assert.ok(await preview(saw(first, rang, [first])));
  assert.equal(await preview(saw(first, rang + '\n\n' + rang)), false);
  await setExclusion(dir, second, false);
  await setExclusion(dir, one, true);
  await setAllowance(dir, first, true);
  assert.ok(await preview(saw(first, rang, [first])));
  assert.equal(await preview(saw(first, rang + ' ' + rang)), false);
  await setAllowance(dir, first, false);
  await setExclusion(dir, one, false);
  await setExclusion(dir, two, true);
  assert.equal(await preview(saw(last, across.quote)), false);
  assert.equal(await preview(saw(last, '', [last, next])), false, 'a passage given by its blocks keeps all of them');
  const reply = await previewConversationOutbound(dir, { threadId: 's-13', anchor: { ref: last }, prompt: 'And then?' });
  assert.equal(reply.allowed, false, 'a follow-up keeps the whole passage');
  await setExclusion(dir, two, false);
  await setExclusion(dir, work, true);
  await setAllowance(dir, one, true);
  assert.equal(await preview(across), false);
  assert.equal((await previewConversationOutbound(dir, { threadId, anchor: { ref: last }, prompt: 'And then?' })).allowed, false);
  await setAllowance(dir, one, false);
  await setExclusion(dir, work, false);
  assert.equal(await preview(across), true);

  const turns = [table.caption, 'Tuesday\tFour feet', 'Friday Seven feet', 'The old landing', 'Something else'].map((text, i) => ({ id: String(i), by: 'you', text: 'What does ' + text + ' show?' }));
  await setExclusion(dir, one + ':7', true);
  await setExclusion(dir, one + ':8', true);
  assert.deepEqual((await filterPriorTurnsForPrivacy(dir, null, turns)).allowed.map(t => t.id), ['4']);
  console.log('PASS a passage keeps its paragraphs through a second reading');
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
console.log('failed: 0');
