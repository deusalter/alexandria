#!/usr/bin/env node
// Verifies the three cold-first-map polish guarantees:
// 1. A first map opened via skeleton runs tidy softly once the full graph arrives (tightening empty water
//    and saving tidied: true), and an untidied 0.2.12 places file with no user moves upgrades cleanly,
//    while a map with any user move stays where placed.
// 2. When the full graph arrives, the camera glides smoothly if untouched and never moves after the person touched it.
// 3. Automatic colours (including Drafts, Daybook, and Books) stay identical across skeleton, reconciled full graph,
//    and the next opening.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRunner, authenticateContext, launchBrowser, startRealServer, createSampleEpub, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-first-map-'));
const notesRoot = path.join(dir, 'memory', 'notes');
const TOP_FOLDERS = ['Harbor', 'Quarry', 'Orchard', 'Foundry', 'Chronicle', 'Saltmarsh', 'Literature'];
for (const f of TOP_FOLDERS) fs.mkdirSync(path.join(notesRoot, f), { recursive: true });

const NOTE_COUNT = 260;
const NAMES = Array.from({ length: NOTE_COUNT }, (_, i) => `Survey Entry ${String(i + 1).padStart(3, '0')}`);
for (let i = 0; i < NOTE_COUNT; i++) {
  const f = i < 110 ? TOP_FOLDERS[i % 3] : TOP_FOLDERS[i % TOP_FOLDERS.length];
  const next = NAMES[(i + 1) % NOTE_COUNT];
  const cross = NAMES[(i * 11 + 5) % NOTE_COUNT];
  fs.writeFileSync(
    path.join(notesRoot, f, `${NAMES[i]}.md`),
    `# ${NAMES[i]}\n\nNotes linking [[${next}]] and [[${cross}]].\n`,
  );
}

// Seed 2 manuscripts with characters + 3 tied chapters + 3 untied chapters (Drafts = 2 + 6 chars + 3 tied scenes = 11)
// and 5 daybook entries (Daybook = 5), so Drafts > Daybook only when characters and tied scenes are included.
for (let m = 1; m <= 2; m++) {
  const mdir = path.join(dir, 'manuscripts', `ms-draft-${m}`);
  fs.mkdirSync(mdir, { recursive: true });
  const chapters = [];
  for (let c = 1; c <= 6; c++) {
    const file = `${String(c).padStart(2, '0')}-scene-${c}.md`;
    chapters.push({ id: `ch-d${m}-${c}`, n: c, title: `Scene ${c}`, file });
    fs.writeFileSync(path.join(mdir, file), `# Scene ${c}\n\nDraft prose for chapter ${c}.\n`);
  }
  const characters = Array.from({ length: 3 }, (_, idx) => ({
    id: `char-d${m}-${idx + 1}`,
    name: `Figure ${m}-${idx + 1}`,
  }));
  fs.writeFileSync(path.join(mdir, 'manuscript.json'), JSON.stringify({
    id: `ms-draft-${m}`,
    title: `Novel Draft ${m}`,
    kind: 'novel',
    started: '2026-01-10',
    chapters,
    characters,
  }, null, 2));
}

const memDir = path.join(dir, 'memory', 'yours');
fs.mkdirSync(memDir, { recursive: true });
for (let d = 1; d <= 5; d++) {
  const day = `2026-02-0${d}`;
  const extraLinks = d <= 3 ? `\nlinks:\n  - ch-d1-${d}\n` : '\n';
  fs.writeFileSync(
    path.join(memDir, `${day}-entry-${d}.md`),
    `---\nid: h-${day}\ndate: ${day}\ntitle: Daybook ${d}${extraLinks}---\n\nQuiet reflection ${d}.\n`,
  );
}

let srv = null;
let browser = null;

async function waitFor(fn, timeoutMs = 15000, stepMs = 50) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return null;
}

