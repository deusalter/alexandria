import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { startServer } from '../server/index.mjs';
import { closeSourceCache, createSource, listSources, updateSource } from '../server/scholar/sources.mjs';
import { createArchiveBackup, restoreArchiveBackup } from '../server/export/backup.mjs';

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}\n  ${err?.stack || err}`);
  }
}

async function httpJson(base, urlPath, opts = {}, token = '') {
  const res = await fetch(`${base}${urlPath}`, {
    ...opts,
    headers: {
      ...(token ? { 'X-Alexandria-Token': token } : {}),
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

const SOURCE_COUNT = 5000;
const CHAPTER_COUNT = 10;
const CITES_PER_CHAPTER = 60; // 600 citations total across ~100,000 words
const SEARCH_BUDGET_MS = 10_000;
const CITE_BUDGET_MS = 10_000;

const SURNAMES = [
  'Alvarez', 'Bauer', 'Chen', 'Diallo', 'Evans', 'Fox', 'Gruber', 'Havelock',
  'Ibrahim', 'Jensen', 'Keller', 'Laurent', 'Manguel', 'Novak', 'Okafor', 'Pereira',
  'Quinn', 'Richter', 'Sato', 'Tavares', 'Ueda', 'Vargas', 'Weber', 'Xu', 'Yates', 'Zimmermann',
];
const GIVEN = [
  'Ada', 'Bruno', 'Clara', 'David', 'Elena', 'Felix', 'Grace', 'Hugo',
  'Iris', 'Julian', 'Klara', 'Lukas', 'Maria', 'Nadia', 'Oscar', 'Paul',
];
const TOPICS = [
  'Cartography', 'Archival Memory', 'Maritime Optics', 'Typography', 'Bookbinding',
  'Chronometry', 'Botanical Illustration', 'Philology', 'Marginalia', 'Navigation',
  'Hydrography', 'Manuscript Culture', 'Printing Presses', 'Paper Mills', 'Cataloguing',
];

function buildSyntheticSource(i) {
  const num = String(i + 1).padStart(4, '0');
  const family = SURNAMES[i % SURNAMES.length];
  const given = GIVEN[Math.floor(i / SURNAMES.length) % GIVEN.length];
  const topic = TOPICS[Math.floor(i / 7) % TOPICS.length];
  const year = 1850 + (i % 175);
  const id = `${family.toLowerCase()}-${year}-s${num}`;
  return {
    id,
    type: i % 3 === 0 ? 'article-journal' : 'book',
    title: `${topic} in the ${Math.floor(year / 10) * 10}s: Study ${num}`,
    author: [{ family, given }],
    ...(i % 3 === 0
      ? { 'container-title': `Journal of ${topic}`, volume: String((i % 80) + 1), page: `${10 + (i % 90)}-${40 + (i % 90)}` }
      : { publisher: 'Meridian Press', 'publisher-place': 'London' }),
    issued: { 'date-parts': [[year]] },
    'x-alexandria': {
      created: '2026-01-01T00:00:00.000Z',
      updated: '2026-01-01T00:00:00.000Z',
    },
  };
}

function buildChapterMarkdown(chapterIdx, sourceIds) {
  // ~166 words per section * 60 sections = ~10,000 words and 60 citations per chapter
  const sentence = 'The archivist inspected the foliation and compared the watermark against the register before entering the variant reading in the ledger. ';
  const block = sentence.repeat(8); // ~160 words
  const sections = [];
  for (let c = 0; c < CITES_PER_CHAPTER; c++) {
    // Mix repeated citations (for Ibid. and subsequent short forms) with distinct works across the 5,000-source library
    const globalCite = chapterIdx * CITES_PER_CHAPTER + c;
    const prevGlobal = Math.max(0, globalCite - 1);
    const srcIdx = c % 5 === 1 ? (prevGlobal * 7) % sourceIds.length : (globalCite * 7) % sourceIds.length;
    const key = sourceIds[srcIdx];
    const page = 12 + (globalCite % 300);
    sections.push(`${block}This passage records the earlier sighting [@${key}, p. ${page}].`);
  }
  return `# Chapter ${chapterIdx + 1}\n\n${sections.join('\n\n')}\n`;
}

