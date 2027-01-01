#!/usr/bin/env node
// Server checks for 0.2.13 Ask quality improvements:
// (a) Book with 40 earlier questions calls the agent well under 1.5s without stale privacy copies.
// (b) Long notes & whole-page Explain have more room, cut at paragraph breaks, and tell the agent more follows.
// (c) Refusal for a private note names the note as the person knows it (not raw `note:.../*.md`).
// (d) Draft "what do we know about <person>" brings the notes about that person in the draft's folder.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { setBookLeftOut } from '../server/agents/knows.mjs';
import { startServer } from '../server/index.mjs';
import { createMcpDispatcher } from '../server/mcp/server.mjs';
import { recordOutbound, setExclusion } from '../server/memory/index.mjs';
import { setFolderAgentAccess } from '../server/notes/privacy.mjs';

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-ask-quality-'));
let srv = null;
const seen = [];

async function api(method, urlPath, body) {
  const res = await fetch(`http://${srv.host}:${srv.port}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Alexandria-Token': srv.token,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, text, json };
}

try {
  await ensureArchiveLayout(tmpDir);
  await fs.mkdir(path.join(tmpDir, 'books', 'w-long', 'text'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'books', 'w-secret', 'text'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'books', 'w-page', 'text'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'manuscripts', 'ms-harbour'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', 'Private'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'memory', 'notes', 'Journal private'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'summons'), { recursive: true });
  await fs.mkdir(path.join(tmpDir, 'notes'), { recursive: true });

  // --- Fixture for (a): 20-chapter book + 40 earlier questions + 1 excluded book ---
  const longTextIds = [];
  for (let c = 1; c <= 20; c++) {
    const tid = `t-long-${c}`;
    longTextIds.push(tid);
    const blocks = [];
    for (let b = 1; b <= 15; b++) {
      blocks.push({
        id: `${tid}:${b}`, n: b, kind: 'p',
        text: `Chapter ${c} paragraph ${b}: Alden and Mira watched the harbour sluice in early morning fog.`,
      });
    }
    await fs.writeFile(path.join(tmpDir, 'books', 'w-long', 'text', `${String(c).padStart(3, '0')}.json`), JSON.stringify({
      id: tid, workId: 'w-long', n: c, title: `Chapter ${c}`, form: 'prose', footnotes: [], blocks,
    }), 'utf8');
  }
  await fs.writeFile(path.join(tmpDir, 'books', 'w-long', 'meta.json'), JSON.stringify({
    id: 'w-long', title: 'The Long Harbour', author: 'E. Finch', year: 1924, textIds: longTextIds, anchorTexts: longTextIds,
  }), 'utf8');

  await fs.writeFile(path.join(tmpDir, 'books', 'w-secret', 'meta.json'), JSON.stringify({
    id: 'w-secret', title: 'Closed Ledger', author: 'N. Reed', year: 1929, textIds: ['t-secret-1'], anchorTexts: ['t-secret-1'],
  }), 'utf8');
  await fs.writeFile(path.join(tmpDir, 'books', 'w-secret', 'text', '001.json'), JSON.stringify({
    id: 't-secret-1', workId: 'w-secret', n: 1, title: 'Secret Chapter', form: 'prose', footnotes: [],
    blocks: [{ id: 't-secret-1:1', n: 1, kind: 'p', text: 'CLOSED_LEDGER_VERBATIM_SECRET_LINE_88.' }],
  }), 'utf8');
  await setExclusion(tmpDir, 'w-secret', true, { label: 'Closed Ledger' });

  for (let q = 1; q <= 40; q++) {
    const ch = ((q - 1) % 18) + 1;
    const blk = ((q - 1) % 12) + 1;
    const sid = `s-${String(q).padStart(4, '0')}`;
    const rec = await recordOutbound(tmpDir, {
      agent: 'claude',
      purpose: 'conversation',
      threadId: sid,
      place: 'reader',
      items: [{ ref: `t-long-${ch}:${blk}`, workId: 'w-long', kind: 'block', title: `Chapter ${ch}`, text: 'Alden and Mira watched.' }],
    });
    await fs.writeFile(path.join(tmpDir, 'summons', `${sid}.json`), JSON.stringify({
      id: sid,
      date: `2026-12-${String(((q - 1) % 28) + 1).padStart(2, '0')}`,
      createdAt: `2026-12-01T10:${String(q % 60).padStart(2, '0')}:00Z`,
      updatedAt: `2026-12-01T10:${String(q % 60).padStart(2, '0')}:05Z`,
      surface: 'reader',
      place: 'reader',
      agent: 'claude',
      participants: ['claude'],
      anchor: { workId: 'w-long', textId: `t-long-${ch}`, block: `t-long-${ch}:${blk}`, ref: `t-long-${ch}:${blk}`, quote: 'harbour sluice' },
      prompt: `Question ${q} about Alden and Mira at the harbour sluice?`,
      response: [`Answer ${q} about Alden checking the lock gates.`],
      turns: [
        { id: 'turn-1', by: 'you', text: `Question ${q} about Alden and Mira at the harbour sluice?`, status: 'done', at: `2026-12-01T10:${String(q % 60).padStart(2, '0')}:00Z` },
        { id: 'turn-2', by: 'claude', text: `Answer ${q} about Alden checking the lock gates.`, status: 'done', outboundId: rec.id, at: `2026-12-01T10:${String(q % 60).padStart(2, '0')}:05Z` },
      ],
    }), 'utf8');
  }

  // --- Fixture for (b): book with dense multi-paragraph pages + long 24,000-char note ---
  const pageBlocks = [];
  for (let i = 1; i <= 10; i++) {
    const pad = `Paragraph ${i} examines the winter salt trade and the timber quay beside the estuary. `.repeat(14);
    pageBlocks.push({ id: `t-page-1:${i}`, n: i, kind: 'p', text: `PAGE_PARA_${i}_START ${pad}PAGE_PARA_${i}_END.` });
  }
  await fs.writeFile(path.join(tmpDir, 'books', 'w-page', 'meta.json'), JSON.stringify({
    id: 'w-page', title: 'Dense Pages', author: 'A. Moss', year: 1922, textIds: ['t-page-1'], anchorTexts: ['t-page-1'],
  }), 'utf8');
  await fs.writeFile(path.join(tmpDir, 'books', 'w-page', 'text', '001.json'), JSON.stringify({
    id: 't-page-1', workId: 'w-page', n: 1, title: 'Chapter 1', form: 'prose', footnotes: [], blocks: pageBlocks,
  }), 'utf8');

  const longNoteParas = [];
  for (let i = 1; i <= 30; i++) {
    const body = `Section ${i} of this long research note discusses maritime law and harbour gauges in detail. `.repeat(9);
    longNoteParas.push(`NOTE_PARA_${i}_START ${body}NOTE_PARA_${i}_END.`);
  }
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'LongResearch.md'), `# Long Research\n\n${longNoteParas.join('\n\n')}\n`, 'utf8');

  // --- Fixture for (c): private folder & note + individually closed note ---
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Journal private', 'Entry 3.md'), '# Entry 3\n\nPrivate journal thoughts.\n', 'utf8');
  await setFolderAgentAccess(tmpDir, 'Journal private', false);
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Private Diary.md'), '# Private Diary\n\nSecret individual note.\n', 'utf8');
  await setExclusion(tmpDir, 'note:Private Diary.md', true);
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'C# tips.md'), '# C# tips\n\nPrivate language notes.\n', 'utf8');
  await setExclusion(tmpDir, 'note:C# tips.md', true);

  // --- Fixture for (d): manuscript with a folder of notes about a person ---
  await fs.writeFile(path.join(tmpDir, 'manuscripts', 'ms-harbour', 'manuscript.json'), JSON.stringify({
    id: 'ms-harbour',
    title: 'Harbour Novel',
    kind: 'novel',
    chapters: [{ n: 1, title: 'Low Water', file: '01-low-water.md' }],
  }, null, 2), 'utf8');
  await fs.writeFile(path.join(tmpDir, 'manuscripts', 'ms-harbour', 'belongs.json'), JSON.stringify({
    folders: ['Harbour Novel'],
  }, null, 2), 'utf8');
  await fs.writeFile(path.join(tmpDir, 'manuscripts', 'ms-harbour', '01-low-water.md'), '# Low Water\n\nThe quay stood empty at dawn while the bell rang twice.\n', 'utf8');
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', 'Mara Vance.md'), '# Mara Vance\n\nMARA_PAGE_FACT_TOKEN Former customs clerk who keeps the duplicate tide ledger.\n', 'utf8');
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', 'Cast notes.md'), '# Cast\n\n## Tomas\nHarbour pilot.\n\n## Mara Vance\nMARA_CAST_HEADING_TOKEN Distrusts the new harbourmaster since the winter freeze.\n', 'utf8');
  const plotIntro = 'Early chapters establish the salt shortage along the coast and the frozen river locks. '.repeat(20);
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', 'Plot outline.md'), `# Plot outline\n\n${plotIntro}\n\n${plotIntro}\n\nAct II turning point: MARA_PLOT_BODY_TOKEN Mara discovers the forged harbour seal beneath the slipway.\n`, 'utf8');
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', 'LeftOut Mara.md'), '# LeftOut Mara\n\nMARA_LEFTOUT_TOKEN Should never travel when left out.\n', 'utf8');
  await fs.writeFile(path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', 'Private', 'Secret Mara.md'), '# Secret Mara\n\nMARA_PRIVATE_TOKEN Should never travel from a private folder.\n', 'utf8');
  await setFolderAgentAccess(tmpDir, 'Harbour Novel/Private', false);
  await setBookLeftOut(tmpDir, 'ms-harbour', { ref: 'note:Harbour Novel/LeftOut Mara.md', kind: 'note', label: 'LeftOut Mara' }, true);

  let lastAgentCallMs = 0;
  setConversationRunner(async (opts) => {
    lastAgentCallMs = performance.now();
    seen.push(opts);
    opts.onDelta?.('Stand-in reply.');
    return 'Stand-in reply.';
  });
  srv = await startServer({ archiveDir: tmpDir, port: 0 });

  // --- Test (a): Speed (<1.5s with 40 earlier questions) + no stale privacy copy ---
  {
    // Warm up SQLite index once.
    const warm = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What happened near the sluice?',
      anchor: { workId: 'w-long', textId: 't-long-19', block: 't-long-19:4', ref: 't-long-19:4' },
    });
    assert.equal(warm.status, 200, warm.text);

    const t0 = performance.now();
    const res = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What did Alden and Mira notice earlier?',
      anchor: { workId: 'w-long', textId: 't-long-19', block: 't-long-19:8', ref: 't-long-19:8' },
    });
    assert.equal(res.status, 200, res.text);
    const msToAgent = lastAgentCallMs - t0;
    assert.ok(msToAgent < 1500, `Expected <1500ms with 40 earlier questions, got ${Math.round(msToAgent)}ms`);

    // Close w-long immediately and verify the very next request refuses with 403 (no stale copy in memory).
    const exRes = await api('POST', '/api/privacy/exclusions', { ref: 'w-long', excluded: true, label: 'The Long Harbour' });
    assert.equal(exRes.status, 200, exRes.text);
    const blocked = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What happens next?',
      anchor: { workId: 'w-long', textId: 't-long-19', block: 't-long-19:8', ref: 't-long-19:8' },
    });
    assert.equal(blocked.status, 403, 'newly closed book is refused immediately on the next request');
    await api('POST', '/api/privacy/exclusions', { ref: 'w-long', excluded: false });
  }

  // --- Test (b1): Long note gets more room (>10,000 chars), cuts cleanly at paragraph boundary, and tells agent more follows ---
  {
    const idx = seen.length;
    const res = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'notes',
      prompt: 'Summarise this long research note.',
      anchor: { ref: 'note:LongResearch.md' },
    });
    assert.equal(res.status, 200, res.text);
    const prompt = seen[idx].prompt;
    // Paragraph 14 is past 11,000 chars (would have been cut at ~10,000 chars before!).
    assert.ok(prompt.includes('NOTE_PARA_14_END.'), 'long note gets more room past 10,000 chars');
    // Must cut cleanly at a paragraph break (never mid-paragraph: every included PARA_k_START has its matching PARA_k_END).
    for (let i = 1; i <= 30; i++) {
      const hasStart = prompt.includes(`NOTE_PARA_${i}_START`);
      const hasEnd = prompt.includes(`NOTE_PARA_${i}_END.`);
      assert.equal(hasStart, hasEnd, `paragraph ${i} must not be cut mid-sentence`);
    }
    assert.ok(!prompt.includes('NOTE_PARA_30_START'), 'very long note still respects cap');
    assert.ok(prompt.includes('Note shortened at a paragraph break'), 'prompt marks that note was shortened at a paragraph break');
    assert.ok(prompt.includes('read_passage') && prompt.includes('note:LongResearch.md'), 'prompt tells agent how to read the rest');
  }

  // --- Test (b2): Whole-page Explain gets more room (not cut after 2nd paragraph) and marks when still shortened ---
  {
    // 5 dense paragraphs (~5,900 chars total) — previously cut after paragraph 2 at 3,600 chars!
    const idxFit = seen.length;
    const fitRes = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      explain: { depth: 'brief', wholePage: true, pageStart: 't-page-1:1', pageEnd: 't-page-1:5' },
      anchor: { workId: 'w-page', textId: 't-page-1', block: 't-page-1:1', ref: 't-page-1:1' },
    });
    assert.equal(fitRes.status, 200, fitRes.text);
    const fitPrompt = seen[idxFit].prompt;
    assert.ok(fitPrompt.includes('PAGE_PARA_5_END.'), 'whole-page Explain includes all 5 dense paragraphs instead of cutting after paragraph 2');
    assert.ok(!fitPrompt.includes('Page shortened at a paragraph break'), 'untruncated page has no truncation notice');

    // 10 dense paragraphs (~11,800 chars total > WHOLE_PAGE_A_CORE) — cuts at a paragraph break and tells agent what follows!
    const idxCut = seen.length;
    const cutRes = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      explain: { depth: 'brief', wholePage: true, pageStart: 't-page-1:1', pageEnd: 't-page-1:10' },
      anchor: { workId: 'w-page', textId: 't-page-1', block: 't-page-1:1', ref: 't-page-1:1' },
    });
    assert.equal(cutRes.status, 200, cutRes.text);
    const cutPrompt = seen[idxCut].prompt;
    assert.ok(cutPrompt.includes('PAGE_PARA_6_END.'), 'whole-page Explain includes at least 6 dense paragraphs before cutting');
    assert.ok(!cutPrompt.includes('PAGE_PARA_10_START'), 'very long page still respects cap');
    assert.ok(cutPrompt.includes('Page shortened at a paragraph break'), 'prompt tells agent that more paragraphs follow on this page');
    assert.ok(cutPrompt.includes('t-page-1:10'), 'prompt names the omitted range');
    // Whole-page Ask (with MCP on) also tells the agent how to read the remaining paragraphs via read_passage.
    const idxAskCut = seen.length;
    const askCutRes = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'reader',
      prompt: 'What is the main thread of this page?',
      anchor: { workId: 'w-page', textId: 't-page-1', block: 't-page-1:1', ref: 't-page-1:1' },
      horizonHint: { wholePage: true, pageStart: 't-page-1:1', pageEnd: 't-page-1:10' },
    });
    assert.equal(askCutRes.status, 200, askCutRes.text);
    const askCutPrompt = seen[idxAskCut].prompt;
    assert.ok(askCutPrompt.includes('Page shortened at a paragraph break'), 'whole-page Ask marks shortened page');
    assert.ok(askCutPrompt.includes('read_passage') && askCutPrompt.includes('t-page-1:10'), 'whole-page Ask tells agent to call read_passage for the rest');
  }

  // --- Test (c): Refusal names the note as the person knows it (never raw `note:Journal private/Entry 3.md`) ---
  {
    const prev = await api('POST', '/api/privacy/preview', {
      agent: 'claude',
      place: 'notes',
      prompt: 'Summarise this entry.',
      anchor: { ref: 'note:Journal private/Entry 3.md' },
    });
    assert.equal(prev.status, 200, prev.text);
    assert.equal(prev.json.allowed, false, 'private note is refused');
    assert.ok(!prev.json.blockedReason.includes('note:'), `refusal must not show raw note: ref (${prev.json.blockedReason})`);
    assert.ok(!prev.json.blockedReason.includes('.md'), `refusal must not show raw .md filename (${prev.json.blockedReason})`);
    assert.ok(prev.json.blockedReason.includes('Entry 3') || prev.json.blockedReason.includes('Journal private'), `refusal uses human name (${prev.json.blockedReason})`);

    const refused = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'notes',
      prompt: 'Summarise this entry.',
      anchor: { ref: 'note:Journal private/Entry 3.md' },
    });
    assert.equal(refused.status, 403, refused.text);
    const errText = refused.json?.error || refused.text;
    assert.ok(!errText.includes('note:'), `403 error must not show raw note: ref (${errText})`);
    assert.ok(!errText.includes('.md'), `403 error must not show raw .md filename (${errText})`);
    assert.ok(errText.includes('Entry 3') || errText.includes('Journal private'), `403 error uses human name (${errText})`);

    // Individually excluded note with no explicit label also uses human name (never `note:Private Diary.md`).
    const singleRefused = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'notes',
      prompt: 'Read this diary.',
      anchor: { ref: 'note:Private Diary.md' },
    });
    assert.equal(singleRefused.status, 403, singleRefused.text);
    const singleErr = singleRefused.json?.error || singleRefused.text;
    assert.ok(!singleErr.includes('note:') && !singleErr.includes('.md'), `single note refusal omits raw ref (${singleErr})`);
    assert.ok(singleErr.includes('Private Diary'), `single note refusal names the note (${singleErr})`);

    // A note with `#` in its name (`C# tips.md`) keeps the full name instead of cutting at `#`.
    const hashPrev = await api('POST', '/api/privacy/preview', {
      agent: 'claude',
      place: 'notes',
      prompt: 'Read these tips.',
      anchor: { ref: 'note:C# tips.md' },
    });
    assert.equal(hashPrev.status, 200, hashPrev.text);
    assert.equal(hashPrev.json.allowed, false, 'C# tips is refused');
    assert.ok(hashPrev.json.blockedReason.includes('C# tips'), `refusal keeps full C# tips name (${hashPrev.json.blockedReason})`);
    const hashRefused = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'notes',
      prompt: 'Read these tips.',
      anchor: { ref: 'note:C# tips.md' },
    });
    assert.equal(hashRefused.status, 403, hashRefused.text);
    assert.ok((hashRefused.json?.error || hashRefused.text).includes('C# tips'), `403 keeps full C# tips name (${hashRefused.text})`);
  }

  // --- Test (d): Draft "what do we know about <person>" brings notes about that person in the draft's folder ---
  {
    const idx = seen.length;
    const res = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'studio',
      prompt: 'What do we know about Mara?',
      anchor: { ref: 'ms-harbour/01', textId: 'ms-harbour/01' },
    });
    assert.equal(res.status, 200, res.text);
    const prompt = seen[idx].prompt;
    assert.ok(prompt.includes('MARA_PAGE_FACT_TOKEN'), 'brings person note directly in draft folder by first name');
    assert.ok(prompt.includes('MARA_CAST_HEADING_TOKEN'), 'brings note with heading about the person');
    assert.ok(prompt.includes('MARA_PLOT_BODY_TOKEN'), 'brings paragraph mentioning the person inside a long plot note');
    assert.ok(!prompt.includes('MARA_LEFTOUT_TOKEN'), 'respects per-draft leave-out on person notes');
    assert.ok(!prompt.includes('MARA_PRIVATE_TOKEN'), 'respects private folder on person notes');

    // Special regex characters (brackets, asterisk, ++, dot inside bracket) never break asking, preview, or follow-ups.
    const specialQuestions = [
      { q: 'Who is Mara (see ch. 3)?', expectMara: true },
      { q: 'What do we know about Mara :)', expectMara: true },
      { q: 'Who is *Mara*?', expectMara: true },
      { q: 'Tell me about Mara (the clerk', expectMara: true },
      { q: 'Notes on C++ for Mara', expectMara: true },
      { q: 'Tell me about the ending (the last page, e.g. the bell)', expectMara: false },
    ];
    for (const { q, expectMara } of specialQuestions) {
      const prev = await api('POST', '/api/privacy/preview', {
        agent: 'claude',
        place: 'studio',
        prompt: q,
        anchor: { ref: 'ms-harbour/01', textId: 'ms-harbour/01' },
      });
      assert.equal(prev.status, 200, `preview failed for "${q}": ${prev.text}`);
      assert.equal(prev.json?.allowed, true, `preview should allow "${q}"`);

      const askIdx = seen.length;
      const ask = await api('POST', '/api/conversations', {
        agent: 'claude',
        place: 'studio',
        prompt: q,
        anchor: { ref: 'ms-harbour/01', textId: 'ms-harbour/01' },
      });
      assert.equal(ask.status, 200, `ask failed for "${q}": ${ask.text}`);
      if (expectMara) {
        assert.ok(seen[askIdx].prompt.includes('MARA_PAGE_FACT_TOKEN'), `ask "${q}" still finds Mara note`);
      }

      const convId = ask.json?.conversation?.id || ask.json?.id || /"(?:threadId|id)"\s*:\s*"(s-[^"]+)"/.exec(ask.text)?.[1];
      assert.ok(convId, `conversation id returned for "${q}": ${ask.text.slice(0, 200)}`);
      const followIdx = seen.length;
      const follow = await api('POST', `/api/conversations/${encodeURIComponent(convId)}/turns`, {
        agent: 'claude',
        prompt: q,
        anchor: { ref: 'ms-harbour/01', textId: 'ms-harbour/01' },
      });
      assert.equal(follow.status, 200, `follow-up failed for "${q}": ${follow.text}`);
      if (expectMara) {
        assert.ok(seen[followIdx].prompt.includes('MARA_PAGE_FACT_TOKEN'), `follow-up "${q}" still finds Mara note`);
      }
    }

    // Large folder (> 60 extra notes): notes matched by name are still found, and prompt tells the agent body search was partial.
    for (let i = 1; i <= 65; i++) {
      await fs.writeFile(
        path.join(tmpDir, 'memory', 'notes', 'Harbour Novel', `Extra Note ${String(i).padStart(3, '0')}.md`),
        `# Extra Note ${i}\n\nRoutine harbour log entry ${i}.\n`,
        'utf8',
      );
    }
    const bigIdx = seen.length;
    const bigAsk = await api('POST', '/api/conversations', {
      agent: 'claude',
      place: 'studio',
      prompt: 'What do we know about Mara?',
      anchor: { ref: 'ms-harbour/01', textId: 'ms-harbour/01' },
    });
    assert.equal(bigAsk.status, 200, bigAsk.text);
    const bigPrompt = seen[bigIdx].prompt;
    assert.ok(bigPrompt.includes('MARA_PAGE_FACT_TOKEN'), 'still finds Mara by name in a large folder');
    assert.ok(bigPrompt.includes('were searched by text for this question'), 'tells agent when a large folder was only searched in part by text');

    // What is closed or left out is not counted, and takes no place among the notes searched or listed.
    const inNovel = path.join(tmpDir, 'memory', 'notes', 'Harbour Novel');
    const put = (name, body) => fs.writeFile(path.join(inNovel, name), `# ${path.basename(name, '.md')}\n\n${body}\n`, 'utf8');
    const askMara = async () => {
      const at = seen.length;
      const res = await api('POST', '/api/conversations', { agent: 'claude', place: 'studio', prompt: 'What do we know about Mara?', anchor: { ref: 'ms-harbour/01', textId: 'ms-harbour/01' } });
      assert.equal(res.status, 200, res.text);
      return { prompt: seen[at].prompt, answer: res.text };
    };
    const partial = (prompt) => prompt.split('\n').find((l) => l.includes('were searched by text for this question'));
    await put('Extra Note 050 b.md', 'The ferryman says MARA_BODY_ONLY_TOKEN Mara paid him in salt.');
    const before = await askMara();
    assert.ok(before.prompt.includes('MARA_BODY_ONLY_TOKEN'), 'an open note is found by its text');
    for (let i = 10; i < 22; i++) {
      await put(`Aaa Closed ${i}.md`, 'Mara quincetoken, closed.');
      await put(`Private/Aaa Hidden ${i}.md`, 'Mara quincetoken, private.');
      const closed = await api('POST', '/api/privacy/exclusions', { ref: `note:Harbour Novel/Aaa Closed ${i}.md`, excluded: true, label: `Aaa Closed ${i}` });
      assert.equal(closed.status, 200, closed.text);
    }
    await put('Bbb Open.md', 'A quincetoken that is open.');
    await put('Bbb Open too.md', 'Another quincetoken that is open.');
    for (let i = 10; i < 22; i++) {
      await put(`Aaa Out ${i}.md`, 'Mara quincetoken quincetoken, left out.');
      await setBookLeftOut(tmpDir, 'ms-harbour', { ref: `note:Harbour Novel/Aaa Out ${i}.md`, kind: 'note', label: `Aaa Out ${i}` }, true);
    }
    const after = await askMara();
    // The two open notes added since are the only ones the number may grow by.
    const total = (prompt) => Number(/ of (\d+) other notes/.exec(partial(prompt))[1]);
    assert.equal(total(after.prompt), total(before.prompt) + 2, `closed, private and left-out notes are not counted: ${partial(after.prompt)}`);
    assert.ok(after.prompt.includes('MARA_BODY_ONLY_TOKEN'), 'closed and left-out notes take no place among the notes searched');

    const tools = createMcpDispatcher({ archiveDir: tmpDir, agent: 'claude', leftOutWorkId: 'ms-harbour' });
    const call = async (name, args) => JSON.stringify(await tools.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    const searched = await call('search_archive', { query: 'quincetoken', limit: 2 });
    assert.ok(searched.includes('2 shown') && searched.includes('that is open'), `left-out notes take no place among what search shows: ${searched.slice(0, 300)}`);
    const listed = await call('list_notes', { folder: 'Harbour Novel', limit: 60 });
    assert.ok(listed.includes('Notes (60 shown'), `closed and left-out notes take no place in the list: ${listed.slice(0, 120)}`);

    // A note that cannot be read is said on the line of what the agent was given.
    const readFile = fs.readFile;
    fs.readFile = async (file, ...rest) => {
      if (String(file).endsWith('Mara Vance.md')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return readFile(file, ...rest);
    };
    try {
      const unread = await askMara();
      assert.ok(unread.answer.includes('notes could not be read this time'), 'says the notes could not be read this time');
    } finally {
      fs.readFile = readFile;
    }
    assert.ok(!(await askMara()).answer.includes('could not be read this time'), 'and says nothing when they could');
  }

  console.log('All 0.2.13 Ask quality checks (a)-(d) passed');
} finally {
  resetConversationRunner();
  if (srv) await srv.close().catch(() => {});
  await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}
