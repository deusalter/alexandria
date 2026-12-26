#!/usr/bin/env node
// Tests for saved-page *_files/ skipping in folder & queued folder imports,
// and plain-text narrow hard-wrapped prose vs real verse classification.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { importFolder } from '../server/import/folder.mjs';
import { importTextBuffer } from '../server/import/text.mjs';
import { getImportQueue, closeImportQueue } from '../server/import/queue.mjs';

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n`, err?.stack || err);
  }
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-text-folder-'));
  const archiveDir = path.join(tmpRoot, 'archive');
  const queueArchiveDir = path.join(tmpRoot, 'queue-archive');
  const savedDir = path.join(tmpRoot, 'saved-pages');

  try {
    await fs.mkdir(archiveDir, { recursive: true });
    await fs.mkdir(queueArchiveDir, { recursive: true });
    await fs.mkdir(savedDir, { recursive: true });

    await check('folder import and queued folder import skip browser saved-page *_files/ asset folders while keeping unrelated *_files folders', async () => {
      // Saved HTML page with companion _files/ containing ad/iframe HTML subframes
      await fs.writeFile(
        path.join(savedDir, 'Harbour Essay.html'),
        '<!doctype html><html><head><title>Harbour Essay</title></head><body><h1>Harbour Essay</h1><p>A real saved page about tides and stone breakwaters along the northern coast.</p></body></html>',
        'utf8'
      );
      await fs.mkdir(path.join(savedDir, 'Harbour Essay_files'), { recursive: true });
      await fs.writeFile(
        path.join(savedDir, 'Harbour Essay_files', 'ad-frame.html'),
        '<!doctype html><html><head><title>Ad Frame</title></head><body><p>Tracker subframe content that must never become a book.</p></body></html>',
        'utf8'
      );

      // Localized Firefox/Chrome companion folder (German -Dateien) beside .htm
      await fs.writeFile(
        path.join(savedDir, 'Bericht.htm'),
        '<!doctype html><html><head><title>Bericht</title></head><body><h1>Bericht</h1><p>Ein echter gespeicherter Artikel.</p></body></html>',
        'utf8'
      );
      await fs.mkdir(path.join(savedDir, 'Bericht-Dateien'), { recursive: true });
      await fs.writeFile(
        path.join(savedDir, 'Bericht-Dateien', 'widget.html'),
        '<!doctype html><html><body><p>Sidebar subframe.</p></body></html>',
        'utf8'
      );

      // A real non-HTML book placed inside a companion _files/ folder must NOT be silently dropped
      await fs.writeFile(
        path.join(savedDir, 'Harbour Essay_files', 'Companion Notes.txt'),
        'Companion Notes\n\nReal notes placed beside the saved page assets.\n',
        'utf8'
      );

      // Unrelated folder ending in _files with NO sibling HTML file must STILL be imported!
      await fs.mkdir(path.join(savedDir, 'study_files'), { recursive: true });
      await fs.writeFile(
        path.join(savedDir, 'study_files', 'notes.txt'),
        'Field Notes\n\nA genuine plain text book sitting inside a folder named study_files.\n',
        'utf8'
      );

      const res = await importFolder(archiveDir, savedDir, { allowOutsideArchive: true });
      const names = res.imported.map((x) => x.filename).sort();
      assert.deepEqual(
        names,
        ['Bericht.htm', 'Harbour Essay.html', 'Harbour Essay_files/Companion Notes.txt', 'study_files/notes.txt'],
        `Expected saved-page HTML subframes skipped and real books kept, got ${JSON.stringify(names)}`
      );
      assert.equal(res.failed.length, 0);

      // Same check through ImportQueue.enqueueFolder (which stores basenames in item.filename)
      const q = getImportQueue(queueArchiveDir);
      const enq = await q.enqueueFolder(savedDir, { allowOutsideArchive: true });
      const qNames = enq.items.map((x) => x.filename).sort();
      assert.deepEqual(
        qNames,
        ['Bericht.htm', 'Companion Notes.txt', 'Harbour Essay.html', 'notes.txt'],
        `Queued folder import must also skip saved-page HTML subframes, got ${JSON.stringify(qNames)}`
      );
      closeImportQueue(queueArchiveDir);
    });

    await check('plain text narrow hard-wrapped prose (<45 columns) imports as prose paragraphs while true verse stays verse', async () => {
      const txt = [
        'Narrow Column Prose',
        'by Clara Vance',
        '',
        'Call me Ishmael. Some years ago—never',
        'mind how long precisely—having little',
        'or no money in my purse, and nothing',
        'particular to interest me on shore, I',
        'thought I would sail about a little',
        'and see the watery part of the world.',
        '',
        'The captain stood upon the narrow',
        'stone pier and watched the dark',
        'fog drift inward from the channel.',
        '',
        'He walked down the narrow lane toward',
        'London before noon, carrying only the',
        'small brass compass that his father',
        'had left on the shelf beside the door.',
        '',
        '    When the tide turned along the reef,',
        '    we pulled the lantern down at once',
        '    and carried it back to the stone',
        '    shed before the storm arrived.',
        '',
        'Whose woods these are I think I know.',
        'His house is in the village though;',
        'He will not see me stopping here',
        'To watch his woods fill up with snow.',
        '',
        'in the quiet morning',
        'rain falls',
        'slowly on the roof',
        'and we listen',
        '',
      ].join('\n');

      const res = await importTextBuffer(archiveDir, Buffer.from(txt, 'utf8'), 'narrow-prose.txt');
      const chPath = path.join(archiveDir, 'books', res.work.id, 'text', '001.json');
      const ch = JSON.parse(await fs.readFile(chPath, 'utf8'));
      const blocks = ch.blocks;

      const ishmael = blocks.find((b) => b.text.includes('Call me Ishmael'));
      assert.ok(ishmael, 'Missing 38-col Moby-Dick paragraph');
      assert.equal(ishmael.kind, 'p', `Expected 38-col narrow prose as kind=p, got ${ishmael.kind}`);

      const captain = blocks.find((b) => b.text.includes('The captain stood'));
      assert.ok(captain, 'Missing 34-col paragraph');
      assert.equal(captain.kind, 'p', `Expected 34-col narrow prose as kind=p, got ${captain.kind}`);

      const london = blocks.find((b) => b.text.includes('London before noon'));
      assert.ok(london, 'Missing 37-col proper-noun paragraph');
      assert.equal(london.kind, 'p', `Expected 37-col narrow prose with proper noun as kind=p, got ${london.kind}`);

      const indentedQuote = blocks.find((b) => b.text.includes('When the tide turned'));
      assert.ok(indentedQuote, 'Missing indented narrow prose blockquote');
      assert.equal(indentedQuote.kind, 'quote', `Expected indented narrow prose as kind=quote, got ${indentedQuote.kind}`);

      const frost = blocks.find((b) => b.text.includes('Whose woods these are'));
      assert.ok(frost, 'Missing rhymed verse stanza');
      assert.equal(frost.kind, 'verse', `Expected capitalized rhymed verse to stay kind=verse, got ${frost.kind}`);
      assert.equal(frost.lines.length, 4);

      const freeVerse = blocks.find((b) => b.text.includes('in the quiet morning'));
      assert.ok(freeVerse, 'Missing lowercase free verse stanza');
      assert.equal(freeVerse.kind, 'verse', `Expected variable-length lowercase free verse to stay kind=verse, got ${freeVerse.kind}`);
      assert.equal(freeVerse.lines.length, 4);
    });

    await check('lowercase poems, songs, and doubtful 4-line stanzas keep their line breaks as verse', async () => {
      const songsTxt = [
        'My Songs',
        '',
        'you are my sunshine my only sunshine',
        'you make me happy when skies are grey',
        'you never know dear how much i love you',
        "please don't take my sunshine away",
        '',
        'the rain came down on the tin roof',
        'and nobody in the house would say',
        'what we had all been waiting for',
        'so the kettle went on again',
        '',
        'the king sits in his hall tonight,',
        'and drinks the blood-red wine,',
        'where shall i find a sailor bold',
        'to sail this ship of mine?',
        '',
        'i carry the morning in my hands',
        'like water from a shallow well',
        'and walk it slowly to your door',
        'before the heat can drink it all',
        '',
        'there is a house beside the water',
        'where my mother kept the keys.',
        'nobody lives there now but swallows',
        'and the smell of winter apples',
        '',
        'The rain came down on the tin roof',
        'and nobody in the house would say',
        'what we had all been waiting for,',
        'so the kettle went on again.',
        '',
      ].join('\n');

      const res = await importTextBuffer(archiveDir, Buffer.from(songsTxt, 'utf8'), 'songs.txt');
      const ch = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
      const stanzas = ch.blocks.filter((b) => b.kind === 'verse');
      assert.equal(
        stanzas.length,
        6,
        `Expected all 6 poem/song stanzas to remain kind=verse, got kinds=${JSON.stringify(ch.blocks.map((b) => [b.kind, b.text.slice(0, 24)]))}`
      );
      for (const st of stanzas) {
        assert.equal(st.lines.length, 4, `Expected 4 lines preserved in stanza: ${st.text}`);
      }
    });
  } finally {
    closeImportQueue(queueArchiveDir);
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`import-text-folder: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
