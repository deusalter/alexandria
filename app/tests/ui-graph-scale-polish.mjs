#!/usr/bin/env node
// UI test: disambiguated duplicate folder names ("Essays · Drafts", smaller first word, <= 2 lines) across graphs and Find,
// Uranographia own work at the pole, and Pixelfield note block ground clear of book hills.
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

  // Seed 8 books (including a large multi-chapter borrowed book) + 1 own manuscript (The Salt Assize) + duplicate folder notes.
  for (let i = 0; i < 8; i++) {
    const chapters = Array.from({ length: i === 0 ? 12 : 4 }, (_, c) => ({
      title: `Chapter ${c + 1}`,
      body: [`Passage ${c + 1} of book ${i + 1} with tides, harbours, and lantern glass.`],
    }));
    await importEpubApi(
      srv.baseUrl,
      createSampleEpub({
        title: i === 0 ? 'The Divine Comedy' : `Northern Treatise ${i + 1}`,
        author: `Author ${i + 1}`,
        year: String(1840 + i * 5),
        chapters,
      }),
      `book-${i + 1}.epub`,
    );
  }

  const ms = await send('POST', '/api/manuscripts', { title: 'The Salt Assize', kind: 'novel' });
  must(ms?.manuscript?.id, 'failed to create own manuscript');
  await send('PUT', `/api/manuscripts/${ms.manuscript.id}/chapters/1`, {
    title: 'Low Water',
    body: 'The tide left salt along the harbour wall and lanterns along the jetty.',
  });

  // Seed 10 regions including 3 duplicate "Drafts" folders with longer parent names and unique folders directly on disk.
  const folderSpecs = [
    ['Research Papers/Drafts', 18],
    ['Travel Journals/Drafts', 17],
    ['Personal Essays/Drafts', 16],
    ['Atlas/Harbours', 15],
    ['Atlas/Coasts', 15],
    ['Fieldwork/Soundings', 14],
    ['Fieldwork/Instruments', 14],
    ['Archive/Chronicles', 14],
    ['Archive/Weather', 14],
    ['Archive/Vessels', 14],
  ];
  for (const [rel, count] of folderSpecs) {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', ...rel.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < count; i++) {
      fs.writeFileSync(path.join(dir, `note-${i}.md`), `# ${rel.split('/').pop()} note ${i}\n\nNotes on harbour tides ${i}.\n`, 'utf8');
    }
  }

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
  };

  await runner.check('Find lists disambiguated duplicate folder regions with smaller parent prefix and short unique names', async () => {
    await openGraph('Cloisonné', 'cloisonne');
    await page.locator('.gfoot-find').fill('Drafts');
    await waitForCondition(async () => (await page.locator('.gfoot-hits button').count()) >= 3, 'Find hits for Drafts', 12000);
    const draftHits = await page.evaluate(() =>
      [...document.querySelectorAll('.gfoot-hits button')].map((b) => {
        const to = b.querySelector('.gc-to');
        const pre = b.querySelector('.gc-pre');
        return {
          text: to?.textContent?.trim() || '',
          kind: b.querySelector('.gc-kind')?.textContent?.trim() || '',
          preText: pre?.textContent || '',
          preSize: pre ? parseFloat(getComputedStyle(pre).fontSize) : null,
          mainSize: to ? parseFloat(getComputedStyle(to).fontSize) : null,
        };
      }),
    );
    for (const want of ['Research Papers · Drafts', 'Travel Journals · Drafts', 'Personal Essays · Drafts']) {
      const hit = draftHits.find((h) => h.text === want);
      must(hit, `Find missing ${want}; got ${JSON.stringify(draftHits.map((h) => h.text))}`);
      must(hit.preText && hit.preSize < hit.mainSize, `Expected smaller parent prefix for ${want}: ${JSON.stringify(hit)}`);
    }

    // Cloisonne keeps matching folder plates visible during a Find region search.
    const platesDuringFind = await page.evaluate(() => {
      const doc = document.querySelector('#graph-host iframe:not([hidden])').contentDocument;
      return [...doc.querySelectorAll('.bname.yours')].filter((el) => parseFloat(getComputedStyle(el).opacity) > 0.1).map((el) => el.querySelector('.n').textContent.replace(/\s+/g, ' ').trim());
    });
    must(platesDuringFind.some((t) => t.includes('Drafts')), `Cloisonne hid folder plates during Find: ${JSON.stringify(platesDuringFind)}`);

    await page.locator('.gfoot-find').fill('Harbours');
    await waitForCondition(async () => (await page.locator('.gfoot-hits button').count()) >= 1, 'Find hit for Harbours', 12000);
    const uniqueHit = await page.evaluate(() => {
      const b = document.querySelector('.gfoot-hits button');
      return { text: b?.querySelector('.gc-to')?.textContent?.trim() || '', hasPre: !!b?.querySelector('.gc-pre') };
    });
    must(uniqueHit.text === 'Harbours' && !uniqueHit.hasPre, `Unique folder should keep short name without prefix: ${JSON.stringify(uniqueHit)}`);
    await page.keyboard.press('Escape');
  });

  await runner.check('Cloisonne renders duplicate folder plates with smaller first word and at most two lines', async () => {
    await waitForCondition(
      async () =>
        page.evaluate(() => {
          const doc = document.querySelector('#graph-host iframe:not([hidden])')?.contentDocument;
          return (doc?.querySelectorAll('.bname.yours').length || 0) >= 5;
        }),
      'Cloisonne folder plates',
      15000,
    );
    const plates = await page.evaluate(() => {
      const doc = document.querySelector('#graph-host iframe:not([hidden])').contentDocument;
      return [...doc.querySelectorAll('.bname.yours')].map((el) => {
        const n = el.querySelector('.n');
        const pre = el.querySelector('.pre');
        const cs = getComputedStyle(el);
        const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize);
        const lines = Math.round((n.getBoundingClientRect().height || lh) / Math.max(1, lh));
        return {
          text: n.textContent.replace(/\s+/g, ' ').trim(),
          hasPre: !!pre,
          preSize: pre ? parseFloat(getComputedStyle(pre).fontSize) : null,
          mainSize: parseFloat(cs.fontSize),
          lines,
        };
      });
    });
    for (const want of ['Research Papers · Drafts', 'Travel Journals · Drafts', 'Personal Essays · Drafts']) {
      const p = plates.find((x) => x.text === want);
      must(p, `Cloisonne missing plate ${want}; got ${JSON.stringify(plates.map((x) => x.text))}`);
      must(p.hasPre && p.preSize < p.mainSize, `Cloisonne plate ${want} must render first word smaller: ${JSON.stringify(p)}`);
      must(p.lines <= 2, `Cloisonne plate ${want} exceeded 2 lines: ${JSON.stringify(p)}`);
    }
    const harb = plates.find((x) => x.text === 'Harbours');
    must(harb && !harb.hasPre, `Cloisonne unique folder must stay short: ${JSON.stringify(harb)}`);
    const ownPlate = await page.evaluate(() => {
      const doc = document.querySelector('#graph-host iframe:not([hidden])').contentDocument;
      const el = [...doc.querySelectorAll('.bname:not(.yours)')].find((x) => x.textContent.replace(/\s+/g, ' ').trim().toUpperCase() === 'THE SALT ASSIZE');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2, w: r.width, vw: doc.defaultView.innerWidth, vh: doc.defaultView.innerHeight };
    });
    must(ownPlate, 'Cloisonne missing own work nameplate THE SALT ASSIZE');
    must(
      Math.abs(ownPlate.cx - ownPlate.vw / 2) < ownPlate.vw * 0.28 && Math.abs(ownPlate.cy - ownPlate.vh / 2) < ownPlate.vh * 0.28,
      `Cloisonne own work nameplate should stand near the centre: ${JSON.stringify(ownPlate)}`,
    );
  });

  await runner.check('Uranographia places own work at the pole and keeps Milky Way folder names non-overlapping', async () => {
    await openGraph('Uranographia', 'celestial');
    await waitForCondition(
      async () =>
        page.evaluate(() => {
          const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
          return !!w?.graph?.pole && !!w?.graph?.written;
        }),
      'Uranographia settled',
      15000,
    );
    await page.waitForTimeout(300);
    const info = await page.evaluate(() => {
      const w = document.querySelector('#graph-host iframe:not([hidden])').contentWindow;
      const g = w.ALEXANDRIA.makeGraph({ seed: 1 });
      const pole = w.graph.pole();
      return {
        pole,
        folderNames: g.clusters.filter((c) => c.kind === 'folder' && !c.unnamed).map((c) => c.name),
      };
    });
    must(info.pole === 'The Salt Assize', `Expected Uranographia pole to be own work The Salt Assize, got ${info.pole}`);
    must(info.folderNames.includes('Research Papers · Drafts') && info.folderNames.includes('Harbours'), `Unexpected folder names: ${JSON.stringify(info.folderNames)}`);
  });

  await runner.check('Pixelfield gives the note block dedicated ground beside own work and clear of every book hill', async () => {
    await openGraph('Pixelfield', 'pixelfield');
    await waitForCondition(
      async () =>
        page.evaluate(() => {
          const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
          const ng = w?.graph?.noteGround?.();
          return !!ng && ng.loaded && !!ng.plot;
        }),
      'Pixelfield loaded with notePlot',
      25000,
    );
    await page.waitForTimeout(300);
    const ng = await page.evaluate(() => {
      const w = document.querySelector('#graph-host iframe:not([hidden])').contentWindow;
      return w.graph.noteGround();
    });
    must(ng.plot && ng.plot.w > 0 && ng.plot.h > 0, `Missing notePlot: ${JSON.stringify(ng)}`);
    const pad = ng.plot.paperPad || 0;
    const cut = ng.hills.filter((h) => {
      const dx = Math.abs(h.x - ng.plot.x);
      const dy = Math.abs(h.y - ng.plot.y);
      return dx < ng.plot.w / 2 + pad + h.r && dy < ng.plot.h / 2 + pad + h.r;
    });
    must(cut.length === 0, `Note block or its paper margin overlapped book hills: ${JSON.stringify(cut)}`);
    const own = ng.hills.find((h) => h.ownWork === 1);
    must(own && own.name === 'The Salt Assize', `Own work hill missing: ${JSON.stringify(own)}`);
    const distToPlot = (h) => Math.hypot(Math.max(0, Math.abs(h.x - ng.plot.x) - ng.plot.w / 2), Math.max(0, Math.abs(h.y - ng.plot.y) - ng.plot.h / 2)) - h.r;
    const ownDist = distToPlot(own);
    const closerBorrowed = ng.hills.filter((h) => !h.ownWork && distToPlot(h) < ownDist - 1);
    must(closerBorrowed.length === 0, `Borrowed hill stood closer to note block than own work (${ownDist.toFixed(1)}): ${JSON.stringify(closerBorrowed.map((h) => [h.name, distToPlot(h)]))}`);
  });

  await runner.check('Murmuration and Planet render disambiguated folder regions cleanly without errors', async () => {
    for (const [label, slug] of [['Murmuration', 'murmuration'], ['Planet', 'planet']]) {
      await openGraph(label, slug);
      await waitForCondition(
        async () =>
          page.evaluate(() => {
            const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
            return !!w?.graph?.written;
          }),
        `${slug} settled`,
        20000,
      );
      await page.waitForTimeout(300);
      if (slug === 'murmuration') {
        const drawn = await page.evaluate(() => {
          const w = document.querySelector('#graph-host iframe:not([hidden])').contentWindow;
          return w.graph.written().folders || [];
        });
        for (const want of ['Research Papers · Drafts', 'Travel Journals · Drafts', 'Personal Essays · Drafts', 'Harbours']) {
          must(drawn.includes(want), `Murmuration dropped folder label ${want}; drawn=${JSON.stringify(drawn)}`);
        }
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
