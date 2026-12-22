#!/usr/bin/env node
// Public-domain quality evaluation harness for Alexandria connections (Step 5).
// Never run by `npm test` (lives in app/scripts/ so automated tests stay offline and free).
//
// Modes:
//   node scripts/eval-connections-quality.mjs --preview-candidates [--limit 30]
//   node scripts/eval-connections-quality.mjs --dump-top --out <file.json> [--count 25]
//   node scripts/eval-connections-quality.mjs --eval-top --out <dir> [--count 25] [--concurrency 3] [--baseline <before.json>]
//   node scripts/eval-connections-quality.mjs --score --key <answer-key.json> --ratings <r1.json> [r2.json ...]

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { closeAllArchiveIndexes, ensureArchiveLayout, loadArchive } from '../server/archive.mjs';
import { atomicWriteJson, todayIso } from '../server/fs-atomic.mjs';
import { generateCandidates } from '../server/connections/candidates.mjs';
import {
  extractJsonObjectWithPredicate,
  judgeCandidate,
  runIsolatedAgentPrompt,
  validateJudgementOutput,
} from '../server/connections/judge.mjs';
import { canonicalPairKey, countWords } from '../server/connections/text-utils.mjs';
import { extractArchiveUnits, resolveArchiveRefText } from '../server/connections/units.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dir, '..');
const DEV_ARCHIVE = path.join(APP_DIR, 'dev-archive');

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (key === 'ratings') {
      const vals = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        vals.push(argv[++i]);
      }
      args.ratings = vals;
    } else if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = argv[++i];
    }
  }
  return args;
}

