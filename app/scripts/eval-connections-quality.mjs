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
  // Matches buildJudgePrompt's exact stylistic bar, anti-filler rules, model example, passage window (2400 chars),
  // and JSON schema so random controls are dressed to the exact same literary standard as real discoveries.
  const nonce = crypto.randomBytes(6).toString('hex');
  return [
    'You are writing a proposed connection between two passages from different public-domain books, dressed in the exact same literary style, precision, and format as a genuine discovery.',
    '',
    'Rules:',
    '- Rely ONLY on the two passages below. Never invent facts not in the text.',
    '- State the sharpest, most specific conceptual or textual link you can genuinely defend from the text itself.',
    '- NEVER use vague filler ("both passages explore", "both deal with", "both reflect on", "similar themes", "highlights the importance of", "reminds us that"). State a concrete claim directly.',
    '- Good example of tone and specificity: "Browne\'s urns and Thoreau\'s furniture both argue that what we keep outlives why we kept it."',
    '- Quotes must be copied CHARACTER-FOR-CHARACTER verbatim from the passage (4 to 40 words each).',
    '- State one concrete falsifiable sentence in "wrongIf" saying what would make the claim false.',
    '',
    `Passage A (${leftSrc.workTitle} by ${leftSrc.author}) [ref: ${cand.left.ref}]:`,
    `<PASSAGE_A_${nonce}>`,
    clipForPacket(leftSrc.text, cand.left.start, cand.left.end, 2400),
    `</PASSAGE_A_${nonce}>`,
    '',
    `Passage B (${rightSrc.workTitle} by ${rightSrc.author}) [ref: ${cand.right.ref}]:`,
    `<PASSAGE_B_${nonce}>`,
    clipForPacket(rightSrc.text, cand.right.start, cand.right.end, 2400),
    `</PASSAGE_B_${nonce}>`,
    '',
    'Reply with ONE JSON object and nothing else:',
    '{',
    '  "connect": true,',
    '  "title": "At most 6 words, concrete and plain",',
    '  "kind": "echo|argument|tension|allusion|question-answer",',
    '  "thesis": "1 or 2 plain sentences, at most 40 words, stating the claim itself (no \'both passages explore\').",',
    '  "explanation": "2 to 4 concise plain sentences grounded specifically in both passages.",',
    '  "strength": 0.78,',
    '  "wrongIf": "One plain sentence stating specifically what would make this claim false.",',
    '  "leftQuote": "Exact 4-to-40 word verbatim substring copied character-for-character from Passage A",',
    '  "leftRole": "Short phrase naming Passage A\'s part in the claim",',
    '  "rightQuote": "Exact 4-to-40 word verbatim substring copied character-for-character from Passage B",',
    '  "rightRole": "Short phrase naming Passage B\'s part in the claim"',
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
  const errors = entries.filter((e) => e.error);
  const evaluated = entries.filter((e) => !e.error);
  const accepted = evaluated.filter((e) => e.accepted);
  const refused = evaluated.filter((e) => !e.accepted && !e.malformed);
  const malformed = evaluated.filter((e) => e.malformed);
  const bySignal = {};
  for (const e of evaluated) {
    const s = e.candidate.signal || 'unknown';
    if (!bySignal[s]) bySignal[s] = { tried: 0, accepted: 0, refused: 0 };
    bySignal[s].tried += 1;
    if (e.accepted) bySignal[s].accepted += 1;
    else bySignal[s].refused += 1;
  }
  const denom = evaluated.length;
  return {
    label,
    total,
    evaluated: denom,
    accepted: accepted.length,
    refused: refused.length,
    malformed: malformed.length,
    errors: errors.length,
    acceptanceRate: denom ? Math.round((accepted.length / denom) * 1000) / 10 : 0,
    noiseRate: denom ? Math.round(((denom - accepted.length) / denom) * 1000) / 10 : 0,
    bySignal,
  };
}

function logFact(n) {
  let s = 0;
  for (let i = 2; i <= n; i++) s += Math.log(i);
  return s;
}

function hypergeomP(a, b, c, d) {
  const n = a + b + c + d;
  return Math.exp(
    logFact(a + b) + logFact(c + d) + logFact(a + c) + logFact(b + d)
    - logFact(n) - logFact(a) - logFact(b) - logFact(c) - logFact(d)
  );
}

/**
 * Exact two-sided Fisher test for 2x2 contingency table [[a, b], [c, d]].
 */