async function writePool(items, concurrency, fn) {
  let cursor = 0;
  const workers = Math.min(concurrency, Math.max(items.length, 1));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        await fn(items[i], i);
      }
    })
  );
}

async function run() {
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-scholar-scale-'));
  let srv = null;

  try {
    const sourcesDir = path.join(archiveDir, 'scholar', 'sources');
    const msDir = path.join(archiveDir, 'manuscripts', 'ms-scale');
    await fs.mkdir(sourcesDir, { recursive: true });
    await fs.mkdir(msDir, { recursive: true });

    const sourceIds = new Array(SOURCE_COUNT);
    const sources = new Array(SOURCE_COUNT);
    for (let i = 0; i < SOURCE_COUNT; i++) {
      const s = buildSyntheticSource(i);
      sources[i] = s;
      sourceIds[i] = s.id;
    }

    // Add one distinctive uncited needle source (index 4999 > 600 * 7 so chapters 01..10 never cite it)
    sources[4999] = {
      id: 'quintilian-institutes-5000',
      type: 'book',
      title: 'Astrolabe Calibration in Northern Harbours',
      author: [{ family: 'Quintilian', given: 'Marcus' }],
      publisher: 'North Sea Press',
      'publisher-place': 'Leiden',
      issued: { 'date-parts': [[1974]] },
      'x-alexandria': {
        created: '2026-01-01T00:00:00.000Z',
        updated: '2026-01-01T00:00:00.000Z',
      },
    };
    sourceIds[4999] = sources[4999].id;

    const tSetup = performance.now();
    await writePool(sources, 64, async (s) => {
      await fs.writeFile(path.join(sourcesDir, `${s.id}.json`), JSON.stringify(s), 'utf8');
    });

    const chaptersMeta = [];
    const chapterTexts = [];
    let totalWords = 0;
    for (let ch = 0; ch < CHAPTER_COUNT; ch++) {
      const num = ch + 1;
      const file = `${String(num).padStart(2, '0')}.md`;
      const md = buildChapterMarkdown(ch, sourceIds);
      chapterTexts.push(md);
      totalWords += md.split(/\s+/).filter(Boolean).length;
      chaptersMeta.push({ id: `ms-scale/${String(num).padStart(2, '0')}`, n: num, title: `Chapter ${num}`, file });
      await fs.writeFile(path.join(msDir, file), md, 'utf8');
    }
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({ id: 'ms-scale', title: 'Scale Manuscript', style: 'chicago-note-bibliography', chapters: chaptersMeta }),
      'utf8'
    );
    const setupMs = Math.round(performance.now() - tSetup);
    assert.ok(totalWords >= 95000, `Expected ~100,000 words, got ${totalWords}`);

    srv = await startServer({ port: 0, archiveDir, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${srv.port}`;
    const token = srv.token || '';
    const apiJson = (urlPath, opts = {}) => httpJson(base, urlPath, opts, token);

    await check(`5,000 sources search stays responsive without hanging (setup ${setupMs} ms)`, async () => {
      // Prime source cache once (simulates opening the archive)
      const warm = await apiJson('/api/sources?q=astrolabe');
      assert.equal(warm.status, 200);
      assert.equal(warm.body.length, 1);
      assert.equal(warm.body[0].id, 'quintilian-institutes-5000');

      const queries = ['astrolabe', 'quintilian', 'havelock', 'cartography', 'study 4998', 'maritime optics'];
      let maxMs = 0;
      const timings = [];
      for (const q of queries) {
        const t0 = performance.now();
        const r = await apiJson(`/api/sources?q=${encodeURIComponent(q)}`);
        const elapsed = performance.now() - t0;
        assert.equal(r.status, 200);
        assert.ok(r.body.length >= 1, `Expected hits for "${q}"`);
        timings.push(`${q}=${elapsed.toFixed(1)}ms(${r.body.length})`);
        if (elapsed > maxMs) maxMs = elapsed;
      }

      const tScholar = performance.now();
      const sr = await apiJson('/api/scholar/sources?q=astrolabe');
      const scholarMs = performance.now() - tScholar;
      assert.equal(sr.status, 200);
      assert.equal(sr.body.picker.length, 1);
      assert.equal(sr.body.sources[0].id, 'quintilian-institutes-5000');

      console.log(`  metrics: /api/sources [${timings.join(', ')}], /api/scholar/sources=${scholarMs.toFixed(1)}ms (5,000 sources)`);
      assert.ok(maxMs < SEARCH_BUDGET_MS, `Expected /api/sources?q= under ${SEARCH_BUDGET_MS} ms, got ${maxMs.toFixed(1)} ms`);
      assert.ok(scholarMs < SEARCH_BUDGET_MS, `Expected /api/scholar/sources?q= under ${SEARCH_BUDGET_MS} ms, got ${scholarMs.toFixed(1)} ms`);
    });

    await check('100,000-word manuscript (600 citations) chapter render stays responsive with accurate numbering and bibliography', async () => {
      const ch10Key = '10';
      const ch10Text = chapterTexts[9];

      // First call warms chapter parse cache for unchanged chapters 01..09
      const first = await apiJson('/api/manuscripts/ms-scale/citations', {
        method: 'POST',
        body: JSON.stringify({ texts: { [ch10Key]: ch10Text } }),
      });
      assert.equal(first.status, 200);
      assert.equal(first.body.chapters[ch10Key].length, CITES_PER_CHAPTER);
      // 9 earlier chapters * 60 citations = 540 prior notes -> chapter 10 starts at note 541 and ends at 600
      assert.equal(first.body.chapters[ch10Key][0].noteNumber, 541);
      assert.equal(first.body.chapters[ch10Key][CITES_PER_CHAPTER - 1].noteNumber, 600);
      assert.equal(first.body.chapters[ch10Key][1].note.startsWith('Ibid.'), true, `Expected Ibid., got: ${first.body.chapters[ch10Key][1].note}`);
      assert.ok(first.body.works.length >= 400, `Expected full manuscript bibliography (>=400 distinct works), got ${first.body.works.length}`);

      // Simulate typing edits in chapter 10 (different text each keystroke, no full cache hit on chapter 10)
      const editedCh10 = ch10Text + '\nA new sentence added while typing in the draft.\n';
      const tBatch = performance.now();
      const second = await apiJson('/api/manuscripts/ms-scale/citations', {
        method: 'POST',
        body: JSON.stringify({ texts: { [ch10Key]: editedCh10 } }),
      });
      const batchMs = performance.now() - tBatch;
      assert.equal(second.status, 200);
      assert.equal(second.body.chapters[ch10Key].length, CITES_PER_CHAPTER);
      assert.equal(second.body.chapters[ch10Key][0].noteNumber, 541);
      assert.equal(second.body.chapters[ch10Key][CITES_PER_CHAPTER - 1].noteNumber, 600);

      // Also verify /api/scholar/citations/render on chapter 10 with manuscriptId + chapterId
      const tRender = performance.now();
      const rendered = await apiJson('/api/scholar/citations/render', {
        method: 'POST',
        body: JSON.stringify({
          markdown: editedCh10,
          style: 'chicago-note-bibliography',
          manuscriptId: 'ms-scale',
          chapterId: '10',
        }),
      });
      const renderMs = performance.now() - tRender;
      assert.equal(rendered.status, 200);
      assert.equal(rendered.body.firstNote, 541);
      assert.equal(rendered.body.nextNote, 601);
      assert.equal(rendered.body.citations.length, CITES_PER_CHAPTER);

      // Also verify adding a brand-new citation (uncached bibliography recompute) stays responsive
      const withNewCite = editedCh10 + '\nCompare also [@quintilian-institutes-5000, p. 88].\n';
      const tNewCite = performance.now();
      const third = await apiJson('/api/manuscripts/ms-scale/citations', {
        method: 'POST',
        body: JSON.stringify({ texts: { [ch10Key]: withNewCite } }),
      });
      const newCiteMs = performance.now() - tNewCite;
      assert.equal(third.status, 200);
      assert.equal(third.body.chapters[ch10Key].length, CITES_PER_CHAPTER + 1);
      assert.equal(third.body.chapters[ch10Key][CITES_PER_CHAPTER].noteNumber, 601);
      assert.equal(third.body.works.length, second.body.works.length + 1);

      console.log(
        `  metrics: batch=${batchMs.toFixed(1)}ms (server ${second.body.ms}ms), newCite=${newCiteMs.toFixed(1)}ms (server ${third.body.ms}ms), scholar/render=${renderMs.toFixed(1)}ms (server ${rendered.body.ms}ms), works=${third.body.works.length}`
      );
      assert.ok(batchMs < CITE_BUDGET_MS, `Expected POST /api/manuscripts/:id/citations under ${CITE_BUDGET_MS} ms, got ${batchMs.toFixed(1)} ms`);
      assert.ok(newCiteMs < CITE_BUDGET_MS, `Expected POST /api/manuscripts/:id/citations (new cite) under ${CITE_BUDGET_MS} ms, got ${newCiteMs.toFixed(1)} ms`);
      assert.ok(renderMs < CITE_BUDGET_MS, `Expected POST /api/scholar/citations/render under ${CITE_BUDGET_MS} ms, got ${renderMs.toFixed(1)} ms`);
    });

    await check('source cache stays faithful to API writes and external edits on plain files', async () => {
      // 1. API create -> immediately searchable without hanging
      const created = await apiJson('/api/scholar/sources', {
        method: 'POST',
        body: JSON.stringify({
          id: 'brand-new-scale-source',
          type: 'book',
          title: 'Zirconium Chronometers at Sea',
          author: [{ family: 'Mercator', given: 'Gerardus' }],
          issued: { 'date-parts': [[1569]] },
        }),
      });
      assert.equal(created.status, 201);

      const tAfterCreate = performance.now();
      const found = await apiJson('/api/sources?q=zirconium');
      const afterCreateMs = performance.now() - tAfterCreate;
      assert.equal(found.status, 200);
      assert.equal(found.body.length, 1);
      assert.equal(found.body[0].id, 'brand-new-scale-source');
      assert.ok(afterCreateMs < SEARCH_BUDGET_MS, `Search after API create took ${afterCreateMs.toFixed(1)} ms`);

      // 2. External file addition on disk -> reflected immediately
      const externalFile = path.join(sourcesDir, 'hand-added-external.json');
      await fs.writeFile(
        externalFile,
        JSON.stringify({
          id: 'hand-added-external',
          type: 'book',
          title: 'Sextant Tables for Winter Voyages',
          author: [{ family: 'Bowditch', given: 'Nathaniel' }],
          issued: { 'date-parts': [[1802]] },
        }),
        'utf8'
      );
      const extFound = await apiJson('/api/sources?q=sextant');
      assert.equal(extFound.status, 200);
      assert.equal(extFound.body.length, 1);
      assert.equal(extFound.body[0].id, 'hand-added-external');

      // 3. External in-place edit to an existing file on disk -> non-blocking stat sweep picks it up
      await fs.writeFile(
        externalFile,
        JSON.stringify({
          id: 'hand-added-external',
          type: 'book',
          title: 'Updated Chronometer Tables for Winter Voyages',
          author: [{ family: 'Bowditch', given: 'Nathaniel' }],
          issued: { 'date-parts': [[1802]] },
        }),
        'utf8'
      );
      let sawEdit = false;
      const editDeadline = Date.now() + 15_000;
      while (Date.now() < editDeadline) {
        const res = await apiJson('/api/sources?q=updated+chronometer+tables');
        if (res.status === 200 && res.body.some((r) => r.id === 'hand-added-external')) {
          sawEdit = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      assert.equal(sawEdit, true, 'Expected external in-place file edit to refresh source cache');

      // 4. External file added right before an app write is NOT hidden by the app write
      const preWriteExt = path.join(sourcesDir, 'hand-added-before-write.json');
      await fs.writeFile(
        preWriteExt,
        JSON.stringify({
          id: 'hand-added-before-write',
          type: 'book',
          title: 'Pre-Write Hand Added Source',
          author: [{ family: 'Mercator', given: 'Gerardus' }],
          issued: { 'date-parts': [[1570]] },
        }),
        'utf8'
      );
      await apiJson('/api/scholar/sources', {
        method: 'POST',
        body: JSON.stringify({
          id: 'app-write-after-hand-add',
          type: 'book',
          title: 'App Write Right After Hand Add',
          author: [{ family: 'Ortelius', given: 'Abraham' }],
          issued: { 'date-parts': [[1570]] },
        }),
      });
      const sawHandBeforeWrite = await apiJson('/api/sources?q=pre-write+hand+added');
      assert.equal(sawHandBeforeWrite.status, 200);
      assert.equal(sawHandBeforeWrite.body.length, 1);
      assert.equal(sawHandBeforeWrite.body[0].id, 'hand-added-before-write');

      // 5. API delete -> immediately gone from search
      const del = await apiJson('/api/scholar/sources/brand-new-scale-source', { method: 'DELETE' });
      assert.equal(del.status, 200);
      const afterDel = await apiJson('/api/sources?q=zirconium');
      assert.equal(afterDel.status, 200);
      assert.equal(afterDel.body.length, 0);

      // Direct listSources consistency check
      const all = await listSources(archiveDir);
      assert.equal(all.length, SOURCE_COUNT + 3); // 5,000 + hand-added-external + hand-added-before-write + app-write-after-hand-add
    });

    await check('backup restore succeeds after warm source cache (no directory handle locks) and concurrent writes never return empty', async () => {
      // 1. Backup + warm source cache + restore (reproduces Windows EPERM if any watcher handle is held)
      const restoreDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-scale-restore-'));
      try {
        await createSource(restoreDir, { id: 'keep', type: 'book', title: 'Keep Me' });
        const backup = await createArchiveBackup(restoreDir);
        const warmBefore = await listSources(restoreDir, { q: 'keep' });
        assert.equal(warmBefore.length, 1);
        await createSource(restoreDir, { id: 'extra', type: 'book', title: 'Extra Before Restore' });
        await restoreArchiveBackup(restoreDir, backup.buffer ?? backup.data ?? backup.path ?? backup.filePath ?? backup);
        const afterRestore = await listSources(restoreDir);
        assert.equal(afterRestore.length, 1);
        assert.equal(afterRestore[0].id, 'keep');
      } finally {
        closeSourceCache(restoreDir);
        await fs.rm(restoreDir, { recursive: true, force: true }).catch(() => {});
      }

      // 2. Cold cache + continuous concurrent writes never drops sources or returns 0
      closeSourceCache(archiveDir);
      let stop = false;
      let n = 0;
      const writer = (async () => {
        while (!stop) {
          await updateSource(archiveDir, sourceIds[0], { note: `tick-${n++}` });
        }
      })();
      try {
        await new Promise((r) => setTimeout(r, 80));
        const duringCold = await apiJson('/api/sources?q=study');
        assert.equal(duringCold.status, 200);
        assert.ok(duringCold.body.length >= 4900, `Expected >=4900 sources during concurrent cold load, got ${duringCold.body.length}`);

        const duringWarm = await apiJson('/api/sources?q=study');
        assert.equal(duringWarm.status, 200);
        assert.ok(duringWarm.body.length >= 4900, `Expected >=4900 sources during concurrent warm load, got ${duringWarm.body.length}`);
      } finally {
        stop = true;
        await writer;
      }

      // 3. Legacy <archive>/sources/*.json in-place edit refreshes both citation and bibliography
      const legacyDir = path.join(archiveDir, 'sources');
      await fs.mkdir(legacyDir, { recursive: true });
      const legacyFile = path.join(legacyDir, 'legacy-one.json');
      await fs.writeFile(
        legacyFile,
        JSON.stringify({ id: 'legacy-one', type: 'book', title: 'First Legacy Title', author: [{ family: 'Alpha', given: 'A.' }], issued: { 'date-parts': [[1990]] } }),
        'utf8'
      );
      const leg1 = await apiJson('/api/scholar/citations/render', {
        method: 'POST',
        body: JSON.stringify({ markdown: 'See [@legacy-one].', style: 'chicago-author-date' }),
      });
      assert.equal(leg1.status, 200);
      assert.ok(leg1.body.bibliography[0].text.includes('First Legacy Title'));

      await fs.writeFile(
        legacyFile,
        JSON.stringify({ id: 'legacy-one', type: 'book', title: 'Edited Legacy Title', author: [{ family: 'Beta', given: 'B.' }], issued: { 'date-parts': [[1991]] } }),
        'utf8'
      );
      const leg2 = await apiJson('/api/scholar/citations/render', {
        method: 'POST',
        body: JSON.stringify({ markdown: 'See [@legacy-one].', style: 'chicago-author-date' }),
      });
      assert.equal(leg2.status, 200);
      assert.ok(leg2.body.citations[0].text.includes('Beta'));
      assert.ok(leg2.body.bibliography[0].text.includes('Edited Legacy Title'), `Stale legacy bib: ${leg2.body.bibliography[0].text}`);

      // 4. Overlapping cold reads + concurrent createSource never drops the new source from cache
      for (let round = 0; round < 5; round++) {
        closeSourceCache(archiveDir);
        const newId = `overlap-cold-write-${round}`;
        const reads = [listSources(archiveDir), listSources(archiveDir), listSources(archiveDir)];
        await new Promise((r) => setTimeout(r, 30));
        await createSource(archiveDir, {
          id: newId,
          type: 'book',
          title: `Overlapping Cold Load Book ${round}`,
          author: [{ family: 'Kepler', given: 'Johannes' }],
          issued: { 'date-parts': [[1619]] },
        });
        await Promise.all(reads);
        const foundAfter = await apiJson(`/api/sources?q=${encodeURIComponent(newId)}`);
        assert.equal(foundAfter.status, 200);
        assert.equal(foundAfter.body.length, 1, `Round ${round}: newly added source "${newId}" missing after overlapping cold reads`);
      }

      // 5. Unreadable JSON file fixed in place is picked up by the background stat sweep
      const brokenFile = path.join(sourcesDir, 'broken-then-fixed.json');
      await fs.writeFile(brokenFile, '{ broken json', 'utf8');
      await listSources(archiveDir, { q: 'broken-then-fixed' }); // loads and records unreadable file
      await fs.writeFile(
        brokenFile,
        JSON.stringify({
          id: 'broken-then-fixed',
          type: 'book',
          title: 'Repaired Astronomical Almanac',
          author: [{ family: 'Brahe', given: 'Tycho' }],
          issued: { 'date-parts': [[1598]] },
        }),
        'utf8'
      );
      let sawRepaired = false;
      const repairDeadline = Date.now() + 15_000;
      while (Date.now() < repairDeadline) {
        const res = await apiJson('/api/sources?q=repaired+astronomical+almanac');
        if (res.status === 200 && res.body.some((r) => r.id === 'broken-then-fixed')) {
          sawRepaired = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 60));
      }
      assert.equal(sawRepaired, true, 'Expected fixed-in-place unreadable JSON file to reappear in search');
    });
  } finally {
    if (srv) await srv.close().catch(() => {});
    closeSourceCache(archiveDir);
    await fs.rm(archiveDir, { recursive: true, force: true }).catch(() => {});
  }

  if (failed > 0) {
    console.log(`scholar-scale: ${failed} failed`);
    process.exit(1);
  }
  console.log('scholar-scale: all passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
