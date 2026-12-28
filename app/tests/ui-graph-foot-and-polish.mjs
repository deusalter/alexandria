#!/usr/bin/env node
// UI test: small archive name polish across all five graphs at 1280x800 and 1920x1080 —
// Pixelfield keeps single-word folder headings unbroken, Uranographia names the pole own work clear of the Milky Way,
// Planet massif titles have strong contrast or halo over bright peaks, and no name in any graph lies under the foot bar.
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

  // Synthetic small archive: 1 long opened book, 1 two-chapter manuscript, and 8 folders of notes.
  const chapters = Array.from({ length: 48 }, (_, c) => ({
    title: `Chapter ${c + 1}. Northern Watch`,
    body: [`Passage ${c + 1} on tides, soundings, lantern signals, and coastal bearings.`],
  }));
  const imp = await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Voyage', author: 'A. Pilot', year: '1856', chapters }),
    'northern-voyage.epub',
  );
  const workId = imp?.work?.id;
  must(workId, 'failed to import book');
  await send('PUT', '/api/state', { key: `last.${workId}`, value: `${workId}-ch1` });

  const ms = await send('POST', '/api/manuscripts', { title: 'The Salt Assize', kind: 'novel' });
  const msId = ms?.manuscript?.id;
  must(msId, 'failed to create manuscript');
  await send('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/chapters/1`, { title: 'Low Water', body: 'The quay lay quiet beneath fog.' });
  await send('PUT', `/api/manuscripts/${encodeURIComponent(msId)}/chapters/2`, { title: 'The Breakwater', body: 'Lanterns rose along the harbour wall.' });

  const folders = [
    ['Reading', 34],
    ['Craft', 32],
    ['Coast', 30],
    ['Weather', 28],
    ['Characters', 26],
    ['Harbours', 26],
    ['Charts', 22],
    ['Misc', 18],
  ];
  for (const [folder, count] of folders) {
    const dir = path.join(srv.archiveDir, 'memory', 'notes', folder);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= count; i++) {
      const title = `${folder} Note ${i}`;
      fs.writeFileSync(path.join(dir, `${title}.md`), `# ${title}\n\nBrief study note in ${folder}.\n`, 'utf8');
    }
  }

  browser = await launchBrowser();
  for (const [width, height] of [
    [1280, 800],
    [1920, 1080],
  ]) {
    const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(PATIENCE);
    page.on('pageerror', (e) => errors.push(`${width}x${height}: ${e.message}`));

    const openGraph = async (label, slug) => {
      if (!(await page.locator('.gfoot-which').count())) {
        await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=proof&light=night#graph`);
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
            const w = f?.contentWindow;
            return host?.dataset.state === 'ready' && !!f && f.src.includes(`/${s}/`) && !!w?.graph?.resting?.();
          }, slug),
        `${slug} iframe settled`,
        25000,
      );
      await page.waitForTimeout(150);
    };

    const footRectInFrame = () =>
      page.evaluate(() => {
        const foot = document.querySelector('.gfoot')?.getBoundingClientRect();
        const frame = document.querySelector('#graph-host iframe:not([hidden])')?.getBoundingClientRect();
        if (!foot || !frame) return null;
        return [foot.left - frame.left, foot.top - frame.top, foot.right - frame.left, foot.bottom - frame.top];
      });

    const hits = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

    await runner.check(`Pixelfield keeps single-word folder headings unbroken and clears foot bar (${width}x${height})`, async () => {
      await openGraph('Pixelfield', 'pixelfield');
      const foot = await footRectInFrame();
      must(foot, 'missing foot bar');
      const info = await page.evaluate(() => {
        const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
        const wr = w?.graph?.written?.() || {};
        return {
          folders: wr.folders || [],
          others: wr.others || [],
          names: wr.names || [],
          titles: w?.__pf?.titles?.() || [],
        };
      });
      must(info.folders.length >= 6, `expected folder headings, got ${JSON.stringify(info.folders)}`);
      const broken = info.folders.filter((f) => f.includes('\n'));
      must(!broken.length, `single-word folder headings wrapped across lines: ${JSON.stringify(broken)}`);
      const under = [
        ...info.others.filter((b) => Array.isArray(b) && b.length >= 4 && hits(b, foot)).map((b) => `folder:${b.join(',')}`),
        ...info.names.filter((n) => n.box && hits(n.box, foot)).map((n) => `note:${n.name}`),
        ...info.titles.filter((t) => t.box && hits(t.box, foot)).map((t) => `title:${t.name}`),
      ];
      must(!under.length, `Pixelfield names under foot bar ${JSON.stringify(foot)}: ${under.join('; ')}`);
    });

    await runner.check(`Uranographia names the pole own work clearly and clears foot bar (${width}x${height})`, async () => {
      await openGraph('Uranographia', 'celestial');
      const foot = await footRectInFrame();
      must(foot, 'missing foot bar');
      const info = await page.evaluate(() => {
        const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
        const a = w?.__atlas;
        const wr = w?.graph?.written?.() || {};
        const named = a?.named?.() || { books: [], folders: [] };
        return {
          plan: a?.names?.() || '',
          books: named.books || [],
          folders: named.folders || [],
          writtenNames: wr.names || [],
        };
      });
      must(info.plan.includes('The Salt Assize:') && !info.plan.includes('The Salt Assize:skip'), `pole title missing or skipped: ${info.plan}`);
      must(info.books.length >= 8, `expected constellation title glyph boxes, got ${info.books.length}`);
      const under = [
        ...info.books.filter((b) => hits(b, foot)).map((b) => `book:${b.map(Math.round).join(',')}`),
        ...info.folders.flatMap((f) => (f.boxes || []).filter((b) => hits(b, foot)).map(() => `folder:${f.name}`)),
        ...info.writtenNames.filter((n) => n.box && hits(n.box, foot)).map((n) => `note:${n.name}`),
      ];
      must(!under.length, `Uranographia names under foot bar ${JSON.stringify(foot)}: ${under.join('; ')}`);
    });

    await runner.check(`Planet massif titles are legible and all names clear foot bar (${width}x${height})`, async () => {
      await openGraph('Planet', 'planet');
      const foot = await footRectInFrame();
      must(foot, 'missing foot bar');
      const info = await page.evaluate(() => {
        const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
        const p = w?.__planet;
        const wr = w?.graph?.written?.() || {};
        const labels = [...(p?.L?.shown?.values?.() || [])]
          .filter((r) => +(r.op ?? 1) > 0.5)
          .map((r) => {
            const b = r.el.getBoundingClientRect();
            return {
              name: r.el.textContent.trim(),
              kind: r.item?.kind,
              ratio: r.ratio ?? null,
              halo: r.el.classList.contains('halo'),
              box: [b.left, b.top, b.right, b.bottom],
            };
          });
        return { labels, ringed: p?.S?.ringed || [], writtenNames: wr.names || [] };
      });
      const massifs = info.labels.filter((l) => l.kind === 'massif');
      must(massifs.length >= 2, `expected both massif titles, got ${JSON.stringify(massifs)}`);
      const faint = massifs.filter((m) => !m.halo && (m.ratio == null || m.ratio < 5.5));
      must(!faint.length, `faint massif titles without halo: ${JSON.stringify(faint)}`);
      const under = [
        ...info.labels.filter((l) => hits(l.box, foot)).map((l) => `${l.kind}:${l.name}`),
        ...info.ringed.filter((b) => hits(b, foot)).map((b) => `ring:${b.map(Math.round).join(',')}`),
        ...info.writtenNames.filter((n) => n.box && hits(n.box, foot)).map((n) => `note:${n.name}`),
      ];
      must(!under.length, `Planet names under foot bar ${JSON.stringify(foot)}: ${under.join('; ')}`);
    });

    await runner.check(`Murmuration keeps all folder and flock names clear of foot bar (${width}x${height})`, async () => {
      await openGraph('Murmuration', 'murmuration');
      const foot = await footRectInFrame();
      must(foot, 'missing foot bar');
      const info = await page.evaluate(() => {
        const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
        const doc = w?.document;
        const wr = w?.graph?.written?.() || {};
        const domLabels = doc
          ? [...doc.querySelectorAll('#captions .cap, #labels .lb')]
              .filter((el) => parseFloat(getComputedStyle(el).opacity || '0') > 0.1)
              .map((el) => {
                const b = el.getBoundingClientRect();
                return { name: el.textContent.trim(), box: [b.left, b.top, b.right, b.bottom] };
              })
          : [];
        return { others: wr.others || [], folders: wr.folders || [], writtenNames: wr.names || [], domLabels };
      });
      must(info.folders.length >= 6, `expected Murmuration folder names, got ${JSON.stringify(info.folders)}`);
      const under = [
        ...info.others.filter((b) => Array.isArray(b) && b.length >= 4 && hits(b, foot)).map((b) => `water:${b.map(Math.round).join(',')}`),
        ...info.domLabels.filter((l) => hits(l.box, foot)).map((l) => `sky:${l.name}`),
        ...info.writtenNames.filter((n) => n.box && hits(n.box, foot)).map((n) => `note:${n.name}`),
      ];
      must(!under.length, `Murmuration names under foot bar ${JSON.stringify(foot)}: ${under.join('; ')}`);
    });

    await runner.check(`Cloisonné keeps all plates and inscriptions clear of foot bar (${width}x${height})`, async () => {
      await openGraph('Cloisonné', 'cloisonne');
      const foot = await footRectInFrame();
      must(foot, 'missing foot bar');
      const info = await page.evaluate(() => {
        const w = document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow;
        const doc = w?.document;
        const els = doc
          ? [...doc.querySelectorAll('.bname, .ins.on')]
              .filter((el) => parseFloat(getComputedStyle(el).opacity || '0') > 0.1 && getComputedStyle(el).visibility !== 'hidden')
              .map((el) => {
                const b = el.getBoundingClientRect();
                return { name: el.textContent.trim(), box: [b.left, b.top, b.right, b.bottom] };
              })
          : [];
        return { els };
      });
      must(info.els.length >= 4, `expected Cloisonné names, got ${info.els.length}`);
      const under = info.els.filter((l) => hits(l.box, foot)).map((l) => `${l.name}:${l.box.map(Math.round).join(',')}`);
      must(!under.length, `Cloisonné names under foot bar ${JSON.stringify(foot)}: ${under.join('; ')}`);
    });

    await ctx.close();
  }

  must(errors.length === 0, `page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
