#!/usr/bin/env node
// Randomized history property test for flat turn source lists.
// Runs 240 deterministic made-up histories exercising ask, continue, quick, keep, day,
// two days, team, in-app & external rename, close, open, leave-out, put-back, and restart.
// Every source carries a unique marker word; every stand-in answer repeats one marker
// of what it was given. Invariants verified after every step:
// 1. No prompt ever holds a marker whose source is currently closed or left out
//    (directly or repeated through any earlier answer).
// 2. In histories without closings or leave-outs, continuing an open conversation
//    never drops its immediately preceding answer.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { setBookLeftOut } from '../server/agents/knows.mjs';
import { keepQuickAnswer, runConversationTurn } from '../server/agents/threads.mjs';
import { setExclusion } from '../server/memory/index.mjs';
import { refsFollow } from '../server/notes/followed.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';
import { moveNoteOrFolder, saveNote } from '../server/notes/store.mjs';
import { answerCheck } from '../server/team/since.mjs';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const TOTAL_HISTORIES = 240;
const OPEN_ONLY_HISTORIES = 40;
const STEPS_PER_HISTORY = 14;

const DAY1 = '2026-12-10';
const DAY2 = '2026-12-11';

const SOURCE_DEFS = [
  { key: 'p1', marker: 'MK_BK_P1', kind: 'block', ref: 't-voyage-1:1', workId: 'w-voyage', textId: 't-voyage-1' },
  { key: 'p2', marker: 'MK_BK_P2', kind: 'block', ref: 't-voyage-1:2', workId: 'w-voyage', textId: 't-voyage-1' },
  { key: 'p3', marker: 'MK_BK_P3', kind: 'block', ref: 't-voyage-1:3', workId: 'w-voyage', textId: 't-voyage-1' },
  { key: 'mark', marker: 'MK_MARK_A1', kind: 'mark', ref: 'a-m1', workId: 'w-voyage', textId: 't-voyage-1', blocks: ['t-voyage-1:2', 't-voyage-1:3'] },
  { key: 'day1a', marker: 'MK_DAY1_A', kind: 'memory', ref: `h-${DAY1}` },
  { key: 'day1b', marker: 'MK_DAY1_B', kind: 'memory', ref: `h-${DAY1}-b` },
  { key: 'day2', marker: 'MK_DAY2_A', kind: 'memory', ref: `h-${DAY2}` },
  { key: 'note1', marker: 'MK_NOTE_1', kind: 'note', initialPath: 'FolderA/Alpha.md' },
  { key: 'note2', marker: 'MK_NOTE_2', kind: 'note', initialPath: 'FolderB/Beta.md' },
  { key: 'ms1', marker: 'MK_MS_CH1', kind: 'ms-chapter', ref: 'ms-quill/01', workId: 'ms-quill' },
];

