#!/usr/bin/env node
// The guide: plain files that become a book like any other, added once and only when it is asked for, and true to the app it is about.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadArchive } from '../server/archive.mjs';
import { buildGuide, setChapter } from '../server/guide.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log(`FAIL ${name} — ${String(e.message).replace(/\s+/g, ' ').slice(0, 500)}`); } };
const root = path.resolve(import.meta.dirname, '..'), files = fs.readdirSync(path.join(root, 'guide')).filter((f) => f.endsWith('.md')).sort(), read = (f) => fs.readFileSync(path.join(root, f), 'utf8'), all = files.map((f) => read('guide/' + f)).join('\n\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-guide-')), srv = await startServer({ archiveDir: dir, port: 0 });
const api = async (method, p) => { const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, headers: { 'X-Alexandria-Token': srv.token } }); return { status: r.status, body: await r.json() }; };

try {
  await check('it is not in an archive until it is asked for, and then it is there once', async () => {
    assert.equal((await api('GET', '/api/starters')).body.guide.workId, null); assert.ok(!fs.existsSync(path.join(dir, 'books')) || !fs.readdirSync(path.join(dir, 'books')).length);
    const [a, b] = await Promise.all([api('POST', '/api/guide'), api('POST', '/api/guide')]); assert.equal(a.status, 200); assert.equal(a.body.work.id, b.body.work.id); await api('POST', '/api/guide');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'books')), [a.body.work.id]); const { body } = await api('GET', '/api/starters'); assert.equal(body.guide.workId, a.body.work.id); assert.equal(body.books.length, 10, 'it is one of the ten');
  });
  await check('a newer edition takes the place of one with no notes in it, and leaves one with notes alone', async () => {
    const { body } = await api('GET', '/api/starters'), id = body.guide.workId, file = path.join(dir, 'books', id, 'meta.json'), meta = () => JSON.parse(fs.readFileSync(file, 'utf8')), now = meta().guide, old = () => fs.writeFileSync(file, JSON.stringify({ ...meta(), guide: 'older', sourceHash: '0'.repeat(64) })), notes = path.join(dir, 'notes', id + '.jsonl');
    old(); fs.mkdirSync(path.dirname(notes), { recursive: true }); fs.writeFileSync(notes, '{"id":"a-1"}\n'); await api('POST', '/api/guide'); assert.equal(meta().guide, 'older');
    fs.rmSync(notes); const { status, body: got } = await api('POST', '/api/guide'); assert.equal(status, 200, JSON.stringify(got)); assert.equal(got.work.id, id); assert.equal(meta().guide, now); assert.deepEqual(fs.readdirSync(path.join(dir, 'books')), [id]);
    const trashed = (await api('GET', '/api/trash')).body; assert.ok(JSON.stringify(trashed).includes(id), 'the older one is not in the trash');
  });
  await check('it is a book: every chapter, every word and every picture', async () => {
    const { works, texts } = await loadArchive(dir), [book] = works; assert.equal(works.length, 1); assert.ok(book.guide && book.title && book.spineColor); assert.equal(texts.length, files.length);
    for (const [i, f] of files.entries()) { const text = read('guide/' + f), said = text.replace(/^!\[.*$/gm, '').replace(/[*`#]/g, '').split(/\s+/).filter(Boolean).join(' '), t = texts[i], got = [t.title, ...t.blocks.filter((b) => b.text && !/^(h|image)$/.test(b.kind)).map((b) => b.text)].join(' ').replace(/\s+/g, ' '); assert.equal(got, said, f); assert.equal(t.blocks.filter((b) => b.kind === 'image').length, setChapter(text).pictures.length, f); }
    const kept = fs.readdirSync(path.join(dir, 'books', book.id, 'assets')).filter((f) => /webp$/.test(f)); assert.equal(kept.length, fs.readdirSync(path.join(root, 'guide/pictures')).length, 'a picture nobody sees, or one that is missing'); assert.ok(kept.reduce((n, f) => n + fs.statSync(path.join(dir, 'books', book.id, 'assets', f)).size, 0) < 1.5e6, 'the pictures are too heavy');
  });
  await check('the same files make the same book', async () => assert.ok((await buildGuide()).equals(await buildGuide())));
  await check('the installed app has it too', () => assert.match(read('electron-builder.yml'), /^ {2}- guide\/\*\*\/\*$/m));
  await check('no agent looks for discoveries between the guide and your books', async () => { const { extractArchiveUnits } = await import('../server/connections/units.mjs'); assert.equal(extractArchiveUnits(await loadArchive(dir)).length, 0); });
  await check('every key in it is a key, and does what it says', () => {
    const keys = read('ui/js/everywhere.js') + read('ui/js/places/reader.js') + read('ui/studio/keys.js'); const said = [...all.matchAll(/`([^`]+)`/g)].map((m) => m[1]); assert.ok(said.length > 25);
    const known = [...keys.matchAll(/'([^'\n]*)'/g)].flatMap((m) => [m[1], ...m[1].split(' ')]); for (const k of new Set(said)) assert.ok(known.includes(k) || /^[1-7]$/.test(k), `${k} is no key`);
  });
  await check('what it calls by name is on the screen under that name', () => {
    const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.name === 'vendor' ? [] : e.isDirectory() ? walk(`${d}/${e.name}`) : /\.js$/.test(e.name) ? [`${d}/${e.name}`] : [])), ui = walk('ui').map(read).join('\n');
    const own = new Set(['Enter', 'Undo']); for (const name of new Set([...all.matchAll(/\*([^*\n]+)\*/g)].map((m) => m[1]))) assert.ok(own.has(name) || new RegExp(`['"\`>]${name}['"\`<]`).test(ui), `“${name}” is nowhere in the app`);
  });
  await check('it is plain: “you”, short paragraphs, no exclamation mark', () => { assert.ok(!/\b(she|her|hers|we|our|I)\b/.test(all.replace(/^!\[.*$/gm, ''))); assert.ok(!/!(?!\[)/.test(all)); for (const p of all.split(/\n{2,}/)) assert.ok(p.split(/\s+/).length < 95, p.slice(0, 60)); });
} finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
console.log('failed: ' + failed); process.exit(failed ? 1 : 0);