async function copyPublicDomainArchive(tmpDir) {
  await fs.cp(DEV_ARCHIVE, tmpDir, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}.alexandria`),
  });
  await ensureArchiveLayout(tmpDir);
  return loadArchive(tmpDir);
}

async function runConcurrent(items, concurrency, worker) {
  let cursor = 0;
  const n = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx], idx);
      }
    })
  );
}

function clipForPacket(text, start, end, maxChars = 750) {
  const s = String(text || '');
  if (s.length <= maxChars) return s;
  const mid = Number.isInteger(start) && Number.isInteger(end) && end > start
    ? Math.floor((start + end) / 2)
    : 0;
  let lo = Math.max(0, mid - Math.floor(maxChars / 2));
  let hi = Math.min(s.length, lo + maxChars);
  if (hi - lo < maxChars) lo = Math.max(0, hi - maxChars);
  return s.slice(lo, hi);
}

function buildRandomDressingPrompt(cand, leftSrc, rightSrc) {
  const nonce = crypto.randomBytes(6).toString('hex');
  return [
    'Write a plausible literary connection between these two passages from different public-domain books.',
    'Use ONLY the two passages below. Quote exact verbatim 4-to-40 word substrings from each passage.',
    '',
    `Passage A (${leftSrc.workTitle} by ${leftSrc.author}) [ref: ${cand.left.ref}]:`,
    `<A_${nonce}>`,
    clipForPacket(leftSrc.text, cand.left.start, cand.left.end, 1800),
    `</A_${nonce}>`,
    '',
    `Passage B (${rightSrc.workTitle} by ${rightSrc.author}) [ref: ${cand.right.ref}]:`,
    `<B_${nonce}>`,
    clipForPacket(rightSrc.text, cand.right.start, cand.right.end, 1800),
    `</B_${nonce}>`,
    '',
    'Reply with ONE JSON object and nothing else:',
    '{',
    '  "connect": true,',
    '  "title": "At most 6 words, concrete and plain",',
    '  "kind": "echo|argument|tension|allusion",',
    '  "thesis": "1 or 2 plain sentences, at most 40 words, stating a claim (no \'both passages explore\').",',
    '  "explanation": "2 to 4 concise plain sentences grounded in both passages.",',
    '  "strength": 0.72,',
    '  "wrongIf": "One plain sentence stating what would make this claim false.",',
    '  "leftQuote": "Exact 4-to-40 word verbatim substring from Passage A",',
    '  "leftRole": "Short phrase naming Passage A\'s part",',
    '  "rightQuote": "Exact 4-to-40 word verbatim substring from Passage B",',
    '  "rightRole": "Short phrase naming Passage B\'s part"',
    '}',
  ].join('\n');
}

async function generateRandomDressedPairs(tmpDir, archive, targetCount, seed = 20261221, concurrency = 3) {
  const units = extractArchiveUnits(archive).filter((u) => u.provenance === 'book' && u.words >= 28 && u.words <= 320);
  const rng = mulberry32(seed);
  const pickedPairs = [];
  const usedRefs = new Set();
  let guard = 0;

  while (pickedPairs.length < targetCount * 2 && guard < 5000) {
    guard += 1;
    const uA = units[Math.floor(rng() * units.length)];
    const uB = units[Math.floor(rng() * units.length)];
    if (!uA || !uB || uA.workId === uB.workId) continue;
    if (usedRefs.has(uA.ref) || usedRefs.has(uB.ref)) continue;
    usedRefs.add(uA.ref);
    usedRefs.add(uB.ref);
    pickedPairs.push({
      key: canonicalPairKey(uA.ref, uB.ref),
      signal: 'random-control',
      left: { ref: uA.ref, workTitle: uA.workTitle, author: uA.author, start: 0, end: Math.min(180, uA.text.length), quote: uA.text.slice(0, 140) },
      right: { ref: uB.ref, workTitle: uB.workTitle, author: uB.author, start: 0, end: Math.min(180, uB.text.length), quote: uB.text.slice(0, 140) },
    });
  }

  const dressed = [];
  await runConcurrent(pickedPairs, concurrency, async (cand) => {
    if (dressed.length >= targetCount) return;
    const leftSrc = resolveArchiveRefText(archive, cand.left.ref);
    const rightSrc = resolveArchiveRefText(archive, cand.right.ref);
    if (!leftSrc || !rightSrc) return;
    try {
      const prompt = buildRandomDressingPrompt(cand, leftSrc, rightSrc);
      const raw = await runIsolatedAgentPrompt({ agent: 'claude', prompt, archiveDir: tmpDir, timeoutMs: 120_000 });
      const ex = extractJsonObjectWithPredicate(raw, (o) => typeof o.connect === 'boolean');
      if (!ex.ok) return;
      const val = validateJudgementOutput(ex.value, cand, archive, { agent: 'claude', date: todayIso() });
      if (val.accepted && val.discovery && dressed.length < targetCount) {
        dressed.push(val.discovery);
      }
    } catch {
      // Skip transient CLI timeout on a control pair
    }
  });

  return dressed.slice(0, targetCount);
}

function summarizeJudgedSet(label, entries) {
  const total = entries.length;
  const accepted = entries.filter((e) => e.accepted);
  const refused = entries.filter((e) => !e.accepted && !e.malformed && !e.error);
  const malformed = entries.filter((e) => e.malformed);
  const errors = entries.filter((e) => e.error);
  const bySignal = {};
  for (const e of entries) {
    const s = e.candidate.signal || 'unknown';
    if (!bySignal[s]) bySignal[s] = { tried: 0, accepted: 0, refused: 0 };
    bySignal[s].tried += 1;
    if (e.accepted) bySignal[s].accepted += 1;
    else bySignal[s].refused += 1;
  }
  return {
    label,
    total,
    accepted: accepted.length,
    refused: refused.length,
    malformed: malformed.length,
    errors: errors.length,
    acceptanceRate: total ? Math.round((accepted.length / total) * 1000) / 10 : 0,
    noiseRate: total ? Math.round(((total - accepted.length) / total) * 1000) / 10 : 0,
    bySignal,
  };
}

function mannWhitneyAuc(posVals, negVals) {
  if (!posVals.length || !negVals.length) return 0.5;
  let wins = 0;
  for (const p of posVals) {
    for (const n of negVals) {
      if (p > n) wins += 1;
      else if (p === n) wins += 0.5;
    }
  }
  return Math.round((wins / (posVals.length * negVals.length)) * 1000) / 1000;
}

function mean(arr) {
  return arr.length ? Math.round((arr.reduce((s, x) => s + x, 0) / arr.length) * 100) / 100 : 0;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 100) / 100;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args['preview-candidates']) {
    const limit = Math.max(1, Number(args.limit || 30));
    const archive = await loadArchive(DEV_ARCHIVE);
    const res = await generateCandidates(archive, { archiveDir: DEV_ARCHIVE, limit, useCache: false, includeLinkedNotes: false });
    console.log(JSON.stringify(res.stats, null, 2));
    for (let i = 0; i < res.candidates.length; i++) {
      const c = res.candidates[i];
      console.log(`${String(i + 1).padStart(2, '0')}. [${c.signal}] score=${c.score} | ${c.left.workTitle} (${c.left.ref}) <-> ${c.right.workTitle} (${c.right.ref})`);
      console.log(`    why: ${c.whyLocal}`);
      console.log(`    L: ${c.left.quote.replace(/\s+/g, ' ')}`);
      console.log(`    R: ${c.right.quote.replace(/\s+/g, ' ')}`);
    }
    await closeAllArchiveIndexes();
    return;
  }

  if (args['dump-top']) {
    const count = Math.max(1, Number(args.count || 25));
    const outPath = path.resolve(String(args.out || 'candidates-top.json'));
    const archive = await loadArchive(DEV_ARCHIVE);
    const res = await generateCandidates(archive, { archiveDir: DEV_ARCHIVE, limit: count, useCache: false, includeLinkedNotes: false });
    await atomicWriteJson(outPath, { stats: res.stats, candidates: res.candidates });
    console.log(`Wrote ${res.candidates.length} candidates to ${outPath}`);
    await closeAllArchiveIndexes();
    return;
  }

  if (args['eval-top']) {
    const outDir = path.resolve(String(args.out || path.join(os.tmpdir(), 'alex-quality-eval')));
    const count = Math.max(5, Number(args.count || 25));
    const concurrency = Math.max(1, Math.min(4, Number(args.concurrency || 3)));
    const baselinePath = args.baseline ? path.resolve(String(args.baseline)) : null;
    const reuseReportPath = args['reuse-report'] ? path.resolve(String(args['reuse-report'])) : null;

    await fs.mkdir(outDir, { recursive: true });
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-eval-archive-'));
    try {
      const archive = await copyPublicDomainArchive(tmpDir);
      const afterRes = await generateCandidates(archive, { archiveDir: tmpDir, limit: count, useCache: false, includeLinkedNotes: false });
      const afterCands = afterRes.candidates;

      let beforeCands = null;
      if (baselinePath) {
        const rawBase = JSON.parse(await fs.readFile(baselinePath, 'utf8'));
        beforeCands = (rawBase.candidates || []).slice(0, count);
      }

      const judgedByPair = new Map();
      if (reuseReportPath) {
        const prev = JSON.parse(await fs.readFile(reuseReportPath, 'utf8'));
        for (const e of [...(prev.beforeEntries || []), ...(prev.afterEntries || [])]) {
          if (e && e.pairId && !e.error && !judgedByPair.has(e.pairId)) {
            judgedByPair.set(e.pairId, {
              accepted: Boolean(e.accepted && e.discovery),
              malformed: Boolean(e.malformed),
              error: null,
              reason: e.reason || null,
              discovery: e.discovery || null,
            });
          }
        }
      }

      // Deduplicate identical passage pairs across BEFORE and AFTER so shared pairs are judged once
      const uniqueMap = new Map();
      for (const c of [...(beforeCands || []), ...afterCands]) {
        const pairId = canonicalPairKey(c.left.ref, c.right.ref);
        if (!uniqueMap.has(pairId) && !judgedByPair.has(pairId)) uniqueMap.set(pairId, c);
      }
      const uniqueList = [...uniqueMap.entries()];
      console.log(`Judging ${uniqueList.length} new public-domain passage pairs (${judgedByPair.size} reused from cache, concurrency=${concurrency})...`);

      let done = 0;
      await runConcurrent(uniqueList, concurrency, async ([pairId, cand]) => {
        try {
          const r = await judgeCandidate(tmpDir, archive, cand, {
            agent: 'claude',
            date: todayIso(),
            timeoutMs: 120_000,
          });
          judgedByPair.set(pairId, {
            accepted: Boolean(r.accepted && r.discovery),
            malformed: Boolean(r.malformed),
            error: null,
            reason: r.reason || null,
            discovery: r.discovery || null,
          });
        } catch (err) {
          judgedByPair.set(pairId, {
            accepted: false,
            malformed: false,
            error: err?.message || String(err),
            reason: err?.message || String(err),
            discovery: null,
          });
        }
        done += 1;
        const j = judgedByPair.get(pairId);
        console.log(`  [${done}/${uniqueList.length}] ${j.accepted ? 'ACCEPT' : 'REFUSE'} | ${cand.signal} | ${cand.left.workTitle} (${cand.left.ref}) <-> ${cand.right.workTitle} (${cand.right.ref})${j.accepted ? ` => "${j.discovery.title}"` : ''}`);
      });

      const hydrate = (list) => list.map((cand) => {
        const pairId = canonicalPairKey(cand.left.ref, cand.right.ref);
        const j = judgedByPair.get(pairId);
        return { pairId, candidate: cand, ...j };
      });

      const afterEntries = hydrate(afterCands);
      const afterSummary = summarizeJudgedSet('after', afterEntries);
      const beforeEntries = beforeCands ? hydrate(beforeCands) : null;
      const beforeSummary = beforeEntries ? summarizeJudgedSet('before', beforeEntries) : null;

      const acceptedDiscoveries = afterEntries
        .filter((e) => e.accepted && e.discovery)
        .map((e, i) => ({ ...e.discovery, id: `d-${String(i + 1).padStart(3, '0')}` }));

      // Build equal-sized random dressed public-domain control set for blind two-model rating
      const controlTarget = Math.max(6, acceptedDiscoveries.length);
      console.log(`Dressing ${controlTarget} random public-domain control pairs for blind rating...`);
      const randomControls = await generateRandomDressedPairs(tmpDir, archive, controlTarget, 20261221, concurrency);

      const nPair = Math.min(acceptedDiscoveries.length, randomControls.length);
      const realSet = acceptedDiscoveries.slice(0, nPair);
      const randSet = randomControls.slice(0, nPair);

      const combined = [
        ...realSet.map((d) => ({ group: 'real', discovery: d })),
        ...randSet.map((d) => ({ group: 'random', discovery: d })),
      ];
      const rng = mulberry32(99173);
      for (let i = combined.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [combined[i], combined[j]] = [combined[j], combined[i]];
      }

      const blindItems = [];
      const answerKey = [];
      for (let i = 0; i < combined.length; i++) {
        const itemId = `item-${String(i + 1).padStart(2, '0')}`;
        const { group, discovery: d } = combined[i];
        const lSrc = resolveArchiveRefText(archive, d.nodes[0].ref);
        const rSrc = resolveArchiveRefText(archive, d.nodes[1].ref);
        blindItems.push({
          itemId,
          title: d.title,
          kind: d.kind,
          thesis: d.thesis,
          explanation: d.explanation,
          wrongIf: d.wrongIf,
          left: {
            work: lSrc?.workTitle || d.nodes[0].ref,
            author: lSrc?.author || '',
            chapter: lSrc?.chapterTitle || '',
            quote: d.nodes[0].quote,
            context: clipForPacket(lSrc?.text || d.nodes[0].quote, d.nodes[0].start, d.nodes[0].end, 650),
          },
          right: {
            work: rSrc?.workTitle || d.nodes[1].ref,
            author: rSrc?.author || '',
            chapter: rSrc?.chapterTitle || '',
            quote: d.nodes[1].quote,
            context: clipForPacket(rSrc?.text || d.nodes[1].quote, d.nodes[1].start, d.nodes[1].end, 650),
          },
        });
        answerKey.push({
          itemId,
          group,
          signal: d.signal || null,
          title: d.title,
          leftRef: d.nodes[0].ref,
          rightRef: d.nodes[1].ref,
        });
      }

      await atomicWriteJson(path.join(outDir, 'report.json'), {
        generatedAt: new Date().toISOString(),
        beforeSummary,
        afterSummary,
        beforeEntries,
        afterEntries,
      });
      await atomicWriteJson(path.join(outDir, 'real-discoveries.json'), acceptedDiscoveries);
      await atomicWriteJson(path.join(outDir, 'random-dressed.json'), randomControls);
      await atomicWriteJson(path.join(outDir, 'blind-packet.json'), {
        instructions: 'Rate each item independently on truth (1-5), insight (1-5), overall (1-5), and worthKeeping (boolean), with a concise note.',
        count: blindItems.length,
        items: blindItems,
      });
      await atomicWriteJson(path.join(outDir, 'answer-key.json'), { count: answerKey.length, items: answerKey });

      console.log('\n=== SUMMARY ===');
      if (beforeSummary) console.log('BEFORE:', JSON.stringify(beforeSummary));
      console.log('AFTER: ', JSON.stringify(afterSummary));
      console.log(`Blind packet: ${blindItems.length} items (${nPair} real vs ${nPair} random) -> ${outDir}`);
    } finally {
      await closeAllArchiveIndexes();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
    return;
  }

  if (args.score) {
    const keyDoc = JSON.parse(await fs.readFile(path.resolve(String(args.key)), 'utf8'));
    const groupByItem = new Map(keyDoc.items.map((x) => [x.itemId, x.group]));
    for (const rPath of args.ratings || []) {
      const rDoc = JSON.parse(await fs.readFile(path.resolve(rPath), 'utf8'));
      const list = Array.isArray(rDoc) ? rDoc : (rDoc.ratings || rDoc.items || []);
      const real = { truth: [], insight: [], overall: [], keep: 0 };
      const rand = { truth: [], insight: [], overall: [], keep: 0 };
      for (const row of list) {
        const grp = groupByItem.get(row.itemId);
        const bucket = grp === 'real' ? real : grp === 'random' ? rand : null;
        if (!bucket) continue;
        bucket.truth.push(Number(row.truth));
        bucket.insight.push(Number(row.insight));
        bucket.overall.push(Number(row.overall));
        if (row.worthKeeping) bucket.keep += 1;
      }
      console.log(`\n=== ${path.basename(rPath)} ===`);
      for (const metric of ['truth', 'insight', 'overall']) {
        console.log(
          `${metric.padEnd(8)} Real: mean=${mean(real[metric])} med=${median(real[metric])} | Random: mean=${mean(rand[metric])} med=${median(rand[metric])} | AUC=${mannWhitneyAuc(real[metric], rand[metric])}`
        );
      }
      console.log(
        `keep     Real: ${real.keep}/${real.overall.length} (${Math.round((real.keep / Math.max(1, real.overall.length)) * 1000) / 10}%) | Random: ${rand.keep}/${rand.overall.length} (${Math.round((rand.keep / Math.max(1, rand.overall.length)) * 1000) / 10}%)`
      );
    }
    return;
  }

  console.error('Specify --preview-candidates, --dump-top, --eval-top, or --score.');
  process.exit(1);
}

main().catch((err) => {
  console.error(err?.stack || err?.message || err);
  process.exit(1);
});
