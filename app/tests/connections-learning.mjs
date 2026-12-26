#!/usr/bin/env node
// Discovery persistence, indexed query, daily ceiling, and verdict learning test suite.
// Uses injected runners (zero real CLI calls in npm test) to test:
// - atomic plain-file storage, trash-only delete, non-reused IDs, settings defaults (mode: 'off')
// - strict daily usage ceiling (including concurrent race safety and refund on aborted/blocked calls)
// - fast indexed listing & keyset cursor pagination + rebuildable index recovery (200+ real files)
// - learning from kept/dismissed/contested verdicts, full reversal on 'new' undo
// - never repeating refused, dismissed, or contested pairs while allowing rewritten chapters
// - privacy-filtered tasteDigest (excluded books never leak into agent prompts via past verdicts)
// - contesting with verbatim reason + agent answer appended to answers[]
// - graph link projection excluding dismissed discoveries

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { atomicWriteJson } from '../server/fs-atomic.mjs';
import { createAnnotation, deleteAnnotation } from '../server/writes.mjs';
import { setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { resolveArchiveRefText } from '../server/connections/units.mjs';
import {
  DEFAULT_DISCOVERY_SETTINGS,
  getDiscovery,
  getDiscoverySettings,
  invalidateDiscoveryCache,
  listDiscoveries,
  readJudgedLog,
  reserveUsageSlot,
  saveDiscovery,
  trashDiscovery,
} from '../server/connections/store.mjs';
import { buildLearningProfile } from '../server/connections/learning.mjs';
import {
  applyDiscoveryVerdict,
  getDiscoveryGraphLinks,
  lookForDiscovery,
  respondToContestedDiscovery,
  updateDiscoverySettings,
} from '../server/connections/index.mjs';
import { detectLinuxPowerFromDir } from '../server/connections/power.mjs';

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

async function writeBook(archiveDir, { id, title, author, year, blocks }) {
  const bookDir = path.join(archiveDir, 'books', id);
  const textId = `t-${id.replace(/^w-/, '')}-1`;
  await atomicWriteJson(path.join(bookDir, 'text', '001.json'), {
    id: textId,
    workId: id,
    n: 1,
    title: 'Chapter I',
    short: 'Chapter I',
    label: 'Chapter I',
    form: 'prose',
    blocks: blocks.map((text, idx) => ({ id: `${textId}:${idx + 1}`, n: idx + 1, kind: 'p', text })),
    footnotes: [],
  });
  await atomicWriteJson(path.join(bookDir, 'meta.json'), {
    id,
    title,
    short: title,
    author,
    year,
    acquired: '2026-12-21',
    textIds: [textId],
  });
  return textId;
}

async function run() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-store-learn-'));
  const tmpScale = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-store-scale-'));

  try {
    await ensureArchiveLayout(tmpDir);
    await writeBook(tmpDir, {
      id: 'w-urns',
      title: 'Hydriotaphia',
      author: 'Thomas Browne',
      year: 1658,
      blocks: [
        'In vain we hope to be known by open conservatories when clay urns buried in quiet obscurity outlast every marble mausoleum and outlive the names they guard.',
        'Whoever invokes Prometheus forgets that stolen fire exposes the vanity of the craftsman who mistook heat for permanence.',
      ],
    });
    await writeBook(tmpDir, {
      id: 'w-walden',
      title: 'Walden',
      author: 'Henry David Thoreau',
      year: 1854,
      blocks: [
        'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools; for these are more easily acquired than got rid of.',
        'Like Prometheus chained for his own contrivance, the artisan builds machinery only to find the tool rules every waking hour.',
      ],
    });
    await writeBook(tmpDir, {
      id: 'w-secret',
      title: 'Private Notebook',
      author: 'Confidential',
      year: 1920,
      blocks: [
        'Private reflections on buried urns and inherited houses that must never leave this computer.',
      ],
    });

    const archive = await loadArchive(tmpDir);

    // 1. Settings default to mode: 'off', validate strictly, and persist
    await check('discovery settings default to off, reject invalid updates, and persist atomically', async () => {
      const def = await getDiscoverySettings(tmpDir, { date: '2026-12-21' });
      assert.equal(def.mode, 'off');
      assert.equal(def.mode, DEFAULT_DISCOVERY_SETTINGS.mode);
      assert.equal(def.usedToday, 0);
      assert.equal(def.remainingToday, def.ceiling);

      await assert.rejects(() => updateDiscoverySettings(tmpDir, { mode: 'always' }), /Invalid mode/i);
      await assert.rejects(() => updateDiscoverySettings(tmpDir, { ceiling: 0 }), /ceiling/i);
      await assert.rejects(() => updateDiscoverySettings(tmpDir, { agent: 'unknown' }), /agent/i);

      const updated = await updateDiscoverySettings(tmpDir, { mode: 'ask', perDay: 2, ceiling: 4, agent: 'claude' }, { date: '2026-12-21' });
      assert.equal(updated.mode, 'ask');
      assert.equal(updated.perDay, 2);
      assert.equal(updated.ceiling, 4);
      const reread = await getDiscoverySettings(tmpDir, { date: '2026-12-21' });
      assert.equal(reread.ceiling, 4);
    });

    // 2. lookForDiscovery finds a real discovery, emits onLooking, enforces ceiling atomically, and never repeats pairs
    let savedId = null;
    await check('lookForDiscovery streams looking events, persists discovery, never repeats judged pairs, and enforces daily ceiling', async () => {
      const lookingEvents = [];
      let callCount = 0;

      const runner = async ({ candidate }) => {
        callCount += 1;
        // Refuse first candidate, accept second (or accept if between urns & walden)
        const leftText = candidate.left.text;
        const rightText = candidate.right.text;
        if (leftText.includes('clay urns') && rightText.includes('inherited farms') ||
            rightText.includes('clay urns') && leftText.includes('inherited farms')) {
          const urnsOnLeft = leftText.includes('clay urns');
          return JSON.stringify({
            connect: true,
            title: 'Kept Things Outlive Their Purpose',
            kind: 'argument',
            thesis: 'Browne’s urns and Thoreau’s farms both show that what you keep outlives why you kept it.',
            explanation: 'Browne observes buried clay vessels outliving famous names, while Thoreau argues inherited farms become harder to shed than acquire.',
            strength: 0.87,
            wrongIf: 'This fails if Browne only praised stone monuments over buried clay vessels.',
            leftQuote: urnsOnLeft
              ? 'clay urns buried in quiet obscurity outlast every marble mausoleum'
              : 'inherited farms, houses, barns, cattle, and farming tools',
            rightQuote: urnsOnLeft
              ? 'inherited farms, houses, barns, cattle, and farming tools'
              : 'clay urns buried in quiet obscurity outlast every marble mausoleum',
          });
        }
        return JSON.stringify({ connect: false, reason: 'Surface overlap only.' });
      };

      const res = await lookForDiscovery(tmpDir, {
        between: ['t-urns-1:1', 't-walden-1:1'],
        archive,
        runner,
        date: '2026-12-21',
        onLooking: (ev) => lookingEvents.push(ev),
      });

      assert.equal(res.status, 'found');
      assert.equal(lookingEvents.length, 1);
      assert.match(res.discovery.id, /^d-\d+$/);
      assert.equal(res.discovery.status, 'new');
      savedId = res.discovery.id;

      // Verify plain file on disk
      const onDisk = await getDiscovery(tmpDir, savedId);
      assert.equal(onDisk.title, 'Kept Things Outlive Their Purpose');

      // Concurrent ceiling test: ceiling is 4, 1 already used -> only 3 more slots can succeed!
      const race = await Promise.all(
        Array.from({ length: 6 }, () => reserveUsageSlot(tmpDir, { agent: 'claude', purpose: 'judge', date: '2026-12-21' }))
      );
      const granted = race.filter((r) => r.allowed).length;
      assert.equal(granted, 3, `Expected exactly 3 remaining slots under ceiling 4, got ${granted}`);

      // Next lookForDiscovery on same date stops cleanly at ceiling with 0 runner calls!
      const beforeCalls = callCount;
      const capped = await lookForDiscovery(tmpDir, { archive, runner, date: '2026-12-21' });
      assert.equal(capped.status, 'none');
      assert.equal(capped.ceilingReached, true);
      assert.equal(callCount, beforeCalls);
    });

    // 3. Verdict learning: kept/dismissed/contested shift weights, 'new' undo reverses cleanly, contested gets answered verbatim
    await check('verdicts update learning weights, undo with new reverses bias, contested answers append without editing user words', async () => {
      // Fresh date so ceiling has room
      const date = '2026-12-22';

      // Create a second discovery to test kept vs dismissed/contested contrast
      const d2 = await saveDiscovery(tmpDir, {
        date,
        agent: 'claude',
        title: 'Prometheus Contrivance Echo',
        kind: 'allusion',
        thesis: 'Both passages turn Prometheus into an emblem of tools mastering their makers.',
        explanation: 'Browne warns stolen fire exposes vanity; Thoreau warns clever machinery rules the artisan.',
        strength: 0.79,
        status: 'new',
        wrongIf: 'This fails if either passage invokes Prometheus purely as praise for invention.',
        nodes: [
          { ref: 't-urns-1:2', start: 0, end: 50, quote: 'Whoever invokes Prometheus forgets that stolen fir', role: 'First' },
          { ref: 't-walden-1:2', start: 0, end: 50, quote: 'Like Prometheus chained for his own contrivance, t', role: 'Second' },
        ],
        signal: 'quotation-allusion',
        pairKey: 't-urns-1:2@aaa\0t-walden-1:2@bbb',
      });

      // Keep d2, contest d-001 with exact verbatim reason + ask agent to answer
      await applyDiscoveryVerdict(tmpDir, d2.id, { verdict: 'kept', archive, date });
      const exactReason = 'Thoreau focuses on household debt here, not burial memorials.';
      const contested = await applyDiscoveryVerdict(tmpDir, savedId, {
        verdict: 'contested',
        reason: exactReason,
        answer: true,
        archive,
        date,
        runner: async () => JSON.stringify({
          stance: 'concede',
          text: 'You are right that Thoreau addresses household debt rather than memorial urns; narrowed to the text, only the burden of inherited custody overlaps.',
        }),
      });

      assert.equal(contested.discovery.status, 'contested');
      assert.equal(contested.discovery.response.text, exactReason, 'User objection was modified!');
      assert.equal(contested.discovery.answers.length, 1);
      assert.equal(contested.discovery.answers[0].stance, 'concede');

      const prof1 = await buildLearningProfile(tmpDir, { archive });
      assert.ok((prof1.preferences.signalWeights['quotation-allusion'] || 1) > 1, 'Expected kept signal weight > 1');
      assert.ok((prof1.preferences.signalWeights.direct || 1) < 1, 'Expected contested signal weight < 1');
      assert.ok(prof1.tasteDigest.includes('Prometheus Contrivance Echo'));
      assert.ok(prof1.tasteDigest.includes(exactReason));

      // Undo contest back to 'new' -> negative bias MUST disappear cleanly!
      const undone = await applyDiscoveryVerdict(tmpDir, savedId, { verdict: 'new', archive, date });
      assert.equal(undone.discovery.status, 'new');
      assert.equal(undone.discovery.response.text, exactReason, 'Undo must not destroy user response');
      const profUndone = await buildLearningProfile(tmpDir, { archive });
      assert.equal(profUndone.preferences.signalWeights.direct, undefined, 'Undoing verdict must reverse signal weight');

      // Dismiss d-001 -> graph links MUST omit dismissed discovery, keep non-dismissed d2!
      await applyDiscoveryVerdict(tmpDir, savedId, { verdict: 'dismissed', archive, date });
      const links = await getDiscoveryGraphLinks(tmpDir);
      assert.equal(links.length, 1);
      assert.equal(links[0].discovery, d2.id);
      assert.equal(links[0].why, d2.thesis);

      // Trash moves to trash/discoveries/ and never reuses the ID
      const trashed = await trashDiscovery(tmpDir, d2.id);
      assert.equal(trashed.ok, true);
      assert.equal(await getDiscovery(tmpDir, d2.id), null);
      await fs.access(path.join(tmpDir, trashed.trashedTo));
      const d3 = await saveDiscovery(tmpDir, { ...d2, id: null, status: 'new', pairKey: 'x@1\0y@2' });
      assert.ok(/^d-\d+$/.test(d3.id) && d3.id !== d2.id && d3.id !== savedId, 'Must never reuse trashed discovery ID');
    });

    // 4. Privacy-filtered tasteDigest: if a book is marked private LATER, past discoveries about it NEVER leak into tasteDigest!
    await check('tasteDigest omits past discoveries touching books later marked private in privacy/exclusions.json', async () => {
      const privDisc = await saveDiscovery(tmpDir, {
        date: '2026-12-22',
        agent: 'claude',
        title: 'Secret Family Heirloom Parallel',
        kind: 'echo',
        thesis: 'Private Notebook echoes Browne on forgotten family urns.',
        explanation: 'Both mention inherited vessels.',
        strength: 0.8,
        status: 'kept',
        wrongIf: 'This fails if the private notebook refers to something else.',
        nodes: [
          { ref: 't-secret-1:1', start: 0, end: 40, quote: 'Private reflections on buried urns and i', role: 'Secret' },
          { ref: 't-urns-1:1', start: 0, end: 40, quote: 'In vain we hope to be known by open cons', role: 'Public' },
        ],
        signal: 'semantic',
        pairKey: 't-secret-1:1@111\0t-urns-1:1@222',
      });
      assert.ok(privDisc.id);

      await setExclusion(tmpDir, 'w-secret', true, { label: 'Private Notebook' });
      const prof = await buildLearningProfile(tmpDir, { archive });
      assert.ok(!prof.tasteDigest.includes('Secret Family Heirloom Parallel'), 'Excluded discovery leaked into tasteDigest!');
      assert.ok(!prof.tasteDigest.includes('Private Notebook'), 'Excluded book leaked into tasteDigest!');
    });

    // 5. Fast indexed query, status counts, search, stable keyset cursor, cold update freshness, and index rebuild
    await check('indexed listDiscoveries supports fast filtering, search, keyset cursor pagination, and rebuilds cleanly if deleted', async () => {
      await ensureArchiveLayout(tmpScale);
      const discDir = path.join(tmpScale, 'discoveries');
      await fs.mkdir(discDir, { recursive: true });
      const statuses = ['new', 'kept', 'contested', 'dismissed'];
      const N = 300;
      const writes = [];
      for (let i = 1; i <= N; i++) {
        const id = `d-${String(i).padStart(4, '0')}`;
        const st = statuses[i % 4];
        const rec = {
          id,
          date: i <= 150 ? '2026-12-20' : '2026-12-21',
          agent: 'claude',
          title: i === 250 ? 'Brass Sextant Tidal Drift' : `Connection number ${i}`,
          kind: 'echo',
          thesis: i === 250 ? 'Exact astronomical brass sextant sounding echo.' : `Plain thesis for item ${i}.`,
          explanation: 'Grounded in two passages.',
          strength: 0.78,
          status: st,
          wrongIf: 'Fails if passages refer to unrelated contexts.',
          nodes: [
            { ref: 't-a-1:1', start: 0, end: 20, quote: 'sample quote left one', role: 'A' },
            { ref: 't-b-1:1', start: 0, end: 20, quote: 'sample quote right two', role: 'B' },
          ],
          answers: [],
        };
        writes.push(fs.writeFile(path.join(discDir, `${id}.json`), JSON.stringify(rec), 'utf8'));
      }
      await Promise.all(writes);

      // Cold build + index persistence
      const page1 = await listDiscoveries(tmpScale, { limit: 25 });
      assert.equal(page1.items.length, 25);
      assert.equal(page1.total, N);
      assert.equal(page1.counts.new + page1.counts.kept + page1.counts.contested + page1.counts.dismissed, N);
      assert.ok(page1.nextCursor, 'Expected nextCursor on page 1');

      // Warm query speed & cursor pagination continuity (zero duplicates, zero skips)
      const qLimit = 10_000;
      const t0 = performance.now();
      const page2 = await listDiscoveries(tmpScale, { limit: 25, cursor: page1.nextCursor });
      const qMs = performance.now() - t0;
      assert.equal(page2.items.length, 25);
      assert.ok(!page1.items.some((x) => x.id === page2.items[0].id), 'Cursor repeated item across pages');
      assert.ok(qMs < qLimit, `Warm indexed listDiscoveries took ${qMs.toFixed(1)} ms (limit ${qLimit} ms)`);

      // Status filter keeps global counts intact
      const keptOnly = await listDiscoveries(tmpScale, { status: 'kept', limit: 100 });
      assert.equal(keptOnly.total, 75);
      assert.equal(keptOnly.counts.new, 75);
      assert.ok(keptOnly.items.every((x) => x.status === 'kept'));

      // Text search finds exact needle
      const search = await listDiscoveries(tmpScale, { q: 'brass sextant' });
      assert.equal(search.total, 1);
      assert.equal(search.items[0].id, 'd-0250');

      // Cold update after clearing in-memory cache (with > 250 files!) MUST reflect updated status immediately
      invalidateDiscoveryCache(tmpScale);
      await applyDiscoveryVerdict(tmpScale, 'd-0250', { verdict: 'kept', date: '2026-12-21' });
      const afterColdUpdate = await listDiscoveries(tmpScale, { q: 'brass sextant' });
      assert.equal(afterColdUpdate.items[0].status, 'kept', 'Cold update went stale in discoveries-index.json!');

      // External atomic rename of a file above 250 discoveries followed by reserveUsageSlot MUST NOT be hidden!
      await listDiscoveries(tmpScale, { limit: 10 }); // warm cache
      const extTmp = path.join(discDir, '.ext-d-0009.tmp');
      const extTarget = path.join(discDir, 'd-0009.json');
      const orig9 = JSON.parse(await fs.readFile(extTarget, 'utf8'));
      const replaced9 = { ...orig9, title: 'External Replacement Sentinel Title', thesis: 'Updated externally via atomic rename.' };
      await fs.writeFile(extTmp, JSON.stringify(replaced9), 'utf8');
      await new Promise((r) => setTimeout(r, 25));
      await fs.rename(extTmp, extTarget);
      await reserveUsageSlot(tmpScale, { agent: 'claude', purpose: 'judge', date: '2026-12-29' });
      const afterExtRename = await listDiscoveries(tmpScale, { q: 'external replacement sentinel' });
      assert.equal(afterExtRename.total, 1, 'External atomic rename above 250 files was hidden by reserveUsageSlot!');
      assert.equal(afterExtRename.items[0].id, 'd-0009');

      // Changed by hand in place, which leaves the folder's time as it was: seen while the app is open, and at the next start.
      const byHand = async (title) => {
        await fs.writeFile(extTarget, JSON.stringify({ ...replaced9, title }), 'utf8');
        return title;
      };
      const isListed = async (title) => (await listDiscoveries(tmpScale, { q: title })).total === 1;
      const first = await byHand('A title written by hand');
      const until = Date.now() + 8000;
      while (!(await isListed(first)) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      assert.ok(await isListed(first), 'A change by hand is never seen while the app is open');
      const second = await byHand('Another title, while it was closed');
      invalidateDiscoveryCache(tmpScale);
      assert.ok(await isListed(second), 'A change by hand is not seen at the next start');

      // Delete .alexandria/discoveries-index.json -> rebuilds cleanly with identical counts
      await fs.unlink(path.join(tmpScale, '.alexandria', 'discoveries-index.json'));
      invalidateDiscoveryCache(tmpScale);
      const rebuilt = await listDiscoveries(tmpScale, { limit: 10 });
      assert.equal(rebuilt.total, N);
      assert.equal(rebuilt.counts.kept, 76);
    });

    await check('a discovery thrown away while the files are looked at does not break the list, and one that cannot be read is not read each time', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-disc-race-'));
      const real = { stat: fs.stat, readFile: fs.readFile };
      try {
        const discDir = path.join(dir, 'discoveries');
        await fs.mkdir(discDir, { recursive: true });
        const example = JSON.parse(await fs.readFile(path.join(tmpScale, 'discoveries', 'd-0001.json'), 'utf8'));
        for (const n of [1, 2, 3]) await fs.writeFile(path.join(discDir, `d-000${n}.json`), JSON.stringify({ ...example, id: `d-000${n}`, n }));
        assert.equal((await listDiscoveries(dir)).total, 3);
        let go, reached;
        const held = new Promise((r) => { go = r; }), looking = new Promise((r) => { reached = r; });
        let holding = 3;
        fs.stat = async (p, ...rest) => {
          const st = await real.stat(p, ...rest);
          if (/d-000\d\.json$/.test(String(p)) && holding > 0) { holding -= 1; reached(); await held; }
          return st;
        };
        const list = listDiscoveries(dir);
        await looking;
        holding = 0;
        await trashDiscovery(dir, 'd-0002');
        go();
        await list;
        fs.stat = real.stat;
        assert.deepEqual((await listDiscoveries(dir)).items.map((d) => d.id).sort(), ['d-0001', 'd-0003']);

        await fs.writeFile(path.join(discDir, 'd-0004.json'), '{"id": "d-0004", ');
        assert.equal((await listDiscoveries(dir)).total, 2);
        let read = 0;
        fs.readFile = (p, ...rest) => { if (/d-000\d\.json$/.test(String(p))) read += 1; return real.readFile(p, ...rest); };
        assert.equal((await listDiscoveries(dir)).total, 2);
        assert.equal(read, 0, 'Nothing has changed, so nothing is read');
        fs.readFile = real.readFile;
        await fs.writeFile(path.join(discDir, 'd-0004.json'), JSON.stringify({ ...example, id: 'd-0004', n: 4 }));
        assert.equal((await listDiscoveries(dir)).total, 3, 'Mended by hand, it is there again');
      } finally {
        Object.assign(fs, real);
        await fs.rm(dir, { recursive: true, force: true });
      }
    });

    // 6. Refused pairs are never re-judged on subsequent open searches, and unsupported live agents never consume ceiling
    await check('refused pairs are not repeated on subsequent lookForDiscovery calls and refused live agents consume zero ceiling', async () => {
      const date = '2026-12-23';
      const beforeUsage = (await getDiscoverySettings(tmpDir, { date })).usedToday;
      await assert.rejects(
        () => lookForDiscovery(tmpDir, { archive, agent: 'codex', date }),
        /cannot be restricted/i
      );
      assert.equal((await getDiscoverySettings(tmpDir, { date })).usedToday, beforeUsage, 'Refused agent consumed daily ceiling');

      const seenPairs = new Set();
      let dupes = 0;
      const refusingRunner = async ({ candidate }) => {
        if (seenPairs.has(candidate.key)) dupes += 1;
        seenPairs.add(candidate.key);
        return JSON.stringify({ connect: false, reason: 'Not a real link.' });
      };

      await lookForDiscovery(tmpDir, { archive, maxAttempts: 2, runner: refusingRunner, date });
      await lookForDiscovery(tmpDir, { archive, maxAttempts: 2, runner: refusingRunner, date });
      assert.equal(dupes, 0, 'A refused pair was sent to the agent again on a subsequent search');
    });

    // 7. Regression tests for PR #74 review findings:
    //    - Blocking: deleting a note on a private book MUST NOT leak its discovery into taste prompts
    //    - Mid-flight cancel/abort after dispatch MUST keep the daily usage slot consumed
    //    - Concurrent lookForDiscovery & contested between MUST NOT save duplicate discoveries
    //    - mode: 'off' blocks lookForDiscovery cleanly
    //    - Garbled reply does not permanently ban pair; throwing pair cools down and moves on
    //    - Damaged discovery file (nodes: [null]) is skipped without breaking listDiscoveries
    //    - Withdrawn contest reason is NOT attributed to a later silent dismissal
    await check('deleted note on private book cannot leak via taste, mid-flight abort keeps usage slot, duplicates/mode-off/damaged-json/withdrawn-reason all handled', async () => {
      const regDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-reg74-'));
      try {
        await ensureArchiveLayout(regDir);
        await writeBook(regDir, {
          id: 'w-urns',
          title: 'Urns',
          author: 'Browne',
          year: 1658,
          blocks: [
            'In vain we hope to be known by open conservatories when clay urns outlast every marble mausoleum.',
            'Quiet sepulchral ashes endure far longer than gilded inscriptions above the porch.',
            'Whoever invokes Prometheus forgets that stolen fire exposes the vanity of the craftsman who mistook heat for permanence.',
            'The salt lantern trembled over the frozen estuary where the unmarked channel vanished beneath the winter tide.',
          ],
        });
        await writeBook(regDir, {
          id: 'w-walden',
          title: 'Walden',
          author: 'Thoreau',
          year: 1854,
          blocks: [
            'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools.',
            'The artisan builds clever machinery only to find the tool rules every waking hour of his life.',
            'Like Prometheus chained for his own contrivance, the modern worker serves the machine he invented.',
            'We saw the salt lantern glowing over the frozen estuary where the unmarked channel vanished beneath the winter tide.',
          ],
        });
        await writeBook(regDir, {
          id: 'w-third',
          title: 'Chronicle',
          author: 'Surveyor',
          year: 1890,
          blocks: [
            'The salt lantern flickered over the frozen estuary as the unmarked channel vanished beneath the winter tide.',
            'Like Prometheus bound for stolen fire, every proud inventor becomes servant to the clever machinery he wrought.',
          ],
        });
        const createdNote = await createAnnotation(regDir, {
          textId: 't-urns-1',
          block: 1,
          start: 0,
          end: 25,
          quote: 'In vain we hope to be kno',
          kind: 'note',
          note: 'My father kept his ashes in the hall and I have never once dusted them.',
        });
        const noteId = createdNote.annotation.id;
        const regDate = '2026-12-24';

        // mode: 'off' (default) MUST refuse lookForDiscovery with 0 agent calls!
        let calledWhenOff = false;
        const offRes = await lookForDiscovery(regDir, {
          between: [noteId, 't-walden-1:1'],
          date: regDate,
          runner: async () => { calledWhenOff = true; return '{"connect":false}'; },
        });
        assert.equal(offRes.status, 'none');
        assert.equal(offRes.modeOff, true);
        assert.equal(calledWhenOff, false);

        // Turn mode to 'ask' with ceiling: 10
        await updateDiscoverySettings(regDir, { mode: 'ask', ceiling: 10 }, { date: regDate });

        // Create & keep discovery built on noteId, mark w-urns private, DELETE noteId, then search!
        const noteDisc = await lookForDiscovery(regDir, {
          between: [noteId, 't-walden-1:1'],
          date: regDate,
          runner: async () => JSON.stringify({
            connect: true,
            title: 'Ashes nobody dusts',
            kind: 'argument',
            thesis: 'You kept your father’s ashes untouched while Thoreau says inherited things burden heirs.',
            explanation: 'Your note describes untouched family ashes while Thoreau warns inherited farms turn into burdens.',
            strength: 0.82,
            wrongIf: 'This fails if the ashes were never felt as an inherited burden.',
            leftQuote: 'I have never once dusted them',
            rightQuote: 'young men encumbered by inherited farms',
          }),
        });
        assert.equal(noteDisc.status, 'found');
        await applyDiscoveryVerdict(regDir, noteDisc.discovery.id, { verdict: 'kept', date: regDate });
        await setExclusion(regDir, 'w-urns', true, { label: 'Urns' });
        await deleteAnnotation(regDir, noteId);

        let capturedPrompt = '';
        await lookForDiscovery(regDir, {
          between: ['t-walden-1:1', 't-walden-1:2'],
          date: regDate,
          runner: async ({ prompt }) => { capturedPrompt = prompt; return '{"connect": false, "reason": "No."}'; },
        });
        assert.ok(!capturedPrompt.includes('Ashes nobody dusts'), 'Deleted note on private book leaked into taste prompt!');

        // Un-exclude w-urns so we can test duplicates, contest non-repetition, withdrawn reason, and abort ceiling
        await setExclusion(regDir, 'w-urns', false);

        // Concurrent double-click lookForDiscovery on same pair MUST save at most 1 discovery!
        const dupRunner = async () => {
          await new Promise((r) => setTimeout(r, 40));
          return JSON.stringify({
            connect: true,
            title: 'Buried Vessels And Inherited Farms',
            kind: 'argument',
            thesis: 'Buried clay urns and inherited farms show kept things outliving living intent.',
            explanation: 'Clay urns survive forgotten names and inherited farms outlast useful ownership.',
            strength: 0.8,
            wrongIf: 'This fails if Browne praised marble over buried clay.',
            leftQuote: 'clay urns outlast every marble mausoleum',
            rightQuote: 'young men encumbered by inherited farms',
          });
        };
        const [rA, rB] = await Promise.all([
          lookForDiscovery(regDir, { between: ['t-urns-1:1', 't-walden-1:1'], date: regDate, runner: dupRunner }),
          lookForDiscovery(regDir, { between: ['t-urns-1:1', 't-walden-1:1'], date: regDate, runner: dupRunner }),
        ]);
        const foundCount = [rA, rB].filter((x) => x.status === 'found').length;
        assert.equal(foundCount, 1, `Expected exactly 1 discovery from concurrent double-click, got ${foundCount}`);
        const dPairId = (rA.discovery || rB.discovery).id;

        // Contesting dPairId then asking `between` the same two passages MUST NOT repeat it!
        await applyDiscoveryVerdict(regDir, dPairId, { verdict: 'contested', reason: 'OLD REASON withdrawn', date: regDate });
        const repRes = await lookForDiscovery(regDir, {
          between: ['t-urns-1:1', 't-walden-1:1'],
          date: regDate,
          runner: dupRunner,
        });
        assert.equal(repRes.status, 'none');
        assert.equal(repRes.alreadyContested, true);

        // Undo contest -> silent dismiss MUST NOT carry "OLD REASON withdrawn" into tasteDigest!
        await applyDiscoveryVerdict(regDir, dPairId, { verdict: 'new', date: regDate });
        await applyDiscoveryVerdict(regDir, dPairId, { verdict: 'dismissed', reason: '', date: regDate });
        const profAfterWithdraw = await buildLearningProfile(regDir, { archive: await loadArchive(regDir) });
        assert.ok(!profAfterWithdraw.tasteDigest.includes('OLD REASON withdrawn'), 'Withdrawn contest reason leaked into silent dismissal tasteDigest!');

        // Asking `between` on an already-dismissed pair MUST refuse before calling the agent or spending a slot!
        const usageBeforeDismissed = (await getDiscoverySettings(regDir, { date: regDate })).usedToday;
        let dismissedCalled = false;
        const dismissedBetween = await lookForDiscovery(regDir, {
          between: ['t-urns-1:1', 't-walden-1:1'],
          date: regDate,
          runner: async () => { dismissedCalled = true; return '{"connect":false}'; },
        });
        assert.equal(dismissedBetween.status, 'none');
        assert.equal(dismissedBetween.alreadyDismissed, true);
        assert.equal(dismissedBetween.existingDiscoveryId, dPairId);
        assert.equal(dismissedCalled, false, 'Asking between on dismissed pair called the agent');
        assert.equal((await getDiscoverySettings(regDir, { date: regDate })).usedToday, usageBeforeDismissed);

        // Damaged discovery file (nodes: [null]) must NOT crash listDiscoveries!
        await fs.writeFile(path.join(regDir, 'discoveries', 'd-998.json'), JSON.stringify({ id: 'd-998', title: 'Bad', nodes: [null] }), 'utf8');
        invalidateDiscoveryCache(regDir);
        const listedSafe = await listDiscoveries(regDir);
        assert.ok(listedSafe.items.length >= 2 && !listedSafe.items.some((x) => x.id === 'd-998'));

        // Mid-flight abort AFTER dispatch MUST keep the usage slot consumed (ceiling: 1 blocks 2nd call!)
        const abortDate = '2026-12-25';
        await updateDiscoverySettings(regDir, { mode: 'ask', ceiling: 1 }, { date: abortDate });
        await assert.rejects(
          () => lookForDiscovery(regDir, {
            between: ['t-urns-1:2', 't-walden-1:2'],
            date: abortDate,
            runner: async () => {
              const e = new Error('Mid-flight abort');
              e.aborted = true;
              throw e;
            },
          }),
          /Mid-flight abort/
        );
        const stAfterAbort = await getDiscoverySettings(regDir, { date: abortDate });
        assert.equal(stAfterAbort.usedToday, 1, 'Mid-flight abort after dispatch must NOT refund daily ceiling slot!');
        const secondAttempt = await lookForDiscovery(regDir, {
          between: ['t-urns-1:2', 't-walden-1:2'],
          date: abortDate,
          runner: async () => '{"connect": false}',
        });
        assert.equal(secondAttempt.ceilingReached, true);

        // Garbled/malformed reply in open search must NOT permanently record pair in judged.jsonl,
        // and a throwing pair must move on to another pair rather than repeating #1 forever.
        const glitchDate = '2026-12-26';
        await updateDiscoverySettings(regDir, { mode: 'ask', ceiling: 10 }, { date: glitchDate });
        const triedOnThrow = [];
        await assert.rejects(() => lookForDiscovery(regDir, {
          date: glitchDate,
          maxAttempts: 1,
          runner: async ({ candidate }) => { triedOnThrow.push(candidate.key); throw new Error('Overloaded'); },
        }), /Overloaded/);
        await lookForDiscovery(regDir, {
          date: glitchDate,
          maxAttempts: 1,
          runner: async ({ candidate }) => { triedOnThrow.push(candidate.key); return 'Sorry, overloaded'; },
        });
        assert.equal(triedOnThrow.length, 2, 'Expected both throwing and malformed attempts to run');
        assert.notEqual(triedOnThrow[0], triedOnThrow[1], 'Throwing pair stayed at #1 instead of cooling down');
        const judgedAfterGlitch = await readJudgedLog(regDir);
        assert.ok(
          !judgedAfterGlitch.some((r) => r.pairKey === triedOnThrow[1]),
          'Malformed reply must not permanently ban a pair in judged.jsonl'
        );

        // Throwing onLooking (e.g. closed SSE stream) must NOT consume a daily usage slot!
        const slotDate = '2026-12-27';
        await updateDiscoverySettings(regDir, { mode: 'ask', ceiling: 5 }, { date: slotDate });
        await assert.rejects(
          () => lookForDiscovery(regDir, {
            between: ['t-urns-1:2', 't-walden-1:2'],
            date: slotDate,
            onLooking: () => { throw new Error('Stream closed'); },
            runner: async () => '{"connect": false}',
          }),
          /Stream closed/
        );
        assert.equal(
          (await getDiscoverySettings(regDir, { date: slotDate })).usedToday,
          0,
          'Throwing onLooking leaked a daily usage slot'
        );

        // mode: 'off' MUST also cover contest answers (0 agent calls, 0 usage slots)!
        await updateDiscoverySettings(regDir, { mode: 'off', ceiling: 5 }, { date: slotDate });
        let contestWhenOffCalled = false;
        const offContest = await applyDiscoveryVerdict(regDir, dPairId, {
          verdict: 'contested',
          reason: 'Objection while mode is off.',
          answer: true,
          date: slotDate,
          runner: async () => { contestWhenOffCalled = true; return '{"stance":"defend","text":"nope"}'; },
        });
        assert.equal(contestWhenOffCalled, false, 'mode: off still called agent for contest answer');
        assert.equal(offContest.answerResult?.modeOff, true);
        assert.equal((await getDiscoverySettings(regDir, { date: slotDate })).usedToday, 0);
      } finally {
        await fs.rm(regDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 7b. Regression tests for note-ID reuse privacy leak (book AND chapter exclusions, taste AND contest prompts,
    //     legacy discoveries without sourceWorks/sourceRefs, and zero slot consumption when note is gone)
    await check('deleting and reusing a note ID never leaks private book or chapter via taste or contest prompts and uses zero slots', async () => {
      const opt = { date: '2026-12-28' };
      for (const privRef of ['w-urns', 't-urns-1']) {
        const reuseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-reuse74-'));
        try {
          await ensureArchiveLayout(reuseDir);
          await writeBook(reuseDir, {
            id: 'w-urns',
            title: 'Urns',
            author: 'Browne',
            year: 1658,
            blocks: ['In vain we hope to be known by open conservatories when clay urns outlast every marble mausoleum.'],
          });
          await writeBook(reuseDir, {
            id: 'w-walden',
            title: 'Walden',
            author: 'Thoreau',
            year: 1854,
            blocks: [
              'I see young men encumbered by inherited farms, houses, barns, cattle, and farming tools.',
              'The artisan builds machinery only to find the tool rules every waking hour of his life.',
            ],
          });
          await updateDiscoverySettings(reuseDir, { mode: 'ask', ceiling: 10 }, opt);

          const oldNote = (await createAnnotation(reuseDir, {
            textId: 't-urns-1',
            block: 1,
            start: 0,
            end: 7,
            quote: 'In vain',
            kind: 'note',
            note: 'My father kept his ashes in the hall and I have never once dusted them.',
          })).annotation.id;

          const created = await lookForDiscovery(reuseDir, {
            ...opt,
            between: [oldNote, 't-walden-1:1'],
            runner: async () => JSON.stringify({
              connect: true,
              title: 'Ashes nobody dusts',
              kind: 'argument',
              thesis: 'You have never dusted your father’s ashes, and Thoreau says inherited things burden their heirs.',
              explanation: 'Your note keeps an inheritance untouched while Thoreau calls inheritance an encumbrance.',
              strength: 0.8,
              wrongIf: 'This fails if the ashes were never a burden.',
              leftQuote: 'I have never once dusted them',
              rightQuote: 'young men encumbered by inherited farms',
            }),
          });
          assert.equal(created.status, 'found');
          const discId = created.discovery.id;
          assert.ok(created.discovery.sourceWorks.includes('w-urns'));
          assert.ok(created.discovery.sourceRefs.includes('t-urns-1'));

          await applyDiscoveryVerdict(reuseDir, discId, { verdict: 'kept', ...opt });
          await setExclusion(reuseDir, privRef, true);
          await deleteAnnotation(reuseDir, oldNote);

          // A new note on a PUBLIC book has the removed one's id, as happened before ids were given once only.
          const freshNote = (await createAnnotation(reuseDir, {
            textId: 't-walden-1',
            block: 1,
            start: 0,
            end: 11,
            quote: 'I see young',
            kind: 'note',
            note: 'Farms and fences.',
          })).annotation.id;
          const notesPath = path.join(reuseDir, 'notes', 'w-walden.jsonl');
          const notesRaw = await fs.readFile(notesPath, 'utf8');
          assert.ok(notesRaw.includes(`"${freshNote}"`));
          await fs.writeFile(notesPath, notesRaw.replace(`"${freshNote}"`, `"${oldNote}"`));
          const newNote = oldNote;

          // 1) Taste prompt must NOT contain the old discovery's title or claim!
          let tastePrompt = '';
          await lookForDiscovery(reuseDir, {
            ...opt,
            between: ['t-walden-1:1', 't-walden-1:2'],
            runner: async ({ prompt }) => { tastePrompt = prompt; return '{"connect":false,"reason":"no"}'; },
          });
          assert.ok(!tastePrompt.includes('father’s ashes') && !tastePrompt.includes('Ashes nobody dusts'), `Taste prompt leaked for private ${privRef}`);

          // 2) Contest answer must NOT invoke the agent OR spend a usage slot!
          const usedBeforeContest = (await getDiscoverySettings(reuseDir, opt)).usedToday;
          let contestCalled = false;
          const contestRes = await applyDiscoveryVerdict(reuseDir, discId, {
            verdict: 'contested',
            reason: 'That is not true.',
            answer: true,
            ...opt,
            runner: async () => { contestCalled = true; return '{"stance":"defend","text":"The passages say so."}'; },
          });
          assert.equal(contestCalled, false, `Contest-answer prompt leaked for private ${privRef}`);
          assert.equal(contestRes.answerResult?.blocked, true);
          assert.equal((await getDiscoverySettings(reuseDir, opt)).usedToday, usedBeforeContest, 'Blocked contest answer spent a daily slot');

          // 3) Even when privacy exclusion is cleared AND legacy discovery lacks sourceWorks/sourceRefs,
          //    reused/deleted note quote mismatch refuses contest answer with 0 calls and 0 slots spent!
          await setExclusion(reuseDir, privRef, false);
          const legacyDisc = await saveDiscovery(reuseDir, {
            date: opt.date,
            agent: 'claude',
            title: 'Legacy Ashes Claim',
            kind: 'argument',
            thesis: 'You kept father’s ashes untouched while Thoreau warns against inherited farms.',
            explanation: 'Grounded in two passages.',
            strength: 0.8,
            status: 'contested',
            wrongIf: 'Fails if ashes were not kept.',
            response: { date: opt.date, verdict: 'contested', text: 'Not connected.' },
            nodes: [
              { ref: oldNote, start: 41, end: 70, quote: 'I have never once dusted them', role: 'Note' },
              { ref: 't-walden-1:1', start: 6, end: 47, quote: 'young men encumbered by inherited farms', role: 'Book' },
            ],
          });
          const usedBeforeLegacy = (await getDiscoverySettings(reuseDir, opt)).usedToday;
          let legacyCalled = false;
          const legacyAns = await respondToContestedDiscovery(reuseDir, legacyDisc.id, {
            ...opt,
            runner: async () => { legacyCalled = true; return '{"stance":"defend","text":"yes"}'; },
          });
          assert.equal(legacyCalled, false, 'Reused note ID bypassed quote check on legacy discovery');
          assert.equal(legacyAns.ok, false);
          assert.equal((await getDiscoverySettings(reuseDir, opt)).usedToday, usedBeforeLegacy, 'Missing/reused note contest answer spent a daily slot');
        } finally {
          await fs.rm(reuseDir, { recursive: true, force: true }).catch(() => {});
        }
      }
    });

    // 8. Starter-book fixture discoveries have valid verbatim quotes and offsets against dev-archive
    await check('starter-book fixture discoveries verify verbatim against the ten starter books', async () => {
      const testDir = path.dirname(fileURLToPath(import.meta.url));
      const devArchiveDir = path.resolve(testDir, '..', 'dev-archive');
      const fixturePath = path.join(testDir, 'fixtures', 'discoveries-starter.json');
      const fixtures = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
      assert.ok(Array.isArray(fixtures) && fixtures.length >= 10, 'Expected starter fixture discoveries');
      const devArchive = await loadArchive(devArchiveDir);
      for (const d of fixtures) {
        assert.ok(typeof d.id === 'string' && d.title && d.thesis && d.wrongIf);
        assert.ok(Array.isArray(d.nodes) && d.nodes.length >= 2);
        for (const n of d.nodes) {
          const resolved = resolveArchiveRefText(devArchive, n.ref);
          assert.ok(resolved, `Fixture ${d.id} ref ${n.ref} did not resolve in dev-archive`);
          assert.equal(
            resolved.text.slice(n.start, n.end),
            n.quote,
            `Fixture ${d.id} quote mismatch at ${n.start}..${n.end} on ${n.ref}`
          );
        }
      }
    });
    // 9. Gaps cleanup: mode Off aborts in-flight contest answers, trashed contested discoveries stay blocked on between,
    //    and Linux unknown battery status fails closed
    await check('mode Off aborts in-flight contest answers, trashed contested pairs stay blocked, and Linux unknown battery fails closed', async () => {
      const gapDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-gaps-cleanup-'));
      const fakeSysfs = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-linux-power-'));
      try {
        await ensureArchiveLayout(gapDir);
        await writeBook(gapDir, {
          id: 'w-urns',
          title: 'Urn Burial',
          author: 'Thomas Browne',
          year: 1658,
          blocks: [
            'In vain we hope to be known by open monuments, for buried clay urns outlast every marble mausoleum.',
          ],
        });
        await writeBook(gapDir, {
          id: 'w-walden',
          title: 'Walden',
          author: 'Henry David Thoreau',
          year: 1854,
          blocks: [
            'I see young men encumbered by inherited farms and barns that outlive the purpose for which they were kept.',
          ],
        });
        const gapDate = '2026-12-27';
        await updateDiscoverySettings(gapDir, { mode: 'ask', ceiling: 5 }, { date: gapDate });

        // 1) Create and contest a discovery
        const created = await lookForDiscovery(gapDir, {
          between: ['t-urns-1:1', 't-walden-1:1'],
          date: gapDate,
          runner: async () => JSON.stringify({
            connect: true,
            title: 'Urns And Inherited Farms',
            kind: 'argument',
            thesis: 'Buried urns and inherited farms both outlast why they were kept.',
            explanation: 'Browne notes clay urns survive tombs and Thoreau notes farms burden heirs.',
            strength: 0.84,
            wrongIf: 'This fails if Browne praised marble over buried clay.',
            leftQuote: 'clay urns outlast every marble mausoleum',
            rightQuote: 'young men encumbered by inherited farms',
          }),
        });
        assert.equal(created.status, 'found');
        const discId = created.discovery.id;
        await applyDiscoveryVerdict(gapDir, discId, {
          verdict: 'contested',
          reason: 'Are these really the same argument?',
          date: gapDate,
        });

        // 2) Switching mode to 'off' while respondToContestedDiscovery is in flight aborts it immediately!
        let signalAborted = false;
        let markRunnerStarted;
        const runnerStarted = new Promise((resolve) => { markRunnerStarted = resolve; });
        const inFlightAns = respondToContestedDiscovery(gapDir, discId, {
          date: gapDate,
          runner: async ({ signal }) => new Promise((resolve, reject) => {
            markRunnerStarted();
            signal.addEventListener('abort', () => {
              signalAborted = true;
              const err = new Error('Cancelled');
              err.aborted = true;
              reject(err);
            }, { once: true });
          }),
        });
        await runnerStarted;
        await updateDiscoverySettings(gapDir, { mode: 'off' }, { date: gapDate });
        const abortedRes = await inFlightAns;
        assert.equal(signalAborted, true, 'Switching mode to off must abort in-flight contest answer signal');
        assert.equal(abortedRes.modeOff, true);
        assert.equal(abortedRes.aborted, true);
        assert.equal((await getDiscovery(gapDir, discId)).answers.length, 0, 'Aborted contest answer must not be saved');

        // 2b) Switching mode to 'off' immediately while respondToContestedDiscovery is still preparing
        //     must stop BEFORE invoking the runner and spend 0 daily ceiling slots!
        await updateDiscoverySettings(gapDir, { mode: 'ask', ceiling: 5 }, { date: gapDate });
        const usedBeforePrepOff = (await getDiscoverySettings(gapDir, { date: gapDate })).usedToday;
        let prepOffRunnerCalled = false;
        const prepAnsPromise = respondToContestedDiscovery(gapDir, discId, {
          date: gapDate,
          runner: async () => {
            prepOffRunnerCalled = true;
            return '{"stance":"defend","text":"Should not run."}';
          },
        });
        await updateDiscoverySettings(gapDir, { mode: 'off' }, { date: gapDate });
        const prepOffRes = await prepAnsPromise;
        assert.equal(prepOffRes.modeOff, true, 'Immediate mode Off during preparation must return modeOff: true');
        assert.equal(prepOffRunnerCalled, false, 'Immediate mode Off during preparation must NOT dispatch agent call');
        assert.equal((await getDiscoverySettings(gapDir, { date: gapDate })).usedToday, usedBeforePrepOff, 'Aborted pre-dispatch contest answer must refund slot');

        // 3) Trashing a contested discovery must STILL block recreating it via `between` with 0 agent calls!
        await updateDiscoverySettings(gapDir, { mode: 'ask', ceiling: 5 }, { date: gapDate });
        await trashDiscovery(gapDir, discId);
        let calledAfterTrash = false;
        const usedBeforeTrashed = (await getDiscoverySettings(gapDir, { date: gapDate })).usedToday;
        const afterTrashRes = await lookForDiscovery(gapDir, {
          between: ['t-urns-1:1', 't-walden-1:1'],
          date: gapDate,
          runner: async () => { calledAfterTrash = true; return '{"connect":false}'; },
        });
        assert.equal(afterTrashRes.status, 'none');
        assert.equal(afterTrashRes.alreadyContested, true, 'Trashed contested discovery must not be recreated via between');
        assert.equal(calledAfterTrash, false);
        assert.equal((await getDiscoverySettings(gapDir, { date: gapDate })).usedToday, usedBeforeTrashed);

        // 4) Linux sysfs power detection: battery with Unknown status and no online mains fails closed!
        await fs.mkdir(path.join(fakeSysfs, 'BAT0'), { recursive: true });
        await fs.writeFile(path.join(fakeSysfs, 'BAT0', 'type'), 'Battery\n', 'utf8');
        await fs.writeFile(path.join(fakeSysfs, 'BAT0', 'status'), 'Unknown\n', 'utf8');
        const unknownBatt = await detectLinuxPowerFromDir(fakeSysfs);
        assert.equal(unknownBatt.onBattery, true, 'Linux battery with Unknown status must fail closed to onBattery: true');
        assert.equal(unknownBatt.source, 'unknown');

        await fs.writeFile(path.join(fakeSysfs, 'BAT0', 'status'), 'Charging\n', 'utf8');
        const chargingBatt = await detectLinuxPowerFromDir(fakeSysfs);
        assert.equal(chargingBatt.onBattery, false);
        assert.equal(chargingBatt.source, 'ac');

        // 5) If writing privacy/outbound.jsonl fails before invoking the agent, the daily usage slot is refunded!
        const outFailDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-outfail-'));
        try {
          await ensureArchiveLayout(outFailDir);
          await writeBook(outFailDir, {
            id: 'w-a',
            title: 'Book A',
            author: 'Author A',
            year: 1850,
            blocks: ['Buried clay urns outlast every marble mausoleum built for forgotten princes.'],
          });
          await writeBook(outFailDir, {
            id: 'w-b',
            title: 'Book B',
            author: 'Author B',
            year: 1855,
            blocks: ['Inherited farms and barns outlive the living purpose for which they were built.'],
          });
          await updateDiscoverySettings(outFailDir, { mode: 'ask', ceiling: 2 }, { date: gapDate });
          // Replace privacy/outbound.jsonl with a directory so append fails deterministically
          await fs.mkdir(path.join(outFailDir, 'privacy', 'outbound.jsonl'), { recursive: true });
          await assert.rejects(
            () => lookForDiscovery(outFailDir, {
              between: ['t-a-1:1', 't-b-1:1'],
              date: gapDate,
              runner: async () => '{"connect":false}',
            })
          );
          assert.equal((await getDiscoverySettings(outFailDir, { date: gapDate })).usedToday, 0, 'Failed outbound log write must refund daily usage slot');
        } finally {
          await fs.rm(outFailDir, { recursive: true, force: true }).catch(() => {});
        }
      } finally {
        await fs.rm(gapDir, { recursive: true, force: true }).catch(() => {});
        await fs.rm(fakeSysfs, { recursive: true, force: true }).catch(() => {});
      }
    });

    // 10. Allowed chapter in excluded book contesting and trashed dismissed `between` guard (#33)
    await check('explicitly allowed chapter in excluded book can be contested and trashed dismissed pair is not recreated via between', async () => {
      const fixDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-conn-fix-'));
      try {
        await ensureArchiveLayout(fixDir);
        const date = '2026-12-22';
        await writeBook(fixDir, {
          id: 'w-priv',
          title: 'Private Volume',
          author: 'E. Mercer',
          year: 1872,
          blocks: ['Buried clay urns outlast every marble mausoleum built for forgotten princes.'],
        });
        await fs.writeFile(
          path.join(fixDir, 'books', 'w-priv', 'text', '002.json'),
          JSON.stringify({
            id: 't-priv-2',
            workId: 'w-priv',
            title: 'Chapter 2',
            blocks: [{ id: 't-priv-2:1', n: 1, text: 'Secret chapter words that must stay blocked.' }],
          }),
          'utf8'
        );
        const privMeta = JSON.parse(await fs.readFile(path.join(fixDir, 'books', 'w-priv', 'meta.json'), 'utf8'));
        privMeta.anchorTexts = ['t-priv-1', 't-priv-2'];
        await atomicWriteJson(path.join(fixDir, 'books', 'w-priv', 'meta.json'), privMeta);

        await writeBook(fixDir, {
          id: 'w-pub',
          title: 'Public Volume',
          author: 'H. Vance',
          year: 1884,
          blocks: ['Inherited farms and barns outlive the living purpose for which they were built.'],
        });

        await updateDiscoverySettings(fixDir, { mode: 'ask', ceiling: 5 }, { date });
        const fixArchive = await loadArchive(fixDir);

        // Exclude w-priv, explicitly allow chapter t-priv-1 (leaving t-priv-2 excluded)
        await setExclusion(fixDir, 'w-priv', true, { label: 'Private Volume' });
        await setAllowance(fixDir, 't-priv-1', true, { label: 'Private Volume Ch 1' });

        // Look + contest on allowed chapter t-priv-1
        const found = await lookForDiscovery(fixDir, {
          between: ['t-priv-1:1', 't-pub-1:1'],
          date,
          archive: fixArchive,
          runner: async ({ candidate }) => {
            const leftIsPriv = candidate.left.text.includes('clay urns');
            return JSON.stringify({
              connect: true,
              title: 'Urns and Inherited Barns',
              kind: 'argument',
              thesis: 'Both passages trace how physical relics outlive their original purpose.',
              explanation: 'Each stresses endurance beyond living memory.',
              strength: 0.82,
              wrongIf: 'One refers only to temporary tools.',
              leftQuote: leftIsPriv
                ? 'Buried clay urns outlast every marble mausoleum'
                : 'Inherited farms and barns outlive the living purpose',
              rightQuote: leftIsPriv
                ? 'Inherited farms and barns outlive the living purpose'
                : 'Buried clay urns outlast every marble mausoleum',
            });
          },
        });
        assert.equal(found.status, 'found');
        const discId = found.discovery.id;

        const contested = await applyDiscoveryVerdict(fixDir, discId, {
          verdict: 'contested',
          reason: 'One is civic pride, the other is agricultural inheritance.',
          answer: true,
          archive: fixArchive,
          date,
          runner: async () => JSON.stringify({
            stance: 'concede',
            text: 'Fair point: the scope narrows to inherited structures outliving intention.',
          }),
        });
        assert.equal(contested.answerResult.blocked, false, 'Allowed chapter in excluded book must not be blocked on contest');
        assert.equal(contested.discovery.answers.length, 1);

        // Excluded chapter t-priv-2 of the same book stays blocked on contest
        const blockedDisc = await saveDiscovery(fixDir, {
          date,
          agent: 'claude',
          title: 'Secret Chapter Link',
          kind: 'echo',
          thesis: 'Links excluded chapter 2.',
          explanation: 'Test.',
          strength: 0.7,
          status: 'contested',
          wrongIf: 'Test.',
          response: { verdict: 'contested', text: 'Check this.' },
          sourceWorks: ['w-priv', 'w-pub'],
          sourceRefs: ['t-priv-2', 't-pub-1'],
          nodes: [
            { ref: 't-priv-2:1', start: 0, end: 30, quote: 'Secret chapter words that must', role: 'A' },
            { ref: 't-pub-1:1', start: 0, end: 30, quote: 'Inherited farms and barns outl', role: 'B' },
          ],
          pairKey: 't-priv-2:1@1\0t-pub-1:1@1',
        });
        const blockedAns = await respondToContestedDiscovery(fixDir, blockedDisc.id, {
          archive: fixArchive,
          date,
          runner: async () => { throw new Error('Should not run on excluded chapter'); },
        });
        assert.equal(blockedAns.blocked, true, 'Non-allowed chapter in excluded book must remain blocked');

        // Dismiss + trash discId -> explicit between lookup must NOT recreate it
        await applyDiscoveryVerdict(fixDir, discId, { verdict: 'dismissed', archive: fixArchive, date });
        await trashDiscovery(fixDir, discId);
        let calledAfterDismiss = false;
        const retryBetween = await lookForDiscovery(fixDir, {
          between: ['t-priv-1:1', 't-pub-1:1'],
          date,
          archive: fixArchive,
          runner: async () => { calledAfterDismiss = true; return '{"connect":false}'; },
        });
        assert.equal(retryBetween.status, 'none');
        assert.equal(retryBetween.alreadyDismissed, true, 'Trashed dismissed discovery must not be recreated via between');
        assert.equal(calledAfterDismiss, false);
      } finally {
        await fs.rm(fixDir, { recursive: true, force: true }).catch(() => {});
      }
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpScale, { recursive: true, force: true }).catch(() => {});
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
