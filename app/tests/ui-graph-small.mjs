#!/usr/bin/env node
// UI test: small newcomer archives across all five graphs — one big unmarked borrowed book collapses to one item,
// own notes are large, named without overlapping, and links are visible at first sight.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi, waitForCondition } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 45000 : 15000;
const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

let srv = null, browser = null;
try {
  srv = await startRealServer();
  const send = (method, place, body) =>
    fetch(srv.baseUrl + place, {
      method,
      headers: { ...srv.headers, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    }).then((r) => r.json());

  // 1 big borrowed book (30 chapters, opened, unmarked) + 2 own linked notes
  const chapters = Array.from({ length: 30 }, (_, c) => ({
    title: `Chapter ${c + 1}. The Watch`,
    body: [`Passage ${c + 1} describing whales, sounding leads, and coastal beacons.`],
  }));
  const imp = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'Moby-Dick', author: 'Herman Melville', year: '1851', chapters }),
    'moby-dick.epub',
  );
  const workId = imp?.work?.id;
  must(workId, 'failed to import Moby-Dick');
  await send('PUT', '/api/state', { key: `last.${workId}`, value: `${workId}-ch1` });

  const notesDir = path.join(srv.archiveDir, 'memory', 'notes', 'Fieldnotes');
  fs.mkdirSync(notesDir, { recursive: true });
  fs.writeFileSync(
    path.join(notesDir, 'Salt on the Jetty.md'),
    '# Salt on the Jetty\n\nLow tide exposes the old granite pilings. Links to [[Winter Soundings]].\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(notesDir, 'Winter Soundings.md'),
    '# Winter Soundings\n\nMeasured six fathoms beyond the breakwater. See [[Salt on the Jetty]].\n',
    'utf8',
  );

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', (e) => errors.push(e.message));

  const openGraph = async (label, slug) => {
    if (!(await page.locator('.gfoot-which').count())) {
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`);
      await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
    }
    const cur = await page.locator('.gfoot-which .gn').textContent().catch(() => '');
    if (cur?.trim() !== label) {
      await page.click('.gfoot-which');
      await page.locator('.mind-menu').getByText(label, { exact: true }).click();
      await page.waitForFunction((x) => document.querySelector('.gfoot-which .gn')?.textContent?.trim() === x, label);
    }
    await waitForCondition(
      () =>
        page.evaluate((s) => {
          const host = document.querySelector('#graph-host');
          const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
          return host?.dataset.state === 'ready' && !!f && f.src.includes(`/${s}/`);
        }, slug),
      `${slug} iframe ready`,
      25000,
    );
    await page.waitForTimeout(350);
  };

  await runner.check('all five graphs render 1 large unmarked book + 2 own linked notes with visible names and no overlaps', async () => {
    for (const [label, slug] of [
      ['Uranographia', 'celestial'],
      ['Cloisonné', 'cloisonne'],
      ['Murmuration', 'murmuration'],
      ['Pixelfield', 'pixelfield'],
      ['Planet', 'planet'],
    ]) {
      await openGraph(label, slug);
      const info = await page.evaluate((s) => {
        const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
        const g = w?.ALEXANDRIA?.makeGraph?.({ seed: 1 });
        const written = w?.graph?.written?.() || null;
        let cloisonneCells = 0;
        if (s === 'cloisonne' && w?.document) {
          cloisonneCells = w.document.querySelectorAll('.bname').length;
        }
        return {
          nodes: g?.nodes?.length || 0,
          works: g?.nodes?.filter((n) => n.type === 'work').length || 0,
          notes: g?.nodes?.filter((n) => n.type === 'note').length || 0,
          writtenNames: written?.names?.map((x) => ({ name: x.name, box: x.box })) || [],
          cloisonneCells,
          pfNotes: w?.__pf?.notes?.() || null,
          pfShapes: w?.__pf?.shapes?.() || null,
        };
      }, slug);

      must(info.nodes === 3 && info.works === 1 && info.notes === 2, `${slug}: expected 3 nodes (1 work + 2 notes), got ${JSON.stringify(info)}`);
      if (slug === 'celestial' || slug === 'murmuration' || slug === 'planet') {
        must(info.writtenNames.length === 2, `${slug}: expected both own note titles visible at first sight, got ${JSON.stringify(info.writtenNames)}`);
        const [a, b] = info.writtenNames.map((x) => x.box);
        const overlaps = a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
        must(!overlaps, `${slug}: note titles overlapped: ${JSON.stringify(info.writtenNames)}`);
      } else if (slug === 'pixelfield') {
        must(info.pfNotes && info.pfNotes[0] > 0 && info.pfNotes[2] < 1280, `pixelfield: note page out of view: ${JSON.stringify(info.pfNotes)}`);
        must(info.pfShapes && info.pfShapes.length === 1 && info.pfShapes[0][0] > 100 && info.pfShapes[0][0] < 1180, `pixelfield: book hill clipped: ${JSON.stringify(info.pfShapes)}`);
      } else if (slug === 'cloisonne') {
        must(info.cloisonneCells >= 1, `cloisonne: missing nameplates`);
      }
    }
  });

  must(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await ctx.close();
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
