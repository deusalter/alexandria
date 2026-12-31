#!/usr/bin/env node
// Property test: 200 random made-up books with random marks (single paragraph, multi-paragraph further & to/until,
// repeated words, RTL, footnotes, quoteless notes, and unplaceable synthetic-separator marks), mended and stepped back
// — including simulated server stops in the middle of both mending and Step back.
// Verifies zero lost marks, zero changed user words, exact untouched-paragraph preservation, exact positional carry-back
// on changed paragraphs, and exact broken-word counts + txt column-space preservation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mendExistingBook, recoverPendingMends, restoreBookAsItWas } from '../server/import/mend-existing.mjs';
import { importTextBuffer } from '../server/import/text.mjs';
import { ranges } from '../ui/reader/annotation-ranges.js';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name} — ${e.stack || e}`); }
}

// Deterministic PRNG (Mulberry32) so failures are 100% reproducible.
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

const BROKEN_FRAGMENTS = [
  { raw: 'Wait\u00AC ing', mended: 'Waiting' },
  { raw: 'warm\u00AD ing', mended: 'warming' },
  { raw: 'wait- ing', mended: 'waiting' },
  { raw: 'turn\u00AC ing', mended: 'turning' },
  { raw: 'walk- ing', mended: 'walking' },
  { raw: 'pass\u00AD ing', mended: 'passing' },
];
const SCAN_FRAGMENTS = [
  'at 7 : 30 ;',
  'tlie \uFB01rst boat',
  'witli  calm  seas',
  'in the harbour ,',
  'the \uFB02ame burned',
];
const UNTOUCHED_SENTENCES = [
  'The old lantern by the pier showed the boat along the dark quay.',
  'Then the bell rang over the harbour and the tide rose beside the stone wall.',
  'In the evening the sailors watched the fog drift past the lighthouse.',
  'Mary      12      Leeds',
  'שלום לעולם ושלום לכל הספינות בנמל הגדול של הים.',
  'مرحبا بالعالم ومرحبا بكل السفن في الميناء الكبير.',
];

function buildRandomBook(rng, idx) {
  const workId = `w-rand-${idx}`;
  const chCount = randInt(rng, 1, 2);
  const headCore = `HARBOUR BOOK ${idx}`;
  const chapters = [];

  for (let ci = 0; ci < chCount; ci++) {
    const textId = `t-rand-${idx}-${ci + 1}`;
    const blocks = [];
    let n = 0;
    const addBlock = (text, extra = {}) => {
      n++;
      blocks.push({ id: `${textId}:${n}`, n, kind: 'p', text, ...extra });
    };

    // Include 3 repeating running heads so mend-scan confirms and strips them (plus cut paragraphs!).
    const wantHeads = rng() < 0.55;
    const paraCount = randInt(rng, 4, 8);
    let headNum = 2;

    for (let pi = 0; pi < paraCount; pi++) {
      const kindRoll = rng();
      if (pi === 0 || kindRoll < 0.38) {
        // Mended paragraph with broken words + repeated "the" + optional scan faults.
        const bf = pick(rng, BROKEN_FRAGMENTS);
        const sf = rng() < 0.6 ? ' ' + pick(rng, SCAN_FRAGMENTS) : '';
        const text = `The boat was ${bf.raw} by the pier${sf} while the wind crossed the bay and the bell rang.`;
        addBlock(text);
      } else if (kindRoll < 0.60 && pi + 1 < paraCount) {
        // Cut paragraph across a page break (or running head), guaranteed to rejoin.
        const firstHalf = `Having walked down the long quiet harbour lane toward the stone quay, we noticed`;
        const secondHalf = `that the lantern burned steadily above the dark water and the boat waited.`;
        addBlock(firstHalf, { page: String(headNum - 1) });
        if (wantHeads) {
          addBlock(`${headNum} ${headCore}`);
          headNum += 2;
        }
        addBlock(secondHalf, { page: String(headNum) });
        pi++;
      } else if (kindRoll < 0.72 && pi + 1 < paraCount) {
        // Cross-block broken word split ("Wait¬" / "ing ...").
        addBlock(`By the stone steps the lantern kept Wait\u00AC`);
        addBlock(`ing for the ferry across the harbour and the fog lifted.`);
        pi++;
      } else {
        // Untouched paragraph (English with repeated "the", txt column spaces, or RTL Hebrew/Arabic).
        addBlock(pick(rng, UNTOUCHED_SENTENCES));
      }
    }

    // Ensure at least 3 running heads if wantHeads was picked so they actually confirm & get removed.
    if (wantHeads) {
      while (headNum <= 6) {
        addBlock(`${headNum} ${headCore}`);
        addBlock(pick(rng, UNTOUCHED_SENTENCES));
        headNum += 2;
      }
    }

    // Ensure at least one untouched paragraph and one RTL paragraph exist in most books.
    addBlock('The bell rang in the harbour while the crew watched the boat near the quay.');
    if (rng() < 0.7) {
      addBlock(rng() < 0.5
        ? 'שלום לנמל ושלום לסירה הגדולה שעמדה ליד המזח.'
        : 'مرحبا بالميناء ومرحبا بالقارب الكبير عند الرصيف.');
    }

    // Footnotes: one untouched, optionally one with a broken word.
    const footnotes = [
      { id: `${textId}:fn1`, block: `${textId}:1`, mark: '1', paragraphs: ['Note one about the pier and the tide and the harbour.'] },
    ];
    if (rng() < 0.5) {
      footnotes.push({ id: `${textId}:fn2`, block: `${textId}:1`, mark: '2', paragraphs: ['A Wait\u00AC ing ferry note with the bell and the fog.'] });
    }

    chapters.push({
      id: textId,
      title: `Chapter ${ci + 1}`,
      form: 'prose',
      words: blocks.reduce((s, b) => s + b.text.split(/\s+/).filter(Boolean).length, 0),
      chars: blocks.reduce((s, b) => s + b.text.length, 0),
      blocks,
      footnotes,
    });
  }

  return { workId, chapters };
}

function findAllOccurrences(text, needle) {
  const out = [];
  let at = 0;
  while ((at = text.indexOf(needle, at)) >= 0) {
    out.push(at);
    at += 1;
  }
  return out;
}

function makeRandomMarks(rng, workId, chapters, prefix, { includeSyntheticBad = false, mergedInfo = null } = {}) {
  const marks = [];
  let seq = 0;
  const nextId = () => `${prefix}-${++seq}`;

  for (const ch of chapters) {
    const blocks = ch.blocks;
    if (!blocks.length) continue;

    // 1. Repeated-word mark ("the" or RTL repeated word) on a random block (often 2nd or 3rd occurrence!).
    for (let k = 0; k < 2; k++) {
      const b = pick(rng, blocks);
      const needle = b.text.includes('the') ? 'the' : b.text.includes('שלום') ? 'שלום' : b.text.includes('مرحبا') ? 'مرحبا' : null;
      if (needle) {
        const occs = findAllOccurrences(b.text, needle);
        if (occs.length) {
          const occIdx = occs.length > 1 ? randInt(rng, 1, occs.length - 1) : 0;
          const start = occs[occIdx];
          marks.push({
            id: nextId(), workId, textId: ch.id, target: b.id,
            start, end: start + needle.length, quote: needle,
            kind: 'note', note: `User note ${prefix} repeated #${occIdx} on ${b.id}`,
            _occIdx: occIdx, _needle: needle,
          });
        }
      }
    }

    // 2. Random inline slice inside a block (including over mended words or RTL!).
    for (let k = 0; k < 2; k++) {
      const b = pick(rng, blocks);
      if (b.text.length >= 12) {
        const start = randInt(rng, 0, Math.max(0, b.text.length - 10));
        const end = randInt(rng, start + 3, Math.min(b.text.length, start + 24));
        const q = b.text.slice(start, end);
        if (q.trim()) {
          marks.push({
            id: nextId(), workId, textId: ch.id, target: b.id,
            start, end, quote: q, kind: 'mark', note: rng() < 0.5 ? `Slice note ${prefix} ${seq}` : '',
          });
        }
      }
    }

    // 3. Multi-paragraph `further` mark across 2 (or 3) paragraphs.
    if (blocks.length >= 2) {
      const bi = randInt(rng, 0, blocks.length - 2);
      const b1 = blocks[bi], b2 = blocks[bi + 1];
      if (b1.text.length >= 8 && b2.text.length >= 8) {
        const s1 = randInt(rng, 0, Math.max(0, b1.text.length - 6));
        const e1 = b1.text.length;
        const e2 = randInt(rng, 4, Math.min(b2.text.length, 20));
        const q1 = b1.text.slice(s1, e1);
        const q2 = b2.text.slice(0, e2);
        if (q1.trim() && q2.trim()) {
          marks.push({
            id: nextId(), workId, textId: ch.id, target: b1.id,
            start: s1, end: e1,
            further: [{ block: b2.id, start: 0, end: e2 }],
            quote: `${q1}\n\n${q2}`,
            kind: 'note', note: `Multi-para further ${prefix} ${seq}`,
          });
        }
      }
    }

    // 4. Multi-paragraph `to`/`until` mark across 2 blocks.
    if (blocks.length >= 2 && rng() < 0.5) {
      const bi = randInt(rng, 0, blocks.length - 2);
      const b1 = blocks[bi], b2 = blocks[bi + 1];
      if (b1.text.length >= 8 && b2.text.length >= 8) {
        const s1 = randInt(rng, 0, Math.max(0, b1.text.length - 6));
        const u2 = randInt(rng, 4, Math.min(b2.text.length, 16));
        const q1 = b1.text.slice(s1);
        const q2 = b2.text.slice(0, u2);
        if (q1.trim() && q2.trim()) {
          marks.push({
            id: nextId(), workId, textId: ch.id, target: b1.id,
            start: s1, end: b1.text.length, to: b2.id, until: u2,
            quote: `${q1}\n${q2}`,
            kind: 'note', note: `Multi-para to/until ${prefix} ${seq}`,
          });
        }
      }
    }

    // 5. Note without quoted words (paragraph-level note).
    {
      const b = pick(rng, blocks);
      marks.push({
        id: nextId(), workId, textId: ch.id, target: b.id,
        kind: 'note', note: `Quoteless paragraph note ${prefix} ${seq} on ${b.id}`,
      });
    }

    // 6. Footnote mark (both untouched fn1 and possibly-mended fn2).
    for (const fn of ch.footnotes || []) {
      const fnText = (fn.paragraphs || []).join('\n');
      if (fnText.length >= 10) {
        const start = randInt(rng, 0, Math.max(0, fnText.length - 8));
        const end = randInt(rng, start + 3, Math.min(fnText.length, start + 15));
        const q = fnText.slice(start, end);
        if (q.trim()) {
          marks.push({
            id: nextId(), workId, textId: ch.id, target: fn.id,
            start, end, quote: q, kind: 'note', note: `Footnote note ${prefix} ${fn.id}`,
          });
        }
      }
    }

    // 7. Post-mend mark spanning RIGHT across a merged cut paragraph or impossible synthetic-space mark.
    if (includeSyntheticBad && mergedInfo) {
      const hit = mergedInfo.find((m) => m.chId === ch.id);
      if (hit) {
        const blk = blocks.find((b) => b.id === hit.intoId);
        if (blk && hit.clampPrev > 4 && hit.offset + 5 <= blk.text.length) {
          // Mark spanning across the merged cut-paragraph seam!
          const s = hit.clampPrev - 4;
          const e = hit.offset + 5;
          marks.push({
            id: nextId(), workId, textId: ch.id, target: blk.id,
            start: s, end: e, quote: blk.text.slice(s, e),
            kind: 'note', note: `Across rejoined seam ${prefix}`,
          });
          // Truly unplaceable inline mark: strictly on the 1-char synthetic separator space!
          if (hit.offset === hit.clampPrev + 1) {
            marks.push({
              id: nextId(), workId, textId: ch.id, target: blk.id,
              start: hit.clampPrev, end: hit.offset, quote: blk.text.slice(hit.clampPrev, hit.offset),
              kind: 'note', note: `Unplaceable separator note ${prefix}`,
              _expectFallback: true,
            });
          }
        }
      }
    }
  }
  return marks;
}

