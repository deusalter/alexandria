#!/usr/bin/env node
// UI test: Uranographia's Milky Way ring never writes two neighbouring folder names over each other
// when twelve folders of very different sizes share the ring (400..4 notes, names 4..14 letters).
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi, waitForCondition, nav } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 45000 : 20000;
const runner = createRunner();
const errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

// Twelve top folders: sizes 400, 60, 60, 30, 25, 20, 16, 10, 8, 8, 6, 4 and names 4 to 14 letters,
// including neighbouring 6-letter and 7-letter short arcs.
const TWELVE = [
  ['Journal', 400],
  ['People', 60],
  ['Places', 60],
  ['Research', 30],
  ['Drafts', 25],
  ['Themes', 20],
  ['Timeline', 16],
  ['Maps', 10],
  ['Quotes', 8],
  ['Letters', 8],
  ['Book', 6],
  ['Correspondence', 4],
];

const checkNoOverlaps = async (page) =>
  page.evaluate(() => {
    const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
    const named = f?.contentWindow?.__atlas?.named?.();
    const folders = named?.folders || [];
    const hits = [];
    for (let i = 0; i < folders.length; i++) {
      for (let j = i + 1; j < folders.length; j++) {
        const A = folders[i], B = folders[j];
        for (const a of A.boxes) {
          for (const b of B.boxes) {
            if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) {
              hits.push(`${A.name} × ${B.name}`);
              break;
            }
          }
          if (hits.at(-1) === `${A.name} × ${B.name}`) break;
        }
      }
    }
    return { names: folders.map((x) => x.name), hits };
  });

