#!/usr/bin/env node
// UI test: quiet "knows: ..." line under an answer, expanding to links + per-book "Leave out" / "Put back".
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { gatherContext, saveBookStory, setBookLeftOut } from '../server/agents/knows.mjs';
import { buildArchivePromptContext } from '../server/vocab/archive-index.mjs';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;
let agents = null;

const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

const seenPrompts = [];
const standIn = async ({ prompt, onDelta }) => {
  seenPrompts.push(prompt);
  const reply = 'This passage opens the scene clearly.';
  onDelta(reply);
  return reply;
};

const startStandInServer = () =>
  new Promise((resolve) => {
    agents = createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      const [, name, stops] = /\/api\/answers\/([\w-]+)(\/stop)?$/.exec(req.url) || [];
      if (stops) return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(stopAnswer(srv.archiveDir, name)));
      if (name) return hearAnswer(srv.archiveDir, name, res) || res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"Not running."}');
      if (req.method === 'GET') {
        return getConversation(srv.archiveDir, path.basename(req.url))
          .then((c) => withMemory(srv.archiveDir, c))
          .then((conversation) => res.writeHead(conversation ? 200 : 404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ conversation })));
      }
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const q = JSON.parse(raw);
        handleSummon(req, res, srv.archiveDir, q, { runner: standIn });
      });
    }).listen(0, '127.0.0.1', () => resolve(agents.address().port));
  });