function fisherExactTwoSided(a, b, c, d) {
  const r1 = a + b;
  const r2 = c + d;
  const c1 = a + c;
  const n = r1 + r2;
  const pObs = hypergeomP(a, b, c, d);
  const lo = Math.max(0, c1 - r2);
  const hi = Math.min(r1, c1);
  let p = 0;
  for (let x = lo; x <= hi; x++) {
    const px = hypergeomP(x, r1 - x, c1 - x, r2 - (c1 - x));
    if (px <= pObs * (1 + 1e-9)) p += px;
  }
  return Math.min(1, Math.round(p * 10000) / 10000);
}

function dressingStats(discoveries) {
  return {
    count: discoveries.length,
    meanTitleWords: mean(discoveries.map((d) => countWords(d.title))),
    meanThesisWords: mean(discoveries.map((d) => countWords(d.thesis))),
    meanExplanationWords: mean(discoveries.map((d) => countWords(d.explanation))),
    meanWrongIfWords: mean(discoveries.map((d) => countWords(d.wrongIf))),
    meanLeftQuoteWords: mean(discoveries.map((d) => countWords(d.nodes?.[0]?.quote))),
    meanRightQuoteWords: mean(discoveries.map((d) => countWords(d.nodes?.[1]?.quote))),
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
    const count = Math.max(5, Number(args.count || 50));
    const targetReal = Math.max(6, Number(args['target-real'] || 20));
    const maxScan = Math.max(count, Number(args['max-scan'] || Math.max(count, 80)));
    const concurrency = Math.max(1, Math.min(4, Number(args.concurrency || 3)));
    const baselinePath = args.baseline ? path.resolve(String(args.baseline)) : null;
    const reuseReportPaths = args['reuse-report']
      ? String(args['reuse-report']).split(',').map((p) => path.resolve(p.trim())).filter(Boolean)
      : [];

    await fs.mkdir(outDir, { recursive: true });
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-eval-archive-'));
    try {
      const archive = await copyPublicDomainArchive(tmpDir);
      const afterAllRes = await generateCandidates(archive, {
        archiveDir: tmpDir,
        limit: maxScan,
        useCache: false,
        includeLinkedNotes: false,
      });
      const afterAll = afterAllRes.candidates;
      const afterCands = afterAll.slice(0, count);

      let beforeCands = null;
      if (baselinePath) {
        const rawBase = JSON.parse(await fs.readFile(baselinePath, 'utf8'));
        beforeCands = (rawBase.candidates || []).slice(0, count);
      }

      const judgedByPair = new Map();
      for (const rPath of reuseReportPaths) {
        const prev = JSON.parse(await fs.readFile(rPath, 'utf8'));
        for (const e of [...(prev.beforeEntries || []), ...(prev.afterEntries || []), ...(prev.extraAfterEntries || [])]) {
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
      const judgeOne = async ([pairId, cand], totalToJudge) => {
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
        console.log(`  [${done}/${totalToJudge}] ${j.accepted ? 'ACCEPT' : 'REFUSE'} | ${cand.signal} | ${cand.left.workTitle} (${cand.left.ref}) <-> ${cand.right.workTitle} (${cand.right.ref})${j.accepted ? ` => "${j.discovery.title}"` : ''}`);
      };

      await runConcurrent(uniqueList, concurrency, (entry) => judgeOne(entry, uniqueList.length));

      const hydrate = (list) => list.map((cand) => {
        const pairId = canonicalPairKey(cand.left.ref, cand.right.ref);
        const j = judgedByPair.get(pairId);
        return { pairId, candidate: cand, ...j };
      });

      const afterEntries = hydrate(afterCands);
      const afterSummary = summarizeJudgedSet(`after-1-${count}`, afterEntries);
      const afterTop25Summary = count > 25 ? summarizeJudgedSet('after-1-25', afterEntries.slice(0, 25)) : null;
      const afterHeldOutSummary = count > 25 ? summarizeJudgedSet(`after-26-${count}`, afterEntries.slice(25)) : null;

      const beforeEntries = beforeCands ? hydrate(beforeCands) : null;
      const beforeSummary = beforeEntries ? summarizeJudgedSet(`before-1-${count}`, beforeEntries) : null;
      const beforeTop25Summary = beforeEntries && count > 25 ? summarizeJudgedSet('before-1-25', beforeEntries.slice(0, 25)) : null;
      const beforeHeldOutSummary = beforeEntries && count > 25 ? summarizeJudgedSet(`before-26-${count}`, beforeEntries.slice(25)) : null;

      // If we need more accepted discoveries to reach `targetReal` (e.g., 20), judge additional ranked AFTER candidates
      const extraAfterEntries = [];
      let acceptedSoFar = afterEntries.filter((e) => e.accepted && e.discovery);
      if (acceptedSoFar.length < targetReal && afterAll.length > count) {
        const extraCands = afterAll.slice(count);
        console.log(`Need ${targetReal - acceptedSoFar.length} more accepted discoveries to reach ${targetReal}; scanning up to ${extraCands.length} additional ranked candidates...`);
        for (let i = 0; i < extraCands.length && acceptedSoFar.length < targetReal; i += concurrency) {
          const batch = extraCands.slice(i, i + concurrency);
          const toRun = [];
          for (const c of batch) {
            const pid = canonicalPairKey(c.left.ref, c.right.ref);
            if (!judgedByPair.has(pid)) toRun.push([pid, c]);
          }
          if (toRun.length > 0) {
            done = 0;
            await runConcurrent(toRun, concurrency, (entry) => judgeOne(entry, toRun.length));
          }
          for (const c of batch) {
            const h = hydrate([c])[0];
            extraAfterEntries.push(h);
            if (h.accepted && h.discovery) acceptedSoFar.push(h);
          }
        }
      }

      const acceptedDiscoveries = acceptedSoFar
        .map((e, i) => ({ ...e.discovery, id: `d-${String(i + 1).padStart(3, '0')}` }));

      const significance = beforeSummary ? {
        fullFisherP: fisherExactTwoSided(
          afterSummary.accepted, afterSummary.evaluated - afterSummary.accepted,
          beforeSummary.accepted, beforeSummary.evaluated - beforeSummary.accepted
        ),
        heldOutFisherP: (beforeHeldOutSummary && afterHeldOutSummary) ? fisherExactTwoSided(
          afterHeldOutSummary.accepted, afterHeldOutSummary.evaluated - afterHeldOutSummary.accepted,
          beforeHeldOutSummary.accepted, beforeHeldOutSummary.evaluated - beforeHeldOutSummary.accepted
        ) : null,
      } : null;

      // Build equal-sized random dressed public-domain control set for blind two-model rating (20 vs 20)
      const controlTarget = Math.min(targetReal, acceptedDiscoveries.length);
      console.log(`Dressing ${controlTarget} random public-domain control pairs with matched prompt...`);
      const randomControls = await generateRandomDressedPairs(tmpDir, archive, controlTarget, 20261222, concurrency);

      const nPair = Math.min(controlTarget, acceptedDiscoveries.length, randomControls.length);
      const realSet = acceptedDiscoveries.slice(0, nPair);
      const randSet = randomControls.slice(0, nPair);
      const styleParity = {
        real: dressingStats(realSet),
        random: dressingStats(randSet),
      };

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
        count,
        targetReal,
        beforeSummary,
        afterSummary,
        beforeTop25Summary,
        afterTop25Summary,
        beforeHeldOutSummary,
        afterHeldOutSummary,
        significance,
        styleParity,
        beforeEntries,
        afterEntries,
        extraAfterEntries,
      });
      await atomicWriteJson(path.join(outDir, 'real-discoveries.json'), realSet);
      await atomicWriteJson(path.join(outDir, 'random-dressed.json'), randSet);
      await atomicWriteJson(path.join(outDir, 'blind-packet.json'), {
        instructions: 'Rate each item independently on truth (1-5), insight (1-5), overall (1-5), and worthKeeping (boolean), with a concise note.',
        count: blindItems.length,
        items: blindItems,
      });
      await atomicWriteJson(path.join(outDir, 'answer-key.json'), { count: answerKey.length, items: answerKey });

      console.log('\n=== SUMMARY ===');
      if (beforeSummary) console.log('BEFORE (all):     ', JSON.stringify(beforeSummary));
      console.log('AFTER  (all):     ', JSON.stringify(afterSummary));
      if (beforeHeldOutSummary) console.log('BEFORE (held-out):', JSON.stringify(beforeHeldOutSummary));
      if (afterHeldOutSummary) console.log('AFTER  (held-out):', JSON.stringify(afterHeldOutSummary));
      if (significance) console.log('SIGNIFICANCE:     ', JSON.stringify(significance));
      console.log('STYLE PARITY:     ', JSON.stringify(styleParity));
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
