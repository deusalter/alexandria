#!/usr/bin/env node
// Evaluation harness for "While you write" (connections 6) on the ten seeded starter books.
// Measures:
//   1. Precision & recall across 12 known-good paragraphs (covering all 10 starter books:
//      agreements, verbatim echoes, zero-shared-word conceptual parallels, and contradictions)
//   2. Silence / false-alarm rate across 12 known-empty paragraphs (7 ordinary everyday/essay/
//      technical paragraphs + 5 hard near-miss decoys sharing surface words like white/snow,
//      sea/ship, island/birds, memory/writing, forest/cabin)
//   3. Offline honesty: verifies offline mode never claims 'contradicts'
//   4. Warm latency per paragraph check
//
// Usage: node app/scripts/eval-while-writing.mjs [--archive <dir>] [--json]

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  closeArchiveIndex,
  releaseArchiveIndex,
  retainArchiveIndex,
} from '../server/archive.mjs';
import { findWhileWriting } from '../server/connections/while-writing.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ARCHIVE = path.resolve(__dir, '..', 'dev-archive');

export const BENCHMARK_PARAGRAPHS = [
  // ---- 12 KNOWN-GOOD PARAGRAPHS (across all 10 seeded books) ----
  {
    id: 'good-01-browne-thoreau-possessions',
    expected: 'hit',
    expectedWorks: [
      'w-religio-medici-hydriotaphia-and-the-letter-to-a-friend',
      'w-walden-and-on-the-duty-of-civil-disobedience',
    ],
    kind: 'conceptual-zero-overlap',
    paragraph:
      'People spend their whole lives accumulating furniture, barns, and heirlooms, only for those encumbered possessions to outlive the vanity that gathered them against oblivion.',
  },
  {
    id: 'good-02-browne-verbatim-opium',
    expected: 'hit',
    expectedWorks: ['w-religio-medici-hydriotaphia-and-the-letter-to-a-friend'],
    expectedRelation: 'earlier',
    kind: 'verbatim-echo',
    paragraph:
      'There is no antidote against the opium of time, which temporally considereth all things and leaves our proudest monuments unnamed.',
  },
  {
    id: 'good-03-melville-whiteness',
    expected: 'hit',
    expectedWorks: ['w-moby-dick'],
    kind: 'thematic-conceptual',
    paragraph:
      'It is the blank whiteness of snow and fog that strikes terror into the mind, a colorless pallor that turns visible beauty into an abyss of dread.',
  },
  {
    id: 'good-04-plato-phaedrus-writing',
    expected: 'hit',
    expectedWorks: ['w-phaedrus'],
    kind: 'lexical-conceptual',
    paragraph:
      'Writing does not cure forgetfulness in the souls of learners; trusting external written characters lulls memory into reliance on outward marks instead of true inward recollection.',
  },
  {
    id: 'good-05-darwin-oceanic-islands',
    expected: 'hit',
    expectedWorks: ['w-on-the-origin-of-species-by-means-of-natural-selection'],
    kind: 'question-topic',
    paragraph:
      'Why do the animals and plants living on remote oceanic islands resemble the species of the nearest mainland continent more closely than islands of identical climate elsewhere?',
  },
  {
    id: 'good-06-thoreau-civil-disobedience',
    expected: 'hit',
    expectedWorks: ['w-walden-and-on-the-duty-of-civil-disobedience'],
    expectedRelation: 'earlier',
    kind: 'verbatim-echo',
    paragraph:
      'Must the citizen ever for a moment resign his conscience to the legislator, when unjust statutes demand obedience against moral duty?',
  },
  {
    id: 'good-07-shelley-frankenstein',
    expected: 'hit',
    expectedWorks: ['w-frankenstein'],
    kind: 'thematic-conceptual',
    paragraph:
      'When a creator abandons the living creature he animated in solitary ambition, wounded longing for sympathy curdles into bitter alienation and vengeance.',
  },
  {
    id: 'good-08-emerson-consistency',
    expected: 'hit',
    expectedWorks: ['w-essays-by-ralph-waldo-emerson'],
    kind: 'echo-agreement',
    paragraph:
      'A foolish consistency is the hobgoblin of little minds, adored by petty statesmen and philosophers who fear contradicting yesterday.',
  },
  {
    id: 'good-09-conrad-ivory-empire',
    expected: 'hit',
    expectedWorks: ['w-heart-of-darkness'],
    kind: 'thematic-conceptual',
    paragraph:
      'Beneath the rhetoric of colonial commerce and civilization, imperial greed for ivory strips away every restraint and exposes a hollow corruption at the station.',
  },
  {
    id: 'good-10-whitman-multitudes',
    expected: 'hit',
    expectedWorks: ['w-leaves-of-grass'],
    kind: 'verbatim-echo',
    paragraph:
      'Do I contradict myself? Very well then I contradict myself, for I am large and contain multitudes across every song of the open road.',
  },
  {
    id: 'good-11-dante-dark-wood',
    expected: 'hit',
    expectedWorks: ['w-divine-comedy-longfellow-s-translation-complete'],
    kind: 'verbatim-echo',
    paragraph:
      'Midway upon the journey of our life I found myself within a forest dark, for the straightforward pathway had been lost.',
  },
  {
    id: 'good-12-thoreau-contradiction-offline-honest',
    expected: 'hit',
    expectedWorks: [
      'w-walden-and-on-the-duty-of-civil-disobedience',
      'w-religio-medici-hydriotaphia-and-the-letter-to-a-friend',
    ],
    forbidAgreesOffline: true,
    kind: 'contradiction-offline-check',
    paragraph:
      'Inherited farms, barns, cattle, and abundant furniture never encumber a person; on the contrary, accumulating superfluous luxuries and costly possessions is not a burden but the surest path to freedom.',
  },

  // ---- 12 KNOWN-EMPTY PARAGRAPHS (7 everyday + 5 hard near-miss decoys) ----
  {
    id: 'empty-01-bakery',
    expected: 'silent',
    kind: 'everyday-fiction',
    paragraph:
      'Every morning the corner bakery opens its wooden shutters before seven, letting the warm smell of rye bread and roasted coffee drift down the brick pavement.',
  },
  {
    id: 'empty-02-software-cache',
    expected: 'silent',
    kind: 'technical',
    paragraph:
      'When the cache expires after thirty minutes, the background worker revalidates the local manifest and writes the updated index atomically to disk.',
  },
  {
    id: 'empty-03-commuter-train',
    expected: 'silent',
    kind: 'everyday-fiction',
    paragraph:
      'She folded the evening newspaper across her lap as the commuter train slowed outside the suburban platform and waited for the rain to ease.',
  },
  {
    id: 'empty-04-kitchen-pasta',
    expected: 'silent',
    kind: 'everyday',
    paragraph:
      'We chopped onions, garlic, and ripe tomatoes in the small tiled kitchen while the pasta water slowly came to a rolling boil on the rear burner.',
  },
  {
    id: 'empty-05-tramway-history',
    expected: 'silent',
    kind: 'unrelated-history',
    paragraph:
      'By 1924 the municipal tramway had extended its double-track route past the western textile mills, cutting twenty minutes off the factory shift commute.',
  },
  {
    id: 'empty-06-november-afternoon',
    expected: 'silent',
    kind: 'mild-essay',
    paragraph:
      'Sometimes a quiet afternoon in November feels longer than an entire week in July, especially when the radiator clicks softly behind the desk.',
  },
  {
    id: 'empty-07-office-budget',
    expected: 'silent',
    kind: 'practical',
    paragraph:
      'Quarterly expenses for postage, stationery, and office shelving rose slightly in October after we replaced the broken filing cabinet near the window.',
  },
  {
    id: 'empty-08-decoy-white-snow',
    expected: 'silent',
    kind: 'hard-decoy',
    paragraph:
      'We painted the upstairs hallway white before winter, then swept light snow off the front porch steps so the mail carrier would not slip.',
  },
  {
    id: 'empty-09-decoy-sea-ship',
    expected: 'silent',
    kind: 'hard-decoy',
    paragraph:
      'The ferry schedule between the north pier and the harbor terminal changes every October when the cargo ships unload grain before dusk.',
  },
  {
    id: 'empty-10-decoy-island-birds',
    expected: 'silent',
    kind: 'hard-decoy',
    paragraph:
      'Tourists rented bicycles near the island ferry dock and stopped beside the salt marsh to photograph migrating shorebirds before catching the afternoon boat.',
  },
  {
    id: 'empty-11-decoy-memory-writing',
    expected: 'silent',
    kind: 'hard-decoy',
    paragraph:
      'Please remember to send the revised meeting agenda by Friday afternoon and keep a short written receipt for the conference travel reimbursement.',
  },
  {
    id: 'empty-12-decoy-forest-cabin',
    expected: 'silent',
    kind: 'hard-decoy',
    paragraph:
      'After repairing the leaky cedar roof on the weekend rental cabin, we stacked split pine firewood along the gravel driveway near the state forest gate.',
  },
];

