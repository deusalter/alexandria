#!/usr/bin/env node
// Verifies 40 ordinary arranging requests across Reader, Studio, Notes, and Graph keep
// rearrangement vocabulary under both "Alexandria chooses" (model: 'auto') and explicit
// model selection, while 10 literary/editorial control questions stay on the compact list
// and Reader Ask still supports compact-list actions and invalid-action retries.
// Stand-in runner only (never calls a real CLI agent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { asksForRearrange, routeQuestion } from '../server/agents/route-model.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { startServer } from '../server/index.mjs';

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}: ${String(err?.stack || err).slice(0, 1400)}`);
  }
}

const FORTY_ARRANGING = [
  // Reader (10)
  { id: 'R01', place: 'reader', prompt: 'Make the letters bigger' },
  { id: 'R02', place: 'reader', prompt: 'Put this chapter beside my notes' },
  { id: 'R03', place: 'reader', prompt: 'Hide everything but the text' },
  { id: 'R04', place: 'reader', prompt: 'Can you put this chapter beside my notes?' },
  { id: 'R05', place: 'reader', prompt: 'Could you hide everything except the text so I can focus on reading?' },
  { id: 'R06', place: 'reader', prompt: 'Too small to read' },
  { id: 'R07', place: 'reader', prompt: 'Dim the lights' },
  { id: 'R08', place: 'reader', prompt: 'Can we switch to a quieter night look for reading in bed?' },
  { id: 'R09', place: 'reader', prompt: 'Fold this chapter down to the three moments where his resolve breaks' },
  { id: 'R10', place: 'reader', prompt: 'Who is speaking here, and can you make the lines a little further apart?' },
  // Studio (10)
  { id: 'S01', place: 'studio', prompt: 'Can you open chapter 2 next to this one?' },
  { id: 'S02', place: 'studio', prompt: 'Could you put my character notes alongside this scene?' },
  { id: 'S03', place: 'studio', prompt: 'Hide the sidebar and give me a narrower column' },
  { id: 'S04', place: 'studio', prompt: 'Set a daily goal of 800 words' },
  { id: 'S05', place: 'studio', prompt: 'Could we try a warmer serif font for drafting tonight?' },
  { id: 'S06', place: 'studio', prompt: 'Too cramped to write' },
  { id: 'S07', place: 'studio', prompt: 'Can you show only the chapters where Maren appears?' },
  { id: 'S08', place: 'studio', prompt: 'Bring back the way the page looked before' },
  { id: 'S09', place: 'studio', prompt: 'Yes, do that.', priorTurns: [{ by: 'claude', text: 'Want me to switch to night mode?', status: 'done' }] },
  { id: 'S10', place: 'studio', prompt: 'Pon el tema oscuro para escribir' },
  // Notes (10)
  { id: 'N01', place: 'notes', prompt: 'Newest first' },
  { id: 'N02', place: 'notes', prompt: 'Can you sort my notes oldest first?' },
  { id: 'N03', place: 'notes', prompt: 'Show only my notes on the sluice' },
  { id: 'N04', place: 'notes', prompt: 'Could you gather everything I wrote about salt in chronological order?' },
  { id: 'N05', place: 'notes', prompt: 'Hide the other notes and just show the character sketches' },
  { id: 'N06', place: 'notes', prompt: 'Can I read this in Proof night?' },
  { id: 'N07', place: 'notes', prompt: 'Make the text a bit larger and easier on my eyes' },
  { id: 'N08', place: 'notes', prompt: 'Clear the filter so I can see all my notes again' },
  { id: 'N09', place: 'notes', prompt: 'Put my notes that contradict chapter 1 side by side' },
  { id: 'N10', place: 'notes', prompt: 'Mach die Schrift etwas größer' },
  // Graph (10)
  { id: 'G01', place: 'graph', prompt: 'Show only what connects to this book' },
  { id: 'G02', place: 'graph', prompt: 'Can you zoom in on the sea cluster?' },
  { id: 'G03', place: 'graph', prompt: 'Could you fade out everything unrelated to the winter storm?' },
  { id: 'G04', place: 'graph', prompt: 'Bring the maritime notes to the front' },
  { id: 'G05', place: 'graph', prompt: 'Can we group the graph by motif instead?' },
  { id: 'G06', place: 'graph', prompt: 'Switch to the constellation view' },
  { id: 'G07', place: 'graph', prompt: 'Make it look like old parchment at dusk' },
  { id: 'G08', place: 'graph', prompt: 'Undo that graph change' },
  { id: 'G09', place: 'graph', prompt: 'Step back' },
  { id: 'G10', place: 'graph', prompt: 'Highlight everything linked to Maren Voss and quiet the rest' },
];

const TEN_CONTROLS = [
  { id: 'C01', place: 'reader', prompt: 'Who is speaking here?' },
  { id: 'C02', place: 'reader', prompt: 'What is the theme of this chapter?' },
  { id: 'C03', place: 'reader', prompt: 'Does the motif of water work here?' },
  { id: 'C04', place: 'reader', prompt: 'Why did he hesitate at the door?' },
  { id: 'C05', place: 'reader', prompt: 'Queequeg?' },
  { id: 'C06', place: 'studio', prompt: 'Why is the margin of error important to Tomas?' },
  { id: 'C07', place: 'studio', prompt: 'Does the library scene drag?' },
  { id: 'C08', place: 'studio', prompt: 'Tighten the rhythm of this sentence without losing her restraint.' },
  { id: 'C09', place: 'notes', prompt: 'Does Maren’s voice note match chapter 1?' },
  { id: 'C10', place: 'reader', prompt: 'Wait — what did we say earlier about the barometer?' },
];

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-rearrange-ordinary-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

await ensureArchiveLayout(dir);
put('books/w-skerry/meta.json', {
  id: 'w-skerry', title: 'The Winter Skerry', author: 'H. M. Mercer', year: 1911,
  textIds: ['t-skerry-1'], anchorTexts: ['t-skerry-1'],
});
put('books/w-skerry/text/001.json', {
  id: 't-skerry-1', workId: 'w-skerry', n: 1, title: 'The Outer Quay', form: 'prose', footnotes: [],
  blocks: [
    { id: 't-skerry-1:1', n: 1, kind: 'p', text: 'Alden stood on the quay speaking softly to the pilot about the missing barometer.' },
  ],
});
put('manuscripts/ms-estuary/01-ch.md', 'Maren Voss kept both hands folded on the edge of the oak table.\n');
put('manuscripts/ms-estuary/manuscript.json', {
  id: 'ms-estuary', title: 'The Glass Estuary', kind: 'novel',
  chapters: [{ id: 'ms-estuary/01', n: 1, title: 'The Sluice Hearing', file: '01-ch.md', words: 12 }],
});
put('manuscripts/ms-estuary/belongs.json', { folders: ['The Glass Estuary'], showFirst: false });
put('memory/notes/The Glass Estuary/Maren Voss.md', '---\ntitle: Maren Voss\n---\nSparse, dry, exact.\n');
put('memory/note-privacy.json', { version: 1, defaultPolicy: 'deny', folders: { 'The Glass Estuary': 'allow' }, notes: {} });
await ensureNoteIndexReady(dir, { force: true });

const seen = [];
let mode = 'plain';
setConversationRunner(async (call) => {
  seen.push(call);
  let out = 'Done.';
  if (mode === 'reader-invalid-then-valid') {
    out = call.prompt.includes('Previous action was not valid')
      ? 'Increased type size.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":21},"why":"Larger type."}],"memory":[],"crux":null}\n```'
      : 'Trying to tune.\n\n```alexandria-actions\n{"do":[{"verb":"tokens.tune","target":{},"params":{"size":999},"why":"Too big."}],"memory":[],"crux":null}\n```';
  }
  call.onDelta?.(out);
  return out;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const post = async (url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method: 'POST',
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  assert.ok(res.status < 300, `${url} -> ${res.status}: ${text.slice(0, 200)}`);
  return text;
};

