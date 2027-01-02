#!/usr/bin/env node
// Finding earlier answers while reading a long book:
// 1. Asking "What did we say about ..." in Chapter 9 stays on normal (full) context, ranks the matching Chapter 2
//    question/quote ahead of incidental mentions in closer chapters, and brings along its follow-up answer.
// 2. Global Search (Ctrl+K) indexes follow-up turns, shows book + chapter in Agents subtitles, and clicking an Agents
//    hit jumps to the exact block and opens the Ask or Explain answer automatically.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import path from 'node:path';
import { getConversation, handleSummon, withMemory } from '../server/agents.mjs';
import { hearAnswer, stopAnswer } from '../server/agents/going-on.mjs';
import { routeQuestion } from '../server/agents/route-model.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const promptsSeen = [];

const chapters = Array.from({ length: 10 }, (_, idx) => {
  const n = idx + 1;
  const title = n === 2
    ? 'Chapter 2. Osterwald’s Lemma and the Salt Ledger'
    : n === 9
      ? 'Chapter 9. Return to the Sounding Pier'
      : `Chapter ${n}. Winter Survey ${n}`;
  const body = [];
  if (n === 2) {
    body.push(
      'In the winter of 1784, Archon Veren entered Osterwald’s Lemma into the Salt Ledger at the northern pier, insisting that every sounding carried a hidden parallax error.',
      'Kestler disputed the Salt Meridian correction over three damp notebooks, arguing that the brass astrolabe warped whenever harbour mist froze across its vernier scale.',
    );
  } else if (n === 9) {
    body.push(
      'Nine winters later, Kestler stood again on the sounding pier and recalled Osterwald’s Lemma, wondering what had been concluded about the parallax error.',
      'Across the quiet basin, the fourth bell rang through sea fog as if answering the old notebooks from the second winter.',
    );
  }
  for (let p = body.length; p < 6; p++) {
    body.push(`Section ${n}.${p + 1} traces how Kestler measured the sounding line along pier ${((n + p) % 5) + 1} while comparing the brass astrolabe against Veren’s winter tide tables.`);
  }
  return { title, body };
});

const standIn = async ({ prompt, onDelta }) => {
  promptsSeen.push(prompt);
  const ownPrompt = prompt.replace(/<archive-material[\s\S]*?<\/archive-material>/g, '');
  let reply;
  if (ownPrompt.includes('What did we say about')) {
    reply = 'In Chapter 2 we noted that Osterwald’s Lemma corrects a drift of three arc-minutes.';
  } else if (ownPrompt.includes('How many arc-minutes')) {
    reply = 'FOLLOWUP_DRIFT_3ARCMIN: Exactly three arc-minutes of thermal contraction in the brass vernier.';
  } else if (ownPrompt.includes('why does Veren worry about parallax')) {
    reply = 'CH2_OSTERWALD_ASK: Osterwald’s Lemma explains pre-dawn sounding parallax at the northern pier.';
  } else if (/Chosen words[^:]*:\s*"Salt Meridian"/.test(prompt)) {
    reply = 'CH2_MERIDIAN_EXPLAIN: The Salt Meridian correction accounts for freezing mist on Kestler’s vernier scale.';
  } else {
    reply = 'Incidental note mentioning Osterwald in passing while summarizing the harbour tide table.';
  }
  onDelta(reply);
  return reply;
};

const srv = await startRealServer({ name: 'ui-find-earlier', env: { ...process.env, ALEXANDRIA_AGENTS: 'none' } });
const agentServer = createServer((req, res) => {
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
  req.on('end', () => handleSummon(req, res, srv.archiveDir, JSON.parse(raw), { runner: standIn }));
});
const agentPort = await new Promise((resolve) => agentServer.listen(0, '127.0.0.1', () => resolve(agentServer.address().port)));
const browser = await launchBrowser();

const askApi = async (body) => {
  const res = await fetch(`http://127.0.0.1:${agentPort}/api/summon`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
    body: JSON.stringify(body),
  });
  const txt = await res.text();
  const doneLine = txt.split('\n').filter((l) => l.startsWith('data: ')).at(-1);
  return doneLine ? JSON.parse(doneLine.slice(6)) : null;
};

