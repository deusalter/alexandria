#!/usr/bin/env node
// UI test: The Pharos Sunrise, "Make it yours" (real six theme windows, day & night,
// installed-only unticked agents, real discovered sources / ten books fallback, one door),
// first-run auto-launch on empty archive, resume half-way once, Skip for good, and never
// auto-launching on an existing archive.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { authenticateContext, createRunner, launchBrowser, startRealServer, waitInPage } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  [srv, browser] = await Promise.all([startRealServer(), launchBrowser()]);

  await runner.check('Sunrise -> Make it yours: 6 real live windows, night sync, installed-only agents, Open your library always in view at 1280x800', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
    const errors = [];
    page.on('request', r => { if (new URL(r.url()).pathname === '/api/discoveries/activity') errors.push('Unexpected Discoveries activity report'); });
    page.on('pageerror', (e) => errors.push(e.message));

    // Mock /api/agents with 2 installed and 1 not installed; /api/import/found with PR #1358's exact shape
    const jsonOk = (body) => (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/api/agents', jsonOk([
      { id: 'claude', name: 'Claude Code', installed: true },
      { id: 'codex', name: 'Codex', installed: true },
      { id: 'antigravity', name: 'Antigravity', installed: false },
    ]));
    await page.route('**/api/import/found', jsonOk({
      obsidian: [{ kind: 'obsidian', name: 'Field Notes Vault', path: '/tmp/field-notes' }],
      calibre: [], zotero: [], books: [],
    }));

    // Sunrise renders full-bleed canvas cleanly and continues to Make it yours
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant&light=day#pharos?station=4`);
    await page.waitForSelector('.ph-sunrise .ph-sunrise-canvas');
    await page.locator('.ph-sunrise-next').click();

    // Make it yours: real top bar visible, 6 windows, found + signed-in agents taken already, uninstalled with Get it, Open your library in view
    await page.waitForSelector('.ph-setup .ph-win-frame');
    await page.waitForSelector('.ph-setup .ph-ag-toggle');
    await page.waitForSelector('.ph-looks.is-ready', { timeout: 10000 });
    const check1280 = await page.evaluate(() => {
      const headEl = document.getElementById('head');
      const head = getComputedStyle(headEl).display;
      const headRect = headEl.getBoundingClientRect();
      const brand = headEl.querySelector('.brand, #brand, a[href="#library"]');
      const brandW = brand ? brand.getBoundingClientRect().width : 0;
      const bareHead = document.documentElement.dataset.lines === 'bare';
      const wins = [...document.querySelectorAll('.ph-win')];
      const frames = [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || '');
      const agents = [...document.querySelectorAll('.ph-agent')].map((el) => {
        const btn = el.querySelector('.ph-ag-toggle');
        return {
          text: el.textContent.trim(),
          taken: btn ? btn.getAttribute('aria-pressed') === 'true' : null,
        };
      });
      const rest = document.querySelector('.ph-ag-rest');
      const restText = rest ? rest.textContent.trim() : '';
      const restSettings = Boolean(rest?.querySelector('a[href="#settings/agents"]'));
      const externalInstalls = document.querySelectorAll('.ph-agents a[href^="https:"]').length;
      const openBtn = document.querySelector('.ph-open-lib');
      const r = openBtn.getBoundingClientRect();
      const winH = document.querySelector('.ph-win-view').getBoundingClientRect().height;
      const looksBottom = document.querySelector('.ph-looks').getBoundingClientRect().bottom;
      const footTop = document.querySelector('.ph-setup-foot').getBoundingClientRect().top;
      const leaveAll = [...document.querySelectorAll('button')].some((b) => /leave all/i.test(b.textContent || ''));
      const sourceText = document.querySelector('.ph-sources')?.textContent || '';
      const isLeft = document.documentElement.dataset.nav === 'left';
      const moreLook = document.querySelector('.ph-looks-more');
      const guideInPreviews = [...document.querySelectorAll('.ph-win-frame')].some((f) => /The Guide/i.test(f.contentDocument?.querySelector('.shelf')?.textContent || ''));
      return {
        isLeft, head, headH: headRect.height, headW: headRect.width, brandW, bareHead, winCount: wins.length, winH, looksGap: Math.round(footTop - looksBottom), frames, agents, restText, restSettings, externalInstalls, leaveAll, sourceText,
        guideInPreviews,
        moreLookText: moreLook?.textContent?.trim() || '', moreLookHref: moreLook?.getAttribute('href') || '',
        openInView: r.bottom <= window.innerHeight + 1 && r.top >= 0 && r.height >= 28,
        openBottom: Math.round(r.bottom),
      };
    });
    if (check1280.head === 'none' || check1280.bareHead || (check1280.isLeft ? check1280.headW < 200 || check1280.headH < 700 : check1280.headH > 70) || check1280.brandW < 40) {
      throw new Error('Navigation bar collapsed after Sunrise -> Make it yours: ' + JSON.stringify(check1280));
    }
    if (check1280.winCount !== 6 || !check1280.frames.every((u) => u.includes('preview=1') && u.includes('nav=top')) || check1280.moreLookText !== 'More' || check1280.moreLookHref !== '#settings/look') {
      throw new Error('Expected 6 live preview windows and More link to Settings Look: ' + JSON.stringify(check1280));
    }
    if (check1280.guideInPreviews) throw new Error('The Guide must not stand inside Make it yours theme preview windows');
    if (
      check1280.agents.length !== 2 ||
      check1280.agents[0].taken !== true ||
      check1280.agents[1].taken !== true ||
      check1280.externalInstalls !== 0 ||
      !check1280.restSettings ||
      !/Antigravity/i.test(check1280.restText)
    ) {
      throw new Error('Who may help must show only installed agents plus one quiet line to Settings for missing ones: ' + JSON.stringify(check1280));
    }
    if (!check1280.openInView || check1280.openBottom < 720 || check1280.looksGap > 100) {
      throw new Error('1280x800 Make it yours must keep Open your library at the foot without a wide empty band below the look windows: ' + JSON.stringify({ openInView: check1280.openInView, openBottom: check1280.openBottom, looksGap: check1280.looksGap }));
    }
    if (check1280.leaveAll) throw new Error('Leave all as they are must not appear beside Open your library');
    if (!check1280.sourceText.includes('Field Notes Vault')) throw new Error('Found vault missing: ' + check1280.sourceText);
    if (!check1280.sourceText.includes('Begin with ten books')) throw new Error('Begin with ten books must remain offered alongside found sources: ' + check1280.sourceText);

    // Across wide, short, and compact desktop sizes (with 2 agents + 1 found folder), nothing scrolls, no look row is cut, and Open your library stays in view
    for (const [w, h] of [[1024, 640], [1280, 721], [1366, 768], [1440, 780], [1536, 816], [1600, 768], [1920, 860], [1920, 960], [1920, 1032]]) {
      await page.setViewportSize({ width: w, height: h });
      const fit = await page.evaluate(() => {
        const pageEl = document.querySelector('.page.pharos.is-setup');
        const foot = document.querySelector('.ph-setup-foot').getBoundingClientRect();
        const open = document.querySelector('.ph-open-lib').getBoundingClientRect();
        const wins = [...document.querySelectorAll('.ph-win')].map((el) => {
          const r = el.getBoundingClientRect();
          const v = el.querySelector('.ph-win-view').getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), viewH: Math.round(v.height) };
        });
        const edge = document.getElementById('rail-edge');
        const edgeR = edge && getComputedStyle(edge).display !== 'none' ? edge.getBoundingClientRect() : null;
        const firstBand = document.querySelector('.ph-band')?.getBoundingClientRect();
        return {
          vw: window.innerWidth, vh: window.innerHeight,
          scrollOverflow: pageEl.scrollHeight - pageEl.clientHeight,
          openBottom: Math.round(open.bottom), openInView: open.bottom <= window.innerHeight + 1 && open.top >= 0,
          allWinsClear: wins.every((x) => x.viewH >= 64 && x.bottom <= foot.top + 1 && x.bottom <= window.innerHeight + 1),
          edgeClearOfRule: !edgeR || document.documentElement.dataset.railFolded !== 'true' || !firstBand || firstBand.left >= edgeR.right - 1,
          minViewH: Math.min(...wins.map((x) => x.viewH)),
        };
      });
      if (!fit.openInView || fit.scrollOverflow > 1 || !fit.allWinsClear || !fit.edgeClearOfRule) {
        throw new Error(`Make it yours layout failed at ${w}x${h}: ` + JSON.stringify(fit));
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // Leaving all agents clears lastAgent.
    await page.locator('.ph-ag-toggle').nth(0).click();
    await page.locator('.ph-ag-toggle').nth(1).click();
    if (await page.evaluate(() => window.AX?.store?.get('lastAgent', null)) !== null) {
      throw new Error('Leaving all agents left lastAgent set');
    }

    // At 1920x1080 windows expand to fill the screen while keeping Open your library in view with breathing room below
    await page.setViewportSize({ width: 1920, height: 1080 });
    const check1920 = await page.evaluate(() => {
      const r = document.querySelector('.ph-open-lib').getBoundingClientRect();
      return { winH: document.querySelector('.ph-win-view').getBoundingClientRect().height, openInView: r.bottom <= window.innerHeight + 1, bottomAir: window.innerHeight - r.bottom };
    });
    if (!(check1920.winH > check1280.winH + 35 && check1920.openInView && check1920.bottomAir >= 24)) {
      throw new Error('1920x1080 look windows or bottom air off: ' + JSON.stringify({ check1280: check1280.winH, check1920 }));
    }

    // Clicking a look changes the whole page theme immediately without remounting setup; arrow keys move through radiogroup
    await page.locator('.ph-win[data-theme-id="legenda"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'legenda');
    if (!(await page.locator('.ph-setup').isVisible())) throw new Error('Theme click tore down Make it yours');
    await page.locator('.ph-win[data-theme-id="legenda"]').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'legenda');

    // Switching to night turns BOTH the page and ALL six preview windows to night, with strong button contrast in Legenda night
    await page.evaluate(() => window.AX.setLight('night'));
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    const nightCheck = await page.evaluate(() => {
      const srcs = [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || '');
      const rgb = (s) => (s.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map(Number);
      const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const wcagLum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const ratio = (a, b) => { const la = wcagLum(a), lb = wcagLum(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
      const btn = getComputedStyle(document.querySelector('.ph-open-lib'));
      const btnBg = rgb(btn.backgroundColor), btnFg = rgb(btn.color);
      const pageBg = rgb(getComputedStyle(document.querySelector('.page.pharos.is-setup')).backgroundColor);
      const dist = Math.hypot(btnBg[0] - pageBg[0], btnBg[1] - pageBg[1], btnBg[2] - pageBg[2]);
      return { srcs, textContrast: +ratio(btnFg, btnBg).toFixed(2), bgContrast: +ratio(btnBg, pageBg).toFixed(2), dist: +dist.toFixed(1), btnBg, btnFg, pageBg };
    });
    if (!nightCheck.srcs.every((u) => u.includes('light=night'))) {
      throw new Error('At night all six windows must switch to night: ' + JSON.stringify(nightCheck.srcs));
    }
    if (nightCheck.textContrast < 4.5 || (nightCheck.bgContrast < 3 && nightCheck.dist < 120)) {
      throw new Error('Open your library has weak contrast in Legenda night: ' + JSON.stringify(nightCheck));
    }

    // Bring in on Obsidian opens Move in directly into its folder scan without prematurely ticking off pharos.done; Back returns to Make it yours
    let dryRunPath = null;
    await page.route('**/api/notes/import/obsidian/dry-run', async (r) => {
      try { dryRunPath = JSON.parse(r.request().postData() || '{}').vaultPath || null; } catch {}
      await r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ vaultPath: '/tmp/field-notes', vaultName: 'Field Notes Vault', totalNotes: 12, totalAttachments: 0, folders: [{ path: 'Journal', notes: 12, attachments: 0, suggestedAction: 'notes' }] }),
      });
    });
    await page.locator('.ph-source-row', { hasText: 'Field Notes Vault' }).locator('.ph-bring').click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/movein'));
    await page.waitForSelector('.mv-table, .mv-nb, .mv-go', { timeout: 8000 }).catch(() => {});
    const savedPath = await page.evaluate(() => ({ path: window.AX?.store?.get('movein.path', ''), done: window.AX?.store?.get('pharos.done', false) }));
    if (savedPath.path !== '/tmp/field-notes' || dryRunPath !== '/tmp/field-notes') throw new Error('Bring in did not scan vault directly: ' + JSON.stringify({ savedPath, dryRunPath }));
    if (savedPath.done) throw new Error('Clicking Bring in on Obsidian must not tick off pharos.done before import');
    await page.goBack();
    await page.waitForSelector('.ph-setup .ph-win-frame');
    // The former Discoveries shortcut belongs to Graph, also from setup.
    await page.goto(srv.baseUrl + '/ui/index.html?nohint#pharos?station=5');
    await page.waitForSelector('.ph-setup .ph-open-lib');
    await page.locator('.ph-open-lib').focus();
    await page.keyboard.press('5');
    await page.waitForSelector('.page.graph');
    if (errors.length) throw new Error('Page errors: ' + errors.join(' | '));
    await ctx.close();
  });

  await runner.check('Make it yours: Show N more, duplicate names, nested-vault boundary, stop/fail leaves incomplete, and real Zotero sqlite references', async () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-pharos-home-'));
    const docsDir = path.join(fakeHome, 'Documents'), nestedBooks = path.join(docsDir, 'Books'), vaultDir = path.join(docsDir, 'PrivateVault'), zoteroDir = path.join(fakeHome, 'Zotero'), outsideDir = path.join(fakeHome, 'PrivateOutside');
    for (const d of [nestedBooks, vaultDir, zoteroDir, outsideDir]) fs.mkdirSync(d, { recursive: true });
    for (const p of [path.join(docsDir, 'direct.pdf'), path.join(nestedBooks, 'nested.pdf'), path.join(outsideDir, 'secret.pdf')]) fs.writeFileSync(p, '%PDF-1.4\n%%EOF\n');
    fs.writeFileSync(path.join(vaultDir, 'secret.md'), '# Private vault note\nMust never be queued.\n');
    const obsCfg = path.join(fakeHome, 'obsidian.json');
    fs.writeFileSync(obsCfg, JSON.stringify({ vaults: { v1: { path: vaultDir, open: true, ts: 100 } } }));
    const zdb = new DatabaseSync(path.join(zoteroDir, 'zotero.sqlite'));
    zdb.exec("CREATE TABLE itemTypes(itemTypeID INTEGER PRIMARY KEY,typeName TEXT);CREATE TABLE items(itemID INTEGER PRIMARY KEY,itemTypeID INTEGER,key TEXT);CREATE TABLE deleteditems(itemID INTEGER PRIMARY KEY);CREATE TABLE fields(fieldID INTEGER PRIMARY KEY,fieldName TEXT);CREATE TABLE itemDataValues(valueID INTEGER PRIMARY KEY,value TEXT);CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);CREATE TABLE creatorTypes(creatorTypeID INTEGER PRIMARY KEY,creatorType TEXT);CREATE TABLE creators(creatorID INTEGER PRIMARY KEY,firstName TEXT,lastName TEXT,fieldMode INTEGER);CREATE TABLE itemCreators(itemID INTEGER,creatorID INTEGER,creatorTypeID INTEGER,orderIndex INTEGER);CREATE TABLE itemAttachments(itemID INTEGER PRIMARY KEY,parentItemID INTEGER,path TEXT,contentType TEXT);INSERT INTO itemTypes VALUES(1,'journalArticle'),(2,'attachment');INSERT INTO items VALUES(1,1,'PHAROS01'),(2,2,'SYM00001'),(3,2,'TRASH001');INSERT INTO deletedItems VALUES(3);INSERT INTO fields VALUES(1,'title'),(2,'date'),(3,'url');INSERT INTO itemDataValues VALUES(1,'The Alexandrian Pharos'),(2,'2024'),(3,'https://example.org/pharos');INSERT INTO itemData VALUES(1,1,1),(1,2,2),(1,3,3);INSERT INTO creatorTypes VALUES(1,'author');INSERT INTO creators VALUES(1,'Eratosthenes','of Cyrene',0);INSERT INTO itemCreators VALUES(1,1,1,0);INSERT INTO itemAttachments VALUES(2,1,'storage:escape.pdf','application/pdf'),(3,1,'storage:trashed.pdf','application/pdf');");
    zdb.close();
    const zotPrivate = path.join(zoteroDir, 'private-sibling'), zotSymDir = path.join(zoteroDir, 'storage', 'SYM00001'), zotTrashDir = path.join(zoteroDir, 'storage', 'TRASH001');
    for (const d of [zotPrivate, zotSymDir, zotTrashDir]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(zotPrivate, 'secret-sibling.pdf'), '%PDF-1.4\n%%EOF\n');
    fs.writeFileSync(path.join(zotTrashDir, 'trashed.pdf'), '%PDF-1.4\n%%EOF\n');
    try { fs.symlinkSync(path.join(zotPrivate, 'secret-sibling.pdf'), path.join(zotSymDir, 'escape.pdf')); } catch {}
    const env = { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, ALEXANDRIA_FIND_HOME: fakeHome, ALEXANDRIA_OBSIDIAN_CONFIG: obsCfg, ALEXANDRIA_ZOTERO_PROFILE_DIR: path.join(fakeHome, 'no-zot'), ALEXANDRIA_CALIBRE_CONFIG: path.join(fakeHome, 'no-cal.json') };
    const foundSrv = await startRealServer({ env });
    try {
      const postBring = (body) => fetch(`${foundSrv.baseUrl}/api/import/found/bring`, { method: 'POST', headers: { ...foundSrv.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if ((await postBring({ kind: 'books', path: outsideDir })).status !== 403) throw new Error('Expected 403 for undiscovered folder');
      const docRes = await postBring({ kind: 'books', path: docsDir });
      if (docRes.status !== 202) throw new Error('Expected 202 for Documents bring-in, got ' + docRes.status);
      const queuedNames = ((await docRes.json()).items || []).map((x) => x.filename);
      if (JSON.stringify(queuedNames) !== JSON.stringify(['direct.pdf'])) throw new Error('Documents bring-in leaked nested files: ' + JSON.stringify(queuedNames));

      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, foundSrv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      const extraVaults = Array.from({ length: 19 }, (_, i) => ({ kind: 'obsidian', name: `Vault ${i + 1}`, path: `/tmp/v-${i + 1}` }));
      await page.route('**/api/import/found', (r) => r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          obsidian: [{ kind: 'obsidian', name: 'Research', path: '/tmp/A/Notes/Research' }, { kind: 'obsidian', name: 'Research', path: '/tmp/B/Notes/Research' }, ...extraVaults],
          calibre: [], zotero: [{ kind: 'zotero', name: 'Zotero', path: zoteroDir }],
          books: [{ kind: 'books', name: 'Books', path: nestedBooks }, { kind: 'books', name: 'Books', path: path.join(fakeHome, 'Downloads', 'Books') }],
        }),
      }));
      await page.goto(`${foundSrv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#pharos?station=5`);
      await page.waitForSelector('.ph-more-sources');
      if (await page.locator('.ph-sources-list .ph-bring').count() !== 3) throw new Error('Expected 3 visible discovered sources before expanding');
      if (await page.locator('.ph-ten-row .ph-bring').count() !== 1) throw new Error('Expected Begin with ten books alongside discovered sources');
      await page.locator('.ph-more-sources').click();
      if (await page.locator('.ph-sources-list .ph-bring').count() !== 24) throw new Error('Expected all 24 discovered sources after Show more');
      if (await page.locator('.ph-ten-row .ph-bring').count() !== 1) throw new Error('Expected Begin with ten books to stay visible after Show more');
      const dupText = await page.locator('.ph-sources').textContent();
      if (!dupText.includes('A / Notes / Research') || !dupText.includes('B / Notes / Research') || !dupText.includes('Documents / Books')) {
        throw new Error('Duplicate source names not disambiguated with ancestors: ' + dupText);
      }
      // Expanded 24-source list scrolls cleanly so the 24th Bring in, Show fewer, and Open your library are all reachable at 1280x800
      const reach = await page.evaluate(() => {
        const list = document.querySelector('.ph-sources-list');
        list.scrollTop = list.scrollHeight;
        const lastBtn = [...document.querySelectorAll('.ph-sources-list .ph-bring')].at(-1).getBoundingClientRect();
        const listR = list.getBoundingClientRect();
        const collapseR = document.querySelector('.ph-more-sources').getBoundingClientRect();
        const openR = document.querySelector('.ph-open-lib').getBoundingClientRect();
        return {
          scrollable: list.scrollHeight > list.clientHeight,
          lastVisible: lastBtn.top >= listR.top - 1 && lastBtn.bottom <= listR.bottom + 1 && lastBtn.bottom <= window.innerHeight + 1,
          collapseVisible: collapseR.bottom <= window.innerHeight + 1,
          openVisible: openR.bottom <= window.innerHeight + 1,
        };
      });
      if (!reach.scrollable || !reach.lastVisible || !reach.collapseVisible || !reach.openVisible) {
        throw new Error('Expanded 24-source list is not cleanly scrollable/reachable at 1280x800: ' + JSON.stringify(reach));
      }

      // Stopping/failing queued Books bring-in before any book succeeds must NOT mark pharos.done
      await page.locator('.ph-source-row', { hasText: 'Documents / Books' }).locator('.ph-bring').click();
      await page.waitForSelector('.page.library', { timeout: 10000 });
      await waitInPage(page, async () => {
        const data = await (await fetch('/api/import')).json();
        const active = (data.items || []).filter((x) => x.state === 'waiting' || x.state === 'reading');
        for (const it of active) await fetch(`/api/import/${it.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"cancel"}' });
        return active.length === 0;
      }, null, 'the books still wait to be brought in');
      if (await page.evaluate(() => window.AX?.store?.get('pharos.done', false))) throw new Error('Stopped/failed bring-in must not mark pharos.done');

      // Real native Zotero sqlite library -> unattached reference arrives in Scholar & marks done
      await page.goto(`${foundSrv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#pharos?station=5`);
      await page.waitForSelector('.ph-more-sources');
      await page.locator('.ph-more-sources').click();
      const zotBtn = page.locator('.ph-source-row', { hasText: 'Zotero' }).locator('.ph-bring');
      await zotBtn.scrollIntoViewIfNeeded();
      const [zotResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/import/found/bring') && r.request().method() === 'POST', { timeout: 10000 }),
        zotBtn.click(),
      ]);
      if (!zotResp.ok()) throw new Error(`Zotero bring-in HTTP ${zotResp.status()}: ${await zotResp.text()}`);
      const zotBody = await zotResp.json();
      if (zotBody.total !== 0) throw new Error('Escaping symlink and trashed PDF must not be queued: ' + JSON.stringify(zotBody));
      await page.waitForFunction(() => location.hash.startsWith('#sources'), null, { timeout: 10000 });
      const sourcesJson = await (await fetch(`${foundSrv.baseUrl}/api/scholar/sources`, { headers: foundSrv.headers })).json();
      const pharosSrc = (sourcesJson.sources || []).find((s) => s.title === 'The Alexandrian Pharos');
      if (!pharosSrc || pharosSrc.type !== 'article-journal' || pharosSrc.URL !== 'https://example.org/pharos') {
        throw new Error('Zotero sqlite journalArticle/url mismatch: ' + JSON.stringify(pharosSrc));
      }
      if (pharosSrc['x-alexandria']?.attachments?.length) {
        throw new Error('Escaping symlink attachment must not be copied into Scholar: ' + JSON.stringify(pharosSrc));
      }
      if (!(await page.evaluate(() => window.AX?.store?.get('pharos.done', false)))) throw new Error('Zotero reference import should mark pharos.done');
      await ctx.close();

      // Escaping zotero.sqlite symlink, missing deletedItems table, and non-SQLite database must all fail closed (400) with zero writes or queues
      const countState = async () => ({
        q: ((await (await fetch(`${foundSrv.baseUrl}/api/import`, { headers: foundSrv.headers })).json()).items || []).length,
        s: ((await (await fetch(`${foundSrv.baseUrl}/api/scholar/sources`, { headers: foundSrv.headers })).json()).sources || []).length,
      });
      const zotDbPath = path.join(zoteroDir, 'zotero.sqlite'), movedDb = path.join(outsideDir, 'moved-zotero.sqlite');
      fs.renameSync(zotDbPath, movedDb);
      const beforeFail = await countState();
      try {
        fs.symlinkSync(movedDb, zotDbPath);
        if ((await postBring({ kind: 'zotero', path: zoteroDir })).status !== 400) throw new Error('Expected 400 when zotero.sqlite escapes data dir');
        fs.unlinkSync(zotDbPath);
      } catch (err) { if (err?.code !== 'EPERM') throw err; }
      const noDelDb = new DatabaseSync(zotDbPath);
      noDelDb.exec("CREATE TABLE itemTypes(itemTypeID INTEGER PRIMARY KEY,typeName TEXT);CREATE TABLE items(itemID INTEGER PRIMARY KEY,itemTypeID INTEGER,key TEXT);CREATE TABLE fields(fieldID INTEGER PRIMARY KEY,fieldName TEXT);CREATE TABLE itemDataValues(valueID INTEGER PRIMARY KEY,value TEXT);CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);CREATE TABLE itemAttachments(itemID INTEGER PRIMARY KEY,parentItemID INTEGER,path TEXT,contentType TEXT);INSERT INTO itemTypes VALUES(1,'book'),(2,'attachment');INSERT INTO items VALUES(1,1,'NODEL001'),(3,2,'TRASH001');INSERT INTO fields VALUES(1,'title');INSERT INTO itemDataValues VALUES(1,'Must Not Import');INSERT INTO itemData VALUES(1,1,1);INSERT INTO itemAttachments VALUES(3,1,'storage:trashed.pdf','application/pdf');");
      noDelDb.close();
      if ((await postBring({ kind: 'zotero', path: zoteroDir })).status !== 400) throw new Error('Expected 400 when deletedItems table is absent');
      fs.writeFileSync(zotDbPath, 'not a sqlite file\n');
      if ((await postBring({ kind: 'zotero', path: zoteroDir })).status !== 400) throw new Error('Expected 400 for non-SQLite zotero.sqlite');
      const afterFail = await countState();
      if (afterFail.q !== beforeFail.q || afterFail.s !== beforeFail.s) throw new Error('Failed zotero.sqlite bring-in mutated queue or Scholar: ' + JSON.stringify({ beforeFail, afterFail }));

      // Native Zotero directory with 7 distinct references + 64 KiB PDFs (448 KiB total): hits 413 under a 200 KiB cap, succeeds with default unbounded local import
      const batchZot = path.join(fakeHome, 'ZoteroBatch');
      fs.mkdirSync(batchZot, { recursive: true });
      const bdb = new DatabaseSync(path.join(batchZot, 'zotero.sqlite'));
      bdb.exec("CREATE TABLE itemTypes(itemTypeID INTEGER PRIMARY KEY,typeName TEXT);CREATE TABLE items(itemID INTEGER PRIMARY KEY,itemTypeID INTEGER,key TEXT);CREATE TABLE deletedItems(itemID INTEGER PRIMARY KEY);CREATE TABLE fields(fieldID INTEGER PRIMARY KEY,fieldName TEXT);CREATE TABLE itemDataValues(valueID INTEGER PRIMARY KEY,value TEXT);CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);CREATE TABLE itemAttachments(itemID INTEGER PRIMARY KEY,parentItemID INTEGER,path TEXT,contentType TEXT);INSERT INTO itemTypes VALUES(1,'book'),(2,'attachment');INSERT INTO fields VALUES(1,'title');");
      for (let i = 1; i <= 7; i++) {
        const key = `LIVE000${i}`, attId = 100 + i, dir = path.join(batchZot, 'storage', key);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `paper-${i}.pdf`), Buffer.alloc(64 * 1024, 0x25));
        bdb.exec(`INSERT INTO items VALUES(${i},1,'REF0000${i}'),(${attId},2,'${key}');INSERT INTO itemDataValues VALUES(${i},'Volume ${i}');INSERT INTO itemData VALUES(${i},1,${i});INSERT INTO itemAttachments VALUES(${attId},${i},'storage:paper-${i}.pdf','application/pdf');`);
      }
      bdb.close();
      const { importZoteroDataDirectory } = await import('../server/scholar/zotero.mjs');
      const cappedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-zot-cap-'));
      let cappedErr = null;
      try { await importZoteroDataDirectory(cappedDir, batchZot, { maxTotalBytes: 200 * 1024 }); } catch (e) { cappedErr = e; }
      fs.rmSync(cappedDir, { recursive: true, force: true });
      if (cappedErr?.statusCode !== 413) throw new Error('Expected 413 when bounded below total attachment bytes, got: ' + cappedErr);
      const batchRes = await importZoteroDataDirectory(foundSrv.archiveDir, batchZot);
      if (batchRes.imported.length !== 7 || batchRes.liveStorageFiles.length !== 7) {
        throw new Error('Expected all 7 Zotero references and live stored files: ' + JSON.stringify({ imported: batchRes.imported.length, live: batchRes.liveStorageFiles.length }));
      }
    } finally {
      await foundSrv.stop(true).catch(() => {});
      fs.rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  await runner.check('Desktop URL (?nohint) auto-opens Pharos, resumes once, Escape/Skip never return, existing daybook/notes/errors never auto-open', async () => {
    let emptySrv = await startRealServer();
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await authenticateContext(ctx, emptySrv);
      const page = await ctx.newPage();
      page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
      const desktopUrl = `${emptySrv.baseUrl}/ui/index.html?nohint`;
      const resetFlags = () => page.evaluate(async () => {
        for (const [k, v] of [['pharos.at', null], ['pharos.resumed', false], ['pharos.done', false], ['pharos.skipped', false]]) window.AX.store.set(k, v);
        await window.AX.store.settled();
      });

      // Brand-new empty archive with desktop launch URL (?nohint) -> auto-opens #pharos
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.pharos .ph-canvas');

      // Advance to Station 2, reload desktop URL -> resumes at Station 2 ONCE, second reload opens Library
      await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
      await page.waitForSelector('.ph-s1 .ph-spread .ph-sent');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 6000 });
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.ph-s2 .ph-sky .ph-stone.is-lit', { timeout: 8000 });
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Escape on Station 5 ("Make it yours") marks skipped (and verifies "Bring them in" label when empty)
      await resetFlags();
      await page.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
      await page.waitForSelector('.ph-setup .ph-bring');
      const fallbackBtn = (await page.locator('.ph-setup .ph-bring').first().textContent()).trim();
      if (fallbackBtn !== 'Bring them in') throw new Error('Expected Bring them in fallback label, got: ' + fallbackBtn);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.page.library', { timeout: 8000 });
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Leave button on arrival -> never returns automatically
      await resetFlags();
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.pharos .ph-leave');
      await page.locator('.ph-leave').click();
      await page.waitForSelector('.page.library');
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Failed /api/notes/list?limit=1&sync=1 (unknown emptiness) -> never auto-opens Pharos
      await resetFlags();
      let sawSync = false;
      await page.route('**/api/notes/list?limit=1&sync=1', (r) => { sawSync = true; return r.fulfill({ status: 500, body: '{}' }); });
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });
      if (!sawSync) throw new Error('pharosFirst did not request /api/notes/list?limit=1&sync=1');
      await page.unroute('**/api/notes/list?limit=1&sync=1');

      // Stale empty index + markdown file copied on disk while server is closed -> never auto-opens Pharos
      await resetFlags();
      const { archiveDir, port } = emptySrv;
      await emptySrv.stop(false);
      fs.mkdirSync(path.join(archiveDir, 'memory', 'notes'), { recursive: true });
      fs.writeFileSync(path.join(archiveDir, 'memory', 'notes', 'copied-offline.md'), '# Offline note\nAdded while closed.\n');
      emptySrv = await startRealServer({ archiveDir, port });
      await authenticateContext(ctx, emptySrv);
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint`);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Existing daybook-only archive (A.memories, even if notes list is empty) never auto-opens Pharos
      await page.route('**/api/notes/list?limit=1&sync=1', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"notes":[]}' }));
      await page.evaluate(async () => {
        const { api } = await import('/ui/js/archive.js');
        await api('POST', '/api/memory', { date: '2026-12-20', title: 'Harbour', body: 'Existing daybook entry.' });
      });
      await resetFlags();
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint`);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      await ctx.close();
    } finally {
      await emptySrv.stop(true).catch(() => {});
    }
  });

  await runner.check('Welcome: Skip steps station by station, top-left arrow steps back, Setup opens in computer dark mode with painted tiles, Bring them in adds ten books in place', async () => {
    const freshSrv = await startRealServer();
    try {
      const darkCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark', reducedMotion: 'reduce' });
      await authenticateContext(darkCtx, freshSrv);
      const dp = await darkCtx.newPage();
      dp.setDefaultTimeout(process.env.CI ? 30000 : 15000);
      await dp.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));

      // Skip advances one station at a time (0 -> 1 -> 2 -> 3 -> 4 -> 5)
      await dp.goto(`${freshSrv.baseUrl}/ui/index.html?nohint`);
      await dp.waitForSelector('.page.pharos .ph-skip');
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-s1 .ph-spread');
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-s2 .ph-sky');
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-s3 .ph-editor');
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await dp.locator('.ph-sunrise-next').click();
      await dp.waitForSelector('.ph-setup .ph-looks.is-ready');

      // Setup opened in computer's dark mode with all 6 tiles painted
      const darkState = await dp.evaluate(() => ({
        light: document.documentElement.dataset.light,
        srcs: [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || ''),
        painted: [...document.querySelectorAll('.ph-win-view')].every((v) => !v.classList.contains('is-painting')),
        tilesWithBooks: [...document.querySelectorAll('.ph-win-frame')].map((f) => {
          const doc = f.contentDocument;
          return doc ? doc.querySelectorAll('.page.library .shelf [role="option"], .page.library .shelf [id^="book-"], .page.library .shelf .ten > *').length : 0;
        }),
      }));
      if (darkState.light !== 'night' || !darkState.srcs.every((u) => u.includes('light=night'))) {
        throw new Error('Setup must open in dark light when computer is dark: ' + JSON.stringify(darkState));
      }
      if (!darkState.painted || darkState.tilesWithBooks.some((n) => n === 0)) {
        throw new Error('Every look tile must paint its books before reveal: ' + JSON.stringify(darkState));
      }

      // Top-left Back arrow steps back one station (5 -> 4 -> 3 -> 2 -> 1)
      await dp.locator('.ph-back-setup').click();
      await dp.waitForSelector('.ph-sunrise .ph-sunrise-canvas');
      await dp.locator('.ph-back').click();
      await dp.waitForSelector('.ph-s3 .ph-editor');
      await dp.locator('.ph-back').click();
      await dp.waitForSelector('.ph-s2 .ph-sky');
      await dp.locator('.ph-back').click();
      await dp.waitForSelector('.ph-s1 .ph-spread');
      if (await dp.locator('.ph-back').isVisible()) throw new Error('Back arrow should hide on Station 1');

      // Return to Setup with a found vault too, and press Bring them in: brings the ten books in place alongside the vault
      await dp.route('**/api/import/found', (r) => r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ obsidian: [{ kind: 'obsidian', name: 'Field Notes Vault', path: '/tmp/field-notes' }], calibre: [], zotero: [], books: [] }),
      }));
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-s2 .ph-sky');
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-s3 .ph-editor');
      await dp.locator('.ph-skip').click();
      await dp.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await dp.locator('.ph-sunrise-next').click();
      await dp.waitForSelector('.ph-setup .ph-ten-row .ph-bring');
      await dp.locator('.ph-ten-row .ph-bring', { hasText: 'Bring them in' }).click();
      await dp.waitForSelector('.ph-ten-done .ph-ten-shown', { timeout: 25000 });
      const tenText = await dp.locator('.ph-ten-shown').textContent();
      const srcWithVault = await dp.locator('.ph-sources').textContent();
      if (!tenText?.includes('Moby-Dick') || !tenText?.includes('Phaedrus')) throw new Error('Ten books not shown after Bring them in: ' + tenText);
      if (!srcWithVault?.includes('Field Notes Vault')) throw new Error('Found vault disappeared after Bring them in: ' + srcWithVault);
      const afterTen = await dp.evaluate(() => ({
        done: window.AX?.store?.get('pharos.done', false),
        hash: location.hash,
        srcs: [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || ''),
      }));
      if (!afterTen.done || !afterTen.hash.startsWith('#pharos') || !afterTen.srcs.every((u) => u.endsWith('#library'))) {
        throw new Error('Bring them in should stay on Setup, mark pharos.done, and update preview shelves to #library: ' + JSON.stringify(afterTen));
      }
      await darkCtx.close();

      // Left-bar navigation mode (?nav=left): stations stay full-bleed with left rail hidden, Setup & Library land cleanly beside the left rail
      const leftCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
      await authenticateContext(leftCtx, freshSrv);
      const lp = await leftCtx.newPage();
      lp.setDefaultTimeout(process.env.CI ? 30000 : 15000);
      await lp.route('**/api/agents', (r) => r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify([
          { id: 'claude', name: 'Claude Code', installed: true, signedIn: true },
          { id: 'codex', name: 'Codex', installed: false, signedIn: false },
        ]),
      }));
      await lp.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));
      await lp.goto(`${freshSrv.baseUrl}/ui/index.html?fresh&nohint&nav=left#pharos?station=1`);
      await lp.waitForSelector('.ph-s1 .ph-spread .ph-sent');
      const leftNight = await lp.evaluate(() => {
        const mr = document.getElementById('main').getBoundingClientRect();
        const head = getComputedStyle(document.getElementById('head')).display;
        return { left: Math.round(mr.left), w: Math.round(mr.width), vw: window.innerWidth, head };
      });
      if (leftNight.left !== 0 || leftNight.w !== leftNight.vw || leftNight.head !== 'none') {
        throw new Error('Left bar leaked into Pharos night station: ' + JSON.stringify(leftNight));
      }
      await lp.goto(`${freshSrv.baseUrl}/ui/index.html?nohint&nav=left#pharos?station=4`);
      await lp.waitForSelector('.ph-sunrise .ph-sunrise-next');
      await lp.locator('.ph-sunrise-next').click();
      await lp.waitForSelector('.ph-setup .ph-ag-toggle');
      const leftSetup = await lp.evaluate(() => {
        const headEl = document.getElementById('head');
        const hr = headEl.getBoundingClientRect();
        const mr = document.getElementById('main').getBoundingClientRect();
        const or = document.querySelector('.ph-open-lib').getBoundingClientRect();
        const br = document.querySelector('.ph-back-setup')?.getBoundingClientRect();
        const dawnOnBar = getComputedStyle(headEl, '::after').backgroundImage || '';
        return {
          headW: Math.round(hr.width),
          mainLeft: Math.round(mr.left),
          openInView: or.bottom <= window.innerHeight + 1,
          backInFoot: Boolean(br && br.top > window.innerHeight * 0.5),
          dawnOnBar: dawnOnBar.includes('radial-gradient'),
        };
      });
      if (leftSetup.headW < 200 || leftSetup.mainLeft < 200 || !leftSetup.openInView || !leftSetup.backInFoot || !leftSetup.dawnOnBar) {
        throw new Error('Left bar Setup landing broken at 1920x1080: ' + JSON.stringify(leftSetup));
      }
      // Leaving Setup via the left bar's Library link commits agent defaults and marks Welcome done
      await lp.locator('#places a[href="#library"]').click();
      await lp.waitForSelector('.page.library', { timeout: 10000 });
      const leftLib = await lp.evaluate(() => ({
        nav: document.documentElement.dataset.nav,
        headW: Math.round(document.getElementById('head').getBoundingClientRect().width),
        inPharos: document.body.classList.contains('in-pharos') || document.body.classList.contains('in-pharos-setup'),
        done: window.AX?.store?.get('pharos.done', false),
        yours: window.AX?.store?.get('agents.yours', null),
      }));
      if (leftLib.nav !== 'left' || leftLib.headW < 200 || leftLib.inPharos || !leftLib.done || JSON.stringify(leftLib.yours) !== '["claude"]') {
        throw new Error('Library arrival via left bar broken: ' + JSON.stringify(leftLib));
      }
      await leftCtx.close();

      // macOS desktop layout at 1440x900 & 1512x945 scale 2, zero agents installed:
      // .ph-back and folded Setup clear traffic lights (x: 20..72, y: 26..38), Option+Q types instead of quoting,
      // Meta+Enter continues, trackpad overscroll is contained, and tooltips show ⌘ (never Ctrl).
      const macCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
      await macCtx.addInitScript(() => {
        Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
        window.alexandriaDesktop = { ...(window.alexandriaDesktop || {}), platform: 'darwin' };
        const mark = () => document.documentElement?.classList.add('desktop-mac');
        mark();
        document.addEventListener('DOMContentLoaded', mark);
      });
      await authenticateContext(macCtx, freshSrv);
      const mp = await macCtx.newPage();
      mp.setDefaultTimeout(process.env.CI ? 30000 : 15000);
      await mp.route('**/api/agents', (r) => r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify([
          { id: 'claude', name: 'Claude Code', installed: false, signedIn: false },
          { id: 'codex', name: 'Codex', installed: false, signedIn: false },
          { id: 'antigravity', name: 'Antigravity', installed: false, signedIn: false },
        ]),
      }));
      await mp.route('**/api/import/found', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"obsidian":[],"calibre":[],"zotero":[],"books":[]}' }));
      await mp.goto(`${freshSrv.baseUrl}/ui/index.html?fresh&nohint&nav=left&theme=proof&light=night#pharos?station=2`);
      await mp.waitForSelector('.ph-s2 .ph-sky');
      const macS2 = await mp.evaluate(() => {
        const b = document.querySelector('.ph-back').getBoundingClientRect();
        const over = getComputedStyle(document.querySelector('.page.pharos')).overscrollBehavior;
        return { left: Math.round(b.left), top: Math.round(b.top), clearOfTL: b.left >= 84 || b.top >= 46, over };
      });
      if (!macS2.clearOfTL || macS2.over !== 'none') {
        throw new Error('Mac Station 2 back arrow hit traffic lights or overscroll not none: ' + JSON.stringify(macS2));
      }
      await mp.goto(`${freshSrv.baseUrl}/ui/index.html?nohint&nav=left&theme=proof&light=night#pharos?station=3`);
      await mp.waitForSelector('.ph-s3 .ph-editor');
      const cdp = await macCtx.newCDPSession(mp);
      await mp.locator('.ph-editor').focus();
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', modifiers: 1, key: 'q', code: 'KeyQ', windowsVirtualKeyCode: 81, text: 'œ', unmodifiedText: 'q' });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', modifiers: 1, key: 'q', code: 'KeyQ', windowsVirtualKeyCode: 81 });
      const optQ = await mp.evaluate(() => ({
        val: document.querySelector('.ph-editor')?.value || '',
        quoted: !document.querySelector('.ph-sheet-quote')?.hidden,
      }));
      if (optQ.val !== 'œ' || optQ.quoted) {
        throw new Error('Mac Option+Q must type into editor and not hijack Quote: ' + JSON.stringify(optQ));
      }
      await mp.keyboard.press('Meta+Enter');
      await mp.waitForSelector('.ph-sunrise .ph-sunrise-next', { timeout: 6000 });
      await mp.locator('.ph-sunrise-next').click();
      await mp.waitForSelector('.ph-setup .ph-ag-rest');
      await mp.setViewportSize({ width: 1512, height: 945 });
      await mp.keyboard.press('Meta+\\'); // fold left bar to verify Make it yours stays clear of traffic lights
      await mp.waitForFunction(() => document.documentElement.dataset.railFolded === 'true');
      const macSetup = await mp.evaluate(() => {
        const h1 = document.querySelector('.ph-setup h1').getBoundingClientRect();
        const open = document.querySelector('.ph-open-lib').getBoundingClientRect();
        const ag = document.querySelector('.ph-agents')?.textContent?.trim() || '';
        const foldTitle = document.getElementById('rail-fold')?.getAttribute('title') || '';
        const searchTitle = document.getElementById('to-search')?.getAttribute('title') || '';
        const ctrlLeaks = [...document.querySelectorAll('[title]')].filter((el) => /\bCtrl\b/i.test(el.getAttribute('title') || '')).length;
        return {
          h1Top: Math.round(h1.top),
          clearOfTL: h1.top >= 44,
          openInView: open.bottom <= window.innerHeight + 1,
          ag, foldTitle, searchTitle, ctrlLeaks,
        };
      });
      if (!macSetup.clearOfTL || !macSetup.openInView || !/No agents installed yet/i.test(macSetup.ag) || !macSetup.foldTitle.includes('⌘') || !macSetup.searchTitle.includes('⌘') || macSetup.ctrlLeaks !== 0) {
        throw new Error('Mac Setup layout, empty agents copy, or ⌘ key labels wrong: ' + JSON.stringify(macSetup));
      }
      await macCtx.close();
    } finally {
      await freshSrv.stop(true).catch(() => {});
    }
  });
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
