#!/usr/bin/env node
// UI test through the page for:
// 1. Asking on a day's own page sends the whole day (entries, marks, answers); a closed entry stays out without blocking the rest.
// 2. "Say more" in an open Reader conversation keeps the first answer after resizing smaller, and reports when a turn stayed out for privacy.
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { setExclusion } from '../server/memory/index.mjs';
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
let replyText = 'First wide-page reply.';
const standIn = async ({ prompt, onDelta }) => {
  seenPrompts.push(prompt);
  const out = replyText;
  onDelta(out);
  return out;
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

  // Import sample book so we have real chapters and blocks for Reader + day mark.
  const imp = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'sample.epub' },
    body: createSampleEpub(),
  });
  must(imp.ok, 'import sample epub');
  const impJson = await imp.json();
  const workId = impJson.work?.id || impJson.id || impJson.works?.[0]?.id;
  const textsRes = await fetch(`${srv.baseUrl}/api/works/${encodeURIComponent(workId)}/texts`, { headers: srv.headers });
  const textsJson = await textsRes.json();
  const firstTextId = (textsJson.texts || [])[0].id;
  const chapRes = await fetch(`${srv.baseUrl}/api/texts/${encodeURIComponent(firstTextId)}`, { headers: srv.headers });
  const chapJson = await chapRes.json();
  const blocks = chapJson.blocks || chapJson.text?.blocks || [];
  must(blocks.length >= 2, 'sample book has multiple blocks');

  // Seed day 2026-12-05 with a multi-paragraph entry, a second entry, a book mark, and an earlier answer.
  const yoursDir = path.join(srv.archiveDir, 'memory', 'yours');
  fs.mkdirSync(yoursDir, { recursive: true });
  fs.writeFileSync(
    path.join(yoursDir, '2026-12-05.md'),
    [
      '---',
      'id: h-2026-12-05',
      'date: 2026-12-05',
      'title: 5 December 2026',
      'kind: journal',
      'voice: human',
      '---',
      '',
      'First line of the fifth of December, long enough to fill the opening preview on its own.',
      '',
      'UI_DAY05_PARA2_MARKER_41 Argued with myself about whether the opening chapter starts too late.',
    ].join('\n')
  );
  fs.writeFileSync(
    path.join(yoursDir, '2026-12-05-evening.md'),
    [
      '---',
      'id: h-2026-12-05-evening',
      'date: 2026-12-05',
      'title: Evening note',
      'kind: journal',
      'voice: human',
      '---',
      '',
      'UI_DAY05_SECOND_ENTRY_42 Decided to keep the quiet opening after all.',
    ].join('\n')
  );
  const notesDir = path.join(srv.archiveDir, 'notes');
  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(
    path.join(notesDir, `${workId}.jsonl`),
    JSON.stringify({
      id: 'a-ui-day05',
      workId,
      textId: firstTextId,
      target: blocks[0].id,
      kind: 'note',
      date: '2026-12-05',
      quote: (blocks[0].text || '').slice(0, 40),
      note: 'UI_DAY05_BOOK_MARK_43 Important note written on December 5.',
    }) + '\n'
  );
  const summonsDir = path.join(srv.archiveDir, 'summons');
  fs.mkdirSync(summonsDir, { recursive: true });
  fs.writeFileSync(
    path.join(summonsDir, 's-0901.json'),
    JSON.stringify({
      id: 's-0901',
      date: '2026-12-05',
      createdAt: '2026-12-05T14:00:00Z',
      updatedAt: '2026-12-05T14:00:05Z',
      surface: 'reader',
      place: 'reader',
      agent: 'claude',
      participants: ['claude'],
      anchor: { workId, textId: firstTextId, ref: blocks[0].id, quote: (blocks[0].text || '').slice(0, 30) },
      prompt: 'What is the opening mood?',
      response: ['UI_DAY05_ANSWER_44 It opens with quiet anticipation.'],
      turns: [
        { id: 'turn-1', by: 'you', text: 'What is the opening mood?', at: '2026-12-05T14:00:00Z', status: 'done' },
        { id: 'turn-2', by: 'claude', text: 'UI_DAY05_ANSWER_44 It opens with quiet anticipation.', at: '2026-12-05T14:00:05Z', status: 'done' },
      ],
    }, null, 2)
  );

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce', bypassCSP: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 10000);
  page.on('pageerror', (e) => errors.push(e.message));
  await ctx.addInitScript((p) => {
    const real = window.fetch;
    window.fetch = (url, o) => {
      const s = String(url);
      if (s.endsWith('/api/agents')) {
        return Promise.resolve(new Response(JSON.stringify([{ id: 'claude', installed: true }]), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      const [, kept] = ((!o?.method || o.method === 'GET') && /(\/api\/conversations\/s-\d+)$/.exec(s)) || /(\/api\/answers\/(?!left$).+)$/.exec(s) || [];
      return real(kept ? `http://127.0.0.1:${p}${kept}` : s.endsWith('/api/summon') ? `http://127.0.0.1:${p}/` : url, o);
    };
  }, port);

  await runner.check('Asking on a day page sends the full day and continues when one entry is closed', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#human-memory/h-2026-12-05`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.db-day[data-id="h-2026-12-05"]');

    // Focus outside an editable box, press 'a' to open Ask anchored to this day.
    await page.locator('.db-day[data-date="2026-12-05"] .db-date').first().click();
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg .dl-line');
    replyText = 'You weighed keeping the quiet opening against starting later.';
    const beforeCount = seenPrompts.length;
    await page.fill('.dlg .dl-line', 'What was I arguing with myself about on this day?');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeCount, 'day ask reached stand-in');
    await page.waitForSelector('.dlg .dl-knows-toggle');

    const sentPrompt = seenPrompts.at(-1);
    must(sentPrompt.includes('UI_DAY05_PARA2_MARKER_41'), 'day page prompt includes later paragraph');
    must(sentPrompt.includes('UI_DAY05_SECOND_ENTRY_42'), 'day page prompt includes second entry');
    must(sentPrompt.includes('UI_DAY05_BOOK_MARK_43'), 'day page prompt includes day book mark');
    must(sentPrompt.includes('UI_DAY05_ANSWER_44'), 'day page prompt includes day earlier answer');

    // Close the primary entry h-2026-12-05, reload the day page, and ask again:
    // the closed entry stays out and does NOT stop the question about the rest of the day.
    await setExclusion(srv.archiveDir, 'h-2026-12-05', true, { label: '5 December 2026' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.db-day[data-id="h-2026-12-05"]');
    await page.locator('.db-day[data-date="2026-12-05"] .db-date').first().click();
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg .dl-line');
    const beforeClosedDay = seenPrompts.length;
    await page.fill('.dlg .dl-line', 'What else is on this day?');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeClosedDay, 'rest-of-day ask succeeded');
    await page.waitForSelector('.dlg .dl-a .ans-body');
    const restPrompt = seenPrompts.at(-1);
    must(!restPrompt.includes('UI_DAY05_PARA2_MARKER_41'), 'closed entry omitted from rest-of-day prompt');
    must(restPrompt.includes('UI_DAY05_SECOND_ENTRY_42'), 'open second entry included in rest-of-day prompt');
    must(restPrompt.includes('UI_DAY05_BOOK_MARK_43'), 'open mark included in rest-of-day prompt');
  });

  await runner.check('Say more keeps the open conversation answer after shrinking viewport and reports private dropped turns', async () => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#reader/${encodeURIComponent(firstTextId)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book [data-block]');

    await page.keyboard.press('a');
    await page.waitForSelector('.dlg .dl-line');
    replyText = 'UI_WIDE_FIRST_ANSWER_801 The opening introduces the central motif.';
    const beforeFirst = seenPrompts.length;
    await page.fill('.dlg .dl-line', 'Analyze the opening of this page in light of my notes.');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeFirst, 'first Reader ask reached stand-in');
    await page.waitForSelector('.dlg .dl-a:has-text("UI_WIDE_FIRST_ANSWER_801")');

    // Shrink the window (1280x800) so the visible page end moves earlier, then ask "Say more" in the SAME open conversation.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(150);
    replyText = 'UI_FOLLOWUP_ANSWER_802 Expanding on that first answer.';
    const beforeFollow = seenPrompts.length;
    const replyBtn = page.locator('.dlg button:has-text("Reply")');
    if (await replyBtn.count()) await replyBtn.first().click();
    await page.waitForSelector('.dlg .dl-line');
    await page.fill('.dlg .dl-line', 'Say more.');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeFollow, 'Say more follow-up reached stand-in');
    await page.waitForSelector('.dlg .dl-a:has-text("UI_FOLLOWUP_ANSWER_802")');

    const followPrompt = seenPrompts.at(-1);
    must(followPrompt.includes('Analyze the opening of this page in light of my notes.'), 'first question kept in Say more prompt');
    must(followPrompt.includes('UI_WIDE_FIRST_ANSWER_801'), 'first answer kept in Say more prompt after shrinking viewport');

    // Now close the book note that the first answer drew on (a-ui-day05), then send another follow-up:
    // the earlier answer is dropped for privacy AND the new answer's knows: line says so.
    await setExclusion(srv.archiveDir, 'a-ui-day05', true, { label: 'December 5 note' });
    replyText = 'UI_AFTER_CLOSE_803 Answering without the closed turn.';
    const beforeClosed = seenPrompts.length;
    if (await replyBtn.count()) await replyBtn.first().click();
    await page.waitForSelector('.dlg .dl-line');
    await page.fill('.dlg .dl-line', 'And what else?');
    await page.keyboard.press('Enter');
    await waitForCondition(() => seenPrompts.length > beforeClosed, 'post-close follow-up reached stand-in');
    await page.waitForSelector('.dlg .dl-a:has-text("UI_AFTER_CLOSE_803")');

    const postClosePrompt = seenPrompts.at(-1);
    must(!postClosePrompt.includes('UI_WIDE_FIRST_ANSWER_801'), 'turn drawing on closed note dropped from follow-up prompt');
    const knowsToggles = await page.locator('.dlg .dl-knows-toggle').allTextContents();
    const lastKnows = (knowsToggles.at(-1) || '').trim();
    must(/earlier answer(?:s)? stayed out \(private\)/i.test(lastKnows), `expected knows line to report dropped turn, got: ${lastKnows}`);
  });

  await runner.check('No page errors', async () => {
    must(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (agents) await new Promise((r) => agents.close(r));
  if (srv) await srv.stop().catch(() => {});
}
process.exit(runner.finish());
