#!/usr/bin/env node
// Tests file selection and old-paper handling in Studio Ask, Notes Ask, Work Asked, Chapter-Notes, and archive-index.
// Stand-in runner only (never calls a real CLI agent).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setExclusion } from '../server/memory/privacy.mjs';
import { closeAllNoteIndexes, ensureNoteIndexReady } from '../server/notes/index-db.mjs';
import { parseMentionedChapters, textMentionsNoteTitle } from '../server/team/novel.mjs';
import { buildArchivePromptContext } from '../server/vocab/archive-index.mjs';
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

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-writer-files-')));
const put = (rel, data) => {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
};

await ensureArchiveLayout(dir);

const MS = 'ms-estuary';
const FOLDER = 'The Glass Estuary';

const chapters = [
  { n: 1, title: 'Low Water', summary: 'Maren Voss arrives at Port Orlov.', text: 'Maren Voss stood on the quay watching the tide.' },
  { n: 2, title: 'The Sluice', summary: 'Tomas Lind checks the North Sluice.', text: 'Tomas Lind checked the North Sluice bolts.' },
  { n: 3, title: 'The Burned Chart', summary: 'Tomas burns the 1919 chart; scar on left forearm.', text: 'CH3_MARKER Tomas Lind burned the 1919 sluice chart while Maren Voss hid the scar on her left forearm.' },
  { n: 4, title: 'The Hearing', summary: 'Maren speaks with Helena Korr.', text: 'Maren Voss folded her hands over her left forearm before Dr. Helena Korr.' },
  { n: 5, title: 'The Second Key', summary: 'Tomas produces the brass key.', text: 'CH5_MARKER Tomas Lind laid the brass key beside Maren Voss and spoke of the 1919 chart.' },
  { n: 6, title: 'The Open Weir', summary: 'They open the sluice.', text: 'CH6_NEIGHBOR_MARKER Maren Voss and Tomas Lind opened the North Sluice at dawn.' },
];

for (const c of chapters) {
  const pad = String(c.n).padStart(2, '0');
  put(`manuscripts/${MS}/${pad}-ch.md`, c.text + '\n');
}
put(`manuscripts/${MS}/manuscript.json`, {
  id: MS,
  title: 'The Glass Estuary',
  kind: 'novel',
  premise: 'PREMISE_MARKER A hydrographer uncovers the falsified sluice soundings in Port Orlov.',
  synopsis: 'SYNOPSIS_MARKER Maren Voss confronts Tomas Lind over the 1919 chart before the winter surge.',
  chapters: chapters.map((c) => {
    const pad = String(c.n).padStart(2, '0');
    return { id: `${MS}/${pad}`, n: c.n, title: c.title, file: `${pad}-ch.md`, words: c.text.split(/\s+/).length, summary: c.summary };
  }),
});
put(`manuscripts/${MS}/belongs.json`, { folders: [FOLDER], showFirst: false });

put(`memory/notes/${FOLDER}/Characters/Maren Voss.md`, '---\ntitle: Maren Voss\n---\nLIVE_MAREN_NOTE Pale scar on her left forearm. Estranged sister of [[Tomas Lind]].\n');
put(`memory/notes/${FOLDER}/Characters/Tomas Lind.md`, '---\ntitle: Tomas Lind\n---\nLIVE_TOMAS_NOTE Carries the brass key to the gatehouse. Brother of Maren Voss.\n');
put(`memory/notes/${FOLDER}/Plot.md`, '---\ntitle: Plot\n---\nLIVE_PLOT_NOTE Act 1 sets up the burned chart; Act 3 opens the sluice.\n');
put(`memory/notes/${FOLDER}/Style Sheet.md`, '---\ntitle: Style Sheet\n---\nLIVE_STYLE_NOTE British spelling and dry clipped dialogue.\n');
put(`memory/notes/${FOLDER}/Characters/May.md`, '---\ntitle: May\n---\nEVERYDAY_MAY_NOTE May is the dockmaster’s niece.\n');
put(`memory/notes/${FOLDER}/Characters/Will.md`, '---\ntitle: Will\n---\nEVERYDAY_WILL_NOTE Will tends the south beacon.\n');
put(`memory/notes/${FOLDER}/Story ideas.md`, '---\ntitle: Story ideas\n---\nEVERYDAY_STORY_IDEAS_NOTE Alternate fog ending.\n');
put(`memory/notes/${FOLDER}/Archive/Maren Voss old.md`, '---\ntitle: Maren Voss old\n---\nOLD_MAREN_ARCHIVE Maren Voss was 22 and a lighthouse keeper.\n');
put(`memory/notes/${FOLDER}/Archive/Old Plot v1.md`, '---\ntitle: Old Plot v1\n---\nOLD_PLOT_ARCHIVE Superseded draft where Tomas Lind died in Act 1.\n');

