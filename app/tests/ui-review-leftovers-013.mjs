#!/usr/bin/env node
// Regression suite for "Finding the way: what the reviews left" (0.2.13):
// 1. #2268 leftovers:
//    - Ctrl+click on a missing [[link]] opens an unsaved new note beside (creates no file until typing).
//    - Detached link while chooser should open opens the chooser centered in the window (never silently picks first).
//    - Saved reading place explicitly marks certain: boolean (false when uncertain, true when certain).
// 2. #2254 leftovers (Studio all-projects desk):
//    - Two-agent finished ask shows parts[].say (not your question); running two-agent shows "Claude & Codex are working on".
//    - Switching another work's tab by keyboard keeps focus on that tab.
// 3. Library first-press shelf stability:
//    - Across Proof, Mordant, Legenda (1280x800 and 1920x1080) with 5, 6, 12, and 40 books:
//      no column reflow, no cover shrink, zero movement for left/middle books, same row for right books, no overlap.
// 4. Failed Ask & Quick Ask answers:
//    - Leaving and coming back (or reloading) shows that the last answer failed with one-word "Retry" button;
//      pressing Retry re-sends it cleanly and clears the failed state once answered.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setConversationRunner, resetConversationRunner } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { closeAllNoteIndexes } from '../server/notes/index-db.mjs';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser } from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-review-leftovers-013-'));
let srv = null;
let browser = null;

let nextReply = null;
setConversationRunner(async ({ prompt, onDelta }) => {
  const plan = nextReply;
  nextReply = null;
  if (plan?.fail) throw new Error(plan.fail);
  onDelta(plan?.text || ('Answered: ' + String(prompt || '').slice(0, 60)));
});

