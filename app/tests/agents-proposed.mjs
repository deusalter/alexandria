#!/usr/bin/env node
// Notes that agents propose: what becomes of one is decided once, by you, whichever window or computer you do it from.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ensureArchiveLayout } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { listProposedNotes, proposeNote, setExclusion } from '../server/memory/index.mjs';
import { mergeJsonlContent } from '../server/sync/merge.mjs';
import { placeOf } from '../ui/desk/proposed-place.js';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log('PASS: ' + name); } catch (e) { failed++; console.log('FAIL: ' + name + ' — ' + (e.stack || e)); }
}
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-proposed-'));
await ensureArchiveLayout(dir);
const chapter = path.join(dir, 'books', 'w-lamp', 'text', '001.json');
const text = { id: 't-lamp-1', workId: 'w-lamp', n: 1, title: 'Night one', form: 'prose',
  footnotes: [{ id: 't-lamp-1:fn1', mark: '1', block: 't-lamp-1:2', paragraphs: ['The oil was counted again.'] }],
  blocks: [{ id: 't-lamp-1:1', n: 1, kind: 'p', text: 'The keeper’s own hand put out the lamp.' }, { id: 't-lamp-1:2', n: 2, kind: 'p', text: 'Nobody was told of it. Nobody asked.' }, { id: 't-lamp-1:3', n: 3, kind: 'p', text: 'Nobody was told of it twice.' }] };