try {
  await runner.check('routeQuestion keeps recall prompts out of quick tier', () => {
    for (const q of [
      'What did we say about Osterwald’s Lemma?',
      'Remind me what we discussed about Veren',
      'What was our earlier conclusion on the Salt Meridian?',
    ]) {
      const r = routeQuestion({ prompt: q, place: 'reader', quote: 'Osterwald’s Lemma' });
      assert.equal(r.tier, 'normal', `${q} must not downgrade to quick (got ${r.tier}/${r.reason})`);
      assert.equal(r.reason, 'earlier-recall');
    }
  });

  const imported = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'The Meridian Concordance',
    author: 'Clara Fenwick',
    year: '1898',
    chapters,
  }), 'meridian-concordance.epub');
  const workId = imported.work.id;
  const { texts } = await (await fetch(`${srv.baseUrl}/api/works/${workId}/texts?include=blocks`, { headers: srv.headers })).json();
  const ch2 = texts[1], ch9 = texts[8];
  const ch2b0 = ch2.blocks.find((b) => b.text?.includes('Osterwald'));
  const ch2b1 = ch2.blocks.find((b) => b.text?.includes('Salt Meridian'));
  const ch9b0 = ch9.blocks.find((b) => b.text?.includes('Osterwald'));

  // Seed Chapter 2 Ask (+ follow-up), Chapter 2 Explain, and 8 other questions across Chapters 1..9 (including one in Ch 9 whose reply mentions Osterwald).
  const q2 = await askApi({
    agent: 'claude',
    place: 'reader',
    prompt: 'What is Osterwald’s Lemma here and why does Veren worry about parallax?',
    anchor: { workId, textId: ch2.id, block: ch2b0.id, ref: ch2b0.id, start: 38, end: 55, quote: 'Osterwald’s Lemma', chosen: true },
  });
  await new Promise((r) => setTimeout(r, 30));
  await askApi({
    agent: 'claude',
    place: 'reader',
    threadId: q2.thread.id,
    prompt: 'How many arc-minutes was the drift?',
    anchor: { workId, textId: ch2.id, block: ch2b0.id, ref: ch2b0.id, start: 38, end: 55, quote: 'Osterwald’s Lemma', chosen: true },
  });
  await askApi({
    agent: 'claude',
    place: 'reader',
    anchor: { workId, textId: ch2.id, block: ch2b1.id, ref: ch2b1.id, start: 21, end: 34, quote: 'Salt Meridian', chosen: true },
    explain: { depth: 'brief', wholePage: false },
  });
  for (const ci of [0, 2, 3, 4, 5, 6, 7, 8]) {
    const t = texts[ci];
    const blk = t.blocks.find((b) => b.text && b.text.length > 40);
    await askApi({
      agent: 'claude',
      place: 'reader',
      prompt: `Chapter ${ci + 1} tide check: how does Kestler log the wall?`,
      anchor: { workId, textId: t.id, block: blk.id, ref: blk.id, start: 0, end: 30, quote: blk.text.slice(0, 30), chosen: true },
    });
  }

  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/agents', (r) => r.fulfill({ json: [
    { id: 'claude', installed: true, signedIn: true, version: '2.1.4' },
    { id: 'codex', installed: false, signedIn: false, version: null },
    { id: 'antigravity', installed: false, signedIn: false, version: null },
  ] }));
  await page.route('**/api/summon', (r) => r.continue({ url: `http://127.0.0.1:${agentPort}/api/summon` }));
  await page.route('**/api/conversations/**', (r) => {
    const u = new URL(r.request().url());
    return r.continue({ url: `http://127.0.0.1:${agentPort}${u.pathname}` });
  });

  await runner.check('Asking "What did we say about Osterwald’s Lemma?" in Chapter 9 sends the matching Chapter 2 question and its follow-up', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${ch9.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    if (!await page.locator('.reading-host.turning').count()) {
      await page.keyboard.press('p');
      await page.waitForSelector('.reading-host.turning');
    }
    await page.evaluate(async (blkId) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const el = document.querySelector(`[data-block="${blkId}"]`);
      const i = el._text.indexOf('Osterwald');
      const r = rangeOf(el, i, i + 17);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }, ch9b0.id);

    const before = promptsSeen.length;
    await page.keyboard.press('a');
    await page.waitForSelector('.dl-line:focus');
    await page.fill('.dl-line', 'What did we say about Osterwald’s Lemma?');
    await page.press('.dl-line', 'Enter');
    await page.waitForSelector('.dl-a .ans-body:has-text("three arc-minutes")');
    const sentPrompt = promptsSeen[before] || '';
    assert.ok(sentPrompt.includes('why does Veren worry about parallax'), 'Prompt must include the matching Chapter 2 question; got:\n' + sentPrompt.slice(0, 1800));
    assert.ok(sentPrompt.includes('CH2_OSTERWALD_ASK'), 'Prompt must include the Chapter 2 answer');
    assert.ok(sentPrompt.includes('FOLLOWUP_DRIFT_3ARCMIN'), 'Prompt must include the Chapter 2 follow-up answer');
    const idxCh2 = sentPrompt.indexOf('CH2_OSTERWALD_ASK');
    const idxCh9 = sentPrompt.indexOf('Chapter 9 tide check');
    assert.ok(idxCh2 >= 0 && (idxCh9 < 0 || idxCh2 < idxCh9), 'Matching Chapter 2 question must rank ahead of Chapter 9 incidental mention');
    await page.keyboard.press('Escape');
  });

  await runner.check('Global Search finds follow-up turns, names book and chapter, and opens the Ask or Explain answer at the exact line', async () => {
    await page.evaluate(async () => (await import('/ui/js/archive.js')).refresh());
    // 1. Search by follow-up text -> finds Chapter 2 Ask thread, shows book + chapter, opens Ask answer at exact line
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.fill('#finder input', 'FOLLOWUP_DRIFT_3ARCMIN');
    const hit = page.locator('#finder .fi-hit').filter({ hasText: 'Veren worry about parallax' }).first();
    await hit.waitFor().catch(async (err) => {
      const dump = await page.evaluate(() => ({
        finderText: document.querySelector('#finder')?.innerText?.slice(0, 400) || '',
        summonsCount: window.ALEXANDRIA?.summons?.length,
        q2: (window.ALEXANDRIA?.summons || []).find((s) => String(s.prompt).includes('parallax')),
      }));
      throw new Error(err.message + '\nHIT_DUMP: ' + JSON.stringify(dump));
    });
    const underText = (await hit.locator('.fi-under').textContent()).trim();
    assert.ok(underText.includes('The Meridian Concordance') && underText.includes('Osterwald'), `Agents hit subtitle must include book and chapter: ${underText}`);
    await hit.click();
    await page.waitForFunction((blkId) => location.hash.includes(blkId), ch2b0.id);
    await page.waitForSelector('.dlg .dl-a .ans-body:has-text("FOLLOWUP_DRIFT_3ARCMIN")');
    const openedText = await page.locator('.dlg').first().innerText();
    assert.ok(openedText.includes('FOLLOWUP_DRIFT_3ARCMIN'), 'Clicking Search Agents hit must open the Ask answer with its follow-up: ' + openedText);
    await page.keyboard.press('Escape');

    // 2. Return to Chapter 9, search for Explain answer -> jumps to Chapter 2 exact line and opens Explain card/leaf
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#reader/${ch9.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.book .blk');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#finder:not([hidden]) input');
    await page.fill('#finder input', 'CH2_MERIDIAN_EXPLAIN');
    const expHit = page.locator('#finder .fi-hit').filter({ hasText: 'CH2_MERIDIAN_EXPLAIN' }).first();
    await expHit.waitFor();
    await expHit.click();
    await page.waitForSelector(':is(.ex-card, .at-leaf.ex-leaf) .ex-turn p').catch(async (err) => {
      const dump = await page.evaluate(() => ({
        hash: location.hash,
        hasDlg: Boolean(document.querySelector('.dlg')),
        dlgText: document.querySelector('.dlg')?.innerText?.slice(0, 200) || '',
        hasEx: Boolean(document.querySelector('.ex-card, .ex-leaf')),
        exText: document.querySelector('.ex-card, .ex-leaf')?.innerText?.slice(0, 200) || '',
        summons: (window.ALEXANDRIA?.summons || []).filter((s) => JSON.stringify(s).includes('MERIDIAN_EXPLAIN')).map((s) => ({ id: s.id, kind: s.kind, anchor: s.anchor })),
      }));
      throw new Error(err.message + '\nDUMP: ' + JSON.stringify(dump));
    });
    const expState = await page.evaluate((blkId) => {
      const r = document.querySelector(`[data-block="${blkId}"]`)?.getBoundingClientRect();
      return {
        hash: location.hash,
        inView: Boolean(r && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight),
        text: document.querySelector('.ex-card, .at-leaf.ex-leaf')?.innerText || '',
      };
    }, ch2b1.id);
    assert.ok(expState.hash.includes(ch2.id) && expState.inView, 'Must land on Chapter 2 with target block in view: ' + JSON.stringify(expState));
    assert.ok(expState.text.includes('CH2_MERIDIAN_EXPLAIN'), 'Clicking Search Agents hit for an Explain thread must open the Explain card/leaf: ' + expState.text);
    await page.keyboard.press('Escape');
  });

  await runner.check('No page errors occurred', () => assert.deepEqual(errors, []));
  await ctx.close();
} finally {
  await browser.close();
  agentServer.closeAllConnections?.();
  agentServer.close();
  await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
