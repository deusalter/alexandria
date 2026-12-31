#!/usr/bin/env node
// UI test: agents can point graph.direct at note folders (Plot, Characters, Drafts, subfolders)
// across all four yours.js graphs (Pixelfield, Uranographia, Murmuration, Planet),
// and one Step back undoes each arrangement cleanly.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createSampleEpub, importEpubApi, startRealServer, launchBrowser, authenticateContext, createRunner, waitForCondition } from './ui-harness.mjs';

const runner = createRunner();
const must = (ok, msg) => { if (!ok) throw new Error(msg); };
const epubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-direct-folders-'));
let srv = null;
let browser = null;

try {
  const launching = launchBrowser();
  srv = await startRealServer();
  const epubPath = path.join(epubDir, 'river-ledger.epub');
  fs.writeFileSync(epubPath, createSampleEpub({ title: 'River Ledger', author: 'A. Writer', year: '1924' }));
  await importEpubApi(srv.baseUrl, fs.readFileSync(epubPath), 'river-ledger.epub', srv.token);

  const notes = [
    ['Plot/Act I/The Floodgate.md', 'The Floodgate', 'Opening turning point with [[Clara Vance]].'],
    ['Plot/Act II/The Breach.md', 'The Breach', 'Climax at the weir with [[Clara Vance]] and [[The Floodgate]].'],
    ['Plot/Act II/Low Water.md', 'Low Water', 'Aftermath tied to [[The Breach]].'],
    ['Characters/Clara Vance.md', 'Clara Vance', 'Surveyor tracking [[The Floodgate]].'],
    ['Characters/Orson Bell.md', 'Orson Bell', 'Lockkeeper tied to [[Clara Vance]].'],
    ['Drafts/Cut Opening.md', 'Cut Opening', 'Earlier draft linked to [[The Floodgate]].'],
  ];
  for (const [rel, title, body] of notes) {
    const full = path.join(srv.archiveDir, 'memory', 'notes', ...rel.split('/'));
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, `---\ntitle: "${title}"\ncreated: 2026-12-10\n---\n\n# ${title}\n\n${body}\n`, 'utf8');
  }
  await fetch(`${srv.baseUrl}/api/graph`, { headers: srv.headers });

  browser = await launching;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();

  const graphs = [
    { id: 'pixelfield', verb: 'promote', secondVerb: 'mask' },
    { id: 'celestial', verb: 'promote', secondVerb: 'frame' },
    { id: 'murmuration', verb: 'promote', secondVerb: 'frame' },
    { id: 'planet', verb: 'promote', secondVerb: 'orient' },
  ];

  for (const g of graphs) {
    await runner.check(`${g.id}: graph.direct points at Plot & Characters folders, and one Step back undoes it`, async () => {
      await fetch(`${srv.baseUrl}/api/state`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'graph.mordant', value: g.id }),
      });
      await page.goto(`${srv.baseUrl}/ui/index.html?theme=mordant&light=day&nohint&g=${g.id}#graph`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        (gid) => {
          const host = document.getElementById('graph-host');
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          return host?.dataset.graph === gid && host?.dataset.state === 'ready' && Boolean(f?.contentWindow?.graph?.resting?.());
        },
        g.id,
        { timeout: 30000 },
      );

      // Direct at Plot folder via the shell's window.alexandria.direct
      await page.evaluate((verb) => {
        window.alexandria.direct([{
          agent: 'claude',
          verb: 'graph.direct',
          target: {},
          params: { list: [{ verb, target: 'Plot' }] },
          reason: 'Show the Plot notes.',
        }]);
      }, g.verb);

      await waitForCondition(
        () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          const y = f?.contentWindow?.graph?.yours?.();
          const log = window.alexandria.log;
          const last = Array.isArray(log) ? log.at(-1) : null;
          const stamp = document.getElementById('stamp')?.innerText || '';
          return Boolean(
            y && Array.isArray(y.agentFocus) && y.agentFocus.length === 3
            && last?.status === 'applied'
            && /Claude/i.test(stamp) && /Step back/i.test(stamp)
          );
        }),
        `${g.id} Plot folder focus applied and signed in stamp`,
        10000,
      );

      // Direct at Characters folder (object target shape)
      await page.evaluate((verb) => {
        window.alexandria.direct([{
          agent: 'claude',
          verb: 'graph.direct',
          target: {},
          params: { list: [{ verb, target: { folder: 'Characters' } }] },
          reason: 'Point at Characters.',
        }]);
      }, g.secondVerb);

      await waitForCondition(
        () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          const y = f?.contentWindow?.graph?.yours?.();
          const log = window.alexandria.log;
          const last = Array.isArray(log) ? log.at(-1) : null;
          return Boolean(y && Array.isArray(y.agentFocus) && y.agentFocus.length === 2 && last?.status === 'applied');
        }),
        `${g.id} Characters folder focus applied`,
        10000,
      );

      // Fold Drafts folder
      await page.evaluate(() => {
        window.alexandria.direct([{
          agent: 'claude',
          verb: 'graph.direct',
          target: {},
          params: { list: [{ verb: 'fold', target: 'Drafts' }] },
          reason: 'Fold Drafts away.',
        }]);
      });

      await waitForCondition(
        () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          const y = f?.contentWindow?.graph?.yours?.();
          const log = window.alexandria.log;
          const last = Array.isArray(log) ? log.at(-1) : null;
          return Boolean(y && Array.isArray(y.agentFolded) && y.agentFolded.length === 1 && last?.status === 'applied');
        }),
        `${g.id} Drafts folder fold applied`,
        10000,
      );

      // Step back 1: unfolds Drafts (Characters still focused)
      await page.evaluate(() => window.alexandria.stepBack());
      await waitForCondition(
        () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          const y = f?.contentWindow?.graph?.yours?.();
          return Boolean(y && y.agentFolded === null && Array.isArray(y.agentFocus) && y.agentFocus.length === 2);
        }),
        `${g.id} Step back unfolded Drafts`,
        10000,
      );

      // Step back 2: restores Plot (3 notes)
      await page.evaluate(() => window.alexandria.stepBack());
      await waitForCondition(
        () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          const y = f?.contentWindow?.graph?.yours?.();
          return Boolean(y && Array.isArray(y.agentFocus) && y.agentFocus.length === 3);
        }),
        `${g.id} second Step back restored Plot`,
        10000,
      );

      // Step back 3: clears agentFocus completely
      await page.evaluate(() => window.alexandria.stepBack());
      await waitForCondition(
        () => page.evaluate(() => {
          const f = document.querySelector('#graph-host iframe.graph-frame:not([hidden])');
          const y = f?.contentWindow?.graph?.yours?.();
          const active = (window.alexandria.log || []).some(e => e.status === 'applied' || e.status === 'sent');
          return Boolean(y && y.agentFocus === null && y.agentFolded === null && y.agentSteps === 0 && !active);
        }),
        `${g.id} third Step back cleared arrangement completely`,
        10000,
      );
    });
  }

  await ctx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop(false).catch(() => {});
  fs.rmSync(epubDir, { recursive: true, force: true });
}

runner.finish();
