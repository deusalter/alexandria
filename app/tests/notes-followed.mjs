// A note, or the folder it is in, gets another name: the discovery that was found in it and the conversation about it still lead to it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name} — ${e?.stack || e}`); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-followed-')), at = (f) => path.join(dir, f);
const put = (f, x) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof x === 'string' ? x : JSON.stringify(x, null, 2)); }, read = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8'));
const TIDE = 'The tide does not wait for the clerks.', LAMP = 'A lamp is a promise made to a stranger.';
put('memory/notes/Sea/Tides.md', TIDE + '\n'); put('memory/notes/Sea/Tides and lamps.md', LAMP + '\n'); put('memory/notes/Lamps.md', LAMP + '\n');
const node = (ref, quote) => ({ ref, start: 0, end: quote.length, quote, title: path.posix.basename(ref, '.md'), folder: ref.includes('/') ? 'Sea' : '' });
const found = { id: 'd-1', date: '2026-12-01', status: 'kept', agent: 'claude', title: 'Waiting', thesis: 'note:Sea/Tides.md', nodes: [node('note:Sea/Tides.md', TIDE), node('note:Lamps.md', LAMP)], sourceRefs: ['note:Sea/Tides.md', 'note:Lamps.md'], answers: [], pairKey: 'k1' };
const other = { ...found, id: 'd-2', pairKey: 'k2', nodes: [node('note:Lamps.md', LAMP), node('note:Sea/Tides and lamps.md', LAMP)], sourceRefs: [] };
const talk = { id: 's-1', date: '2026-12-01', agent: 'claude', anchor: { ref: 'note:Sea/Tides.md', quote: TIDE }, turns: [{ id: 'turn-1', by: 'you', text: 'note:Sea/Tides.md', at: '2026-12-01T10:00:00.000Z', status: 'done' }] };
put('discoveries/d-1.json', found); put('discoveries/d-2.json', other); put('summons/s-1.json', talk); put('discoveries/d-3.json', '{ torn');
const srv = await startServer({ archiveDir: dir, port: 0, host: '127.0.0.1' });
const call = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${srv.port}${url}`, { method, headers: { 'content-type': 'application/json', 'X-Alexandria-Token': srv.token || '' }, body: body && JSON.stringify(body) }); const said = await r.json(); assert.ok(r.ok, `${r.status} ${JSON.stringify(said)}`); return said; };
const move = (from, to) => call('POST', '/api/notes/move', { from, to }), refs = (f) => read(f).nodes.map((n) => n.ref);

await check('a note is renamed', async () => {
  const was = fs.readFileSync(at('discoveries/d-2.json'), 'utf8'); await move('Sea/Tides.md', 'Sea/Ebb.md');
  assert.deepEqual(refs('discoveries/d-1.json'), ['note:Sea/Ebb.md', 'note:Lamps.md']); assert.deepEqual(read('discoveries/d-1.json').sourceRefs, ['note:Sea/Ebb.md', 'note:Lamps.md']); assert.equal(fs.readFileSync(at('discoveries/d-2.json'), 'utf8'), was, 'one that does not name it is not written');
  const { conversations } = await call('GET', '/api/conversations?anchorRef=' + encodeURIComponent('note:Sea/Ebb.md')); assert.deepEqual(conversations.map((c) => c.id), ['s-1']);
  const { discoveries: items } = await call('GET', '/api/corpus.json'); assert.deepEqual(items.find((d) => d.id === 'd-1').nodes.map((n) => n.ref), ['note:Sea/Ebb.md', 'note:Lamps.md'], 'and the server says so'); assert.equal(items.find((d) => d.id === 'd-1').nodes[0].title, 'Ebb');
});
await check('what somebody wrote stays, also where it is the name of the note', () => { assert.equal(read('summons/s-1.json').turns[0].text, 'note:Sea/Tides.md'); assert.equal(read('discoveries/d-1.json').thesis, 'note:Sea/Tides.md'); assert.equal(read('discoveries/d-1.json').status, 'kept'); assert.equal(fs.readFileSync(at('discoveries/d-3.json'), 'utf8'), '{ torn'); });
await check('its folder is renamed, and then moved into another', async () => {
  await move('Sea', 'Coast'); assert.deepEqual([refs('discoveries/d-1.json')[0], refs('discoveries/d-2.json')[1], read('summons/s-1.json').anchor.ref], ['note:Coast/Ebb.md', 'note:Coast/Tides and lamps.md', 'note:Coast/Ebb.md']);
  await call('POST', '/api/notes/folder', { path: 'Old' }).catch(() => fs.mkdirSync(at('memory/notes/Old'), { recursive: true })); await move('Coast', 'Old/Coast'); assert.equal(refs('discoveries/d-1.json')[0], 'note:Old/Coast/Ebb.md');
});
await check('a thousand discoveries go along in a moment', async () => {
  for (let i = 0; i < 1000; i++) put(`discoveries/d-${100 + i}.json`, { ...found, id: `d-${100 + i}`, pairKey: `m${i}`, nodes: [node('note:Lamps.md', LAMP), node('note:Old/Coast/Ebb.md', TIDE)], sourceRefs: [] });
  const t = Date.now(), { followed } = await move('Old/Coast/Ebb.md', 'Old/Coast/Flood.md'), took = Date.now() - t; assert.equal(followed, 1002); await move('Old/Coast/Flood.md', 'Old/Coast/Ebb.md'); assert.ok(took < 8000, took + ' ms'); console.log(`      ${took} ms`);
});
await check('moved back, everything is as it was', async () => { await move('Old/Coast', 'Sea'); await move('Sea/Ebb.md', 'Sea/Tides.md'); assert.deepEqual([read('discoveries/d-1.json'), read('discoveries/d-2.json'), read('summons/s-1.json')], [found, other, talk]); });

await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(`failed: ${failed}`); process.exit(failed ? 1 : 0);