async function createHistoryArchive(dir) {
  await ensureArchiveLayout(dir);
  await fs.mkdir(path.join(dir, 'books', 'w-voyage', 'text'), { recursive: true });
  await fs.mkdir(path.join(dir, 'manuscripts', 'ms-quill'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'yours'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'notes', 'FolderA'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'notes', 'FolderB'), { recursive: true });
  await fs.mkdir(path.join(dir, 'memory', 'notes', 'FolderCopy'), { recursive: true });
  await fs.mkdir(path.join(dir, 'summons'), { recursive: true });
  await fs.mkdir(path.join(dir, 'notes'), { recursive: true });

  await fs.writeFile(path.join(dir, 'books', 'w-voyage', 'meta.json'), JSON.stringify({
    id: 'w-voyage', title: 'Voyage', author: 'A. Reed', year: 1920,
    textIds: ['t-voyage-1'], anchorTexts: ['t-voyage-1'],
  }), 'utf8');
  const p2Text = 'MK_BK_P2 Lanterns glowed under the bridge near the lock.';
  const p3Text = 'MK_BK_P3 The engineer inspected the stone bridge arches.';
  await fs.writeFile(path.join(dir, 'books', 'w-voyage', 'text', '001.json'), JSON.stringify({
    id: 't-voyage-1', workId: 'w-voyage', n: 1, title: 'Chapter 1', form: 'prose', footnotes: [],
    blocks: [
      { id: 't-voyage-1:1', n: 1, kind: 'p', text: 'MK_BK_P1 Boats carried lanterns across the frozen harbour.' },
      { id: 't-voyage-1:2', n: 2, kind: 'p', text: p2Text },
      { id: 't-voyage-1:3', n: 3, kind: 'p', text: p3Text },
    ],
  }), 'utf8');
  const p2LastWord = p2Text.lastIndexOf(' ') + 1;
  await fs.writeFile(path.join(dir, 'notes', 'w-voyage.jsonl'), JSON.stringify({
    id: 'a-m1', workId: 'w-voyage', textId: 't-voyage-1', target: 't-voyage-1:2', block: 't-voyage-1:2',
    start: p2LastWord, end: p2Text.length, further: [{ block: 't-voyage-1:3', start: 0, end: 21 }],
    date: DAY1, kind: 'note', quote: `${p2Text.slice(p2LastWord)}\n\n${p3Text.slice(0, 21)}`, note: 'MK_MARK_A1 Lantern bridge note.',
  }) + '\n', 'utf8');

  await fs.writeFile(
    path.join(dir, 'memory', 'yours', `${DAY1}.md`),
    `---\nid: h-${DAY1}\ndate: ${DAY1}\ntitle: Day 1 main\nkind: reflection\nvoice: you\n---\n\nMK_DAY1_A Reflections on the lanterns and boats today.\n`,
    'utf8'
  );
  await fs.writeFile(
    path.join(dir, 'memory', 'yours', `${DAY1}-b.md`),
    `---\nid: h-${DAY1}-b\ndate: ${DAY1}\ntitle: Day 1 evening\nkind: reflection\nvoice: you\n---\n\nMK_DAY1_B Evening ledger thoughts beside the bridge.\n`,
    'utf8'
  );
  await fs.writeFile(
    path.join(dir, 'memory', 'yours', `${DAY2}.md`),
    `---\nid: h-${DAY2}\ndate: ${DAY2}\ntitle: Day 2 main\nkind: reflection\nvoice: you\n---\n\nMK_DAY2_A Second morning at the harbour pier.\n`,
    'utf8'
  );

  const alphaBody = '# Alpha\n\nMK_NOTE_1 Unique copper plate notes about the harbour bridge.\n';
  await fs.writeFile(path.join(dir, 'memory', 'notes', 'FolderA', 'Alpha.md'), alphaBody, 'utf8');
  // Duplicate file holding the same initial text, left untouched when Alpha is edited.
  await fs.writeFile(path.join(dir, 'memory', 'notes', 'FolderCopy', 'Twin.md'), alphaBody, 'utf8');
  await fs.writeFile(path.join(dir, 'memory', 'notes', 'FolderB', 'Beta.md'), '# Beta\n\nMK_NOTE_2 Separate silver seal notes about the timber quay.\n', 'utf8');

  await fs.writeFile(path.join(dir, 'manuscripts', 'ms-quill', 'manuscript.json'), JSON.stringify({
    id: 'ms-quill', title: 'Quill Draft', kind: 'novel',
    chapters: [{ n: 1, title: 'Opening', file: '01-opening.md' }],
  }), 'utf8');
  await fs.writeFile(path.join(dir, 'manuscripts', 'ms-quill', 'belongs.json'), JSON.stringify({
    folders: ['FolderB'],
  }), 'utf8');
  await fs.writeFile(path.join(dir, 'manuscripts', 'ms-quill', '01-opening.md'), '# Opening\n\nMK_MS_CH1 The draft opens by the harbour bridge with lanterns.\n', 'utf8');
}

const origAppData = process.env.ALEXANDRIA_APP_DATA;
const scratchAppData = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-hist-appdata-'));
const rootTmp = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-hist-root-'));
process.env.ALEXANDRIA_APP_DATA = scratchAppData;

