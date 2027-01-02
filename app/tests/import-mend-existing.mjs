#!/usr/bin/env node

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { mendExistingBook, recoverPendingMends, restoreBookAsItWas } from '../server/import/mend-existing.mjs';
import { updateWorkMeta } from '../server/import/works.mjs';
import { startServer } from '../server/index.mjs';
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

  await check('Interrupting before every single write finishes cleanly at next start, never applies twice, copies prior text & marks to .trash/, and shifts at/mid.at/bookmarks/further', async () => {
    const steps = ['chapter:001.json', 'meta', 'notes', 'state:place.w-stop', 'state:bookmarks.w-stop', 'remove-plan'];
    const b1 = 'She stood Wait\u00AC ing, fanning themselves by the pier while waiting on the steps.';
    const b2 = 'Another wait\u00AD ing lamp burned near the dock.';
    const makeFixture = async (dir) => {
      await seedBook(dir, 'w-stop', {
        meta: { title: 'The Pier' },
        chapters: [{
          id: 't-stop-1',
          title: 'Chapter 1',
          form: 'prose',
          blocks: [
            { id: 't-stop-1:1', n: 1, kind: 'p', text: b1 },
            { id: 't-stop-1:2', n: 2, kind: 'p', text: b2 },
          ],
        }],
      });
      const marks = [
        { id: 'm-1', workId: 'w-stop', textId: 't-stop-1', target: 't-stop-1:1', start: 4, end: 20, quote: b1.slice(4, 20), note: 'User note stays.' },
        {
          id: 'm-2', workId: 'w-stop', textId: 't-stop-1', target: 't-stop-1:1', start: 10, end: 28,
          further: [{ block: 't-stop-1:2', start: 8, end: 22 }],
          quote: `${b1.slice(10, 28)}\n\n${b2.slice(8, 22)}`,
          note: 'Multi-para note stays.',
        },
      ];
      await fs.writeFile(path.join(dir, 'notes', 'w-stop.jsonl'), marks.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf8');
      await putState(dir, { key: 'place.w-stop', value: { textId: 't-stop-1', block: 't-stop-1:1', at: 21, mid: { block: 't-stop-1:2', at: 23 } } });
      await putState(dir, { key: 'bookmarks.w-stop', value: [{ textId: 't-stop-1', block: 't-stop-1:1', at: 21, label: 'Fanning' }] });
    };

    for (const stopAt of steps) {
      const dir = path.join(root, 'stop-' + stopAt.replace(/[^a-z0-9]+/gi, '_'));
      await makeFixture(dir);
      let stopped = false;
      await assert.rejects(
        () => mendExistingBook(dir, 'w-stop', {
          onBeforeStep: (step) => {
            if (step === stopAt) { stopped = true; throw new Error(`SIMULATED_STOP:${step}`); }
          },
        }),
        /SIMULATED_STOP/
      );
      assert.ok(stopped, `did not hit stop point ${stopAt}`);
      assert.ok(await fs.stat(path.join(dir, 'books', 'w-stop', '.mend-plan.json')), `plan must exist after stop at ${stopAt}`);

      // Recover via recoverPendingMends (and for one stop point, verify real startServer startup recovery).
      if (stopAt === 'notes') {
        const srv = await startServer({ archiveDir: dir, port: 0 });
        await srv.close();
      } else {
        const count = await recoverPendingMends(dir);
        assert.equal(count, 1, `recovery count for ${stopAt}`);
      }
      assert.equal(await fs.stat(path.join(dir, 'books', 'w-stop', '.mend-plan.json')).catch(() => null), null, `plan removed after ${stopAt}`);
      // Running recovery or mend again is a complete no-op (never applied twice).
      assert.equal(await recoverPendingMends(dir), 0);
      assert.equal((await mendExistingBook(dir, 'w-stop')).why, 'already-mended');

      const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', 'w-stop', 'text', '001.json'), 'utf8'));
      assert.equal(ch.blocks[0].text, 'She stood Waiting, fanning themselves by the pier while waiting on the steps.');
      assert.equal(ch.blocks[1].text, 'Another waiting lamp burned near the dock.');
      const notes = (await fs.readFile(path.join(dir, 'notes', 'w-stop.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
      assert.equal(notes[0].quote, 'stood Waiting,');
      assert.equal(ch.blocks[0].text.slice(notes[0].start, notes[0].end), 'stood Waiting,');
      assert.equal(notes[0].note, 'User note stays.');
      assert.equal(notes[1].quote, 'Waiting, fanning\n\nwaiting lamp');
      assert.equal(ch.blocks[0].text.slice(notes[1].start, notes[1].end), 'Waiting, fanning');
      assert.equal(ch.blocks[1].text.slice(notes[1].further[0].start, notes[1].further[0].end), 'waiting lamp');
      assert.equal(notes[1].note, 'Multi-para note stays.');

      const { state } = await getState(dir);
      assert.equal(state['place.w-stop'].at, 19, `place.at shifted exactly once (${stopAt})`);
      assert.equal(ch.blocks[0].text.slice(state['place.w-stop'].at, state['place.w-stop'].at + 7), 'fanning');
      assert.equal(state['place.w-stop'].mid.at, 21, `mid.at shifted exactly once (${stopAt})`);
      assert.equal(ch.blocks[1].text.slice(state['place.w-stop'].mid.at, state['place.w-stop'].mid.at + 6), 'burned');
      assert.equal(state['bookmarks.w-stop'][0].at, 19, `bookmark.at shifted exactly once (${stopAt})`);

      const trashFiles = await fs.readdir(path.join(dir, '.trash'));
      assert.ok(trashFiles.some((f) => f.includes('001.json')), `prior chapter copied to .trash (${stopAt})`);
      assert.ok(trashFiles.some((f) => f.includes('w-stop.jsonl')), `prior marks copied to .trash (${stopAt})`);
    }
  });

  await check('Concurrent edits to notes, state, and meta during an interrupted mend are preserved and pointers recomputed from live files', async () => {
    const dir = path.join(root, 'concurrent-edit');
    const b1 = 'She stood Wait\u00AC ing, fanning themselves by the pier.';
    await seedBook(dir, 'w-conc', {
      meta: { title: 'The Pier', tags: ['sea'] },
      chapters: [{ id: 't-conc-1', title: 'Ch 1', form: 'prose', blocks: [{ id: 't-conc-1:1', n: 1, kind: 'p', text: b1 }] }],
    });
    const m1 = { id: 'm-1', workId: 'w-conc', textId: 't-conc-1', target: 't-conc-1:1', start: 4, end: 20, quote: b1.slice(4, 20), note: 'First thought.' };
    await fs.writeFile(path.join(dir, 'notes', 'w-conc.jsonl'), JSON.stringify(m1) + '\n', 'utf8');
    await putState(dir, { key: 'place.w-conc', value: { textId: 't-conc-1', block: 't-conc-1:1', at: 21 } });

    await assert.rejects(() => mendExistingBook(dir, 'w-conc', {
      onBeforeStep: (step) => { if (step === 'meta') throw new Error('STOP_BEFORE_META'); },
    }), /STOP_BEFORE_META/);

    // Simulate concurrent changes between stop and next start:
    // 1) User adds a tag to meta.json
    const curMeta = JSON.parse(await fs.readFile(path.join(dir, 'books', 'w-conc', 'meta.json'), 'utf8'));
    curMeta.tags = ['sea', 'added-meanwhile'];
    await fs.writeFile(path.join(dir, 'books', 'w-conc', 'meta.json'), JSON.stringify(curMeta, null, 2) + '\n', 'utf8');
    // 2) User edits m1's note AND adds a new mark m2 (on old coordinates) AND m3 (already on new coordinates)
    const m1Edited = { ...m1, note: 'Edited meanwhile!' };
    const m2Old = { id: 'm-2', workId: 'w-conc', textId: 't-conc-1', target: 't-conc-1:1', start: 21, end: 28, quote: 'fanning', note: 'New mark old coords.' };
    const m3New = { id: 'm-3', workId: 'w-conc', textId: 't-conc-1', target: 't-conc-1:1', start: 10, end: 17, quote: 'Waiting', note: 'New mark new coords.' };
    await fs.writeFile(path.join(dir, 'notes', 'w-conc.jsonl'), [m1Edited, m2Old, m3New].map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    // 3) User advances reading place in state.json to `themselves` (offset 29 in old text -> 27 in new text)
    await putState(dir, { key: 'place.w-conc', value: { textId: 't-conc-1', block: 't-conc-1:1', at: 29 } });

    assert.equal(await recoverPendingMends(dir), 1);

    const finalMeta = JSON.parse(await fs.readFile(path.join(dir, 'books', 'w-conc', 'meta.json'), 'utf8'));
    assert.deepEqual(finalMeta.tags, ['sea', 'added-meanwhile'], 'concurrent tag edit kept');
    assert.ok(finalMeta.scanMended, 'scanMended applied');

    const finalNotes = (await fs.readFile(path.join(dir, 'notes', 'w-conc.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(finalNotes.length, 3);
    assert.equal(finalNotes[0].note, 'Edited meanwhile!');
    assert.equal(finalNotes[0].quote, 'stood Waiting,');
    assert.equal(finalNotes[1].start, 19);
    assert.equal(finalNotes[1].quote, 'fanning');
    assert.equal(finalNotes[2].start, 10);
    assert.equal(finalNotes[2].quote, 'Waiting');

    const { state } = await getState(dir);
    assert.equal(state['place.w-conc'].at, 27, 'live reading place recomputed to themselves');
  });

  await check('Two computers mending the same book produce identical bytes with no timestamps in book or marks files', async () => {
    const dirA = path.join(root, 'comp-a');
    const dirB = path.join(root, 'comp-b');
    const b1 = 'She stood Wait\u00AC ing, fanning themselves while waiting on the steps.';
    const noteLine = JSON.stringify({ id: 'm-1', workId: 'w-sync', textId: 't-sync-1', target: 't-sync-1:1', start: 4, end: 20, quote: b1.slice(4, 20), note: 'Keep mine.' }) + '\n';
    for (const d of [dirA, dirB]) {
      await seedBook(d, 'w-sync', {
        meta: { title: 'Sync Book' },
        chapters: [{ id: 't-sync-1', title: 'Ch 1', form: 'prose', blocks: [{ id: 't-sync-1:1', n: 1, kind: 'p', text: b1 }] }],
      });
      await fs.writeFile(path.join(d, 'notes', 'w-sync.jsonl'), noteLine, 'utf8');
    }

    await mendExistingBook(dirA, 'w-sync');
    await new Promise((r) => setTimeout(r, 30)); // distinct wall-clock time on computer B
    await mendExistingBook(dirB, 'w-sync');

    for (const rel of ['books/w-sync/text/001.json', 'books/w-sync/meta.json', 'books/w-sync/as-it-was.json.gz', 'notes/w-sync.jsonl']) {
      const bufA = await fs.readFile(path.join(dirA, rel));
      const bufB = await fs.readFile(path.join(dirB, rel));
      assert.equal(Buffer.compare(bufA, bufB), 0, `${rel} differed across two computers`);
    }
    const metaA = JSON.parse(await fs.readFile(path.join(dirA, 'books/w-sync/meta.json'), 'utf8'));
    assert.equal(metaA.scanMended.at, undefined, 'no wall-clock timestamp in meta.json');
  });

  await check('Looked-up words, proposed notes, scholar quotations, and book story move along line by line while other books stay byte-for-byte identical, and Step back restores them', async () => {
    const dir = path.join(root, 'refs-move');
    const b1 = 'Wait\u00AC ing, fanning themselves by the harbour wall while waiting on the steps.';
    const b2 = 'Before sunset the lantern was lit along the long stone quay and noticed';
    const b3 = 'that the boatman kept his quiet watch until the evening bell.';
    const b4 = 'Later they heard the evening bell across the water.';
    await seedBook(dir, 'w-refs', {
      meta: { title: 'Harbour Notes' },
      chapters: [{
        id: 't-refs-1', title: 'Ch 1', form: 'prose',
        blocks: [
          { id: 't-refs-1:1', n: 1, kind: 'p', page: '1', text: b1 },
          { id: 't-refs-1:2', n: 2, kind: 'p', page: '1', text: b2 },
          { id: 't-refs-1:3', n: 3, kind: 'p', page: '2', text: b3 },
          { id: 't-refs-1:4', n: 4, kind: 'p', page: '2', text: b4 },
        ],
      }],
    });
    // Mark whose quote is literally "Wait¬ ing"
    const markOrig = {
      id: 'm-wait', workId: 'w-refs', textId: 't-refs-1', target: 't-refs-1:1',
      start: 0, end: 9, quote: 'Wait\u00AC ing', note: 'My own note stays verbatim.',
    };
    await fs.writeFile(path.join(dir, 'notes', 'w-refs.jsonl'), JSON.stringify(markOrig) + '\n', 'utf8');

    // Looked-up words: one for another book (must stay byte-for-byte!), one for this book after "Wait¬ ing"
    const otherWordLine = '{"id":"word-other","word":"sea","met":"sea","quote":"By the sea.","workId":"w-other","textId":"t-other-1","target":"t-other-1:1","start":7,"end":10,"date":"2026-04-01T00:00:00.000Z"}';
    const fanStart = b1.indexOf('fanning');
    const thisWordObj = {
      id: 'word-this', word: 'fan', met: 'fanning', quote: b1,
      workId: 'w-refs', textId: 't-refs-1', target: 't-refs-1:1',
      start: fanStart, end: fanStart + 7, date: '2026-04-01T00:00:00.000Z',
    };
    await fs.mkdir(path.join(dir, 'memory', 'yours'), { recursive: true });
    const wordsPath = path.join(dir, 'memory', 'yours', 'words.jsonl');
    await fs.writeFile(wordsPath, `${otherWordLine}\n${JSON.stringify(thisWordObj)}\n`, 'utf8');

    // Proposed notes: one for another book (must stay byte-for-byte!), one for this book with broken quote
    const otherPropLine = '{"id":"pn-001","agent":"claude","status":"pending","target":"t-other-1:2","textId":"t-other-1","workId":"w-other","quote":"Other quote","kind":"note","note":"Untouched."}';
    const thisPropObj = {
      id: 'pn-002', agent: 'claude', status: 'pending', target: 't-refs-1:1',
      textId: 't-refs-1', workId: 'w-refs', quote: 'Wait\u00AC ing, fanning',
      kind: 'note', note: 'Agent suggestion stays intact.',
    };
    await fs.mkdir(path.join(dir, 'proposals'), { recursive: true });
    const proposalsPath = path.join(dir, 'proposals', 'notes.jsonl');
    await fs.writeFile(proposalsPath, `${otherPropLine}\n${JSON.stringify(thisPropObj)}\n`, 'utf8');

    // Scholar quotations: one for this book, one for another book
    await fs.mkdir(path.join(dir, 'scholar', 'quotations'), { recursive: true });
    const q1Path = path.join(dir, 'scholar', 'quotations', 'q-001.json');
    const q2Path = path.join(dir, 'scholar', 'quotations', 'q-002.json');
    const q1Orig = {
      id: 'q-001', workId: 'w-refs', textId: 't-refs-1', blockId: 't-refs-1:1',
      start: 0, end: 18, quote: b1.slice(0, 18), route: '#reader/t-refs-1?at=t-refs-1:1',
    };
    const q2Raw = '{"id":"q-002","workId":"w-other","textId":"t-other-1","blockId":"t-other-1:1","start":0,"end":5,"quote":"Hello"}\n';
    await fs.writeFile(q1Path, JSON.stringify(q1Orig, null, 2) + '\n', 'utf8');
    await fs.writeFile(q2Path, q2Raw, 'utf8');

    // Per-book story.json: block 3 gets merged into block 2, shifting block 4's blockIdx from 3 to 2!
    const storyPath = path.join(dir, 'books', 'w-refs', 'story.json');
    const storyOrig = {
      version: 1, workId: 'w-refs',
      entries: [{
        horizon: { textId: 't-refs-1', chapterIdx: 0, blockId: 't-refs-1:4', blockIdx: 3 },
        summary: 'The evening bell sounded.',
        agent: 'claude',
        threadId: 's-story-1',
        updatedAt: '2026-04-01T00:00:00.000Z',
      }],
    };
    await fs.writeFile(storyPath, JSON.stringify(storyOrig, null, 2) + '\n', 'utf8');

    const res = await mendExistingBook(dir, 'w-refs');
    assert.equal(res.status, 'mended', 'chapter with words/proposals/quotations/story must be mended');
    assert.equal(res.chaptersMended, 1);

    // Mark quote updated from "Wait¬ ing" -> "Waiting"
    const mendedMark = JSON.parse((await fs.readFile(path.join(dir, 'notes', 'w-refs.jsonl'), 'utf8')).trim());
    assert.equal(mendedMark.quote, 'Waiting');
    assert.equal(mendedMark.start, 0);
    assert.equal(mendedMark.end, 7);
    assert.equal(mendedMark.note, 'My own note stays verbatim.');

    // Looked-up words: other book byte-for-byte identical, this book shifted & sentence clean
    const wordsLines = (await fs.readFile(wordsPath, 'utf8')).trimEnd().split('\n');
    assert.equal(wordsLines[0], otherWordLine, 'other book word line must stay byte-for-byte identical');
    const mendedWord = JSON.parse(wordsLines[1]);
    assert.equal(mendedWord.start, 9);
    assert.equal(mendedWord.end, 16);
    assert.equal(mendedWord.met, 'fanning');
    assert.ok(mendedWord.quote.startsWith('Waiting, fanning'), mendedWord.quote);

    // Proposed notes: other book byte-for-byte identical, this book quote updated & note untouched
    const propLines = (await fs.readFile(proposalsPath, 'utf8')).trimEnd().split('\n');
    assert.equal(propLines[0], otherPropLine, 'other book proposal line must stay byte-for-byte identical');
    const mendedProp = JSON.parse(propLines[1]);
    assert.equal(mendedProp.quote, 'Waiting, fanning');
    assert.equal(mendedProp.note, 'Agent suggestion stays intact.');

    // Scholar quotations: q-001 moved, q-002 untouched
    const mendedQ1 = JSON.parse(await fs.readFile(q1Path, 'utf8'));
    assert.equal(mendedQ1.quote, 'Waiting, fanning');
    assert.equal(mendedQ1.start, 0);
    assert.equal(mendedQ1.end, 16);
    assert.equal(await fs.readFile(q2Path, 'utf8'), q2Raw);

    // story.json: blockIdx moved from 3 to 2 after cut paragraph joined
    const mendedStory = JSON.parse(await fs.readFile(storyPath, 'utf8'));
    assert.equal(mendedStory.entries[0].horizon.blockId, 't-refs-1:4');
    assert.equal(mendedStory.entries[0].horizon.blockIdx, 2);

    // Prior copies saved to .trash/
    const trash = await fs.readdir(path.join(dir, '.trash'));
    assert.ok(trash.some((n) => n.includes('words.jsonl')), 'words.jsonl backed up to .trash');
    assert.ok(trash.some((n) => n.includes('proposals__notes.jsonl') || n.includes('notes.jsonl')), 'proposals backed up to .trash');
    assert.ok(trash.some((n) => n.includes('q-001.json')), 'quotation backed up to .trash');
    assert.ok(trash.some((n) => n.includes('story.json')), 'story.json backed up to .trash');

    // Append another book's word before Step back to verify Step back keeps it byte-for-byte intact
    const addedOtherWord = '{"id":"word-new","word":"bell","met":"bell","quote":"The bell.","workId":"w-other","textId":"t-other-1","target":"t-other-1:2","start":4,"end":8,"date":"2026-04-02T00:00:00.000Z"}';
    await fs.appendFile(wordsPath, addedOtherWord + '\n', 'utf8');

    await restoreBookAsItWas(dir, 'w-refs');
    const wordsRestored = (await fs.readFile(wordsPath, 'utf8')).trimEnd().split('\n');
    assert.equal(wordsRestored[0], otherWordLine);
    assert.equal(wordsRestored[1], JSON.stringify(thisWordObj));
    assert.equal(wordsRestored[2], addedOtherWord, 'concurrently added word survived Step back');
    const propRestored = (await fs.readFile(proposalsPath, 'utf8')).trimEnd().split('\n');
    assert.equal(propRestored[0], otherPropLine);
    assert.equal(propRestored[1], JSON.stringify(thisPropObj));
    assert.equal(JSON.parse(await fs.readFile(q1Path, 'utf8')).quote, q1Orig.quote);
    assert.equal(JSON.parse(await fs.readFile(storyPath, 'utf8')).entries[0].horizon.blockIdx, 3);
  });

  await check('Concurrent lines added to words.jsonl and proposals/notes.jsonl during an interrupted mend survive recovery; truly unplaceable pointer skips only its chapter', async () => {
    const dir = path.join(root, 'refs-conc');
    const b1 = 'Wait\u00AC ing, fanning themselves while waiting on the quay.';
    const b2 = 'Warm\u00AC ing fires burned along the stone wall while warming hands.';
    await seedBook(dir, 'w-rconc', {
      meta: { title: 'Quay Fires' },
      chapters: [
        { id: 't-rconc-1', title: 'Ch 1', form: 'prose', blocks: [{ id: 't-rconc-1:1', n: 1, kind: 'p', text: b1 }] },
        { id: 't-rconc-2', title: 'Ch 2', form: 'prose', blocks: [{ id: 't-rconc-2:1', n: 1, kind: 'p', text: b2 }] },
      ],
    });
    await fs.mkdir(path.join(dir, 'memory', 'yours'), { recursive: true });
    await fs.mkdir(path.join(dir, 'proposals'), { recursive: true });
    const wordsPath = path.join(dir, 'memory', 'yours', 'words.jsonl');
    const propPath = path.join(dir, 'proposals', 'notes.jsonl');
    const fanStart = b1.indexOf('fanning');
    await fs.writeFile(wordsPath, [
      JSON.stringify({ id: 'w-1', word: 'fan', met: 'fanning', quote: b1, workId: 'w-rconc', textId: 't-rconc-1', target: 't-rconc-1:1', start: fanStart, end: fanStart + 7 }),
      // Unplaceable pointer on ch 2 (text at 0..6 is not "ghosts") -> leaves ONLY ch 2 out!
      JSON.stringify({ id: 'w-bad', word: 'ghost', met: 'ghosts', quote: 'ghosts', workId: 'w-rconc', textId: 't-rconc-2', target: 't-rconc-2:1', start: 0, end: 6 }),
    ].join('\n') + '\n', 'utf8');
    await fs.writeFile(propPath, JSON.stringify({
      id: 'pn-10', agent: 'claude', status: 'pending', target: 't-rconc-1:1', textId: 't-rconc-1', workId: 'w-rconc', quote: 'Wait\u00AC ing, fanning', kind: 'note', note: 'Keep me.',
    }) + '\n', 'utf8');

    // Stop right before writing words.jsonl
    let stopped = false;
    try {
      await mendExistingBook(dir, 'w-rconc', {
        onBeforeStep: (step) => {
          if (step === 'words') { stopped = true; throw new Error('STOP_WORDS'); }
        },
      });
    } catch (e) {
      if (e.message !== 'STOP_WORDS') throw e;
    }
    assert.equal(stopped, true);

    // Meanwhile another word and another proposal are appended!
    const concurrentWord = '{"id":"w-live","word":"quay","met":"quay","quote":"On the quay.","workId":"w-other","textId":"t-other-9","target":"t-other-9:1","start":7,"end":11}';
    const concurrentProp = '{"id":"pn-live","agent":"codex","status":"pending","target":"t-other-9:1","textId":"t-other-9","workId":"w-other","quote":"On the quay","kind":"note","note":"Added meanwhile."}';
    await fs.appendFile(wordsPath, concurrentWord + '\n', 'utf8');
    await fs.appendFile(propPath, concurrentProp + '\n', 'utf8');

    const recovered = await recoverPendingMends(dir);
    assert.equal(recovered, 1);

    // Chapter 1 mended, chapter 2 left alone because of w-bad
    const ch1 = JSON.parse(await fs.readFile(path.join(dir, 'books', 'w-rconc', 'text', '001.json'), 'utf8'));
    const ch2 = JSON.parse(await fs.readFile(path.join(dir, 'books', 'w-rconc', 'text', '002.json'), 'utf8'));
    assert.ok(ch1.blocks[0].text.startsWith('Waiting, fanning'));
    assert.equal(ch2.blocks[0].text, b2, 'chapter 2 left out due to truly unplaceable word pointer');

    // Both moved lines AND concurrently added lines survived
    const finalWords = (await fs.readFile(wordsPath, 'utf8')).trimEnd().split('\n');
    assert.equal(finalWords.length, 3);
    assert.equal(JSON.parse(finalWords[0]).start, 9);
    assert.equal(finalWords[2], concurrentWord, 'concurrently added word survived recovery');
    const finalProps = (await fs.readFile(propPath, 'utf8')).trimEnd().split('\n');
    assert.equal(finalProps.length, 2);
    assert.equal(JSON.parse(finalProps[0]).quote, 'Waiting, fanning');
    assert.equal(finalProps[1], concurrentProp, 'concurrently added proposal survived recovery');
  });

  await check('clean-book cache skips re-reading unchanged clean chapters and invalidates when a chapter changes', async () => {
    const dir = path.join(root, 'clean-cache');
    await seedBook(dir, 'w-clean', {
      chapters: [
        { id: 't-clean-1', title: 'Chapter 1', blocks: [{ id: 't-clean-1:1', kind: 'p', text: 'A clear sentence with nothing broken.' }] },
      ],
    });
    const metaPath = path.join(dir, 'books', 'w-clean', 'meta.json');
    const metaBefore = await fs.readFile(metaPath, 'utf8');
    const r1 = await mendExistingBook(dir, 'w-clean');
    assert.equal(r1.status, 'skipped');
    assert.equal(r1.why, 'clean');
    assert.equal(await fs.readFile(metaPath, 'utf8'), metaBefore, 'clean book meta.json is untouched');

    // Second check hits clean cache without error.
    const r2 = await mendExistingBook(dir, 'w-clean');
    assert.equal(r2.status, 'skipped');
    assert.equal(r2.why, 'clean');

    // Modifying the chapter invalidates the stat stamp and mends the newly introduced fault.
    const chPath = path.join(dir, 'books', 'w-clean', 'text', '001.json');
    const ch = JSON.parse(await fs.readFile(chPath, 'utf8'));
    ch.blocks[0].text = 'Wait\u00AC ing for the ferry in the fog.';
    await fs.writeFile(chPath, JSON.stringify(ch, null, 2), 'utf8');
    const r3 = await mendExistingBook(dir, 'w-clean');
    assert.equal(r3.status, 'mended');
    assert.ok(r3.count >= 1, 'cache invalidated when chapter file changed');
  });

  await check('a book with a note and a changed title via updateWorkMeta is still mended', async () => {
    const dir = path.join(root, 'details-edited');
    await seedBook(dir, 'w-noted', {
      chapters: [
        { id: 't-noted-1', title: 'Chapter 1', blocks: [{ id: 't-noted-1:1', kind: 'p', text: 'She stood Wait\u00AC ing on the steps.' }] },
      ],
    });
    await updateWorkMeta(dir, 'w-noted', { note: 'A personal book note.', title: 'My Renamed Ledger' });
    const dry = await mendExistingBook(dir, 'w-noted', { dryRun: true });
    assert.equal(dry.status, 'mended', JSON.stringify(dry));
    assert.ok(dry.count >= 1, JSON.stringify(dry));
    const applied = await mendExistingBook(dir, 'w-noted');
    assert.equal(applied.status, 'mended', JSON.stringify(applied));
    const ch = JSON.parse(await fs.readFile(path.join(dir, 'books', 'w-noted', 'text', '001.json'), 'utf8'));
    assert.equal(ch.blocks[0].text, 'She stood Waiting on the steps.');
  });

} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