try {
  await ensureArchiveLayout(root);
  srv = await startServer({ archiveDir: root, port: 0, host: '127.0.0.1' });
  const base = `http://${srv.host}:${srv.port}`;
  const headers = { 'X-Alexandria-Token': srv.token, 'Content-Type': 'application/json' };
  const api = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };

  // Seed books: one multi-chapter book (for reading place certainty & Ask failure) + two duplicate titles (for chooser)
  const longParas = Array.from({ length: 30 }, (_, i) =>
    `Paragraph ${i + 1}: Along the winter pier the sounding lead sank past twelve fathoms of dark tidewater while the bell buoy counted the swell.`,
  );
  const { work: harbourBook } = await importEpubApi(
    base,
    createSampleEpub({
      title: 'Harbour Soundings',
      author: 'Clara Fenwick',
      chapters: [
        { title: 'Chapter One', body: longParas },
        { title: 'Chapter Two', body: longParas },
        { title: 'Chapter Three', body: longParas },
      ],
    }),
    'harbour.epub',
    srv.token,
  );
  await importEpubApi(
    base,
    createSampleEpub({ title: 'Duplicate Atlas', author: 'Alice North', chapters: [{ title: 'One', body: ['First edition.'] }] }),
    'dup-a.epub',
    srv.token,
  );
  await importEpubApi(
    base,
    createSampleEpub({ title: 'Duplicate Atlas', author: 'Bernard South', chapters: [{ title: 'One', body: ['Second edition.'] }] }),
    'dup-b.epub',
    srv.token,
  );

  const textsRes = await (await fetch(`${base}/api/works/${harbourBook.id}/texts`, { headers })).json();
  const textsList = textsRes.texts || textsRes;
  const ch1 = textsList[0];
  const ch2 = textsList[1];
  const ch2Data = await (await fetch(`${base}/api/texts/${ch2.id}`, { headers })).json();
  const ch2Block = (ch2Data.blocks || ch2Data.text?.blocks || []).find(b => b.text && b.text.length > 20);
  const { json: annRes } = await api('POST', '/api/annotations', {
    textId: ch2.id,
    block: ch2Block.id,
    start: 0,
    end: 18,
    quote: ch2Block.text.slice(0, 18),
    kind: 'note',
    note: 'Sounding mark note in chapter two.',
  });
  const ch2Ann = annRes.annotation;

  // Seed notes for Item 1 (missing link Ctrl+click beside + detached chooser) and Item 2 (shared project folder)
  const notesRoot = path.join(root, 'memory', 'notes');
  const atlasDir = path.join(notesRoot, 'Atlas');
  const saltDir = path.join(notesRoot, 'Salt Project');
  fs.mkdirSync(atlasDir, { recursive: true });
  fs.mkdirSync(saltDir, { recursive: true });
  fs.writeFileSync(
    path.join(atlasDir, 'Index.md'),
    '# Index\n\nOpen beside [[Beside Draft]] and choose [[Duplicate Atlas]].\n',
  );
  fs.writeFileSync(path.join(saltDir, 'Overview.md'), '# Salt Project\n\nShared project notes.\n');
  assert.ok((await fetch(`${base}/api/notes/tree?sync=1`, { headers })).ok);

  // Seed two Studio projects (one with 2 works sharing a folder, one standalone) for Item 2
  const makeMs = async (title, folder, chText) => {
    const { json } = await api('POST', '/api/manuscripts', { title, kind: 'novel' });
    const id = json.manuscript.id;
    const d0 = (await api('GET', `/api/manuscripts/${id}/draft`)).json;
    const baseRevs = Object.fromEntries(Object.entries(d0.texts || {}).map(([k, v]) => [k, v.rev]));
    await api('PUT', `/api/manuscripts/${id}/draft`, {
      base: baseRevs,
      orderRev: d0.orderRev,
      order: [{ n: 1, title: 'Opening' }],
      texts: { '01': chText },
    });
    if (folder) await api('PUT', `/api/manuscripts/${id}/belongs`, { folders: [folder], showFirst: false });
    return id;
  };
  const msB = await makeMs('Salt Volume II', 'Salt Project', 'Spring thaw opened the upper estuary.');
  await new Promise(r => setTimeout(r, 40));
  const msA = await makeMs('Salt Volume I', 'Salt Project', 'The jetty stood dark against the winter squall.');
  const msC = await makeMs('Meridian Study', null, 'Surveyors marked the noon shadow along the wall.');

  // Write a finished two-agent asked record with parts[].say on msA, and a running two-agent record on msC
  const futureIso = new Date(Date.now() + 60_000).toISOString();
  fs.mkdirSync(path.join(root, 'manuscripts', msA, 'asked'), { recursive: true });
  fs.writeFileSync(path.join(root, 'manuscripts', msA, 'asked', 'a-0001.json'), JSON.stringify({
    id: 'a-0001',
    agents: ['claude', 'codex'],
    asked: futureIso,
    ended: futureIso,
    state: 'done',
    ask: 'Should this scene move faster?',
    parts: [
      { by: 'claude', say: 'Tightened the jetty paragraph.' },
      { by: 'codex', say: 'Verified the storm chronology.' },
    ],
    changes: [],
    pages: [],
    gone: [],
    about: { n: 1 },
  }));
  fs.mkdirSync(path.join(root, 'manuscripts', msC, 'asked'), { recursive: true });
  fs.writeFileSync(path.join(root, 'manuscripts', msC, 'asked', 'a-0001.json'), JSON.stringify({
    id: 'a-0001',
    agents: ['claude', 'codex'],
    asked: futureIso,
    state: 'running',
    ask: 'Check the meridian dates.',
    changes: [],
    pages: [],
    gone: [],
    about: { n: 1 },
  }));

  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, { ...srv, baseUrl: base });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r => r.fulfill({ json: [{ id: 'claude', installed: true }, { id: 'codex', installed: true }] }));

  await runner.check('1a. Ctrl+click on a missing link opens an unsaved new note beside and writes only on first word', async () => {
    await page.goto(`${base}/ui/index.html?fresh&nohint&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Atlas/Index.md')}`, { waitUntil: 'load' });
    await page.waitForSelector('.sheet a.wl.new');

    const link = page.locator('.sheet a.wl', { hasText: 'Beside Draft' }).first();
    await link.click({ modifiers: ['Control'] });

    await page.waitForSelector('.nt-beside:not([hidden]) .ns-title');
    assert.ok(decodeURIComponent(await page.evaluate(() => location.hash)).includes('Atlas/Index.md'), 'main note must stay open when Ctrl+clicking a missing link');
    assert.equal(await page.locator('.nt-beside .ns-title').inputValue(), 'Beside Draft');
    assert.equal(fs.existsSync(path.join(atlasDir, 'Beside Draft.md')), false, 'Ctrl+click on missing link must not create an empty file before typing');

    // Close beside without typing -> still zero file created
    await page.locator('.nt-beside-shut').click();
    await page.waitForSelector('.nt-beside', { state: 'hidden' });
    assert.equal(fs.existsSync(path.join(atlasDir, 'Beside Draft.md')), false, 'closing untouched beside note must not create a file');

    // Open beside again and type -> file is created and URL records ?beside=...
    await link.click({ modifiers: ['Control'] });
    await page.waitForSelector('.nt-beside:not([hidden]) .md-edit:focus');
    await page.keyboard.type('First words beside.');
    await page.waitForFunction(() => new URLSearchParams(location.hash.split('?')[1] || '').get('beside') === 'Atlas/Beside Draft.md', null, { timeout: 10000 });
    assert.equal(fs.existsSync(path.join(atlasDir, 'Beside Draft.md')), true, 'typing in beside new note creates the file');
    assert.ok(fs.readFileSync(path.join(atlasDir, 'Beside Draft.md'), 'utf8').includes('First words beside.'));
  });

  await runner.check('1b. Detached link during chooser opens the chooser centered instead of silently picking the first item', async () => {
    await page.goto(`${base}/ui/index.html?nohint&theme=mordant&light=day#human-memory/n/${encodeURIComponent('Atlas/Index.md')}`, { waitUntil: 'load' });
    await page.waitForSelector('.sheet a.wl');

    // Detach the clicked link element in parent capture phase right before the link's handler runs so anchorEl.isConnected is false
    const hashBefore = await page.evaluate(() => location.hash);
    await page.evaluate(() => {
      const a = [...document.querySelectorAll('.sheet a.wl')].find(el => el.textContent.includes('Duplicate Atlas'));
      a.parentElement.addEventListener('click', () => a.remove(), { capture: true, once: true });
      a.click();
    });
    await page.waitForSelector('.mind-menu[role="menu"]', { timeout: 8000 });
    const menuInfo = await page.evaluate(() => {
      const m = document.querySelector('.mind-menu[role="menu"]');
      const r = m.getBoundingClientRect();
      return {
        hash: location.hash,
        labels: [...m.querySelectorAll('button')].map(b => b.textContent.trim()),
        left: Math.round(r.left),
        top: Math.round(r.top),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
      };
    });
    assert.equal(menuInfo.hash, hashBefore, 'detached chooser must not silently navigate to the first book');
    assert.equal(menuInfo.labels.length, 2, `expected 2 duplicate books in centered chooser: ${JSON.stringify(menuInfo)}`);
    assert.ok(menuInfo.left >= 4 && menuInfo.top >= 4 && menuInfo.right <= 1276 && menuInfo.bottom <= 796,
      `centered chooser must sit cleanly inside viewport: ${JSON.stringify(menuInfo)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.mind-menu', { state: 'detached' });
  });

  await runner.check('1c. Saved reading place always marks certain explicitly as a boolean when page is saved', async () => {
    await page.goto(`${base}/ui/index.html?fresh&nohint&theme=mordant&light=day#reader/${ch1.id}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((wid) => {
      const pl = window.AX?.store?.get?.('place.' + wid, null);
      const txt = (document.querySelector('.read-n')?.textContent || '').trim();
      return pl && Number.isInteger(pl.page) && pl.page >= 2 && txt.startsWith(pl.page + ' of ');
    }, harbourBook.id, { timeout: 10000 });
    const savedPlace = await page.evaluate((wid) => window.AX.store.get('place.' + wid, null), harbourBook.id);
    assert.equal(typeof savedPlace.certain, 'boolean', `saved reading place with page must carry explicit boolean certain flag: ${JSON.stringify(savedPlace)}`);
    const beforeCount = (await page.locator('.read-n').innerText()).trim();
    const shownPage = /^(\d[\d,]*)\s+of\s+/.exec(beforeCount)?.[1];
    assert.ok(shownPage, `expected "X of N" page count, got: ${beforeCount}`);

    // Opening a note from a mark in the book (Notes -> mark back into ch2) must offer "Back to p. X" with the exact same page number & kind
    await page.evaluate((wid) => { location.hash = `#human-memory/marks/${wid}`; }, harbourBook.id);
    await page.waitForSelector('.db-quote, .db-at, a[href*="#reader/"]', { timeout: 10000 });
    await page.evaluate(({ cid, aid }) => { location.hash = `#reader/${cid}?at=${encodeURIComponent(aid)}`; }, { cid: ch2.id, aid: ch2Ann.id });
    await page.waitForSelector('.read-foot .way-back', { timeout: 10000 });
    const wayBack = await page.evaluate(() => {
      const b = document.querySelector('.read-foot .way-back');
      return { text: b?.textContent?.trim() || '', full: b?.dataset?.full || '', short: b?.dataset?.short || '' };
    });
    assert.equal(wayBack.short, `Back to p. ${shownPage}`, `Back-to page must match foot "${beforeCount}" (same kind and value): ${JSON.stringify(wayBack)}`);
  });

  await runner.check('2. Studio all-projects desk shows two-agent parts[].say, "are working on", and keeps keyboard focus on work tab', async () => {
    // Wrap /api/studio/projects so msA uses the real server parts[].say summary while msC reflects a live running two-agent ask
    await page.route('**/api/studio/projects*', async (route) => {
      const resp = await route.fetch();
      const data = await resp.json();
      for (const proj of data.projects || []) {
        const running = { kind: 'running', who: 'Claude & Codex', many: true, n: 1, text: 'Check the meridian dates.', atMs: Date.now(), at: new Date().toISOString() };
        if (proj.leadWork?.id === msC) {
          proj.recentChange = running;
          proj.leadWork.recentChange = running;
        }
        for (const w of proj.works || []) {
          if (w.id === msC) w.recentChange = running;
        }
      }
      await route.fulfill({ response: resp, json: data });
    });
    await page.goto(`${base}/ui/index.html?nohint&theme=proof&light=night#studio/projects`, { waitUntil: 'load' });
    await page.waitForSelector('.studio-projects .sp-folio');

    const lines = await page.evaluate(() => [...document.querySelectorAll('.sp-folio .sp-line.is-lately')].map(el => el.innerText.replace(/\s+/g, ' ').trim()));
    assert.ok(lines.some(l => l.includes('Claude & Codex') && l.includes('Tightened the jetty paragraph.') && !l.includes('Should this scene')),
      `expected two-agent parts[].say answer, got: ${JSON.stringify(lines)}`);
    assert.ok(lines.some(l => l.includes('Claude & Codex are working on')),
      `expected plural "Claude & Codex are working on", got: ${JSON.stringify(lines)}`);

    // Switch to the second work tab by keyboard -> focus must stay on that newly chosen tab
    const secondTab = page.locator('.sp-work-tab').nth(1);
    const secondName = (await secondTab.locator('.sp-work-tab-name').innerText()).trim();
    await secondTab.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (name) => document.activeElement?.classList?.contains('sp-work-tab')
        && document.activeElement.getAttribute('aria-pressed') === 'true'
        && document.activeElement.textContent.includes(name),
      secondName,
      { timeout: 6000 },
    );
    await page.unroute('**/api/studio/projects*');
  });

  await runner.check('3. Library first press keeps shelf layout and cover sizes without throwing pressed book across rows', async () => {
    const baseCorpus = await (await fetch(`${base}/api/corpus.js`, { headers })).text();
    let activeCount = 40;
    const p3 = await ctx.newPage();
    p3.on('pageerror', e => errors.push('lib3: ' + e.message));
    await p3.route('**/api/corpus.js*', r => {
      const patch = `;(() => {
        const A = ALEXANDRIA, count = ${activeCount};
        const b0 = A.works[0], get = A.get;
        const works = Array.from({ length: count }, (_, i) => ({
          ...b0,
          id: 'w-s-' + String(i + 1).padStart(2, '0'),
          title: 'Survey Book ' + String(i + 1).padStart(2, '0'),
          short: 'Survey ' + String(i + 1).padStart(2, '0'),
          author: 'Author ' + ((i % 6) + 1),
          authorSort: 'Author ' + ((i % 6) + 1),
          year: 1850 + i,
          status: i < 2 ? 'reading' : 'unread',
          progress: i < 2 ? 0.4 : 0,
          lastOpened: i < 2 ? '2026-12-30T10:00:00Z' : null,
          timesRead: i < 2 ? 1 : 0,
          acquired: '2025-01-01',
        }));
        A.works.splice(0, A.works.length, ...works);
        A.manuscripts.splice(0, A.manuscripts.length);
        A.get = (id) => works.find(w => w.id === id) || get(id);
      })();`;
      return r.fulfill({ contentType: 'text/javascript; charset=utf-8', body: baseCorpus + patch });
    });

    const measureRows = [];
    for (const theme of ['proof', 'mordant', 'legenda']) {
      const light = theme === 'mordant' ? 'day' : 'night';
      for (const [vw, vh] of [[1280, 800], [1920, 1080]]) {
        for (const count of [5, 6, 12, 40]) {
          activeCount = count;
          await p3.setViewportSize({ width: vw, height: vh });
          await p3.goto('about:blank');
          await p3.goto(`${base}/ui/index.html?fresh&nohint&theme=${theme}&light=${light}&t=${theme}-${vw}-${count}#library`, { waitUntil: 'load' });
          await p3.waitForSelector('.page.library .shelf [role=option]');
          await p3.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))));
          await p3.waitForTimeout(60);

          const before = await p3.evaluate(() => {
            const shelf = document.querySelector('.shelf');
            const sr = shelf.getBoundingClientRect();
            const ri = shelf._rows?.();
            const opts = [...shelf.querySelectorAll('[role=option]')].map(el => {
              const r = el.getBoundingClientRect();
              const pr = el.querySelector('.p-plate')?.getBoundingClientRect();
              return { id: el.id.slice(5), l: r.left, t: r.top, w: r.width, h: r.height, b: r.bottom, cw: pr ? pr.width : r.width };
            }).filter(b => b.w > 6 && b.h > 10 && b.b > sr.top + 2 && b.t < sr.bottom - 2);
            opts.sort((a, b) => Math.round(a.t / 40) - Math.round(b.t / 40) || a.l - b.l);
            const y0 = opts[0].t;
            const row0 = opts.filter(o => Math.abs(o.t - y0) < 60);
            return {
              mode: shelf.dataset.mode,
              cols: ri?.p?.rows?.[0]?.books?.length || row0.length,
              picks: [
                ['L', row0[0]],
                ['M', row0[Math.floor(row0.length / 2)]],
                ['R', row0[row0.length - 1]],
              ].filter(([, x]) => x),
            };
          });

          const stats = {};
          for (const [label, target] of before.picks) {
            await p3.mouse.click(Math.round(target.l + target.w / 2), Math.round(target.t + target.h / 2));
            await p3.waitForSelector('.lib-flap:not([hidden]) .lib-flap-title');
            await p3.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
            const after = await p3.evaluate(id => {
              const shelf = document.querySelector('.shelf'), ri = shelf._rows?.();
              const el = document.getElementById('book-' + id), r = el.getBoundingClientRect();
              const pr = el.querySelector('.p-plate')?.getBoundingClientRect();
              const flap = document.querySelector('.lib-flap').getBoundingClientRect();
              return {
                mode: shelf.dataset.mode,
                cols: ri?.p?.rows?.[0]?.books?.length || shelf.querySelectorAll('[role=option]').length,
                l: r.left, t: r.top, cw: pr ? pr.width : r.width,
                overlap: r.right > flap.left + 1 || r.left < shelf.getBoundingClientRect().left - 1,
              };
            }, target.id);
            const dx = Math.round(after.l - target.l);
            const dy = Math.round(after.t - target.t);
            const dist = Math.round(Math.hypot(dx, dy));
            const pct = target.cw ? Math.round((after.cw / target.cw) * 100) : 100;
            stats[label] = { dx, dy, dist, pct, mode: after.mode, cols: after.cols, overlap: after.overlap };

            assert.equal(after.mode, before.mode, `${theme} ${vw} n=${count} ${label}: mode changed ${before.mode} -> ${after.mode}`);
            assert.equal(after.cols, before.cols, `${theme} ${vw} n=${count} ${label}: cols reflowed ${before.cols} -> ${after.cols}`);
            assert.ok(Math.abs(dy) <= 22, `${theme} ${vw} n=${count} ${label}: jumped rows (dy=${dy})`);
            assert.ok(pct >= 98, `${theme} ${vw} n=${count} ${label}: cover shrank to ${pct}%`);
            assert.equal(after.overlap, false, `${theme} ${vw} n=${count} ${label}: overlapped flap or clipped`);
            if (label === 'L') {
              assert.ok(Math.abs(dx) <= 2, `${theme} ${vw} n=${count} L: left book moved X by ${dx}px`);
            }

            await p3.keyboard.press('Escape');
            await p3.waitForSelector('.lib-flap', { state: 'hidden' });
            await p3.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          }
          const fmt = x => (x ? `${x.dx},${x.dy} (${x.dist}px)` : '-');
          const minPct = Math.min(...Object.values(stats).map(x => x.pct));
          measureRows.push(`| ${theme} | ${vw}x${vh} | ${count} | ${before.mode}(${before.cols})->${stats.L.mode}(${stats.L.cols}) | ${fmt(stats.L)} | ${fmt(stats.M)} | ${fmt(stats.R)} | ${minPct}% |`);
        }
      }
    }
    console.log('SHELF_MEASURE_AFTER:\n' + measureRows.join('\n'));
    await p3.close();
  });

  await runner.check('4. Failed Ask and Quick Ask show failure status and one-word Retry after leaving and returning', async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${base}/ui/index.html?nohint&theme=mordant&light=day#reader/${ch1.id}`, { waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk');

    // (a) Ask fails -> leave to Library -> return to Reader -> open Ask -> shows failure status + one-word "Retry"
    nextReply = { fail: 'Connection timed out.' };
    await page.keyboard.press('a');
    await page.waitForSelector('.dlg .dl-line:focus');
    await page.locator('.dlg .dl-line').fill('Why does the bell buoy toll at ebb tide?');
    await page.locator('.dlg .dl-line').press('Enter');
    await page.waitForSelector('.dl-failed');
    await page.evaluate(async () => (await import('/ui/js/store.js')).store.settled());

    // Leave to Library, then return to Reader
    await page.evaluate(() => { location.hash = '#library'; });
    await page.waitForSelector('.page.library');
    await page.evaluate((cid) => { location.hash = '#reader/' + cid; }, ch1.id);
    await page.waitForSelector('.page.reader .blk');

    await page.keyboard.press('a');
    await page.waitForSelector('.dlg .dl-failed-draft:not([hidden])');
    const failedText = (await page.locator('.dlg .dl-failed-draft-msg').innerText()).trim();
    const retryLabel = (await page.locator('.dlg .dl-retry-draft').innerText()).trim();
    assert.ok(/fail/i.test(failedText) && /timed out/i.test(failedText), `expected clear failure message, got: ${failedText}`);
    assert.equal(retryLabel, 'Retry', `expected one-word Retry button, got: ${retryLabel}`);

    // Pressing Retry re-sends it cleanly and succeeds, clearing the failed banner
    nextReply = { text: 'Because the ebb current swings the clapper.' };
    await page.locator('.dlg .dl-retry-draft').click();
    await page.waitForFunction(() => (document.querySelector('.dlg .ans-body')?.textContent || '').includes('ebb current'), null, { timeout: 10000 });
    assert.equal(await page.locator('.dlg .dl-failed-draft').isVisible(), false, 'failed notice must clear after Retry');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.dlg', { state: 'detached' });

    // (b) Quick Ask fails -> reload -> reopen Shift+A -> shows failure status + "Retry"
    nextReply = { fail: 'Provider offline.' };
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-line:focus');
    await page.locator('.qk-leaf .qk-line').fill('What is a sounding lead?');
    await page.locator('.qk-leaf .qk-line').press('Enter');
    await page.waitForSelector('.qk-leaf .qk-err:not([hidden])');
    await page.evaluate(async () => (await import('/ui/js/store.js')).store.settled());

    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.page.reader .blk');
    await page.keyboard.press('Shift+A');
    await page.waitForSelector('.qk-leaf .qk-retry-draft');
    const qkErr = (await page.locator('.qk-leaf .qk-err').innerText()).trim();
    assert.ok(/fail/i.test(qkErr) && /(?:offline|could not reach)/i.test(qkErr), `expected Quick Ask failure message after reload, got: ${qkErr}`);
    assert.equal((await page.locator('.qk-leaf .qk-retry-draft').innerText()).trim(), 'Retry');

    nextReply = { text: 'A lead weight on a marked line used to measure depth.' };
    await page.locator('.qk-leaf .qk-retry-draft').click();
    await page.waitForFunction(() => (document.querySelector('.qk-leaf .qk-ans')?.textContent || '').includes('lead weight'), null, { timeout: 10000 });
  });

  if (errors.length) {
    throw new Error(`Uncaught page errors: ${errors.join(' | ')}`);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  resetConversationRunner();
  if (srv) await srv.close().catch(() => {});
  closeAllNoteIndexes();
  fs.rmSync(root, { recursive: true, force: true });
}

process.exit(runner.finish() ? 1 : 0);
