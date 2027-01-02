#!/usr/bin/env node
// Tests for Item 1 (book link resolution, chapter matching, duplicate-book tie-breaking,
// backlinks, and left-out / privacy enforcement).
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { setBookLeftOut } from '../server/memory/book-left-out.mjs';
import { readAllowedLinkedNote } from '../server/memory/linked-notes.mjs';
import { getBookBacklinks, resolveBookFromData, resolveBookLink } from '../server/notes/book-links.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { createNote, getNote } from '../server/notes/store.mjs';
import { createSampleEpub, importEpubApi } from './ui-harness.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

await check('resolveBookFromData matches full title, subtitle-stripped title, duplicate-book reading tie-breaker, and chapters', () => {
  const works = [
    { id: 'w-moby', title: 'Moby-Dick; or, The Whale', short: 'Moby-Dick', author: 'Herman Melville', status: 'reading' },
    { id: 'w-essays-a', title: 'Collected Essays', short: 'Collected Essays', author: 'Alice North', year: 1920, status: 'unread' },
    { id: 'w-essays-b', title: 'Collected Essays', short: 'Collected Essays', author: 'Bernard South', year: 1954, status: 'unread' },
    { id: 'w-odyssey-a', title: 'The Odyssey', short: 'The Odyssey', author: 'Homer (trans. A)', status: 'unread' },
    { id: 'w-odyssey-b', title: 'The Odyssey', short: 'The Odyssey', author: 'Homer (trans. B)', status: 'reading' },
  ];
  const textsByWork = new Map([
    ['w-moby', [
      { id: 't-moby-1', work_id: 'w-moby', n: 1, title: 'Chapter 1. Loomings', label: 'Chapter 1' },
      { id: 't-moby-2', work_id: 'w-moby', n: 2, title: 'Chapter 2. The Carpet-Bag', label: 'Chapter 2' },
    ]],
  ]);
  const headingsByWork = new Map();

  // Exact title and subtitle-stripped title both resolve
  assert.equal(resolveBookFromData(works, textsByWork, headingsByWork, 'Moby-Dick; or, The Whale')?.book?.workId, 'w-moby');
  assert.equal(resolveBookFromData(works, textsByWork, headingsByWork, 'Moby-Dick')?.book?.workId, 'w-moby');

  // Chapter link resolves stripped chapter name and chapter number
  const ch = resolveBookFromData(works, textsByWork, headingsByWork, 'Moby-Dick#The Carpet-Bag');
  assert.equal(ch?.book?.workId, 'w-moby');
  assert.equal(ch?.book?.textId, 't-moby-2');
  assert.equal(resolveBookFromData(works, textsByWork, headingsByWork, 'Moby-Dick#Chapter 1')?.book?.textId, 't-moby-1');

  // Duplicate titles: single book with status=reading wins
  assert.equal(resolveBookFromData(works, textsByWork, headingsByWork, 'The Odyssey')?.book?.workId, 'w-odyssey-b');

  // Duplicate titles with none being read -> ambiguous with candidates
  const amb = resolveBookFromData(works, textsByWork, headingsByWork, 'Collected Essays');
  assert.equal(amb?.status, 'ambiguous');
  assert.equal(amb?.book, null);
  assert.equal(amb?.bookCandidates?.length, 2);

  // Path-like targets never match books
  assert.equal(resolveBookFromData(works, textsByWork, headingsByWork, 'Folder/Moby-Dick'), null);
});

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-book-links-'));
let srv = null;
try {
  await ensureArchiveLayout(tmp);
  srv = await startServer({ archiveDir: tmp, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token };

  const { work: moby } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Moby-Dick; or, The Whale',
      author: 'Herman Melville',
      chapters: [
        { title: 'Loomings', body: ['Call me Ishmael. Some years ago—never mind how long precisely.'] },
        { title: 'The Carpet-Bag', body: ['I stuffed a shirt or two into my old carpet-bag and started for Cape Horn.'] },
      ],
    }),
    'moby.epub',
    srv.token,
  );
  const textsRes = await (await fetch(`${base}/api/works/${moby.id}/texts`, { headers })).json();
  const texts = textsRes.texts || textsRes;
  const ch2 = texts.find((t) => /Carpet-Bag/i.test(t.title || t.label)) || texts[1];

  await createNote(tmp, {
    title: 'Reading Log',
    content: 'Reading [[Moby-Dick]] and especially [[Moby-Dick#The Carpet-Bag]].\nAlso [[Does Not Exist]].\n',
  });

  await check('/api/notes/resolve resolves book and chapter when no note exists, and a note of the same name wins', async () => {
    const r1 = await (await fetch(`${base}/api/notes/resolve?target=${encodeURIComponent('Moby-Dick')}`, { headers })).json();
    assert.equal(r1.status, 'book');
    assert.equal(r1.book?.workId, moby.id);

    const r2 = await (await fetch(`${base}/api/notes/resolve?target=${encodeURIComponent('Moby-Dick#The Carpet-Bag')}`, { headers })).json();
    assert.equal(r2.status, 'book');
    assert.equal(r2.book?.workId, moby.id);
    assert.equal(r2.book?.textId, ch2.id);

    // Outgoing links on getNote carry book metadata
    const note = await getNote(tmp, 'Reading Log.md');
    const mobyLink = note.outgoingLinks.find((l) => l.target === 'Moby-Dick' && !l.heading);
    const chLink = note.outgoingLinks.find((l) => l.target === 'Moby-Dick' && l.heading === 'The Carpet-Bag');
    assert.equal(mobyLink?.book?.workId, moby.id);
    assert.equal(chLink?.book?.textId, ch2.id);

    // Backlinks endpoint surfaces Reading Log for Moby-Dick
    const blRes = await (await fetch(`${base}/api/works/${moby.id}/backlinks`, { headers })).json();
    assert.ok(blRes.backlinks.some((b) => b.path === 'Reading Log.md'), `expected Reading Log backlink: ${JSON.stringify(blRes)}`);

    // Left-out note stays out when respectLeftOut is true (same rule as agent answers)
    await setBookLeftOut(tmp, moby.id, { ref: 'note:Reading Log.md', kind: 'note', label: 'Reading Log', leaveOut: true });
    const filtered = await getBookBacklinks(tmp, moby.id, { respectLeftOut: true });
    assert.equal(filtered.backlinks.length, 0, 'left-out note must stay out of agent book backlinks');

    // Privacy exclusion on the book scrubs the book link from readAllowedLinkedNote
    await fs.mkdir(path.join(tmp, 'privacy'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'privacy', 'exclusions.json'), JSON.stringify({
      version: 1,
      items: [{ ref: moby.id, kind: 'work', label: 'Moby-Dick' }],
    }));
    const allowed = await readAllowedLinkedNote(tmp, 'Reading Log.md', {
      exclusions: { version: 1, items: [{ ref: moby.id, kind: 'work', label: 'Moby-Dick' }] },
    });
    assert.ok(!allowed.note.content.includes('[[Moby-Dick]]'), `excluded book link must be scrubbed: ${allowed.note.content}`);

    // Now create a note called Moby-Dick.md -> note wins over the book
    await createNote(tmp, { title: 'Moby-Dick', content: 'My own note about the novel.\n' });
    const r3 = await (await fetch(`${base}/api/notes/resolve?target=${encodeURIComponent('Moby-Dick')}&sync=1`, { headers })).json();
    assert.equal(r3.resolvedPath, 'Moby-Dick.md');
    assert.equal(r3.book, undefined);

    // Direct helper still resolves book when called directly
    const direct = await resolveBookLink(tmp, 'Moby-Dick');
    assert.equal(direct?.book?.workId, moby.id);
  });
} finally {
  if (srv) await srv.close().catch(() => {});
  closeAllNoteIndexes();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
