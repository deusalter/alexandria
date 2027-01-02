#!/usr/bin/env node
// UI + API test: a person who exists both as a manuscript character and as a note
// appears as ONE point in the graph with all ties of both, and pressing Open opens the note.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { graphForAgents, stateForAgents } from '../server/graph-private.mjs';
import { things } from '../ui/graphs/telling.js';
import { numbered } from '../ui/graphs/composed.js';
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

  await runner.check('(a) closed note + open character: agents see zero trace of note, while person still opens the note', async () => {
    // Close Characters/Clara Vance.md to agents while ms-silt-gate and ch-clara-vance remain open.
    const privDir = path.join(srv.archiveDir, 'privacy');
    await fsp.mkdir(privDir, { recursive: true });
    await fsp.writeFile(
      path.join(privDir, 'exclusions.json'),
      JSON.stringify({
        version: 1,
        items: [{ ref: 'note:Characters/Clara Vance.md', kind: 'note', label: 'Clara Vance', added: '2026-12-10' }],
        allow: [],
      }, null, 2),
      'utf8',
    );

    const res = await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });
    must(res.ok, `/api/graph failed: ${res.status}`);
    const full = await res.json();

    // Person's graph STILL merges into one point opening the note.
    const personClaras = full.nodes.filter(n => String(n.label || '').toLowerCase() === 'clara vance');
    must(personClaras.length === 1 && personClaras[0].id === 'note:Characters/Clara Vance.md',
      `person should still see 1 merged point opening the note, got ${JSON.stringify(personClaras)}`);

    // Agent's graph projection MUST look as if the closed note does not exist at all.
    const { graph: ag, withheld } = await graphForAgents(srv.archiveDir, full);
    const agJson = JSON.stringify(ag);
    must(!agJson.includes('note:Characters/Clara Vance.md'), 'closed note ref leaked into agent graph');
    must(!agJson.includes('Characters/Clara Vance.md'), 'closed note path leaked into agent graph');
    must(!ag.nodes.some(n => n.id.startsWith('note:Characters/')), 'closed note node remained in agent graph');

    // Open character ch-clara-vance is restored inside its open manuscript cluster with ONLY character-side ties.
    const agClara = ag.nodes.find(n => n.id === 'ch-clara-vance');
    must(agClara && agClara.type === 'character', `expected open character ch-clara-vance restored for agents, got ${JSON.stringify(agClara)}`);
    const msNode = ag.nodes.find(n => n.id === 'ms-silt-gate');
    must(msNode && agClara.cluster === msNode.cluster, 'restored open character should sit in its manuscript cluster');
    const agClaraIdx = ag.nodes.indexOf(agClara);
    const agNeighbors = new Set();
    for (const e of ag.edges) {
      if (e.source === agClaraIdx) agNeighbors.add(ag.nodes[e.target]?.id);
      else if (e.target === agClaraIdx) agNeighbors.add(ag.nodes[e.source]?.id);
    }
    must(agNeighbors.has('ms-silt-gate'), `agent character missing manuscript tie: ${[...agNeighbors]}`);
    must(agNeighbors.has('mem-gauge-idea'), `agent character missing open memory tie: ${[...agNeighbors]}`);
    must(!agNeighbors.has('note:Plot/The Weir.md'), `closed note wikilink leaked onto agent character: ${[...agNeighbors]}`);

    // telling.js summary sent to agents contains no private note title/path and shows the open manuscript's real counts.
    const summary = things(ag, { works: [], kept: numbered(full), withheld });
    must(!summary.includes('Clara Vance.md') && !summary.includes('Characters'), `closed note/folder leaked into telling summary:\n${summary}`);
    must(summary.includes('The Silt Gate'), `open manuscript missing from telling summary:\n${summary}`);

    // stateForAgents also omits the private folder and graphDescription.
    const safeState = await stateForAgents(srv.archiveDir, {
      motifs: ['The Silt Gate', 'Characters', 'Plot'],
      graphDescription: 'Clara Vance note:Characters/Clara Vance.md',
    });
    must(!safeState.state.motifs.includes('Characters'), `stateForAgents leaked Characters motif: ${JSON.stringify(safeState.state.motifs)}`);
    must(safeState.state.motifs.includes('The Silt Gate'), `stateForAgents dropped open manuscript motif`);
    must(!('graphDescription' in safeState.state), 'stateForAgents leaked graphDescription');

    // Person in the browser STILL opens the note when pressing Open on Clara Vance.
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('graph-host')?.dataset.state === 'ready', null, { timeout: 30000 });
    await page.waitForTimeout(250);
    const findInput = page.locator('.gfoot-find');
    await findInput.click();
    await findInput.fill('Clara Vance');
    await page.waitForSelector('.gfoot-hits li button');
    await page.locator('.gfoot-hits li button').first().click();
    await page.waitForSelector('.gc:not([hidden])');
    await page.locator('.gc-head .main').click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/n/'), null, { timeout: 15000 });
    await page.waitForFunction(() => (document.body.innerText || '').includes('keeps the sluice ledger'), null, { timeout: 15000 });
    await ctx.close();

    // Remove exclusions before next check.
    await fsp.rm(path.join(privDir, 'exclusions.json'), { force: true });
  });

  await runner.check('(b) ambiguous names (two manuscripts share a character name, or two notes match one character) are never merged', async () => {
    // Case 1: Two manuscripts each have a character named "Henry Ward", and one note "Henry Ward.md" exists.
    // Case 2: One manuscript has character "Maren Cole", and two notes ("Characters/Maren Cole.md" and "Drafts/Maren Cole.md") both match.
    const ms2Dir = path.join(srv.archiveDir, 'manuscripts', 'salt-channel');
    await fsp.mkdir(ms2Dir, { recursive: true });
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
          { id: 'ch-silt-henry', name: 'Henry Ward', role: 'Pilot' },
          { id: 'ch-silt-maren', name: 'Maren Cole', role: 'Clerk' },
        ],
      }, null, 2),
      'utf8',
    );
    await fsp.writeFile(
      path.join(ms2Dir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-salt-channel',
        title: 'Salt Channel',
        started: '2026-11-01',
        chapters: [{ id: 'ms-salt-ch1', n: 1, title: 'Bar Light', file: '01-bar-light.md', lastEdited: '2026-12-03' }],
        characters: [
          { id: 'ch-salt-henry', name: 'Henry Ward', role: 'Harbourmaster' },
        ],
      }, null, 2),
      'utf8',
    );
    await fsp.writeFile(path.join(ms2Dir, '01-bar-light.md'), '# Bar Light\n\nHenry watched the channel.\n', 'utf8');

    const draftsDir = path.join(srv.archiveDir, 'memory', 'notes', 'Drafts');
    await fsp.mkdir(draftsDir, { recursive: true });
    await fsp.writeFile(
      path.join(charDir, 'Henry Ward.md'),
      '---\ntitle: "Henry Ward"\ncreated: 2026-12-04\n---\n\n# Henry Ward\n\nNotes on [[The Weir]].\n',
      'utf8',
    );
    await fsp.writeFile(
      path.join(charDir, 'Maren Cole.md'),
      '---\ntitle: "Maren Cole"\ncreated: 2026-12-04\n---\n\n# Maren Cole\n\nPrimary note linked to [[The Weir]].\n',
      'utf8',
    );
    await fsp.writeFile(
      path.join(draftsDir, 'Maren Cole.md'),
      '---\ntitle: "Maren Cole"\ncreated: 2026-12-05\n---\n\n# Maren Cole\n\nAlternate draft note.\n',
      'utf8',
    );

    const res = await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });
    must(res.ok, `/api/graph failed: ${res.status}`);
    const g = await res.json();
    const byId = new Map(g.nodes.map((n, i) => [n.id, { n, i }]));

    // Certain 1-to-1 match (Clara Vance) STILL merges.
    must(byId.has('note:Characters/Clara Vance.md') && !byId.has('ch-clara-vance'), 'certain Clara Vance should stay merged');

    // Ambiguous 2-manuscripts-same-character-name (Henry Ward): all 3 remain separate, no tie moves across.
    must(byId.has('ch-silt-henry') && byId.get('ch-silt-henry').n.type === 'character', 'ch-silt-henry must remain separate');
    must(byId.has('ch-salt-henry') && byId.get('ch-salt-henry').n.type === 'character', 'ch-salt-henry must remain separate');
    must(byId.has('note:Characters/Henry Ward.md') && byId.get('note:Characters/Henry Ward.md').n.type === 'note', 'Henry Ward note must remain separate');
    const henryNoteIdx = byId.get('note:Characters/Henry Ward.md').i;
    const henryNoteNeighbors = new Set();
    for (const e of g.edges) {
      if (e.source === henryNoteIdx) henryNoteNeighbors.add(g.nodes[e.target]?.id);
      else if (e.target === henryNoteIdx) henryNoteNeighbors.add(g.nodes[e.source]?.id);
    }
    must(!henryNoteNeighbors.has('ms-silt-gate') && !henryNoteNeighbors.has('ms-salt-channel'),
      `ambiguous Henry Ward note must not receive manuscript character ties: ${[...henryNoteNeighbors]}`);

    // Ambiguous 2-notes-matching-1-character (Maren Cole): character + both notes remain separate, no tie moves.
    must(byId.has('ch-silt-maren') && byId.get('ch-silt-maren').n.type === 'character', 'ch-silt-maren must remain separate');
    must(byId.has('note:Characters/Maren Cole.md'), 'Characters/Maren Cole.md must remain separate');
    must(byId.has('note:Drafts/Maren Cole.md'), 'Drafts/Maren Cole.md must remain separate');
    const marenCharIdx = byId.get('ch-silt-maren').i;
    const marenCharNeighbors = new Set();
    for (const e of g.edges) {
      if (e.source === marenCharIdx) marenCharNeighbors.add(g.nodes[e.target]?.id);
      else if (e.target === marenCharIdx) marenCharNeighbors.add(g.nodes[e.source]?.id);
    }
    must(marenCharNeighbors.has('ms-silt-gate') && !marenCharNeighbors.has('note:Plot/The Weir.md'),
      `ambiguous Maren Cole character must keep only its manuscript tie: ${[...marenCharNeighbors]}`);
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
}

runner.finish();
