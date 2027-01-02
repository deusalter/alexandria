#!/usr/bin/env node

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { mendExistingBook, recoverPendingMends, restoreBookAsItWas } from '../server/import/mend-existing.mjs';
import { passageNow } from '../server/import/same-words.mjs';
import { shelfOf } from '../server/scholar/quotations.mjs';
import { getExclusions, setExclusion } from '../server/memory/privacy.mjs';
import { getState, putState } from '../server/writes.mjs';

const execFileAsync = promisify(execFile);

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS: ${name}`); }
  catch (e) { failed++; console.log(`FAIL: ${name}: ${e.stack || e}`); }
}

async function seedBook(archiveDir, workId, { meta = {}, chapters = [], sourceText = 'ORIGINAL SOURCE BYTES' } = {}) {
  const bookDir = path.join(archiveDir, 'books', workId);
  const textDir = path.join(bookDir, 'text');
  await fs.mkdir(textDir, { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'notes'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, '.trash'), { recursive: true });
  await fs.writeFile(path.join(bookDir, 'source.txt'), sourceText, 'utf8');

  const fullMeta = {
    id: workId,
    title: meta.title || 'The Harbour Ledger',
    short: meta.short || 'The Harbour Ledger',
    author: meta.author || 'Clara Vance',
    kind: meta.kind || 'novel',
    language: meta.language || 'English',
    sourceFormat: 'txt',
    sourceHash: meta.sourceHash || `hash-${workId}`,
    textIds: chapters.map((c) => c.id),
    toc: chapters.map((c) => ({ label: c.title, textId: c.id, depth: 0, chars: c.blocks.reduce((s, b) => s + (b.text || '').length, 0) })),
    ...meta,
  };
  await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify(fullMeta, null, 2) + '\n', 'utf8');
  for (let i = 0; i < chapters.length; i++) {
    const ch = {
      words: chapters[i].blocks.reduce((s, b) => s + (b.text || '').split(/\s+/).filter(Boolean).length, 0),
      chars: chapters[i].blocks.reduce((s, b) => s + (b.text || '').length, 0),
      footnotes: [],
      ...chapters[i],
    };
    await fs.writeFile(path.join(textDir, `${String(i + 1).padStart(3, '0')}.json`), JSON.stringify(ch, null, 2) + '\n', 'utf8');
  }
  return bookDir;
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-mend-existing-'));

try {
  await check('Notes across a mended word, at its edges, and over a cut paragraph all land on the exact same words and restore cleanly after trash empty', async () => {
    const arch = path.join(root, 'arch1');
    const workId = 'w-harbour';
    const b1Text = 'She stood Wait\u00AC ing by the pier at 7 : 30 ; tlie \uFB01rst boat had not come.';
    const b2Text = 'Having had some time at my disposal in the harbour, I made search among the ledgers regarding the channel,';
    const b3Text = '2 THE HARBOUR LEDGER';
    const b4Text = 'it had struck me that some foreknowledge of the tides could hardly fail to matter.';
    const b5Text = '4 THE HARBOUR LEDGER';
    const b6Text = 'All day long we watched the boats along the coast.';
    const b7Text = '6 THE HARBOUR LEDGER';
    const b8Text = 'The night was calm and the tide turned before midnight.';

    const bookDir = await seedBook(arch, workId, {
      meta: { title: 'The Harbour Ledger', status: 'reading' },
      chapters: [{
        id: 't-harbour-1',
        title: 'Chapter 1',
        form: 'prose',
        blocks: [
          { id: 't-harbour-1:1', n: 1, kind: 'p', text: b1Text },
          { id: 't-harbour-1:2', n: 2, kind: 'p', text: b2Text },
          { id: 't-harbour-1:3', n: 3, kind: 'p', text: b3Text },
          { id: 't-harbour-1:4', n: 4, kind: 'p', text: b4Text },
          { id: 't-harbour-1:5', n: 5, kind: 'p', text: b5Text },
          { id: 't-harbour-1:6', n: 6, kind: 'p', text: b6Text },
          { id: 't-harbour-1:7', n: 7, kind: 'p', text: b7Text },
          { id: 't-harbour-1:8', n: 8, kind: 'p', text: b8Text },
        ],
      }],
    });

    const notes = [
      { id: 'a-1', workId, textId: 't-harbour-1', target: 't-harbour-1:1', start: 4, end: 26, quote: b1Text.slice(4, 26), note: 'My own margin note.' },
      { id: 'a-2', workId, textId: 't-harbour-1', target: 't-harbour-1:1', start: 16, end: 26, quote: b1Text.slice(16, 26), note: 'Starts on second half.' },
      { id: 'a-3', workId, textId: 't-harbour-1', target: 't-harbour-1:1', start: 4, end: 15, quote: b1Text.slice(4, 15), note: 'Ends on first half.' },
      { id: 'a-4', workId, textId: 't-harbour-1', target: 't-harbour-1:4', start: 0, end: 16, quote: b4Text.slice(0, 16), note: 'In second half of cut para.' },
      { id: 'a-5', workId, textId: 't-harbour-1', target: 't-harbour-1:2', start: b2Text.indexOf('regarding'), end: b2Text.length, to: 't-harbour-1:4', until: 16, quote: 'regarding the channel,\nit had struck me', note: 'Across cut paragraph.' },
    ];
    await fs.writeFile(path.join(arch, 'notes', `${workId}.jsonl`), notes.map((n) => JSON.stringify(n)).join('\n') + '\n', 'utf8');

    await putState(arch, { key: `place.${workId}`, value: { textId: 't-harbour-1', block: 't-harbour-1:4', at: 0 } });
    await putState(arch, { key: `bookmarks.${workId}`, value: [{ textId: 't-harbour-1', block: 't-harbour-1:4', label: 'Channel' }] });
    await setExclusion(arch, 't-harbour-1:4', true, { kind: 'block' });

    const res = await mendExistingBook(arch, workId);
    assert.equal(res.status, 'mended', JSON.stringify(res));
    assert.ok(res.count >= 6, JSON.stringify(res));
    assert.equal(res.notesMoved, 5);
    assert.equal(res.notesNotPlaceable, 0);

    assert.equal(await fs.readFile(path.join(bookDir, 'source.txt'), 'utf8'), 'ORIGINAL SOURCE BYTES');
    assert.ok(await fs.stat(path.join(bookDir, 'as-it-was.json.gz')));

    const ch = JSON.parse(await fs.readFile(path.join(bookDir, 'text', '001.json'), 'utf8'));
    assert.equal(ch.blocks[0].text, 'She stood Waiting by the pier at 7:30; the first boat had not come.');
    assert.equal(ch.blocks[1].id, 't-harbour-1:2');
    assert.ok(ch.blocks[1].text.includes('regarding the channel, it had struck me'), ch.blocks[1].text);
    assert.ok(ch.blocks.some((b) => b.id === 't-harbour-1:6' && b.text === b6Text));

    const mendedNotes = (await fs.readFile(path.join(arch, 'notes', `${workId}.jsonl`), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(mendedNotes[0].quote, 'stood Waiting by the');
    assert.equal(ch.blocks[0].text.slice(mendedNotes[0].start, mendedNotes[0].end), 'stood Waiting by the');
    assert.equal(mendedNotes[0].note, 'My own margin note.');
    assert.equal(mendedNotes[0].was.quote, b1Text.slice(4, 26));

    assert.equal(mendedNotes[1].quote, 'Waiting by the');
    assert.equal(ch.blocks[0].text.slice(mendedNotes[1].start, mendedNotes[1].end), 'Waiting by the');

    assert.equal(mendedNotes[2].quote, 'stood Waiting');
    assert.equal(ch.blocks[0].text.slice(mendedNotes[2].start, mendedNotes[2].end), 'stood Waiting');

    assert.equal(mendedNotes[3].target, 't-harbour-1:2');
    assert.equal(mendedNotes[3].quote, 'it had struck me');
    assert.equal(ch.blocks[1].text.slice(mendedNotes[3].start, mendedNotes[3].end), 'it had struck me');

    assert.equal(mendedNotes[4].target, 't-harbour-1:2');
    assert.equal(mendedNotes[4].to, undefined);
    assert.equal(mendedNotes[4].quote, 'regarding the channel, it had struck me');
    assert.equal(ch.blocks[1].text.slice(mendedNotes[4].start, mendedNotes[4].end), 'regarding the channel, it had struck me');

    const { state: st } = await getState(arch);
    assert.equal(st[`place.${workId}`].block, 't-harbour-1:2');
    assert.equal(st[`bookmarks.${workId}`][0].block, 't-harbour-1:2');

    const priv = await getExclusions(arch);
    assert.ok(priv.items.some((e) => e.ref === 't-harbour-1:2'), 'joined paragraph must be closed when one half was closed');

    const found = passageNow({ block: 't-harbour-1:1', start: 10, quote: 'Wait\u00AC ing' }, await shelfOf(arch)(workId));
    assert.ok(found && found.quote === 'Waiting', JSON.stringify(found));

    await fs.rm(path.join(arch, '.trash'), { recursive: true, force: true });
    await fs.mkdir(path.join(arch, '.trash'), { recursive: true });

    mendedNotes[0].note = 'A later thought.';
    mendedNotes.push({ id: 'a-new', target: 't-harbour-1:1', start: 10, end: 17, quote: 'Waiting', note: 'Later.' });
    await fs.writeFile(path.join(arch, 'notes', workId + '.jsonl'), mendedNotes.map(n => JSON.stringify(n)).join('\n') + '\n');
    await restoreBookAsItWas(arch, workId);
    const restoredCh = JSON.parse(await fs.readFile(path.join(bookDir, 'text', '001.json'), 'utf8'));
    assert.equal(restoredCh.blocks[0].text, b1Text);
    assert.equal(restoredCh.blocks.length, 8);
    const restoredNotes = (await fs.readFile(path.join(arch, 'notes', `${workId}.jsonl`), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(restoredNotes[0].note, 'A later thought.');
    assert.equal(restoredNotes.at(-1).note, 'Later.');
    assert.equal(restoredNotes.at(-1).quote, 'Wait\u00ac ing');
    assert.equal(restoredNotes[0].quote, b1Text.slice(4, 26));
    assert.equal(restoredNotes[3].target, 't-harbour-1:4');
    const restoredMeta = JSON.parse(await fs.readFile(path.join(bookDir, 'meta.json'), 'utf8'));
    assert.equal(restoredMeta.scanMended, undefined);
    assert.equal(restoredMeta.scanMendedDeclined, true);
    const restoredPriv = await getExclusions(arch);
    assert.ok(!restoredPriv.items.some((e) => e.ref === 't-harbour-1:2'), 'added exclusion removed on As it was');
  });

  await check('Unplaceable note blocks mending of that chapter only; read-only store reference refuses cut-paragraph join', async () => {
    const arch = path.join(root, 'arch2');
    const workId = 'w-guard';
    const bookDir = await seedBook(arch, workId, {
      chapters: [
        {
          id: 't-guard-1',
          title: 'Chapter 1',
          form: 'prose',
          blocks: [{ id: 't-guard-1:1', n: 1, kind: 'p', text: 'He was Wait\u00AC ing by the door.' }],
        },
        {
          id: 't-guard-2',
          title: 'Chapter 2',
          form: 'prose',
          blocks: [
            { id: 't-guard-2:1', n: 1, kind: 'p', text: 'We walked down the long lane toward the cold river and noticed' },
            { id: 't-guard-2:2', n: 2, kind: 'p', text: 'that Wait\u00AC ing beside the stone wall was useless.' },
          ],
        },
      ],
    });
    await fs.writeFile(path.join(arch, 'notes', `${workId}.jsonl`), JSON.stringify({
      id: 'a-bad', workId, textId: 't-guard-1', target: 't-guard-1:1', start: 0, end: 20, quote: 'words that are not here at all',
    }) + '\n', 'utf8');
    await fs.mkdir(path.join(arch, 'summons'), { recursive: true });
    await fs.writeFile(path.join(arch, 'summons', 's-1.json'), JSON.stringify({ id: 's-1', anchor: { block: 't-guard-2:2' } }), 'utf8');

    const res = await mendExistingBook(arch, workId);
    assert.equal(res.status, 'mended');
    assert.equal(res.chaptersMended, 1, 'only safe chapter 2 should be mended');
    assert.equal(res.notesNotPlaceable, 1);

    const ch1 = JSON.parse(await fs.readFile(path.join(bookDir, 'text', '001.json'), 'utf8'));
    assert.equal(ch1.blocks[0].text, 'He was Wait\u00AC ing by the door.', 'chapter 1 untouched because its note could not be placed');

    const ch2 = JSON.parse(await fs.readFile(path.join(bookDir, 'text', '002.json'), 'utf8'));
    assert.equal(ch2.blocks.length, 2, 'cut-paragraph join refused because summons references second block');
    assert.equal(ch2.blocks[1].text, 'that Waiting beside the stone wall was useless.');
  });

  await check('Crash recovery rolls back half-mended book completely; poetry/plays/guides stay untouched; CLI script prints numbers only', async () => {
    const arch = path.join(root, 'arch3');
    const brokenDir = await seedBook(arch, 'w-broken', {
      chapters: [{ id: 't-broken-1', title: 'Ch 1', form: 'prose', blocks: [{ id: 't-broken-1:1', n: 1, kind: 'p', text: 'He was Wait\u00AC ing here.' }] }],
    });
    await seedBook(arch, 'w-poem', {
      meta: { kind: 'poetry', title: 'Secret Poem Title' },
      chapters: [{ id: 't-poem-1', title: 'Poem', form: 'prose', blocks: [{ id: 't-poem-1:1', n: 1, kind: 'p', text: 'Wait\u00AC ing in verse' }] }],
    });
    await seedBook(arch, 'w-guide', {
      meta: { guide: true, title: 'Private Guide Title' },
      chapters: [{ id: 't-guide-1', title: 'Guide', form: 'prose', blocks: [{ id: 't-guide-1:1', n: 1, kind: 'p', text: 'Wait\u00AC ing in guide' }] }],
    });
    await seedBook(arch, 'w-clean', {
      meta: { title: 'Clean Book Title' },
      chapters: [{ id: 't-clean-1', title: 'Ch 1', form: 'prose', blocks: [{ id: 't-clean-1:1', n: 1, kind: 'p', text: 'Nothing broken at all here.' }] }],
    });

    const { stdout: dryOut } = await execFileAsync(process.execPath, [path.resolve('scripts/mend-archive.mjs'), arch, '--dry-run']);
    const dryJson = JSON.parse(dryOut);
    assert.equal(dryJson.booksLookedAt, 4);
    assert.equal(dryJson.booksMended, 1);
    assert.equal(dryJson.leftAlone.poetry, 1);
    assert.equal(dryJson.leftAlone.guide, 1);
    assert.equal(dryJson.leftAlone.clean, 1);
    for (const secret of ['Secret Poem', 'Private Guide', 'Clean Book', 'w-broken', 'Waiting']) {
      assert.ok(!dryOut.includes(secret), `CLI output leaked ${secret}: ${dryOut}`);
    }

    assert.equal((await mendExistingBook(arch, 'w-broken', { cancelled: () => true })).why, 'busy');
    assert.equal(await fs.stat(path.join(brokenDir, 'as-it-was.json.gz')).catch(() => null), null);
    await mendExistingBook(arch, 'w-broken');
    await fs.writeFile(path.join(brokenDir, '.mend-journal.json'), JSON.stringify({ phase: 'swapping', workId: 'w-broken' }), 'utf8');
    await fs.writeFile(path.join(brokenDir, 'text', '001.json'), '{"id":"t-broken-1","blocks":[{"id":"t-broken-1:1","text":"HALF MIXTURE"}]}', 'utf8');

    const recovered = await recoverPendingMends(arch);
    assert.equal(recovered, 1);
    const afterCrash = JSON.parse(await fs.readFile(path.join(brokenDir, 'text', '001.json'), 'utf8'));
    assert.equal(afterCrash.blocks[0].text, 'He was Wait\u00AC ing here.', 'crash recovery restores complete old book, never a mixture');
  });

} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