try {
  // Seed 4 books with annotations so Books carries both works and marks/passages.
  srv = await startRealServer({ archiveDir: dir, keepArchive: true });
  const workIds = [];
  for (let b = 0; b < 4; b++) {
    const imp = await importEpubApi(srv.baseUrl, createSampleEpub({
      title: `Field Volume ${b + 1}`,
      author: `Author ${b + 1}`,
      chapters: Array.from({ length: 4 }, (_, c) => ({
        title: `Chapter ${c + 1}`,
        body: Array.from({ length: 8 }, (_, p) => `Paragraph ${p + 1} of volume ${b + 1} chapter ${c + 1}: bearings and tide notes.`),
      })),
    }));
    if (imp?.work?.id) workIds.push(imp.work.id);
  }
  fs.mkdirSync(path.join(dir, 'notes'), { recursive: true });
  for (const wid of workIds) {
    const slug = wid.replace(/^w-/, '');
    const lines = [];
    for (let k = 1; k <= 3; k++) {
      lines.push(JSON.stringify({
        id: `a-${slug}-${k}`,
        workId: wid,
        textId: `t-${slug}-${k}`,
        target: `t-${slug}-${k}:1`,
        kind: 'note',
        date: '2026-02-10',
        quote: 'bearings and tide notes',
        note: `Mark ${k} on ${wid}`,
      }));
    }
    fs.writeFileSync(path.join(dir, 'notes', `${wid}.jsonl`), lines.join('\n') + '\n');
  }
  await srv.stop(false);
  srv = null;

  browser = await launchBrowser();

  await runner.check('skeleton, reconciled full graph, and next opening share identical Drafts/Daybook/Books colours and first map tidies softly', async () => {
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let releaseFresh = null;
    const freshGate = new Promise((r) => { releaseFresh = r; });
    await page.route('**/api/graph?*', async (route) => {
      const u = new URL(route.request().url());
      if (u.searchParams.get('shape') === 'atlas' && !u.searchParams.get('stale')) {
        await freshGate;
        await route.continue();
        return;
      }
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fh = await page.locator('#graph-host iframe.graph-frame').elementHandle();
    const f = await fh.contentFrame();

    const stage1 = await waitFor(async () => f.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || !a.skeleton) return null;
      const colors = a.landColors();
      if (!colors.some((l) => l.name === 'Drafts') || !colors.some((l) => l.name === 'Daybook')) return null;
      const draftsLand = a.lands.find((l) => l.name === 'Drafts');
      const booksLand = a.lands.find((l) => l.name === 'Books');
      return {
        k: a.cam.k,
        draftsCount: draftsLand?.all || 0,
        booksCount: booksLand?.all || 0,
        colors,
      };
    }), 5000);

    assert.ok(stage1, 'skeleton stage must stand with Drafts, Daybook, and Books');
    assert.equal(stage1.draftsCount, 11, `skeleton Drafts must match full Atlas count (2 mss + 6 chars + 3 tied chapters = 11, got ${stage1.draftsCount})`);
    assert.ok(stage1.booksCount >= 16, `skeleton Books must already include marks/passages (got ${stage1.booksCount})`);

    // Sample camera zoom during reconciliation to confirm any camera adjustment glides smoothly rather than jumping in one frame.
    const camSamples = [];
    const sampler = (async () => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const snap = await f.evaluate(() => {
          const a = window.graph?.atlas;
          return a ? { k: a.cam.k, skeleton: a.skeleton, moving: a.moving, travels: a.travels, tidied: a.tidied } : null;
        }).catch(() => null);
        if (!snap) break;
        camSamples.push(snap);
        if (!snap.skeleton && !snap.moving && !snap.travels && snap.tidied) break;
        await new Promise((r) => setTimeout(r, 35));
      }
    })();

    // Release fresh graph and wait for tidy + settle + places persistence.
    releaseFresh();
    await sampler;
    const stage2 = await waitFor(async () => f.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || a.skeleton || a.moving || !a.tidied || a.travels) return null;
      return {
        k: a.cam.k,
        colors: a.landColors(),
      };
    }), 20000);

    assert.ok(stage2, 'full graph must reconcile and finish soft tidy');
    assert.ok(stage2.k > stage1.k * 1.03, `soft tidy should tighten empty water and fill viewport better (${stage1.k.toFixed(3)} -> ${stage2.k.toFixed(3)})`);
    const midSamples = camSamples.filter((s) => s.k > stage1.k + (stage2.k - stage1.k) * 0.1 && s.k < stage2.k - (stage2.k - stage1.k) * 0.1);
    assert.ok(midSamples.length >= 2, `expected smooth camera glide with intermediate frames (saw ${midSamples.length} mid samples across ${camSamples.length} polls)`);

    const placesPath = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const savedPlaces = await waitFor(() => {
      if (!fs.existsSync(placesPath)) return null;
      try {
        const j = JSON.parse(fs.readFileSync(placesPath, 'utf8'));
        return j && j.tidied === true ? j : null;
      } catch {
        return null;
      }
    }, 6000);
    assert.ok(savedPlaces?.tidied === true, 'settled tidied map must persist tidied: true in atlas-places.json');

    // Reopen on a second visit in a fresh page (warm full graph + kept places) and compare all automatic land colours.
    const page2 = await ctx.newPage();
    await page2.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page2.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fh2 = await page2.locator('#graph-host iframe.graph-frame').elementHandle();
    const f2 = await fh2.contentFrame();
    const stage3 = await waitFor(async () => f2.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || a.skeleton || a.moving || !a.landColors().length) return null;
      return { k: a.cam.k, colors: a.landColors() };
    }), 10000);

    const byName = (arr) => new Map(arr.map((l) => [l.name, l.family]));
    const c1 = byName(stage1.colors);
    const c2 = byName(stage2.colors);
    const c3 = byName(stage3.colors);
    for (const name of ['Drafts', 'Daybook', 'Books', ...TOP_FOLDERS]) {
      assert.equal(c1.get(name), c2.get(name), `${name} colour changed between skeleton (${c1.get(name)}) and reconciled (${c2.get(name)})`);
      assert.equal(c2.get(name), c3.get(name), `${name} colour changed between first session (${c2.get(name)}) and next opening (${c3.get(name)})`);
    }

    await ctx.close();
  });

  await runner.check('camera never moves when full graph arrives after the person touched it', async () => {
    await srv.stop(false);
    fs.rmSync(path.join(dir, '.alexandria'), { recursive: true, force: true });
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let releaseFresh = null;
    const freshGate = new Promise((r) => { releaseFresh = r; });
    await page.route('**/api/graph?*', async (route) => {
      const u = new URL(route.request().url());
      if (u.searchParams.get('shape') === 'atlas' && !u.searchParams.get('stale')) {
        await freshGate;
        await route.continue();
        return;
      }
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fh = await page.locator('#graph-host iframe.graph-frame').elementHandle();
    const f = await fh.contentFrame();
    await f.waitForFunction(() => Boolean(window.graph?.atlas?.skeleton), null, { timeout: 5000 });

    // User zooms in with the mouse wheel during the skeleton phase.
    const box = await page.locator('#graph-host').boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -320);
    await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 5000 });
    const touchedCam = await f.evaluate(() => ({ ...window.graph.atlas.cam }));

    releaseFresh();
    await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.skeleton && !window.graph.atlas.moving, null, { timeout: 20000 });
    await page.waitForTimeout(250);
    const after = await f.evaluate(() => ({ cam: { ...window.graph.atlas.cam }, tidied: window.graph.atlas.tidied }));

    assert.ok(Math.abs(after.cam.k - touchedCam.k) < 0.001, `camera zoom moved after user touched it (${touchedCam.k} -> ${after.cam.k})`);
    assert.ok(Math.hypot(after.cam.x - touchedCam.x, after.cam.y - touchedCam.y) < 1, `camera position moved after user touched it`);
    assert.equal(after.tidied, false, 'tidy pass must defer to the next opening when the person touched the view during loading');
    const placesPath = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const deferredPlaces = await waitFor(() => {
      if (!fs.existsSync(placesPath)) return null;
      try { return JSON.parse(fs.readFileSync(placesPath, 'utf8')); } catch { return null; }
    }, 6000);
    assert.ok(deferredPlaces && deferredPlaces.tidied !== true, 'deferred tidy must not be recorded as tidied: true');
    await ctx.close();

    // Next untouched opening completes the deferred tidy pass and persists tidied: true.
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx2, srv);
    const page2 = await ctx2.newPage();
    await page2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page2.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const f2 = await (await page2.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
    await f2.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.skeleton && !window.graph.atlas.moving && window.graph.atlas.tidied, null, { timeout: 20000 });
    const tidiedPlaces = await waitFor(() => {
      try {
        const j = JSON.parse(fs.readFileSync(placesPath, 'utf8'));
        return j && j.tidied === true ? j : null;
      } catch {
        return null;
      }
    }, 6000);
    assert.ok(tidiedPlaces?.tidied === true, 'next untouched opening must finish deferred tidy and save tidied: true');
    await ctx2.close();
  });

  await runner.check('with folders folded and kept tidied places, view does not step out when full graph arrives', async () => {
    const placesPath = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const savedPlaces = fs.existsSync(placesPath) ? fs.readFileSync(placesPath, 'utf8') : null;
    assert.ok(savedPlaces, 'kept places must exist from earlier check');

    // Fold Books and Drafts via state.json, wipe index.db (keeping atlas-places.json) to trigger skeleton + kept places.
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'atlas', value: { shut: ['Books', 'Drafts'] } }),
    });
    await srv.stop(false);
    for (const suf of ['', '-wal', '-shm']) fs.rmSync(path.join(dir, '.alexandria', `index.db${suf}`), { force: true });
    fs.mkdirSync(path.join(dir, '.alexandria', 'graph'), { recursive: true });
    fs.writeFileSync(placesPath, savedPlaces);
    srv = await startRealServer({ archiveDir: dir, keepArchive: true });

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();

    let releaseFresh = null;
    const freshGate = new Promise((r) => { releaseFresh = r; });
    await page.route('**/api/graph?*', async (route) => {
      const u = new URL(route.request().url());
      if (u.searchParams.get('shape') === 'atlas' && !u.searchParams.get('stale')) {
        await freshGate;
        await route.continue();
        return;
      }
      await route.continue();
    });

    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const f = await (await page.locator('#graph-host iframe.graph-frame').elementHandle()).contentFrame();
    const before = await waitFor(async () => f.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || !a.skeleton) return null;
      const bk = a.lands.findIndex((l) => l.name === 'Books');
      const dk = a.lands.findIndex((l) => l.name === 'Drafts');
      if (bk < 0 || dk < 0) return null;
      return {
        k: a.cam.k,
        booksCount: a.lands[bk].all,
        draftsCount: a.lands[dk].all,
        booksShut: a.arranged.shutSet().has(bk),
        draftsShut: a.arranged.shutSet().has(dk),
      };
    }), 5000);
    assert.ok(before && before.booksShut && before.draftsShut, 'Books and Drafts must be folded during skeleton');

    releaseFresh();
    const after = await waitFor(async () => f.evaluate(() => {
      const a = window.graph?.atlas;
      if (!a || a.skeleton || a.moving || a.travels) return null;
      const bk = a.lands.findIndex((l) => l.name === 'Books');
      const dk = a.lands.findIndex((l) => l.name === 'Drafts');
      return {
        k: a.cam.k,
        booksCount: a.lands[bk]?.all || 0,
        draftsCount: a.lands[dk]?.all || 0,
        booksShut: a.arranged.shutSet().has(bk),
        draftsShut: a.arranged.shutSet().has(dk),
      };
    }), 20000);

    assert.ok(after && after.booksShut && after.draftsShut, 'Books and Drafts must remain folded after reconciliation');
    assert.equal(after.draftsCount, before.draftsCount, `Drafts count must match (${before.draftsCount} -> ${after.draftsCount})`);
    assert.equal(after.booksCount, before.booksCount, `Books count must match (${before.booksCount} -> ${after.booksCount})`);
    const relZoomDiff = Math.abs(after.k - before.k) / Math.max(0.001, before.k);
    assert.ok(relZoomDiff < 0.03, `camera stepped when full graph arrived with folded folders (${before.k.toFixed(4)} -> ${after.k.toFixed(4)})`);
    await ctx.close();

    // Clear shut state for subsequent check.
    await fetch(`${srv.baseUrl}/api/state`, {
      method: 'PUT',
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'atlas', value: {} }),
    });
  });

  await runner.check('untidied 0.2.12 places without user moves upgrade on reopen, while pinned user moves stay put', async () => {
    const placesPath = path.join(dir, '.alexandria', 'graph', 'atlas-places.json');
    const existing = JSON.parse(fs.readFileSync(placesPath, 'utf8'));

    // Simulate a 0.2.12 untidied places file (spread 1.35x wider, no tidied flag, nothing pinned).
    const untidied = {
      nodes: Object.fromEntries(Object.entries(existing.nodes).map(([k, [x, y]]) => [k, [Math.round(x * 13.5) / 10, Math.round(y * 13.5) / 10]])),
      lands: Object.fromEntries(Object.entries(existing.lands).map(([k, [x, y]]) => [k, [Math.round(x * 13.5) / 10, Math.round(y * 13.5) / 10, false]])),
      view: null,
    };
    fs.writeFileSync(placesPath, JSON.stringify(untidied));

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fh = await page.locator('#graph-host iframe.graph-frame').elementHandle();
    const f = await fh.contentFrame();
    await f.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving && window.graph.atlas.tidied, null, { timeout: 15000 });

    const upgraded = await waitFor(() => {
      try {
        const j = JSON.parse(fs.readFileSync(placesPath, 'utf8'));
        return j && j.tidied === true ? j : null;
      } catch {
        return null;
      }
    }, 6000);
    assert.ok(upgraded?.tidied === true, 'untidied 0.2.12 places without user moves must upgrade and save tidied: true');

    const spanOf = (landsObj) => {
      const xs = Object.values(landsObj).map((v) => v[0]);
      return Math.max(...xs) - Math.min(...xs);
    };
    assert.ok(spanOf(upgraded.lands) < spanOf(untidied.lands) * 0.92, `expected untidied span to tighten (${Math.round(spanOf(untidied.lands))} -> ${Math.round(spanOf(upgraded.lands))})`);

    // Now write an untidied places file WITH Harbor pinned by the user -> must stay where pinned.
    const pinnedPlaces = {
      nodes: untidied.nodes,
      lands: { ...untidied.lands, Harbor: [untidied.lands.Harbor[0], untidied.lands.Harbor[1], true] },
      view: null,
    };
    fs.writeFileSync(placesPath, JSON.stringify(pinnedPlaces));
    const page2 = await ctx.newPage();
    await page2.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint#graph`, { waitUntil: 'domcontentloaded' });
    await page2.waitForSelector('#graph-host[data-state="ready"][data-graph="atlas"]', { timeout: 10000 });
    const fh2 = await page2.locator('#graph-host iframe.graph-frame').elementHandle();
    const f2 = await fh2.contentFrame();
    await f2.waitForFunction(() => window.graph?.atlas && !window.graph.atlas.moving, null, { timeout: 15000 });
    const harborAfter = await f2.evaluate(() => {
      const a = window.graph.atlas;
      const k = a.lands.findIndex((l) => l.id === 'Harbor');
      return [a.lands[k].x, a.lands[k].y];
    });
    const pinnedDist = Math.hypot(harborAfter[0] - pinnedPlaces.lands.Harbor[0], harborAfter[1] - pinnedPlaces.lands.Harbor[1]);
    assert.ok(pinnedDist <= 4, `pinned user land Harbor moved by ${pinnedDist.toFixed(1)} units`);

    await ctx.close();
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