export async function runWhileWritingEval(archiveDir = DEFAULT_ARCHIVE) {
  const idx = retainArchiveIndex(archiveDir, { watch: true });
  await idx.sync();
  await idx.waitForColdIndex();

  // Warm the lightweight index cache once before measuring
  await findWhileWriting(archiveDir, {
    paragraph: 'Warm up lookup for index metadata cache.',
  });

  const rows = [];
  let goodTotal = 0;
  let goodRight = 0;
  let goodHitAny = 0;
  let emptyTotal = 0;
  let emptyQuiet = 0;
  let falseAlarms = 0;
  let offlineContradictViolations = 0;
  let badAgreesOnContradiction = 0;

  for (const c of BENCHMARK_PARAGRAPHS) {
    const res = await findWhileWriting(archiveDir, { paragraph: c.paragraph, limit: 5 });
    for (const it of res.items) {
      if (it.relation === 'contradicts') offlineContradictViolations++;
    }

    if (c.expected === 'hit') {
      goodTotal++;
      if (!res.silent) goodHitAny++;
      const matchedWork = res.items.some((it) => c.expectedWorks.includes(it.workId));
      const topMatched = res.items.length > 0 && c.expectedWorks.includes(res.items[0].workId);
      const relationOk = !c.expectedRelation || res.items[0]?.relation === c.expectedRelation;
      const contraHonest = !c.forbidAgreesOffline || (res.items[0]?.relation !== 'agrees' && res.items[0]?.relation !== 'contradicts');
      if (c.forbidAgreesOffline && res.items[0]?.relation === 'agrees') badAgreesOnContradiction++;
      const ok = matchedWork && relationOk && contraHonest;
      if (ok) goodRight++;
      rows.push({
        id: c.id,
        expected: c.expected,
        kind: c.kind,
        ok,
        topMatched,
        matchedWork,
        silent: res.silent,
        count: res.items.length,
        tookMs: res.tookMs,
        top: res.items[0] ? {
          workId: res.items[0].workId,
          title: res.items[0].title,
          ref: res.items[0].ref,
          relation: res.items[0].relation,
          score: res.items[0].score,
          quote: res.items[0].quote.slice(0, 110),
        } : null,
      });
    } else {
      emptyTotal++;
      if (res.silent) {
        emptyQuiet++;
      } else {
        falseAlarms++;
      }
      rows.push({
        id: c.id,
        expected: c.expected,
        kind: c.kind,
        ok: res.silent,
        silent: res.silent,
        count: res.items.length,
        tookMs: res.tookMs,
        top: res.items[0] ? {
          workId: res.items[0].workId,
          title: res.items[0].title,
          ref: res.items[0].ref,
          relation: res.items[0].relation,
          score: res.items[0].score,
          quote: res.items[0].quote.slice(0, 110),
        } : null,
      });
    }
  }

  releaseArchiveIndex(archiveDir);
  closeArchiveIndex(archiveDir);

  const times = rows.map((r) => r.tookMs).sort((a, b) => a - b);
  const medianMs = times[Math.floor(times.length / 2)] || 0;
  const maxMs = times[times.length - 1] || 0;

  return {
    summary: {
      goodTotal,
      goodRight,
      goodHitAny,
      goodAccuracyPct: Math.round((goodRight / Math.max(1, goodTotal)) * 1000) / 10,
      emptyTotal,
      emptyQuiet,
      falseAlarms,
      falseAlarmPct: Math.round((falseAlarms / Math.max(1, emptyTotal)) * 1000) / 10,
      offlineContradictViolations,
      badAgreesOnContradiction,
      medianMs,
      maxMs,
    },
    rows,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let archiveDir = DEFAULT_ARCHIVE;
  let asJson = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--archive' && args[i + 1]) archiveDir = path.resolve(args[++i]);
    else if (args[i] === '--json') asJson = true;
  }
  const report = await runWhileWritingEval(archiveDir);
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const s = report.summary;
    console.log(`While you write offline benchmark (${archiveDir})`);
    console.log(`  Known-good:  ${s.goodRight}/${s.goodTotal} right (${s.goodAccuracyPct}%)`);
    console.log(`  Known-empty: ${s.emptyQuiet}/${s.emptyTotal} quiet (${s.falseAlarms} false alarms, ${s.falseAlarmPct}%)`);
    console.log(`  Offline contradicts violations: ${s.offlineContradictViolations}`);
    console.log(`  Warm latency (10 books): median=${s.medianMs}ms max=${s.maxMs}ms\n`);
    for (const r of report.rows) {
      const tag = r.ok ? 'PASS' : 'MISS';
      const detail = r.top
        ? `${r.top.title} [${r.top.ref}] score=${r.top.score} rel=${r.top.relation} "${r.top.quote}"`
        : '(silent)';
      console.log(`  ${tag} ${r.id.padEnd(44)} ${String(r.tookMs).padStart(6)}ms n=${r.count} -> ${detail}`);
    }
  }
}
