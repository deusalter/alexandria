#!/usr/bin/env node
// Server checks for flat turn source lists across follow-ups, multi-paragraph marks,
// kept quick answers, note and folder moves (in-app and external), open multi-turn
// conversations, and legacy outbound records.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { closeArchiveIndex, ensureArchiveLayout } from '../server/archive.mjs';
import { resetConversationRunner, setConversationRunner } from '../server/agents/cli.mjs';
import { startServer } from '../server/index.mjs';
import { todayIso } from '../server/fs-atomic.mjs';
import { closeNoteIndex } from '../server/notes/index-db.mjs';

function parseSse(text) {
  const events = [];
  for (const chunk of text.split('\n\n')) {
    let event = 'message';
    const dataLines = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue;
    try { events.push({ event, data: JSON.parse(dataLines.join('\n')) }); }
    catch { events.push({ event, data: dataLines.join('\n') }); }
  }
  return events;
}

const PARA_MARKERS = ['PARONE', 'PARTWO', 'PARTHREE', 'PARFOUR', 'PARFIVE', 'PARSIX'];

async function makeFixture() {
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-turn-sources-'));
  const appDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-turn-sources-app-'));
  const today = todayIso();
  await ensureArchiveLayout(archiveDir);
  await fs.mkdir(path.join(archiveDir, 'books', 'w-cedar', 'text'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'memory', 'yours'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'memory', 'notes', 'Ink'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'summons'), { recursive: true });
  await fs.mkdir(path.join(archiveDir, 'notes'), { recursive: true });

  const blocks = PARA_MARKERS.map((mk, idx) => ({
    id: `t-cedar-1:${idx + 1}`,
    n: idx + 1,
    kind: 'p',
    text: `${mk} Along the frozen canal the boats carry dim lanterns beneath the stone bridge.`,
  }));

  await fs.writeFile(
    path.join(archiveDir, 'books', 'w-cedar', 'meta.json'),
    JSON.stringify({
      id: 'w-cedar',
      title: 'Winter Voyage',
      author: 'C. Alder',
      year: 1924,
      textIds: ['t-cedar-1'],
      anchorTexts: ['t-cedar-1'],
    }, null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(archiveDir, 'books', 'w-cedar', 'text', '001.json'),
    JSON.stringify({
      id: 't-cedar-1',
      workId: 'w-cedar',
      n: 1,
      title: 'Chapter 1',
      form: 'prose',
      footnotes: [],
      blocks,
    }, null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(archiveDir, 'memory', 'yours', `${today}.json`),
    JSON.stringify({
      id: `h-${today}`,
      date: today,
      title: 'Today entry',
      kind: 'reflection',
      voice: 'you',
      text: ['TODAY_MAIN_TOKEN Thinking about boats, lanterns, and the winter bridge.'],
    }, null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(archiveDir, 'memory', 'notes', 'Ink', 'Sun.md'),
    '# Sun\n\nINK_SUN_NOTE_TOKEN Copper plates and winter folio notes about boats and lanterns.\n',
    'utf8'
  );

  let srv = null;
  const seen = [];
  let replyFn = () => 'Stand-in reply.';

  const start = async () => {
    process.env.ALEXANDRIA_APP_DATA = appDataDir;
    setConversationRunner(async (opts) => {
      seen.push(opts);
      const reply = await replyFn(opts);
      opts.onDelta?.(reply);
      return reply;
    });
    srv = await startServer({ archiveDir, port: 0 });
  };

  const stop = async () => {
    if (srv) {
      await srv.close().catch(() => {});
      srv = null;
    }
    try { closeArchiveIndex(archiveDir); } catch {}
    try { await closeNoteIndex(archiveDir); } catch {}
  };

  const restart = async () => {
    await stop();
    await start();
  };

  const api = async (method, urlPath, body) => {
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
  };

  const readerAnchor = { workId: 'w-cedar', textId: 't-cedar-1', ref: 't-cedar-1:1', block: 't-cedar-1:1' };
  const readerHorizon = { wholePage: true, pageEnd: { textId: 't-cedar-1', block: 't-cedar-1:4' } };
  const dayAnchor = { ref: `h-${today}` };

  const cleanup = async () => {
    await stop();
    resetConversationRunner();
    await fs.rm(archiveDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(appDataDir, { recursive: true, force: true }).catch(() => {});
  };

  await start();
  return {
    archiveDir,
    today,
    seen,
    setReply: (fn) => { replyFn = fn; },
    api,
    restart,
    stop,
    start,
    cleanup,
    readerAnchor,
    readerHorizon,
    dayAnchor,
    blocks,
  };
}

const origAppData = process.env.ALEXANDRIA_APP_DATA;

try {
  // =========================================================================
  // Case 1: Follow-up sources propagate into subsequent Quick Ask & Reader conversations
  // =========================================================================
  {
    const fx = await makeFixture();
    try {
      let step = 0;
      const replies = [
        'ALPHAZ The bridge is made of stone.',
        'BETAZ The engineer had a map.',
        'GAMMAZ A summary of the engineer.',
        'After leave-out day answer.',
        'After leave-out follow-up answer.',
        'After restart day answer.',
        'After restart follow-up answer.',
      ];
      fx.setReply(() => replies[step++] || 'Reply.');

      const a1 = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'reader',
        prompt: 'Why the lanterns on the bridge?',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(a1.status, 200, a1.text);
      const aId = parseSse(a1.text).find((e) => e.event === 'done')?.data?.thread?.id;
      assert.ok(aId, 'conversation A created');
      assert.ok(!fx.seen[0].prompt.includes('MARKZ'), 'first A prompt has no mark yet');

      const annRes = await fx.api('POST', '/api/annotations', {
        workId: 'w-cedar',
        textId: 't-cedar-1',
        block: 't-cedar-1:2',
        target: 't-cedar-1:2',
        kind: 'note',
        quote: 'lanterns beneath the stone bridge',
        note: 'MARKZ boats and lanterns beside the arches.',
      });
      assert.equal(annRes.status, 201, annRes.text);
      const markId = annRes.json?.id || annRes.json?.annotation?.id;
      assert.ok(markId, 'mark created');

      const a2 = await fx.api('POST', `/api/conversations/${aId}/turns`, {
        agent: 'claude',
        place: 'reader',
        prompt: 'Say more about lanterns.',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(a2.status, 200, a2.text);
      assert.ok(fx.seen[1].prompt.includes('MARKZ'), 'second A prompt includes MARKZ');

      const b1 = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'reader',
        quick: true,
        mode: 'quick',
        prompt: 'What about the lanterns on the bridge?',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(b1.status, 200, b1.text);
      const bId = parseSse(b1.text).find((e) => e.event === 'done')?.data?.thread?.id;
      assert.ok(bId, 'conversation B created');
      assert.ok(fx.seen[2].prompt.includes('ALPHAZ'), 'B prompt includes ALPHAZ');
      assert.ok(fx.seen[2].prompt.includes('BETAZ'), 'B prompt includes BETAZ from A follow-up');
      assert.ok(!fx.seen[2].prompt.includes('MARKZ'), 'Quick B prompt does not include MARKZ directly');

      const lo = await fx.api('POST', '/api/works/w-cedar/knows/leave-out', {
        ref: markId,
        kind: 'note',
        label: 'arches mark',
        leaveOut: true,
      });
      assert.equal(lo.status, 200, lo.text);

      const checkDropped = async (label) => {
        const dIdx = fx.seen.length;
        const dRes = await fx.api('POST', '/api/summon', {
          agent: 'claude',
          place: 'human-memory',
          prompt: 'Review today.',
          anchor: fx.dayAnchor,
        });
        assert.equal(dRes.status, 200, dRes.text);
        const dp = fx.seen[dIdx].prompt;
        assert.ok(!dp.includes('GAMMAZ'), `${label}: day prompt drops GAMMAZ`);
        assert.ok(!dp.includes('BETAZ'), `${label}: day prompt drops BETAZ`);
        assert.ok(!dp.includes('MARKZ'), `${label}: day prompt drops MARKZ`);

        const bIdx = fx.seen.length;
        const b2 = await fx.api('POST', `/api/conversations/${bId}/turns`, {
          agent: 'claude',
          place: 'reader',
          prompt: 'Say more.',
          anchor: fx.readerAnchor,
          horizonHint: fx.readerHorizon,
        });
        assert.equal(b2.status, 200, b2.text);
        const bp = fx.seen[bIdx].prompt;
        assert.ok(!bp.includes('GAMMAZ'), `${label}: B follow-up drops GAMMAZ`);
        assert.ok(!bp.includes('BETAZ'), `${label}: B follow-up drops BETAZ`);
        assert.ok(!bp.includes('MARKZ'), `${label}: B follow-up drops MARKZ`);
      };

      await checkDropped('before restart');
      await fx.restart();
      await checkDropped('after restart');
    } finally {
      await fx.cleanup();
    }
  }

  // Case 1b: Ordinary (non-quick) conversation drawing on a follow-up that used a note
  {
    const fx = await makeFixture();
    try {
      let n = 0;
      const replies = ['ALPHA_ORD_1', 'BETA_ORD_2', 'GAMMA_ORD_3', 'Day reply.', 'Follow-up reply.'];
      fx.setReply(() => replies[n++] || 'Reply.');

      const a1 = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'reader',
        prompt: 'Why the lanterns on the bridge?',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(a1.status, 200, a1.text);
      const aId = parseSse(a1.text).find((e) => e.event === 'done')?.data?.thread?.id;

      const a2 = await fx.api('POST', `/api/conversations/${aId}/turns`, {
        agent: 'claude',
        place: 'notes',
        prompt: 'Compare this with Sun note.',
        anchor: { ref: 'note:Ink/Sun.md' },
      });
      assert.equal(a2.status, 200, a2.text);
      assert.ok(fx.seen[1].prompt.includes('INK_SUN_NOTE_TOKEN'), 'A second turn saw Sun note');

      const b1 = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'reader',
        prompt: 'Why the lanterns on the bridge?',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(b1.status, 200, b1.text);
      const bId = parseSse(b1.text).find((e) => e.event === 'done')?.data?.thread?.id;
      assert.ok(fx.seen[2].prompt.includes('BETA_ORD_2'), 'ordinary Reader B saw A second turn');

      await fx.api('POST', '/api/privacy/exclusions', { ref: 'note:Ink/Sun.md', excluded: true });

      const dIdx = fx.seen.length;
      await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'Review today.', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[dIdx].prompt.includes('GAMMA_ORD_3'), 'day prompt drops ordinary B after note closes');

      const fIdx = fx.seen.length;
      await fx.api('POST', `/api/conversations/${bId}/turns`, {
        agent: 'claude',
        place: 'reader',
        prompt: 'Say more.',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.ok(!fx.seen[fIdx].prompt.includes('GAMMA_ORD_3'), 'B follow-up drops GAMMA_ORD_3 after note closes');
    } finally {
      await fx.cleanup();
    }
  }

  // =========================================================================
  // Case 2 + Later 1: Mark spanning two paragraphs (live & deleted after restart) + clean book title
  // =========================================================================
  {
    const fx = await makeFixture();
    try {
      const p2Text = fx.blocks[1].text;
      const p3Text = fx.blocks[2].text;
      const lastWordStart = p2Text.lastIndexOf(' ') + 1;
      const spanQuote = `${p2Text.slice(lastWordStart)}\n\n${p3Text.slice(0, 26)}`;

      const annRes = await fx.api('POST', '/api/annotations', {
        workId: 'w-cedar',
        textId: 't-cedar-1',
        block: 't-cedar-1:2',
        target: 't-cedar-1:2',
        start: lastWordStart,
        end: p2Text.length,
        further: [{ block: 't-cedar-1:3', start: 0, end: 26 }],
        kind: 'note',
        quote: spanQuote,
        note: 'MARKZ boats and lanterns beside the arches.',
      });
      assert.equal(annRes.status, 201, annRes.text);
      const markId = annRes.json?.id || annRes.json?.annotation?.id;

      let step = 0;
      fx.setReply(() => (step++ === 0 ? 'MARGINALZ A thought about the book.' : 'Later day reply.'));

      const d1 = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'human-memory',
        prompt: 'What did I mark today?',
        anchor: fx.dayAnchor,
      });
      assert.equal(d1.status, 200, d1.text);
      const d1Id = parseSse(d1.text).find((e) => e.event === 'done')?.data?.thread?.id;
      assert.ok(fx.seen[0].prompt.includes('MARKZ'), 'initial day prompt includes multi-paragraph mark');
      assert.ok(!fx.seen[0].prompt.includes('[object Object]'), 'day mark title does not contain [object Object]');
      assert.ok(fx.seen[0].prompt.includes('Winter Voyage'), 'day mark title shows book title');

      // Leave out paragraph 3 as a block while mark is live.
      await fx.api('POST', '/api/works/w-cedar/knows/leave-out', { ref: 't-cedar-1:3', kind: 'block', leaveOut: true });

      const freshIdx = fx.seen.length;
      await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'What did I mark today?', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[freshIdx].prompt.includes('PARTHREE'), 'fresh day omits paragraph 3 quote when block 3 left out');
      assert.ok(!fx.seen[freshIdx].prompt.includes('MARKZ'), 'fresh day omits multi-paragraph mark when block 3 left out');
      assert.ok(!fx.seen[freshIdx].prompt.includes('MARGINALZ'), 'fresh day omits MARGINALZ when block 3 left out');

      const fuIdx = fx.seen.length;
      await fx.api('POST', `/api/conversations/${d1Id}/turns`, { agent: 'claude', place: 'human-memory', prompt: 'Say more.', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[fuIdx].prompt.includes('PARTHREE'), 'day follow-up omits paragraph 3 quote');
      assert.ok(!fx.seen[fuIdx].prompt.includes('MARKZ'), 'day follow-up omits MARKZ');
      assert.ok(!fx.seen[fuIdx].prompt.includes('MARGINALZ'), 'day follow-up omits MARGINALZ');

      // Now delete the mark first, then leave out block 3 and restart.
      await fx.api('POST', '/api/works/w-cedar/knows/leave-out', { ref: 't-cedar-1:3', kind: 'block', leaveOut: false });
      const del = await fx.api('DELETE', `/api/annotations/${encodeURIComponent(markId)}`);
      assert.equal(del.status, 200, del.text);
      await fx.api('POST', '/api/works/w-cedar/knows/leave-out', { ref: 't-cedar-1:3', kind: 'block', leaveOut: true });
      await fx.restart();

      const delFreshIdx = fx.seen.length;
      await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'What did I mark today?', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[delFreshIdx].prompt.includes('MARGINALZ'), 'deleted mark still drops MARGINALZ when block 3 left out after restart');

      const delFuIdx = fx.seen.length;
      await fx.api('POST', `/api/conversations/${d1Id}/turns`, { agent: 'claude', place: 'human-memory', prompt: 'Say more.', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[delFuIdx].prompt.includes('MARGINALZ'), 'deleted mark follow-up still drops MARGINALZ after restart');

      // Also verify via privacy exclusion of block 3.
      await fx.api('POST', '/api/works/w-cedar/knows/leave-out', { ref: 't-cedar-1:3', kind: 'block', leaveOut: false });
      await fx.api('POST', '/api/privacy/exclusions', { ref: 't-cedar-1:3', excluded: true });
      const privIdx = fx.seen.length;
      await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'What did I mark today?', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[privIdx].prompt.includes('MARGINALZ'), 'deleted mark drops MARGINALZ when block 3 closed via privacy');
    } finally {
      await fx.cleanup();
    }
  }

  // =========================================================================
  // Case 3: Keep preserves full sources of an ephemeral Quick Ask (even without outboundId in body)
  // =========================================================================
  {
    const fx = await makeFixture();
    try {
      let first = true;
      fx.setReply(() => (first ? (first = false, 'KEPTZ A summary of what I just read.') : 'Later reply.'));

      const qAnchor = { workId: 'w-cedar', textId: 't-cedar-1', ref: 't-cedar-1:4', block: 't-cedar-1:4', quote: 'lanterns' };
      const qRes = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'reader',
        prompt: 'Why did they mention the bridge?',
        anchor: qAnchor,
        quick: true,
        ephemeral: true,
        allowRearrange: false,
        useMcp: false,
      });
      assert.equal(qRes.status, 200, qRes.text);
      const qDone = parseSse(qRes.text).find((e) => e.event === 'done')?.data;
      assert.ok(qDone?.outbound?.id || qDone?.outboundId, 'done event includes outbound record ID');
      assert.ok(fx.seen[0].prompt.includes('PARTHREE'), 'paragraph 3 was sent with quick ask on paragraph 4');

      // Call POST /api/conversations/keep WITHOUT outboundId (matching legacy/direct callers).
      const keptRes = await fx.api('POST', '/api/conversations/keep', {
        agent: 'claude',
        prompt: 'Why did they mention the bridge?',
        response: 'KEPTZ A summary of what I just read.',
        anchor: qAnchor,
        place: 'reader',
      });
      assert.equal(keptRes.status, 200, keptRes.text);
      const keptId = keptRes.json?.conversation?.id || keptRes.json?.summon?.id;
      assert.ok(keptId, 'kept conversation created');

      // Leave out paragraph 3 as a block.
      await fx.api('POST', '/api/works/w-cedar/knows/leave-out', { ref: 't-cedar-1:3', kind: 'block', leaveOut: true });

      const checkKeptDropped = async (label) => {
        const dIdx = fx.seen.length;
        await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'Review today.', anchor: fx.dayAnchor });
        assert.ok(!fx.seen[dIdx].prompt.includes('KEPTZ'), `${label}: day prompt drops KEPTZ`);

        const cIdx = fx.seen.length;
        await fx.api('POST', `/api/conversations/${keptId}/turns`, {
          agent: 'claude',
          place: 'reader',
          prompt: 'Say more.',
          anchor: qAnchor,
        });
        assert.ok(!fx.seen[cIdx].prompt.includes('KEPTZ'), `${label}: continuing kept conversation drops KEPTZ`);

        const rIdx = fx.seen.length;
        await fx.api('POST', '/api/summon', {
          agent: 'claude',
          place: 'reader',
          prompt: 'Why did they mention the bridge?',
          anchor: { workId: 'w-cedar', textId: 't-cedar-1', ref: 't-cedar-1:4', block: 't-cedar-1:4' },
        });
        assert.ok(!fx.seen[rIdx].prompt.includes('KEPTZ'), `${label}: fresh Reader ask drops KEPTZ`);
      };

      await checkKeptDropped('block 3 left out');

      // Also verify via privacy exclusion of paragraph 3.
      await fx.api('POST', '/api/works/w-cedar/knows/leave-out', { ref: 't-cedar-1:3', kind: 'block', leaveOut: false });
      await fx.api('POST', '/api/privacy/exclusions', { ref: 't-cedar-1:3', excluded: true });
      await checkKeptDropped('block 3 closed via privacy');

      // Reopen paragraph 3 -> KEPTZ goes along again.
      await fx.api('POST', '/api/privacy/exclusions', { ref: 't-cedar-1:3', excluded: false });
      const openIdx = fx.seen.length;
      await fx.api('POST', `/api/conversations/${keptId}/turns`, {
        agent: 'claude',
        place: 'reader',
        prompt: 'Say more now.',
        anchor: qAnchor,
      });
      assert.ok(fx.seen[openIdx].prompt.includes('KEPTZ'), 'reopening block 3 lets KEPTZ go along again');
    } finally {
      await fx.cleanup();
    }
  }

  // =========================================================================
  // Case 4: Rename while open, then close (in-app note, in-app folder, external note, external folder, copy-delete)
  // =========================================================================
  for (const mode of ['app-note', 'app-folder', 'ext-note', 'ext-folder', 'ext-copy-delete']) {
    const fx = await makeFixture();
    try {
      let first = true;
      fx.setReply(() => (first ? (first = false, 'RIBBONZ A folio printed in winter.') : 'Later reply.'));

      const n1 = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'human-memory',
        prompt: 'What is on the Sun folio?',
        anchor: { ref: 'note:Ink/Sun.md' },
      });
      assert.equal(n1.status, 200, `${mode}: ${n1.text}`);
      const n1Id = parseSse(n1.text).find((e) => e.event === 'done')?.data?.thread?.id;
      assert.ok(fx.seen[0].prompt.includes('INK_SUN_NOTE_TOKEN'), `${mode}: initial prompt received note text`);

      let closedTargetNote = 'note:Ink/Cloud.md';
      if (mode === 'app-note') {
        const mv = await fx.api('POST', '/api/notes/move', { from: 'Ink/Sun.md', to: 'Ink/Cloud.md', updateLinks: false });
        assert.equal(mv.status, 200, mv.text);
        await fx.api('POST', '/api/privacy/exclusions', { ref: 'note:Ink/Cloud.md', excluded: true });
      } else if (mode === 'app-folder') {
        const mv = await fx.api('POST', '/api/notes/move', { from: 'Ink', to: 'Page', updateLinks: false });
        assert.equal(mv.status, 200, mv.text);
        await fx.api('POST', '/api/privacy/exclusions', { ref: 'note-folder:Page', excluded: true });
        closedTargetNote = 'note:Page/Sun.md';
      } else if (mode === 'ext-note') {
        await fx.stop();
        await fs.rename(
          path.join(fx.archiveDir, 'memory', 'notes', 'Ink', 'Sun.md'),
          path.join(fx.archiveDir, 'memory', 'notes', 'Ink', 'Cloud.md')
        );
        await fx.start();
        await fx.api('POST', '/api/privacy/exclusions', { ref: 'note:Ink/Cloud.md', excluded: true });
      } else if (mode === 'ext-folder') {
        await fx.stop();
        await fs.rename(
          path.join(fx.archiveDir, 'memory', 'notes', 'Ink'),
          path.join(fx.archiveDir, 'memory', 'notes', 'Page')
        );
        await fx.start();
        await fx.api('POST', '/api/privacy/exclusions', { ref: 'note-folder:Page', excluded: true });
        closedTargetNote = 'note:Page/Sun.md';
      } else if (mode === 'ext-copy-delete') {
        await fx.stop();
        const srcPath = path.join(fx.archiveDir, 'memory', 'notes', 'Ink', 'Sun.md');
        const dstPath = path.join(fx.archiveDir, 'memory', 'notes', 'Ink', 'Cloud.md');
        const content = await fs.readFile(srcPath);
        await fs.writeFile(dstPath, content);
        await fs.unlink(srcPath);
        await fx.start();
        await fx.api('POST', '/api/privacy/exclusions', { ref: 'note:Ink/Cloud.md', excluded: true });
      }

      await fx.restart();

      const direct = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'human-memory',
        prompt: 'Read the moved note.',
        anchor: { ref: closedTargetNote },
      });
      assert.equal(direct.status, 403, `${mode}: direct question on moved closed note returns 403`);

      const dIdx = fx.seen.length;
      const dRes = await fx.api('POST', '/api/summon', {
        agent: 'claude',
        place: 'human-memory',
        prompt: 'Review today.',
        anchor: fx.dayAnchor,
      });
      assert.equal(dRes.status, 200, dRes.text);
      assert.ok(!fx.seen[dIdx].prompt.includes('RIBBONZ'), `${mode}: day prompt drops RIBBONZ`);
      assert.ok(!fx.seen[dIdx].prompt.includes('What is on the Sun folio?'), `${mode}: day prompt drops original question too`);

      const contIdx = fx.seen.length;
      const contRes = await fx.api('POST', `/api/conversations/${n1Id}/turns`, {
        agent: 'claude',
        place: 'reader',
        prompt: 'Continue from open Reader page.',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(contRes.status, 200, contRes.text);
      assert.ok(!fx.seen[contIdx].prompt.includes('RIBBONZ'), `${mode}: continuing from open Reader page drops RIBBONZ`);
      assert.ok(!fx.seen[contIdx].prompt.includes('What is on the Sun folio?'), `${mode}: continuing drops original question too`);
    } finally {
      await fx.cleanup();
    }
  }

  // =========================================================================
  // Case 5: Ordinary open follow-up keeps the immediately preceding answer (no false cycle)
  // =========================================================================
  {
    const fx = await makeFixture();
    try {
      const answers = ['A1_UNIQUE_TOK', 'B1_UNIQUE_TOK', 'A2_UNIQUE_TOK', 'B2_UNIQUE_TOK', 'B3_UNIQUE_TOK'];
      let i = 0;
      fx.setReply(() => answers[i++] || 'Reply.');

      const a1 = await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'What about today?', anchor: fx.dayAnchor });
      assert.equal(a1.status, 200, a1.text);
      const aId = parseSse(a1.text).find((e) => e.event === 'done')?.data?.thread?.id;

      const b1 = await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'What about today?', anchor: fx.dayAnchor });
      assert.equal(b1.status, 200, b1.text);
      const bId = parseSse(b1.text).find((e) => e.event === 'done')?.data?.thread?.id;

      const a2 = await fx.api('POST', `/api/conversations/${aId}/turns`, { agent: 'claude', place: 'human-memory', prompt: 'Say more.', anchor: fx.dayAnchor });
      assert.equal(a2.status, 200, a2.text);

      const b2Idx = fx.seen.length;
      const b2 = await fx.api('POST', `/api/conversations/${bId}/turns`, { agent: 'claude', place: 'human-memory', prompt: 'Say more.', anchor: fx.dayAnchor });
      assert.equal(b2.status, 200, b2.text);
      assert.ok(fx.seen[b2Idx].prompt.includes('A2_UNIQUE_TOK'), 'B2 prompt includes A2');

      const b3Idx = fx.seen.length;
      const b3 = await fx.api('POST', `/api/conversations/${bId}/turns`, { agent: 'claude', place: 'human-memory', prompt: 'Say more.', anchor: fx.dayAnchor });
      assert.equal(b3.status, 200, b3.text);
      assert.ok(fx.seen[b3Idx].prompt.includes('B2_UNIQUE_TOK'), 'B3 prompt keeps immediately preceding answer B2');
      const b3Done = parseSse(b3.text).find((e) => e.event === 'done')?.data;
      assert.ok(!(b3Done?.knows?.summary || '').includes('stayed out (private)'), `B3 receipt has no false private drop (${b3Done?.knows?.summary})`);
    } finally {
      await fx.cleanup();
    }
  }

  // =========================================================================
  // Case 6 (Later 2): Legacy turn with missing `items` array or missing `outboundId`
  // =========================================================================
  {
    const fx = await makeFixture();
    try {
      await fs.writeFile(
        path.join(fx.archiveDir, 'memory', 'yours', `${fx.today}-second.json`),
        JSON.stringify({
          id: `h-${fx.today}-second`,
          date: fx.today,
          title: 'Second entry',
          kind: 'reflection',
          voice: 'you',
          text: ['SECOND_ENTRY_TOKEN Details about the afternoon ledger.'],
        }, null, 2),
        'utf8'
      );
      await fx.restart();

      let step = 0;
      fx.setReply(() => {
        step += 1;
        if (step === 1) return 'LEGACY_ITEMS_MISSING_ANS Both entries discussed.';
        if (step === 2) return 'LEGACY_NO_OUTBOUND_ANS Both entries again.';
        return 'Later reply.';
      });

      const r1 = await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'Summarise today.', anchor: fx.dayAnchor });
      assert.equal(r1.status, 200, r1.text);
      const t1Id = parseSse(r1.text).find((e) => e.event === 'done')?.data?.thread?.id;

      const r2 = await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'Summarise today again.', anchor: fx.dayAnchor });
      assert.equal(r2.status, 200, r2.text);
      const t2Id = parseSse(r2.text).find((e) => e.event === 'done')?.data?.thread?.id;

      // Simulate pre-change records:
      // - t1: strip `sources` from turn-2 and remove ONLY `items` from its matching outbound row.
      // - t2: strip `sources` and `outboundId` from turn-2.
      const t1File = path.join(fx.archiveDir, 'summons', `${t1Id}.json`);
      const t1Doc = JSON.parse(await fs.readFile(t1File, 'utf8'));
      const t1OutId = t1Doc.turns[1].outboundId;
      delete t1Doc.turns[1].sources;
      await fs.writeFile(t1File, JSON.stringify(t1Doc, null, 2), 'utf8');

      const outFile = path.join(fx.archiveDir, 'privacy', 'outbound.jsonl');
      const outLines = (await fs.readFile(outFile, 'utf8')).trim().split('\n').map((l) => {
        const obj = JSON.parse(l);
        if (obj.id === t1OutId) {
          delete obj.items;
          delete obj.sources;
        }
        return JSON.stringify(obj);
      });
      await fs.writeFile(outFile, outLines.join('\n') + '\n', 'utf8');

      const t2File = path.join(fx.archiveDir, 'summons', `${t2Id}.json`);
      const t2Doc = JSON.parse(await fs.readFile(t2File, 'utf8'));
      delete t2Doc.turns[1].sources;
      delete t2Doc.turns[1].outboundId;
      await fs.writeFile(t2File, JSON.stringify(t2Doc, null, 2), 'utf8');

      // Nothing closed or left out yet -> unknown legacy answers still go along.
      const openIdx = fx.seen.length;
      await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'Check open.', anchor: fx.dayAnchor });
      assert.ok(fx.seen[openIdx].prompt.includes('LEGACY_ITEMS_MISSING_ANS'), 'with nothing closed since, unknown record goes along');
      assert.ok(fx.seen[openIdx].prompt.includes('LEGACY_NO_OUTBOUND_ANS'), 'with nothing closed since, missing outboundId goes along');

      // Wait briefly and close the second entry -> both unknown answers MUST stay out now!
      await new Promise((r) => setTimeout(r, 1100));
      await fx.api('POST', '/api/privacy/exclusions', { ref: `h-${fx.today}-second`, excluded: true });

      const closedIdx = fx.seen.length;
      await fx.api('POST', '/api/summon', { agent: 'claude', place: 'human-memory', prompt: 'Check after closing second.', anchor: fx.dayAnchor });
      assert.ok(!fx.seen[closedIdx].prompt.includes('LEGACY_ITEMS_MISSING_ANS'), 'record missing items stays out once something is closed');
      assert.ok(!fx.seen[closedIdx].prompt.includes('LEGACY_NO_OUTBOUND_ANS'), 'answer missing outboundId stays out once something is closed');
    } finally {
      await fx.cleanup();
    }
  }

  // =========================================================================
  // Case 7: Stopped/partial run preserves flat sources on disk and stays out when source closes
  // =========================================================================
  {
    const fx = await makeFixture();
    try {
      const { runConversationTurn } = await import('../server/agents/threads.mjs');
      const ac = new AbortController();
      let stoppedThreadId = null;
      await assert.rejects(
        () => runConversationTurn(fx.archiveDir, {
          agent: 'claude',
          place: 'notes',
          prompt: 'Read the Sun note.',
          anchor: { ref: 'note:Ink/Sun.md' },
          signal: ac.signal,
          allowRearrange: false,
          useMcp: false,
          runner: async (opts) => {
            opts.onDelta?.('PARTIAL_RIBBON_STOPPED_TOK ');
            ac.abort();
            throw Object.assign(new Error('Stopped.'), { aborted: true });
          },
        }),
        (err) => {
          stoppedThreadId = err?.thread?.id || null;
          return Boolean(err?.stopped && stoppedThreadId);
        }
      );
      assert.ok(stoppedThreadId, 'stopped conversation saved');
      const saved = JSON.parse(await fs.readFile(path.join(fx.archiveDir, 'summons', `${stoppedThreadId}.json`), 'utf8'));
      const stoppedTurn = saved.turns.find((t) => t.by === 'claude');
      assert.equal(stoppedTurn?.status, 'stopped');
      assert.ok(Array.isArray(stoppedTurn?.sources) && stoppedTurn.sources.some((s) => s.ref === 'note:Ink/Sun.md'), 'stopped turn persists flat sources');

      await fx.api('POST', '/api/privacy/exclusions', { ref: 'note:Ink/Sun.md', excluded: true });
      const idx = fx.seen.length;
      const cont = await fx.api('POST', `/api/conversations/${stoppedThreadId}/turns`, {
        agent: 'claude',
        place: 'reader',
        prompt: 'Continue from open Reader page.',
        anchor: fx.readerAnchor,
        horizonHint: fx.readerHorizon,
      });
      assert.equal(cont.status, 200, cont.text);
      assert.ok(!fx.seen[idx].prompt.includes('PARTIAL_RIBBON_STOPPED_TOK'), 'stopped partial turn stays out once its source closes');
    } finally {
      await fx.cleanup();
    }
  }

  console.log('All flat turn-sources checks passed');
} finally {
  if (origAppData === undefined) delete process.env.ALEXANDRIA_APP_DATA;
  else process.env.ALEXANDRIA_APP_DATA = origAppData;
  resetConversationRunner();
}
