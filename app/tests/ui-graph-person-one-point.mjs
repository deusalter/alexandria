#!/usr/bin/env node
// UI + API test: a person who exists both as a manuscript character and as a note
// appears as ONE point in the graph with all ties of both, and pressing Open opens the note.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
let srv = null;
let browser = null;

try {
  srv = await startRealServer();

  // Create a manuscript with two characters: Clara Vance (also has a note) and Orson Bell (character only).
  const msDir = path.join(srv.archiveDir, 'manuscripts', 'silt-gate');
  await fsp.mkdir(msDir, { recursive: true });
  await fsp.writeFile(
    path.join(msDir, 'manuscript.json'),
    JSON.stringify({
      id: 'ms-silt-gate',
      title: 'The Silt Gate',
      started: '2026-10-01',
      chapters: [{ id: 'ms-silt-gate-ch1', n: 1, title: 'Low Water', file: '01-low-water.md', lastEdited: '2026-12-01' }],
      characters: [
        { id: 'ch-clara-vance', name: 'Clara Vance', role: 'Surveyor' },
        { id: 'ch-orson-bell', name: 'Orson Bell', role: 'Lockkeeper' },
      ],
    }, null, 2),
    'utf8',
  );
  await fsp.writeFile(path.join(msDir, '01-low-water.md'), '# Low Water\n\nClara checked the gauge.\n', 'utf8');

  // Create a memory entry linking to the character id ch-clara-vance (character-side tie).
  const memDir = path.join(srv.archiveDir, 'memory', 'yours');
  await fsp.mkdir(memDir, { recursive: true });
  await fsp.writeFile(
    path.join(memDir, '2026-12-05-gauge-idea.md'),
    '---\nid: mem-gauge-idea\ntitle: "Gauge idea"\ndate: 2026-12-05\nlinks:\n  - ch-clara-vance\n---\n\nClara notices the silt mark.\n',
    'utf8',
  );

  // Create linked notes: Characters/Clara Vance.md linking to Plot/The Weir.md (note-side tie).
  const charDir = path.join(srv.archiveDir, 'memory', 'notes', 'Characters');
  const plotDir = path.join(srv.archiveDir, 'memory', 'notes', 'Plot');
  await fsp.mkdir(charDir, { recursive: true });
  await fsp.mkdir(plotDir, { recursive: true });
  await fsp.writeFile(
    path.join(charDir, 'Clara Vance.md'),
    '---\ntitle: "Clara Vance"\ncreated: 2026-12-02\n---\n\n# Clara Vance\n\nSurveyor who keeps the sluice ledger near [[The Weir]].\n',
    'utf8',
  );
  await fsp.writeFile(
    path.join(plotDir, 'The Weir.md'),
    '---\ntitle: "The Weir"\ncreated: 2026-12-02\n---\n\n# The Weir\n\nWhere [[Clara Vance]] measures the tide.\n',
    'utf8',
  );

  await runner.check('/api/graph merges character + note into one point carrying edges of both', async () => {
    const res = await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });
    must(res.ok, `/api/graph failed: ${res.status}`);
    const g = await res.json();
    const nodes = g.nodes || [];
    const edges = g.edges || [];

    const claras = nodes.filter(n => String(n.label || '').toLowerCase() === 'clara vance');
    must(claras.length === 1, `expected exactly 1 Clara Vance node, got ${claras.length}: ${JSON.stringify(claras)}`);
    const clara = claras[0];
    must(clara.id === 'note:Characters/Clara Vance.md', `expected merged node id to be the note, got ${clara.id}`);
    must(!nodes.some(n => n.id === 'ch-clara-vance'), 'duplicate character node ch-clara-vance should not exist');

    // Unmatched character still stands on its own.
    const orson = nodes.find(n => n.id === 'ch-orson-bell');
    must(orson && orson.type === 'character', `expected unmatched character Orson Bell to remain, got ${JSON.stringify(orson)}`);

    const claraIdx = nodes.indexOf(clara);
    const neighborIds = new Set();
    for (const e of edges) {
      if (e.source === claraIdx) neighborIds.add(nodes[e.target]?.id);
      else if (e.target === claraIdx) neighborIds.add(nodes[e.source]?.id);
    }
    must(neighborIds.has('ms-silt-gate'), `merged Clara Vance missing manuscript edge (ms-silt-gate); has ${[...neighborIds]}`);
    must(neighborIds.has('mem-gauge-idea'), `merged Clara Vance missing character-side memory edge (mem-gauge-idea); has ${[...neighborIds]}`);
    must(neighborIds.has('note:Plot/The Weir.md'), `merged Clara Vance missing note-side wikilink edge (The Weir); has ${[...neighborIds]}`);
  });

  browser = await launchBrowser();

  await runner.check('Graph Find shows one Clara Vance with ties of both, and opening opens the note', async () => {
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'graph.mordant', value: 'pixelfield' }),
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    await page.waitForTimeout(300);

    // Search Clara Vance in Find: must appear once
    const findInput = page.locator('.gfoot-find');
    await findInput.click();
    await findInput.fill('Clara Vance');
    await page.waitForSelector('.gfoot-hits li button');
    const matches = await page.locator('.gfoot-hits li button').allTextContents();
    const claraMatches = matches.filter(t => t.toLowerCase().includes('clara vance'));
    must(claraMatches.length === 1, `expected 1 Clara Vance in Find, got ${claraMatches.length}: ${JSON.stringify(matches)}`);

    // Choose it: card shows ties of both the manuscript character and the note
    await page.locator('.gfoot-hits li button').first().click();
    await page.waitForSelector('.gc:not([hidden])');
    const cardInfo = await page.evaluate(() => ({
      title: document.querySelector('.gc-head h2')?.textContent?.trim(),
      openLabel: document.querySelector('.gc-head .main')?.textContent?.trim(),
      ties: [...document.querySelectorAll('.gc-ties .gc-to')].map(el => el.textContent.trim()),
    }));
    must(cardInfo.title === 'Clara Vance', `unexpected card title: ${cardInfo.title}`);
    must(cardInfo.openLabel === 'Open', `expected Open button on card, got ${cardInfo.openLabel}`);
    must(cardInfo.ties.some(t => t.includes('The Silt Gate')), `card missing manuscript tie: ${JSON.stringify(cardInfo.ties)}`);
    must(cardInfo.ties.some(t => t.includes('The Weir')), `card missing note wikilink tie: ${JSON.stringify(cardInfo.ties)}`);
    must(cardInfo.ties.some(t => t.includes('Gauge idea')), `card missing character-side memory tie: ${JSON.stringify(cardInfo.ties)}`);

    // Press Open -> lands on the note in Notes with its real body
    await page.locator('.gc-head .main').click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/'), null, { timeout: 15000 });
    await page.waitForFunction(() => (document.body.innerText || '').includes('keeps the sluice ledger'), null, { timeout: 15000 });
    await ctx.close();
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
}

runner.finish();
