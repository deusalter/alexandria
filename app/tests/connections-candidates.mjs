#!/usr/bin/env node
// Local candidate generator test suite for Alexandria connections.
// Tests empty archive, one-book archive, boilerplate filtering, all 7 detectors,
// exact verbatim span invariants, rebuildable cache, opt-in local static embeddings,
// about/between scoping, preference re-ranking, determinism, and 10-book starter archive.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { createAnnotation, createManuscript, saveManuscriptChapter, createMemoryEntry } from '../server/writes.mjs';
import {
  canonicalPairKey,
  countWords,
  extractVerbatimSpan,
  locateVerbatimQuote,
} from '../server/connections/text-utils.mjs';
import { extractArchiveUnits, resolveArchiveRefText } from '../server/connections/units.mjs';
import {
  buildUnitEmbeddings,
  fetchLocalEmbeddingModel,
  loadLocalModelTable,
} from '../server/connections/embeddings.mjs';
import {
  buildCandidateBetween,
  generateCandidates,
} from '../server/connections/candidates.mjs';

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

async function writeBook(archiveDir, { id, title, short, author, year, chapters }) {
  const bookDir = path.join(archiveDir, 'books', id);
  const textIds = [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const n = i + 1;
    const textId = `t-${id.replace(/^w-/, '')}-${n}`;
    textIds.push(textId);
    const blocks = ch.blocks.map((text, bi) => ({
      id: `${textId}:${bi + 1}`,
      n: bi + 1,
      kind: 'p',
      text,
    }));
    await atomicWriteJson(path.join(bookDir, 'text', `${String(n).padStart(3, '0')}.json`), {
      id: textId,
      workId: id,
      n,
      title: ch.title,
      short: ch.title,
      label: ch.title,
      form: 'prose',
      blocks,
      footnotes: [],
    });
  }
  await atomicWriteJson(path.join(bookDir, 'meta.json'), {
    id,
    title,
    short: short || title,
    author,
    year,
    acquired: '2026-12-21',
    textIds,
  });
  return textIds;
}

function assertCandidateSpansValid(archive, candidates, label) {
  for (const c of candidates) {
    assert.ok(typeof c.key === 'string' && c.key.length > 0, `${label}: missing key`);
    assert.ok(typeof c.signal === 'string' && c.signal.length > 0, `${label}: missing signal`);
    assert.ok(typeof c.score === 'number' && Number.isFinite(c.score), `${label}: non-finite score`);
    assert.ok(typeof c.whyLocal === 'string' && c.whyLocal.trim().length > 5, `${label}: missing whyLocal`);

    for (const side of [c.left, c.right]) {
      const resolved = resolveArchiveRefText(archive, side.ref);
      assert.ok(resolved, `${label}: ref ${side.ref} did not resolve in archive`);
      assert.ok(typeof side.start === 'number' && side.start >= 0, `${label}: invalid start on ${side.ref}`);
      assert.ok(typeof side.end === 'number' && side.end > side.start, `${label}: invalid end on ${side.ref}`);
      assert.equal(
        resolved.text.slice(side.start, side.end),
        side.quote,
        `${label}: quote at ${side.start}..${side.end} does not match verbatim textOf(${side.ref})`
      );
      const wc = countWords(side.quote);
      const totalWc = countWords(side.text);
      assert.ok(wc <= 40, `${label}: quote exceeds 40 words (${wc}) on ${side.ref}`);
      if (totalWc >= 4) {
        assert.ok(wc >= 4, `${label}: quote shorter than 4 words (${wc}) on ${side.ref}`);
      }
    }
  }
}

