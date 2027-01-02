#!/usr/bin/env node
// Verifies that every writing surface flushes unsaved text to the archive when the window
// closes without beforeunload (pagehide, e.g. Windows shutdown) or hides (visibilitychange):
// - Notes (existing note and brand-new unsaved note)
// - Day page (today's fresh entry and an existing day entry)
// - Reader margin note
// - Studio chapter Plan card
// - Studio People (Also called alias)
// - Questions / Evidence note and Book note
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  authenticateContext,
  createRunner,
  createSampleEpub,
  importEpubApi,
  launchBrowser,
  startRealServer,
  waitForCondition,
} from './ui-harness.mjs';

const runner = createRunner();
const errors = [];
let srv = null;
let browser = null;

const must = (ok, what) => {
  if (!ok) throw new Error(what);
};

/** Keeps a reloaded note page open until its surface has mounted, all /api/notes/ requests and store writes have settled,
    a quiet window has passed with no further note requests, and the folder still holds exactly one file with all expected text. */
async function settleReloadedNote(page, folderDir, expectedParts, label) {
  let inflight = 0;
  let lastActivity = Date.now();
  const isNoteReq = (r) => r.url().includes('/api/notes/');
  const onReq = (r) => { if (isNoteReq(r)) { inflight++; lastActivity = Date.now(); } };
  const onDone = (r) => { if (isNoteReq(r)) { inflight = Math.max(0, inflight - 1); lastActivity = Date.now(); } };
  page.on('request', onReq);
  page.on('requestfinished', onDone);
  page.on('requestfailed', onDone);
  try {
    await page.waitForSelector('.sheet-end, .ns-title, .nts', { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => window.AX?.store?.settled?.()).catch(() => {});
    await waitForCondition(async () => {
      const files = (await fs.readdir(folderDir)).filter((f) => f.endsWith('.md'));
      if (!files.length) return false;
      const bodies = await Promise.all(files.map((f) => fs.readFile(path.join(folderDir, f), 'utf8')));
      return expectedParts.every((part) => bodies.some((b) => b.includes(part)));
    }, `${label}: note saved with full text`, 6000);
    // Wait until no note requests are in flight, nothing is marked unsent, and 500 ms pass quietly so any late duplicate POST fires while the page is still open.
    await waitForCondition(async () => {
      if (inflight > 0) return false;
      if (Date.now() - lastActivity < 500) return false;
      const clean = await page.evaluate(() => {
        const unsent = document.getElementById('unsent');
        return !unsent || unsent.hidden;
      }).catch(() => true);
      return clean;
    }, `${label}: reloaded note settled`, 6000);
    const filesAfter = (await fs.readdir(folderDir)).filter((f) => f.endsWith('.md'));
    must(filesAfter.length === 1, `${label}: expected 1 file after reload settled, got ${filesAfter.length}: ${filesAfter.join(', ')}`);
    const body = await fs.readFile(path.join(folderDir, filesAfter[0]), 'utf8');
    for (const part of expectedParts) {
      must(body.includes(part), `${label}: final file missing "${part}"`);
    }
  } finally {
    page.off('request', onReq);
    page.off('requestfinished', onDone);
    page.off('requestfailed', onDone);
  }
}

async function openAuthedPage(viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

try {
  const launching = launchBrowser();
  srv = await startRealServer({ name: 'ui-flush-pagehide' });

  // Seed one book for Reader margin note and Book Details note.
  const imported = await importEpubApi(srv.baseUrl, createSampleEpub({
    title: 'Harbour Soundings',
    author: 'Clara Fenwick',
    chapters: [
      {
        title: 'Chapter I. Low Water',
        body: [
          'Before sunrise the harbour bell sounded twice across the calm basin, and Elena checked the mooring lines beside the stone quay.',
          'The watchman trimmed the brass lantern and noted the turn of the winter tide.',
        ],
      },
    ],
  }));
  const workId = imported.work.id;
  const { texts } = await (await fetch(`${srv.baseUrl}/api/works/${workId}/texts?include=blocks`, { headers: srv.headers })).json();
  const textId = texts[0].id;
  const firstBlockId = texts[0].blocks.find((b) => b.text?.includes('harbour bell')).id;

  // Seed one note in memory/notes/.
  const notesDir = path.join(srv.archiveDir, 'memory', 'notes', 'Field');
  await fs.mkdir(notesDir, { recursive: true });
  const existingNoteFile = path.join(notesDir, 'Quay.md');
  await fs.writeFile(existingNoteFile, '# Quay\n\nSeven fathoms at the outer bar.\n', 'utf8');

  // Seed one manuscript with a named person ("Elena") for Plan card, People, and Questions.
  const msId = 'ms-harbour-pagehide';
  const msDir = path.join(srv.archiveDir, 'manuscripts', msId);
  await fs.mkdir(msDir, { recursive: true });
  await fs.writeFile(
    path.join(msDir, '01-low-water.md'),
    'Elena walked along the stone quay while Elena checked the brass lantern by the outer bar. Elena waited for dawn.\n\nMarcus called from the watchhouse as Elena raised the signal.\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(msDir, 'manuscript.json'),
    JSON.stringify({
      id: msId,
      title: 'Harbour Watch',
      kind: 'novel',
      chapters: [{ id: `${msId}/01`, n: 1, title: 'Low Water', file: '01-low-water.md' }],
    }, null, 2),
    'utf8',
  );

  // Seed a research project + question + evidence item for Questions/Evidence note test.
  const projRes = await fetch(`${srv.baseUrl}/api/scholar/projects`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Harbour Research', manuscriptId: msId }),
  }).then((r) => r.json());
  const projectId = projRes.project.id;
  const qRes = await fetch(`${srv.baseUrl}/api/scholar/projects/${encodeURIComponent(projectId)}/notes`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'question', title: 'When does the winter tide turn?' }),
  }).then((r) => r.json());
  const questionId = qRes.note.id;
  const evRes = await fetch(`${srv.baseUrl}/api/scholar/projects/${encodeURIComponent(projectId)}/notes`, {
    method: 'POST',
    headers: { ...srv.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'evidence',
      title: 'Before sunrise the harbour bell sounded twice',
      parentId: questionId,
      links: [
        { ref: questionId, relation: 'supports' },
        { workId, textId, blockId: firstBlockId, quote: 'Before sunrise the harbour bell sounded twice' },
      ],
    }),
  }).then((r) => r.json());
  const evidenceId = evRes.note.id;

  browser = await launching;

  await runner.check('Notes: existing note flushes on pagehide without beforeunload and on visibilitychange hidden', async () => {
    // (1) pagehide without beforeunload
    const marker1 = 'NOTE_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/n/Field/Quay.md`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(` ${marker1} mid sentence`, { delay: 0 });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await waitForCondition(async () => (await fs.readFile(existingNoteFile, 'utf8')).includes(marker1), 'Existing note saved on pagehide', 5000);

    // (2) visibilitychange (hidden) flushes without closing
    const marker2 = 'NOTE_VISIBILITY_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/n/Field/Quay.md`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(` ${marker2} hidden flush`, { delay: 0 });
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await waitForCondition(async () => (await fs.readFile(existingNoteFile, 'utf8')).includes(marker2), 'Existing note saved on visibilitychange hidden', 5000);
      await ctx.close();
    }

    // (3) brand-new unsaved note flushes on pagehide without beforeunload
    const marker3 = 'NEW_NOTE_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/new/Field`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(`Fresh draft ${marker3}`, { delay: 0 });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await waitForCondition(async () => {
      const files = await fs.readdir(notesDir);
      for (const f of files) {
        if ((await fs.readFile(path.join(notesDir, f), 'utf8')).includes(marker3)) return true;
      }
      return false;
    }, 'New unsaved note created on disk on pagehide', 5000);
  });

  await runner.check('Day page: today fresh entry and edits flush on pagehide without beforeunload', async () => {
    const marker1 = 'DAY_FRESH_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/days`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.db-write', { timeout: 10000 });
      await page.click('.db-write');
      await page.keyboard.type(`Morning entry ${marker1}`, { delay: 0 });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await waitForCondition(async () => {
      const mem = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
      return (mem.memories || []).some((m) => (m.text || []).join('\n').includes(marker1));
    }, 'Fresh day entry saved on pagehide', 5000);

    // Edit the existing day entry and close immediately without beforeunload
    const marker2 = 'DAY_EDIT_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/days`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.db-day .db-text', { timeout: 10000 });
      await page.locator('.db-day .db-text').first().click();
      await page.waitForSelector('.db-day .sheet-end, .db-day .md-edit, .db-write', { timeout: 8000 });
      const end = page.locator('.db-day .sheet-end').first();
      if (await end.count()) await end.click();
      await page.keyboard.type(` ${marker2}`, { delay: 0 });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await waitForCondition(async () => {
      const mem = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
      return (mem.memories || []).some((m) => (m.text || []).join('\n').includes(marker2));
    }, 'Edited day entry saved on pagehide', 5000);
  });

  await runner.check('Reader margin note: newly typed note flushes to archive on pagehide without beforeunload', async () => {
    const marker = 'MARGIN_NOTE_PAGEHIDE_' + Date.now();
    const { ctx, page } = await openAuthedPage();
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh#reader/${textId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(`[data-block="${firstBlockId}"]`, { timeout: 10000 });
    await page.evaluate(async (blkId) => {
      const { rangeOf } = await import('/ui/reader/offsets.js');
      const el = document.querySelector(`[data-block="${blkId}"]`);
      const r = rangeOf(el, 0, 24);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }, firstBlockId);
    await page.waitForSelector('.selbar:not([hidden]) button:text-is("Note")', { timeout: 6000 });
    await page.click('.selbar button:text-is("Note")');
    await page.waitForSelector('.note .nt', { timeout: 6000 });
    await page.locator('.note .nt').first().click();
    await page.keyboard.type(marker, { delay: 0 });
    // Close immediately (well before 700ms debounce) without beforeunload
    await page.close({ runBeforeUnload: false });
    await ctx.close();

    await waitForCondition(async () => {
      const corpus = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
      return (corpus.annotations || []).some((a) => String(a.note || '').includes(marker));
    }, 'Reader margin note saved to archive on pagehide', 5000);
  });

  await runner.check('Studio Plan card: typed plan flushes to archive on pagehide without beforeunload', async () => {
    const marker = 'PLAN_CARD_PAGEHIDE_' + Date.now();
    const { ctx, page } = await openAuthedPage();
    const plansLoaded = page.waitForResponse((r) => r.url().includes(`/api/manuscripts/${msId}/plans`) && r.request().method() === 'GET');
    await page.goto(`${srv.baseUrl}/ui/index.html#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cm-content', { timeout: 10000 });
    await plansLoaded;
    await page.waitForSelector('.ch-plan-label', { timeout: 8000 });
    await page.locator('.ch-plan-label').first().click();
    await page.waitForSelector('textarea.ch-plan-text', { timeout: 6000 });
    await page.locator('textarea.ch-plan-text').first().fill(`Chapter one outline: ${marker}`);
    // Close immediately (well before 650ms debounce) without beforeunload
    await page.close({ runBeforeUnload: false });
    await ctx.close();

    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/plans`, { headers: srv.headers }).then((r) => r.json());
      const p1 = res.plans?.['01'] || res.plans?.['1'] || res.plans?.[1];
      return String(p1?.plan || '').includes(marker);
    }, 'Studio chapter Plan saved on pagehide', 5000);
  });

  await runner.check('New note reload at 0.1s, 1s, and 3s (with follow-up typing) creates exactly one file', async () => {
    for (const [label, delayMs, extra] of [
      ['0.1s', 100, ''],
      ['1s', 1000, ' plus mid-save words'],
      ['3s', 3000, ' plus late words'],
    ]) {
      const folder = `Reload_${label.replace('.', '_')}_${Date.now()}`;
      const folderDir = path.join(srv.archiveDir, 'memory', 'notes', folder);
      await fs.mkdir(folderDir, { recursive: true });
      const firstLine = `Signal line ${label}`;
      const fullLine = firstLine + extra;
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/new/${encodeURIComponent(folder)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(firstLine, { delay: 0 });
      await page.waitForTimeout(delayMs);
      if (extra) await page.keyboard.type(extra, { delay: 0 });
      await page.reload({ waitUntil: 'load' });
      await settleReloadedNote(page, folderDir, [fullLine], `New note reload (${label})`);
      await ctx.close();
    }
  });

  await runner.check('Studio People: hiding does not commit unfinished name or alias, and keeps draft across hide and reload', async () => {
    const { ctx, page } = await openAuthedPage();
    await page.goto(`${srv.baseUrl}/ui/index.html#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view), { timeout: 10000 });
    await page.evaluate(() => window.AX.state.page.view.focus());
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page:not([hidden]) .pl-name', { timeout: 10000 });

    // Type half a thread name ("Zebed") and hide without pressing Enter
    const newInput = page.locator('.people-page .pl-new').first();
    await newInput.waitFor({ timeout: 6000 });
    await newInput.fill('Zebed');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(400);
    const afterHide = await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/people?now=1`, { headers: srv.headers }).then((r) => r.json());
    must(!(afterHide.lines || []).some((l) => l.name === 'Zebed'), `Half-typed name "Zebed" must not be committed on hide: ${JSON.stringify(afterHide.lines)}`);
    must((await newInput.inputValue()) === 'Zebed', 'Unfinished name stays in field after hide');

    // Reloading preserves the draft without committing it; finishing "iah" + Enter commits only "Zebediah"
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view), { timeout: 10000 });
    await page.evaluate(() => window.AX.state.page.view.focus());
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page:not([hidden]) .pl-new', { timeout: 10000 });
    must((await page.locator('.people-page .pl-new').first().inputValue()) === 'Zebed', 'Unfinished name survives reload as a draft');
    await page.locator('.people-page .pl-new').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type('iah');
    await page.keyboard.press('Enter');
    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/people?now=1`, { headers: srv.headers }).then((r) => r.json());
      const names = (res.lines || []).map((l) => l.name);
      return names.includes('Zebediah') && !names.includes('Zebed');
    }, 'Finishing name commits only Zebediah, never Zebed', 5000);

    // Partial alias in "Also called" is also never committed on hide, and survives reload as a draft
    await page.click('.pl-line:has(.pl-name:text-is("Elena")) .pl-name');
    await page.waitForSelector('.people-page .pl-add', { timeout: 6000 });
    await page.fill('.people-page .pl-add', 'El');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(400);
    const aliasAfterHide = await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/people?now=1`, { headers: srv.headers }).then((r) => r.json());
    const elena = (aliasAfterHide.lines || []).find((l) => l.name === 'Elena');
    must(!(elena?.also || []).includes('El'), `Partial alias "El" must not be committed on hide: ${JSON.stringify(elena)}`);
    await ctx.close();
  });

  await runner.check('Questions evidence note and Book Details note flush on pagehide without beforeunload', async () => {
    // (1) Questions / Evidence note (without blurring)
    const qMarker = 'EVIDENCE_NOTE_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#questions/${msId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.ask-one', { timeout: 10000 });
      const noteBtn = page.locator('.ask-one button', { hasText: /^Note$/ }).first();
      if (await noteBtn.count()) await noteBtn.click();
      const ta = page.locator(`.ask-one textarea[data-key="evidence:${evidenceId}"]`).first();
      await ta.waitFor({ timeout: 6000 });
      await ta.fill(qMarker);
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/scholar/projects/${encodeURIComponent(projectId)}/notes`, { headers: srv.headers }).then((r) => r.json());
      return (res.notes || []).some((n) => n.id === evidenceId && String(n.title || '').includes(qMarker));
    }, 'Questions evidence note saved on pagehide', 5000);

    // (2) Book Details note (#bs-note) without beforeunload
    const bMarker = 'BOOK_NOTE_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#library/${workId}/details`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#bs-note', { timeout: 10000 });
      await page.fill('#bs-note', bMarker);
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await waitForCondition(async () => {
      const corpus = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
      const w = (corpus.works || []).find((x) => x.id === workId);
      return String(w?.note || '').includes(bMarker);
    }, 'Book Details note saved on pagehide', 5000);
  });

  await runner.check('Stale keepalive writes never overwrite newer edits from another window or agent', async () => {
    // 1. Notes: another window/agent edits Quay.md while this window has unsaved edits -> pagehide keeps newer file intact (writes beside instead)
    const newerNote = '# Quay\n\nNEWER_NOTE_FROM_OTHER_WINDOW\n';
    const staleNote = 'STALE_NOTE_FROM_CLOSING_TAB';
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/n/Field/Quay.md`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(` ${staleNote}`, { delay: 0 });
      // Another window/agent writes newer text directly before this tab hides
      const cur = await fetch(`${srv.baseUrl}/api/notes/file?path=${encodeURIComponent('Field/Quay.md')}`, { headers: srv.headers }).then((r) => r.json());
      await fetch(`${srv.baseUrl}/api/notes/file`, {
        method: 'PUT',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'Field/Quay.md', content: newerNote, expectedRev: cur.note.rev }),
      });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await new Promise((r) => setTimeout(r, 400));
    const diskNote = await fs.readFile(existingNoteFile, 'utf8');
    must(diskNote.includes('NEWER_NOTE_FROM_OTHER_WINDOW') && !diskNote.includes(staleNote), `Stale note overwrote newer note: ${diskNote}`);

    // 2. Questions evidence note: newer edit wins over stale keepalive flush
    const newerEv = 'NEWER_EVIDENCE_FROM_OTHER_WINDOW';
    const staleEv = 'STALE_EVIDENCE_FROM_CLOSING_TAB';
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#questions/${msId}`, { waitUntil: 'domcontentloaded' });
      const ta = page.locator(`.ask-one textarea[data-key="evidence:${evidenceId}"]`).first();
      await ta.waitFor({ timeout: 10000 });
      await ta.fill(staleEv);
      await fetch(`${srv.baseUrl}/api/scholar/projects/${encodeURIComponent(projectId)}/notes/${encodeURIComponent(evidenceId)}`, {
        method: 'PATCH',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newerEv }),
      });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await new Promise((r) => setTimeout(r, 400));
    const evList = await fetch(`${srv.baseUrl}/api/scholar/projects/${encodeURIComponent(projectId)}/notes`, { headers: srv.headers }).then((r) => r.json());
    const evNow = (evList.notes || []).find((n) => n.id === evidenceId);
    must(evNow?.title === newerEv, `Stale evidence note overwrote newer edit: ${JSON.stringify(evNow)}`);

    // 3. Book Details note: newer edit wins over stale keepalive flush
    const newerBook = 'NEWER_BOOK_NOTE_FROM_OTHER_WINDOW';
    const staleBook = 'STALE_BOOK_NOTE_FROM_CLOSING_TAB';
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#library/${workId}/details`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#bs-note', { timeout: 10000 });
      await page.fill('#bs-note', staleBook);
      await fetch(`${srv.baseUrl}/api/works/${workId}`, {
        method: 'PATCH',
        headers: { ...srv.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: newerBook }),
      });
      await page.close({ runBeforeUnload: false });
      await ctx.close();
    }
    await new Promise((r) => setTimeout(r, 400));
    const corpusAfter = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
    const workAfter = (corpusAfter.works || []).find((x) => x.id === workId);
    must(workAfter?.note === newerBook, `Stale book note overwrote newer edit: ${JSON.stringify(workAfter?.note)}`);

    // 4. Book Details: keepalive on hide never jumps ahead of an older in-flight write
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#library/${workId}/details`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#bs-note', { timeout: 10000 });
      let releaseFirst = null;
      const firstArrived = new Promise((resolve) => {
        page.route(`**/api/works/${workId}`, async (route) => {
          if (route.request().method() !== 'PATCH') return route.continue();
          const body = route.request().postDataJSON?.() || {};
          if (body.note === 'OLDER_IN_FLIGHT_BOOK_NOTE') {
            resolve();
            await new Promise((r) => { releaseFirst = r; });
          }
          return route.continue();
        });
      });
      await page.fill('#bs-note', 'OLDER_IN_FLIGHT_BOOK_NOTE');
      await page.locator('#bs-note').dispatchEvent('change');
      await firstArrived;
      await page.fill('#bs-note', 'NEWER_QUEUED_BOOK_NOTE');
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(250);
      releaseFirst();
      await waitForCondition(async () => {
        const c = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
        return (c.works || []).find((x) => x.id === workId)?.note === 'NEWER_QUEUED_BOOK_NOTE';
      }, 'Newer book note stays after older in-flight write completes', 5000);
      await page.waitForTimeout(300);
      const finalC = await fetch(`${srv.baseUrl}/api/corpus.json`, { headers: srv.headers }).then((r) => r.json());
      must((finalC.works || []).find((x) => x.id === workId)?.note === 'NEWER_QUEUED_BOOK_NOTE', 'Older in-flight write never overwrote newer note');
      await ctx.close();
    }
  });

  await runner.check('Notes: keepaliveSent resets on edits (returning to earlier text flushes on hide) while DELETE and MOVE stay deduplicated', async () => {
    const file = path.join(notesDir, 'KeepaliveReset.md');
    await fs.writeFile(file, '', 'utf8');
    await fetch(`${srv.baseUrl}/api/notes/tree?sync=1`, { headers: srv.headers });

    const { ctx, page } = await openAuthedPage();
    await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/n/Field/KeepaliveReset.md`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.sheet-end', { timeout: 10000 });

    const setVis = (state) => page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);

    // Type "alpha", hide -> flushed with keepalive
    await page.click('.sheet-end');
    await page.keyboard.type('alpha', { delay: 0 });
    await setVis('hidden');
    await waitForCondition(async () => (await fs.readFile(file, 'utf8')).trim() === 'alpha', 'initial alpha saved on hide', 5000);

    // Come back, type " beta", wait until saved on disk
    await setVis('visible');
    await page.keyboard.type(' beta', { delay: 0 });
    await waitForCondition(async () => (await fs.readFile(file, 'utf8')).trim() === 'alpha beta', 'alpha beta saved on disk', 5000);

    // Delete " beta" back to "alpha", hide at once -> MUST still flush "alpha"
    for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
    await setVis('hidden');
    await waitForCondition(async () => (await fs.readFile(file, 'utf8')).trim() === 'alpha', 'reverted alpha flushed on hide', 5000);

    // Verify MOVE deduplication when beforeunload + pagehide fire back-to-back with no edit in between
    await setVis('visible');
    let moveCalls = 0;
    await page.route('**/api/notes/move', async (route) => {
      moveCalls++;
      await route.continue();
    });
    await page.fill('.ns-title', 'KeepaliveRenamed');
    await page.evaluate(() => {
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
      window.dispatchEvent(new Event('pagehide'));
    });
    await page.waitForTimeout(300);
    must(moveCalls === 1, `Expected 1 deduplicated MOVE on beforeunload+pagehide, got ${moveCalls}`);
    await page.unroute('**/api/notes/move');
    await ctx.close();
  });

  await runner.check('Notes: last word typed during an in-flight rename or filing survives reload after accepting Leave site', async () => {
    // 1. Slowed rename (POST /api/notes/move) in flight while typing the final word and reloading
    {
      const folder = `InFlightMove_${Date.now()}`;
      const folderDir = path.join(srv.archiveDir, 'memory', 'notes', folder);
      await fs.mkdir(folderDir, { recursive: true });
      const { ctx, page } = await openAuthedPage();
      page.on('dialog', (d) => d.accept().catch(() => {}));
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/new/${encodeURIComponent(folder)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type('Harbour watch', { delay: 0 });
      // Wait for initial creation so P.path is set
      await waitForCondition(async () => (await fs.readdir(folderDir)).some((f) => f.endsWith('.md')), 'initial note created', 5000);

      let releaseMove = null;
      const moveStarted = new Promise((resolve) => {
        page.route('**/api/notes/move', async (route) => {
          resolve();
          await new Promise((r) => { releaseMove = r; });
          await route.continue().catch(() => {});
        });
      });
      await page.fill('.ns-title', 'Harbour Renamed');
      await page.click('.sheet-end'); // blurs title -> starts rename()
      await moveStarted;
      await page.keyboard.type(' lantern', { delay: 0 });
      const reloading = page.reload({ waitUntil: 'load' }).catch(() => {});
      await page.waitForTimeout(120);
      releaseMove?.();
      await reloading;
      await settleReloadedNote(page, folderDir, ['Harbour watch', 'lantern'], 'In-flight rename reload');
      await ctx.close();
    }

    // 2. Slowed filing (POST /api/notes/filing) in flight while typing the final word and reloading
    {
      const folder = `InFlightFiling_${Date.now()}`;
      const folderDir = path.join(srv.archiveDir, 'memory', 'notes', folder);
      await fs.mkdir(folderDir, { recursive: true });
      const { ctx, page } = await openAuthedPage();
      page.on('dialog', (d) => d.accept().catch(() => {}));
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/new/${encodeURIComponent(folder)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type('Tide table', { delay: 0 });
      await waitForCondition(async () => (await fs.readdir(folderDir)).some((f) => f.endsWith('.md')), 'initial note created for filing check', 5000);

      let releaseFiling = null;
      const filingStarted = new Promise((resolve) => {
        page.route('**/api/notes/filing', async (route) => {
          resolve();
          await new Promise((r) => { releaseFiling = r; });
          await route.continue().catch(() => {});
        });
      });
      await page.keyboard.type(' mark', { delay: 0 });
      await filingStarted;
      await page.keyboard.type(' dusk', { delay: 0 });
      const reloading = page.reload({ waitUntil: 'load' }).catch(() => {});
      await page.waitForTimeout(120);
      releaseFiling?.();
      await reloading;
      await settleReloadedNote(page, folderDir, ['Tide table', 'dusk'], 'In-flight filing reload');
      await ctx.close();
    }

    // 3. Natural timing: new note in folder, type a few words, wait 1.5s, type one more word, reload within 1s and accept
    for (let i = 0; i < 3; i++) {
      const folder = `NaturalReload_${i}_${Date.now()}`;
      const folderDir = path.join(srv.archiveDir, 'memory', 'notes', folder);
      await fs.mkdir(folderDir, { recursive: true });
      const { ctx, page } = await openAuthedPage();
      page.on('dialog', (d) => d.accept().catch(() => {}));
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/new/${encodeURIComponent(folder)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(`Beacon log ${i}`, { delay: 0 });
      await page.waitForTimeout(1500);
      await page.keyboard.type(' kept', { delay: 0 });
      await page.waitForTimeout(150);
      await page.reload({ waitUntil: 'load' });
      await settleReloadedNote(page, folderDir, [`Beacon log ${i}`, 'kept'], `Natural 1.5s reload (run ${i + 1})`);
      await ctx.close();
    }
  });

  await runner.check('Notes: cancelling Leave site during a held rename, filing, or save and typing on keeps one note with all words', async () => {
    for (const kind of ['rename', 'filing', 'save']) {
      const folder = `CancelStay_${kind}_${Date.now()}`;
      const folderDir = path.join(srv.archiveDir, 'memory', 'notes', folder);
      await fs.mkdir(folderDir, { recursive: true });
      const { ctx, page } = await openAuthedPage();
      let dismissed = false;
      page.on('dialog', async (d) => {
        dismissed = true;
        await d.dismiss().catch(() => {});
      });

      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/new/${encodeURIComponent(folder)}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(`Initial ${kind}`, { delay: 0 });
      await waitForCondition(async () => (await fs.readdir(folderDir)).some((f) => f.endsWith('.md')), `${kind}: initial note created`, 5000);

      let releaseHeld = null;
      let heldDone = false;
      const routePattern = kind === 'rename' ? '**/api/notes/move' : kind === 'filing' ? '**/api/notes/filing' : '**/api/notes/file';
      const heldStarted = new Promise((resolve) => {
        page.route(routePattern, async (route) => {
          if (kind === 'save' && route.request().method() !== 'PUT') return route.continue();
          if (heldDone) return route.continue();
          heldDone = true;
          resolve();
          await new Promise((r) => { releaseHeld = r; });
          await route.continue().catch(() => {});
        });
      });

      if (kind === 'rename') {
        await page.fill('.ns-title', `Renamed ${kind}`);
        await page.click('.sheet-end');
      } else {
        await page.keyboard.type(' mid', { delay: 0 });
      }
      await heldStarted;

      // Type while request is held, trigger reload -> Cancel ("Leave site?"), keep typing, then release held request
      await page.keyboard.type(' beforeCancel', { delay: 0 });
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await waitForCondition(() => dismissed, `${kind}: beforeunload prompt appeared and was cancelled`, 5000);
      await page.keyboard.type(' afterCancel', { delay: 0 });
      releaseHeld?.();
      await page.unroute(routePattern);

      await waitForCondition(async () => {
        const files = (await fs.readdir(folderDir)).filter((f) => f.endsWith('.md'));
        if (files.length !== 1) return false;
        const body = await fs.readFile(path.join(folderDir, files[0]), 'utf8');
        return body.includes(`Initial ${kind}`) && body.includes('beforeCancel') && body.includes('afterCancel');
      }, `${kind}: stayed in one file with all words`, 8000);

      // Pause briefly to ensure no stray beside copy is created after the held request settles
      await page.waitForTimeout(400);
      const files = (await fs.readdir(folderDir)).filter((f) => f.endsWith('.md'));
      must(files.length === 1, `${kind}: expected 1 note file after cancelling Leave site, got ${files.length}: ${files.join(', ')}`);
      await ctx.close();
    }
  });

  must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
