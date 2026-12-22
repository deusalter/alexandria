#!/usr/bin/env node
// UI test: Real agent summoning (Part 5) — GET /api/agents availability (unavailable shown, never hidden),
// live SSE streaming in left margin, offline plain one-line error, and real agent round-trip if an agent CLI is installed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-summon-'));
const epubPath = path.join(epubDir, 'northern-soundings.epub');
fs.writeFileSync(epubPath, createSampleEpub());

let srv = null;
let browser = null;
const pageErrors = [];

try {
  srv = await startRealServer();
  const importRes = await fetch(`${srv.baseUrl}/api/import`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/epub+zip', 'x-filename': 'northern-soundings.epub' },
    body: fs.readFileSync(epubPath),
  });
  if (!importRes.ok) throw new Error('Setup import failed: ' + await importRes.text());
  const imported = await importRes.json();

  // Check which agents are actually installed on this machine
  const agentsRes = await fetch(`${srv.baseUrl}/api/agents`, { headers: srv.headers });
  const realAgents = await agentsRes.json();
  console.log('INFO /api/agents:', JSON.stringify(realAgents));

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));

  // 1. Unavailable agents are shown (never hidden) and marked disabled/unavailable
  await runner.check('unavailable agents are shown as unavailable, not hidden', async () => {
    await page.route('**/api/agents', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'claude', installed: true, version: '1.0.0' },
        { id: 'codex', installed: false, version: null },
        { id: 'antigravity', installed: false, version: null },
      ]),
    }));
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&nohint#reader/${imported.texts[0]}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await page.locator('#ask').click();
    await page.waitForSelector('.summon.composer .ask-agents button[data-agent="codex"] .ask-unavail', { timeout: 5000 });
    const count = await page.locator('.summon.composer .ask-agents button').count();
    if (count !== 3) throw new Error(`Expected all 3 agents visible, got ${count}`);
    const codexBtn = page.locator('.summon.composer .ask-agents button[data-agent="codex"]');
    if (!(await codexBtn.isVisible())) throw new Error('Unavailable Codex button was hidden');
    const isDisabled = await codexBtn.isDisabled();
    if (!isDisabled) throw new Error('Unavailable Codex button should be disabled');
    const txt = await codexBtn.innerText();
    if (!/unavailable/i.test(txt)) throw new Error('Unavailable label missing on Codex button: ' + txt);
    await page.keyboard.press('Escape');
    await page.unroute('**/api/agents');
  });

  // 2. SSE streaming renders deltas in place in left margin and marks agent name
  await runner.check('SSE streaming renders chunks in left margin marked with agent name', async () => {
    await page.route('**/api/agents', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'claude', installed: true, version: '1.0.0' },
        { id: 'codex', installed: true, version: '1.0.0' },
        { id: 'antigravity', installed: false, version: null },
      ]),
    }));
    await page.route('**/api/summon', route => {
      const sse = [
        'event: delta',
        'data: {"text":"The stone mark anchors the coast "}',
        '',
        'event: delta',
        'data: {"text":"against salt and drift."}',
        '',
        'event: done',
        'data: {"summon":{"id":"s-99","date":"2026-12-20","surface":"reader","agent":"claude","anchor":{"ref":"' + imported.texts[0] + ':1","quote":"mark cut into stone"},"prompt":"What is this benchmark doing?","response":["The stone mark anchors the coast against salt and drift."],"residue":{"gloss":"The stone mark anchors the coast against salt and drift.","crossrefs":[],"memory":[]}}}',
        '',
      ].join('\n');
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        body: sse,
      });
    });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await page.locator('#ask').click();
    await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
    await page.locator('.summon.composer .ask-input').fill('@claude What is this benchmark doing?');
    await page.locator('.summon.composer .ask-input').press('Enter');
    await page.waitForSelector('.margin.left .summon.answer .ans-body', { timeout: 6000 });
    await page.waitForFunction(() => document.querySelector('.summon.answer .ans-body')?.innerText.includes('anchors the coast'), { timeout: 6000 });
    const who = await page.locator('.summon.answer .who').innerText();
    if (!/Claude Code/i.test(who)) throw new Error('Agent name missing on streamed reply: ' + who);
    await page.unroute('**/api/summon');
    await page.unroute('**/api/agents');
  });

  // 3. Offline / network failure shows one plain line
  await runner.check('network failure during summon shows one plain error line', async () => {
    await page.route('**/api/agents', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'claude', installed: true, version: '1.0.0' },
        { id: 'codex', installed: false, version: null },
        { id: 'antigravity', installed: false, version: null },
      ]),
    }));
    await page.route('**/api/summon', route => route.abort('internetdisconnected'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
    await page.locator('#ask').click();
    await page.waitForSelector('.summon.composer .ask-input', { timeout: 5000 });
    await page.locator('.summon.composer .ask-input').fill('@claude Are we online?');
    await page.locator('.summon.composer .ask-input').press('Enter');
    await page.waitForFunction(() => /offline|network|reach|connect/i.test(document.querySelector('.summon.answer')?.innerText || ''), { timeout: 6000 });
    await page.unroute('**/api/summon');
    await page.unroute('**/api/agents');
  });

  // 4. Real end-to-end agent summon (if any agent is installed on this machine)
  const installedAgent = Array.isArray(realAgents) && realAgents.find(a => a.installed);
  if (installedAgent) {
    await runner.check(`real end-to-end summon to installed agent (${installedAgent.id}) streams and persists`, async () => {
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.page.reader .blk', { timeout: 6000 });
      await page.locator('#ask').click();
      await page.waitForSelector('.summon.composer .ask-agents button:not([disabled])', { timeout: 8000 });
      const btn = page.locator(`.summon.composer .ask-agents button[data-agent="${installedAgent.id}"]`);
      await btn.click();
      await page.locator('.summon.composer .ask-input').fill(`@${installedAgent.id} In one short sentence, what is cut into stone in this passage?`);
      await page.locator('.summon.composer .ask-input').press('Enter');
      await page.waitForSelector('.margin.left .summon.answer', { timeout: 8000 });
      // Wait up to 75s for real CLI answer to complete
      await page.waitForFunction(() => {
        const ans = document.querySelector('.margin.left .summon.answer');
        if (!ans) return false;
        const txt = ans.innerText || '';
        return /answered/i.test(ans.querySelector('.who')?.textContent || '') || /error|failed|offline|timed out/i.test(txt);
      }, { timeout: 75000 });
      const ansText = await page.locator('.margin.left .summon.answer .ans-body').innerText();
      if (!ansText || ansText.trim().length < 5) throw new Error('Empty reply from real agent');
      const who = await page.locator('.margin.left .summon.answer .who').innerText();
      if (!/answered/i.test(who)) throw new Error('Real agent did not finish cleanly: ' + who + ' | ' + ansText.slice(0, 150));
      // Reload and confirm saved summon persists in Reader margin
      await page.waitForTimeout(500);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('.margin.left .gloss', { timeout: 8000 });
      const glossCount = await page.locator('.margin.left .gloss').count();
      if (glossCount < 1) throw new Error('Saved summon did not persist in left margin after reload');
    });
  } else {
    console.log('INFO skipping live CLI summon check (no agent CLI installed)');
  }

  await runner.check('zero uncaught page errors', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });

  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(true);
  fs.rmSync(epubDir, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
