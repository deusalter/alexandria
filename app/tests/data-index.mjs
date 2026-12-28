#!/usr/bin/env node
// SQLite archive index, incremental sync, linked notes, resilience, and watcher test suite.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  ensureArchiveLayout,
  loadArchive,
  getArchiveHealth,
  getTextById,
  getTextsByIds,
  getWorkTexts,
  getWorkById,
  getLinkedNotes,
  getLinkedNoteById,
  retainArchiveIndex,
  releaseArchiveIndex,
  ArchiveIndex,
} from '../server/archive.mjs';
import { buildCorpusData } from '../server/corpus.mjs';
import { importEpubBuffer } from '../server/epub.mjs';
import {
  createAnnotation,
  createManuscript,
  saveManuscriptChapter,
  createMemoryEntry,
  putState,
} from '../server/writes.mjs';
import { atomicWriteFile, atomicWriteJson } from '../server/fs-atomic.mjs';
import { createSampleEpub } from './ui-harness.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const DEV_ARCHIVE = path.join(APP_DIR, 'dev-archive');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function waitForEvent(emitter, event, predicate, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      emitter.off(event, handler);
      reject(new Error(`Timed out waiting for ${event} after ${timeoutMs} ms`));
    }, timeoutMs);
    function handler(payload) {
      try {
        if (!predicate || predicate(payload)) {
          clearTimeout(timer);
          emitter.off(event, handler);
          resolve(payload);
        }
      } catch (err) {
        clearTimeout(timer);
        emitter.off(event, handler);
        reject(err);
      }
    }
    emitter.on(event, handler);
  });
}

