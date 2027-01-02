#!/usr/bin/env node
// "While you write" (connections 6):
//   - The free local check: an earlier passage in nearly the same words, or silence
//   - What the person quoted, dismissed, only highlighted, drafted, or an agent said is never shown
//   - Exact UTF-16 offsets for the quote in its source and for the sentence in the paragraph
//   - The agent path (a stand-in runner): search terms, local shortlist, one passage or none
//   - Nothing invented is shown; a doubtful choice is silence
//   - Yes, No and not answered yet; its own daily ceiling; one question at a time, never twice the same
//   - A yes is given to one agent: nothing leaves for another before a yes of its own
//   - Exclusions on the draft and every passage, outbound log, No while a question is under way
//   - POST /api/connections/while-writing, and speed with 500 books

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';

import { startServer } from '../server/index.mjs';
import {
  closeArchiveIndex,
  ensureArchiveLayout,
  retainArchiveIndex,
  releaseArchiveIndex,
} from '../server/archive.mjs';
import { atomicWriteFile, atomicWriteJson, ensureDir } from '../server/fs-atomic.mjs';
import { listOutbound, setAllowance, setExclusion } from '../server/memory/privacy.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';
import {
  getDiscoverySettings,
  reserveUsageSlot,
  updateDiscoverySettings,
} from '../server/connections/store.mjs';
import {
  findWhileWriting,
  forgetWhileWritingAnswers,
  forgetWhileWritingTrouble,
  parseDraftParagraph,
  setAgentsThere,
  whileWritingTrouble,
  whoIsAsked,
} from '../server/connections/while-writing.mjs';
import { MIN_FIT } from '../server/connections/bearing.mjs';
import { runIsolatedAgentPrompt, WHILE_WRITING_AGENT_IDS } from '../server/connections/judge.mjs';
import {
  resetConnectionsTestHooks,
  setConnectionsTestHooks,
} from '../server/routes/connections.mjs';
import { printOf, recallAsked, rememberAsked } from '../server/connections/while-writing-asked.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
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
      assert.equal(res.items.length, 1);
      const top = res.items[0];
      assert.equal(top.ref, 't-urn-burial-5:1');
      assert.equal(top.kind, 'book');
      assert.equal(top.provenance, 'book');
      assert.equal(top.author, 'Thomas Browne');
      assert.equal(top.relation, 'earlier');
      assert.equal(top.open, '#reader/t-urn-burial-5?at=t-urn-burial-5:1');
      assert.equal(browneBlock.slice(top.start, top.end), top.quote);
      assert.ok(top.quote.includes('iniquity of oblivion'));
    });

    await check('says which sentence of the raw paragraph it bears on, in UTF-16 offsets', async () => {
      const said = 'And yet the iniquity of oblivion blindly scattereth her poppy over every ambition.';
      const paragraph = `Is it naïve 🏛️ to build *monuments* so that our names survive? ${said} We go on building.`;
      const { sentence } = (await findWhileWriting(tmpArch, { paragraph })).items[0];
      assert.equal(paragraph.slice(sentence.start, sentence.end).trim(), said);
    });

    // 3. Without an agent only nearly the same words count: a shared idea is not guessed at
    await check('the local check stays silent on a shared idea in other words', async () => {
      const res = await findWhileWriting(tmpArch, {
        paragraph: 'People spend their whole lives accumulating furniture, heirlooms, and houses, only for those encumbered belongings to outlive the vanity that gathered them.',
      });
      assert.equal(res.silent, true, JSON.stringify(res.items));
    });

    await check('a list is not a thought: silent, even word for word', async () => {
      const res = await findWhileWriting(tmpArch, { paragraph: `- ${browneBlock}\n- candles, two boxes\n- limes and coriander` });
      assert.equal(res.silent, true);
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

    // 7. The local check can't read: it says 'earlier' or nothing about how the two relate
    await check('the local check never claims agrees or contradicts', async () => {
      const res = await findWhileWriting(tmpArch, {
        paragraph: 'Writing is truly a remedy for memory; it never induces forgetfulness in learners, whose souls trust external characters while calling knowledge up from within.',
      });
      assert.equal(res.items[0]?.ref, 't-phaedrus-1:1');
      assert.equal(res.items[0].relation, null);
      assert.equal(res.items[0].judged, false);
    });

    // 8. The agent path, with a stand-in for the CLI
    const IDEA = 'Keeping a notebook has made my mind sharper, not slacker. What I have put on paper stays with me for years afterwards.';
    const SEARCH = JSON.stringify({
      idea: true,
      same: ['Writing strengthens memory.'],
      against: ['Writing induces forgetfulness in the souls of those who trust it.'],
      recalled: [{ text: 'This invention will produce forgetfulness in the minds of those who learn to use it, who trust external written characters.', from: 'Plato, Phaedrus' }],
    });
    const PHAEDRUS_QUOTE = 'Writing is not a remedy for memory, but a poison that induces forgetfulness in the souls of learners';
    const isSearch = (prompt) => prompt.includes('Say what to search the library for');
    const numberOf = (prompt, words) => {
      const at = prompt.slice(0, prompt.indexOf(words)).match(/\n\[(\d+)\] /g);
      return at ? Number(at.at(-1).match(/\d+/)[0]) : null;
    };
    const agentThat = ({ search = SEARCH, words = 'Writing is not a remedy', quote = PHAEDRUS_QUOTE, relation = 'contradicts', fit = 95, sentence = 'What I have put on paper' } = {}) => {
      const prompts = [];
      const runner = async ({ prompt, agent, model }) => {
        if (agent === 'claude') assert.equal(model, 'haiku');
        prompts.push(prompt);
        return isSearch(prompt) ? search : JSON.stringify({ choice: words && numberOf(prompt, words), relation, fit, quote, sentence });
      };
      return { runner, prompts };
    };
    const again = (agent, extra = {}) =>
      findWhileWriting(tmpArch, { paragraph: IDEA, manuscriptId: 'ms-essay', chapterId: 'ms-essay/01', runner: agent.runner, ...extra });
    const ask = async (agent, extra = {}) => {
      await forgetWhileWritingAnswers(tmpArch);
      return again(agent, extra);
    };
    const usedToday = async () => (await getDiscoverySettings(tmpArch)).whileWriting.usedToday;

    await check('a note to yourself does not count as your paragraph, also when its end is not in it', () => {
      for (const note of ['<!-- SELF-NOTE of mine -->', '<!-- SELF-NOTE of mine,\nnever closed']) assert.equal(parseDraftParagraph(`${IDEA} ${note}`).clean, parseDraftParagraph(IDEA).clean);
    });

    await check('nothing goes out before a yes: it says when it would have asked, and only then', async () => {
      const a = agentThat();
      const res = await ask(a);
      assert.deepEqual([res.asks, res.silent, res.judged], [true, true, false]);
      assert.equal((await ask(a, { paragraph: 'Bread, milk and eggs.' })).asks, undefined, 'Too short to be a thought');
      assert.equal((await ask(a, { paragraph: 'We build monuments hoping our names survive, yet the iniquity of oblivion blindly scattereth her poppy over every ambition.' })).asks, undefined, 'Answered without anybody');
      assert.equal((await ask(a, { manuscriptId: undefined })).agentSkippedReason, 'no-draft');
      assert.equal((await ask(a, { manuscriptId: 'ms-other' })).agentSkippedReason, 'no-draft', 'A chapter of another draft');
      await setExclusion(tmpArch, 'ms-essay', true, { label: 'Working Essay' });
      assert.equal((await ask(a)).asks, undefined, 'A private draft is no place to ask');
      await setExclusion(tmpArch, 'ms-essay', false);
      await setAllowance(tmpArch, 'ms-essay', true);
      await updateDiscoverySettings(tmpArch, { mode: 'ask', ceiling: 100 });
      assert.equal((await ask(a)).asks, true, 'A yes to discoveries is no yes to this');
      await updateDiscoverySettings(tmpArch, { mode: 'off', ceiling: 10, whileWriting: { allowed: false } });
      const no = await ask(a);
      assert.deepEqual([no.asks, no.agentSkippedReason], [undefined, 'off'], 'After a no it is never asked again');
      assert.equal(a.prompts.length, 0);
      assert.equal(await usedToday(), 0);
      assert.equal((await listOutbound(tmpArch, { limit: 10 })).length, 0);
    });

    await check('its day is its own: 60 calls, changeable, apart from the discoveries\' ten', async () => {
      const a = agentThat({ words: null });
      await updateDiscoverySettings(tmpArch, { whileWriting: { allowed: true } });
      const date = '2026-01-01';
      const day = () => getDiscoverySettings(tmpArch, { date });
      assert.deepEqual((await day()).whileWriting, { allowed: true, agent: 'claude', ceiling: 60, usedToday: 0, remainingToday: 60 });
      for (let i = 0; i < 10; i++) assert.equal((await reserveUsageSlot(tmpArch, { agent: 'claude', date })).allowed, true);
      assert.equal((await reserveUsageSlot(tmpArch, { agent: 'claude', date })).allowed, false, 'The ten are used up');
      assert.equal((await ask(a, { date })).judged, true, 'and that changes nothing here');
      assert.equal((await day()).usedToday, 10);
      assert.equal((await day()).whileWriting.usedToday, 2);
      await updateDiscoverySettings(tmpArch, { whileWriting: { ceiling: 3 } });
      assert.equal((await day()).whileWriting.allowed, true, 'Changing the number is no answer to the question');
      assert.equal((await ask(a, { date })).agentSkippedReason, 'ceiling', 'One call left cannot cover search and choice');
      assert.equal(a.prompts.length, 2);
      const direct = agentThat({ words: null });
      const paragraph = 'In foggy channels, pilots can read the gravel and mud with depth lines. Why did harbor crews prefer tallow?';
      await ask(direct, { paragraph, date });
      assert.equal((await day()).whileWriting.remainingToday, 0);
      assert.equal(direct.prompts.length, 1);
      assert.equal(isSearch(direct.prompts[0]), false);
      assert.match(direct.prompts[0], /Harbor pilots trusted/);
      for (const bad of [{ allowed: 'yes' }, { allowed: null }, { ceiling: 0 }, { ceiling: 2.5 }, null]) {
        await assert.rejects(updateDiscoverySettings(tmpArch, { whileWriting: bad }), { statusCode: 400 });
      }
      await updateDiscoverySettings(tmpArch, { whileWriting: { ceiling: 200 } });
    });

    await check('Claude Code is asked, and Antigravity where there is no Claude Code; Codex never', async () => {
      assert.deepEqual(WHILE_WRITING_AGENT_IDS, ['claude', 'antigravity']);
      const may = (allowed, agent) => ({ allowed, agent });
      try {
        for (const [there, given, who] of [
          [['claude', 'codex', 'antigravity'], may(null), 'claude'],
          [['codex', 'antigravity'], may(null), 'antigravity'],
          [['codex'], may(null), null],
          [['claude', 'antigravity'], may(true, 'antigravity'), 'antigravity'], // it has your yes, and stays
          [['claude'], may(true, 'antigravity'), 'claude'],
          [['antigravity'], may(true, 'claude'), 'antigravity'],
        ]) {
          setAgentsThere(there);
          assert.equal(await whoIsAsked(given), who, JSON.stringify([there, given]));
        }
        setAgentsThere(['codex']);
        assert.equal((await ask(agentThat())).agentSkippedReason, 'not-installed');
      } finally { setAgentsThere(null); }
      await assert.rejects(runIsolatedAgentPrompt({ agent: 'codex', prompt: 'x', whileWriting: true }), /not asked while you write/);
      await assert.rejects(runIsolatedAgentPrompt({ agent: 'antigravity', prompt: 'x' }), /cannot be restricted/, 'Nowhere else');
    });

    await check('a yes is given to one agent: when another would be asked nothing leaves until it has its own', async () => {
      const file = path.join(tmpArch, 'discoveries', 'settings.json');
      const before = await fs.readFile(file, 'utf8');
      const state = async () => { const { allowed, agent } = (await getDiscoverySettings(tmpArch)).whileWriting; return [allowed, agent]; };
      const set = (patch) => updateDiscoverySettings(tmpArch, patch);
      const sent = async () => (await listOutbound(tmpArch, { limit: 500 })).filter((r) => r.agent === 'antigravity').length;
      const asked = [];
      const date = '2026-01-02'; // a day of its own
      const a = agentThat();
      const told = { runner: async (call) => { asked.push(call.agent); return a.runner(call); } };
      try {
        assert.deepEqual(await state(), [true, 'claude']);
        setAgentsThere(['antigravity']); // Claude Code is gone from this computer
        const res = await ask(told, { date });
        assert.deepEqual([res.asks, res.agentSkippedReason, res.judged], [true, 'not-answered', false]);
        assert.deepEqual([asked, await sent(), (await getDiscoverySettings(tmpArch, { date })).whileWriting.usedToday], [[], 0, 0], 'Nothing left');
        await set({ whileWriting: { ceiling: 100 } });
        assert.equal((await ask(told, { date })).asks, true, 'A number is no answer');

        await assert.rejects(updateDiscoverySettings(tmpArch, { whileWriting: { allowed: true, agent: 'claude' } }, { writingAgent: 'antigravity' }), { statusCode: 409 }, 'The question named another agent');
        await assert.rejects(set({ whileWriting: { allowed: true, agent: 'codex' } }), { statusCode: 409 }, 'One that is never asked');
        assert.equal((await ask(told, { date })).asks, true);
        await set({ whileWriting: { allowed: true, agent: 'antigravity' } });
        assert.equal((await ask(told, { date })).judged, true);
        assert.deepEqual([asked, await sent()], [['antigravity', 'antigravity'], 2]);
        assert.equal((await getDiscoverySettings(tmpArch)).agent, 'claude', 'Discoveries stay with Claude Code');
        setAgentsThere(['claude', 'antigravity']);
        assert.equal((await ask(told, { date })).judged, true, 'Claude Code is here again: the one with your yes goes on');
        assert.deepEqual([asked.splice(2), await sent()], [['antigravity', 'antigravity'], 4]);

        // The yes goes to another between the two calls for one paragraph
        asked.length = 0;
        const changing = { runner: async (call) => { asked.push(call.agent); await set({ whileWriting: { allowed: true, agent: 'claude' } }); return a.runner(call); } };
        assert.equal((await ask(changing, { date })).agentSkippedReason, 'off');
        assert.deepEqual(asked, ['antigravity'], 'The second call goes to neither');

        await set({ whileWriting: { allowed: false } });
        for (const there of [['claude'], ['antigravity']]) {
          setAgentsThere(there);
          assert.deepEqual(await state(), [false, undefined], 'A no is a no to all of them');
          assert.equal((await ask(told, { date })).asks, undefined);
        }
        for (const ww of [{ allowed: true }, { allowed: true, agent: 'codex' }]) {
          await atomicWriteJson(file, { ...JSON.parse(before), whileWriting: ww });
          assert.deepEqual(await state(), [null, undefined], 'A yes without its agent, or with one that is never asked');
        }
        assert.equal(asked.length, 1);
      } finally {
        setAgentsThere(null);
        await atomicWriteFile(file, before, 'utf8');
      }
      assert.deepEqual(await state(), [true, 'claude']);
    });

    await check('shows the one passage the agent picks, in the source\'s own words, and logs both calls', async () => {
      const a = agentThat();
      const logged = (await listOutbound(tmpArch, { limit: 100 })).length;
      const res = await ask(a);
      assert.equal(res.judged, true);
      assert.equal(res.items.length, 1);
      const top = res.items[0];
      assert.equal(top.ref, 't-phaedrus-1:1');
      assert.equal(top.relation, 'contradicts');
      assert.equal(top.agent, 'claude');
      assert.equal(phaedrusBlock.slice(top.start, top.end), PHAEDRUS_QUOTE);
      assert.equal(IDEA.slice(top.sentence.start, top.sentence.end).trim(), 'What I have put on paper stays with me for years afterwards.');
      assert.equal(a.prompts.length, 2);
      assert.ok(!a.prompts[0].includes('Writing is not a remedy'), 'The first call carries the paragraph and nothing from the archive');
      assert.ok(!a.prompts[1].includes('Chronometric escapements'), 'Drafts are not offered');
      const sent = (await listOutbound(tmpArch, { limit: 10 })).filter((r) => r.purpose === 'while-writing' && r.place === 'studio');
      assert.equal(sent.length - logged, 2);
      assert.ok(JSON.stringify(sent).includes('t-phaedrus-1:1'), 'The log names the passages that were sent');
      assert.equal(await usedToday(), 2);
    });

    await check('the sentence is counted in the raw paragraph, and is null when it can\'t be told', async () => {
      const raw = 'Keeping a notebook[^1] has made my mind\nsharper. <!-- check. --> What *I* have put on paper [@plato] stays with me for years afterwards.  ';
      const { sentence } = (await ask(agentThat(), { paragraph: raw })).items[0];
      const said = raw.slice(sentence.start, sentence.end);
      assert.ok(said.endsWith('What *I* have put on paper [@plato] stays with me for years afterwards.'), said);
      assert.equal(said, said.trim());
      for (const lost of ['Words that stand nowhere in it', null]) {
        assert.equal((await ask(agentThat({ sentence: lost }))).items[0].sentence, null);
      }
    });

    await check('a plain sentence of common words is still a thought', async () => {
      const a = agentThat();
      await ask(a, { paragraph: 'We only really love the people we are afraid of losing, and nobody else at all.' });
      assert.equal(a.prompts.length, 2);
    });

    await check('a paragraph that holds no idea ends after one call', async () => {
      const a = agentThat({ search: '{"idea": false}' });
      const res = await ask(a);
      assert.deepEqual([res.silent, res.judged, res.agentSkippedReason, a.prompts.length], [true, true, undefined, 1]);
    });

    await check('silent when the agent picks none or is not sure enough', async () => {
      assert.equal((await ask(agentThat({ words: null }))).silent, true);
      assert.equal((await ask(agentThat({ fit: MIN_FIT - 1 }))).silent, true);
      assert.equal((await ask(agentThat({ fit: MIN_FIT }))).silent, false);
    });

    await check('never shows words that are not in the passage, or an answer it can\'t read', async () => {
      for (const bad of [
        { quote: 'This fabricated sentence does not appear anywhere inside the Phaedrus at all.' },
        { quote: 'iniquity of oblivion blindly scattereth her poppy' },
        { relation: 'proves' },
        { fit: 'very' },
        { search: 'I would rather talk about something else.' },
      ]) {
        const res = await ask(agentThat(bad));
        assert.equal(res.silent, true, JSON.stringify(bad));
        assert.equal(res.agentSkippedReason, 'malformed', JSON.stringify(bad));
      }
    });

    await check('never twice about the same paragraph, unless it changed in substance', async () => {
      const a = agentThat();
      const first = (await ask(a)).items[0];
      assert.deepEqual((await again(a)).items[0], first);
      const touched = `So: ${IDEA.replace('for years', 'for many years')}`;
      const same = (await again(a, { paragraph: touched })).items[0];
      assert.equal(same.ref, first.ref);
      assert.deepEqual([same.relation, same.judged, same.agent], [null, false, null], 'The agent has not read this sentence');
      assert.equal(touched.slice(same.sentence.start, same.sentence.end).trim(), 'What I have put on paper stays with me for many years afterwards.');
      assert.equal(a.prompts.length, 2);

      await updateDiscoverySettings(tmpArch, { whileWriting: { ceiling: 2 } });
      assert.equal((await again(a)).items[0].ref, first.ref, 'What was answered is shown when the day is used up');
      await updateDiscoverySettings(tmpArch, { whileWriting: { ceiling: 200 } });
      const cache = await fs.readFile(path.join(tmpArch, '.alexandria', 'while-writing.json'), 'utf8');
      assert.ok(!/notebook|sharper|slacker|What I have put/.test(cache), 'The cache holds none of the draft\'s words');

      assert.equal((await again(a, { dismissedRefs: [first.ref] })).silent, true, 'Not this: nothing else comes in its place');
      await setExclusion(tmpArch, 'w-phaedrus', true, { label: 'Phaedrus' });
      assert.equal((await again(a)).silent, true, 'Private since');
      await setExclusion(tmpArch, 'w-phaedrus', false);
      await setAllowance(tmpArch, 'w-phaedrus', true);
      assert.equal(a.prompts.length, 2);

      await again(a, { paragraph: IDEA.replace('has made', 'has not made') });
      assert.equal(a.prompts.length, 4, 'A not turns it round');
      await again(a, { paragraph: IDEA.replace('sharper, not slacker', 'slower, not steadier') });
      assert.equal(a.prompts.length, 6, 'Other words in their place can turn it round');
      await again(a, { paragraph: `${IDEA} My father kept none, and by sixty he had lost whole summers, the names of two dogs and the house where he was born.` });
      assert.equal(a.prompts.length, 8, 'More was said');

      // A few words can turn a sentence round in ways no list of negations knows.
      const { length } = a.prompts;
      const elsewhere = (await again(a, { paragraph: IDEA.replace('has made', 'has perhaps made') })).items[0];
      assert.deepEqual([elsewhere.relation, elsewhere.judged], ['contradicts', true], 'The sentence it bears on is as it was');
      for (const [from, to] of [['stays with me', 'hardly ever stays with me'], ['stays with me', 'stays less with me'], ['What I have put', 'Little of what I have put']]) {
        const turned = (await again(a, { paragraph: IDEA.replace(from, to) })).items[0];
        assert.deepEqual([turned.ref, turned.relation, turned.judged, turned.agent], [first.ref, null, false, null], to);
      }
      assert.deepEqual((await again(a)).items[0], first, 'As it was, it is signed again');
      assert.equal(a.prompts.length, length, 'And nothing was asked');
      // Sentences of little words, or alike at the beginning of each, are known again too.
      for (const [paragraph, sentence] of [
        ['I am the sum of all I do, and so are you. My notebook keeps the thoughts for many years.', 'I am the sum of all I do, and so are you.'],
        ['Writing helps my memory stay sharp. Writing helped my memory stay sharp. It is what keeps the years in order.', 'Writing helped my memory stay sharp.'],
      ]) {
        const b = agentThat({ sentence });
        const one = (await ask(b, { paragraph })).items[0];
        assert.equal(paragraph.slice(one.sentence.start, one.sentence.end), sentence);
        assert.deepEqual((await again(b, { paragraph })).items[0], one);
      }
      const whole = agentThat({ sentence: 'words that stand nowhere' });
      const all = (await ask(whole)).items[0];
      assert.deepEqual([all.sentence, all.relation], [null, 'contradicts']);
      assert.deepEqual((await again(whole)).items[0], all);
      assert.equal((await again(whole, { paragraph: IDEA.replace('has made', 'has hardly made') })).items[0].relation, null);
      const none = agentThat({ search: '{"idea": false}' });
      await ask(none);
      assert.equal((await again(none)).silent, true);
      assert.equal(none.prompts.length, 1, 'Silence is remembered too');
    });

    await check('two paragraphs in any script are two paragraphs', async () => {
      for (const [one, two, mended] of [
        ['Я много лет веду записную книжку, и думаю, что она сделала мой ум острее, а не ленивее.', 'Осенью море становится серым и тяжёлым, и старые рыбаки молча чинят свои сети у самой воды.', 'Я много лет веду записную книжку, и думаю, что она сделала мой ум гораздо острее, а не ленивее.'],
        ['Κρατώ σημειωματάριο εδώ και χρόνια και πιστεύω ότι έκανε το μυαλό μου πιο κοφτερό.', 'Το φθινόπωρο η θάλασσα γίνεται γκρίζα και οι ψαράδες μπαλώνουν σιωπηλά τα δίχτυα τους.', null],
      ]) {
        const a = agentThat();
        await ask(a, { paragraph: one });
        const { length } = a.prompts;
        assert.ok(length > 0);
        await again(a, { paragraph: one });
        if (mended) await again(a, { paragraph: mended });
        assert.equal(a.prompts.length, length, 'The same one is known again');
        await again(a, { paragraph: two });
        assert.ok(a.prompts.length > length, 'The other one is not taken for it');
      }
      const known = async (text) => Boolean(await recallAsked(tmpArch, printOf('ms-x', text)));
      await forgetWhileWritingAnswers(tmpArch);
      await rememberAsked(tmpArch, printOf('ms-x', '秋になると海は灰色になり、年老いた漁師たちは黙って網を繕う。'), null);
      await rememberAsked(tmpArch, printOf('ms-x', '...'), null);
      assert.equal(await known('長年ノートをつけてきたおかげで、私の頭は鋭くなったと思う。'), false);
      assert.equal(await known('秋になると海は灰色になり、年老いた漁師たちは黙って網を繕う。'), true);
      assert.equal(await known('!!!'), false);
    });

    await check('a draft made private while its question is under way is not sent again', async () => {
      const a = agentThat();
      const res = await ask({ runner: async (call) => {
        const raw = await a.runner(call);
        await setExclusion(tmpArch, 'ms-essay', true, { label: 'Working Essay' });
        return raw;
      } });
      assert.deepEqual([a.prompts.length, res.silent, res.agentSkippedReason], [1, true, 'excluded']);
      await setExclusion(tmpArch, 'ms-essay', false);
      await setAllowance(tmpArch, 'ms-essay', true);
    });

    await check('one question at a time, and nothing waits', async () => {
      const a = agentThat();
      await forgetWhileWritingAnswers(tmpArch);
      const all = await Promise.all([again(a), again(a), again(a, { paragraph: 'The more I have the less I want, and the less I have the more I want it all.' })]);
      assert.equal(a.prompts.length, 2);
      assert.deepEqual(all.map((r) => r.agentSkippedReason || 'answered').sort(), ['answered', 'busy', 'busy']);
    });

    await check('an agent that fails is said in a word, is left alone for a while, and costs no error', async () => {
      let calls = 0;
      const broken = { runner: async () => { calls++; throw new Error('Claude is signed out.'); } };
      assert.equal((await ask(broken)).agentSkippedReason, 'failed');
      assert.equal(whileWritingTrouble(tmpArch), 'Claude is signed out.');
      assert.equal((await again(broken, { paragraph: 'The more I have the less I want, and the less I have the more I want it all.' })).agentSkippedReason, 'failed');
      assert.equal(calls, 1);
      forgetWhileWritingTrouble(tmpArch);
      assert.equal((await again(agentThat())).items.length, 1, 'A failure is not an answer: the paragraph is asked about again');
      assert.equal(whileWritingTrouble(tmpArch), null);
    });

    await check('while you write an answer is wanted quickly, for both questions', async () => {
      const a = agentThat(), quick = [];
      setConversationRunner(async (call) => { quick.push(call.quick); return a.runner(call); });
      try { assert.equal((await ask({})).items.length, 1); } finally { resetConversationRunner(); }
      assert.deepEqual(quick, [true, true]);
    });

    await check('a dismissed passage is not even offered', async () => {
      const b = agentThat();
      await ask(b, { dismissedRefs: ['t-phaedrus-1:1'] });
      assert.equal(b.prompts.length, 2);
      assert.ok(b.prompts.every((p) => !p.includes('Writing is not a remedy')));
    });

    await check('very nearly the same words are shown without asking anybody', async () => {
      const a = agentThat();
      const res = await ask(a, { paragraph: 'We build monuments hoping our names survive, yet the iniquity of oblivion blindly scattereth her poppy over every ambition.' });
      assert.equal(res.items[0].relation, 'earlier');
      assert.equal(a.prompts.length, 0);
    });

    await check('excluded books, note folders and drafts never reach the agent or the log', async () => {
      const cello = JSON.stringify({ idea: true, same: ['Resonance inside cello soundboxes depends on bass-bar tension and spruce varnish.'], against: [], recalled: [] });
      const open = agentThat({ search: cello, words: null });
      await ask(open);
      assert.ok(open.prompts[1].includes('Acoustic resonance inside cedar'), 'Allowed at first, or this proves nothing');
      await setFolderAgentAccess(tmpArch, 'private', false);
      await setExclusion(tmpArch, 'w-phaedrus', true, { label: 'Phaedrus' });
      const logged = (await listOutbound(tmpArch, { limit: 100 })).length;
      const a = agentThat({ search: cello, words: null });
      await ask(a);
      const b = agentThat({ words: null });
      await ask(b);
      for (const p of [...a.prompts, ...b.prompts]) {
        assert.ok(!p.includes('Acoustic resonance inside cedar'));
        assert.ok(!p.includes('Writing is not a remedy'));
      }
      const all = await listOutbound(tmpArch, { limit: 100 });
      const since = JSON.stringify(all.slice(0, all.length - logged));
      assert.ok(all.length > logged && !since.includes('cello.md') && !since.includes('t-phaedrus-1'));

      // Moved-in vaults start with their root folder closed.
      await setFolderAgentAccess(tmpArch, '.', false);
      const sounding = JSON.stringify({ idea: true, same: ['Leadline soundings reveal buried shoals and shifting sandbars.'], against: [], recalled: [] });
      const c = agentThat({ search: sounding, words: null });
      await ask(c);
      assert.ok(c.prompts.every((p) => !p.includes('Leadline hydrographic')));
      await setFolderAgentAccess(tmpArch, '.', true);

      await setExclusion(tmpArch, 'ms-essay', true, { label: 'Working Essay' });
      const d = agentThat();
      assert.equal((await ask(d)).agentSkippedReason, 'excluded');
      assert.equal(d.prompts.length, 0);
      await setExclusion(tmpArch, 'ms-essay', false);
      await setAllowance(tmpArch, 'ms-essay', true);
      await setExclusion(tmpArch, 'w-phaedrus', false);
      await setAllowance(tmpArch, 'w-phaedrus', true);
    });

    await check('a linked note is quoted from its file, without front matter or comments', async () => {
      const a = agentThat({
        search: JSON.stringify({ idea: true, same: ['Harbor pilots trusted depth lines coated in tallow in foggy channels.'], against: [], recalled: [] }),
        words: 'Harbor pilots trusted hemp',
        quote: 'Harbor pilots trusted hemp depth lines coated in tallow to read mud',
        relation: 'agrees',
      });
      const top = (await ask(a)).items[0];
      assert.equal(top.ref, 'note:reading/soundings.md');
      assert.equal(publicLinkedRaw.slice(top.start, top.end), top.quote);
      assert.ok(!/xylophone_quartz|hidden_comment_token|obsidian_hidden_token/.test(a.prompts.join('\n')));
    });

    await check('a runner that never starts gives its place in the day back', async () => {
      const before = await usedToday();
      const res = await ask({ runner: async () => { throw Object.assign(new Error('not installed'), { dispatched: false }); } });
      assert.equal(res.agentSkippedReason, 'failed');
      assert.equal(await usedToday(), before);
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


    await check('a page of brackets doesn\'t hold the server up', async () => {
      for (const odd of ['[['.repeat(9_999), '['.repeat(20_000), '[a]('.repeat(5_000), '<!--'.repeat(5_000)]) {
        const t0 = performance.now();
        parseDraftParagraph(odd);
        const took = performance.now() - t0;
        assert.ok(took < 400, `${odd.slice(0, 4)}: ${Math.round(took)} ms`);
      }
    });

    // 10. The HTTP route
    await check('POST /api/connections/while-writing serves offline results, validates inputs, and stops at a no', async () => {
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

      resetConnectionsTestHooks();
      // Valid offline request
      const okRes = await authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: 'The inhabitants of oceanic islands generally bear the closest affinity to those of the nearest mainland continent because colonists migrated across sea barriers.',
        }),
      });
      assert.equal(okRes.status, 200);
      const body = await okRes.json();
      assert.equal(body.silent, false);
      assert.equal(body.judged, false);
      assert.equal(body.items.length, 1);
      assert.equal(body.items[0].workId, 'w-origin');

      // The yes, given over HTTP, with a stand-in for the agent
      const put = async (whileWriting) => (await authedFetch(srv, `${base}/api/discoveries/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ whileWriting }),
      })).json();
      const yes = await put({ allowed: true });
      assert.equal(yes.whileWriting.allowed, true);
      assert.equal(yes.whileWriting.trouble, null);
      assert.equal(yes.mode, 'off', 'Discoveries stay as they were');
      try {
        setAgentsThere(['antigravity']);
        const now = async () => { const { agent, whileWriting: w } = await (await authedFetch(srv, `${base}/api/discoveries/settings`)).json(); return [agent, w.allowed, w.agent]; };
        assert.deepEqual(await now(), ['claude', null, 'antigravity'], 'Settings name who would be asked, and that you have not answered for it');
        assert.match((await put({ allowed: true, agent: 'claude' })).error, /Another agent/);
        await put({ allowed: true, agent: 'antigravity' });
        assert.deepEqual(await now(), ['claude', true, 'antigravity']);
        setAgentsThere(['claude']);
        await put({ allowed: true, agent: 'claude' });
        assert.deepEqual(await now(), ['claude', true, 'claude']);
      } finally { setAgentsThere(null); }
      await forgetWhileWritingAnswers(tmpArch);
      const online = agentThat();
      setConnectionsTestHooks({
        // Slower than the request's body: the connection staying open is what counts.
        runner: async (call) => { await new Promise((r) => setTimeout(r, 60)); return online.runner(call); },
      });
      const judgedHttp = await authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: IDEA,
          manuscriptId: 'ms-essay',
        }),
      });
      assert.equal(judgedHttp.status, 200);
      const judgedBody = await judgedHttp.json();
      assert.equal(judgedBody.judged, true);
      assert.equal(judgedBody.items[0].relation, 'contradicts');

      await forgetWhileWritingAnswers(tmpArch);
      // A no while a question is under way stops it, without claiming anything
      let signalAborted = false;
      let releaseRunner = null;
      const runnerStarted = new Promise((resolve) => {
        setConnectionsTestHooks({
          runner: ({ signal }) => new Promise((resRun, rejRun) => {
            resolve();
            signal?.addEventListener('abort', () => {
              signalAborted = true;
              const err = new Error('Aborted');
              err.aborted = true;
              rejRun(err);
            }, { once: true });
            releaseRunner = () => resRun(SEARCH);
          }),
        });
      });

      const inFlight = authedFetch(srv, `${base}/api/connections/while-writing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paragraph: IDEA,
          manuscriptId: 'ms-essay',
        }),
      });
      await runnerStarted;
      assert.equal((await put({ allowed: false })).whileWriting.allowed, false);
      if (releaseRunner) releaseRunner();
      const abortedRes = await inFlight;
      assert.equal(abortedRes.status, 200);
      const abortedBody = await abortedRes.json();
      assert.equal(signalAborted, true, 'A no must stop the question under way');
      assert.equal(abortedBody.judged, false);
      assert.equal(abortedBody.agentSkippedReason, 'off');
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
      // answer speed AND event-loop / HTTP responsiveness under load.
      bigSrv = await startServer({ archiveDir: tmpBig, port: 0, quiet: true });
      const bigBase = `http://${bigSrv.host}:${bigSrv.port}`;
      const idx = retainArchiveIndex(tmpBig, { watch: true });
      await idx.sync({ force: true });
      await idx.waitForColdIndex();

      // Prime warm metadata cache once, then measure 4 distinct realistic paragraphs
      // alongside continuous health probes & event-loop delay monitoring.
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
          await authedFetch(bigSrv, `${bigBase}/api/health`);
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
          body: JSON.stringify({ paragraph: p.paragraph }),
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
      console.log(`  [500-book HTTP + health] median=${medianMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms loopP99=${loopP99Ms.toFixed(1)}ms healthMax=${tickMaxMs.toFixed(1)}ms`);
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
