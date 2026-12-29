#!/usr/bin/env node
// The guide: plain files that become a book like any other, added once and only when it is asked for, and true to the app it is about.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
const api = async (method, p, body = {}) => { const r = await fetch(`http://127.0.0.1:${srv.port}${p}`, { method, headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) }); return { status: r.status, body: await r.json() }; };

try {
  await check('it is not in an archive until it is asked for, and then it is there once', async () => {
    assert.equal((await api('GET', '/api/starters')).body.guide.workId, null); assert.ok(!fs.existsSync(path.join(dir, 'books')) || !fs.readdirSync(path.join(dir, 'books')).length);
    const [a, b] = await Promise.all([api('POST', '/api/guide'), api('POST', '/api/guide')]); assert.equal(a.status, 200); assert.equal(a.body.work.id, b.body.work.id); await api('POST', '/api/guide');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'books')), [a.body.work.id]); const { body } = await api('GET', '/api/starters'); assert.equal(body.guide.workId, a.body.work.id); assert.equal(body.books.length, 10, 'it is one of the ten');
  });
  // An older edition: another first paragraph, a sentence that now reads otherwise, and one that is gone. By default it is as the app wrote it.
  const older = (id, { mine = false } = {}) => {
    const book = path.join(dir, 'books', id), text = path.join(book, 'text'), names = fs.readdirSync(text).sort(), first = path.join(text, names[0]), t = JSON.parse(fs.readFileSync(first, 'utf8')), meta = JSON.parse(fs.readFileSync(path.join(book, 'meta.json'), 'utf8'));
    t.blocks = [{ ...t.blocks[0], text: 'Once there was another beginning here.' }, ...t.blocks].map((b, i) => ({ ...b, id: `${t.id}:${i + 1}`, n: i + 1 })); fs.writeFileSync(first, JSON.stringify(t));
    const said = createHash('sha256').update(names.map((n) => fs.readFileSync(path.join(text, n), 'utf8')).join('\n')).digest('hex').slice(0, 12); fs.writeFileSync(path.join(book, 'meta.json'), JSON.stringify({ ...meta, guide: 'older', guideText: mine ? meta.guideText : said, sourceHash: '0'.repeat(64) })); return t;
  };
  const metaOf = (id) => JSON.parse(fs.readFileSync(path.join(dir, 'books', id, 'meta.json'), 'utf8')), blocksOf = (id) => fs.readdirSync(path.join(dir, 'books', id, 'text')).sort().flatMap((n) => JSON.parse(fs.readFileSync(path.join(dir, 'books', id, 'text', n), 'utf8')).blocks), marks = (id) => fs.readFileSync(path.join(dir, 'notes', id + '.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const mark = (block, quote, note = '') => { const start = block.text.indexOf(quote); return api('POST', '/api/annotations', { textId: block.id.split(':')[0], block: block.id, start, end: start + quote.length, quote, kind: note ? 'note' : 'mark', note }); };
  await check('a newer edition takes the place of the older one, and every mark stays at its words; one whose words are gone is kept with them', async () => {
    const id = (await api('GET', '/api/starters')).body.guide.workId, now = metaOf(id).guide, t = older(id); assert.equal((await api('PATCH', '/api/works/' + id, { spineColor: '#445566' })).status, 200); older(id); // twice: every paragraph stands two places further on
    const three = blocksOf(id).find((b) => b.text?.startsWith('Your books stand')); assert.equal((await mark(three, 'bound in a cloth of its own', 'Mine is green.')).status, 201); assert.equal((await mark(blocksOf(id)[0], 'another beginning')).status, 201);
    const [left, right] = blocksOf(id).filter(b => b.id.startsWith(t.id + ':') && b.n > 2 && b.text);
    const quote = left.text + '\n\n' + right.text;
    assert.equal((await api('POST', '/api/annotations', { textId: t.id, block: left.id, start: 0, end: left.text.length,
      further: [{ block: right.id, start: 0, end: right.text.length }], quote, note: 'Across the two.' })).status, 201);
    const { status, body } = await api('POST', '/api/guide'); assert.equal(status, 200, JSON.stringify(body)); assert.equal(body.work.id, id); assert.equal(metaOf(id).guide, now); assert.equal(metaOf(id).spineColor, '#445566', 'your cloth is gone'); assert.deepEqual(fs.readdirSync(path.join(dir, 'books')), [id]);
    const span = marks(id).find(a => a.note === 'Across the two.');
    assert.equal(span.waits, undefined);
    assert.equal([span.target, span.further[0].block].map(ref => blocksOf(id).find(b => b.id === ref).text).join('\n\n'), quote);
    const [note, lost] = marks(id), at = blocksOf(id).find((b) => b.id === note.target); assert.equal(at.text.slice(note.start, note.end), 'bound in a cloth of its own'); assert.equal(note.note, 'Mine is green.'); assert.equal(at.id, three.id, 'the paragraph has another number'); assert.notEqual(at.n, three.n);
    assert.equal(lost.quote, 'another beginning'); assert.equal(lost.target, t.id, 'it is drawn at words that are not its own'); assert.equal(lost.textId, t.id); assert.ok((await api('GET', '/api/texts/' + t.id)).body.annotations.some((x) => x.id === lost.id), 'the Reader does not list it');
  });
  await check('a chapter that has another name in the new edition, with one more before it, keeps what you wrote in it', async () => {
    const id = (await api('GET', '/api/starters')).body.guide.workId, text = path.join(dir, 'books', id, 'text'), notes = path.join(dir, 'notes', id + '.jsonl'), were = fs.readFileSync(notes, 'utf8'); older(id);
    const names = fs.readdirSync(text).sort(), at = files.findIndex((f) => /notes\.md$/.test(f)), file = path.join(text, names[at]), t = JSON.parse(fs.readFileSync(file, 'utf8')); t.title = 'Jottings'; t.blocks = t.blocks.map((b, i) => (i ? b : { ...b, text: 'Jottings are nobody else’s business.' })); fs.writeFileSync(file, JSON.stringify(t)); fs.rmSync(path.join(text, names[1]));
    const meta = metaOf(id); fs.writeFileSync(path.join(dir, 'books', id, 'meta.json'), JSON.stringify({ ...meta, guideText: createHash('sha256').update(fs.readdirSync(text).sort().map((n) => fs.readFileSync(path.join(text, n), 'utf8')).join('\n')).digest('hex').slice(0, 12) })); assert.equal((await mark(t.blocks[0], 'nobody else’s business')).status, 201);
    const { body } = await api('POST', '/api/guide'), now = fs.readdirSync(text).sort().map((n) => JSON.parse(fs.readFileSync(path.join(text, n), 'utf8')))[at]; assert.equal(now.title, 'Notes'); assert.equal(body.moved?.[t.id], now.id, 'the bookmark goes to another chapter'); assert.equal(marks(id).at(-1).textId, now.id, 'the note goes to another chapter'); fs.writeFileSync(notes, were);
  });
  await check('an app that is older than the one the guide came with leaves it alone', async () => {
    const id = (await api('GET', '/api/starters')).body.guide.workId, file = path.join(dir, 'books', id, 'meta.json'), was = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(was), guide: 'from a later one', guideApp: '99.0.0' }));
    const { body } = await api('POST', '/api/guide'); assert.equal(body.work.guide, 'from a later one'); assert.equal(body.newer, undefined); assert.equal((await api('GET', '/api/starters')).body.guide.newer, false); fs.writeFileSync(file, was);
  });
  await check('a guide you have changed stays as it is; the new one stands beside it when you ask for it', async () => {
    const id = (await api('GET', '/api/starters')).body.guide.workId, now = metaOf(id).guide; older(id, { mine: true }); const yours = JSON.stringify(blocksOf(id)); assert.equal((await api('GET', '/api/starters')).body.guide.newer, true);
    const { body } = await api('POST', '/api/guide'); assert.equal(body.newer, true); assert.equal(body.work.id, id); assert.equal(JSON.stringify(blocksOf(id)), yours);
    const { body: two } = await api('POST', '/api/guide', { beside: true }); assert.notEqual(two.work.id, id); assert.equal(metaOf(two.work.id).guide, now); assert.equal(metaOf(id).guide, undefined, 'there are two guides'); assert.equal(metaOf(id).title, 'The Guide, as you changed it'); assert.equal(JSON.stringify(blocksOf(id)), yours); assert.equal(marks(id).length, 3);
    const after = (await api('GET', '/api/starters')).body.guide; assert.equal(after.workId, two.work.id); assert.equal(after.newer, false); fs.rmSync(path.join(dir, 'books', id), { recursive: true }); fs.rmSync(path.join(dir, 'notes', id + '.jsonl'));
  });
  await check('it is not in the graph until you mark something in it, and what is found in it comes after your own books', async () => {
    assert.equal((await api('POST', '/api/starters/walden')).status, 200); const id = (await api('GET', '/api/starters')).body.guide.workId, inGraph = async () => JSON.stringify((await api('GET', '/api/graph')).body).includes(id);
    assert.ok(!await inGraph(), 'it is in the graph'); const { hits } = (await api('GET', '/api/search?kind=passage&limit=60&q=books')).body, own = hits.map((x) => x.workId === id); assert.ok(own.includes(true) && own.includes(false), 'nothing to compare'); assert.ok(own.lastIndexOf(false) < own.indexOf(true), own.join());
    await mark(blocksOf(id).find((b) => b.text?.startsWith('Your books stand')), 'Your books stand'); assert.ok(await inGraph(), 'your mark is not in the graph');
  });
  await check('it is a book: every chapter, every word and every picture', async () => {
    const { works, texts: all } = await loadArchive(dir), book = works.find((w) => w.guide), texts = all.filter((t) => t.workId === book.id); assert.ok(book.guide && book.title && book.spineColor); assert.equal(texts.length, files.length);
    for (const [i, f] of files.entries()) { const text = read('guide/' + f), said = text.replace(/^!\[.*$/gm, '').replace(/[*`#]/g, '').split(/\s+/).filter(Boolean).join(' '), t = texts[i], got = [t.title, ...t.blocks.filter((b) => b.text && !/^(h|image)$/.test(b.kind)).map((b) => b.text)].join(' ').replace(/\s+/g, ' '); assert.equal(got, said, f); assert.equal(t.blocks.filter((b) => b.kind === 'image').length, setChapter(text).pictures.length, f); }
    const kept = fs.readdirSync(path.join(dir, 'books', book.id, 'assets')).filter((f) => /webp$/.test(f)); assert.equal(kept.length, fs.readdirSync(path.join(root, 'guide/pictures')).length, 'a picture nobody sees, or one that is missing'); assert.ok(kept.reduce((n, f) => n + fs.statSync(path.join(dir, 'books', book.id, 'assets', f)).size, 0) < 1.5e6, 'the pictures are too heavy');
  });
  await check('the same files make the same book', async () => assert.ok((await buildGuide()).equals(await buildGuide())));
  await check('the installed app has it too', () => assert.match(read('electron-builder.yml'), /^ {2}- guide\/\*\*\/\*$/m));
  await check('no agent looks for discoveries between the guide and your books', async () => { const { extractArchiveUnits } = await import('../server/connections/units.mjs'); const units = extractArchiveUnits(await loadArchive(dir)); assert.ok(units.length > 50); assert.ok(!JSON.stringify(units).includes('the-guide')); });
  await check('beside your writing nothing of it is shown, though you write the very words; what you noted in it is yours', async () => {
    const { findWhileWriting } = await import('../server/connections/while-writing.mjs'), { getIndexCache } = await import('../server/connections/passages.mjs'), { withArchiveIndex } = await import('../server/archive.mjs');
    const own = 'It cannot change a word of the book, or of yours, and it cannot hide who did it.'; assert.ok(all.includes(own), 'the guide no longer says this'); const { items } = await findWhileWriting(dir, { paragraph: 'The page then rearranges itself. ' + own }); assert.deepEqual(items.map((x) => x.ref), []);
    const { docs, book } = await withArchiveIndex(dir, async (idx) => ({ docs: [...getIndexCache(idx).docs.values()], book: idx.db.prepare("SELECT id FROM works WHERE title = 'The Guide'").get().id })); assert.deepEqual(docs.filter((d) => d.kind === 'book' && d.work_id === book), []); assert.ok(docs.some((d) => d.kind === 'book'), 'no book is left'); assert.ok(docs.some((d) => d.kind === 'note' && d.work_id === book), 'your note is not among them');
  });
  await check('every key in it is a key, and does what it says', () => {
    const keys = read('ui/js/everywhere.js') + read('ui/js/commands.js') + read('ui/js/places/reader.js') + read('ui/studio/keys.js'); const said = [...all.matchAll(/`([^`]+)`/g)].map((m) => m[1]); assert.ok(said.length > 25);
    const known = [...keys.matchAll(/'([^'\n]*)'/g)].flatMap((m) => [m[1], ...m[1].split(' ')]), reader = [.../^  reader: .*$/m.exec(keys)[0].matchAll(/\['([^']*)'/g)].flatMap((m) => m[1].split(' ')); // the Reader's letters are keys with Alt too
    for (const k of new Set(said)) assert.ok(known.includes(k) || k === 'Tab' || /^(Alt )?[1-6]$/.test(k) || /^Alt [A-Z]$/.test(k) && reader.includes(k.slice(4)), `${k} is no key`);
  });
  await check('on a Mac every key in it is a key too, and is written as a Mac has it', async () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform: 'MacIntel' } });
    const { altKey, keyLabel } = await import('../ui/js/commands.js').finally(() => (own ? Object.defineProperty(globalThis, 'navigator', own) : delete globalThis.navigator)); assert.equal(keyLabel('Alt C'), '⌃⌘ C');
    for (const k of new Set([...all.matchAll(/`([^`]+)`/g)].map((m) => m[1]))) { assert.ok(!/Alt|Ctrl/.test(keyLabel(k)), `${k} is written ${keyLabel(k)}`); const x = /^Alt (?:Shift )?([A-Z0-9])$/.exec(k)?.[1]; if (x) assert.equal(altKey({ key: x.toLowerCase(), code: (/\d/.test(x) ? 'Digit' : 'Key') + x, ctrlKey: true, metaKey: true }), x.toLowerCase(), `${keyLabel(k)} is the Mac’s own`); }
  });
  await check('every place has a chapter, and F1 opens it', async () => {
    const { chapters } = (await api('POST', '/api/guide')).body, about = [...read('ui/js/guide.js').matchAll(/(?:'([\w/-]+)'|\b(\w+)): '([\w-]+)'/g)].map((m) => [m[1] || m[2], m[3]]), places = [...read('ui/js/router.js').matchAll(/\{ id: '([\w-]+)', key/g)].map((m) => m[1]);
    for (const p of [...places, 'morning', 'settings', 'sources', 'questions', 'export']) assert.ok(about.some(([x]) => x === p), `F1 knows nothing about ${p}`); for (const [p, name] of about) assert.match(String(chapters[name]), /^t-the-guide-/, `${p}: there is no chapter ${name}`); assert.deepEqual(files.map((f) => f.slice(3, -3)).filter((n) => !about.some(([, x]) => x === n)), [], 'a chapter that no place leads to');
  });
  await check('what it calls by name is on the screen under that name', () => {
    const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.name === 'vendor' ? [] : e.isDirectory() ? walk(`${d}/${e.name}`) : /\.js$/.test(e.name) ? [`${d}/${e.name}`] : [])), ui = walk('ui').map(read).join('\n');
    const own = new Set(['Enter', 'Undo']); for (const name of new Set([...all.matchAll(/\*([^*\n]+)\*/g)].map((m) => m[1]))) assert.ok(own.has(name) || new RegExp(`['"\`>]${name}['"\`<]`).test(ui), `“${name}” is nowhere in the app`);
  });
  await check('it is plain: “you”, short paragraphs, no exclamation mark', () => { assert.ok(!/\b(she|her|hers|we|our|I)\b/.test(all.replace(/^!\[.*$/gm, '').replace(/`[^`]+`/g, ''))); assert.ok(!/!(?!\[)/.test(all)); for (const p of all.split(/\n{2,}/)) assert.ok(p.split(/\s+/).length < 95, p.slice(0, 60)); });
} finally { await srv.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
console.log('failed: ' + failed); process.exit(failed ? 1 : 0);
