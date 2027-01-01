#!/usr/bin/env node
// Atlas names & click stability:
// 1. In the whole view, book titles never lie over any visible book mark.
// 2. Standing in a folder beside a much larger neighbour, what you stand in is largest;
//    neighbours become calm edge signposts (~20-26 px, quiet), neighbours' sub-folders stay small
//    (never quarter-window monsters), and no neighbour name lies over another group's notes.
// 3. Pressing a note slides the map (card opens via aside()); a second press at the same pointer
//    position without moving the mouse stays with that note and opens it, while moving the mouse
//    clears the sticky target normally.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, createSampleEpub, importEpubApi } from './ui-harness.mjs';

const runner = createRunner();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-atlas-names-click-'));
const notesRoot = path.join(tmp, 'memory', 'notes');
fs.mkdirSync(notesRoot, { recursive: true });

const writeFolder = (rel, count, prefix, linkTo = []) => {
  const dir = path.join(notesRoot, ...rel.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  const names = [];
  for (let i = 1; i <= count; i++) {
    const title = `${prefix} ${i}`;
    names.push(title);
    const refs = [];
    if (i > 1) refs.push(`[[${prefix} ${i - 1}]]`);
    if (linkTo.length && i % 4 === 0) refs.push(`[[${linkTo[i % linkTo.length]}]]`);
    fs.writeFileSync(
      path.join(dir, `${title}.md`),
      `# ${title}\n\nField entry ${i} in ${rel}. ${refs.join(' ')}\n`,
    );
  }
  return names;
};

// Large neighbour with prominent multi-word sub-folders + small folder right beside it + sibling lands.
const grandA = writeFolder('Grand Archive/Columbia Review', 90, 'Columbia Note');
const grandB = writeFolder('Grand Archive/Field Ledger', 80, 'Ledger Entry', grandA);
const grandC = writeFolder('Grand Archive/Correspondence', 70, 'Letter', grandB);
const smallNotes = writeFolder('Small Notes', 22, 'Small Note', grandA);
const maritime = writeFolder('Maritime/Soundings', 45, 'Sounding', smallNotes);
writeFolder('Maritime/Charts', 35, 'Chart', maritime);
writeFolder('Optics/Lenses', 40, 'Lens', grandC);

const BOOKS = [
  { title: 'Northern Soundings', author: 'C. Fenwick' },
  { title: 'Harbour Tides', author: 'E. Mercer' },
  { title: 'Coastal Bearings', author: 'H. Vance' },
  { title: 'Glass and Prism', author: 'M. Halstead' },
  { title: 'Winter Almanac', author: 'R. Keats' },
  { title: 'Cartographer Notes', author: 'L. Bell' },
  { title: 'Estuary Charts', author: 'A. Shaw' },
  { title: 'Lantern Signals', author: 'D. Rook' },
];

let srv = null, browser = null;
const pageErrors = [];

async function waitAtlasReady(page) {
  await page.waitForFunction(
    () => document.getElementById('graph-host')?.dataset.graph === 'atlas' && document.getElementById('graph-host')?.dataset.state === 'ready',
    null,
    { timeout: 30000 },
  );
  const fh = await page.locator('#graph-host iframe:not([hidden])').elementHandle();
  const f = await fh.contentFrame();
  f.on('pageerror', e => pageErrors.push(`atlas: ${e.message}`));
  await f.waitForFunction(
    () => Boolean(window.graph?.atlas && !window.graph.atlas.moving && !window.graph.atlas.travels && window.graph.atlas.names.boxes.length >= 4),
    null,
    { timeout: 45000 },
  );
  return { fh, f };
}

try {
  srv = await startRealServer({ archiveDir: tmp, keepArchive: true });
  for (const b of BOOKS) {
    await importEpubApi(srv.baseUrl, createSampleEpub({
      title: b.title,
      author: b.author,
      chapters: [{ title: 'Chapter 1', body: [`Observations on ${b.title} by ${b.author}, cross-referenced with Columbia Note 1 and Small Note 1.`] }],
    }), `${b.title.toLowerCase().replace(/\s+/g, '-')}.epub`);
  }
  for (let i = 0; i < 400; i++) {
    const h = await (await fetch(`${srv.baseUrl}/api/health`, { headers: srv.headers })).json();
    if (!h.indexing) break;
    await new Promise(r => setTimeout(r, 120));
  }
  const putState = (key, value) => fetch(`${srv.baseUrl}/api/state`, {
    method: 'PUT',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, value }),
  });
  await putState('theme', 'proof');
  await putState('light', 'night');
  await putState('nav', 'left');

  browser = await launchBrowser();

  for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
    await runner.check(`${vp.width}x${vp.height}: whole-view book titles clear book marks, and standing in a folder keeps neighbours calm and off other groups' notes`, async () => {
      const ctx = await browser.newContext({ viewport: vp, reducedMotion: 'reduce' });
      await authenticateContext(ctx, srv);
      const page = await ctx.newPage();
      page.on('pageerror', e => pageErrors.push(`page: ${e.message}`));
      try {
        await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
        const { fh, f } = await waitAtlasReady(page);
        await page.waitForTimeout(200);

        // 1. Whole view: check that NO book title box overlaps ANY visible book mark.
        const bookCheck = await f.evaluate(() => {
          const a = window.graph.atlas;
          const n = a.near();
          const marks = [];
          for (let i = 0; i < a.nodes.length; i++) {
            if (a.nodes[i].type !== 'work') continue;
            const bx = a.X(i), by = a.Y(i);
            const br = Math.max(a.size[i] * n, 0.95);
            if (bx + br < 0 || bx - br > innerWidth || by + br < 0 || by - br > innerHeight) continue;
            marks.push({ i, label: a.nodes[i].label, l: bx - br * 0.74, t: by - br, r: bx + br * 0.74, b: by + br });
          }
          const overlaps = [];
          let bookTitlesDrawn = 0;
          for (const [i, box] of a.names.titleBoxes.entries()) {
            if (a.nodes[i]?.type !== 'work') continue;
            bookTitlesDrawn++;
            for (const m of marks) {
              if (box[0] < m.r && box[2] > m.l && box[1] < m.b && box[3] > m.t) {
                overlaps.push({ title: a.nodes[i].label, mark: m.label, box, markBox: [m.l, m.t, m.r, m.b] });
              }
            }
          }
          return { bookCount: marks.length, bookTitlesDrawn, overlaps };
        });
        assert.ok(bookCheck.bookCount >= 6, `expected >= 6 visible books in whole view, got ${JSON.stringify(bookCheck)}`);
        assert.ok(bookCheck.bookTitlesDrawn >= 1, `expected at least 1 book title drawn in whole view, got ${JSON.stringify(bookCheck)}`);
        assert.equal(bookCheck.overlaps.length, 0, `book titles overlapped book marks: ${JSON.stringify(bookCheck.overlaps)}`);

        // 2. Enter Small Notes (standing in the small folder beside huge Grand Archive).
        const smallBox = await f.evaluate(() => {
          const a = window.graph.atlas;
          const k = a.lands.findIndex(l => l.id === 'Small Notes');
          const b = a.names.boxes.find(x => x[0] === k);
          return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
        });
        assert.ok(smallBox, 'Small Notes label box must exist in whole view');
        const frameBox = await fh.boundingBox();
        await page.mouse.click(frameBox.x + smallBox.x, frameBox.y + smallBox.y);
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
        await page.waitForTimeout(250);

        const smallStanding = await f.evaluate(() => {
          const a = window.graph.atlas;
          const isAncOf = (anc, k) => {
            for (let cur = k; cur >= 0; cur = a.lands[cur].parent) if (cur === anc) return true;
            return false;
          };
          const smallK = a.lands.findIndex(l => l.id === 'Small Notes');
          const smallInfo = a.names.landInfo.get(smallK) || null;
          const neighbours = [];
          const foreignOverlaps = [];
          const n = a.near();
          for (const [k, info] of a.names.landInfo.entries()) {
            const l = a.lands[k];
            if (info.neighbour) {
              neighbours.push({ id: l.id, depth: l.depth, px: Math.round(info.px * 10) / 10, wide: Math.round(info.wide), alpha: Math.round(info.alpha * 100) / 100, subNeighbour: info.subNeighbour });
              // Check every visible note belonging to another group against this neighbour label's box
              const bl = info.x - info.wide / 2, bt = info.y - info.high * 0.45;
              const br = info.x + info.wide / 2, bb = info.y + info.high * 0.45;
              let hitCount = 0;
              for (let i = 0; i < a.nodes.length; i++) {
                const nl = a.landOf[i];
                if (nl >= 0 && isAncOf(k, nl)) continue;
                const sx = a.X(i), sy = a.Y(i), nr = Math.max(a.size[i] * n, 2.2);
                if (sx + nr > bl && sx - nr < br && sy + nr > bt && sy - nr < bb) hitCount++;
              }
              if (hitCount > 0) foreignOverlaps.push({ id: l.id, hitCount, info });
            }
          }
          return { W: innerWidth, smallInfo, neighbours, foreignOverlaps };
        });

        assert.ok(smallStanding.smallInfo, `Small Notes title should be drawn when standing in it: ${JSON.stringify(smallStanding)}`);
        for (const nb of smallStanding.neighbours) {
          assert.ok(nb.px <= 26.5, `neighbour "${nb.id}" too large (${nb.px}px > 26px): ${JSON.stringify(nb)}`);
          if (nb.subNeighbour) {
            assert.ok(nb.px <= 16.5, `neighbour sub-folder "${nb.id}" too large (${nb.px}px > 16px): ${JSON.stringify(nb)}`);
          }
          assert.ok(nb.px <= smallStanding.smallInfo.px + 0.5, `neighbour "${nb.id}" (${nb.px}px) larger than standing folder Small Notes (${smallStanding.smallInfo.px}px)`);
          assert.ok(nb.alpha <= 0.72, `neighbour "${nb.id}" should be quiet (alpha=${nb.alpha})`);
          assert.ok(nb.wide <= smallStanding.W * 0.28, `neighbour "${nb.id}" too wide (${nb.wide}px on ${smallStanding.W}px viewport)`);
        }
        assert.equal(
          smallStanding.foreignOverlaps.length,
          0,
          `neighbour labels lay over another group's notes: ${JSON.stringify(smallStanding.foreignOverlaps)}`,
        );

        // 3. Return to whole, enter Grand Archive, then check sub-folder standing too.
        await page.mouse.click(frameBox.x + 20, frameBox.y + 20);
        await page.keyboard.press('0');
        await f.waitForFunction(() => !window.graph.atlas.travels && window.graph.atlas.names.boxes.length >= 4, null, { timeout: 10000 });
        const grandBox = await f.evaluate(() => {
          const a = window.graph.atlas;
          const k = a.lands.findIndex(l => l.id === 'Grand Archive');
          const b = a.names.boxes.find(x => x[0] === k);
          return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
        });
        assert.ok(grandBox, 'Grand Archive label box must exist');
        await page.mouse.click(frameBox.x + grandBox.x, frameBox.y + grandBox.y);
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
        await page.waitForTimeout(200);
        const grandStanding = await f.evaluate(() => {
          const a = window.graph.atlas;
          const grandK = a.lands.findIndex(l => l.id === 'Grand Archive');
          const grandInfo = a.names.landInfo.get(grandK) || null;
          const neighbours = [];
          for (const [k, info] of a.names.landInfo.entries()) {
            if (info.neighbour) {
              // Compute screen bbox of land k's own notes + children to verify label stays anchored near its own land.
              let ll = Infinity, lr = -Infinity, lt = Infinity, lb = -Infinity;
              const walk = idx => {
                const l = a.lands[idx];
                for (const i of l.own) {
                  const sx = a.X(i), sy = a.Y(i);
                  if (sx < ll) ll = sx; if (sx > lr) lr = sx;
                  if (sy < lt) lt = sy; if (sy > lb) lb = sy;
                }
                for (const c of l.kids) walk(c);
              };
              walk(k);
              const dx = info.x < ll ? ll - info.x : info.x > lr ? info.x - lr : 0;
              const dy = info.y < lt ? lt - info.y : info.y > lb ? info.y - lb : 0;
              neighbours.push({ id: a.lands[k].id, px: Math.round(info.px * 10) / 10, sub: info.subNeighbour, dist: Math.round(Math.hypot(dx, dy)), wide: Math.round(info.wide) });
            }
          }
          return { grandInfo, neighbours };
        });
        for (const nb of grandStanding.neighbours) {
          assert.ok(nb.px <= 26.5, `neighbour "${nb.id}" exceeded signpost cap (${nb.px}px)`);
          if (nb.sub) assert.ok(nb.px <= 16.5, `neighbour sub-folder "${nb.id}" exceeded sub cap (${nb.px}px)`);
          assert.ok(nb.dist <= Math.max(140, nb.wide * 0.9), `neighbour "${nb.id}" detached from its land (dist=${nb.dist}px): ${JSON.stringify(nb)}`);
        }
      } finally {
        await ctx.close();
      }
    });
  }

  await runner.check('pressing a note that slides the map keeps a second stationary press on that same note and opens it', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.on('pageerror', e => pageErrors.push(`page: ${e.message}`));
    try {
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=proof&light=night&nohint#graph`, { waitUntil: 'domcontentloaded' });
      const { fh, f } = await waitAtlasReady(page);
      const frameBox = await fh.boundingBox();

      // Zoom into Grand Archive so individual notes are easy to click, and pick a note near the right half
      // so opening the right detail card triggers aside() and slides the note away from the cursor.
      const grandBox = await f.evaluate(() => {
        const a = window.graph.atlas;
        const k = a.lands.findIndex(l => l.id === 'Grand Archive');
        const b = a.names.boxes.find(x => x[0] === k);
        return b ? { x: (b[1] + b[3]) / 2, y: (b[2] + b[4]) / 2 } : null;
      });
      await page.mouse.click(frameBox.x + grandBox.x, frameBox.y + grandBox.y);
      await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 10000 });
      await page.waitForTimeout(200);

      // Pick a visible note on the right side (x > W - 360 so the card slide definitely moves it under the pointer).
      const targetNote = await f.evaluate(() => {
        const a = window.graph.atlas;
        const cands = [];
        for (let i = 0; i < a.nodes.length; i++) {
          if (a.nodes[i].type !== 'note') continue;
          const x = a.X(i), y = a.Y(i);
          if (x > innerWidth - 420 && x < innerWidth - 60 && y > 90 && y < innerHeight - 90) {
            cands.push({ i, id: a.nodes[i].id, label: a.nodes[i].label, x, y });
          }
        }
        cands.sort((p, q) => q.x - p.x);
        return cands[0] || null;
      });
      assert.ok(targetNote, 'expected a clickable note in the right portion of the viewport');

      // Record graph.open messages sent from Atlas iframe to parent.
      await page.evaluate(() => {
        window.__openedIds = [];
        window.addEventListener('message', e => {
          if (e.data?.type === 'graph.open') window.__openedIds.push(e.data.id);
        });
      });

      const clickX = frameBox.x + targetNote.x;
      const clickY = frameBox.y + targetNote.y;

      // First press: selects the note, opens the card, and slides the picture.
      await page.mouse.move(clickX, clickY);
      await page.mouse.down();
      await page.mouse.up();
      await f.waitForFunction(idx => window.graph.atlas.chosen === idx, targetNote.i, { timeout: 5000 });
      // Wait for aside() camera slide to finish AND exceed the dblclick interval (> 500 ms) so this is a real second press.
      await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 5000 });
      await page.waitForTimeout(550);

      const moved = await f.evaluate(({ i, x0, y0 }) => {
        const a = window.graph.atlas;
        return { x: a.X(i), y: a.Y(i), shift: Math.hypot(a.X(i) - x0, a.Y(i) - y0) };
      }, { i: targetNote.i, x0: targetNote.x, y0: targetNote.y });
      assert.ok(moved.shift > 15, `expected map to slide after selecting right-side note, shift=${moved.shift}`);

      // Second press at the EXACT SAME coordinates without moving the mouse: must open the SAME note.
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForFunction(() => window.__openedIds.length >= 1, null, { timeout: 5000 });
      const openedIds = await page.evaluate(() => window.__openedIds.slice());
      assert.equal(openedIds[0], targetNote.id, `second stationary press should open "${targetNote.id}", got ${JSON.stringify(openedIds)}`);

      // Return to Graph and verify that moving the mouse > 10px to another note clears the sticky target.
      await page.evaluate(() => { window.location.hash = '#graph'; });
      await waitAtlasReady(page);
      await page.waitForTimeout(200);
      const pair = await f.evaluate(() => {
        const a = window.graph.atlas;
        const vis = [];
        for (let i = 0; i < a.nodes.length; i++) {
          if (a.nodes[i].type !== 'note') continue;
          const x = a.X(i), y = a.Y(i);
          if (x > 120 && x < innerWidth - 420 && y > 100 && y < innerHeight - 100) vis.push({ i, x, y });
        }
        if (vis.length < 2) return null;
        const first = vis[0];
        const second = vis.find(v => Math.hypot(v.x - first.x, v.y - first.y) > 40);
        return second ? { first, second } : null;
      });
      if (pair) {
        await page.mouse.click(frameBox.x + pair.first.x, frameBox.y + pair.first.y);
        await f.waitForFunction(idx => window.graph.atlas.chosen === idx, pair.first.i, { timeout: 5000 });
        await f.waitForFunction(() => !window.graph.atlas.travels, null, { timeout: 5000 });
        // Re-read second note's screen position after any slide, then move pointer there and click.
        const secPos = await f.evaluate(idx => ({ x: window.graph.atlas.X(idx), y: window.graph.atlas.Y(idx) }), pair.second.i);
        await page.mouse.move(frameBox.x + secPos.x, frameBox.y + secPos.y);
        await page.mouse.down();
        await page.mouse.up();
        await f.waitForFunction(idx => window.graph.atlas.chosen === idx, pair.second.i, { timeout: 5000 });
      }
    } finally {
      await ctx.close();
    }
  });

  assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
