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

async function openAuthedPage(viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

try {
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

  browser = await launchBrowser();

  await runner.check('Notes: existing note flushes on pagehide without beforeunload and on visibilitychange hidden', async () => {
    // (1) pagehide without beforeunload
    const marker1 = 'NOTE_PAGEHIDE_' + Date.now();
    {
      const { ctx, page } = await openAuthedPage();
      await page.goto(`${srv.baseUrl}/ui/index.html#human-memory/n/Field/Quay.md`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.sheet-end', { timeout: 10000 });
      await page.click('.sheet-end');
      await page.keyboard.type(` ${marker1} mid sentence`, { delay: 8 });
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
      await page.keyboard.type(` ${marker2} hidden flush`, { delay: 8 });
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
      await page.keyboard.type(`Fresh draft ${marker3}`, { delay: 8 });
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
      await page.keyboard.type(`Morning entry ${marker1}`, { delay: 8 });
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
      await page.keyboard.type(` ${marker2}`, { delay: 8 });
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
    await page.keyboard.type(marker, { delay: 8 });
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

  await runner.check('Studio People: typed alias flushes to people.json on pagehide without beforeunload', async () => {
    const alias = 'Lantern Keeper ' + Date.now();
    const { ctx, page } = await openAuthedPage();
    await page.goto(`${srv.baseUrl}/ui/index.html#studio/${msId}/01`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AX?.state?.page?.view), { timeout: 10000 });
    await page.evaluate(() => window.AX.state.page.view.focus());
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page:not([hidden]) .pl-name', { timeout: 10000 });
    await page.click('.pl-line:has(.pl-name:text-is("Elena")) .pl-name');
    await page.waitForSelector('.people-page .pl-add', { timeout: 6000 });
    await page.fill('.people-page .pl-add', alias);
    // Close immediately without pressing Enter and without beforeunload
    await page.close({ runBeforeUnload: false });
    await ctx.close();

    await waitForCondition(async () => {
      const res = await fetch(`${srv.baseUrl}/api/manuscripts/${msId}/people?now=1`, { headers: srv.headers }).then((r) => r.json());
      const elena = (res.lines || []).find((l) => l.name === 'Elena');
      return Boolean(elena && (elena.also || []).includes(alias));
    }, 'Studio People alias saved on pagehide', 5000);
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
      await page.keyboard.type(` ${staleNote}`, { delay: 8 });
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
  });

  must(errors.length === 0, `Unexpected page errors: ${errors.join('; ')}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (srv) await srv.stop().catch(() => {});
}

process.exit(runner.finish() ? 1 : 0);
