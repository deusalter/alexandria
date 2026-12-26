#!/usr/bin/env node
// An agent asks for several chapters and notes at once: each of them is given, refused and written down as if it were alone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { listOutbound, setExclusion } from '../server/memory/index.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { setFoldersAgentAccess } from '../server/notes/privacy.mjs';
import { createManuscript, saveManuscriptChapter } from '../server/writes.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name} — ${String(err?.message || err).slice(0, 1500)}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-several-')), NOT_FOUND = 'That reference was not found in this archive.';
const put = (rel, data) => { const at = path.join(dir, rel); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, typeof data === 'string' ? data : JSON.stringify(data)); };

await ensureArchiveLayout(dir);
put('books/w-open/meta.json', { id: 'w-open', title: 'The Open Book', author: 'Ann Reader', year: 1900, anchorTexts: ['t-open-1', 't-open-2'], textIds: ['t-open-1', 't-open-2'], passages: [] });
put('books/w-open/text/001.json', { id: 't-open-1', workId: 'w-open', n: 1, title: 'First', blocks: [1, 2, 3].map((n) => ({ id: `t-open-1:${n}`, n, kind: 'p', text: `The lantern, ${n}.` })), footnotes: [{ id: 't-open-1:fn1', mark: '1', block: 't-open-1:1', paragraphs: ['Of tin.'] }] });
put('books/w-open/text/002.json', { id: 't-open-2', workId: 'w-open', n: 2, title: 'Second', blocks: [{ id: 't-open-2:1', n: 1, kind: 'p', text: 'It is dark.' }], footnotes: [] });
put('memory/notes/Garden/Pears.md', 'Pears ripen late.\n');
put('memory/notes/Garden/Plums.md', 'Plums, see [[Shut/Cellar]].\n');
put('memory/notes/Shut/Cellar.md', 'What is in the cellar.\n');
put('memory/notes/Shut/Pears.md', 'Other pears.\n');
for (const n of ['A', 'B', 'C']) put(`memory/notes/Long/${n}.md`, `${n} begins.\n\n${`${n} goes on and on. `.repeat(1_600)}\n`);
put('memory/notes/Long/Whole.md', `Whole begins.\n\n${'It does not end. '.repeat(5_000)}\n\nWhole ends.\n`);
const { manuscript: draft } = await createManuscript(dir, { title: 'A Draft', kind: 'novel' });
await saveManuscriptChapter(dir, draft.id, 1, { title: 'One', text: 'The carts stood ready. <!-- mine -->' });
await saveManuscriptChapter(dir, draft.id, 2, { title: 'Two', text: 'Nobody came.' });
await setFoldersAgentAccess(dir, [{ folder: 'Shut', allowAgents: false }]);
await setExclusion(dir, 't-open-2', true);
await setExclusion(dir, `${draft.id}/02`, true);

const agent = createMcpDispatcher({ archiveDir: dir, agent: 'claude' }), codex = createMcpDispatcher({ archiveDir: dir, agent: 'codex' }); let id = 0;
const read = async (args, by = agent) => { const { result } = await by.handleMessage({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'read_passage', arguments: args } }); assert.equal(result.content.length, 1, 'one text'); return { text: result.content[0].text, refused: !!result.isError }; };
/** What was written down since: newest last, without its number and time. */
let from = 0;
const down = async () => { const all = (await listOutbound(dir, { limit: 1000 })).toReversed(), out = all.slice(from); from = all.length; return out.map(({ id: _id, at: _at, date: _date, time: _time, ts: _ts, ...x }) => x); };
const OPEN = ['w-open', 't-open-1', 't-open-1:2', 't-open-1:fn1', 'note:Garden/Pears.md', 'note:Garden/Plums.md', draft.id, `${draft.id}/01`], SHUT = ['t-open-2', 't-open-2:1', 'note:Shut/Cellar.md', 'note:Shut/Pears.md', `${draft.id}/02`];