put('memory/note-privacy.json', {
  version: 1,
  defaultPolicy: 'deny',
  folders: { [FOLDER]: 'allow' },
  notes: {},
});
await ensureNoteIndexReady(dir, { force: true });

const seen = [];
setConversationRunner(async (call) => {
  seen.push(call);
  const p = call.prompt;
  const nonce = /@@([a-f0-9]{12})\s+/.exec(p)?.[1];
  let out = 'Stand-in reply.';
  if (p.includes('{"sentence":"a sentence from the chapter"')) out = '{"end":true}';
  else if (nonce) out = `@@${nonce} say\nStand-in team reply.\n@@${nonce} end`;
  call.onDelta?.(out);
  return out;
});

const srv = await startServer({ archiveDir: dir, port: 0 });
const api = async (method, url, body) => {
  const res = await fetch(`http://${srv.host}:${srv.port}${url}`, {
    method,
    headers: { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  assert.ok(res.status < 300, `${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`);
  return /^\s*[[{]/.test(text) ? JSON.parse(text) : text;
};
const parseDone = (sseText) => {
  const m = /event:\s*done\r?\ndata:\s*(\{[^\r\n]+\})/.exec(String(sseText || ''));
  return m ? JSON.parse(m[1]) : null;
};
const waitAsked = async (id) => {
  for (let i = 0; i < 200; i++) {
    const r = (await api('GET', `/api/manuscripts/${MS}/asked/${id}`)).asked;
    if (r.state !== 'running') return r;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error(`asked ${id} timed out`);
};

try {
  await check('Work Asked includes explicitly named chapters, live character/plot/style notes, and excludes Archive/ old paper automatically', async () => {
    // 1. Consistency question from Chapter 5 naming "chapter 3"
    const i1 = seen.length;
    const a1 = await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Is this consistent with chapter 3?',
      about: { n: 5 },
    })).asked.id);
    assert.ok(a1.reads.chapters.includes(3), `Expected chapter 3 in reads.chapters, got ${JSON.stringify(a1.reads.chapters)}`);
    assert.ok(a1.reads.notes.includes(`${FOLDER}/Characters/Maren Voss.md`), 'Includes live Maren note');
    assert.ok(a1.reads.notes.includes(`${FOLDER}/Style Sheet.md`), 'Includes live Style Sheet');
    assert.ok(!a1.reads.notes.some((p) => p.includes('/Archive/')), `Should not auto-read Archive notes: ${JSON.stringify(a1.reads.notes)}`);
    const p1 = seen[i1].prompt;
    assert.ok(p1.includes('CH3_MARKER'), 'Prompt actually contains Chapter 3 text');
    assert.ok(p1.includes('(archive / older version)'), 'Notes inventory labels archive notes');
    assert.ok(p1.indexOf('Characters/Maren Voss.md') < p1.indexOf('Archive/Maren Voss old.md'), 'Living notes sort ahead of Archive in inventory');

    // 2. Character ask excludes Archive/ old paper automatically
    const i2 = seen.length;
    const a2 = await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Make Maren Voss stronger.',
      about: { name: 'Maren Voss' },
    })).asked.id);
    assert.ok(!a2.reads.notes.some((p) => p.includes('/Archive/')), `Character ask should not auto-read Archive notes: ${JSON.stringify(a2.reads.notes)}`);
    assert.ok(!seen[i2].prompt.includes('OLD_MAREN_ARCHIVE'), 'Archived Maren sketch body not sent');
    assert.ok(!seen[i2].prompt.includes('OLD_PLOT_ARCHIVE'), 'Archived old plot body not sent');
    assert.ok(seen[i2].prompt.includes('LIVE_MAREN_NOTE'), 'Live Maren note sent');
    assert.ok(seen[i2].prompt.includes('LIVE_STYLE_NOTE'), 'Live Style Sheet sent');

    // 3. Whole-novel ask includes Plot.md and Style Sheet.md
    const i3 = seen.length;
    const a3 = await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Find where the plot does not hold.',
      about: {},
    })).asked.id);
    assert.ok(a3.reads.notes.includes(`${FOLDER}/Plot.md`), `Whole-novel ask should include Plot.md: ${JSON.stringify(a3.reads.notes)}`);
    assert.ok(seen[i3].prompt.includes('LIVE_PLOT_NOTE'), 'Whole-novel prompt includes Plot.md text');
    assert.ok(!seen[i3].prompt.includes('OLD_PLOT_ARCHIVE'), 'Whole-novel prompt omits archived Old Plot v1');

    // 4. selectionOnly on Chapter 5 does NOT pull neighbor chapters 4 and 6
    const a4 = await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Tighten this sentence.',
      about: { n: 5, selectionOnly: true, part: { before: '', words: 'Tomas Lind laid the brass key', after: ' beside Maren Voss', at: 0 } },
    })).asked.id);
    assert.deepEqual(a4.reads.chapters, [5], `selectionOnly should stay on chapter 5, got ${JSON.stringify(a4.reads.chapters)}`);

    // 5. Explicit path to an Archive note still works when the writer chooses it
    const pArch = await api('POST', `/api/manuscripts/${MS}/asked/plan`, {
      agent: 'claude',
      about: { path: `${FOLDER}/Archive/Maren Voss old.md` },
    });
    assert.ok(pArch.reads.notes.includes(`${FOLDER}/Archive/Maren Voss old.md`), 'Explicit Archive note choice still works');
  });

  await check('checkChapter skips Archive/ old paper when checking contradictions', async () => {
    const i = seen.length;
    await waitAsked((await api('POST', `/api/manuscripts/${MS}/asked`, {
      agent: 'claude',
      ask: 'Check Chapter 5 against the notes.',
      about: { n: 5 },
      checkNotes: true,
    })).asked.id);
    const p = seen[i].prompt;
    assert.ok(p.includes('LIVE_MAREN_NOTE'), 'Includes live Maren note');
    assert.ok(p.includes('LIVE_PLOT_NOTE'), 'Includes live Plot note');
    assert.ok(!p.includes('OLD_MAREN_ARCHIVE'), 'Skips archived Maren old sketch');
    assert.ok(!p.includes('OLD_PLOT_ARCHIVE'), 'Skips archived Old Plot v1');
  });

  await check('Studio Ask and Notes Ask pull explicitly mentioned chapters, live project notes, and whole-novel overview while respecting exclusions', async () => {
    // 1. Studio Ask from Chapter 5 asking about Chapter 3
    const i1 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Is this consistent with chapter 3?',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    const p1 = seen[i1].prompt;
    assert.ok(p1.includes('CH3_MARKER'), 'Studio Ask pulls explicitly mentioned Chapter 3');
    assert.ok(p1.includes('LIVE_MAREN_NOTE') || p1.includes('LIVE_TOMAS_NOTE'), 'Studio Ask pulls live character notes from novel folder');
    assert.ok(!p1.includes('OLD_MAREN_ARCHIVE'), 'Studio Ask does not pull Archive/ old paper');

    // 2. Studio Ask on whole manuscript (no chapter number)
    const i2 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Find where the plot does not hold.',
      anchor: { ref: MS },
    });
    const p2 = seen[i2].prompt;
    assert.ok(p2.includes('PREMISE_MARKER') && p2.includes('SYNOPSIS_MARKER'), 'Whole-manuscript Studio Ask includes premise & synopsis');
    assert.ok(p2.includes('LIVE_PLOT_NOTE'), 'Whole-manuscript Studio Ask includes Plot.md');

    // 3. Notes Ask on Maren Voss.md naming chapters 3 and 5
    const i3 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'Does Maren’s arc here match chapters 3 and 5?',
      anchor: { ref: `note:${FOLDER}/Characters/Maren Voss.md` },
    });
    const p3 = seen[i3].prompt;
    assert.ok(p3.includes('LIVE_TOMAS_NOTE'), 'Notes Ask follows [[Tomas Lind]] wikilink');
    assert.ok(p3.includes('CH3_MARKER') && p3.includes('CH5_MARKER'), 'Notes Ask pulls open chapters 3 and 5 named in question');

    // 4. Privacy invariant: excluding Chapter 3 keeps it out of BOTH Studio Ask and Notes Ask!
    await setExclusion(dir, `${MS}/03`, true);
    const i4 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Is this consistent with chapter 3?',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    assert.ok(!seen[i4].prompt.includes('CH3_MARKER'), 'Excluded Chapter 3 never enters Studio Ask');

    const i5 = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'Does Maren’s arc match chapter 3?',
      anchor: { ref: `note:${FOLDER}/Characters/Maren Voss.md` },
    });
    assert.ok(!seen[i5].prompt.includes('CH3_MARKER'), 'Excluded Chapter 3 never enters Notes Ask');
    await setExclusion(dir, `${MS}/03`, false);
  });

  await check('buildArchivePromptContext sorts living notes before Archive/ old paper', async () => {
    const ctx = await buildArchivePromptContext(dir, { place: 'studio', state: { supportedVerbs: ['desk.set'] } });
    assert.ok(ctx.indexOf('Characters/Maren Voss.md') >= 0 && ctx.indexOf('Archive/Maren Voss old.md') >= 0);
    assert.ok(ctx.indexOf('Characters/Maren Voss.md') < ctx.indexOf('Archive/Maren Voss old.md'), 'Living notes sort ahead of Archive/ in archive index');
  });

  await check('Notes and Studio both respect per-book left-out notes (single note and kind:notes), expose workId on Notes receipt, and restore on put-back', async () => {
    const tomasRef = `note:${FOLDER}/Characters/Tomas Lind.md`;
    const marenRef = `note:${FOLDER}/Characters/Maren Voss.md`;

    // Baseline Notes Ask on Maren Voss exposes knows.workId === MS and includes Tomas Lind
    const iBase = seen.length;
    const rBase = parseDone(await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'How does Maren relate to Tomas?',
      anchor: { ref: marenRef },
    }));
    assert.equal(rBase?.knows?.workId, MS, `Notes Ask receipt should carry novel workId (${MS}), got ${rBase?.knows?.workId}`);
    assert.ok(rBase?.knows?.items?.some((it) => it.ref === tomasRef), 'Notes Ask receipt lists Tomas Lind note for leave-out');
    assert.ok(seen[iBase].prompt.includes('LIVE_TOMAS_NOTE'), 'Baseline Notes Ask includes Tomas Lind note');

    // 1. Leave out single note (note:<path>)
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: tomasRef, kind: 'note', label: 'Tomas Lind', leaveOut: true });

    const iNotesSingle = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'How does Maren relate to Tomas?',
      anchor: { ref: marenRef },
    });
    assert.ok(!seen[iNotesSingle].prompt.includes('LIVE_TOMAS_NOTE'), 'Left-out single note stays out of Notes Ask');

    const iStudioSingle = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Check Tomas Lind here.',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    assert.ok(!seen[iStudioSingle].prompt.includes('LIVE_TOMAS_NOTE'), 'Left-out single note stays out of Studio Ask');

    // Way back in for single note
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: tomasRef, kind: 'note', label: 'Tomas Lind', leaveOut: false });

    const iNotesSingleBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'How does Maren relate to Tomas?',
      anchor: { ref: marenRef },
    });
    assert.ok(seen[iNotesSingleBack].prompt.includes('LIVE_TOMAS_NOTE'), 'Putting single note back restores it in Notes Ask');

    const iStudioSingleBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Check Tomas Lind here.',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    assert.ok(seen[iStudioSingleBack].prompt.includes('LIVE_TOMAS_NOTE'), 'Putting single note back restores it in Studio Ask');

    // 2. Leave out whole kind (kind:notes)
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: 'kind:notes', kind: 'notes', label: 'Notes', leaveOut: true });

    const iNotesKind = seen.length;
    const rNotesKind = parseDone(await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'How does Maren relate to Tomas and the plot?',
      anchor: { ref: marenRef },
    }));
    assert.equal(rNotesKind?.knows?.workId, MS, 'Notes receipt still carries workId when kind:notes is left out');
    assert.ok(!seen[iNotesKind].prompt.includes('LIVE_TOMAS_NOTE'), 'kind:notes left out keeps Tomas out of Notes Ask');
    assert.ok(!seen[iNotesKind].prompt.includes('LIVE_STYLE_NOTE'), 'kind:notes left out keeps Style Sheet out of Notes Ask');
    assert.ok(!seen[iNotesKind].prompt.includes('LIVE_PLOT_NOTE'), 'kind:notes left out keeps Plot out of Notes Ask');

    const iStudioKind = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Check Maren Voss and Tomas Lind against the plot.',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    assert.ok(!seen[iStudioKind].prompt.includes('LIVE_MAREN_NOTE'), 'kind:notes left out keeps Maren out of Studio Ask');
    assert.ok(!seen[iStudioKind].prompt.includes('LIVE_TOMAS_NOTE'), 'kind:notes left out keeps Tomas out of Studio Ask');
    assert.ok(!seen[iStudioKind].prompt.includes('LIVE_STYLE_NOTE'), 'kind:notes left out keeps Style Sheet out of Studio Ask');

    // Way back in for kind:notes
    await api('POST', `/api/works/${MS}/knows/leave-out`, { ref: 'kind:notes', kind: 'notes', label: 'Notes', leaveOut: false });

    const iNotesKindBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'notes',
      prompt: 'How does Maren relate to Tomas?',
      anchor: { ref: marenRef },
    });
    assert.ok(seen[iNotesKindBack].prompt.includes('LIVE_TOMAS_NOTE'), 'Putting kind:notes back restores linked notes in Notes Ask');

    const iStudioKindBack = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Check Tomas Lind here.',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    assert.ok(seen[iStudioKindBack].prompt.includes('LIVE_TOMAS_NOTE'), 'Putting kind:notes back restores linked notes in Studio Ask');
  });

  await check('Named chapters include all 3+ chapters, understand ranges/words/first/last, and mark shortened chapters in the prompt list', async () => {
    // Unit checks for chapter parser
    assert.deepEqual(parseMentionedChapters('Compare chapters 1, 2 and 3.', 6), [1, 2, 3]);
    assert.deepEqual(parseMentionedChapters('Compare chapters 1, 2, and 3.', 6), [1, 2, 3]);
    assert.deepEqual(parseMentionedChapters('Look across chapters 3 to 6.', 6), [3, 4, 5, 6]);
    assert.deepEqual(parseMentionedChapters('Is this consistent with chapter three?', 6), [3]);
    assert.deepEqual(parseMentionedChapters('Check the first two chapters.', 6), [1, 2]);
    assert.deepEqual(parseMentionedChapters('Check the last chapter.', 6), [6]);
    assert.deepEqual(parseMentionedChapters('Check the last two chapters.', 6), [5, 6]);
    assert.deepEqual(parseMentionedChapters('Three chapters later nothing happened.', 6), []);

    // End-to-end Studio Ask with 3 chapters ("chapters 1, 2 and 3") — all 3 arrive!
    const iThree = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Compare chapters 1, 2 and 3 with this scene.',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    const pThree = seen[iThree].prompt;
    assert.ok(pThree.includes('Maren Voss stood on the quay'), 'Chapter 1 included');
    assert.ok(pThree.includes('Tomas Lind checked the North Sluice'), 'Chapter 2 included');
    assert.ok(pThree.includes('CH3_MARKER'), 'Chapter 3 included (not capped at 2)');

    // End-to-end Studio Ask with range, word, first two, and last chapter
    const iRange = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Compare chapters 3 to 6.',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    const pRange = seen[iRange].prompt;
    assert.ok(pRange.includes('CH3_MARKER') && pRange.includes('Dr. Helena Korr') && pRange.includes('CH5_MARKER') && pRange.includes('CH6_NEIGHBOR_MARKER'), 'chapters 3 to 6 loads all four chapters');

    const iLast = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Does chapter three set up the last chapter?',
      anchor: { ref: `${MS}/04`, textId: `${MS}/04` },
    });
    assert.ok(seen[iLast].prompt.includes('CH3_MARKER') && seen[iLast].prompt.includes('CH6_NEIGHBOR_MARKER'), 'chapter three + the last chapter both loaded');

    // End-to-end Work Asked with "the first two chapters" and "the last chapter"
    const pPlan = await api('POST', `/api/manuscripts/${MS}/asked/plan`, {
      agent: 'claude',
      ask: 'Check the first two chapters and the last chapter.',
      about: { n: 4 },
    });
    assert.ok(pPlan.reads.chapters.includes(1) && pPlan.reads.chapters.includes(2) && pPlan.reads.chapters.includes(6), `Work Asked understands first two + last: ${JSON.stringify(pPlan.reads.chapters)}`);

    // Over-budget truncation: make Chapter 3 long (4,200 chars) and ask for chapters 1, 2 and 3
    const draftNow = await api('GET', `/api/manuscripts/${MS}/draft`);
    const longCh3 = 'CH3_BEGINNING_MARKER ' + 'The rain fell over the estuary lock and the harbour bell tolled once. '.repeat(65) + 'CH3_TAIL_MARKER';
    await api('PUT', `/api/manuscripts/${MS}/draft`, {
      base: Object.fromEntries(Object.entries(draftNow.texts).map(([k, v]) => [k, v.rev])),
      order: chapters.map((c) => ({ n: c.n, title: c.title })),
      orderRev: draftNow.orderRev,
      texts: { '03': longCh3 },
    });

    const iCut = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Compare chapters 1, 2 and 3.',
      anchor: { ref: `${MS}/05`, textId: `${MS}/05` },
    });
    const pCut = seen[iCut].prompt;
    assert.ok(pCut.includes('Maren Voss stood on the quay'), 'Short Chapter 1 kept whole');
    assert.ok(pCut.includes('Tomas Lind checked the North Sluice'), 'Short Chapter 2 kept whole');
    assert.ok(pCut.includes('CH3_BEGINNING_MARKER'), 'Long Chapter 3 takes its beginning');
    assert.ok(!pCut.includes('CH3_TAIL_MARKER'), 'Long Chapter 3 is shortened to fit budget');
    assert.ok(/Chapter 3[^\n]*beginning only — shortened to fit/.test(pCut), 'Prompt list explicitly says Chapter 3 is cut');
  });

  await check('Short everyday note titles (May, Will, Story ideas) match only as names (mid-sentence capital, quotes, or [[ ]])', async () => {
    // Unit checks
    assert.equal(textMentionsNoteTitle('May I check if he will keep some story ideas here?', 'May'), false);
    assert.equal(textMentionsNoteTitle('May I check if he will keep some story ideas here?', 'Will'), false);
    assert.equal(textMentionsNoteTitle('May I check if he will keep some story ideas here?', 'Story ideas'), false);
    assert.equal(textMentionsNoteTitle('Will this work? Story ideas are welcome.', 'Will'), false);
    assert.equal(textMentionsNoteTitle('Will this work? Story ideas are welcome.', 'Story ideas'), false);
    assert.equal(textMentionsNoteTitle('Does May know Will?', 'May'), true);
    assert.equal(textMentionsNoteTitle('Does May know Will?', 'Will'), true);
    assert.equal(textMentionsNoteTitle('Check "Story ideas" before rewriting.', 'Story ideas'), true);
    assert.equal(textMentionsNoteTitle('Check [[Story ideas]] and [[May]].', 'Story ideas'), true);
    assert.equal(textMentionsNoteTitle('Check [[Story ideas]] and [[May]].', 'May'), true);

    // End-to-end Studio Ask: everyday words do NOT pull May, Will, or Story ideas
    const iEveryday = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'May I check if he will keep some story ideas here?',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    const pEveryday = seen[iEveryday].prompt;
    assert.ok(!pEveryday.includes('EVERYDAY_MAY_NOTE'), 'Sentence-initial "May I" does not pull May.md');
    assert.ok(!pEveryday.includes('EVERYDAY_WILL_NOTE'), 'Lowercase "will" does not pull Will.md');
    assert.ok(!pEveryday.includes('EVERYDAY_STORY_IDEAS_NOTE'), 'Lowercase "story ideas" does not pull Story ideas.md');

    // End-to-end Work Asked: everyday words do NOT pull May, Will, or Story ideas
    const pWorkEveryday = await api('POST', `/api/manuscripts/${MS}/asked/plan`, {
      agent: 'claude',
      ask: 'May I check if he will keep some story ideas here?',
      about: { n: 1 },
    });
    assert.ok(!pWorkEveryday.reads.notes.some((p) => /\/(?:May|Will|Story ideas)\.md$/.test(p)), `Work Asked should not pull everyday-word notes: ${JSON.stringify(pWorkEveryday.reads.notes)}`);

    // End-to-end Studio Ask: mid-sentence capitals, quotes, and [[ ]] DO pull them
    const iNamed = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Does May know Will, and check "Story ideas" too?',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    const pNamed = seen[iNamed].prompt;
    assert.ok(pNamed.includes('EVERYDAY_MAY_NOTE'), 'Mid-sentence capital May pulls May.md');
    assert.ok(pNamed.includes('EVERYDAY_WILL_NOTE'), 'Mid-sentence capital Will pulls Will.md');
    assert.ok(pNamed.includes('EVERYDAY_STORY_IDEAS_NOTE'), 'Quoted "Story ideas" pulls Story ideas.md');

    const iWiki = seen.length;
    await api('POST', '/api/conversations', {
      agent: 'claude',
      model: 'sonnet',
      place: 'studio',
      prompt: 'Compare [[Story ideas]] with [[May]].',
      anchor: { ref: `${MS}/01`, textId: `${MS}/01` },
    });
    assert.ok(seen[iWiki].prompt.includes('EVERYDAY_STORY_IDEAS_NOTE') && seen[iWiki].prompt.includes('EVERYDAY_MAY_NOTE'), 'Wikilinks pull everyday-titled notes');
  });
} finally {
  resetConversationRunner();
  await srv.close();
  await closeArchiveIndex(dir);
  closeAllNoteIndexes();
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
