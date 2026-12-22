#!/usr/bin/env node
// Comprehensive test suite for Alexandria "while you write" (connections 6):
//   - Offline retrieval across books, Reader notes, memories, and linked notes
//   - Silence as the normal state on short/boilerplate/unrelated paragraphs
//   - Honest offline relation classification (earlier / agrees / null — NEVER contradicts offline)
//   - Suppression of already-quoted ax-quote blocks, dismissed refs, bare highlights, agent turns,
//     boilerplate chapters, and draft manuscripts
//   - Exact verbatim UTF-16 quote offsets (including linked-note front matter & comment stripping)
//   - Pre-existing passage vector lookup (connections-cache.json) without synchronous rebuilds
//   - Opt-in agent judgement strictly gated by mode, daily ceiling, privacy exclusions (on both
//     draft and archive sides), outbound logging, and isolated-CLI enforcement
//   - Live HTTP endpoint POST /api/connections/while-writing + 500-book speed check (< 100 ms)

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

import { startServer } from '../server/index.mjs';
import {
  closeArchiveIndex,
  ensureArchiveLayout,
  loadArchive,
  retainArchiveIndex,
  releaseArchiveIndex,
} from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { listOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';
import { buildUnitEmbeddings } from '../server/connections/embeddings.mjs';
import { extractArchiveUnits } from '../server/connections/units.mjs';
import {
  getDiscoverySettings,
  updateDiscoverySettings,
} from '../server/connections/store.mjs';
import {
  findWhileWriting,
  parseDraftParagraph,
} from '../server/connections/while-writing.mjs';
import {
  resetConnectionsTestHooks,
  setConnectionsTestHooks,
} from '../server/routes/connections.mjs';
import { generateSyntheticArchive } from '../scripts/seed-generator.mjs';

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

async function writeBook(archiveDir, { id, title, author, year, chapters }) {
  const bookDir = path.join(archiveDir, 'books', id);
  const textIds = [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const n = i + 1;
    const textId = ch.id || `t-${id.replace(/^w-/, '')}-${n}`;
    textIds.push(textId);
    const fileName = `${String(n).padStart(3, '0')}.json`;
    await atomicWriteJson(path.join(bookDir, 'text', fileName), {
      id: textId,
      workId: id,
      n,
      title: ch.title || `Chapter ${n}`,
      short: ch.short || ch.title || `Chapter ${n}`,
      label: ch.title || `Chapter ${n}`,
      form: ch.form || 'prose',
      blocks: (ch.blocks || []).map((b, bi) => (
        typeof b === 'string'
          ? { id: `${textId}:${bi + 1}`, n: bi + 1, kind: 'p', text: b }
          : { id: b.id || `${textId}:${bi + 1}`, n: bi + 1, kind: b.kind || 'p', text: b.text }
      )),
      footnotes: (ch.footnotes || []).map((fn, fi) => ({
        id: fn.id || `${textId}:fn${fi + 1}`,
        mark: fn.mark || String(fi + 1),
        paragraphs: Array.isArray(fn.paragraphs) ? fn.paragraphs : [fn.text],
      })),
    });
  }
  await atomicWriteJson(path.join(bookDir, 'meta.json'), {
    id,
    title,
    short: title,
    author,
    year,
    acquired: '2026-12-21',
    textIds,
  });
}

function authedFetch(server, url, init = {}) {
  const headers = { ...(init.headers || {}), 'X-Alexandria-Token': server.token };
  return fetch(url, { ...init, headers });
}

async function run() {
  const tmpArch = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ww-unit-'));
  const tmpBig = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-ww-500-'));
  let srv = null;
  let bigSrv = null;

  try {
    await ensureArchiveLayout(tmpArch);

    // Seed rich test archive covering books, Reader notes, memories, correspondent letters,
    // agent turns, manuscripts, and linked notes (with front matter & comments).
    const browneBlock =
      'But the iniquity of oblivion blindly scattereth her poppy, and deals with the memory of men without distinction to merit of perpetuity. Who can but pity the founder of the pyramids, when monuments and urns outlast the very names they were built to keep?';
    const phaedrusBlock =
      'Writing is not a remedy for memory, but a poison that induces forgetfulness in the souls of learners, who trust external written characters rather than calling knowledge up from within themselves.';
    const darwinBlock =
      'The inhabitants of oceanic islands generally bear the closest affinity to those of the nearest mainland continent, because colonists migrated across narrow sea barriers and gradually underwent modification by natural selection.';

    await writeBook(tmpArch, {
      id: 'w-urn-burial',
      title: 'Urn-Burial',
      author: 'Thomas Browne',
      year: 1658,
      chapters: [
        {
          id: 't-urn-burial-1',
          title: 'Introduction',
          blocks: [
            'Edited by John Doe. In this edition our notes explain the literary history of Thomas Browne and his seventeenth century treatise.',
            'Thomas Browne wrote his works of antiquarian prose in Norwich.',
          ],
        },
        {
          id: 't-urn-burial-5',
          title: 'Chapter V',
          blocks: [browneBlock],
          footnotes: [
            {
              id: 't-urn-burial-5:fn1',
              mark: '1',
              text: 'Thomas Browne refers here to ancient funerary customs described by Pliny.',
            },
          ],
        },
      ],
    });

    await writeBook(tmpArch, {
      id: 'w-phaedrus',
      title: 'Phaedrus',
      author: 'Plato',
      year: -370,
      chapters: [
        {
          id: 't-phaedrus-1',
          title: 'The Myth of Theuth',
          blocks: [phaedrusBlock],
        },
      ],
    });

    await writeBook(tmpArch, {
      id: 'w-origin',
      title: 'On the Origin of Species',
      author: 'Charles Darwin',
      year: 1859,
      chapters: [
        {
          id: 't-origin-12',
          title: 'Geographical Distribution',
          blocks: [darwinBlock],
        },
      ],
    });

    // Reader notes: one genuine written note, one bare unannotated highlight
    const readerNoteText =
      '  Archival ledgers and marginal glossaries preserve institutional memory far longer than spoken oaths, yet clerks forget why those classifications were invented.';
    const bareHighlightQuote =
      'Baroque celestial astrolabes calibrated meridian angles for nocturnal maritime navigation across uncharted archipelagos.';
    await atomicWriteFile(
      path.join(tmpArch, 'notes', 'w-urn-burial.jsonl'),
      [
        JSON.stringify({
          id: 'a-101',
          date: '2025-04-12',
          kind: 'note',
          workId: 'w-urn-burial',
          textId: 't-urn-burial-5',
          target: 't-urn-burial-5:1',
          quote: 'iniquity of oblivion',
          note: readerNoteText,
        }),
        JSON.stringify({
          id: 'a-102',
          date: '2025-04-13',
          kind: 'highlight',
          workId: 'w-urn-burial',
          textId: 't-urn-burial-5',
          target: 't-urn-burial-5:1',
          quote: bareHighlightQuote,
          note: '',
        }),
      ].join('\n') + '\n',
      'utf8'
    );

    // Human memory, correspondent letter, and conversation containing an agent turn
    await atomicWriteFile(
      path.join(tmpArch, 'memory', 'yours', '2024-09-03-quarry-ledger.md'),
      [
        '---',
        'id: h-2024-09-03',
        'date: 2024-09-03',
        'title: Limestone quarry ledger',
        'kind: journal',
        '---',
        '',
        'Every limestone quarry records abandoned mason marks along weathered galleries where winter frost splits old chisel grooves across forgotten benches.',
      ].join('\n'),
      'utf8'
    );
    await atomicWriteFile(
      path.join(tmpArch, 'memory', 'yours', '2024-10-14-elena-letter.md'),
      [
        '---',
        'id: h-2024-10-14',
        'date: 2024-10-14',
        'title: Letter from Elena on botanical herbaria',
        'kind: letter',
        'voice: correspondent',
        'with: Elena Rostova',
        '---',
        '',
        'Pressed alpine botanical specimens mounted on linen herbarium sheets retain fragile pigment traces long after alpine meadows vanish beneath reservoirs.',
      ].join('\n'),
      'utf8'
    );
    await atomicWriteFile(
      path.join(tmpArch, 'memory', 'yours', '2025-02-01-agent-chat.md'),
      [
        '---',
        'id: h-2025-02-01',
        'date: 2025-02-01',
        'title: Dialogue on porcelain glazes',
        'kind: conversation',
        'turns:',
        '  - who: claude',
        '    text: Celadon stoneware kiln atmospheres reduce ferric oxides into translucent jadeite vitrification across high-fired porcelain vessels.',
        '---',
        '',
        'Short opening question.',
      ].join('\n'),
      'utf8'
    );

    // Linked notes (public + private folder + hidden comments & front matter)
    await ensureDir(path.join(tmpArch, 'memory', 'notes', 'reading'));
    await ensureDir(path.join(tmpArch, 'memory', 'notes', 'private'));

    const publicLinkedRaw = [
      '---',
      'title: Harbor Soundings',
      'date: 2024-06-15',
      'secret_yaml: xylophone_quartz_zephyr_frontmatter',
      '---',
      '',
      '<!-- hidden_comment_token_cobalt_labyrinthine_chimera -->',
      '',
      'Leadline hydrographic soundings along tidal estuaries reveal buried shoals and shifting sandbars long before charts register coastal erosion.',
      '',
      '%% obsidian_hidden_token_vermilion_pendulum %%',
      '',
      'Harbor pilots trusted hemp depth lines coated in tallow to read mud, shell, and gravel across foggy channels.',
    ].join('\n');
    await atomicWriteFile(
      path.join(tmpArch, 'memory', 'notes', 'reading', 'soundings.md'),
      publicLinkedRaw,
      'utf8'
    );

    const privateLinkedRaw = [
      '---',
      'title: Private Ledger',
      'date: 2024-07-02',
      '---',
      '',
      'Acoustic resonance inside cedar cello soundboxes depends on asymmetric bass-bar tension and aged spruce varnish elasticity over decades.',
    ].join('\n');
    await atomicWriteFile(
      path.join(tmpArch, 'memory', 'notes', 'private', 'cello.md'),
      privateLinkedRaw,
      'utf8'
    );

    // Manuscript (must NEVER be echoed back as a match!)
    await ensureDir(path.join(tmpArch, 'manuscripts', 'ms-essay'));
    await atomicWriteJson(path.join(tmpArch, 'manuscripts', 'ms-essay', 'manuscript.json'), {
      id: 'ms-essay',
      title: 'Working Essay',
      kind: 'essay',
      chapters: [{ n: 1, title: 'Draft One', file: '01-draft.md' }],
    });
    await atomicWriteFile(
      path.join(tmpArch, 'manuscripts', 'ms-essay', '01-draft.md'),
      'Chronometric escapements inside brass observatory pendulums compensate thermal expansion using bi-metallic mercury compensation tubes.\n',
      'utf8'
    );

    // 1. Silence on empty, short, heading-only, and unrelated everyday paragraphs
    await check('silence is the normal state for short, heading, and unrelated paragraphs', async () => {
      for (const para of [
        '',
        '   ',
        '# Chapter Two',
        'A brief five word note.',
        'On Tuesday afternoon I walked across the bridge, bought hot tea near the station, and hung my damp wool coat beside the doorway.',
      ]) {
        const res = await findWhileWriting(tmpArch, { paragraph: para, manuscriptId: 'ms-essay' });
        assert.equal(res.silent, true, `Expected silence for: "${para}" (got ${JSON.stringify(res.items)})`);
        assert.equal(res.items.length, 0);
        assert.equal(res.judged, false);
      }
    });

    // 2. Verbatim echo ("said it first") -> 'earlier' with exact offsets
    await check('detects earlier verbatim phrasing in a book with exact offsets and relation earlier', async () => {
      const res = await findWhileWriting(tmpArch, {
        paragraph: 'We build monuments hoping our names survive, yet the iniquity of oblivion blindly scattereth her poppy over every ambition.',
        manuscriptId: 'ms-essay',
      });
      assert.equal(res.silent, false);
      assert.equal(res.judged, false);
      assert.ok(res.items.length >= 1 && res.items.length <= 2);
      const top = res.items[0];
      assert.equal(top.ref, 't-urn-burial-5:1');
      assert.equal(top.kind, 'book');
      assert.equal(top.provenance, 'book');
      assert.equal(top.author, 'Thomas Browne');
      assert.equal(top.relation, 'earlier');
      assert.equal(top.open, '#reader/t-urn-burial-5?at=t-urn-burial-5:1');
      assert.equal(browneBlock.slice(top.start, top.end), top.quote);
    });

    // 3. Non-lexical conceptual parallel (zero shared content words!)
    await check('detects zero-shared-word conceptual parallel (furniture/possessions <-> Browne urns/monuments)', async () => {
      const res = await findWhileWriting(tmpArch, {
        paragraph: 'People spend their whole lives accumulating furniture, heirlooms, and houses, only for those encumbered belongings to outlive the vanity that gathered them.',
        manuscriptId: 'ms-essay',
      });
      assert.equal(res.silent, false, 'Expected conceptual match against Urn-Burial');
      const top = res.items[0];
      assert.equal(top.workId, 'w-urn-burial');
      assert.notEqual(top.relation, 'contradicts', 'Offline matching must never claim contradicts');
      assert.equal(top.judged, false);
      assert.equal(browneBlock.slice(top.start, top.end), top.quote);
    });

    // 4. Suppression of already-quoted ax-quote blocks and dismissedRefs
    await check('suppresses passages already cited with ax-quote or listed in dismissedRefs', async () => {
      const withQuoteTag =
        'Browne observes that "the iniquity of oblivion blindly scattereth her poppy" [@browne1658] <!-- ax-quote work="w-urn-burial" text="t-urn-burial-5" block="t-urn-burial-5:1" start="8" end="68" --> across all human monuments.';
      const parsed = parseDraftParagraph(withQuoteTag);
      assert.ok(parsed.citedBlocks.has('t-urn-burial-5:1'));

      const res1 = await findWhileWriting(tmpArch, { paragraph: withQuoteTag, manuscriptId: 'ms-essay' });
      assert.ok(!res1.items.some((x) => x.ref === 't-urn-burial-5:1'), 'Already-quoted block must be suppressed');

      const res2 = await findWhileWriting(tmpArch, {
        paragraph: 'We build monuments hoping our names survive, yet the iniquity of oblivion blindly scattereth her poppy over every ambition.',
        dismissedRefs: ['t-urn-burial-5:1'],
      });
      assert.ok(!res2.items.some((x) => x.ref === 't-urn-burial-5:1'), 'Dismissed ref must be suppressed');

      // Windows backslash & mixed-case dismissedRef for linked notes must also suppress
      const res3 = await findWhileWriting(tmpArch, {
        paragraph: 'Leadline hydrographic soundings along tidal estuaries reveal buried shoals and shifting sandbars long before charts register coastal erosion.',
        dismissedRefs: ['note:Reading\\Soundings.md'],
      });
      assert.ok(!res3.items.some((x) => x.ref === 'note:reading/soundings.md'), 'Backslash/case-variant dismissed linked note must be suppressed');
    });

    // 5. Reader notes, memories, correspondent attribution, no bare highlights, no agent turns, no manuscripts
    await check('surfaces Reader notes, memories, and correspondent letters with accurate attribution and skips bare highlights, agent turns, and drafts', async () => {
      const noteRes = await findWhileWriting(tmpArch, {
        paragraph: 'Archival ledgers and marginal glossaries sustain institutional memory much longer than spoken oaths, even after clerks forget their original classifications.',
      });
      assert.equal(noteRes.silent, false);
      assert.equal(noteRes.items[0].ref, 'a-101');
      assert.equal(noteRes.items[0].kind, 'note');
      assert.equal(noteRes.items[0].provenance, 'human');
      assert.equal(noteRes.items[0].author, 'You');
      assert.equal(readerNoteText.slice(noteRes.items[0].start, noteRes.items[0].end), noteRes.items[0].quote);

      // Bare highlight without user note must NOT be surfaced as "You"
      const bareRes = await findWhileWriting(tmpArch, {
        paragraph: 'Baroque celestial astrolabes calibrated meridian angles for nocturnal maritime navigation across uncharted archipelagos.',
      });
      assert.equal(bareRes.silent, true, 'Bare unannotated highlight must not surface as a user note');

      // Human memory
      const memRes = await findWhileWriting(tmpArch, {
        paragraph: 'Each weathered limestone quarry keeps abandoned mason marks along cold galleries where winter frost splits old chisel grooves across forgotten benches.',
      });
      assert.equal(memRes.silent, false);
      assert.equal(memRes.items[0].ref, 'h-2024-09-03');
      assert.equal(memRes.items[0].kind, 'memory');
      assert.equal(memRes.items[0].provenance, 'human');
      assert.equal(memRes.items[0].author, 'You');

      // Correspondent letter keeps correspondent attribution (never "You")
      const corrRes = await findWhileWriting(tmpArch, {
        paragraph: 'Pressed alpine botanical specimens mounted on linen herbarium sheets preserve fragile pigment traces long after alpine meadows vanish.',
      });
      assert.equal(corrRes.silent, false);
      assert.equal(corrRes.items[0].ref, 'h-2024-10-14');
      assert.equal(corrRes.items[0].provenance, 'correspondent');
      assert.equal(corrRes.items[0].author, 'Elena Rostova');

      // Agent turn in memory conversation must NOT be surfaced
      const agentTurnRes = await findWhileWriting(tmpArch, {
        paragraph: 'Celadon stoneware kiln atmospheres reduce ferric oxides into translucent jadeite vitrification across high-fired porcelain vessels.',
      });
      assert.equal(agentTurnRes.silent, true, 'Agent conversation turn must not be surfaced');

      // Draft manuscript must NOT echo itself
      const draftSelfRes = await findWhileWriting(tmpArch, {
        paragraph: 'Chronometric escapements inside brass observatory pendulums compensate thermal expansion using bi-metallic mercury compensation tubes.',
        manuscriptId: 'ms-essay',
      });
      assert.equal(draftSelfRes.silent, true, 'Draft manuscript must not be returned as an archive match');
    });

    // 6. Linked notes: exact raw file offsets, comment & front matter stripping
    await check('surfaces linked notes with exact UTF-16 file offsets and ignores front matter and comments', async () => {
      const lnRes = await findWhileWriting(tmpArch, {
        paragraph: 'Leadline hydrographic soundings along tidal estuaries uncover buried shoals and shifting sandbars well before printed charts show coastal erosion.',
      });
      assert.equal(lnRes.silent, false);
      const top = lnRes.items[0];
      assert.equal(top.ref, 'note:reading/soundings.md');
      assert.equal(top.kind, 'linked-note');
      assert.equal(top.provenance, 'human');
      assert.equal(top.author, 'You');
      assert.equal(top.folder, 'reading');
      assert.equal(top.open, '#human-memory/n/reading/soundings.md');
      assert.equal(publicLinkedRaw.slice(top.start, top.end), top.quote);
      assert.ok(!top.quote.includes('hidden_comment_token'), 'HTML comment must not appear in quote');
      assert.ok(!top.quote.includes('obsidian_hidden_token'), 'Obsidian comment must not appear in quote');
      assert.ok(!top.quote.includes('xylophone_quartz'), 'YAML front matter must not appear in quote');

      // Hidden YAML/comment words alone must stay completely silent
      const hiddenRes = await findWhileWriting(tmpArch, {
        paragraph: 'Searching specifically for xylophone_quartz_zephyr_frontmatter and hidden_comment_token_cobalt_labyrinthine_chimera and obsidian_hidden_token_vermilion_pendulum should stay silent.',
      });
      assert.equal(hiddenRes.silent, true, 'Front matter and comments must never trigger matches');
    });

    // 7. Contradiction honesty: offline NEVER returns 'contradicts' and never falsely stamps 'agrees'
    await check('offline mode never claims contradicts (and leaves polarity tension unlabeled)', async () => {
      const contraPara =
        'External written characters never weaken human memory; on the contrary, writing is a remedy that fortifies recollection and prevents forgetfulness in the souls of learners.';
      const res = await findWhileWriting(tmpArch, { paragraph: contraPara });
      assert.equal(res.silent, false);
      assert.equal(res.items[0].ref, 't-phaedrus-1:1');
      assert.equal(res.items[0].judged, false);
      assert.equal(res.items[0].relation, null, `Expected null offline relation on tension, got ${res.items[0].relation}`);
    });

    // 8. Opt-in agent judgement: mode off, ceiling, privacy exclusions (book, note folder, manuscript), and real 'contradicts'
    await check('agent judgement respects mode off, ceiling, privacy exclusions on both sides, outbound logging, and enables contradicts only when judged', async () => {
      const contraPara =
        'External written characters never weaken human memory; on the contrary, writing is a remedy that fortifies recollection and prevents forgetfulness in the souls of learners.';

      let calls = 0;
      const mockRunner = async ({ prompt }) => {
        calls++;
        assert.ok(prompt.includes('Writing is not a remedy for memory'), 'Prompt should include only the archive passage');
        assert.ok(!prompt.includes('xylophone_quartz'), 'Prompt must not leak unrelated archive data');
        return JSON.stringify({
          relevant: true,
          relation: 'contradicts',
          quote: 'Writing is not a remedy for memory, but a poison that induces forgetfulness in the souls of learners',
        });
      };

      // Mode is 'off' by default -> ZERO calls (even when asked: true)!
      const offRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/01',
        judge: true,
        asked: true,
        runner: mockRunner,
      });
      assert.equal(calls, 0, 'mode: off must make zero agent calls');
      assert.equal(offRes.judged, false);
      assert.equal(offRes.agentSkippedReason, 'mode-off');
      assert.notEqual(offRes.items[0]?.relation, 'contradicts');

      // Mode 'ask' disallows unasked judgement (judge: true without asked: true) -> ZERO calls!
      await updateDiscoverySettings(tmpArch, { mode: 'ask', ceiling: 1 });
      const unaskedInAskRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/01',
        judge: true,
        runner: mockRunner,
      });
      assert.equal(calls, 0, 'mode: ask must disallow unasked while-writing judgement');
      assert.equal(unaskedInAskRes.judged, false);
      assert.equal(unaskedInAskRes.agentSkippedReason, 'unasked-disallowed');
      assert.notEqual(unaskedInAskRes.items[0]?.relation, 'contradicts');

      // Mode 'daily' on battery with respectBattery: true disallows unasked judgement -> ZERO calls!
      await updateDiscoverySettings(tmpArch, { mode: 'daily', ceiling: 1, respectBattery: true });
      const batteryRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/01',
        judge: true,
        powerProbe: async () => ({ onBattery: true, source: 'test' }),
        runner: mockRunner,
      });
      assert.equal(calls, 0, 'Unasked while-writing judgement must pause on battery when respectBattery is true');
      assert.equal(batteryRes.judged, false);
      assert.equal(batteryRes.agentSkippedReason, 'battery');
      assert.notEqual(batteryRes.items[0]?.relation, 'contradicts');

      // Mode 'daily' on mains power with ceiling 1 -> agent judges once and returns 'contradicts'
      const judgedRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/01',
        judge: true,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: mockRunner,
      });
      assert.equal(calls, 1, 'Expected exactly 1 agent call');
      assert.equal(judgedRes.judged, true);
      assert.ok(judgedRes.items.length >= 1 && judgedRes.items.length <= 5);
      assert.equal(judgedRes.items[0].relation, 'contradicts');
      assert.equal(judgedRes.items[0].agent, 'claude');
      assert.equal(
        phaedrusBlock.slice(judgedRes.items[0].start, judgedRes.items[0].end),
        judgedRes.items[0].quote
      );
      if (judgedRes.items.length > 1) {
        assert.equal(judgedRes.items[1].judged, false, 'Ceiling of 1 must leave remaining items unjudged');
        assert.notEqual(judgedRes.items[1].relation, 'contradicts');
      }

      // Verify outbound privacy ledger recorded the call
      const outbound = await listOutbound(tmpArch, { limit: 10 });
      assert.ok(outbound.some((r) => r.purpose === 'while-writing' && r.place === 'studio'));

      // Daily ceiling (1) is now reached -> second judge call makes ZERO agent calls
      const ceilRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/01',
        judge: true,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: mockRunner,
      });
      assert.equal(calls, 1, 'Daily ceiling must prevent further agent calls');
      assert.equal(ceilRes.judged, false);
      assert.equal(ceilRes.agentSkippedReason, 'ceiling');
      assert.notEqual(ceilRes.items[0]?.relation, 'contradicts');

      // Raise ceiling and test agent returning relevant:false on every candidate -> silence
      await updateDiscoverySettings(tmpArch, { ceiling: 10 });
      const callsBeforeSilent = calls;
      const silentJudgeRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        judge: true,
        maxJudge: 3,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: async () => {
          calls++;
          return JSON.stringify({ relevant: false, relation: 'none' });
        },
      });
      assert.ok(calls > callsBeforeSilent, 'Expected agent to judge candidates');
      assert.equal(silentJudgeRes.judged, true);
      assert.equal(silentJudgeRes.silent, true);
      assert.equal(silentJudgeRes.items.length, 0);

      // Hallucinated quote from agent is rejected (never shown as judged contradicts)
      const hallRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        judge: true,
        maxJudge: 1,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: async () => JSON.stringify({
          relevant: true,
          relation: 'contradicts',
          quote: 'This fabricated sentence does not appear anywhere inside Plato Phaedrus at all.',
        }),
      });
      assert.equal(hallRes.judged, false);
      assert.equal(hallRes.agentSkippedReason, 'malformed');
      assert.notEqual(hallRes.items[0]?.relation, 'contradicts');

      // Privacy exclusion on candidate linked-note folder -> offline still finds locally, judge makes ZERO calls & leaks nothing!
      await setFolderAgentAccess(tmpArch, 'private', false);
      const callsBeforePriv = calls;
      const celloPara =
        'Acoustic resonance inside cedar cello soundboxes depends on asymmetric bass-bar tension and aged spruce varnish elasticity over decades.';
      const privNoteRes = await findWhileWriting(tmpArch, {
        paragraph: celloPara,
        manuscriptId: 'ms-essay',
        judge: true,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: async () => {
          calls++;
          return JSON.stringify({ relevant: true, relation: 'contradicts' });
        },
      });
      assert.equal(calls, callsBeforePriv, 'Excluded note folder must never be sent to an agent');
      assert.equal(privNoteRes.judged, false);
      assert.equal(privNoteRes.agentSkippedReason, 'excluded');
      assert.equal(privNoteRes.items[0].ref, 'note:private/cello.md');
      assert.notEqual(privNoteRes.items[0].relation, 'contradicts');

      // Privacy exclusion on candidate book -> ZERO calls for that excluded book!
      await setExclusion(tmpArch, 'w-phaedrus', true, { label: 'Phaedrus' });
      const privBookRes = await findWhileWriting(tmpArch, {
        paragraph: contraPara,
        manuscriptId: 'ms-essay',
        judge: true,
        maxJudge: 1,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: mockRunner,
      });
      assert.equal(calls, callsBeforePriv, 'Excluded book must never be sent to an agent');
      assert.equal(privBookRes.agentSkippedReason, 'excluded');

      // Privacy exclusion on the draft manuscript itself -> ZERO calls even for an allowed book!
      await setExclusion(tmpArch, 'ms-essay', true, { label: 'Working Essay' });
      const privDraftRes = await findWhileWriting(tmpArch, {
        paragraph: 'The inhabitants of oceanic islands generally bear the closest affinity to those of the nearest mainland continent because colonists migrated and underwent natural selection.',
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/01',
        judge: true,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: mockRunner,
      });
      assert.equal(calls, callsBeforePriv, 'Excluded draft manuscript must never be sent to an agent');
      assert.equal(privDraftRes.agentSkippedReason, 'excluded');

      // Confirm private note text, title, and folder NEVER appeared in privacy/outbound.jsonl
      const allOut = await listOutbound(tmpArch, { limit: 50 });
      const serializedOut = JSON.stringify(allOut);
      assert.ok(!serializedOut.includes('soundboxes'), 'Excluded note body leaked to outbound log');
      assert.ok(!serializedOut.includes('Private Ledger'), 'Excluded note title leaked to outbound log');
      assert.ok(!serializedOut.includes('private/cello.md'), 'Excluded note path leaked to outbound log');

      // Linked note front matter & comments must never reach agent prompt when judging an allowed note
      await setExclusion(tmpArch, 'ms-essay', false);
      await setAllowance(tmpArch, 'ms-essay', true);
      let sawPrompt = '';
      await findWhileWriting(tmpArch, {
        paragraph: 'Leadline hydrographic soundings along tidal estuaries reveal buried shoals and shifting sandbars long before charts register coastal erosion.',
        manuscriptId: 'ms-essay',
        judge: true,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: async ({ prompt }) => {
          sawPrompt = prompt;
          return JSON.stringify({ relevant: true, relation: 'agrees' });
        },
      });
      assert.ok(sawPrompt.includes('Leadline hydrographic soundings'), 'Allowed note prose should reach agent');
      assert.ok(!sawPrompt.includes('xylophone_quartz'), 'YAML front matter leaked to agent prompt');
      assert.ok(!sawPrompt.includes('hidden_comment_token'), 'HTML comment leaked to agent prompt');
      assert.ok(!sawPrompt.includes('obsidian_hidden_token'), 'Obsidian comment leaked to agent prompt');

      // Root folder exclusion (`note-folder:.`, the default for moved-in Obsidian vaults) blocks judging any linked note
      await setFolderAgentAccess(tmpArch, '.', false);
      const rootPrivRes = await findWhileWriting(tmpArch, {
        paragraph: 'Leadline hydrographic soundings along tidal estuaries reveal buried shoals and shifting sandbars long before charts register coastal erosion.',
        manuscriptId: 'ms-essay',
        judge: true,
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
        runner: async () => {
          calls++;
          return JSON.stringify({ relevant: true, relation: 'contradicts' });
        },
      });
      assert.equal(calls, callsBeforePriv, 'Root note-folder:. exclusion must block agent judging of linked notes');
      assert.equal(rootPrivRes.judged, false);
      assert.equal(rootPrivRes.agentSkippedReason, 'excluded');
      await setFolderAgentAccess(tmpArch, '.', true);

      // Explicit asked: true IS allowed in mode: 'ask'
      await updateDiscoverySettings(tmpArch, { mode: 'ask' });
      const explicitAskRes = await findWhileWriting(tmpArch, {
        paragraph: 'Leadline hydrographic soundings along tidal estuaries reveal buried shoals and shifting sandbars long before charts register coastal erosion.',
        manuscriptId: 'ms-essay',
        judge: true,
        asked: true,
        runner: async () => JSON.stringify({ relevant: true, relation: 'agrees' }),
      });
      assert.equal(explicitAskRes.judged, true);
      assert.equal(explicitAskRes.items[0].relation, 'agrees');

      const settingsAfter = await getDiscoverySettings(tmpArch);
      assert.equal(settingsAfter.usedToday, calls + 3, 'Only genuinely dispatched calls should consume daily slots');
    });

    // 8b. Hostile FTS5 punctuation, operators, accents, and non-Latin input never throw
    await check('handles hostile FTS5 syntax, unmatched quotes, accents, and non-Latin text without error', async () => {
      for (const hostile of [
        'Unmatched "quote AND OR NOT NEAR(foo, bar) *** ((())) :: C++ [broken](link) --- ???',
        'Klara Müller wrote about café acoustics and naïve chronometers across Zürich and São Paulo without losing precision.',
        '日本語の文章と英語の mixed tokens for testing that nothing throws on non-Latin characters in FTS5 queries.',
      ]) {
        const res = await findWhileWriting(tmpArch, { paragraph: hostile });
        assert.equal(typeof res.silent, 'boolean');
        assert.ok(Array.isArray(res.items));
        assert.equal(res.judged, false);
      }
    });

    // 9. Pre-existing connections-cache.json vectors are reused lazily
    await check('reuses pre-existing passage vectors in connections-cache.json without rebuilding', async () => {
      const archive = await loadArchive(tmpArch);
      const units = extractArchiveUnits(archive);
      await buildUnitEmbeddings(units, { archiveDir: tmpArch, useCache: true });

      const cachePath = path.join(tmpArch, '.alexandria', 'connections-cache.json');
      const cacheJson = JSON.parse(await fs.readFile(cachePath, 'utf8'));
      assert.ok(Array.isArray(cacheJson.unitRefs) && cacheJson.unitRefs.length === units.length);
      const mtimeBefore = (await fs.stat(cachePath)).mtimeMs;

      const res = await findWhileWriting(tmpArch, {
        paragraph: 'Accumulated furniture and heirlooms outlive the vanity of the people who built storehouses to preserve them against oblivion.',
      });
      assert.equal(res.silent, false);
      assert.equal(res.items[0].workId, 'w-urn-burial');
      const mtimeAfter = (await fs.stat(cachePath)).mtimeMs;
      assert.equal(mtimeAfter, mtimeBefore, 'while-writing must never rewrite connections-cache.json');
    });

    // 10. HTTP route POST /api/connections/while-writing validation & live isolation guard
    await check('POST /api/connections/while-writing serves offline results, validates inputs, and rejects unisolated live agents', async () => {
      srv = await startServer({ archiveDir: tmpArch, port: 0, quiet: true });
      const base = `http://${srv.host}:${srv.port}`;

      // Unauthenticated request rejected
      const unauth = await fetch(`${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paragraph: 'Test paragraph without session token.' }),
      });
      assert.ok(unauth.status === 401 || unauth.status === 403, `Expected 401/403 without token, got ${unauth.status}`);

      // Bad body
      const badRes = await authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paragraph: 123 }),
      });
      assert.equal(badRes.status, 400);

      // Unisolated agent rejected when live judging (no test runner)
      resetConnectionsTestHooks();
      const codexRes = await authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: 'The inhabitants of oceanic islands generally bear the closest affinity to those of the nearest mainland continent because colonists migrated across narrow sea barriers.',
          judge: true,
          agent: 'codex',
        }),
      });
      assert.equal(codexRes.status, 400);

      // Valid offline request
      const okRes = await authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: 'The inhabitants of oceanic islands generally bear the closest affinity to those of the nearest mainland continent because colonists migrated across sea barriers.',
          limit: 1,
        }),
      });
      assert.equal(okRes.status, 200);
      const body = await okRes.json();
      assert.equal(body.silent, false);
      assert.equal(body.judged, false);
      assert.equal(body.items.length, 1);
      assert.equal(body.items[0].workId, 'w-origin');

      // Valid judged request with injected test runner (enable daily mode on mains power)
      await authedFetch(srv, `${base}/api/discoveries/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'daily', ceiling: 20 }),
      });
      setConnectionsTestHooks({
        runner: async () => JSON.stringify({ relevant: true, relation: 'contradicts' }),
        powerProbe: async () => ({ onBattery: false, source: 'test' }),
      });
      const judgedHttp = await authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: 'Oceanic island species never resemble nearby mainland continents, because separate island creation contradicts migration and natural selection.',
          manuscriptId: 'ms-essay',
          judge: true,
          agent: 'claude',
        }),
      });
      assert.equal(judgedHttp.status, 200);
      const judgedBody = await judgedHttp.json();
      assert.equal(judgedBody.judged, true);
      assert.equal(judgedBody.items[0].relation, 'contradicts');

      // Choosing Off while a while-writing judge call is in flight aborts it cleanly without claiming contradicts
      let signalAborted = false;
      let releaseRunner = null;
      const runnerStarted = new Promise((resolve) => {
        setConnectionsTestHooks({
          powerProbe: async () => ({ onBattery: false, source: 'test' }),
          runner: ({ signal }) => new Promise((resRun, rejRun) => {
            resolve();
            signal?.addEventListener('abort', () => {
              signalAborted = true;
              const err = new Error('Aborted');
              err.aborted = true;
              rejRun(err);
            }, { once: true });
            releaseRunner = () => resRun(JSON.stringify({ relevant: true, relation: 'contradicts' }));
          }),
        });
      });

      const inFlight = authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: 'Oceanic island species never resemble nearby mainland continents, because separate island creation contradicts migration and natural selection.',
          manuscriptId: 'ms-essay',
          judge: true,
          agent: 'claude',
        }),
      });
      await runnerStarted;
      const offHttp = await authedFetch(srv, `${base}/api/discoveries/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'off' }),
      });
      assert.equal(offHttp.status, 200);
      if (releaseRunner) releaseRunner();
      const abortedRes = await inFlight;
      assert.equal(abortedRes.status, 200);
      const abortedBody = await abortedRes.json();
      assert.equal(signalAborted, true, 'Switching mode to Off must abort an in-flight while-writing judge call');
      assert.equal(abortedBody.judged, false);
      assert.equal(abortedBody.agentSkippedReason, 'mode-off');
      assert.notEqual(abortedBody.items[0]?.relation, 'contradicts');

      resetConnectionsTestHooks();
      await srv.close();
      srv = null;
    });

    // 11. 500-book speed & accuracy benchmark (< 100 ms warm query budget)
    await check('stays under 100 ms per warm paragraph check on a 500-book archive while remaining silent on unrelated prose', async () => {
      await generateSyntheticArchive({
        archiveDir: tmpBig,
        books: 500,
        chapters: 4,
        notes: 25,
        manuscripts: 1,
        memories: 12,
        seed: 7,
        force: true,
        quiet: true,
      });
      // Add one distinctive target book + one linked note alongside the 500 synthetic books
      await writeBook(tmpBig, {
        id: 'w-urn-burial',
        title: 'Urn-Burial',
        author: 'Thomas Browne',
        year: 1658,
        chapters: [{ id: 't-urn-burial-5', title: 'Chapter V', blocks: [browneBlock] }],
      });
      await ensureDir(path.join(tmpBig, 'memory', 'notes', 'bench'));
      await atomicWriteFile(
        path.join(tmpBig, 'memory', 'notes', 'bench', 'estuary.md'),
        publicLinkedRaw,
        'utf8'
      );
      // Add 200 extra linked notes alongside the 500 books to verify mixed-scale responsiveness
      await Promise.all(
        Array.from({ length: 200 }, (_, i) =>
          atomicWriteFile(
            path.join(tmpBig, 'memory', 'notes', 'bench', `note-${String(i + 1).padStart(3, '0')}.md`),
            `# Field Note ${i + 1}\n\nSurvey marker ${i + 1} recorded timber pilings, iron bollards, and tidal gauge notches along dock ${i % 17} during autumn maintenance.\n`,
            'utf8'
          )
        )
      );

      // Start real HTTP server on the 500-book + 200-note archive so we measure both
      // answer speed AND event-loop / typing-activity responsiveness under load.
      bigSrv = await startServer({ archiveDir: tmpBig, port: 0, quiet: true });
      const bigBase = `http://${bigSrv.host}:${bigSrv.port}`;
      const idx = retainArchiveIndex(tmpBig, { watch: true });
      await idx.sync({ force: true });
      await idx.waitForColdIndex();

      // Prime warm metadata cache once, then measure 4 distinct realistic paragraphs
      // alongside continuous simulated typing ticks & event-loop delay monitoring.
      await authedFetch(bigSrv, `${bigBase}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: 'The iniquity of oblivion blindly scattereth her poppy over monuments and urns.',
        }),
      });

      const probes = [
        {
          label: 'verbatim-book-echo',
          paragraph: 'We carve names into stone, yet the iniquity of oblivion blindly scattereth her poppy over every monument we leave behind.',
          expectMatch: 't-urn-burial-5:1',
        },
        {
          label: 'conceptual-zero-overlap',
          paragraph: 'People spend whole lifetimes accumulating furniture, heirlooms, and houses, only for those encumbered belongings to outlive the vanity that collected them.',
          expectWork: 'w-urn-burial',
        },
        {
          label: 'linked-note-match',
          paragraph: 'Leadline hydrographic soundings along tidal estuaries reveal buried shoals and shifting sandbars well before printed charts record coastal erosion.',
          expectMatch: 'note:bench/estuary.md',
        },
        {
          label: 'ordinary-unrelated-silent',
          paragraph: 'After lunch on Thursday I swept the kitchen tiles, folded two clean linen towels, and set the kettle beside the stove before answering the doorbell.',
          expectSilent: true,
        },
      ];

      const hDelay = monitorEventLoopDelay({ resolution: 10 });
      hDelay.enable();
      const tickLatencies = [];
      let keepTicking = true;
      const ticker = (async () => {
        while (keepTicking) {
          const ts = performance.now();
          await authedFetch(bigSrv, `${bigBase}/api/discoveries/activity`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          });
          tickLatencies.push(performance.now() - ts);
          await new Promise((r) => setTimeout(r, 25));
        }
      })();

      const times = [];
      for (const p of probes) {
        const t0 = performance.now();
        const resp = await authedFetch(bigSrv, `${bigBase}/api/connections/while-writing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paragraph: p.paragraph, limit: 5 }),
        });
        assert.equal(resp.status, 200);
        const res = await resp.json();
        const dt = performance.now() - t0;
        times.push(dt);
        if (p.expectSilent) {
          assert.equal(res.silent, true, `Expected silence on 500-book unrelated probe (${p.label}), got ${JSON.stringify(res.items.map((x) => ({ ref: x.ref, score: x.score })))}`);
        } else if (p.expectMatch) {
          assert.equal(res.silent, false, `Expected match for ${p.label}`);
          assert.equal(res.items[0].ref, p.expectMatch, `Expected ${p.expectMatch} first for ${p.label}, got ${res.items[0]?.ref}`);
        } else if (p.expectWork) {
          assert.equal(res.silent, false, `Expected match for ${p.label}`);
          assert.equal(res.items[0].workId, p.expectWork, `Expected ${p.expectWork} first for ${p.label}, got ${res.items[0]?.workId}`);
        }
      }

      keepTicking = false;
      await ticker;
      hDelay.disable();

      times.sort((a, b) => a - b);
      tickLatencies.sort((a, b) => a - b);
      const medianMs = times[Math.floor(times.length / 2)];
      const maxMs = times[times.length - 1];
      const loopP99Ms = hDelay.percentile(99) / 1e6;
      const tickMaxMs = tickLatencies.length ? tickLatencies[tickLatencies.length - 1] : 0;
      console.log(`  [500-book HTTP + typing] median=${medianMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms loopP99=${loopP99Ms.toFixed(1)}ms typingTickMax=${tickMaxMs.toFixed(1)}ms`);
      assert.ok(medianMs < 100, `Expected median < 100 ms on 500 books, got ${medianMs.toFixed(1)} ms`);
      assert.ok(maxMs < 250, `Expected max < 250 ms even under shared load, got ${maxMs.toFixed(1)} ms`);
      assert.ok(loopP99Ms < 120, `Expected event loop p99 < 120 ms during 500-book checks, got ${loopP99Ms.toFixed(1)} ms`);

      releaseArchiveIndex(tmpBig);
      await bigSrv.close();
      bigSrv = null;
      closeArchiveIndex(tmpBig);
    });
  } finally {
    resetConnectionsTestHooks();
    if (srv) await srv.close().catch(() => {});
    if (bigSrv) await bigSrv.close().catch(() => {});
    closeArchiveIndex(tmpArch);
    closeArchiveIndex(tmpBig);
    await fs.rm(tmpArch, { recursive: true, force: true }).catch(() => {});
    await fs.rm(tmpBig, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\n${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