try {
  await check('what is asked for at once is what one gets one by one, in this order, each in its own frame', async () => {
    const single = []; for (const ref of OPEN) single.push((await read({ ref })).text); const alone = await down();
    const { text, refused } = await read({ refs: OPEN }); assert.equal(text, single.join('\n\n')); assert.equal(refused, false); assert.equal(text.match(/<archive-material /g).length, OPEN.length);
    const together = await down(); assert.equal(alone.length, OPEN.length); assert.deepEqual(together, alone, 'written down one by one, as before');
    assert.equal((await read({ refs: ['t-open-1:2'], includeNeighbors: false })).text, (await read({ ref: 't-open-1:2', includeNeighbors: false })).text); await down();
    assert.equal((await read({ refs: [' note:Garden/Pears.md', 'note:Garden/Pears.md'] })).text, single[4], 'twice the same is given once'); assert.equal((await down()).length, 1);
  });

  await check('what is private is refused in the words for what is not there, and stops none of the others', async () => {
    const [pears, plums] = [(await read({ ref: 'note:Garden/Pears.md' })).text, (await read({ ref: 'note:Garden/Plums.md' })).text]; await down();
    const none = await read({ refs: ['note:Garden/Pears.md', 'note:Garden/Nothing.md', 'note:Garden/Plums.md'] }); assert.equal(none.text, `${pears}\n\n${plums}\n\n${NOT_FOUND} (number 2 of your list)`); assert.equal(none.refused, false); await down();
    for (const ref of SHUT) {
      const { text } = await read({ refs: ['note:Garden/Pears.md', ref, 'note:Garden/Plums.md'] }); assert.equal(text, none.text, ref); const together = await down();
      assert.equal((await read({ ref })).refused, true, `${ref} is private`); assert.deepEqual(together.filter((x) => x.excluded?.length), (await down()), 'that it was asked for is written down as before'); assert.equal(together.length, 3);
    }
    const all = await read({ refs: SHUT }); assert.deepEqual(all, await read({ refs: ['x', 'note:x.md', 't-1', 'w-1', 'ms-1/01'] })); assert.deepEqual([all.text, all.refused], [NOT_FOUND, true]); await down();
  });

  await check('what the answer has no room for is named and not written down; what is private is not among it', async () => {
    const { text } = await read({ refs: ['note:Long/A.md', 'note:Shut/Pears.md', 'note:Long/B.md', 'note:Long/C.md', 'note:Garden/Pears.md', 'note:Garden/Nothing.md'] }, codex), was = await down();
    assert.deepEqual([...text.matchAll(/<archive-material ref="([^"]*)"/g)].map((m) => m[1]), ['note:Long/A.md', 'note:Garden/Pears.md'], 'what comes later and is short still fits');
    assert.ok(text.endsWith(`${NOT_FOUND} (number 2 of your list, number 6 of your list)\n\nNot here, because the answer would be too long. Ask for them again: note:Long/B.md, note:Long/C.md`), text.slice(-400));
    assert.deepEqual(was.flatMap((x) => x.items.map((i) => i.ref)), ['note:Long/A.md', 'note:Garden/Pears.md'], 'only what went out');
    const one = await read({ refs: ['note:Long/Whole.md', 'note:Garden/Pears.md'] }, codex); assert.equal(one.text, `${(await read({ ref: 'note:Long/Whole.md' }, codex)).text}\n\nNot here, because the answer would be too long. Ask for them again: note:Garden/Pears.md`, 'the first is given whole, as it is alone'); await down();
    const after = await read({ refs: ['note:Long/Whole.md', 'note:Garden/Nothing.md', 'note:Garden/Pears.md', 'note:Shut/Pears.md'] }, codex); assert.ok(after.text.endsWith(`${NOT_FOUND} (number 2 of your list, number 4 of your list)\n\nNot here, because the answer would be too long. Ask for them again: note:Garden/Pears.md`), 'what is not there is told so also when there is no room at all: ' + after.text.slice(-300)); await down();
    // Claude Code takes more, and is told so: otherwise it puts a long answer into a file that it cannot open here.
    const much = (await read({ refs: ['note:Long/A.md', 'note:Long/B.md', 'note:Long/C.md'] })).text; assert.equal(much.match(/<archive-material /g).length, 3); assert.ok(much.length > 50_000 && !much.includes('Not here')); await down();
    const { result: { tools } } = await agent.handleMessage({ jsonrpc: '2.0', id: 'tools', method: 'tools/list' }), limit = tools.find((t) => t.name === 'read_passage')._meta['anthropic/maxResultSizeChars']; assert.ok(limit > 150_000 && limit <= 500_000, String(limit));
  });

  await check('a list that is none, or too long, is said to be so, and nothing is read', async () => {
    for (const refs of [[], 'w-open', null, {}, Array(25).fill('w-open')]) assert.deepEqual(await read({ refs }), { text: 'refs must be a list of 1 to 24 references.', refused: true });
    assert.deepEqual(await read({ ref: 'w-open', refs: ['t-open-1'] }), { text: 'Give ref or refs, not both.', refused: true }); assert.deepEqual(await read({}), { text: 'ref must be a non-empty string.', refused: true }); assert.deepEqual(await down(), []);
    assert.equal((await read({ ref: '', refs: ['w-open', 7, null, ''] })).text, `${(await read({ ref: 'w-open' })).text}\n\n${NOT_FOUND} (number 2 of your list, number 3 of your list, number 4 of your list)`, 'what is no reference is not found'); await down();
    assert.equal((await read({ refs: Array.from({ length: 24 }, (_, i) => (i ? `x${i}` : 'w-open')) })).refused, false, 'twenty-four are not too many');
  });
} finally { agent.close(); codex.close(); closeAllNoteIndexes(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
