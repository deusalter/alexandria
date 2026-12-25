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
  dotProduct,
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

    // 6. Rebuildable cache: warm hit, same-length late edit invalidation, corruption recovery, delete & rebuild determinism
    await check('rebuildable cache invalidates on late same-length edits, recovers from corruption, and matches rebuilt output', async () => {
      const cachePath = path.join(tmpRich, '.alexandria', 'connections-cache.json');
      const stat = await fs.stat(cachePath);
      assert.ok(stat.size > 100, 'Expected connections-cache.json to be written');

      const warm = await generateCandidates(richArchive, { archiveDir: tmpRich, limit: 30, useCache: true });
      assert.equal(warm.stats.fromCache, true, 'Expected warm run to read from cache');

      // Same-length edit AFTER first 128 chars must invalidate the cache (cosine === 1.0 to fresh vector)
      const editDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cand-edit-'));
      try {
        const prefix = 'I see my neighbors encumbered by inherited farms, barns, carpets, and domestic furniture; rather than serving their owners, these accumulated ';
        const makeMini = (tail) => ({
          works: [{ id: 'w-a', title: 'A', author: 'Author' }],
          texts: [{ id: 't-a-1', workId: 'w-a', title: 'One', blocks: [{ id: 't-a-1:1', kind: 'p', text: prefix + tail }] }],
          annotations: [], manuscripts: [], memories: [],
        });
        const u1 = extractArchiveUnits(makeMini('bones graves corpse burial funeral skeleton'));
        const u2 = extractArchiveUnits(makeMini('music poetry melody rhythm statue paintings'));
        assert.equal(u1[0].text.length, u2[0].text.length, 'Test fixture strings must be same length');
        await buildUnitEmbeddings(u1, { archiveDir: editDir });
        const got = await buildUnitEmbeddings(u2, { archiveDir: editDir });
        const want = await buildUnitEmbeddings(u2, { useCache: false });
        assert.equal(got.fromCache, false, 'Same-length late edit must invalidate embedding cache');
        assert.ok(dotProduct(got.embeddings[0], want.embeddings[0]) > 0.999, 'Cached vector diverged from fresh vector');
      } finally {
        await fs.rm(editDir, { recursive: true, force: true }).catch(() => {});
      }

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

    // 7. Opt-in local static embedding model fetch (mandatory checksum, post-install cache invalidation) & custom embedProvider
    await check('opt-in local static embedding model requires sha256, invalidates cache on install/replace, and blends into embeddings', async () => {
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

      const units = extractArchiveUnits(richArchive);

      // Run BEFORE model is installed -> caches builtin-v2, NOT mini-test
      const beforeInstall = await buildUnitEmbeddings(units, {
        archiveDir: tmpRich,
        localModelName: 'mini-test',
        useCache: true,
      });
      assert.equal(beforeInstall.modelTag, 'builtin-v2');
      assert.equal(beforeInstall.dim, 174);

      // Missing sha256 must be refused
      await assert.rejects(
        () => fetchLocalEmbeddingModel(tmpRich, {
          url: 'https://example.test/model.json',
          name: 'mini-test',
          fetchImpl: fakeFetch,
        }),
        /sha-256|checksum/i
      );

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

      // Next cached run MUST miss stale builtin cache and load the newly installed model!
      const embWithModel = await buildUnitEmbeddings(units, {
        archiveDir: tmpRich,
        localModelName: 'mini-test',
        useCache: true,
      });
      assert.equal(embWithModel.fromCache, false, 'Installing a local model must invalidate prior cache');
      assert.ok(embWithModel.modelTag.startsWith('mini-test:'), `Unexpected modelTag: ${embWithModel.modelTag}`);
      assert.equal(embWithModel.dim, 182, 'Expected 174 builtin + 8 local model dims');

      // Also test injected custom embedProvider
      const embCustom = await buildUnitEmbeddings(units, {
        embedProvider: async (texts) => texts.map((_, idx) => [Math.cos(idx), Math.sin(idx), 0.5, 0.5]),
        useCache: false,
      });
      assert.equal(embCustom.modelTag, 'custom-provider');
    });

    // 8. Scoping (`about`, `between`), `excludeKeys` (Set & Array, paragraph-scoped), attribution, late quotations, whitespace notes
    await check('about, between, paragraph-scoped excludeKeys, attribution, whitespace notes, and late quotations work cleanly', async () => {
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
      assertCandidateSpansValid(richArchive, [direct], 'between');

      // Multi-paragraph chapter between MUST select the matching paragraph, NOT blindly paragraph 1!
      const urnText = 'In vain we hope to endure by open monuments and sepulchres, when clay urns buried in quiet obscurity have outlasted every marble mausoleum and outlived the very names of those whose ashes they guard.';
      const echoText = 'Clay urns buried in quiet obscurity have outlasted every marble monument and mausoleum built for fame.';
      const multiParaArchive = {
        works: [{ id: 'w-b', title: 'B', author: 'Y' }],
        texts: [{ id: 't-b', workId: 'w-b', title: 'One', blocks: [{ id: 't-b:1', kind: 'p', text: urnText }] }],
        annotations: [{ id: 'n-ws', workId: 'w-b', target: 't-other:1', quote: 'x', note: '\n  ' + echoText }],
        manuscripts: [{
          id: 'ms-p',
          title: 'Draft',
          chapters: [{
            id: 'ms-p/01',
            n: 1,
            title: 'One',
            text: ['The harbor bell rang twice at low water while gulls circled above the pier.', echoText],
          }],
        }],
        memories: [
          { id: 'h-corr', title: 'Letter', voice: 'correspondent', with: 'Ruth', text: [echoText] },
          { id: 'h-talk', title: 'Talk', voice: 'human', text: [], turns: [{ who: 'claude', text: echoText }] },
        ],
      };

      const betweenChap = await buildCandidateBetween(multiParaArchive, 'ms-p/01', 't-b:1', { useCache: false });
      assert.ok(betweenChap, 'Expected chapter between candidate');
      assert.ok(betweenChap.left.quote.includes('Clay urns'), `Expected paragraph 2 to be chosen, got: ${betweenChap.left.quote}`);
      assertCandidateSpansValid(multiParaArchive, [betweenChap], 'between-multi-para');

      // A note to yourself in a draft is no part of a passage, also where it runs over paragraphs; what follows keeps its place.
      const noted = structuredClone(multiParaArchive);
      const [bell, echo] = noted.manuscripts[0].chapters[0].text;
      noted.manuscripts[0].chapters[0].text = [bell + '<!-- SELF-NOTE one', 'SELF-NOTE two --> ' + echo];
      const notedPair = await buildCandidateBetween(noted, 'ms-p/01', 't-b:1', { useCache: false });
      assert.ok(notedPair.left.quote.includes('Clay urns'), notedPair.left.quote);
      assert.ok(!JSON.stringify([notedPair, resolveArchiveRefText(noted, 'ms-p/01')]).includes('SELF-NOTE'));
      const whole = noted.manuscripts[0].chapters[0].text.join('\n\n');
      assert.equal(whole.slice(notedPair.left.start, notedPair.left.end), notedPair.left.quote);

      // Whitespace-prefixed note offsets must match verbatim textOf
      const wsRes = await generateCandidates(multiParaArchive, { useCache: false });
      const wsEndpoint = wsRes.candidates.flatMap((c) => [c.left, c.right]).find((e) => e.ref === 'n-ws');
      assert.ok(wsEndpoint, 'Expected whitespace-prefixed note to appear in candidates');
      assert.equal(
        resolveArchiveRefText(multiParaArchive, 'n-ws').text.slice(wsEndpoint.start, wsEndpoint.end),
        wsEndpoint.quote,
        'Whitespace-prefixed note offsets were wrong'
      );

      // Correspondent letter must NOT be labelled "Your days", and Claude turn keeps agent attribution
      const corrCand = wsRes.candidates.find((c) => c.right.ref === 'h-corr' || c.left.ref === 'h-corr');
      assert.ok(corrCand, 'Expected correspondent letter candidate');
      assert.ok(!/your days/i.test(corrCand.whyLocal), `Correspondent letter mislabelled: ${corrCand.whyLocal}`);
      const talkUnit = extractArchiveUnits(multiParaArchive).find((u) => u.ref === 'h-talk');
      assert.equal(talkUnit.provenance, 'claude', 'Agent turn should keep agent provenance');
      assert.equal(talkUnit.author, 'Claude Code', 'Agent turn should keep agent author');

      // What you wrote on a day goes by the name your days have in Notes
      const named = (memory) => resolveArchiveRefText({ ...multiParaArchive, memories: [{ id: 'h-day', voice: 'human', text: [echoText], ...memory }] }, 'h-day').workTitle;
      assert.deepEqual([named({ title: 'Low water' }), named({})], ['Your days: Low water', 'Your days']);

      // Rewriting a chapter paragraph invalidates old exclusion key; inserting a paragraph ABOVE keeps it excluded!
      const chapKey = betweenChap.key;
      const insertedAboveArchive = {
        ...multiParaArchive,
        manuscripts: [{
          id: 'ms-p',
          title: 'Draft',
          chapters: [{
            id: 'ms-p/01',
            n: 1,
            title: 'One',
            text: [
              'A brand new opening paragraph added above the old passage.',
              'The harbor bell rang twice at low water while gulls circled above the pier.',
              echoText,
            ],
          }],
        }],
      };
      const afterInsertAbove = await generateCandidates(insertedAboveArchive, {
        about: 'ms-p/01',
        excludeKeys: [chapKey],
        useCache: false,
      });
      assert.ok(
        !afterInsertAbove.candidates.some((c) => (c.left.quote.includes('Clay urns') || c.right.quote.includes('Clay urns')) && (c.left.ref === 't-b:1' || c.right.ref === 't-b:1')),
        'Inserting a paragraph above a dismissed paragraph must keep that pair excluded'
      );

      const rewrittenArchive = {
        ...multiParaArchive,
        manuscripts: [{
          id: 'ms-p',
          title: 'Draft',
          chapters: [{
            id: 'ms-p/01',
            n: 1,
            title: 'One',
            text: ['Marble monuments and sepulchres decay to dust while buried ashes in clay urns endure, unnamed and unforgotten.'],
          }],
        }],
      };
      const afterRewrite = await generateCandidates(rewrittenArchive, {
        about: 'ms-p/01',
        excludeKeys: [chapKey], // Array iterable, not Set!
        useCache: false,
      });
      assert.ok(afterRewrite.candidates.some((c) => c.left.ref === 't-b:1' || c.right.ref === 't-b:1'), 'Excluding old paragraph key blocked rewritten chapter');

      // Highlight with empty note must keep book author & provenance (never "You")!
      const hlArchive = {
        works: [{ id: 'w-a', title: 'Book A', author: 'Thoreau' }, { id: 'w-b', title: 'Book B', author: 'Browne' }],
        texts: [
          { id: 't-a', workId: 'w-a', title: 'One', blocks: [{ id: 't-a:1', kind: 'p', text: echoText }] },
          { id: 't-b', workId: 'w-b', title: 'One', blocks: [{ id: 't-b:1', kind: 'p', text: urnText }] },
        ],
        annotations: [{ id: 'a-hl', workId: 'w-a', target: 't-a:1', quote: echoText, note: '' }],
        manuscripts: [],
        memories: [{ id: 'h-short-agent', title: '', voice: 'human', text: [], turns: [{ who: 'claude', text: 'Urns outlast.' }] }],
      };
      const hlRes = await generateCandidates(hlArchive, { about: 'a-hl', useCache: false });
      const hlEnd = hlRes.candidates.flatMap((c) => [c.left, c.right]).find((e) => e.ref === 'a-hl');
      assert.ok(hlEnd, 'Expected unannotated highlight endpoint');
      assert.equal(hlEnd.provenance, 'book', 'Unannotated highlight must keep book provenance');
      assert.equal(hlEnd.author, 'Thoreau', 'Unannotated highlight must keep book author');

      // Short agent turn in buildCandidateBetween must keep agent author AND real book metadata!
      const shortBetween = await buildCandidateBetween(hlArchive, 'h-short-agent', 't-b:1', { useCache: false });
      assert.ok(shortBetween, 'Expected short buildCandidateBetween candidate');
      assert.equal(shortBetween.left.provenance, 'claude');
      assert.equal(shortBetween.left.author, 'Claude Code');
      assert.equal(shortBetween.right.author, 'Browne');
      assert.equal(shortBetween.right.workTitle, 'Book B');

      // Quoted verse stanza must match the exact stanza first (not neighboring stanzas via contextText)!
      const verseArchive = {
        works: [{ id: 'w-poem', title: 'Inferno', author: 'Dante' }],
        texts: [{
          id: 't-poem-1',
          workId: 'w-poem',
          title: 'Canto X',
          form: 'verse',
          blocks: [
            { id: 't-poem-1:1', n: 1, type: 'stanza', kind: 'verse', lines: [{ n: 1, text: 'Now onward by a secret pathway goes' }, { n: 2, text: 'Between the city wall and all the torments' }, { n: 3, text: 'My silent master, I behind his shoulders.' }] },
            { id: 't-poem-1:2', n: 2, type: 'stanza', kind: 'verse', lines: [{ n: 4, text: 'I come not of myself through frozen shadow' }, { n: 5, text: 'He who awaits me yonder leads me onward' }, { n: 6, text: 'Whom your companion held perhaps in scorn.' }] },
            { id: 't-poem-1:3', n: 3, type: 'stanza', kind: 'verse', lines: [{ n: 7, text: 'His language and the mode of punishment' }, { n: 8, text: 'Had already revealed to me his name' }, { n: 9, text: 'Wherefore my answer was so full and clear.' }] },
          ],
        }],
        annotations: [],
        manuscripts: [],
        memories: [{
          id: 'h-dante',
          title: 'Lines remembered',
          voice: 'human',
          date: '2026-01-01',
          text: ['I keep coming back to these lines: I come not of myself through frozen shadow He who awaits me yonder leads me onward Whom your companion held perhaps in scorn.'],
        }],
      };
      const verseRes = await generateCandidates(verseArchive, { about: 'h-dante', signals: ['quotation-allusion'], useCache: false });
      assert.ok(verseRes.candidates.length >= 1, 'Expected verse quotation match');
      const verseOther = verseRes.candidates[0].left.ref === 'h-dante' ? verseRes.candidates[0].right : verseRes.candidates[0].left;
      assert.equal(verseOther.ref, 't-poem-1:2', `Quoted stanza matched wrong neighbor: ${verseOther.ref}`);

      // Late quotation past 140 content words must still be found!
      const filler = (p) => Array.from({ length: 145 }, (_, i) => p + String.fromCharCode(97 + (i % 26), 97 + ((i / 26) | 0)) + 'zor').join(' ');
      const lateQuote = ' the unmarked channel vanished beneath the freezing tide of silver herring.';
      const lateArchive = {
        works: [{ id: 'w-q1', title: 'Q1', author: 'A' }, { id: 'w-q2', title: 'Q2', author: 'B' }],
        texts: [
          { id: 't-q1', workId: 'w-q1', title: 'One', blocks: [{ id: 't-q1:1', kind: 'p', text: filler('qu') + lateQuote }] },
          { id: 't-q2', workId: 'w-q2', title: 'One', blocks: [{ id: 't-q2:1', kind: 'p', text: filler('br') + lateQuote }] },
        ],
        annotations: [], manuscripts: [], memories: [],
      };
      const lateRes = await generateCandidates(lateArchive, { signals: ['quotation-allusion'], useCache: false });
      assert.ok(lateRes.candidates.length >= 1, 'Late quotation after 145 content words was missed');

      // excludeKeys removes unchanged pair (accepting Array)
      const firstKey = richResult.candidates[0].key;
      const excluded = await generateCandidates(richArchive, {
        archiveDir: tmpRich,
        excludeKeys: [firstKey],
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

    // 10. Real 10-book starter archive: full reachability (zero skipped blocks), zero boilerplate/editorial commentary, no pronoun characters, zero bad spans (without writing to dev-archive or load-dependent wall-clock flakes!)
    await check('ten-book dev archive reaches all blocks without writing to dev-archive, excludes critics and pronouns, and verifies all spans', async () => {
      const devArchive = await loadArchive(DEV_ARCHIVE);
      const tmpDevCache = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-cand-devcache-'));
      try {
        const r1 = await generateCandidates(devArchive, { archiveDir: tmpDevCache, limit: 35, useCache: true });
        assert.equal(r1.stats.skippedBlocks, 0, 'Default run must not drop blocks from Divine Comedy');
        assert.ok(r1.candidates.length >= 20, `Expected >= 20 candidates on 10 starter books, got ${r1.candidates.length}`);
        assertCandidateSpansValid(devArchive, r1.candidates, 'dev-10');

        const signals = new Set(r1.candidates.map((c) => c.signal));
        assert.ok(signals.size >= 4, `Expected >= 4 distinct signal families, got ${[...signals].join(', ')}`);

        // Late canto of Divine Comedy (well past the 2,500th block) must be directly reachable
        // without depending on hardcoded chapter/block numbers across EPUB importer changes.
        const dcWork = devArchive.works.find((w) => /divine comedy/i.test(w.title || ''));
        assert.ok(dcWork, 'Expected The Divine Comedy in dev-archive');
        const dcTexts = devArchive.texts.filter((t) => t.workId === dcWork.id);
        let seenDcBlocks = 0;
        let lateDcBlockId = null;
        for (const t of dcTexts) {
          for (const b of t.blocks || []) {
            seenDcBlocks += 1;
            const bText = b.lines ? b.lines.map((l) => l.text).join(' ') : (b.text || '');
            if (seenDcBlocks > 2500 && countWords(bText) >= 12) {
              lateDcBlockId = b.id;
            }
          }
        }
        assert.ok(lateDcBlockId, 'Expected a substantive Divine Comedy block past block 2,500');
        const lateDcRes = await generateCandidates(devArchive, {
          archiveDir: tmpDevCache,
          about: lateDcBlockId,
          signals: ['semantic'],
          limit: 5,
          useCache: true,
        });
        assert.ok(lateDcRes.candidates.length >= 1, `Late Divine Comedy block (${lateDcBlockId}) was unreachable`);

        // Dynamically identify third-person editorial/critical chapters in Emerson, Phaedrus, and Religio Medici
        const emWork = devArchive.works.find((w) => /emerson/i.test(w.author || '') || /emerson/i.test(w.short || ''));
        const emEditorialIds = new Set(
          (emWork ? devArchive.texts.filter((t) => t.workId === emWork.id) : [])
            .filter((t) => /\b(critical opinions|life of emerson)\b/i.test(t.title || ''))
            .map((t) => t.id)
        );
        assert.ok(emEditorialIds.size >= 1, 'Expected Emerson editorial/critical chapters in dev-archive');
        const introEditorialIds = new Set(
          devArchive.texts
            .filter((t) => /^introduction$/i.test(String(t.title || '').trim()) && /phaedrus|religio/i.test(t.id))
            .map((t) => t.id)
        );
        assert.ok(introEditorialIds.size >= 1, 'Expected editorial Introduction chapters in dev-archive');
        const devUnits = extractArchiveUnits(devArchive);
        for (const u of devUnits) {
          assert.ok(!emEditorialIds.has(u.textId), `Editorial chapter leaked into units: ${u.ref}`);
          assert.ok(!introEditorialIds.has(u.textId), `Editorial Introduction chapter leaked into units: ${u.ref}`);
        }

        // A reader's own biological question MUST still be answered by Origin of Species (never blocked by book-to-book science guard!)
        const waldenText = devArchive.texts.find((t) => /walden/i.test(t.id) && (t.blocks || []).length > 0);
        assert.ok(waldenText, 'Expected Walden chapter in dev-archive');
        const qArchive = {
          ...devArchive,
          annotations: [
            ...(devArchive.annotations || []),
            {
              id: 'a-darwin-q',
              workId: waldenText.workId,
              target: waldenText.blocks[0].id,
              kind: 'question',
              quote: '',
              note: 'Why do living things on islands resemble those of the nearest mainland?',
            },
          ],
        };
        const darwinQRes = await generateCandidates(qArchive, {
          archiveDir: tmpDevCache,
          about: 'a-darwin-q',
          signals: ['question-answer'],
          limit: 5,
          useCache: true,
        });
        assert.ok(darwinQRes.candidates.length >= 1, 'Expected question-answer results for reader island biology question');
        const topAnswer = darwinQRes.candidates[0].left.ref === 'a-darwin-q'
          ? darwinQRes.candidates[0].right
          : darwinQRes.candidates[0].left;
        assert.ok(
          /origin of species/i.test(topAnswer.workTitle || '') || /darwin/i.test(topAnswer.author || ''),
          `Expected Origin of Species as top answer to reader island question, got ${topAnswer.workTitle} (${topAnswer.ref})`
        );

        // Default multi-signal `about` request (no `signals` filter) must ALSO rank Origin of Species #1!
        const darwinDefaultRes = await generateCandidates(qArchive, {
          archiveDir: tmpDevCache,
          about: 'a-darwin-q',
          limit: 5,
          useCache: true,
        });
        assert.ok(darwinDefaultRes.candidates.length >= 1, 'Expected default multi-signal results for reader island question');
        const topDefault = darwinDefaultRes.candidates[0].left.ref === 'a-darwin-q'
          ? darwinDefaultRes.candidates[0].right
          : darwinDefaultRes.candidates[0].left;
        assert.ok(
          /origin of species/i.test(topDefault.workTitle || '') || /darwin/i.test(topDefault.author || ''),
          `Expected Origin of Species #1 on default multi-signal reader question, got ${topDefault.workTitle} (${topDefault.ref}) [${darwinDefaultRes.candidates[0].signal}]`
        );

        // Zero boilerplate phrases, critics' opinions of Emerson, or pronoun characters like "They"
        for (const c of r1.candidates) {
          if (c.signal === 'character-drift') {
            assert.notEqual(c.features.character, 'They', 'Pronoun "They" treated as a character');
          }
          for (const side of [c.left, c.right]) {
            assert.ok(!/project gutenberg|original cover art|granted to the public domain/i.test(side.quote), `Boilerplate quote in ${side.ref}`);
            assert.ok(!emEditorialIds.has(side.textId), `Editorial chapter leaked: ${side.ref}`);
            assert.ok(!introEditorialIds.has(side.textId), `Editorial Introduction leaked: ${side.ref}`);
          }
        }
      } finally {
        await fs.rm(tmpDevCache, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 11. Noise-reduction regression guards (editorial intros/footnotes, science-vs-metaphor, bystander drift)
    await check('noise guards exclude editorial introductions, editor footnotes, empirical botany-vs-metaphor collisions, and incidental bystanders', async () => {
      const noiseArchive = {
        works: [
          { id: 'w-dial', title: 'Dialogue on Memory', author: 'Plato', year: -370 },
          { id: 'w-botany', title: 'Natural Varieties', author: 'Charles Naturalist', year: 1859 },
          { id: 'w-gifts', title: 'Moral Essays', author: 'Ralph Essayist', year: 1844 },
          { id: 'w-ship', title: 'The Long Voyage', author: 'Herman Sailor', year: 1851 },
          { id: 'w-author-intro', title: 'Letters from the Coast', author: 'Jane Walker', year: 1892 },
          { id: 'w-plural-intro', title: 'Joint Field Notes', author: 'Clara Bennett', year: 1904 },
          { id: 'w-editor-we-intro', title: 'Treatise on Method', author: 'Thomas Browne', year: 1642 },
          { id: 'w-king-author', title: 'Chronicles of Winter', author: 'Martin King', year: 1880 },
        ],
        texts: [
          {
            id: 't-dial-intro',
            workId: 'w-dial',
            title: 'INTRODUCTION',
            blocks: [
              { id: 't-dial-intro:1', kind: 'p', text: 'The Dialogue on Memory is closely connected with the Symposium, and Plato introduces the subject with rhetorical irony.' },
              { id: 't-dial-intro:2', kind: 'p', text: 'In this dialogue Plato compares written records to seeds sown in gardens of Adonis.' },
            ],
          },
          {
            id: 't-author-intro',
            workId: 'w-author-intro',
            title: 'Introduction',
            blocks: [
              { id: 't-author-intro:1', kind: 'p', text: 'When I first walked the winter coast, I kept small notebooks in my coat pocket to record how tides rearrange the shingle.' },
              { id: 't-author-intro:2', kind: 'p', text: 'I tried to describe ordinary mornings plainly, echoing a verse translated by an old neighbor along the quay, though I distrust the translator’s preface in most books.' },
              { id: 't-author-intro:3', kind: 'p', text: 'I read the works of many poets by the fire, and I found criticism less useful than rain.' },
              { id: 't-author-intro:4', kind: 'p', text: 'Before this volume was published, I revised every chapter along the harbor wall.' },
            ],
          },
          {
            id: 't-plural-intro',
            workId: 'w-plural-intro',
            title: 'Introduction',
            blocks: [
              { id: 't-plural-intro:1', kind: 'p', text: 'In these pages we set down our observations of winter estuaries across three northern seasons.' },
              { id: 't-plural-intro:2', kind: 'p', text: 'We consulted earlier works of coastal naturalists and tested our measurements against tide tables.' },
            ],
          },
          {
            id: 't-editor-we-intro',
            workId: 'w-editor-we-intro',
            title: 'Introduction',
            blocks: [
              { id: 't-editor-we-intro:1', kind: 'p', text: 'In this edition we have followed the text of the second printing. Our notes explain the treatise, and we give a biography of the philosopher, who was born in 1605.' },
            ],
          },
          {
            id: 't-king-1',
            workId: 'w-king-author',
            title: 'Chapter 1',
            blocks: [
              { id: 't-king-1:1', kind: 'p', text: 'Winter roads froze across Normandy while heralds carried sealed dispatches between coastal garrisons.' },
            ],
            footnotes: [
              { id: 't-king-1:fn1', mark: '1', paragraphs: ['The king was then absent in France with the greater part of his army and treasury.'] },
            ],
          },
          {
            id: 't-botany-1',
            workId: 'w-botany',
            title: 'NATURAL SELECTION',
            blocks: [
              { id: 't-botany-1:1', kind: 'p', text: 'In the case of a gigantic tree covered with innumerable flowers, it may be objected that pollen could seldom be carried from tree to tree by insects, though cross-fertilisation between varieties and species remains advantageous for seedlings and fruit.' },
            ],
          },
          {
            id: 't-gifts-1',
            workId: 'w-gifts',
            title: 'On Gifts',
            blocks: [
              { id: 't-gifts-1:1', kind: 'p', text: 'Flowers and fruits are always fit presents; flowers, because they are a proud assertion that a ray of beauty outvalues all the utilities of the world, and fruit because nature gives without debt.' },
            ],
            footnotes: [
              { id: 't-gifts-1:fn1', mark: '1', paragraphs: ['Of this seventeenth-century prose writer, Essayist says: no thinker still acts more deeply on modern culture.'] },
              { id: 't-gifts-1:fn2', mark: '2', paragraphs: ['Baron George Cuvier (1769-1832). An illustrious French naturalist and statesman who wrote on geology.'] },
            ],
          },
          {
            id: 't-ship-1',
            workId: 'w-ship',
            title: 'Chapter 1',
            blocks: [
              { id: 't-ship-1:1', kind: 'p', text: 'Bram ate with a barbaric smack; the trembling cabin boy looked on in terror and dread while Bram sat unmoved.' },
            ],
          },
          {
            id: 't-ship-2',
            workId: 'w-ship',
            title: 'Chapter 2',
            blocks: [
              { id: 't-ship-2:1', kind: 'p', text: 'The ship crossed calm seas while Bram repaired the canvas sails in silence.' },
            ],
          },
          {
            id: 't-ship-3',
            workId: 'w-ship',
            title: 'Chapter 3',
            blocks: [
              { id: 't-ship-3:1', kind: 'p', text: 'Then the captain commanded the carpenter to build a wooden chest; meanwhile Bram watched quietly from the forecastle.' },
              { id: 't-ship-3:2', kind: 'p', text: 'As with Bram the day before, the captain was found clinging to the boat’s broken half after the squall.' },
            ],
          },
        ],
        annotations: [],
        manuscripts: [],
        memories: [],
      };

      const units = extractArchiveUnits(noiseArchive);
      assert.equal(units.some((u) => u.textId === 't-dial-intro'), false, 'Translator/editor INTRODUCTION must be excluded');
      assert.equal(units.some((u) => u.textId === 't-author-intro'), true, 'Author’s own first-person Introduction (even mentioning another translation or translator preface) must be preserved');
      assert.equal(units.some((u) => u.textId === 't-plural-intro'), true, 'Author’s own first-person plural ("we") Introduction must be preserved');
      assert.equal(units.some((u) => u.textId === 't-editor-we-intro'), false, 'Editor Introduction written as "we" ("in this edition", "our notes explain", "who was born in") must be excluded');
      assert.equal(units.some((u) => u.ref === 't-gifts-1:fn1'), false, 'Third-person editorial footnote must be excluded');
      assert.equal(units.some((u) => u.ref === 't-gifts-1:fn2'), false, 'Biographical lifespan editor glossary footnote must be excluded');
      assert.equal(units.some((u) => u.ref === 't-king-1:fn1'), true, 'Ordinary lowercase word matching author surname ("king") must NOT drop footnote');

      const res = await generateCandidates(noiseArchive, { limit: 20, useCache: false });
      const botanyPair = res.candidates.find(
        (c) => (c.left.workId === 'w-botany' && c.right.workId === 'w-gifts') || (c.left.workId === 'w-gifts' && c.right.workId === 'w-botany')
      );
      assert.equal(Boolean(botanyPair), false, 'Empirical pollen/botany paragraph must not pair with figurative flower-gift essay');
      const bystanderDrift = res.candidates.find((c) => c.signal === 'character-drift' && c.features?.character === 'Bram');
      assert.equal(Boolean(bystanderDrift), false, 'Incidental bystander Bram must not absorb another actor’s trembling or boat’s broken half');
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