const STATE = (place) => ({
  theme: 'mordant',
  light: 'day',
  ...(place === 'graph' ? { graphName: 'Celestial', motifs: ['Sea', 'Storm', 'Maren Voss'] } : {}),
  supportedVerbs: ['theme.switch', 'tokens.tune', 'layout.arrange', 'list.arrange', 'library.order', 'library.pull', 'desk.set', 'passages.gather', 'thread.follow', 'page.fold', 'draft.aim', 'view.revert', 'graph.direct'],
});
const ANCHOR = (place) => {
  if (place === 'reader') return { workId: 'w-skerry', textId: 't-skerry-1', block: 't-skerry-1:1', quote: 'Alden stood on the quay' };
  if (place === 'studio') return { ref: 'ms-estuary/01:1', textId: 'ms-estuary/01', quote: 'Maren Voss kept both hands folded' };
  if (place === 'notes') return { ref: 'note:The Glass Estuary/Maren Voss.md' };
  return { refs: ['w-skerry'] };
};

try {
  await check('All 40 ordinary arranging requests match asksForRearrange and never downgrade to quick under auto', () => {
    assert.equal(FORTY_ARRANGING.length, 40);
    for (const item of FORTY_ARRANGING) {
      assert.equal(
        asksForRearrange(item.prompt, { place: item.place, priorTurns: item.priorTurns || [] }),
        true,
        `${item.id} (${item.place}) should match asksForRearrange: "${item.prompt}"`
      );
      if (!item.priorTurns) {
        const r = routeQuestion({ prompt: item.prompt, quote: ANCHOR(item.place).quote || '', place: item.place, agent: 'claude' });
        assert.notEqual(r.tier, 'quick', `${item.id} (${item.place}) must not downgrade to quick (${r.reason}): "${item.prompt}"`);
      }
    }
  });

  await check('All 10 literary/editorial control questions stay off the 18 KB full vocabulary', () => {
    for (const item of TEN_CONTROLS) {
      assert.equal(
        asksForRearrange(item.prompt, { place: item.place }),
        false,
        `${item.id} (${item.place}) must NOT pull full vocab: "${item.prompt}"`
      );
    }
  });

  await check('End-to-end /api/conversations delivers full vocab for representative arranging phrases across all 4 places under auto', async () => {
    const sample = [
      FORTY_ARRANGING.find((x) => x.id === 'R01'),
      FORTY_ARRANGING.find((x) => x.id === 'R04'),
      FORTY_ARRANGING.find((x) => x.id === 'R05'),
      FORTY_ARRANGING.find((x) => x.id === 'R06'),
      FORTY_ARRANGING.find((x) => x.id === 'R07'),
      FORTY_ARRANGING.find((x) => x.id === 'R09'),
      FORTY_ARRANGING.find((x) => x.id === 'R10'),
      FORTY_ARRANGING.find((x) => x.id === 'S01'),
      FORTY_ARRANGING.find((x) => x.id === 'N06'),
      FORTY_ARRANGING.find((x) => x.id === 'G02'),
      FORTY_ARRANGING.find((x) => x.id === 'G03'),
    ];
    for (const item of sample) {
      const idx = seen.length;
      await post('/api/conversations', {
        agent: 'claude',
        model: 'auto',
        place: item.place,
        graph: item.place === 'graph' ? 'celestial' : null,
        allowRearrange: true,
        state: STATE(item.place),
        prompt: item.prompt,
        anchor: ANCHOR(item.place),
      });
      const p = seen[idx].prompt;
      const hasFull = item.place === 'graph' ? p.includes('Graph vocabulary (') : p.includes('Shell vocabulary');
      assert.ok(hasFull, `${item.id} (${item.place}) missed full vocabulary under auto: "${item.prompt}"`);
    }
  });

  await check('Plain Reader Ask gets compact one-line rearrange verbs (no 18 KB JSON) and retries with full vocab on invalid action', async () => {
    mode = 'reader-invalid-then-valid';
    const start = seen.length;
    const sse = await post('/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'reader',
      allowRearrange: true,
      state: STATE('reader'),
      prompt: 'What is the theme of this chapter?',
      anchor: ANCHOR('reader'),
    });
    assert.equal(seen.length - start, 2, 'Expected initial compact call + 1 full-vocab retry');
    assert.ok(!seen[start].prompt.includes('Shell vocabulary'), 'Call 1 omits 18 KB shell JSON');
    assert.ok(seen[start].prompt.includes('Available rearrange verbs'), 'Call 1 includes compact one-line rearrange verbs in Reader');
    assert.ok(seen[start + 1].prompt.includes('Shell vocabulary'), 'Retry call includes full Shell vocabulary');
    assert.ok(seen[start + 1].prompt.includes('Previous action was not valid'), 'Retry call explains validation failure');
    assert.ok(sse.includes('"verb":"tokens.tune"') && sse.includes('"size":21'), 'Retried action applied in Reader');
  });
} finally {
  resetConversationRunner();
  await srv.close();
  await closeAllNoteIndexes();
  await closeArchiveIndex(dir);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
