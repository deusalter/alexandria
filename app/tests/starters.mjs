#!/usr/bin/env node
// The ten starter books: offered to an empty archive, added one at a time with their corrections, never twice.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importEpubBuffer } from '../server/epub.mjs';
import { startServer } from '../server/index.mjs';
import { firstPage } from '../server/starters.mjs';
import { BEGINS } from '../scripts/first-pages.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${e.message}`); } };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-starters-'));
const server = await startServer({ archiveDir: dir, port: 0 }), base = `http://127.0.0.1:${server.port ?? server.address?.().port ?? server.server.address().port}`;
const get = async (p, o) => { const r = await fetch(base + p, { ...o, headers: { 'X-Alexandria-Token': server.token } }); return { status: r.status, body: await r.json() }; };
const add = (name) => get('/api/starters/' + name, { method: 'POST' });

await check('ten are offered, oldest first, each with what a shelf needs to draw it', async () => {
  const { body } = await get('/api/starters'); assert.equal(body.books.length, 10); assert.equal(body.books[0].title, 'Phaedrus');
  for (const b of body.books) { for (const k of ['name', 'title', 'short', 'author', 'yearLabel']) assert.ok(b[k], `${b.name} has no ${k}`); assert.match(b.spineColor, /^#[0-9A-F]{6}$/i); assert.ok(b.heightMm > 100 && b.spineMm > 5); assert.equal(b.workId, null); }
  assert.equal(new Set(body.books.map((b) => b.spineColor)).size, 10, 'two are bound alike');
});
await check('one is added with its corrections, and says so', async () => {
  const { status, body } = await add('phaedrus'); assert.equal(status, 200); assert.equal(body.work.yearLabel, 'c. 370 BC'); assert.equal(body.work.translator, 'Benjamin Jowett'); assert.ok(body.texts.length);
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'books', body.work.id, 'meta.json'), 'utf8')); assert.equal(meta.spineColor, '#D0AE45');
  assert.equal((await get('/api/starters')).body.books.find((b) => b.name === 'phaedrus').workId, body.work.id);
});
await check('it is never there without its corrections, whenever the app is closed', async () => {
  let done = false; const seen = new Set(), coming = add('urn-burial').finally(() => { done = true; });
  while (!done) {
    for (const d of await fs.readdir(path.join(dir, 'books'))) { const m = await fs.readFile(path.join(dir, 'books', d, 'meta.json'), 'utf8').then(JSON.parse, () => null); if (m) seen.add(m.starter || 'without'); }
    await new Promise(setImmediate);
  }
  assert.equal((await coming).body.work.starter, 'urn-burial.epub'); assert.ok(!seen.has('without'), 'it stood there without them for a while');
});
await check('asking twice, even at once, adds it once', async () => {
  const two = await Promise.all([add('heart-of-darkness'), add('heart-of-darkness')]); assert.equal(two[0].body.work.id, two[1].body.work.id); await add('phaedrus');
  assert.equal((await fs.readdir(path.join(dir, 'books'))).length, 3);
});
await check('one that came another way, as the desktop app adds them, is known too', async () => {
  const { work } = await importEpubBuffer(dir, await fs.readFile(new URL('../starter-library/walden.epub', import.meta.url)), 'my copy.epub');
  assert.equal((await get('/api/starters')).body.books.find((b) => b.name === 'walden').workId, work.id); assert.equal((await add('walden')).body.work.id, work.id);
  assert.equal((await fs.readdir(path.join(dir, 'books'))).length, 4);
});
await check('the page each of them opens at before you have it, and the guide too, is its own, letter for letter, in the chapter that Read opens', async () => {
  const { books } = (await get('/api/starters')).body, { guide, ...first } = (await get('/api/starters/first-pages')).body, wrong = [], chapters = async (work) => { const at = path.join(dir, 'books', work.id, 'text'); return (await Promise.all((await fs.readdir(at)).map(async (f) => JSON.parse(await fs.readFile(path.join(at, f), 'utf8'))))).sort((a, b) => a.n - b.n); };
  assert.deepEqual(Object.keys(first).sort(), books.map((b) => b.name).sort());
  await Promise.all(books.map(async ({ name }) => { const { work } = (await add(name)).body, all = await chapters(work); if (!all.some((t) => t.id === `t-${work.id.slice(2)}-${first[name][0].text}`)) wrong.push(name + ': no such chapter'); else try { assert.deepEqual(first[name], JSON.parse(JSON.stringify(firstPage(all, BEGINS[name])))); } catch { wrong.push(name + ' has changed: node scripts/first-pages.mjs'); } }));
  assert.deepEqual(wrong, []); for (const [name, texts] of Object.entries(first)) assert.ok(texts.flatMap((t) => t.blocks).reduce((n, b) => n + b.text.length, 0) > 700, name + ' is too short for a page');
  const { work } = (await get('/api/guide', { method: 'POST', body: '{}' })).body, [t] = await chapters(work), said = (b) => [b.text, b.em || [], b.strong || []]; assert.equal(guide[0].title, t.title); assert.deepEqual(guide[0].blocks.map(said), t.blocks.filter((b) => b.kind !== 'image').map(said));
});
await check('only these ten can be asked for', async () => { for (const n of ['nobody', '..%2F..%2Fpackage', 'library', '__proto__', 'constructor']) { const { status } = await add(n); assert.ok(status === 404 || status === 400, `${n}: ${status}`); } });

await (server.close ? server.close() : new Promise((r) => server.server.close(r)));
await fs.rm(dir, { recursive: true, force: true });
console.log('failed: ' + failed); process.exit(failed ? 1 : 0);
