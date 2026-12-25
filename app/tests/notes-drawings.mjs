#!/usr/bin/env node
// Excalidraw drawings among your notes: what stands in their files is read as Obsidian's plugin wrote it, search and the
// lists have their words and nothing of the rest, and no file is changed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.mjs';
import { getActiveArchiveIndex } from '../server/index-db.mjs';
import { parseLinkedNoteContent } from '../server/connections/linked-notes.mjs';
import { readAllowedLinkedNote } from '../server/memory/linked-notes.mjs';
import { drawnWords, isDrawing, leadsTo, readDrawing, unpressed, wordsOnly } from '../ui/js/mind/drawing-read.js';
import { asNote, DRAWINGS, pressed, writeDrawings } from './fixtures/drawings.mjs';

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log('PASS ' + name);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name} — ${e.message.replace(/\s+/g, ' ').slice(0, 600)}`);
  }
};
const all = DRAWINGS(),
  main = 'Drawings/What everybody wants.excalidraw.md',
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-drawings-')),
  notes = path.join(root, 'memory', 'notes');
writeDrawings(notes);
const before = Object.fromEntries(Object.keys(all).map(p => [p, fs.readFileSync(path.join(notes, p), 'utf8')]));
let app = null;

try {
  await check('what lz-string pressed together is read letter for letter', () => {
    assert.equal(unpressed('BYUwNmD2A0AECWsCGBbZtDUzkA=='), 'hello, i am a 猫'); // from lz-string's own checks
    for (const s of ['a', 'aaaaaaaaaaaa', 'Größe — 潮水 “x” 🌊', JSON.stringify(Array.from({ length: 3000 }, (_, i) => (i * 7919) % 1013))]) assert.equal(unpressed(pressed(s)), s);
    assert.equal(unpressed(pressed('Low water. '.repeat(40)).replace(/(.{64})/g, '$1\n\n')), 'Low water. '.repeat(40), 'in lines');
    for (const s of ['', 'nonsense!', 'N4KA', '====']) assert.equal(typeof (unpressed(s) ?? ''), 'string', s);
  });
  await check('a drawing is read, pressed together or not, and one that is torn is none', () => {
    const it = readDrawing(all[main]);
    assert.deepEqual([it.elements.length, it.elements.some(e => e.isDeleted), [...it.files.values()], it.words], [18, false, ['[[harbour.png]]'], '']);
    const by = id => it.elements.find(e => e.id === id);
    assert.deepEqual([leadsTo(by('maratextAA')), leadsTo(by('ledgerbox1')), leadsTo(by('titletext1'))], ['The ledger', 'The ledger', null]);
    assert.equal(readDrawing(all['Drawings/Rope.excalidraw.md']).words, 'Rope is coiled with the sun. See [[The ledger]].');
    assert.equal(readDrawing(all['Drawings/Old way.excalidraw']).ground, '#fff9db');
    for (const s of [all['Drawings/Torn.excalidraw.md'], all['The ledger.md'], '', '{}', '{"elements":3}', '---\nexcalidraw-plugin: parsed\n---\n']) assert.equal(readDrawing(s), null, s.slice(0, 40));
  });
  await check('a note that got another name is called by it in the drawing', () => {
    const text = all[main].replace('wants [[The ledger|the ledger]] ^maratextAA', 'wants [[The book of debts|the ledger]] ^maratextAA'),
      e = readDrawing(text).elements.find(x => x.id === 'maratextAA');
    assert.equal(leadsTo(e), 'The book of debts');
  });
  await check('only its words are left, each in its place', () => {
    const text = all[main],
      words = wordsOnly(text);
    assert.equal(words.length, text.length);
    for (const m of words.matchAll(/\S+/g)) assert.equal(text.slice(m.index, m.index + m[0].length), m[0]);
    assert(!/Excalidraw Data|EXCALIDRAW|compressed|\^titletext1|harbour\.png|%%/.test(words), words.replace(/\s+/g, ' '));
    assert(wordsOnly(text, { links: true }).includes('[[harbour.png]]'));
    assert(!wordsOnly(all['Drawings/Rope.excalidraw.md'], { own: true }).includes('Coiled'));
    assert.equal(wordsOnly(all['The ledger.md']), all['The ledger.md'], 'any other note is what it is');
    assert(isDrawing(text) && !isDrawing('excalidraw-plugin: parsed\n'));
  });
  app = await startServer({ archiveDir: root, port: 0 });
  const get = async url => (await fetch(`http://127.0.0.1:${app.port}${url}`, { headers: { 'X-Alexandria-Token': app.token } })).json();
  await getActiveArchiveIndex(root).sync({ force: true });
  const list = async (q = '') => (await get('/api/notes/list?limit=50&q=' + encodeURIComponent(q))).notes;
  await check('in the lists it has its name, and begins with your words or those in it', async () => {
    const by = Object.fromEntries((await list()).map(n => [n.path, n]));
    assert.deepEqual([by[main].title, by['Drawings/Rope.excalidraw.md'].title], ['What everybody wants', 'Rope']);
    assert(by[main].opening.startsWith('Mara wants [[The ledger|the ledger]] · The ledger · The light · The keeper, who says nothing'), by[main].opening);
    assert.equal(by['Drawings/Rope.excalidraw.md'].opening, 'Rope is coiled with the sun. See [[The ledger]]. · Coiled to the left');
    assert.equal(by['Drawings/Rope.excalidraw.md'].words, 13);
  });
  await check('search finds it by its words and by nothing else in its file', async () => {
    assert.deepEqual((await list('keeper')).map(n => n.path), [main]);
    for (const q of ['decompress', 'appState', 'strokeColor', 'maratextAA']) assert.deepEqual((await list(q)).map(n => n.path), [], q);
    const hits = (await get('/api/search?q=keeper&limit=20')).hits.filter(x => x.relPath === main);
    assert.deepEqual(hits.map(x => x.title), ['What everybody wants']);
  });
  await check('what it leads to and what it shows are links of it, and a link finds it by both its names', async () => {
    const { note } = await get('/api/notes/file?path=' + encodeURIComponent(main));
    const to = new Set(note.outgoingLinks.concat(note.embeds || []).map(l => l.resolvedPath));
    assert(to.has('The ledger.md') && to.has('harbour.png'), [...to].join());
    assert.equal((await get('/api/notes/resolve?target=' + encodeURIComponent('What everybody wants.excalidraw'))).resolvedPath, main);
    const from = (await get('/api/notes/file?path=' + encodeURIComponent('The ledger.md'))).note.backlinks.map(l => [l.title, l.text.trim(), l.text.slice(l.start, l.end)]);
    assert.deepEqual(from, [['Rope', 'See [[The ledger]].', '[[The ledger]]'], ['What everybody wants', 'wants [[The ledger|the ledger]]', '[[The ledger|the ledger]]']], 'what is said beside the note it leads to');
  });
  await check('its lines go to no agent and into no connection, only its words', async () => {
    const { note } = await readAllowedLinkedNote(root, main, [], null);
    assert(note.content.includes('The keeper, who\nsays nothing') && !/compressed|\^\w{8}|⚠/.test(note.content), note.content);
    const said = parseLinkedNoteContent(asNote([], { before: 'The rope is coiled with the sun because my grandmother said that it must always be so.' }), 'Rope.excalidraw.md');
    assert.deepEqual([said.title, said.paras.map(p => p.text)], ['Rope', ['The rope is coiled with the sun because my grandmother said that it must always be so.']]);
    assert(drawnWords(all[main]).length < 600);
  });
  await check('no file was changed', () => {
    for (const [p, text] of Object.entries(before)) assert.equal(fs.readFileSync(path.join(notes, p), 'utf8'), text, p);
  });
  await check('a note it leads to gets another name: the links in its file follow, and what is drawn is not touched', async () => {
    const moved = await fetch(`http://127.0.0.1:${app.port}/api/notes/move`, { method: 'POST', headers: { 'X-Alexandria-Token': app.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'The ledger.md', to: 'The book of debts.md' }) });
    assert.equal(moved.status, 200);
    const now = fs.readFileSync(path.join(notes, main), 'utf8');
    assert.equal(now, before[main].replace('[[The ledger|the ledger]]', '[[The book of debts|the ledger]]').replace('ledgerbox1: [[The ledger]]', 'ledgerbox1: [[The book of debts]]'));
    assert.notEqual(now, before[main]);
    const { elements } = readDrawing(now);
    assert.deepEqual(['maratextAA', 'ledgerbox1'].map(id => leadsTo(elements.find(e => e.id === id))), ['The book of debts', 'The book of debts']);
  });
} finally {
  await app?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
console.log('failed: ' + failed);
process.exit(failed ? 1 : 0);