try {
  const port = await startStandInServer();
  srv = await startRealServer();

  // Import sample book and inspect its work/chapter/block ids.
  const imp = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'sample.epub' },
    body: createSampleEpub(),
  });
  if (!imp.ok) throw new Error(`import failed: ${await imp.text()}`);
  const impJson = await imp.json();
  const workId = impJson.work?.id || impJson.id || impJson.works?.[0]?.id;
  must(workId, `work id present (got ${JSON.stringify(impJson).slice(0, 200)})`);

  const corpusRes = await fetch(`${srv.baseUrl}/api/corpus.json?mode=full`, { headers: srv.headers });
  const corpus = await corpusRes.json();
  const work = corpus.works.find((w) => w.id === workId);
  const firstTextId = work.anchorTexts[0];
  const textRes = await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(firstTextId)}`, { headers: srv.headers });
  const textDoc = await textRes.json();
  const blk0 = textDoc.blocks[0];
  const blk1 = textDoc.blocks[1] || blk0;

  // Seed one open margin note, one earlier question, and a saved story-so-far.
  fs.mkdirSync(path.join(srv.archiveDir, 'notes'), { recursive: true });
  fs.writeFileSync(
    path.join(srv.archiveDir, 'notes', `${workId}.jsonl`),
    JSON.stringify({
      id: 'a-knows-ui-1',
      date: '2026-12-20',
      kind: 'note',
      workId,
      textId: firstTextId,
      target: blk0.id,
      block: blk0.id,
      quote: (blk0.text || '').slice(0, 40),
      note: 'UI_KNOWS_NOTE_MARKER_77 Check this opening motif.',
    }) + '\n',
  );
  fs.mkdirSync(path.join(srv.archiveDir, 'summons'), { recursive: true });
  fs.writeFileSync(
    path.join(srv.archiveDir, 'summons', 's-901.json'),
    JSON.stringify({
      id: 's-901',
      date: '2026-12-18',
      createdAt: '2026-12-18T10:00:00Z',
      updatedAt: '2026-12-18T10:00:00Z',
      surface: 'reader',
      place: 'reader',
      agent: 'codex',
      participants: ['codex'],
      anchor: { ref: blk0.id, workId, textId: firstTextId, block: blk0.id, quote: (blk0.text || '').slice(0, 40) },
      prompt: 'UI_KNOWS_EARLIER_Q_88 What sets the opening tone?',
      response: ['It opens quietly before the conflict arrives.'],
      turns: [
        { id: 'turn-1', by: 'you', text: 'UI_KNOWS_EARLIER_Q_88 What sets the opening tone?', status: 'done', at: '2026-12-18T10:00:00Z' },
        { id: 'turn-2', by: 'codex', text: 'It opens quietly before the conflict arrives.', status: 'done', at: '2026-12-18T10:00:05Z' },
      ],
    }, null, 2),
  );
  await saveBookStory(srv.archiveDir, workId, {
    horizon: { textId: firstTextId, chapterIdx: 0, blockId: blk0.id, blockIdx: 0 },
    summary: 'UI_KNOWS_STORY_MARKER_99 The book opens in a quiet room.',
    agent: 'claude',
    threadId: 's-901',
  });

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', (e) => errors.push(e.message));
  await ctx.addInitScript((p) => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const s = String(url);
      if (s.endsWith('/api/agents')) {
        return Promise.resolve(new Response(JSON.stringify([{ id: 'claude', installed: true }, { id: 'codex', installed: true }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(s)) || /(\/api\/answers\/(?!left$).+)$/.exec(s) || [];
      return real(kept ? `http://127.0.0.1:${p}${kept}` : s.endsWith('/api/summon') ? `http://127.0.0.1:${p}/` : url, o);
    };
  }, port);

  await runner.check('Quiet knows: line renders under Reader answer, expands to links, and leave-out updates next question', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html#reader/${encodeURIComponent(firstTextId)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');

    // Open Ask via keyboard ('a') and submit a question.
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg .dl-line');
    await page.fill('.dlg .dl-line', 'Analyze the opening in light of my notes.');
    await page.keyboard.press('Enter');

    await page.waitForSelector('.dlg .dl-knows-toggle');
    const summaryText = (await page.textContent('.dlg .dl-knows-toggle')).trim();
    must(!/^knows:/i.test(summaryText), `Expected quieter receipt without "knows:" prefix, got: ${summaryText}`);
    must(/this chapter/i.test(summaryText), `Expected "this chapter" in: ${summaryText}`);
    must(/1 earlier\b/i.test(summaryText) && !/earlier question/i.test(summaryText), `Expected concise "1 earlier" in: ${summaryText}`);
    must(/story so far/i.test(summaryText), `Expected "story so far" in: ${summaryText}`);
    must(summaryText.includes('1 note'), `Expected "1 note" in: ${summaryText}`);
    must(seenPrompts.at(-1).includes('UI_KNOWS_NOTE_MARKER_77'), 'First prompt included the open note');

    // Expand the knows: list via keyboard (Enter) and check links + Leave out buttons.
    await page.focus('.dlg .dl-knows-toggle');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.dlg .dl-knows-list');
    const expanded = await page.getAttribute('.dlg .dl-knows-toggle', 'aria-expanded');
    must(expanded === 'true', 'knows toggle aria-expanded is true');
    // After the initial GET /api/works/:id/knows redraw completes, focus must remain on the toggle (not drop to document.body).
    await page.waitForTimeout(150);
    const toggleStillFocused = await page.evaluate(() => Boolean(document.activeElement?.classList?.contains('dl-knows-toggle')));
    must(toggleStillFocused, 'Focus stayed on knows toggle after initial GET completed');

    const links = await page.locator('.dlg .dl-knows-link').count();
    must(links >= 3, `Expected at least 3 clickable links (chapter, earlier question, note), got ${links}`);

    // Leave out the note via its button and verify focus stays on the button and flips to "Put back".
    const noteOutBtn = page.locator('.dlg .dl-knows-out[data-ref="a-knows-ui-1"]');
    await noteOutBtn.focus();
    await page.keyboard.press('Enter');
    await waitForCondition(async () => (await noteOutBtn.textContent())?.trim() === 'Put back', { timeoutMs: 4000 });
    const activeRef = await page.evaluate(() => document.activeElement?.dataset?.ref || '');
    must(activeRef === 'a-knows-ui-1', `Focus preserved on leave-out button (got "${activeRef}")`);

    // Ask a follow-up question in the same dialogue: the left-out note must NOT be sent or listed.
    const beforeFollow = seenPrompts.length;
    await page.fill('.dlg .dl-line', 'And what about the motif?');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeFollow, { timeoutMs: 5000 });
    await waitForCondition(async () => (await page.locator('.dlg .dl-knows-toggle').count()) >= 1 && (await page.locator('.dlg .ans-pulse').count()) === 0, { timeoutMs: 5000 });

    const secondPrompt = seenPrompts[beforeFollow];
    const hitIdx = secondPrompt.indexOf('UI_KNOWS_NOTE_MARKER_77');
    must(hitIdx === -1, `Left-out note stayed out of second prompt (found: ${secondPrompt.slice(Math.max(0, hitIdx - 120), hitIdx + 120)})`);
    must(secondPrompt.includes('UI_KNOWS_EARLIER_Q_88'), 'Non-left-out earlier question remained');

    const secondSummary = (await page.locator('.dlg .dl-knows-toggle').last().textContent()).trim();
    must(!secondSummary.includes('1 note'), `Left-out note omitted from new receipt: ${secondSummary}`);

    // Put the note back using the API or first turn? Expand first exchange to put it back, or call endpoint and verify third question restores it.
    const putBackRes = await page.evaluate(async (wid) => {
      const r = await fetch(`/api/works/${encodeURIComponent(wid)}/knows/leave-out`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': localStorage.getItem('alexandria.token') || '' },
        body: JSON.stringify({ ref: 'a-knows-ui-1', leaveOut: false }),
      });
      return r.ok;
    }, workId);
    must(putBackRes, 'Put back succeeded');

    const beforeThird = seenPrompts.length;
    await page.fill('.dlg .dl-line', 'Analyze the note again now.');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeThird, { timeoutMs: 5000 });
    must(seenPrompts[beforeThird].includes('UI_KNOWS_NOTE_MARKER_77'), 'Restored note returned in third prompt');

    // Sibling chapter excerpt in rearrangement context must honor per-book leave-out and horizon.
    const textsRes = await page.evaluate(async (wid) => {
      const r = await fetch(`/api/works/${encodeURIComponent(wid)}/texts`, {
        headers: { 'X-Alexandria-Token': localStorage.getItem('alexandria.token') || '' },
      });
      return r.json();
    }, workId);
    const ch1 = textsRes.texts?.[0];
    const ch2 = textsRes.texts?.[1];
    if (ch1 && ch2 && ch1.blocks?.[0]?.id && ch2.blocks?.[0]?.id) {
      const ch1FirstBlockId = ch1.blocks[0].id;
      const ch1FirstWords = String(ch1.blocks[0].text || '').trim().slice(0, 28);
      await setBookLeftOut(srv.archiveDir, workId, { ref: ch1FirstBlockId, kind: 'block', leaveOut: true });
      const knowsCtx = await gatherContext(srv.archiveDir, {
        mode: 'ask',
        anchor: { workId, textId: ch2.id, block: ch2.blocks[0].id },
        horizonHint: { pageEnd: { textId: ch2.id, block: ch2.blocks[0].id } },
      });
      const archCtx = await buildArchivePromptContext(srv.archiveDir, {
        place: 'reader',
        state: { openText: { id: ch2.id, title: ch2.title }, supportedVerbs: ['page.fold'] },
        knowsCtx,
      });
      must(ch1FirstWords && !archCtx.includes(ch1FirstWords), `Left-out sibling opening block leaked into rearrangement context: ${archCtx}`);
      await setBookLeftOut(srv.archiveDir, workId, { ref: ch1FirstBlockId, kind: 'block', leaveOut: false });
    }

    must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
  if (agents) {
    agents.closeAllConnections?.();
    agents.close();
  }
}

process.exit(runner.finish() ? 1 : 0);