await atomicWriteJson(path.join(dir, 'books', 'w-lamp', 'meta.json'), { id: 'w-lamp', title: 'The Lamp', author: 'A. Keeper', textIds: ['t-lamp-1'], anchorTexts: ['t-lamp-1'] });
await atomicWriteJson(chapter, text);
const srv = await startServer({ archiveDir: dir, port: 0, quiet: true });
const base = `http://127.0.0.1:${srv.port}`;
const send = async (id, body, method = 'PATCH') => {
  const r = await fetch(`${base}/api/proposals/${id}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${srv.token}` }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const propose = (more = {}) => proposeNote(dir, 'claude', { target: 't-lamp-1:1', quote: 'put out the lamp', note: 'It was no accident.', source: 'external-mcp', ...more });
const now = async (id) => (await listProposedNotes(dir)).filter((p) => p.id === id);
const seen = (p) => ({ was: { status: p.status, note: p.note } });

try {
  await check('taken twice, or in two windows, it is one note; undone, it waits again', async () => {
    const p = await propose();
    const both = await Promise.all([1, 2, 3].map(() => send(p.id, { status: 'accepted', ...seen(p) })));
    assert.deepEqual(both.map((x) => [x.status, x.proposal.status, x.proposal.place]), Array(3).fill([200, 'accepted', 't-lamp-1:1']));
    assert.equal(new Set(both.map((x) => x.proposal.resolvedAt)).size, 1, 'it was taken once');
    assert.equal((await now(p.id)).length, 1);
    const back = await send(p.id, { status: 'pending', ...seen(both[0].proposal) });
    assert.deepEqual([back.proposal.status, back.proposal.place], ['pending', undefined]);
  });

  await check('what was decided elsewhere meanwhile stays as it was decided there', async () => {
    const p = await propose({ note: 'Seen in two windows.' });
    await send(p.id, { status: 'dismissed', ...seen(p) });
    const late = await send(p.id, { status: 'accepted', ...seen(p) });
    assert.deepEqual([late.status, late.proposal.status], [409, 'dismissed']);
    assert.equal((await now(p.id))[0].status, 'dismissed');
    const other = await send(p.id, { status: 'accepted', was: { status: 'dismissed', note: 'Other words.' } });
    assert.equal(other.status, 409, 'words you did not see are not taken');
    assert.equal((await send(p.id, {}, 'DELETE')).status, 200);
    assert.equal((await send(p.id, { status: 'accepted', ...seen(p) })).status, 404);
    assert.equal((await now(p.id)).length, 0, 'what is gone does not come back');
  });

  await check('from two computers: the decision stands, whichever copy comes last, and different notes of one number both stay', async () => {
    const p = await propose({ note: 'On both computers.' });
    const line = (x) => JSON.stringify(x) + '\n', taken = { ...p, status: 'accepted', resolvedAt: '2030-01-01T00:00:00.000Z' }, left = { ...p, status: 'dismissed', resolvedAt: '2030-01-02T00:00:00.000Z' };
    const merge = (a, b) => mergeJsonlContent(a, b, { domain: 'proposals' }).mergedText.trim().split('\n').map((x) => JSON.parse(x));
    for (const [a, b, want] of [[p, taken, 'accepted'], [taken, p, 'accepted'], [taken, left, 'dismissed'], [left, taken, 'dismissed']]) assert.deepEqual(merge(line(a), line(b)).map((x) => x.status), [want]);
    const reopened = { ...p, resolvedAt: '2030-01-03T00:00:00.000Z' };
    assert.deepEqual(merge(line(taken), line(reopened)).map((x) => x.status), ['pending'], 'undone later, it waits');
    const disputed = { agent: 'codex', note: 'No.' };
    assert.deepEqual(merge(line({ ...p, disputed }), line(taken))[0].disputed, disputed);
    assert.equal(merge(line(p), line({ ...p, note: 'Another note.', at: '2029-01-01T00:00:00.000Z' })).length, 2);
    // A file that has both already.
    const file = path.join(dir, 'proposals', 'notes.jsonl'), whole = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, whole + 'not a line of ours\n' + line(taken));
    assert.deepEqual((await now(p.id)).map((x) => x.status), ['accepted']);
    const undone = await send(p.id, { status: 'pending', ...seen(taken) });
    assert.equal(undone.proposal.status, 'pending');
    const kept = await fs.readFile(file, 'utf8');
    assert.equal(kept.split('On both computers.').length, 2, 'one line is left of the two');
    assert.ok(kept.includes('not a line of ours'));
  });

  await check('without its passage a note is not taken, only left; it is never put where it might belong', async () => {
    const p = await propose({ target: 't-lamp-1:3', quote: 'told of it twice', note: 'Twice.' }), whole = await propose({ target: 't-lamp-1', quote: 'told of it twice', note: 'In the chapter.' });
    assert.equal((await send(whole.id, { status: 'accepted', ...seen(whole) })).proposal.place, 't-lamp-1:3', 'an agent that names the chapter and the words has named the place');
    await atomicWriteJson(chapter, { ...text, blocks: [text.blocks[0], { ...text.blocks[2], id: 't-lamp-1:2', n: 2 }, { id: 't-lamp-1:3', n: 3, kind: 'p', text: 'Morning came.' }] });
    const got = await send(p.id, { status: 'accepted', ...seen(p) });
    assert.deepEqual([got.status, got.gone, got.proposal.status, got.proposal.quote], [409, true, 'pending', 'told of it twice'], 'the same words now stand in another paragraph: that is a guess');
    assert.equal((await send(p.id, { status: 'dismissed', ...seen(p) })).proposal.status, 'dismissed');
    await atomicWriteJson(chapter, text);
    for (const target of ['t-gone-1:1', 'note:Open/Lamp.md', 'ms-draft/01']) {
      const other = await propose({ target, quote: '', note: 'About ' + target });
      assert.equal((await send(other.id, { status: 'accepted', ...seen(other) })).status, 409, target);
    }
  });

  await check('the oldest, which do not say where they came from, are held to the same; a claim you took from an errand is not', async () => {
    const old = (more) => propose({ source: undefined, ...more }), whole = await old({ target: 't-lamp-1', quote: 'told of it twice', note: 'Old, in the chapter.' });
    const taken = await send(whole.id, { status: 'accepted', ...seen(whole) });
    assert.equal(taken.proposal.place, 't-lamp-1:3');
    for (const target of ['t-lamp-1:99', 'note:Open/Lamp.md']) {
      const p = await old({ target, quote: '', note: 'Old, about ' + target }), got = await send(p.id, { status: 'accepted', ...seen(p) });
      assert.deepEqual([got.status, got.gone, got.proposal.status], [409, true, 'pending'], target);
    }
    const claim = await old({ target: 't-lamp-1:99', quote: '', note: 'A claim.', reason: 'e-001: Who?' });
    assert.equal((await send(claim.id, { status: 'accepted', ...seen(claim) })).status, 200);
    // What is taken already stays so, also when its passage has gone since.
    await atomicWriteJson(chapter, { ...text, blocks: text.blocks.slice(0, 2) });
    const again = await send(whole.id, { status: 'accepted', ...seen(taken.proposal) });
    assert.deepEqual([again.status, again.proposal], [200, taken.proposal]);
    await atomicWriteJson(chapter, text);
  });

  await check('the place of a note: a paragraph, a footnote, a chapter, and words with other quotation marks', () => {
    const at = (target, quote = '') => placeOf({ target, quote }, text);
    assert.deepEqual(at('t-lamp-1:1', "The keeper's  own hand"), { place: 't-lamp-1:1', quote: 'The keeper’s own hand' });
    assert.deepEqual(at('t-lamp-1:fn1', 'counted again'), { place: 't-lamp-1:fn1', quote: 'counted again' });
    assert.deepEqual(at('t-lamp-1:2'), { place: 't-lamp-1:2', quote: '' });
    assert.deepEqual(at('t-lamp-1'), { place: 't-lamp-1', quote: '' });
    assert.equal(at('t-lamp-1', 'Nobody was told of it').place, 't-lamp-1', 'the words stand there twice: it stands beside the chapter');
    assert.equal(at('t-lamp-1', 'the lamp.\n\nNobody was').place, 't-lamp-1');
    for (const [target, quote] of [['t-lamp-1:9', ''], ['t-lamp-1:1', 'Nobody asked'], ['t-lamp-1', 'Nobody answered'], ['t-lamp-1:fn2', '']]) assert.equal(at(target, quote), null, target + ' ' + quote);
    assert.equal(placeOf({ target: 't-lamp-1:1', quote: '' }, null), null);
  });

  await check('a note on a page that became private afterwards is told to no agent, waiting or taken, and none can add to it', async () => {
    const word = 'zanzibarquill', quote = 'Nobody asked';
    const taken = await propose({ target: 't-lamp-1:2', quote, note: `Taken ${word}.` }), waits = await propose({ target: 't-lamp-1:2', quote, note: `Waiting ${word}.` });
    const old = await propose({ target: 'note:Shut/Page.md', quote: '', note: `Old ${word}.` });
    assert.equal((await send(taken.id, { status: 'accepted', ...seen(taken) })).status, 200);
    await setExclusion(dir, 't-lamp-1:2', true);
    for (const agent of ['claude', 'codex', 'antigravity']) {
      const d = createMcpDispatcher({ archiveDir: dir, agent });
      try {
        const call = async (name, args) => (await d.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result.content[0].text;
        const heard = [];
        for (const q of [word, 'Nobody asked', 'Taken', 'proposed', old.id]) heard.push((await call('search_archive', { query: q, limit: 25 })).replaceAll(q, '…'));
        for (const ref of [taken.id, waits.id, old.id, 't-lamp-1:2', 't-lamp-1:1', 't-lamp-1', 'w-lamp', 'note:Shut/Page.md']) heard.push(await call('read_passage', { ref }));
        heard.push(await call('list_notes', { limit: 100 }), await call('list_own_memory', {}));
        const all = heard.join('\n');
        assert.ok(!all.includes(word) && !all.includes('Nobody asked'), all.slice(0, 1500));
        const right = await call('propose_note', { target: 't-lamp-1:2', quote, note: 'x' }), wrong = await call('propose_note', { target: 't-lamp-1:2', quote: 'Nobody ever answered', note: 'x' });
        assert.equal(right, wrong);
        assert.match(right, /private/);
      } finally { d.close(); }
    }
    assert.deepEqual([(await now(taken.id))[0].status, (await now(waits.id))[0].status], ['accepted', 'pending'], 'they stay yours');
  });
} finally {
  await srv.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