let srv = null, browser = null;
try {
  srv = await startRealServer();

  // Seed 6 small books so constellations surround the Milky Way ring realistically.
  for (const [title, author, year] of [
    ['The Divine Comedy', 'Dante Alighieri', '1320'],
    ['Moby-Dick', 'Herman Melville', '1851'],
    ['Leaves of Grass', 'Walt Whitman', '1855'],
    ['Frankenstein', 'Mary Shelley', '1818'],
    ['Walden', 'Henry David Thoreau', '1854'],
    ['Heart of Darkness', 'Joseph Conrad', '1899'],
  ]) {
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title,
        author,
        year,
        chapters: [{ title: 'Chapter 1', body: [`Opening chapter of ${title} with themes of river, voyage, and memory.`] }],
      }),
      `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.epub`,
    );
  }

  // Create the twelve folders (plus one tiny 2-note folder so all top regions reach the ring unmerged).
  const notesRoot = path.join(srv.archiveDir, 'memory', 'notes');
  for (const [name, count] of [...TWELVE, ['Misc', 2]]) {
    const dir = path.join(notesRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= count; i++) {
      fs.writeFileSync(path.join(dir, `${name.toLowerCase()}-${i}.md`), `# ${name} ${i}\n\nNote ${i} in ${name}.\n`, 'utf8');
    }
  }

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(PATIENCE);
  page.on('pageerror', (e) => errors.push(e.message));

  await runner.check('Uranographia 1920x1080 Proof night with left bar: ring folder names never touch, larger folders win', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#settings/look`, { waitUntil: 'domcontentloaded' });
    await nav.graph(page, 'Uranographia');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint&theme=proof&light=night#graph`, { waitUntil: 'domcontentloaded' });
    await waitForCondition(
      () =>
        page.evaluate(() => {
          const host = document.querySelector('#graph-host');
          const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
          return host?.dataset.state === 'ready' && !!f?.contentWindow?.__atlas?.named?.()?.folders?.length;
        }),
      'Uranographia ring folder names ready',
      30000,
    );
    await page.waitForTimeout(450);

    const rest = await checkNoOverlaps(page);
    must(rest.hits.length === 0, `folder names overlapped at rest: ${rest.hits.join(', ')}`);
    for (const big of ['Journal', 'People', 'Places']) {
      must(rest.names.includes(big), `larger folder "${big}" missing at rest (got: ${rest.names.join(', ')})`);
    }
    must(rest.names.length >= 5, `expected at least 5 legible folder names at rest, got ${rest.names.length}`);

    // Coming closer reveals waiting folder names cleanly without touching.
    await page.evaluate(() => {
      const f = [...document.querySelectorAll('#graph-host iframe')].find((el) => !el.hidden);
      f.contentWindow.__atlas.cam.logST += 0.95;
      f.contentWindow.__atlas.cam.logS = f.contentWindow.__atlas.cam.logST;
      f.contentWindow.dispatchEvent(new Event('resize'));
    });
    await page.waitForTimeout(450);
    const near = await checkNoOverlaps(page);
    must(near.hits.length === 0, `folder names overlapped when zoomed in: ${near.hits.join(', ')}`);
    must(near.names.length >= rest.names.length, `zooming closer should not reduce folder names (${near.names.length} < ${rest.names.length})`);
  });

  await runner.check('all twelve explicit folders (400..4, unsorted) never touch; larger beats smaller; pointing reveals a waiting folder', async () => {
    // Load celestial standalone with an explicit 12-folder synthetic ALEXANDRIA payload in mixed order
    // (small 6/7-letter neighbours placed directly beside each other and beside large folders).
    const testPage = await ctx.newPage();
    testPage.setDefaultTimeout(PATIENCE);
    testPage.on('pageerror', (e) => errors.push(e.message));

    const payload = (() => {
      const folders = [
        ['Quotes', 8],
        ['Letters', 8],
        ['Book', 6],
        ['Correspondence', 4],
        ['Journal', 400],
        ['Maps', 10],
        ['People', 60],
        ['Timeline', 16],
        ['Places', 60],
        ['Themes', 20],
        ['Drafts', 25],
        ['Research', 30],
      ];
      const clusters = [
        { id: 'c-book-1', name: 'The Divine Comedy', kind: 'work', motif: 0, size: 12, x: 0, y: 0 },
        { id: 'c-book-2', name: 'Moby-Dick', kind: 'work', motif: 1, size: 12, x: 0.72, y: 0.15 },
        { id: 'c-book-3', name: 'Leaves of Grass', kind: 'work', motif: 2, size: 12, x: -0.68, y: 0.25 },
        { id: 'c-book-4', name: 'Frankenstein', kind: 'work', motif: 3, size: 12, x: 0.1, y: -0.74 },
      ];
      const nodes = [];
      for (let b = 0; b < 4; b++) {
        nodes.push({ id: `w-${b}`, label: clusters[b].name, type: 'work', cluster: b, weight: 1, degree: 4, year: 1850 + b, x: clusters[b].x, y: clusters[b].y, provenance: 'human' });
      }
      folders.forEach(([name, count], fi) => {
        const cid = clusters.length;
        clusters.push({ id: `f-${fi}`, name, kind: 'folder', motif: cid, size: count, x: 0, y: 0 });
        for (let k = 0; k < count; k++) {
          nodes.push({ id: `note:${name}/${name}-${k}.md`, label: `${name} ${k + 1}`, type: 'note', cluster: cid, weight: 0.4, degree: 1, year: 2026, x: 0, y: 0, provenance: 'human' });
        }
      });
      return { clusters, nodes, edges: [] };
    })();

    await testPage.addInitScript((data) => {
      window.ALEXANDRIA = {
        meta: { today: '2026-12-28' },
        works: [],
        makeGraph: () => data,
        graphToTyped(g) {
          const N = g.nodes.length, E = g.edges.length, C = g.clusters.length;
          const pos = new Float32Array(N * 2), cl = new Uint16Array(N), wt = new Float32Array(N), deg = new Uint16Array(N), yr = new Uint16Array(N), ty = new Uint8Array(N), pr = new Uint8Array(N);
          const TYPES = ['work', 'chapter', 'passage', 'annotation', 'note', 'character', 'concept', 'place', 'event', 'discovery'];
          g.nodes.forEach((nd, i) => {
            pos[2 * i] = nd.x || 0; pos[2 * i + 1] = nd.y || 0;
            cl[i] = nd.cluster; wt[i] = nd.weight || 0.5; deg[i] = nd.degree || 1; yr[i] = nd.year || 2026;
            ty[i] = Math.max(0, TYPES.indexOf(nd.type)); pr[i] = 0;
          });
          return {
            nodeCount: N, edgeCount: E, clusterCount: C,
            positions: pos, nodeCluster: cl, nodeWeight: wt, nodeDegree: deg, nodeYear: yr, nodeType: ty, nodeProvenance: pr,
            edges: new Uint32Array(0), edgeKind: new Uint8Array(0), edgeProvenance: new Uint8Array(0), edgeWeight: new Float32Array(0), edgeConfidence: new Float32Array(0),
            adjOffsets: new Uint32Array(N + 1), adjNeighbors: new Uint32Array(0), adjEdges: new Uint32Array(0),
            types: TYPES, provenances: ['human', 'agent', 'book'], edgeKinds: ['in', 'about', 'cites', 'links', 'echoes', 'contradicts', 'continues', 'inferred', 'bridges'],
          };
        },
      };
    }, payload);

    await testPage.goto(`${srv.baseUrl}/ui/graphs/celestial/index.html?embed=1&still=1`, { waitUntil: 'domcontentloaded' });
    await waitForCondition(
      () => testPage.evaluate(() => Boolean(window.__atlas?.named?.()?.folders?.length)),
      'standalone 12-folder ring rendered',
      20000,
    );
    await testPage.waitForTimeout(450);

    const check = () =>
      testPage.evaluate(() => {
        const folders = window.__atlas.named().folders || [];
        const hits = [];
        for (let i = 0; i < folders.length; i++) {
          for (let j = i + 1; j < folders.length; j++) {
            const A = folders[i], B = folders[j];
            for (const a of A.boxes) {
              for (const b of B.boxes) {
                if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) {
                  hits.push(`${A.name} × ${B.name}`);
                  break;
                }
              }
              if (hits.at(-1) === `${A.name} × ${B.name}`) break;
            }
          }
        }
        return { names: folders.map((x) => x.name), hits };
      });

    const atRest = await check();
    must(atRest.hits.length === 0, `12-folder ring names overlapped at rest: ${atRest.hits.join(', ')}`);
    for (const big of ['Journal', 'People', 'Places', 'Research']) {
      must(atRest.names.includes(big), `larger folder "${big}" should win its name at rest (got: ${atRest.names.join(', ')})`);
    }

    // Point at a waiting small folder's note star and verify its name appears cleanly with zero overlaps.
    const waiting = ['Quotes', 'Letters', 'Book', 'Maps', 'Timeline', 'Themes', 'Drafts', 'Correspondence'].find((n) => !atRest.names.includes(n));
    must(waiting, `expected at least one waiting small folder at rest, all drawn: ${atRest.names.join(', ')}`);
    const pt = await testPage.evaluate((folderName) => {
      const rv = window.__atlas.river;
      const folder = (rv?.folders || []).find((f) => f.name === folderName);
      if (!folder) return null;
      for (const k of folder.notes) {
        if (rv.seen[k] > 0.3) return { x: rv.x[k], y: rv.y[k] };
      }
      return null;
    }, waiting);
    must(pt, `could not locate visible star in waiting folder "${waiting}"`);
    await testPage.mouse.move(pt.x, pt.y);
    await testPage.waitForTimeout(300);
    const hovered = await check();
    must(hovered.hits.length === 0, `12-folder ring names overlapped while pointing at "${waiting}": ${hovered.hits.join(', ')}`);
    must(hovered.names.includes(waiting), `pointing at "${waiting}" did not reveal its folder name (got: ${hovered.names.join(', ')})`);
    await testPage.mouse.move(10, 10);
    await testPage.waitForTimeout(200);

    // Zoom closer: more of the 12 folders appear, still zero overlaps.
    await testPage.keyboard.press('=');
    await testPage.keyboard.press('=');
    await waitForCondition(
      async () => (await check()).names.length > atRest.names.length,
      `more folder names to appear when zoomed closer (rest=${atRest.names.length})`,
      10000,
    );
    const zoomed = await check();
    must(zoomed.hits.length === 0, `12-folder ring names overlapped when zoomed closer: ${zoomed.hits.join(', ')}`);
    must(zoomed.names.length > atRest.names.length, `expected more folder names when zoomed closer (${zoomed.names.length} <= ${atRest.names.length})`);

    await testPage.close();
  });

  await ctx.close();
  must(errors.length === 0, `page errors: ${errors.join('; ')}`);
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

runner.finish();