async function run() {
  const tmpEmpty = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cand-empty-'));
  const tmpRich = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cand-rich-'));
  const tmpOne = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cand-one-'));

  try {
    // 1. Empty archive
    await check('empty archive produces zero candidates without throwing', async () => {
      await ensureArchiveLayout(tmpEmpty);
      const archive = await loadArchive(tmpEmpty);
      const res = await generateCandidates(archive, { archiveDir: tmpEmpty, useCache: true });
      assert.deepEqual(res.candidates, []);
      assert.equal(res.stats.units, 0);
      assert.equal(res.stats.returned, 0);
    });

    // 2. Verbatim span & quote locator utilities
    await check('extractVerbatimSpan and locateVerbatimQuote preserve exact offsets with curly quotes', async () => {
      const src = 'First came the long silence. “In vain we hope to be known by open conservatories,” he wrote—yet the buried clay endured past every palace above it.';
      const span = extractVerbatimSpan(src, ['conservatory', 'clay'], { minWords: 4, maxWords: 40 });
      assert.equal(src.slice(span.start, span.end), span.quote);
      assert.ok(countWords(span.quote) >= 4 && countWords(span.quote) <= 40);

      // Straight-quote search locates curly-quote original verbatim!
      const located = locateVerbatimQuote(src, '"In vain we hope to be known by open conservatories," he wrote-yet the buried clay endured');
      assert.ok(located, 'Expected locateVerbatimQuote to match across curly/straight punctuation');
      assert.equal(src.slice(located.start, located.end), located.quote);
      assert.ok(located.quote.includes('“In vain'), 'Returned quote must keep original curly quotes');
    });

    // 3. Build rich fixture archive exercising ALL 7 detectors + boilerplate exclusion
    await ensureArchiveLayout(tmpRich);

    // Book A: Browne-like reflections on urns, monuments, oblivion + Prometheus allusion + boilerplate chapter/block
    const bookATexts = await writeBook(tmpRich, {
      id: 'w-urns',
      title: 'On Urns and Oblivion',
      short: 'Urns and Oblivion',
      author: 'Thomas Antiquary',
      year: 1658,
      chapters: [
        {
          title: 'Contents',
          blocks: [
            'Chapter I. Of Ancient Sepultures',
            'Chapter II. Of Buried Vessels',
            'Chapter III. Of Oblivion and Fame',
            'Chapter IV. Of Time and Dust',
            'Chapter V. Of Inscriptions',
            'Chapter VI. Conclusion',
          ],
        },
        {
          title: 'Chapter V',
          blocks: [
            'New original cover art included with this eBook is granted to the public domain.',
            'In vain we hope to endure by open monuments and sepulchres, when clay urns buried in quiet obscurity have outlasted every marble mausoleum and outlived the very names of those whose ashes they guard.',
            'Whoever invokes Prometheus forgets that stolen fire illuminates the workshop only to expose the vanity of the craftsman who mistook heat for permanence.',
            'Because written letters substitute an external token for living recollection, the archive preserves the husk of a speech while quietly unburdening the mind of having to hold it.',
            'The salt lantern trembled across the frozen estuary where the unmarked channel vanished beneath the winter tide.',
          ],
        },
      ],
    });

    // Book B: Thoreau-like reflections on furniture/inheritance (ZERO shared content words with Book A's urns!) + Prometheus + rare phrase
    await writeBook(tmpRich, {
      id: 'w-housekeeping',
      title: 'Of Houses and Burdens',
      short: 'Houses and Burdens',
      author: 'Henry Surveyor',
      year: 1854,
      chapters: [
        {
          title: 'Economy',
          blocks: [
            'New original cover art included with this eBook is granted to the public domain.',
            'I see my neighbors encumbered by inherited farms, barns, carpets, and domestic furniture; rather than serving their owners, these accumulated belongings become a lifelong mortgage that outruns every purpose for which they were gathered.',
            'Like Prometheus chained for his own contrivance, the modern artisan invents clever machinery only to discover that the tool has become the master of his waking hours.',
            'We noticed the salt lantern flickering over the frozen estuary as the unmarked channel widened before dawn.',
            'A rare verbatim echo appears here: the unmarked channel vanished beneath the winter tide before anyone could sound the harbor.',
          ],
        },
      ],
    });

    // Book C: Multi-chapter novel with character trait drift (Clara: ardor/idealism -> remorse/isolation)
    await writeBook(tmpRich, {
      id: 'w-expedition',
      title: 'The Northern Survey',
      short: 'Northern Survey',
      author: 'Mary Chronicler',
      year: 1818,
      chapters: [
        {
          title: 'Chapter 1',
          blocks: [
            'Clara spoke with bright ardour and eager ambition, convinced that her bold enterprise in the northern ice would bring glory, discovery, and noble triumph to every companion who trusted her.',
            'Clara laughed with warm affection among her dear friends in the harbor, full of cheerful hope and generous kindness before the vessel sailed.',
          ],
        },
        {
          title: 'Chapter 2',
          blocks: [
            'The ship passed through fog near Scotland and Greenland, recording depths along the outer shoals without sighting land.',
          ],
        },
        {
          title: 'Chapter 3',
          blocks: [
            'Clara stood alone in bitter silence, concealing her secrets from the crew while her earlier confidence dissolved into hesitant doubt.',
          ],
        },
        {
          title: 'Chapter 4',
          blocks: [
            'Broken by remorse and terrible dread, Clara wandered in solitary exile, haunted by guilt, anguish, and wretched misery over the catastrophe her ambition had brought upon them.',
            'In deep loathing and despair, Clara cursed the enterprise and shunned every companion, retreating into gloomy secrecy.',
          ],
        },
      ],
    });

    // Note containing a genuine question (whose answer lives in Book A block 4!)
    await createAnnotation(tmpRich, {
      textId: bookATexts[1],
      block: 2,
      start: 0,
      end: 20,
      quote: 'In vain we hope to e',
      kind: 'question',
      note: 'Why does writing something down in a ledger or notebook make me forget the actual memory it was meant to preserve?',
      // Annotates Book A, so let's also add a question annotation on Book B so it links cleanly to Book A!
    });
    const qNoteOnB = await createAnnotation(tmpRich, {
      textId: 't-housekeeping-1',
      block: 2,
      start: 0,
      end: 20,
      quote: 'I see my neighbors e',
      kind: 'question',
      note: 'Why does writing a speech down as an external token make our living recollection weaker instead of stronger?',
    });

    // Personal memory echoing Book A/B's urns/furniture/keeping theme (multi-paragraph to verify charOffset!)
    const mem = await createMemoryEntry(tmpRich, {
      date: '2026-12-20',
      title: 'Clearing the attic',
      body: 'Rain fell steadily on the skylights all afternoon while we sorted cardboard boxes.\n\nOpening my grandfather’s cabinets of brass instruments and heirlooms, I realized how inherited relics and stored possessions outlive every reason anyone first kept them, turning custody into a quiet burden.',
    });

    // Manuscript with declared character drifting between chapters + paragraph echoing library
    const msRes = await createManuscript(tmpRich, { title: 'Tide Marks', kind: 'novel' });
    const msId = msRes.manuscript.id;
    const msMetaPath = path.join(tmpRich, 'manuscripts', msId, 'manuscript.json');
    const msMeta = JSON.parse(await fs.readFile(msMetaPath, 'utf8'));
    msMeta.characters = [{ id: 'c-garrow', name: 'Garrow', role: 'surveyor', note: 'Admiralty surveyor' }];
    await atomicWriteJson(msMetaPath, msMeta);
    await saveManuscriptChapter(tmpRich, msId, 1, {
      title: 'Departure',
      text: 'The harbor bell rang twice at low water.\n\nGarrow felt eager ambition and proud certainty, resolved to measure every fathom with exact precision and noble ardour.',
    });
    await saveManuscriptChapter(tmpRich, msId, 2, {
      title: 'Soundings',
      text: 'Fog closed over the soundings for three days without lifting.',
    });
    await saveManuscriptChapter(tmpRich, msId, 3, {
      title: 'The Blank Sheet',
      text: 'Garrow sat broken and exhausted in solitary silence, overwhelmed by remorse, dread, and helpless doubt before the unmarked coast.',
    });

    const richArchive = await loadArchive(tmpRich);

    // 4. Boilerplate exclusion check
    await check('boilerplate chapters and ebook cover notices are excluded from extracted units', async () => {
      const units = extractArchiveUnits(richArchive);
      assert.ok(units.length > 0, 'Expected non-empty extracted units');
      for (const u of units) {
        assert.ok(!/original cover art/i.test(u.text), `Boilerplate block leaked: ${u.ref}`);
        assert.ok(u.chapterTitle !== 'Contents', `Contents TOC chapter leaked: ${u.ref}`);
      }
    });

    // 5. All 7 candidate detectors fire accurately on rich fixture archive
    let richResult = null;
    await check('all seven detectors surface expected non-trivial connections with valid verbatim spans', async () => {
      richResult = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        limit: 50,
        useCache: true,
      });
      assert.ok(richResult.candidates.length >= 8, `Expected >= 8 candidates, got ${richResult.candidates.length}`);
      assertCandidateSpansValid(richArchive, richResult.candidates, 'rich');

      const signalsSeen = new Set(richResult.candidates.map((c) => c.signal));
      // Check argument-parallel found urns <-> furniture with near-zero lexical overlap
      const argHit = richResult.candidates.find(
        (c) =>
          (c.signal === 'argument-parallel' || (c.signals || []).includes('argument-parallel')) &&
          ((c.left.workId === 'w-urns' && c.right.workId === 'w-housekeeping') ||
            (c.left.workId === 'w-housekeeping' && c.right.workId === 'w-urns'))
      );
      assert.ok(argHit, 'Expected argument-parallel to pair Urns and Oblivion with Houses and Burdens');
      assert.ok(argHit.lexicalOverlap < 0.15, `Expected low lexical overlap for conceptual parallel, got ${argHit.lexicalOverlap}`);

      // Check quotation-allusion found Prometheus OR verbatim echo
      assert.ok(signalsSeen.has('quotation-allusion'), `Missing quotation-allusion signal; saw: ${[...signalsSeen].join(', ')}`);

      // Check rare-phrase found salt lantern / frozen estuary / unmarked channel
      const rarePool = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        signals: ['rare-phrase'],
        limit: 10,
      });
      assert.ok(rarePool.candidates.length >= 1, 'Expected rare-phrase detector to find imagery overlap');

      // Check question-answer paired the question note with Book A's answer about written letters!
      const qaPool = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        signals: ['question-answer'],
        limit: 10,
      });
      const qaHit = qaPool.candidates.find(
        (c) =>
          (c.left.ref === qNoteOnB.annotation.id && c.right.ref === 't-urns-2:4') ||
          (c.right.ref === qNoteOnB.annotation.id && c.left.ref === 't-urns-2:4')
      );
      assert.ok(qaHit, 'Expected question-answer to pair your question note with the answering passage in another book');
      assert.ok(qaHit.left.quote.includes('?'), `Expected question-answer left quote to include the question, got: ${qaHit.left.quote}`);

      // Check character-drift detected Clara in the novel AND Garrow in the manuscript!
      const driftPool = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        signals: ['character-drift'],
        limit: 10,
      });
      assert.ok(
        driftPool.candidates.some((c) => c.features.character === 'Clara'),
        'Expected character-drift to detect Clara drifting in the novel'
      );
      assert.ok(
        driftPool.candidates.some((c) => c.features.character === 'Garrow'),
        'Expected character-drift to detect declared character Garrow drifting in the manuscript'
      );

      // Check memory-echo linked the multi-paragraph memory entry with exact charOffset!
      const memPool = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        signals: ['memory-echo'],
        limit: 15,
      });
      const memHit = memPool.candidates.find((c) => c.right.ref === mem.entry.id || c.left.ref === mem.entry.id);
      assert.ok(memHit, 'Expected memory-echo to surface personal memory entry echoing a book passage');
      assertCandidateSpansValid(richArchive, [memHit], 'memory-echo-offset');
    });

    // 6. Rebuildable cache: warm hit, corruption recovery, delete & rebuild determinism
    await check('rebuildable cache loads warm, recovers from corruption, and matches rebuilt output', async () => {
      const cachePath = path.join(tmpRich, '.alexandria', 'connections-cache.json');
      const stat = await fs.stat(cachePath);
      assert.ok(stat.size > 100, 'Expected connections-cache.json to be written');

      const warm = await generateCandidates(richArchive, { archiveDir: tmpRich, limit: 30, useCache: true });
      assert.equal(warm.stats.fromCache, true, 'Expected warm run to read from cache');

      // Corrupt the cache file -> must rebuild cleanly without throwing
      await fs.writeFile(cachePath, '{corrupted json', 'utf8');
      const recovered = await generateCandidates(richArchive, { archiveDir: tmpRich, limit: 30, useCache: true });
      assert.equal(recovered.stats.fromCache, false, 'Expected corrupted cache to rebuild');
      assert.deepEqual(
        recovered.candidates.map((c) => [c.key, c.signal, c.score]),
        warm.candidates.map((c) => [c.key, c.signal, c.score]),
        'Rebuilt candidates diverged from cached run'
      );

      // Delete the cache file completely -> rebuilds identically
      await fs.unlink(cachePath);
      const rebuilt = await generateCandidates(richArchive, { archiveDir: tmpRich, limit: 30, useCache: true });
      assert.equal(rebuilt.stats.fromCache, false);
      assert.deepEqual(
        rebuilt.candidates.map((c) => c.key),
        warm.candidates.map((c) => c.key)
      );
    });

    // 7. Opt-in local static embedding model fetch (checksum verification + pure-JS inference) & custom embedProvider
    await check('opt-in local static embedding model validates checksum, caches locally, and blends into embeddings', async () => {
      const fakeModelObj = {
        dim: 8,
        license: 'MIT',
        scale: 1,
        vectors: {
          urn: [1, 0, 0, 0, 0, 0, 0, 0],
          furniture: [0.98, 0.1, 0, 0, 0, 0, 0, 0],
          prometheus: [0, 1, 0, 0, 0, 0, 0, 0],
          salt: [0, 0, 1, 0, 0, 0, 0, 0],
        },
      };
      const rawBuf = Buffer.from(JSON.stringify(fakeModelObj), 'utf8');
      const goodHash = crypto.createHash('sha256').update(rawBuf).digest('hex');
      const fakeFetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => rawBuf });

      // Bad checksum must be refused
      await assert.rejects(
        () => fetchLocalEmbeddingModel(tmpRich, {
          url: 'https://example.test/model.json',
          name: 'mini-test',
          sha256: '0'.repeat(64),
          fetchImpl: fakeFetch,
        }),
        /checksum/i
      );

      // Good checksum installs cleanly under .alexandria/models/
      const installed = await fetchLocalEmbeddingModel(tmpRich, {
        url: 'https://example.test/model.json',
        name: 'mini-test',
        sha256: goodHash,
        fetchImpl: fakeFetch,
      });
      assert.equal(installed.dim, 8);
      assert.equal(installed.vocabSize, 4);

      const loaded = await loadLocalModelTable(tmpRich, 'mini-test');
      assert.ok(loaded && loaded.dim === 8 && loaded.table.size === 4);

      const units = extractArchiveUnits(richArchive);
      const embWithModel = await buildUnitEmbeddings(units, {
        archiveDir: tmpRich,
        localModelName: 'mini-test',
        useCache: false,
      });
      assert.equal(embWithModel.modelTag, 'mini-test');
      assert.ok(embWithModel.dim > 174, 'Expected local static model dimensions to be appended');

      // Also test injected custom embedProvider
      const embCustom = await buildUnitEmbeddings(units, {
        embedProvider: async (texts) => texts.map((_, idx) => [Math.cos(idx), Math.sin(idx), 0.5, 0.5]),
        useCache: false,
      });
      assert.equal(embCustom.modelTag, 'custom-provider');
    });

    // 8. Scoping (`about`, `between`), `excludeKeys`, and preference re-ranking
    await check('about, between, excludeKeys, and learned preferences shape candidate output', async () => {
      const targetRef = 't-urns-2:2';
      const aboutRes = await generateCandidates(richArchive, { archiveDir: tmpRich, about: targetRef, limit: 10 });
      assert.ok(aboutRes.candidates.length >= 1, 'Expected at least one candidate about targetRef');
      for (const c of aboutRes.candidates) {
        assert.ok(
          c.left.ref === targetRef || c.right.ref === targetRef,
          `about filter returned unrelated pair ${c.left.ref} <-> ${c.right.ref}`
        );
      }

      // Direct between pair
      const direct = await buildCandidateBetween(richArchive, 't-urns-2:2', 't-housekeeping-1:2');
      assert.ok(direct, 'Expected buildCandidateBetween to construct candidate');
      assert.equal(direct.key, canonicalPairKey('t-housekeeping-1:2', 't-urns-2:2'));
      assertCandidateSpansValid(richArchive, [direct], 'between');

      // Work-level between pair
      const workBetween = await buildCandidateBetween(richArchive, 'w-urns', 'w-housekeeping', { archiveDir: tmpRich });
      assert.ok(workBetween, 'Expected work-level buildCandidateBetween to find strongest pair');
      assertCandidateSpansValid(richArchive, [workBetween], 'between-work');

      // excludeKeys removes chosen pair
      const firstKey = richResult.candidates[0].key;
      const excluded = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        excludeKeys: new Set([firstKey]),
        limit: 40,
      });
      assert.ok(!excluded.candidates.some((c) => c.key === firstKey), 'Excluded pair was still returned');

      // Preference weights visibly shift relative ranking
      const boosted = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        limit: 20,
        preferences: {
          signalWeights: { 'character-drift': 1.8, 'argument-parallel': 0.4 },
        },
      });
      const demoted = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        limit: 20,
        preferences: {
          signalWeights: { 'character-drift': 0.25, 'argument-parallel': 1.6 },
        },
      });
      const driftBoostedScore = boosted.candidates.find((c) => c.signal === 'character-drift')?.score || 0;
      const driftDemotedScore = demoted.candidates.find((c) => c.signal === 'character-drift')?.score || 0;
      assert.ok(
        driftBoostedScore > driftDemotedScore * 2,
        `Expected preference boost to shift scores (${driftBoostedScore} vs ${driftDemotedScore})`
      );
    });

    // 9. One-book archive safety (no cross-work pairs, intra-work character drift still works)
    await check('one-book archive produces no cross-work pairs and handles intra-work drift safely', async () => {
      await ensureArchiveLayout(tmpOne);
      await writeBook(tmpOne, {
        id: 'w-solo',
        title: 'Solo Journey',
        author: 'Solo Author',
        year: 1900,
        chapters: [
          { title: 'Ch 1', blocks: ['Arthur felt proud ambition and noble ardour, eager for bold discovery and triumph.'] },
          { title: 'Ch 2', blocks: ['Arthur mapped the shoreline while the tide turned northward through quiet waters.'] },
          { title: 'Ch 3', blocks: ['Arthur sat broken in solitary remorse, haunted by terrible dread, guilt, and bitter despair.'] },
        ],
      });
      const oneArchive = await loadArchive(tmpOne);
      const res = await generateCandidates(oneArchive, { archiveDir: tmpOne, limit: 10 });
      assertCandidateSpansValid(oneArchive, res.candidates, 'one-book');
      for (const c of res.candidates) {
        assert.equal(c.signal, 'character-drift', `Unexpected cross-work signal in single-book archive: ${c.signal}`);
      }
    });

    // 10. Real 10-book starter archive: speed, diversity, zero boilerplate, zero bad spans, determinism
    await check('ten-book dev archive generates diverse verbatim candidates quickly and deterministically', async () => {
      const devArchive = await loadArchive(DEV_ARCHIVE);
      const r1 = await generateCandidates(devArchive, { archiveDir: DEV_ARCHIVE, limit: 35, useCache: true });
      const limitMs = process.env.CI ? 15000 : 8000;
      assert.ok(r1.stats.ms < limitMs, `generateCandidates took ${r1.stats.ms} ms (limit ${limitMs} ms)`);
      assert.ok(r1.candidates.length >= 20, `Expected >= 20 candidates on 10 starter books, got ${r1.candidates.length}`);
      assertCandidateSpansValid(devArchive, r1.candidates, 'dev-10');

      const signals = new Set(r1.candidates.map((c) => c.signal));
      assert.ok(signals.size >= 4, `Expected >= 4 distinct signal families, got ${[...signals].join(', ')}`);

      // Zero boilerplate phrases
      for (const c of r1.candidates) {
        for (const side of [c.left, c.right]) {
          assert.ok(!/project gutenberg|original cover art|granted to the public domain/i.test(side.quote), `Boilerplate quote in ${side.ref}`);
        }
      }

      // Warm cached determinism
      const r2 = await generateCandidates(devArchive, { archiveDir: DEV_ARCHIVE, limit: 35, useCache: true });
      assert.equal(r2.stats.fromCache, true, 'Expected second run on dev-archive to hit rebuildable cache');
      assert.deepEqual(
        r1.candidates.map((c) => c.key),
        r2.candidates.map((c) => c.key),
        'Candidate ordering was not deterministic across runs'
      );
    });
  } finally {
    await fs.rm(tmpEmpty, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpRich, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpOne, { recursive: true, force: true }).catch(() => {});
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
