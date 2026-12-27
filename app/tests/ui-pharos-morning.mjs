#!/usr/bin/env node
// UI test: The Pharos Sunrise, "Make it yours" (real six theme windows, day & night,
// installed-only unticked agents, real discovered sources / ten books fallback, one door),
// first-run auto-launch on empty archive, resume half-way once, Skip for good, and never
// auto-launching on an existing archive.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { authenticateContext, createRunner, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner();
let srv = null;
let browser = null;

try {
  srv = await startRealServer();
  browser = await launchBrowser();

  await runner.check('Sunrise -> Make it yours: 6 real live windows, night sync, installed-only agents, Open your library always in view at 1280x800', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(process.env.CI ? 25000 : 12000);
    const errors = [];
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

    // Make it yours: real top bar visible (Discoveries hidden), 6 windows, installed agents unticked, Open your library in view
    await page.waitForSelector('.ph-setup .ph-win-frame');
    await page.waitForSelector('.ph-setup .ph-agent input');
    const check1280 = await page.evaluate(() => {
      const head = getComputedStyle(document.getElementById('head')).display;
      const disc = document.querySelector('#places a[href="#discovery"]');
      const discHidden = !disc || getComputedStyle(disc).display === 'none';
      const wins = [...document.querySelectorAll('.ph-win')];
      const frames = [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || '');
      const agents = [...document.querySelectorAll('.ph-agent')].map((el) => ({
        text: el.textContent.trim(),
        checked: el.querySelector('input').checked,
      }));
      const openBtn = document.querySelector('.ph-open-lib');
      const r = openBtn.getBoundingClientRect();
      const winH = document.querySelector('.ph-win-view').getBoundingClientRect().height;
      const leaveAll = [...document.querySelectorAll('button')].some((b) => /leave all/i.test(b.textContent || ''));
      const sourceText = document.querySelector('.ph-sources')?.textContent || '';
      return {
        head, discHidden, winCount: wins.length, winH, frames, agents, leaveAll, sourceText,
        openInView: r.bottom <= window.innerHeight + 1 && r.top >= 0 && r.height >= 28,
      };
    });
    if (check1280.head === 'none') throw new Error('Top bar must return on Make it yours');
    if (!check1280.discHidden) throw new Error('Discoveries link must be hidden on Make it yours');
    if (check1280.winCount !== 6 || !check1280.frames.every((u) => u.includes('preview=1'))) {
      throw new Error('Expected 6 live preview windows: ' + JSON.stringify(check1280));
    }
    if (check1280.agents.length !== 2 || check1280.agents.some((a) => a.checked || /Antigravity/i.test(a.text))) {
      throw new Error('Who may help must list only installed agents, unticked: ' + JSON.stringify(check1280.agents));
    }
    if (!check1280.openInView) throw new Error('Open your library must fit inside 1280x800 without scrolling');
    if (check1280.leaveAll) throw new Error('Leave all as they are must not appear beside Open your library');
    if (!check1280.sourceText.includes('Field Notes Vault')) throw new Error('Found vault missing: ' + check1280.sourceText);

    // Key '5' cannot jump to #discovery from Make it yours; ticking then unticking an agent clears lastAgent
    await page.keyboard.press('5');
    if (await page.evaluate(() => location.hash.startsWith('#discovery'))) throw new Error('Key 5 navigated to #discovery');
    const secondBox = page.locator('.ph-agent input').nth(1);
    await secondBox.check();
    await secondBox.uncheck();
    if (await page.evaluate(() => window.AX?.store?.get('lastAgent', null)) !== null) {
      throw new Error('Unticking the last agent left lastAgent set');
    }

    // At 1920x1080 windows expand to fill the screen while keeping Open your library in view
    await page.setViewportSize({ width: 1920, height: 1080 });
    const check1920 = await page.evaluate(() => {
      const r = document.querySelector('.ph-open-lib').getBoundingClientRect();
      return { winH: document.querySelector('.ph-win-view').getBoundingClientRect().height, openInView: r.bottom <= window.innerHeight + 1 };
    });
    if (!(check1920.winH > check1280.winH + 35 && check1920.openInView)) {
      throw new Error('1920x1080 look windows did not expand cleanly: ' + JSON.stringify({ check1280: check1280.winH, check1920 }));
    }

    // Clicking a look changes the whole page theme immediately without remounting setup
    await page.locator('.ph-win[data-theme-id="tacet"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'tacet');
    if (!(await page.locator('.ph-setup').isVisible())) throw new Error('Theme click tore down Make it yours');

    // Switching to night turns BOTH the page and ALL six preview windows to night
    await page.evaluate(() => window.AX.setLight('night'));
    await page.waitForFunction(() => document.documentElement.dataset.light === 'night');
    const nightSrcs = await page.evaluate(() => [...document.querySelectorAll('.ph-win-frame')].map((f) => f.getAttribute('src') || ''));
    if (!nightSrcs.every((u) => u.includes('light=night'))) {
      throw new Error('At night all six windows must switch to night: ' + JSON.stringify(nightSrcs));
    }

    // Bring in on Obsidian routes to Move in without prematurely ticking off pharos.done; Back returns to Make it yours
    await page.locator('.ph-source-row', { hasText: 'Field Notes Vault' }).locator('.ph-bring').click();
    await page.waitForFunction(() => location.hash.startsWith('#human-memory/movein'));
    const savedPath = await page.evaluate(() => ({ path: window.AX?.store?.get('movein.path', ''), done: window.AX?.store?.get('pharos.done', false) }));
    if (savedPath.path !== '/tmp/field-notes') throw new Error('Bring in did not prefill movein.path: ' + savedPath.path);
    if (savedPath.done) throw new Error('Clicking Bring in on Obsidian must not tick off pharos.done before import');
    await page.goBack();
    await page.waitForSelector('.ph-setup .ph-win-frame');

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
    zdb.exec("CREATE TABLE itemTypes(itemTypeID INTEGER PRIMARY KEY,typeName TEXT);CREATE TABLE items(itemID INTEGER PRIMARY KEY,itemTypeID INTEGER,key TEXT);CREATE TABLE fields(fieldID INTEGER PRIMARY KEY,fieldName TEXT);CREATE TABLE itemDataValues(valueID INTEGER PRIMARY KEY,value TEXT);CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);CREATE TABLE creatorTypes(creatorTypeID INTEGER PRIMARY KEY,creatorType TEXT);CREATE TABLE creators(creatorID INTEGER PRIMARY KEY,firstName TEXT,lastName TEXT,fieldMode INTEGER);CREATE TABLE itemCreators(itemID INTEGER,creatorID INTEGER,creatorTypeID INTEGER,orderIndex INTEGER);INSERT INTO itemTypes VALUES(1,'book');INSERT INTO items VALUES(1,1,'PHAROS01');INSERT INTO fields VALUES(1,'title'),(2,'date');INSERT INTO itemDataValues VALUES(1,'The Alexandrian Pharos'),(2,'2024');INSERT INTO itemData VALUES(1,1,1),(1,2,2);INSERT INTO creatorTypes VALUES(1,'author');INSERT INTO creators VALUES(1,'Eratosthenes','of Cyrene',0);INSERT INTO itemCreators VALUES(1,1,1,0);");
    zdb.close();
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
      await page.route('**/api/import/found', (r) => r.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          obsidian: [{ kind: 'obsidian', name: 'Vault One', path: '/tmp/v1' }], calibre: [{ kind: 'calibre', name: 'Calibre One', path: '/tmp/c1' }],
          zotero: [{ kind: 'zotero', name: 'Zotero', path: zoteroDir }],
          books: [{ kind: 'books', name: 'Books', path: nestedBooks }, { kind: 'books', name: 'Books', path: path.join(fakeHome, 'Downloads', 'Books') }],
        }),
      }));
      await page.goto(`${foundSrv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#pharos?station=5`);
      await page.waitForSelector('.ph-more-sources');
      if (await page.locator('.ph-source-row .ph-bring').count() !== 3) throw new Error('Expected 3 visible sources before expanding');
      await page.locator('.ph-more-sources').click();
      if (await page.locator('.ph-source-row .ph-bring').count() !== 5) throw new Error('Expected all 5 sources after Show more');
      const dupText = await page.locator('.ph-sources').textContent();
      if (!dupText.includes('Documents / Books') || !dupText.includes('Downloads / Books')) throw new Error('Duplicate Books names not disambiguated: ' + dupText);

      // Stopping/failing queued Books bring-in before any book succeeds must NOT mark pharos.done
      await page.locator('.ph-source-row', { hasText: 'Documents / Books' }).locator('.ph-bring').click();
      await page.waitForSelector('.page.library', { timeout: 10000 });
      await page.waitForFunction(async () => {
        const data = await (await fetch('/api/import')).json();
        const active = (data.items || []).filter((x) => x.state === 'waiting' || x.state === 'reading');
        for (const it of active) await fetch(`/api/import/${it.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"cancel"}' });
        return active.length === 0;
      }, null, { timeout: 8000 });
      if (await page.evaluate(() => window.AX?.store?.get('pharos.done', false))) throw new Error('Stopped/failed bring-in must not mark pharos.done');

      // Real native Zotero sqlite library -> unattached reference arrives in Scholar & marks done
      await page.goto(`${foundSrv.baseUrl}/ui/index.html?nohint&theme=mordant&light=day#pharos?station=5`);
      const zotBtn = page.locator('.ph-source-row', { hasText: 'Zotero' }).locator('.ph-bring');
      await zotBtn.waitFor({ state: 'visible', timeout: 10000 });
      const [zotResp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/import/found/bring') && r.request().method() === 'POST', { timeout: 10000 }),
        zotBtn.click(),
      ]);
      if (!zotResp.ok()) throw new Error(`Zotero bring-in HTTP ${zotResp.status()}: ${await zotResp.text()}`);
      await page.waitForFunction(() => location.hash.startsWith('#sources'), null, { timeout: 10000 });
      const sourcesJson = await (await fetch(`${foundSrv.baseUrl}/api/scholar/sources`, { headers: foundSrv.headers })).json();
      if (!(sourcesJson.sources || []).some((s) => s.title === 'The Alexandrian Pharos')) throw new Error('Zotero sqlite reference missing: ' + JSON.stringify(sourcesJson));
      if (!(await page.evaluate(() => window.AX?.store?.get('pharos.done', false)))) throw new Error('Zotero reference import should mark pharos.done');
      await ctx.close();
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
      await page.goto(`${emptySrv.baseUrl}/ui/index.html?nohint#pharos?station=5`);
      await page.waitForSelector('.ph-setup .ph-bring');
      const fallbackBtn = (await page.locator('.ph-setup .ph-bring').first().textContent()).trim();
      if (fallbackBtn !== 'Bring them in') throw new Error('Expected Bring them in fallback label, got: ' + fallbackBtn);
      await page.keyboard.press('Escape');
      await page.waitForSelector('.page.library', { timeout: 8000 });
      await page.evaluate(() => window.AX.store.settled());
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.library', { timeout: 8000 });

      // Skip button on arrival -> never returns automatically
      await resetFlags();
      await page.goto(desktopUrl);
      await page.waitForSelector('.page.pharos .ph-skip');
      await page.locator('.ph-skip').click();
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
} finally {
  await browser?.close().catch(() => {});
  await srv?.stop(true).catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