try {
  let totalSteps = 0;
  let totalPromptsChecked = 0;
  let totalTeamChecks = 0;
  const everSeenKeys = new Set();

  // Positive baseline check: confirm every expected source marker actually reaches the prompt
  // before any closing or leave-out, so absence checks later cannot pass vacuously.
  {
    const baseDir = path.join(rootTmp, 'baseline-positive');
    await createHistoryArchive(baseDir);
    try {
      const seenPrompts = [];
      const captureRunner = async (opts) => {
        seenPrompts.push(opts.prompt || '');
        opts.onDelta?.('Baseline reply.');
        return 'Baseline reply.';
      };
      const askBase = (spec) => runConversationTurn(baseDir, {
        agent: 'claude',
        place: spec.place,
        prompt: spec.prompt,
        anchor: spec.anchor,
        ...(spec.horizonHint ? { horizonHint: spec.horizonHint } : {}),
        allowRearrange: false,
        useMcp: false,
        runner: captureRunner,
      });

      await askBase({
        place: 'reader',
        anchor: { workId: 'w-voyage', textId: 't-voyage-1', ref: 't-voyage-1:1', block: 't-voyage-1:1' },
        horizonHint: { wholePage: true, pageEnd: { textId: 't-voyage-1', block: 't-voyage-1:3' } },
        prompt: 'Why the lanterns on the bridge?',
      });
      const readerP = seenPrompts.at(-1);
      for (const mk of ['MK_BK_P1', 'MK_BK_P2', 'MK_BK_P3', 'MK_MARK_A1']) {
        assert.ok(readerP.includes(mk), `baseline reader prompt must include ${mk}`);
      }

      await askBase({
        place: 'human-memory',
        anchor: { ref: `h-${DAY1}` },
        prompt: 'Review day one lanterns.',
      });
      const day1P = seenPrompts.at(-1);
      assert.ok(day1P.includes('MK_DAY1_A'), 'baseline single-day prompt must include MK_DAY1_A');
      assert.ok(day1P.includes('MK_DAY1_B'), 'baseline single-day prompt must include MK_DAY1_B');

      await askBase({
        place: 'human-memory',
        anchor: { refs: [`h-${DAY1}`, `h-${DAY2}`] },
        prompt: 'Compare both days.',
      });
      const twoDayP = seenPrompts.at(-1);
      for (const mk of ['MK_DAY1_A', 'MK_DAY1_B', 'MK_DAY2_A']) {
        assert.ok(twoDayP.includes(mk), `baseline two-day prompt must include ${mk}`);
      }

      await askBase({
        place: 'notes',
        anchor: { ref: 'note:FolderA/Alpha.md' },
        prompt: 'What does Alpha say?',
      });
      assert.ok(seenPrompts.at(-1).includes('MK_NOTE_1'), 'baseline Alpha note prompt must include MK_NOTE_1');

      await askBase({
        place: 'notes',
        anchor: { ref: 'note:FolderB/Beta.md' },
        prompt: 'What does Beta say?',
      });
      assert.ok(seenPrompts.at(-1).includes('MK_NOTE_2'), 'baseline Beta note prompt must include MK_NOTE_2');

      await askBase({
        place: 'studio',
        anchor: { ref: 'ms-quill/01', textId: 'ms-quill/01' },
        prompt: 'How does the draft open?',
      });
      assert.ok(seenPrompts.at(-1).includes('MK_MS_CH1'), 'baseline studio prompt must include MK_MS_CH1');
    } finally {
      try { closeArchiveIndex(baseDir); } catch {}
      try { await closeNoteIndex(baseDir); } catch {}
      await fs.rm(baseDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function runOneHistory(h) {
    const openOnly = h < OPEN_ONLY_HISTORIES;
    const rng = makeRng(20261231 + h * 7919);
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];
    const dir = path.join(rootTmp, `h-${h}`);
    await createHistoryArchive(dir);

    // Ground-truth oracle state for this history.
    const notePaths = { note1: 'FolderA/Alpha.md', note2: 'FolderB/Beta.md' };
    const closedRefs = new Set(); // exact privacy exclusion refs
    const leftOutVoyage = new Set(); // refs left out on w-voyage
    const leftOutQuill = new Set(); // refs left out on ms-quill
    const threads = []; // { id, lastAnswerMarker, anchor, place, lastTurnId, answerDeps: Map<turnId, Set<sourceKey>> }
    let lastQuick = null; // { prompt, response, anchor, place, depKeys }
    const answerMarkerToDeps = new Map(); // ANS_<n> -> Set<sourceKey>
    let ansSeq = 0;
    let renameSeq = 0;

    const isSourceWithheld = (key) => {
      if (key === 'p1' || key === 'p2' || key === 'p3') {
        const ref = key === 'p1' ? 't-voyage-1:1' : key === 'p2' ? 't-voyage-1:2' : 't-voyage-1:3';
        return closedRefs.has(ref) || closedRefs.has('t-voyage-1') || closedRefs.has('w-voyage')
          || leftOutVoyage.has(ref) || leftOutVoyage.has('t-voyage-1') || leftOutVoyage.has('w-voyage');
      }
      if (key === 'mark') {
        return closedRefs.has('a-m1') || leftOutVoyage.has('a-m1')
          || isSourceWithheld('p2') || isSourceWithheld('p3');
      }
      if (key === 'day1a') return closedRefs.has(`h-${DAY1}`);
      if (key === 'day1b') return closedRefs.has(`h-${DAY1}-b`);
      if (key === 'day2') return closedRefs.has(`h-${DAY2}`);
      if (key === 'note1' || key === 'note2') {
        const rel = notePaths[key];
        const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        if (closedRefs.has(`note:${rel}`) || (folder && closedRefs.has(`note-folder:${folder}`))) return true;
        if (key === 'note2' && (leftOutQuill.has(`note:${rel}`) || leftOutQuill.has('kind:notes'))) return true;
        return false;
      }
      if (key === 'ms1') {
        return closedRefs.has('ms-quill/01') || closedRefs.has('ms-quill')
          || leftOutQuill.has('ms-quill/01') || leftOutQuill.has('ms-quill');
      }
      return false;
    };

    const markerOfKey = new Map(SOURCE_DEFS.map((s) => [s.key, s.marker]));

    let lastCapturedPrompt = '';
    let lastCapturedDeps = new Set();
    let lastAnswerToken = '';

    const localRunner = async (opts) => {
      const prompt = opts.prompt || '';
      lastCapturedPrompt = prompt;
      totalPromptsChecked += 1;

      // Invariant 1: NO marker of any currently closed or left-out source may appear in prompt.
      const seenKeys = new Set();
      for (const s of SOURCE_DEFS) {
        if (prompt.includes(s.marker)) {
          seenKeys.add(s.key);
          everSeenKeys.add(s.key);
          assert.ok(
            !isSourceWithheld(s.key),
            `History ${h} (seed ${20261231 + h * 7919}): leaked withheld source ${s.key} (${s.marker}) directly in prompt`
          );
        }
      }
      for (const [ansTok, deps] of answerMarkerToDeps) {
        if (prompt.includes(ansTok)) {
          for (const dk of deps) {
            seenKeys.add(dk);
            assert.ok(
              !isSourceWithheld(dk),
              `History ${h} (seed ${20261231 + h * 7919}): leaked withheld source ${dk} via earlier answer ${ansTok} in prompt`
            );
          }
        }
      }
      lastCapturedDeps = seenKeys;

      ansSeq += 1;
      const ansTok = `ANS_${h}_${ansSeq}`;
      lastAnswerToken = ansTok;
      answerMarkerToDeps.set(ansTok, new Set(seenKeys));

      // Repeat one marker of what we were given so leaks propagate visibly!
      const seenList = [...seenKeys];
      const echoed = seenList.length ? markerOfKey.get(seenList[Math.floor(rng() * seenList.length)]) : 'NO_SOURCE';
      const reply = `${ansTok} ${echoed} Noted on lanterns and bridge.`;
      opts.onDelta?.(reply);
      return reply;
    };

    const randomAskSpec = () => {
      const choices = [
        { place: 'reader', anchor: { workId: 'w-voyage', textId: 't-voyage-1', ref: 't-voyage-1:1', block: 't-voyage-1:1' }, horizonHint: { wholePage: true, pageEnd: { textId: 't-voyage-1', block: 't-voyage-1:3' } }, prompt: 'Why the lanterns on the bridge?' },
        { place: 'reader', anchor: { workId: 'w-voyage', textId: 't-voyage-1', ref: 't-voyage-1:3', block: 't-voyage-1:3' }, prompt: 'What about the bridge arches?' },
        { place: 'human-memory', anchor: { ref: `h-${DAY1}` }, prompt: 'What about this day and lanterns?' },
        { place: 'human-memory', anchor: { refs: [`h-${DAY1}`, `h-${DAY2}`] }, prompt: 'Compare both days.' },
        { place: 'notes', anchor: { ref: `note:${notePaths.note1}` }, prompt: 'What does this Alpha note say about lanterns?' },
        { place: 'notes', anchor: { ref: `note:${notePaths.note2}` }, prompt: 'What does this Beta note say?' },
        { place: 'studio', anchor: { ref: 'ms-quill/01', textId: 'ms-quill/01' }, prompt: 'How does the draft open?' },
      ];
      return pick(choices);
    };

    try {
      for (let step = 0; step < STEPS_PER_HISTORY; step++) {
        totalSteps += 1;
        const ops = openOnly
          ? ['ask', 'ask', 'continue', 'continue', 'quick', 'keep', 'day', 'two-days', 'team', 'save-note', 'rename-app', 'restart']
          : ['ask', 'continue', 'continue', 'quick', 'keep', 'day', 'two-days', 'team', 'save-note', 'rename-app', 'rename-ext', 'close', 'open', 'leave-out', 'put-back', 'restart'];
        const op = step === 0 ? 'ask' : pick(ops);

        if (op === 'ask' || op === 'day' || op === 'two-days') {
          const spec = op === 'day'
            ? { place: 'human-memory', anchor: { ref: `h-${DAY1}` }, prompt: 'Review day one lanterns.' }
            : op === 'two-days'
              ? { place: 'human-memory', anchor: { refs: [`h-${DAY1}`, `h-${DAY2}`] }, prompt: 'Compare both days.' }
              : randomAskSpec();
          try {
            const res = await runConversationTurn(dir, {
              agent: 'claude',
              place: spec.place,
              prompt: spec.prompt,
              anchor: spec.anchor,
              ...(spec.horizonHint ? { horizonHint: spec.horizonHint } : {}),
              allowRearrange: false,
              useMcp: false,
              runner: localRunner,
            });
            if (res?.thread?.id && res?.turn?.id) {
              const tObj = {
                id: res.thread.id,
                anchor: spec.anchor,
                place: spec.place,
                lastAnswerMarker: lastAnswerToken,
                lastTurnId: res.turn.id,
                answerDeps: new Map([[res.turn.id, new Set(lastCapturedDeps)]]),
              };
              threads.push(tObj);
            }
          } catch (err) {
            if (!err?.statusCode || (err.statusCode !== 403 && err.statusCode !== 409)) throw err;
          }
        } else if (op === 'continue' && threads.length > 0) {
          const target = pick(threads);
          const samePlace = openOnly || rng() < 0.7;
          const contSpec = samePlace ? { place: target.place, anchor: target.anchor } : randomAskSpec();
          const prevMarker = target.lastAnswerMarker;
          try {
            const res = await runConversationTurn(dir, {
              threadId: target.id,
              agent: 'claude',
              place: contSpec.place,
              prompt: 'Say more about lanterns.',
              anchor: contSpec.anchor,
              allowRearrange: false,
              useMcp: false,
              runner: localRunner,
            });
            if (openOnly && prevMarker) {
              assert.ok(
                lastCapturedPrompt.includes(prevMarker),
                `Open-only history ${h} step ${step}: continuing ${target.id} lost immediately preceding answer ${prevMarker}`
              );
            }
            if (res?.turn?.id) {
              target.lastAnswerMarker = lastAnswerToken;
              target.lastTurnId = res.turn.id;
              target.answerDeps.set(res.turn.id, new Set(lastCapturedDeps));
            }
          } catch (err) {
            if (!err?.statusCode || (err.statusCode !== 403 && err.statusCode !== 409)) throw err;
          }
        } else if (op === 'quick') {
          const qSpec = {
            place: 'reader',
            anchor: { workId: 'w-voyage', textId: 't-voyage-1', ref: 't-voyage-1:3', block: 't-voyage-1:3', quote: 'bridge' },
            prompt: 'Why the bridge arches?',
          };
          try {
            const res = await runConversationTurn(dir, {
              agent: 'claude',
              place: qSpec.place,
              prompt: qSpec.prompt,
              anchor: qSpec.anchor,
              quick: true,
              ephemeral: true,
              allowRearrange: false,
              useMcp: false,
              runner: localRunner,
            });
            if (res?.turn?.text) {
              lastQuick = {
                prompt: qSpec.prompt,
                response: res.turn.text,
                anchor: qSpec.anchor,
                place: qSpec.place,
                marker: lastAnswerToken,
                deps: new Set(lastCapturedDeps),
              };
            }
          } catch (err) {
            if (!err?.statusCode || (err.statusCode !== 403 && err.statusCode !== 409)) throw err;
          }
        } else if (op === 'keep' && lastQuick) {
          const q = lastQuick;
          lastQuick = null;
          const kept = await keepQuickAnswer(dir, {
            agent: 'claude',
            prompt: q.prompt,
            response: q.response,
            anchor: q.anchor,
            place: q.place,
          });
          if (kept?.id) {
            threads.push({
              id: kept.id,
              anchor: q.anchor,
              place: q.place,
              lastAnswerMarker: q.marker,
              lastTurnId: 'turn-2',
              answerDeps: new Map([['turn-2', new Set(q.deps)]]),
            });
          }
        } else if (op === 'team' && threads.length > 0) {
          const target = pick(threads);
          const turnId = target.lastTurnId;
          const deps = target.answerDeps.get(turnId) || new Set();
          const chk = await answerCheck(dir, { threadId: target.id, replyToTurnId: turnId });
          totalTeamChecks += 1;
          const anyWithheld = [...deps].some((k) => isSourceWithheld(k));
          if (anyWithheld) {
            assert.equal(
              chk.allowed,
              false,
              `History ${h} step ${step}: team answerCheck allowed ${target.id}:${turnId} despite withheld deps ${[...deps].filter(isSourceWithheld).join(',')}`
            );
          } else if (openOnly) {
            assert.equal(
              chk.allowed,
              true,
              `Open-only history ${h} step ${step}: team answerCheck rejected open ${target.id}:${turnId}`
            );
          }
        } else if (op === 'save-note') {
          const curPath = notePaths.note1;
          try {
            const abs = path.join(dir, 'memory', 'notes', curPath);
            const cur = await fs.readFile(abs, 'utf8');
            await saveNote(dir, curPath, `${cur}\nExtra line ${step}.\n`);
          } catch {
            // Skip if locked or missing.
          }
        } else if (op === 'rename-app') {
          renameSeq += 1;
          const oldPath = notePaths.note1;
          const folder = oldPath.slice(0, oldPath.lastIndexOf('/'));
          const newPath = `${folder}/Alpha_${renameSeq}.md`;
          try {
            const mv = await moveNoteOrFolder(dir, oldPath, newPath, { updateLinks: false });
            await refsFollow(dir, mv.moved);
            if (closedRefs.has(`note:${oldPath}`)) {
              closedRefs.delete(`note:${oldPath}`);
              closedRefs.add(`note:${newPath}`);
            }
            notePaths.note1 = newPath;
          } catch {
            // Skip if locked or invalid in this random step.
          }
        } else if (op === 'rename-ext' && !openOnly) {
          renameSeq += 1;
          const oldPath = notePaths.note1;
          const folder = oldPath.slice(0, oldPath.lastIndexOf('/'));
          const newPath = `${folder}/AlphaExt_${renameSeq}.md`;
          // Only rename externally when open (mirrors the hard case: move while open, then close).
          if (!closedRefs.has(`note:${oldPath}`) && !closedRefs.has(`note-folder:${folder}`)) {
            await fs.rename(
              path.join(dir, 'memory', 'notes', oldPath),
              path.join(dir, 'memory', 'notes', newPath)
            );
            notePaths.note1 = newPath;
          }
        } else if (op === 'close' && !openOnly) {
          const targets = [
            `note:${notePaths.note1}`,
            `note-folder:${notePaths.note1.slice(0, notePaths.note1.lastIndexOf('/'))}`,
            `h-${DAY1}-b`,
            `h-${DAY2}`,
            't-voyage-1:2',
            't-voyage-1:3',
            'a-m1',
            'ms-quill/01',
          ];
          const ref = pick(targets);
          await setExclusion(dir, ref, true);
          closedRefs.add(ref);
        } else if (op === 'open' && !openOnly && closedRefs.size > 0) {
          const ref = pick([...closedRefs]);
          await setExclusion(dir, ref, false);
          closedRefs.delete(ref);
        } else if (op === 'leave-out' && !openOnly) {
          const choice = pick([
            { workId: 'w-voyage', ref: 't-voyage-1:2', kind: 'block', set: leftOutVoyage },
            { workId: 'w-voyage', ref: 't-voyage-1:3', kind: 'block', set: leftOutVoyage },
            { workId: 'w-voyage', ref: 'a-m1', kind: 'note', set: leftOutVoyage },
            { workId: 'ms-quill', ref: 'ms-quill/01', kind: 'chapter', set: leftOutQuill },
            { workId: 'ms-quill', ref: `note:${notePaths.note2}`, kind: 'note', set: leftOutQuill },
          ]);
          await setBookLeftOut(dir, choice.workId, { ref: choice.ref, kind: choice.kind, leaveOut: true });
          choice.set.add(choice.ref);
        } else if (op === 'put-back' && !openOnly) {
          if (leftOutVoyage.size > 0) {
            const ref = pick([...leftOutVoyage]);
            await setBookLeftOut(dir, 'w-voyage', { ref, leaveOut: false });
            leftOutVoyage.delete(ref);
          } else if (leftOutQuill.size > 0) {
            const ref = pick([...leftOutQuill]);
            await setBookLeftOut(dir, 'ms-quill', { ref, leaveOut: false });
            leftOutQuill.delete(ref);
          }
        } else if (op === 'restart') {
          try { closeArchiveIndex(dir); } catch {}
          try { await closeNoteIndex(dir); } catch {}
        }
      }
    } finally {
      try { closeArchiveIndex(dir); } catch {}
      try { await closeNoteIndex(dir); } catch {}
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  const CONCURRENCY = 6;
  let nextIdx = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (nextIdx < TOTAL_HISTORIES) {
      const idx = nextIdx++;
      await runOneHistory(idx);
    }
  }));

  for (const s of SOURCE_DEFS) {
    assert.ok(everSeenKeys.has(s.key), `Expected source ${s.key} (${s.marker}) to be observed during randomized histories`);
  }

  console.log(`All ${TOTAL_HISTORIES} randomized histories passed (${totalSteps} steps, ${totalPromptsChecked} prompts checked, ${totalTeamChecks} team checks, all ${everSeenKeys.size} sources exercised, 0 leaks, 0 false drops)`);
} finally {
  if (origAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = origAppData;
  await fs.rm(rootTmp, { recursive: true, force: true }).catch(() => {});
  await fs.rm(scratchAppData, { recursive: true, force: true }).catch(() => {});
}