const stripMeta = (m) => {
  const copy = { ...m };
  delete copy._occIdx;
  delete copy._needle;
  delete copy._expectFallback;
  return copy;
};

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'alx-mend-200-'));

try {
  await check('200 random made-up books with random marks mend and Step back without losing any mark or word (including mid-operation server stops)', async () => {
    const rng = makeRng(20261230);
    const applyStopSteps = [null, null, 'chapter:001.json', 'notes', 'meta', 'remove-plan'];
    const undoStopSteps = [null, null, 'undo:chapter:001.json', 'undo:meta', 'undo:notes', 'undo:remove-plan'];
    let totalBooksMended = 0;
    let totalMarksVerified = 0;
    let totalFallbacksVerified = 0;

    for (let i = 0; i < 200; i++) {
      const arch = path.join(root, `b-${i}`);
      const { workId, chapters } = buildRandomBook(rng, i);
      const bookDir = path.join(arch, 'books', workId);
      const textDir = path.join(bookDir, 'text');
      await fs.mkdir(textDir, { recursive: true });
      await fs.mkdir(path.join(arch, 'notes'), { recursive: true });
      await fs.mkdir(path.join(arch, '.trash'), { recursive: true });
      await fs.writeFile(path.join(bookDir, 'source.txt'), 'SRC', 'utf8');

      const meta = {
        id: workId, title: `Book ${i}`, short: `Book ${i}`, author: 'Maren Hale',
        kind: 'novel', language: 'English', sourceFormat: 'txt', sourceHash: `h-${i}`,
        textIds: chapters.map((c) => c.id),
        toc: chapters.map((c) => ({ label: c.title, textId: c.id, depth: 0, chars: c.chars })),
      };
      await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
      const origChapterRaws = new Map();
      const origBlocksByCh = new Map();
      const origFootnotesByCh = new Map();
      for (let ci = 0; ci < chapters.length; ci++) {
        const fname = `${String(ci + 1).padStart(3, '0')}.json`;
        const raw = JSON.stringify(chapters[ci], null, 2) + '\n';
        await fs.writeFile(path.join(textDir, fname), raw, 'utf8');
        origChapterRaws.set(fname, raw);
        origBlocksByCh.set(chapters[ci].id, new Map(chapters[ci].blocks.map((b) => [b.id, b])));
        origFootnotesByCh.set(chapters[ci].id, new Map((chapters[ci].footnotes || []).map((f) => [f.id, (f.paragraphs || []).join('\n')])));
      }

      // Pre-mend marks: avoid placing marks on blocks that are running heads to be removed,
      // and avoid placing footnote marks on fn2 (which has a broken word and would skip that chapter).
      const safePreChapters = chapters.map((c) => ({
        ...c,
        blocks: c.blocks.filter((b) => !b.text.includes(`HARBOUR BOOK ${i}`)),
        footnotes: (c.footnotes || []).filter((f) => f.id.endsWith(':fn1')),
      }));
      const preMarks = makeRandomMarks(rng, workId, safePreChapters, 'pre');
      const notesPath = path.join(arch, 'notes', `${workId}.jsonl`);
      await fs.writeFile(notesPath, preMarks.map((m) => JSON.stringify(stripMeta(m))).join('\n') + '\n', 'utf8');

      // Mend (with simulated server stop on 2/3 of books!).
      const stopApply = applyStopSteps[i % applyStopSteps.length];
      let res;
      if (stopApply) {
        let hitStop = false;
        try {
          res = await mendExistingBook(arch, workId, {
            onBeforeStep: (step) => {
              if (step === stopApply) { hitStop = true; throw new Error('SIM_STOP_APPLY'); }
            },
          });
        } catch (err) {
          if (err.message !== 'SIM_STOP_APPLY') throw err;
        }
        if (hitStop) {
          const rec = await recoverPendingMends(arch);
          assert.equal(rec, 1, `book ${i}: apply recovery should recover 1 book at ${stopApply}`);
        }
      } else {
        res = await mendExistingBook(arch, workId);
      }

      const metaAfterMend = JSON.parse(await fs.readFile(path.join(bookDir, 'meta.json'), 'utf8'));
      assert.ok(metaAfterMend.scanMended, `book ${i}: expected book to be mended`);
      totalBooksMended++;

      // Read post-mend chapters and notes.
      const postChapters = [];
      const postBlocksByCh = new Map();
      for (let ci = 0; ci < chapters.length; ci++) {
        const fname = `${String(ci + 1).padStart(3, '0')}.json`;
        const ch = JSON.parse(await fs.readFile(path.join(textDir, fname), 'utf8'));
        postChapters.push(ch);
        postBlocksByCh.set(ch.id, new Map(ch.blocks.map((b) => [b.id, b])));
      }

      // Inspect backup ops to locate any merged seam for targeted post-mend seam & unplaceable tests.
      const backupGz = await fs.readFile(path.join(bookDir, 'as-it-was.json.gz'));
      const { gunzipSync } = await import('node:zlib');
      const backupObj = JSON.parse(gunzipSync(backupGz).toString('utf8'));
      const mergedInfo = [];
      for (const [chId, ops] of Object.entries(backupObj.opsByChapter || {})) {
        for (const op of ops) {
          if (op.type === 'merge') mergedInfo.push({ chId, ...op });
        }
      }

      // Read mended notes, edit one pre-mend note's commentary, and add random post-mend marks!
      const liveNotes = (await fs.readFile(notesPath, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      assert.equal(liveNotes.length, preMarks.length, `book ${i}: pre-mend marks count preserved after mend`);
      if (liveNotes.length) {
        liveNotes[0].note = `Edited commentary after mend on book ${i}`;
      }
      const postMarks = makeRandomMarks(rng, workId, postChapters, 'post', { includeSyntheticBad: true, mergedInfo });
      // Also add one intentionally corrupted post-mend mark on a changed paragraph to test graceful paragraph-note fallback!
      const changedCh = postChapters.find((ch) => (backupObj.opsByChapter?.[ch.id] || []).length > 0);
      if (changedCh) {
        const changedOp = backupObj.opsByChapter[changedCh.id].find((o) => o.type === 'edit' || o.type === 'merge');
        const changedBid = changedOp?.blockId || changedOp?.intoId;
        if (changedBid) {
          postMarks.push({
            id: 'post-corrupt', workId, textId: changedCh.id, target: changedBid,
            start: 9999, end: 10010, quote: 'words that never stood here',
            kind: 'mark', note: 'Keep these exact user words on fallback.',
            _expectFallback: true,
          });
        }
      }

      const expectedBeforeUndo = [...liveNotes, ...postMarks.map(stripMeta)];
      await fs.writeFile(notesPath, expectedBeforeUndo.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf8');

      // Step back (with simulated server stop in the middle of Step back on 2/3 of books!).
      const stopUndo = undoStopSteps[(i + 1) % undoStopSteps.length];
      if (stopUndo) {
        let hitUndoStop = false;
        try {
          await restoreBookAsItWas(arch, workId, {
            onBeforeStep: (step) => {
              if (step === stopUndo) { hitUndoStop = true; throw new Error('SIM_STOP_UNDO'); }
            },
          });
        } catch (err) {
          if (err.message !== 'SIM_STOP_UNDO') throw err;
        }
        if (hitUndoStop) {
          const rec = await recoverPendingMends(arch);
          assert.equal(rec, 1, `book ${i}: undo recovery should recover 1 book at ${stopUndo}`);
        }
      } else {
        await restoreBookAsItWas(arch, workId);
      }

      // 1. Every chapter restored byte-for-byte to pre-mend state.
      for (const [fname, origRaw] of origChapterRaws) {
        assert.equal(await fs.readFile(path.join(textDir, fname), 'utf8'), origRaw, `book ${i}: ${fname} must match original bytes`);
      }
      const metaAfterUndo = JSON.parse(await fs.readFile(path.join(bookDir, 'meta.json'), 'utf8'));
      assert.equal(metaAfterUndo.scanMended, undefined, `book ${i}: scanMended cleared`);
      assert.equal(metaAfterUndo.scanMendedDeclined, true, `book ${i}: scanMendedDeclined set`);
      assert.equal(await fs.stat(path.join(bookDir, '.mend-plan.json')).catch(() => null), null, `book ${i}: plan file removed`);
      assert.equal(await fs.stat(path.join(bookDir, 'as-it-was.json.gz')).catch(() => null), null, `book ${i}: backup removed`);

      // 2. Compare ALL marks and notes: ZERO lost marks, ZERO lost/altered user commentary!
      const restoredNotes = (await fs.readFile(notesPath, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      assert.equal(restoredNotes.length, expectedBeforeUndo.length, `book ${i}: mark count must match before & after Step back`);

      const byIdRestored = new Map(restoredNotes.map((n) => [n.id, n]));
      const preById = new Map(preMarks.map((m) => [m.id, stripMeta(m)]));
      const postMetaById = new Map(postMarks.map((m) => [m.id, m]));

      for (const orig of expectedBeforeUndo) {
        const got = byIdRestored.get(orig.id);
        assert.ok(got, `book ${i}: missing mark ${orig.id}`);
        assert.equal(got.note, orig.note, `book ${i}: user note on ${orig.id} must be verbatim`);
        totalMarksVerified++;

        // Pre-mend marks must have exact pre-mend anchor coordinates restored!
        if (preById.has(orig.id)) {
          const pre = preById.get(orig.id);
          for (const k of ['target', 'block', 'start', 'end', 'quote', 'to', 'until', 'further']) {
            assert.deepEqual(got[k], pre[k], `book ${i}: pre-mend mark ${orig.id} field ${k} mismatch`);
          }
          continue;
        }

        // Post-mend marks: verify untouched stay identical, changed match restored text verbatim, fallbacks keep words.
        const pm = postMetaById.get(orig.id);
        const chId = (got.target || got.block).split(':')[0];
        const origBlocks = origBlocksByCh.get(chId);
        const postBlocks = postBlocksByCh.get(chId);

        if (pm?._expectFallback) {
          assert.equal(got.quote, orig.quote, `book ${i}: fallback mark ${orig.id} kept its words`);
          assert.equal(got.start, undefined, `book ${i}: fallback mark ${orig.id} cleared broken inline start`);
          totalFallbacksVerified++;
          continue;
        }

        // Quoteless note stays on its paragraph untouched.
        if (!orig.quote) {
          assert.equal(got.target, orig.target, `book ${i}: quoteless note target stayed`);
          continue;
        }

        // Footnote mark.
        if (/:fn\d+$/.test(orig.target)) {
          const fnText = origFootnotesByCh.get(chId)?.get(orig.target);
          assert.ok(typeof fnText === 'string', `book ${i}: footnote exists`);
          if (Number.isInteger(got.start) && Number.isInteger(got.end)) {
            assert.equal(fnText.slice(got.start, got.end), got.quote, `book ${i}: footnote slice matches quote`);
          }
          continue;
        }

        // Check if every block referenced by `orig` was completely untouched by the mend.
        const origRefIds = [orig.target, ...(orig.further || []).map((f) => f.block), ...(orig.to ? [orig.to] : [])];
        const allUntouched = origRefIds.every((bid) => origBlocks.get(bid)?.text === postBlocks.get(bid)?.text);
        if (allUntouched) {
          for (const k of ['target', 'block', 'start', 'end', 'quote', 'to', 'until', 'further']) {
            assert.deepEqual(got[k], orig[k], `book ${i}: untouched-paragraph mark ${orig.id} field ${k} must not move`);
          }
          continue;
        }

        // Changed paragraph: inline coordinates must slice restored blocks cleanly!
        if (Array.isArray(got.further) && got.further.length) {
          const parts = ranges(got);
          assert.ok(parts && parts.length >= 2, `book ${i}: restored further mark ${orig.id} must satisfy ranges()`);
          for (const p of parts) {
            assert.equal(origBlocks.get(p.block)?.text.slice(p.start, p.end), p.quote, `book ${i}: further part slice mismatch`);
          }
        } else if (typeof got.to === 'string' && Number.isInteger(got.until)) {
          const tA = origBlocks.get(got.target)?.text || '';
          const tB = origBlocks.get(got.to)?.text || '';
          assert.ok(got.quote.startsWith(tA.slice(got.start)), `book ${i}: to/until start mismatch`);
          assert.ok(got.quote.endsWith(tB.slice(0, got.until)), `book ${i}: to/until end mismatch`);
        } else if (Number.isInteger(got.start) && Number.isInteger(got.end)) {
          const blkText = origBlocks.get(got.target)?.text;
          assert.equal(blkText.slice(got.start, got.end), got.quote, `book ${i}: changed-para mark ${orig.id} slice must match restored text`);
        } else {
          // Rare legitimate fallback (e.g. random 3-char slice that fell strictly inside a removed/synthetic span).
          assert.equal(got.quote, orig.quote, `book ${i}: fallback mark ${orig.id} preserved words`);
        }
      }

      // Clean each book dir immediately so temp disk usage stays tiny.
      await fs.rm(arch, { recursive: true, force: true });
    }

    assert.equal(totalBooksMended, 200);
    assert.ok(totalMarksVerified > 2500, `expected >2500 marks verified, got ${totalMarksVerified}`);
    assert.ok(totalFallbacksVerified >= 150, `expected >=150 fallback marks verified, got ${totalFallbacksVerified}`);
  });

  await check('brokenWords counts only broken words (not spaces, running heads, cut paragraphs, or ligatures) and txt column spaces stay intact', async () => {
    const arch = path.join(root, 'counts-and-cols');
    const workId = 'w-cols';
    const bookDir = path.join(arch, 'books', workId);
    const textDir = path.join(bookDir, 'text');
    await fs.mkdir(textDir, { recursive: true });
    await fs.mkdir(path.join(arch, 'notes'), { recursive: true });
    await fs.mkdir(path.join(arch, '.trash'), { recursive: true });
    await fs.writeFile(path.join(bookDir, 'source.txt'), 'SRC', 'utf8');

    const blocks = [
      { id: 't-cols-1:1', n: 1, kind: 'p', text: 'She stood Wait\u00AC ing  by the pier at 7 : 30 ; tlie \uFB01rst boat came.' },
      { id: 't-cols-1:2', n: 2, kind: 'p', text: 'Mary      12      Leeds' },
      { id: 't-cols-1:3', n: 3, kind: 'p', text: 'John      14      York\nAnne       9      Hull' },
      { id: 't-cols-1:4', n: 4, kind: 'p', text: 'Having walked down the long stone harbour wall toward the cold channel,' },
      { id: 't-cols-1:5', n: 5, kind: 'p', text: '2 THE QUAY REGISTER' },
      { id: 't-cols-1:6', n: 6, kind: 'p', text: 'we noticed the ferry had already left the mooring.' },
      { id: 't-cols-1:7', n: 7, kind: 'p', text: '4 THE QUAY REGISTER' },
      { id: 't-cols-1:8', n: 8, kind: 'p', text: 'The bells rang across the bay.' },
      { id: 't-cols-1:9', n: 9, kind: 'p', text: '6 THE QUAY REGISTER' },
      { id: 't-cols-1:10', n: 10, kind: 'p', text: 'Night settled over the pier.' },
    ];
    const ch = { id: 't-cols-1', title: 'Ch 1', form: 'prose', words: 60, chars: blocks.reduce((s, b) => s + b.text.length, 0), blocks, footnotes: [] };
    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: workId, title: 'The Quay Register', short: 'The Quay Register', author: 'Maren Hale',
      kind: 'novel', language: 'English', sourceFormat: 'txt', sourceHash: 'h-cols',
      textIds: ['t-cols-1'], toc: [{ label: 'Ch 1', textId: 't-cols-1', depth: 0, chars: ch.chars }],
    }, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(textDir, '001.json'), JSON.stringify(ch, null, 2) + '\n', 'utf8');

    const res = await mendExistingBook(arch, workId);
    assert.equal(res.status, 'mended');
    assert.equal(res.brokenWords, 1, `expected exactly 1 broken word, got ${JSON.stringify(res)}`);
    assert.ok(res.count >= 8, `total scan/space/word mends should still be >= 8, got ${res.count}`);
    const metaAfter = JSON.parse(await fs.readFile(path.join(bookDir, 'meta.json'), 'utf8'));
    assert.equal(metaAfter.scanMended.brokenWords, 1);

    const chAfter = JSON.parse(await fs.readFile(path.join(textDir, '001.json'), 'utf8'));
    assert.equal(chAfter.blocks[0].text, 'She stood Waiting by the pier at 7:30; the first boat came.');
    assert.equal(chAfter.blocks.find((b) => b.id === 't-cols-1:2').text, 'Mary      12      Leeds', 'txt single-line column spaces preserved');
    assert.equal(chAfter.blocks.find((b) => b.id === 't-cols-1:3').text, 'John      14      York\nAnne       9      Hull', 'txt multi-line column spaces preserved');

    // Fresh TXT import also preserves column spaces.
    const impArch = path.join(root, 'imp-txt');
    const txtPayload = [
      'Register of Boats',
      'by Maren Hale',
      '',
      'Mary      12      Leeds',
      'John      14      York',
      'Anne       9      Hull',
      '',
      'Harbour Roll',
      '-----------------------',
      'Mary      12      Leeds',
      'John      14      York',
      '',
      'All hands stood Wait\u00AC ing  by the stone pier.',
    ].join('\n');
    const { work } = await importTextBuffer(impArch, Buffer.from(txtPayload, 'utf8'), 'register.txt');
    const impCh = JSON.parse(await fs.readFile(path.join(impArch, 'books', work.id, 'text', '001.json'), 'utf8'));
    const colBlock = impCh.blocks.find((b) => b.text.startsWith('Mary'));
    assert.ok(colBlock, 'imported column block present');
    assert.equal(colBlock.text, 'Mary      12      Leeds\nJohn      14      York\nAnne       9      Hull', 'imported txt preserves column spacing');
    const headedColBlock = impCh.blocks.find((b) => b.text.startsWith('Harbour Roll'));
    assert.ok(headedColBlock, 'imported headed table block present');
    assert.equal(
      headedColBlock.text,
      'Harbour Roll\n-----------------------\nMary      12      Leeds\nJohn      14      York',
      'imported txt preserves column spacing alongside a title and dashed rule'
    );
    const proseBlock = impCh.blocks.find((b) => b.text.includes('Waiting'));
    assert.equal(proseBlock.text, 'All hands stood Waiting by the stone pier.', 'ordinary prose broken words and double spaces still mend');
  });

  await check('repeated-word mark in changed paragraph keeps exact occurrence; legacy backup without opsByChapter also steps back cleanly', async () => {
    const { gzipSync, gunzipSync } = await import('node:zlib');
    const arch = path.join(root, 'legacy-and-occ');
    const workId = 'w-leg';
    const bookDir = path.join(arch, 'books', workId);
    const textDir = path.join(bookDir, 'text');
    await fs.mkdir(textDir, { recursive: true });
    await fs.mkdir(path.join(arch, 'notes'), { recursive: true });
    await fs.mkdir(path.join(arch, '.trash'), { recursive: true });
    await fs.writeFile(path.join(bookDir, 'source.txt'), 'SRC', 'utf8');

    const b1 = 'The boat was Wait\u00AC ing by the pier while the wind crossed the bay.';
    const b2 = 'In the evening the sailors watched the fog near the lighthouse.';
    const ch = {
      id: 't-leg-1', title: 'Ch 1', form: 'prose', words: 24, chars: b1.length + b2.length,
      blocks: [
        { id: 't-leg-1:1', n: 1, kind: 'p', text: b1 },
        { id: 't-leg-1:2', n: 2, kind: 'p', text: b2 },
      ],
      footnotes: [],
    };
    await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
      id: workId, title: 'Legacy Check', short: 'Legacy Check', author: 'Maren Hale',
      kind: 'novel', language: 'English', sourceFormat: 'txt', sourceHash: 'h-leg',
      textIds: ['t-leg-1'], toc: [{ label: 'Ch 1', textId: 't-leg-1', depth: 0, chars: ch.chars }],
    }, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(textDir, '001.json'), JSON.stringify(ch, null, 2) + '\n', 'utf8');

    const res = await mendExistingBook(arch, workId);
    assert.equal(res.status, 'mended');
    assert.equal(res.brokenWords, 1);

    // Strip opsByChapter from as-it-was.json.gz to simulate a backup written before this change.
    const backupPath = path.join(bookDir, 'as-it-was.json.gz');
    const rawBackup = JSON.parse(gunzipSync(await fs.readFile(backupPath)).toString('utf8'));
    delete rawBackup.opsByChapter;
    await fs.writeFile(backupPath, gzipSync(Buffer.from(JSON.stringify(rawBackup), 'utf8')));

    const chMended = JSON.parse(await fs.readFile(path.join(textDir, '001.json'), 'utf8'));
    const m1 = chMended.blocks[0].text;
    const m2 = chMended.blocks[1].text;
    const occ1 = findAllOccurrences(m1, 'the');
    const occ2 = findAllOccurrences(m2, 'the');
    assert.ok(occ1.length >= 3 && occ2.length >= 3);

    // Mark the 3rd "the" in the changed paragraph, the 2nd "the" in the untouched paragraph, and a quoteless note.
    const notesPath = path.join(arch, 'notes', `${workId}.jsonl`);
    const postMarks = [
      { id: 'n-ch', workId, textId: 't-leg-1', target: 't-leg-1:1', start: occ1[2], end: occ1[2] + 3, quote: 'the', kind: 'mark', note: 'third the' },
      { id: 'n-un', workId, textId: 't-leg-1', target: 't-leg-1:2', start: occ2[1], end: occ2[1] + 3, quote: 'the', kind: 'mark', note: 'second the' },
      { id: 'n-noq', workId, textId: 't-leg-1', target: 't-leg-1:2', kind: 'note', note: 'no quote here' },
    ];
    await fs.writeFile(notesPath, postMarks.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');

    await restoreBookAsItWas(arch, workId);
    const restored = (await fs.readFile(notesPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    const origOcc1 = findAllOccurrences(b1, 'the');
    assert.equal(restored[0].start, origOcc1[2], '3rd "the" in changed paragraph landed on exact 3rd occurrence');
    assert.equal(b1.slice(restored[0].start, restored[0].end), 'the');
    assert.equal(restored[1].start, occ2[1], '2nd "the" in untouched paragraph stayed exact');
    assert.equal(restored[2].note, 'no quote here');
  });

  await check('footnote highlight after ligature + soft-hyphen mend returns to exact words on Step back (with and without fnOpsByChapter)', async () => {
    const { gzipSync, gunzipSync } = await import('node:zlib');
    const origFn = '\uFB01rst the some\u00AC where she the harbour boat boat she pier. some\u00AC where again the end.';
    const expectedMendedFn = 'first the somewhere she the harbour boat boat she pier. somewhere again the end.';

    for (const stripFnOps of [false, true]) {
      const arch = path.join(root, `fn-lig-shy-${stripFnOps ? 'legacy' : 'ops'}`);
      const workId = 'w-fn-undo';
      const bookDir = path.join(arch, 'books', workId);
      const textDir = path.join(bookDir, 'text');
      await fs.mkdir(textDir, { recursive: true });
      await fs.mkdir(path.join(arch, 'notes'), { recursive: true });
      await fs.mkdir(path.join(arch, '.trash'), { recursive: true });
      await fs.writeFile(path.join(bookDir, 'source.pdf'), 'PDF', 'utf8');

      const ch = {
        id: 't-fn-1', title: 'Ch 1', form: 'prose', words: 36, chars: 220,
        blocks: [
          { id: 't-fn-1:1', n: 1, kind: 'p', text: 'Somewhere along the stone pier the boat waited in the fog.' },
        ],
        footnotes: [
          { id: 't-fn-1:fn1', mark: '1', block: 't-fn-1:1', paragraphs: [origFn] },
        ],
      };
      await fs.writeFile(path.join(bookDir, 'meta.json'), JSON.stringify({
        id: workId, title: 'Footnote Undo', author: 'E. Lind', sourceFormat: 'pdf',
        language: 'en', textIds: ['t-fn-1'], toc: [{ title: 'Ch 1', textId: 't-fn-1', chars: ch.chars }],
      }, null, 2) + '\n', 'utf8');
      await fs.writeFile(path.join(textDir, '001.json'), JSON.stringify(ch, null, 2) + '\n', 'utf8');

      const res = await mendExistingBook(arch, workId);
      assert.equal(res.status, 'mended');
      const chAfter = JSON.parse(await fs.readFile(path.join(textDir, '001.json'), 'utf8'));
      assert.equal(chAfter.footnotes[0].paragraphs[0], expectedMendedFn);

      if (stripFnOps) {
        const backupPath = path.join(bookDir, 'as-it-was.json.gz');
        const rawBackup = JSON.parse(gunzipSync(await fs.readFile(backupPath)).toString('utf8'));
        delete rawBackup.fnOpsByChapter;
        await fs.writeFile(backupPath, gzipSync(Buffer.from(JSON.stringify(rawBackup), 'utf8')));
      }

      const idxHere = expectedMendedFn.indexOf('here ');
      const idxWhere = expectedMendedFn.indexOf('where ');
      const idxSome = expectedMendedFn.indexOf('somewhere ');
      const notesPath = path.join(arch, 'notes', `${workId}.jsonl`);
      const marks = [
        { id: 'fn-here', workId, textId: 't-fn-1', target: 't-fn-1:fn1', start: idxHere, end: idxHere + 5, quote: 'here ', kind: 'mark' },
        { id: 'fn-where', workId, textId: 't-fn-1', target: 't-fn-1:fn1', start: idxWhere, end: idxWhere + 6, quote: 'where ', kind: 'mark' },
        { id: 'fn-some', workId, textId: 't-fn-1', target: 't-fn-1:fn1', start: idxSome, end: idxSome + 10, quote: 'somewhere ', kind: 'mark' },
      ];
      await fs.writeFile(notesPath, marks.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');

      await restoreBookAsItWas(arch, workId);
      const restored = (await fs.readFile(notesPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
      const mode = stripFnOps ? 'legacy diff' : 'fnOpsByChapter';
      assert.equal(restored[0].quote, 'here ', `${mode}: "here " must come back as "here ", got ${JSON.stringify(restored[0].quote)}`);
      assert.equal(origFn.slice(restored[0].start, restored[0].end), 'here ');
      assert.equal(restored[1].quote, 'where ', `${mode}: "where " must come back as "where ", got ${JSON.stringify(restored[1].quote)}`);
      assert.equal(origFn.slice(restored[1].start, restored[1].end), 'where ');
      assert.equal(restored[2].quote, 'some\u00AC where ', `${mode}: "somewhere " must come back as "some¬ where ", got ${JSON.stringify(restored[2].quote)}`);
      assert.equal(origFn.slice(restored[2].start, restored[2].end), 'some\u00AC where ');
    }
  });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}

console.log(`failed: ${failed}`);
process.exit(failed ? 1 : 0);