async function run() {
  const tmpEmpty = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-empty-'));
  const tmpWork = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-work-'));
  const tmpWatch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-watch-'));

  try {
    await check('reading annotations lists the folder once per scan and keeps conflict copies out', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-marks-'));
      const idx = new ArchiveIndex(root);
      try {
        await ensureArchiveLayout(root);
        const dir = path.join(root, 'notes');
        const names = ['w-tide', 'w-quay', 'w-sea', 'w-boat', 'w-tide (1)', 'w-quay 2'];
        const write = async suffix => {
          for (const name of names) await fs.writeFile(path.join(dir, name + '.jsonl'),
            JSON.stringify({ id: 'a-' + name, workId: name, note: name + suffix }) + '\n');
        };
        await idx.sync({ force: true }); // allow a targeted scan on the next call
        const read = fs.readdir;
        const watch = mock.method(fs, 'readdir', read);
        try {
          for (const [suffix, opts] of [['', { dirtyPaths: new Set(['notes']) }], [' again', { force: true }]]) {
            await write(suffix);
            watch.mock.resetCalls();
            await idx.sync(opts);
            const rows = idx.db.prepare('SELECT id FROM annotations ORDER BY id').all();
            assert.deepEqual(rows.map(r => r.id), ['a-w-boat', 'a-w-quay', 'a-w-sea', 'a-w-tide']);
            assert.equal(watch.mock.calls.filter(c => c.arguments[0] === dir).length, 1);
          }
        } finally { watch.mock.restore(); }
      } finally {
        idx.close();
        await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
      }
    });

    // 1. Empty archive
    await check('empty archive builds SQLite index cleanly with zero counts', async () => {
      await ensureArchiveLayout(tmpEmpty);
      const health = await getArchiveHealth(tmpEmpty);
      assert.equal(health.ok, true);
      for (const k of ['works', 'texts', 'annotations', 'manuscripts', 'memory', 'summons']) {
        assert.equal(health.counts[k], 0, `Expected ${k} = 0`);
      }
      const dbPath = path.join(tmpEmpty, '.alexandria', 'index.db');
      const st = await fs.stat(dbPath);
      assert.ok(st.isFile() && st.size > 0, 'index.db was not created');

      const lean = await loadArchive(tmpEmpty, { includeBlocks: false });
      assert.deepEqual(lean.works, []);
      assert.deepEqual(lean.texts, []);
    });

    // 2. Ten-book dev-archive cold + warm sync + chapter on-demand
    await check('dev-archive cold/warm index sync and single-chapter on-demand loading', async () => {
      const idx = new ArchiveIndex(DEV_ARCHIVE).open();
      try {
        const s1 = await idx.sync({ force: true });
        assert.ok(s1.filesScanned >= 700, `Expected >= 700 files scanned, got ${s1.filesScanned}`);
        const s2 = await idx.sync({ force: true });
        assert.equal(s2.changed, false, 'Second sync with no changes should report changed: false');
        assert.equal(s2.filesUpdated, 0, 'Warm sync should update 0 files');

        const health = idx.getHealth();
        assert.equal(health.counts.works, 10);
        assert.ok(health.counts.texts >= 700);

        const lean = idx.loadArchiveData({ includeBlocks: false });
        assert.equal(lean.works.length, 10);
        assert.equal(lean.texts.length, health.counts.texts);
        assert.equal(lean.texts[0].blocks.length, 0, 'Lean mode should omit blocks');
        assert.ok(lean.texts[0].blockCount > 0, 'Lean mode must preserve blockCount');
        assert.ok(lean.texts[0].chars > 0, 'Lean mode must include chars');

        const mdTexts = idx.getWorkTexts('w-moby-dick', { includeBlocks: false });
        assert.ok(mdTexts.length > 100);
        const second = idx.getTextById(mdTexts[1].id);
        assert.ok(second && second.blocks.length > 0, 'getTextById must return full blocks');
        assert.equal(second.prevId, mdTexts[0].id);
        assert.equal(second.nextId, mdTexts[2].id);
        assert.ok(Array.isArray(second.annotations));
        assert.ok(second.chars > 0);
      } finally {
        idx.close();
      }
    });

    // 3. Delete index.db and corrupt index.db recovery
    await check('deleting or corrupting .alexandria/index.db rebuilds automatically', async () => {
      await ensureArchiveLayout(tmpWork);
      const imp = await importEpubBuffer(tmpWork, createSampleEpub(), 'northern-soundings.epub');
      const firstId = imp.texts[0];
      const before = await loadArchive(tmpWork);
      assert.equal(before.works.length, 1);
      assert.ok(before.texts.length >= 2);

      // Delete index.db
      const dbPath = path.join(tmpWork, '.alexandria', 'index.db');
      await fs.rm(dbPath, { force: true });
      const afterDelete = await loadArchive(tmpWork);
      assert.equal(afterDelete.works.length, 1);
      assert.equal(afterDelete.texts.length, before.texts.length);
      assert.equal(afterDelete.texts[0].id, firstId);

      // Corrupt index.db with garbage bytes
      await fs.writeFile(dbPath, Buffer.from('not a valid sqlite database at all! 1234567890'));
      const afterCorrupt = await loadArchive(tmpWork);
      assert.equal(afterCorrupt.works.length, 1);
      assert.equal(afterCorrupt.texts.length, before.texts.length);
      assert.equal(afterCorrupt.texts[0].blocks[0].text, before.texts[0].blocks[0].text);
    });

    // 4. Incremental sync of hand-edited book, import fields, annotations, manuscripts, memories, agent memory, summons, state
    await check('incremental sync updates only modified files and preserves all fields', async () => {
      const idx = retainArchiveIndex(tmpWork, { watch: false });
      try {
        await idx.sync({ force: true });
        const initial = idx.loadArchiveData();
        const work = initial.works[0];
        const ch0 = initial.texts[0];
        const ch1 = initial.texts[1];

        // Hand-edit only chapter 2 JSON with rich import fields
        const textDir = path.join(tmpWork, 'books', work.id, 'text');
        const textFiles = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
        const ch1Path = path.join(textDir, textFiles[1]);
        const ch1Raw = JSON.parse(await fs.readFile(ch1Path, 'utf8'));
        ch1Raw.matter = 'body';
        ch1Raw.depth = 1;
        ch1Raw.tocPath = ['Part I', ch1Raw.title];
        ch1Raw.pageStart = 12;
        ch1Raw.pageEnd = 19;
        ch1Raw.blocks.push({
          id: `${ch1.id}:extra`,
          n: ch1Raw.blocks.length + 1,
          kind: 'table',
          headers: ['Station', 'Depth'],
          rows: [['Trosay', '14 fathoms']],
          caption: 'Soundings table',
          strong: [[0, 7]],
        });
        await atomicWriteJson(ch1Path, ch1Raw);

        const sEdit = await idx.sync({ force: true });
        assert.equal(sEdit.changed, true);
        assert.equal(sEdit.filesUpdated, 1, `Expected only 1 file updated, got ${sEdit.filesUpdated}`);

        const reloadedCh1 = idx.getTextById(ch1.id);
        assert.equal(reloadedCh1.matter, 'body');
        assert.equal(reloadedCh1.depth, 1);
        assert.deepEqual(reloadedCh1.tocPath, ['Part I', ch1Raw.title]);
        assert.equal(reloadedCh1.pageStart, 12);
        const tblBlk = reloadedCh1.blocks.find((b) => b.id === `${ch1.id}:extra`);
        assert.ok(tblBlk && tblBlk.kind === 'table' && tblBlk.caption === 'Soundings table');

        // Edit meta.json with new import fields + startTextId
        const metaPath = path.join(tmpWork, 'books', work.id, 'meta.json');
        const metaRaw = JSON.parse(await fs.readFile(metaPath, 'utf8'));
        metaRaw.cover = 'cover.jpg';
        metaRaw.collections = ['Sea'];
        metaRaw.tags = ['hydrography'];
        metaRaw.sourceFormat = 'epub';
        metaRaw.startTextId = ch1.id;
        await atomicWriteJson(metaPath, metaRaw);

        await idx.sync({ force: true });
        const wReloaded = idx.getWorkById(work.id);
        assert.equal(wReloaded.cover, 'cover.jpg');
        assert.deepEqual(wReloaded.collections, ['Sea']);
        assert.equal(wReloaded.startTextId, ch1.id);

        // Verify corpus resolveDefaults prefers startTextId
        const corpus = await buildCorpusData(tmpWork, { includeBlocks: false });
        assert.equal(corpus.meta.defaults.text, ch1.id, 'Expected default text to prefer startTextId');
        assert.equal(corpus.meta.textOnDemand, true);

        // Create annotation, manuscript, memory (her + yours), agent memory, summon, state
        await createAnnotation(tmpWork, {
          textId: ch0.id,
          block: 1,
          start: 0,
          end: 10,
          quote: ch0.blocks[0].text.slice(0, 10),
          kind: 'note',
          note: 'Chart note.',
        });
        const ms = await createManuscript(tmpWork, { title: 'Soundings Draft', kind: 'novel' });
        await saveManuscriptChapter(tmpWork, ms.manuscript.id, 1, {
          title: 'First Chapter',
          text: 'The lead line went straight down.',
        });
        await createMemoryEntry(tmpWork, {
          date: '2026-12-18',
          title: 'Pier walk',
          body: 'Cold mist over the breakwater.',
        });
        // Also write a memory under memory/yours/
        await atomicWriteFile(
          path.join(tmpWork, 'memory', 'yours', '2026-12-19-harbour.md'),
          '---\nid: h-2026-12-19\ndate: 2026-12-19\ntitle: Harbour light\nkind: journal\n---\n\nGreen lantern on the quay.\n'
        );
        // Agent memory & summon
        await atomicWriteFile(
          path.join(tmpWork, 'memory', 'agents', 'claude', 'understanding.jsonl'),
          JSON.stringify({ id: 'cl-u-01', title: 'Focus', text: 'Working on charts.', updated: '2026-12-19' }) + '\n'
        );
        await atomicWriteJson(path.join(tmpWork, 'summons', 's-01.json'), {
          id: 's-01',
          date: '2026-12-19',
          surface: 'reader',
          agent: 'codex',
          anchor: { ref: `${ch0.id}:1`, quote: 'coast' },
          prompt: '@codex count occurrences',
          response: ['Found 3 occurrences.'],
          residue: { gloss: 'Three mentions of coast.' },
        });
        await putState(tmpWork, { key: 'theme', value: 'mordant' });

        // Put a fake deleted book inside trash/books/ — must be ignored!
        await atomicWriteJson(path.join(tmpWork, 'trash', 'books', 'w-deleted-123', 'meta.json'), {
          id: 'w-deleted',
          title: 'Should Be Ignored',
        });

        await idx.sync({ force: true });
        const full = idx.loadArchiveData();
        assert.equal(full.works.length, 1, 'trash/books must not appear in works');
        assert.equal(full.annotations.length, 1);
        assert.equal(full.works[0].annotationCount, 1);
        assert.equal(full.manuscripts.length, 1);
        assert.equal(full.manuscripts[0].chapters.length, 1);
        assert.equal(full.memories.length, 2, 'Both memory/her and memory/yours must load');
        assert.equal(full.agentMemory.claude.understanding.length, 1);
        assert.equal(full.summons.length, 1);
        assert.equal(full.state.theme, 'mordant');

        // getTextById must include the chapter's annotations
        const ch0WithAnn = idx.getTextById(ch0.id);
        assert.equal(ch0WithAnn.annotations.length, 1);
        assert.equal(ch0WithAnn.annotations[0].note, 'Chart note.');

        // Batch helper getTextsByIds
        const batch = await getTextsByIds(tmpWork, [ch0.id, ch1.id]);
        assert.equal(batch.length, 2);

        // getWorkTexts without blocks
        const wt = await getWorkTexts(tmpWork, work.id, { includeBlocks: false });
        assert.equal(wt.length, full.texts.length);
        assert.equal(wt[0].blocks.length, 0);
      } finally {
        releaseArchiveIndex(tmpWork);
      }
    });

    // 5. Linked notes (memory/notes/**) nested 6+ deep, wikilinks, backlinks, tasks, blocks, features
    await check('linked notes under memory/notes/** index deeply nested folders, links, and backlinks', async () => {
      const notesRoot = path.join(tmpWork, 'memory', 'notes');
      const deepRel = 'Projects/Sea/North/Charts/1857/Trosay/Soundings.md';
      await atomicWriteFile(
        path.join(notesRoot, ...deepRel.split('/')),
        [
          '---',
          'title: Trosay Soundings',
          'tags: [hydrography, charts]',
          'aliases: [Soundings Note]',
          '---',
          '',
          '# Trosay Soundings',
          '',
          'Lead line measurements near [[Datum]] and [[Missing Reef]] and [Admiralty](https://example.com). ^b-lead',
          '',
          '- [ ] Verify bench mark #fieldwork',
          '- [x] Check tide table',
          '',
          '> [!note] Tidal range',
          '> ==Fourteen feet== at spring.',
          '',
          '| Place | Depth |',
          '| --- | --- |',
          '| Cove | 12m |',
          '',
          '```txt',
          'raw log',
          '```',
        ].join('\n')
      );
      await atomicWriteFile(
        path.join(notesRoot, 'Datum.md'),
        '# Datum\n\nSee [[Soundings Note#Trosay Soundings|Trosay]] and ![[raw-notes.txt]].\n'
      );
      await atomicWriteFile(
        path.join(notesRoot, 'raw-notes.txt'),
        'Plain text field log without frontmatter.\n'
      );

      const list = await getLinkedNotes(tmpWork);
      assert.equal(list.length, 3, `Expected 3 linked notes, got ${list.length}`);

      const deepNote = await getLinkedNoteById(tmpWork, `note:${deepRel}`);
      assert.ok(deepNote, 'Deep nested note not found');
      assert.equal(deepNote.folder, 'Projects/Sea/North/Charts/1857/Trosay');
      assert.equal(deepNote.title, 'Trosay Soundings');
      assert.ok(deepNote.tags.includes('hydrography') && deepNote.tags.includes('fieldwork'));
      assert.deepEqual(deepNote.aliases, ['Soundings Note']);
      assert.equal(deepNote.headings.length, 1);
      assert.equal(deepNote.blocks.length, 1);
      assert.equal(deepNote.blocks[0].id, 'b-lead');
      assert.equal(deepNote.tasks.length, 2);
      assert.equal(deepNote.features.tables, 1);
      assert.equal(deepNote.features.callouts, 1);
      assert.equal(deepNote.features.highlights, 1);
      assert.equal(deepNote.features.code, 1);

      // Forward links from Soundings.md
      const datumLnk = deepNote.links.find((l) => l.targetRaw === 'Datum');
      const missingLnk = deepNote.links.find((l) => l.targetRaw === 'Missing Reef');
      const extLnk = deepNote.links.find((l) => l.targetRaw === 'https://example.com');
      assert.equal(datumLnk?.status, 'resolved');
      assert.equal(datumLnk?.targetId, 'note:Datum.md');
      assert.equal(missingLnk?.status, 'unresolved');
      assert.equal(extLnk?.status, 'external');

      // Backlink from Datum.md via alias "Soundings Note"
      assert.equal(deepNote.backlinks.length, 1);
      assert.equal(deepNote.backlinks[0].srcId, 'note:Datum.md');
      assert.equal(deepNote.backlinks[0].heading, 'Trosay Soundings');
      assert.equal(deepNote.backlinks[0].alias, 'Trosay');

      // Plain .txt file indexed and linked as embed
      const txtNote = await getLinkedNoteById(tmpWork, 'note:raw-notes.txt');
      assert.ok(txtNote && txtNote.ext === '.txt');
      assert.equal(txtNote.backlinks.length, 1);
      assert.equal(txtNote.backlinks[0].kind, 'embed');
    });

    // 6. Malformed files do not crash sync
    await check('malformed JSON and JSONL files are tolerated without crashing sync', async () => {
      await atomicWriteFile(path.join(tmpWork, 'notes', 'w-broken.jsonl'), '{"id":"a-good","note":"ok"}\n{broken json\n');
      await atomicWriteFile(path.join(tmpWork, 'summons', 's-bad.json'), '{not valid json');
      const data = await loadArchive(tmpWork);
      assert.ok(data.annotations.some((a) => a.id === 'a-good'), 'Valid JSONL row should survive malformed sibling');
    });

    // 7. File watcher detects external hand edits and emits granular change events
    await check('file watcher detects hand edits externally and emits change events', async () => {
      await ensureArchiveLayout(tmpWatch);
      const imp = await importEpubBuffer(tmpWatch, createSampleEpub(), 'watcher-book.epub');
      const workId = imp.work.id;
      const textId = imp.texts[0];

      const idx = retainArchiveIndex(tmpWatch, { watch: true });
      try {
        await idx.sync({ force: true });

        // Edit a chapter externally on disk
        const textDir = path.join(tmpWatch, 'books', workId, 'text');
        const files = (await fs.readdir(textDir)).filter((f) => f.endsWith('.json')).sort();
        const chPath = path.join(textDir, files[0]);
        const ch = JSON.parse(await fs.readFile(chPath, 'utf8'));
        ch.blocks[0].text = 'Externally hand-edited opening sentence for watcher test.';

        const evtPromise = waitForEvent(
          idx,
          'change',
          (ev) => ev.changes.some((c) => c.kind === 'text' && c.id === textId),
          15_000
        );
        await atomicWriteJson(chPath, ch);
        const ev = await evtPromise;
        assert.equal(ev.changed, true);
        assert.equal(ev.filesUpdated, 1);

        const updated = idx.getTextById(textId);
        assert.equal(updated.blocks[0].text, 'Externally hand-edited opening sentence for watcher test.');

        // Also add a linked note externally and verify watcher picks it up
        const noteEvtPromise = waitForEvent(
          idx,
          'change',
          (e) => e.changes.some((c) => c.kind === 'note-doc' && c.relPath === 'watched.md'),
          15_000
        );
        await atomicWriteFile(
          path.join(tmpWatch, 'memory', 'notes', 'watched.md'),
          '# Watched Note\n\nAppeared on disk.\n'
        );
        await noteEvtPromise;
        const watched = idx.getLinkedNoteById('note:watched.md');
        assert.equal(watched?.title, 'watched', 'a note is called by its file, as on its page');
      } finally {
        releaseArchiveIndex(tmpWatch);
      }
    });

    // 8. Verify temp archive removal succeeds cleanly after close (no leaked Windows file handles)
    await check('closing archive index releases all file locks on Windows', async () => {
      await fs.rm(tmpWatch, { recursive: true, force: false });
      const exists = await fs.access(tmpWatch).then(() => true, () => false);
      assert.equal(exists, false, 'tmpWatch directory was not cleanly removed');
    });

    // 9. Reviewer repros: copied book deletion, duplicate IDs, odd values, mid-file corruption, custom & late-bound annotation targets
    await check('copied book removal, duplicate IDs, odd values, mid-file corruption, and custom/late annotation targets all match fresh rebuild', async () => {
      const tmpEdge = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-edge-'));
      const writeRel = async (rel, content) => {
        const p = path.join(tmpEdge, ...rel.split('/'));
        await fs.mkdir(path.dirname(p), { recursive: true });
        await fs.writeFile(p, typeof content === 'string' ? content : JSON.stringify(content));
      };
      const writeBook = async (dir, id, tid) => {
        await writeRel(`books/${dir}/meta.json`, {
          id,
          title: dir,
          passages: [{ id: `p-${dir}-1`, n: 1, loc: 'p. 1', text: 'A quoted passage.' }],
        });
        await writeRel(`books/${dir}/text/001.json`, {
          id: tid,
          blocks: [
            { id: `${tid}:1`, text: 'Opening sentence.' },
            { id: 'custom', text: 'Custom block id text.' },
          ],
          footnotes: [{ id: 'fn-a', block: `${tid}:1`, text: 'Footnote text.' }],
        });
      };

      try {
        // 9a. Copy a book folder then delete the copy — original must survive
        await writeBook('w-a', 'w-a', 't-a-1');
        const loaded1 = await loadArchive(tmpEdge);
        assert.equal(loaded1.works.length, 1);

        await fs.cp(path.join(tmpEdge, 'books', 'w-a'), path.join(tmpEdge, 'books', 'w-a copy'), { recursive: true });
        const loaded2 = await loadArchive(tmpEdge);
        assert.equal(loaded2.works.length, 2, 'Expected both original and copy');

        await fs.rm(path.join(tmpEdge, 'books', 'w-a copy'), { recursive: true, force: true });
        const loaded3 = await loadArchive(tmpEdge);
        assert.equal(loaded3.works.length, 1, 'Original book vanished after removing copy');
        assert.equal(loaded3.texts.length, 1);

        // 9b. Duplicate IDs across notes, chapters, summons, and agent memory must all appear
        await writeBook('w-b', 'w-b', 't-a-1'); // same chapter id 't-a-1' as w-a
        await writeRel('notes/w-a.jsonl', '{"id":"a-001","target":"custom"}\n{"id":"a-002","target":"fn-a"}\n{"id":"a-003","target":"p-w-a-1"}\n{"target":"t-a-1:1","note":"no explicit id"}\n');
        await writeRel('notes/w-b.jsonl', '{"id":"a-001","target":"t-a-1:1"}\n');
        await writeRel('summons/s-1.json', { id: 's-1', prompt: 'first' });
        await writeRel('summons/s-2.json', { id: 's-1', prompt: 'second' });
        await writeRel('memory/agents/claude/understanding.jsonl', '{"id":"u1","title":"one"}\n{"id":"u1","title":"two"}\n');

        const dupData = await loadArchive(tmpEdge);
        assert.equal(dupData.texts.filter((t) => t.id === 't-a-1').length, 2, 'Duplicate chapter id lost');
        assert.equal(dupData.annotations.filter((a) => a.id === 'a-001').length, 2, 'Duplicate annotation id lost');
        assert.equal(dupData.summons.filter((s) => s.id === 's-1').length, 2, 'Duplicate summon id lost');
        assert.equal(dupData.agentMemory.claude.understanding.filter((u) => u.id === 'u1').length, 2, 'Duplicate agent entry id lost');
        assert.ok(dupData.annotations.some((a) => a.id === 'a-004' && a.note === 'no explicit id'), 'Fallback annotation id should use a-004');

        // Custom block, custom footnote, and passage target resolution
        const aCustom = dupData.annotations.find((a) => a.target === 'custom');
        const aFn = dupData.annotations.find((a) => a.target === 'fn-a');
        const aPass = dupData.annotations.find((a) => a.target === 'p-w-a-1');
        assert.equal(aCustom?.textId, 't-a-1');
        assert.equal(aCustom?.targetType, 'block');
        assert.equal(aFn?.textId, 't-a-1');
        assert.equal(aFn?.targetType, 'footnote');
        assert.equal(aPass?.workId, 'w-a');
        assert.equal(aPass?.targetType, 'passage');

        // 9c. Late-bound book added after notes file: cached load must match fresh rebuild
        await writeRel('notes/w-late.jsonl', '{"id":"a-late","target":"t-late-1:1"}\n');
        const beforeLate = await loadArchive(tmpEdge);
        assert.equal(beforeLate.annotations.find((a) => a.id === 'a-late')?.textId, null);
        await writeBook('w-late', 'w-late', 't-late-1');
        const afterLateCached = await loadArchive(tmpEdge);
        assert.equal(afterLateCached.annotations.find((a) => a.id === 'a-late')?.textId, 't-late-1', 'Late-bound annotation did not resolve textId');

        // 9d. Odd / wrong-typed values in hand-edited JSON/JSONL must not crash sync
        await writeRel('notes/w-odd.jsonl', '{"id":"a-odd1","target":5}\n{"id":"a-odd2","date":true}\n');
        await writeRel('summons/s-odd.json', { prompt: ['a'], agent: { a: 1 } });
        await writeRel('books/w-odd/meta.json', { id: 'w-odd', status: {} });
        await writeRel('manuscripts/m-odd/manuscript.json', { started: true });
        const oddData = await loadArchive(tmpEdge);
        assert.ok(oddData.works.some((w) => w.id === 'w-odd'), 'Work with odd status failed to load');
        assert.ok(oddData.manuscripts.some((m) => m.id === 'm-odd'), 'Manuscript with odd started failed to load');

        // 9e. Mid-file corruption (64 KiB overwritten with 0xAB at 20% offset) must auto-rebuild
        const devCopy = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-corrupt-'));
        try {
          await fs.cp(path.join(DEV_ARCHIVE, 'books', 'w-moby-dick'), path.join(devCopy, 'books', 'w-moby-dick'), { recursive: true });
          const clean = await loadArchive(devCopy);
          const dbPath = path.join(devCopy, '.alexandria', 'index.db');
          const buf = await fs.readFile(dbPath);
          const offset = Math.floor((buf.length * 0.2) / 4096) * 4096;
          const patchLen = Math.min(65536, Math.max(4096, buf.length - offset));
          buf.fill(0xab, offset, offset + patchLen);
          await fs.writeFile(dbPath, buf);

          const recovered = await loadArchive(devCopy);
          assert.equal(recovered.works.length, clean.works.length, 'Mid-file corrupt DB did not recover works');
          assert.equal(recovered.texts.length, clean.texts.length, 'Mid-file corrupt DB did not recover texts');
        } finally {
          await fs.rm(devCopy, { recursive: true, force: true }).catch(() => {});
        }

        // 9f. Compare cached load against fresh rebuild after deleting .alexandria
        const cachedSnap = await loadArchive(tmpEdge);
        await fs.rm(path.join(tmpEdge, '.alexandria'), { recursive: true, force: true });
        const rebuiltSnap = await loadArchive(tmpEdge);
        assert.deepEqual(cachedSnap, rebuiltSnap, 'Cached archive diverged from fresh rebuild');
      } finally {
        await fs.rm(tmpEdge, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 10. Wildcard folder names (_ and %), damaged cached JSON recovery, hostile toString/valueOf objects, manuscript chapter array order, and .alexandria/undo preservation
    await check('underscore/percent folder names, damaged cached JSON, hostile objects, and manuscript chapter order work cleanly', async () => {
      const tmpW = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-idx-wild-'));
      const writeRel = async (rel, content) => {
        const p = path.join(tmpW, ...rel.split('/'));
        await fs.mkdir(path.dirname(p), { recursive: true });
        await fs.writeFile(p, typeof content === 'string' ? content : JSON.stringify(content));
      };
      try {
        // 10a. Wildcard characters _ and % in book and manuscript folder names
        for (const n of ['war_and_peace', 'war-and-peace', 'book%50', 'bookX50']) {
          await writeRel(`books/${n}/meta.json`, { id: n, title: n });
          await writeRel(`books/${n}/text/001.json`, { id: `t-${n}`, blocks: [{ text: 'a' }] });
        }
        for (const n of ['my_essay', 'my-essay', 'draft%1', 'draftA1']) {
          await writeRel(`manuscripts/${n}/manuscript.json`, {
            id: n,
            title: n,
            chapters: [
              { n: 3, file: '03.md', title: 'Third first' },
              { n: 1, file: '01.md', title: 'First second' },
              { n: 7, file: '07.md', title: 'Seventh third' },
            ],
          });
          await writeRel(`manuscripts/${n}/03.md`, 'three');
          await writeRel(`manuscripts/${n}/01.md`, 'one');
          await writeRel(`manuscripts/${n}/07.md`, 'seven');
        }

        const init = await loadArchive(tmpW);
        assert.equal(init.works.length, 4);
        assert.equal(init.manuscripts.length, 4);
        // Verify manuscript chapter array order (3, 1, 7) is preserved, not sorted by n
        assert.deepEqual(init.manuscripts[0].chapters.map((c) => c.n), [3, 1, 7], 'Manuscript chapter order must follow manuscript.json array');

        // Remove wildcard-bearing folders first, reload, then remove the lookalikes
        await fs.rm(path.join(tmpW, 'books', 'war_and_peace'), { recursive: true });
        await fs.rm(path.join(tmpW, 'books', 'book%50'), { recursive: true });
        await fs.rm(path.join(tmpW, 'manuscripts', 'my_essay'), { recursive: true });
        await fs.rm(path.join(tmpW, 'manuscripts', 'draft%1'), { recursive: true });
        await loadArchive(tmpW);

        await fs.rm(path.join(tmpW, 'books', 'war-and-peace'), { recursive: true });
        await fs.rm(path.join(tmpW, 'books', 'bookX50'), { recursive: true });
        await fs.rm(path.join(tmpW, 'manuscripts', 'my-essay'), { recursive: true });
        await fs.rm(path.join(tmpW, 'manuscripts', 'draftA1'), { recursive: true });
        const afterRm = await loadArchive(tmpW);
        assert.deepEqual(afterRm.works, [], 'Lookalike books remained after removing underscore/percent sibling');
        assert.deepEqual(afterRm.texts, [], 'Lookalike texts remained after removing underscore/percent sibling');
        assert.deepEqual(afterRm.manuscripts, [], 'Lookalike manuscripts remained after removing underscore/percent sibling');

        // 10b. Hostile objects with { toString: 1, valueOf: 1 } must not crash loading
        await writeRel('books/w-hostile/meta.json', { id: 'w-hostile', title: 'Hostile', subjects: [{ toString: 1, valueOf: 1 }] });
        await writeRel('books/w-hostile/text/001.json', {
          id: 't-hostile-1',
          blocks: [{ text: 'ok', caption: { toString: 1, valueOf: 1 } }],
        });
        await writeRel('manuscripts/ms-hostile/manuscript.json', { id: 'ms-hostile', title: 'Hostile MS', synopsis: [{ toString: 1, valueOf: 1 }] });
        await writeRel('notes/w-hostile.jsonl', '{"id":"a-h1","quote":{"toString":1,"valueOf":1},"note":{"toString":1,"valueOf":1},"target":{"toString":1,"valueOf":1}}\n');
        await writeRel('memory/agents/claude/understanding.jsonl', '{"id":"u-h1","text":{"toString":1,"valueOf":1}}\n');
        const hostileData = await loadArchive(tmpW);
        assert.equal(hostileData.works.length, 1);
        assert.equal(hostileData.manuscripts.length, 1);
        assert.equal(hostileData.annotations.length, 1);
        assert.equal(hostileData.agentMemory.claude.understanding.length, 1);

        // 10b2. Case-only folder rename on Windows (essay -> Essay, then delete Essay)
        await writeRel('manuscripts/essay/manuscript.json', { id: 'ms-case', title: 'Case Test', chapters: [{ file: '01.md', title: 'One' }] });
        await writeRel('manuscripts/essay/01.md', 'hello');
        await loadArchive(tmpW);
        await fs.rename(path.join(tmpW, 'manuscripts', 'essay'), path.join(tmpW, 'manuscripts', 'Essay'));
        const afterCaseRename = await loadArchive(tmpW);
        assert.equal(afterCaseRename.manuscripts.filter((m) => m.id === 'ms-case').length, 1, 'Case-only rename duplicated manuscript');
        await fs.rm(path.join(tmpW, 'manuscripts', 'Essay'), { recursive: true });
        const afterCaseDel = await loadArchive(tmpW);
        assert.equal(afterCaseDel.manuscripts.filter((m) => m.id === 'ms-case').length, 0, 'Case-renamed manuscript remained after delete');

        // 10c. Damaged JSON inside SQLite cache must auto-rebuild without touching sibling .alexandria/undo/
        const undoPath = path.join(tmpW, '.alexandria', 'undo', 'ms-test.json');
        await writeRel('.alexandria/undo/ms-test.json', { kept: true });
        const db = new DatabaseSync(path.join(tmpW, '.alexandria', 'index.db'));
        db.exec('UPDATE works SET meta_json = substr(meta_json, 1, 15)');
        db.close();

        const repaired = await loadArchive(tmpW);
        assert.equal(repaired.works.length, 1);
        assert.equal(repaired.works[0].title, 'Hostile');
        const undoStillThere = JSON.parse(await fs.readFile(undoPath, 'utf8'));
        assert.equal(undoStillThere.kept, true, '.alexandria/undo/ must survive index rebuild');

        // 10d. Dot-prefixed helper files in summons/ (such as summons/.counters.json) must never be indexed as summons
        await writeRel('summons/.counters.json', { next: 2 });
        await writeRel('summons/s-001.json', { id: 's-001', date: '2026-12-22', agent: 'claude', prompt: 'Hello', response: 'World' });
        const withCounters = await loadArchive(tmpW);
        assert.deepEqual(
          withCounters.summons.map((s) => s.id),
          ['s-001'],
          'summons/.counters.json must not be indexed as a summon'
        );
      } finally {
        await fs.rm(tmpW, { recursive: true, force: true }).catch(() => {});
      }
    });
  } finally {
    await fs.rm(tmpEmpty, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpWork, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpWatch, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
