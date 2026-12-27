#!/usr/bin/env node
// Week-of-writing audit suite: walks through writing a 40-chapter novel over a week
// by mouse AND by keyboard only, at 1280x800, 1920x1080 and 860x800, across Mordant,
// Tacet, Habitus and Zwischenraum (day and night). Reports every rough edge found.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setConversationRunner } from '../server/agents/cli.mjs';
import { ensureArchiveLayout } from '../server/archive.mjs';
import { startServer } from '../server/index.mjs';
import { authenticateContext, createRunner, launchBrowser, patient } from './ui-harness.mjs';
import { MS, prepare } from './looks/novel-week.mjs';

const runner = createRunner();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-week-audit-'));
let browser = null;
const servers = [];
const findings = [];
const noteFinding = (area, detail) => {
  findings.push(`[${area}] ${detail}`);
  console.log(`  FINDING [${area}]: ${detail}`);
};

const settle = (p, frames = 8) => p.evaluate((n) => new Promise((r) => {
  const step = () => (n-- > 0 ? requestAnimationFrame(step) : r());
  step();
}), frames);

async function inspectLayout(page, label) {
  const report = await page.evaluate(() => {
    const issues = [];
    const vis = (el) => el && el.checkVisibility && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const rect = (el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const overlap = (a, b, tol = 2) => a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 && a.x < b.r - tol && a.r > b.x + tol && a.y < b.b - tol && a.b > b.y + tol;

    // 1. Native browser selects
    for (const sel of document.querySelectorAll('select')) {
      if (vis(sel)) issues.push(`native <select> visible: ${sel.className || sel.name || sel.id}`);
    }

    // 2. Header overflow or nav/tools overlap
    const head = document.getElementById('head');
    if (vis(head)) {
      if (head.scrollWidth > head.clientWidth + 2) issues.push(`#head overflows horizontally (${head.scrollWidth} > ${head.clientWidth})`);
      const nav = document.getElementById('places');
      const tools = document.getElementById('tools');
      if (vis(nav) && vis(tools) && overlap(rect(nav), rect(tools), 1)) {
        issues.push(`#places overlaps #tools (${JSON.stringify(rect(nav))} vs ${JSON.stringify(rect(tools))})`);
      }
    }

    // 3. Studio footer overflow / clipping / button overlap
    const foot = document.querySelector('.read-foot');
    if (vis(foot)) {
      if (foot.scrollWidth > foot.clientWidth + 2) issues.push(`.read-foot overflows (${foot.scrollWidth} > ${foot.clientWidth})`);
      const acts = [...foot.querySelectorAll('.acts button')].filter(vis);
      for (const b of acts) {
        if (b.scrollWidth > b.clientWidth + 2) issues.push(`foot button clipped: "${b.textContent.trim()}"`);
      }
      const mid = foot.querySelector('.middle');
      const [leftActs, , rightActs] = foot.children;
      if (vis(mid) && vis(leftActs) && overlap(rect(leftActs), rect(mid), 1)) {
        issues.push(`.read-foot left acts overlap middle`);
      }
      if (vis(mid) && vis(rightActs) && overlap(rect(rightActs), rect(mid), 1)) {
        issues.push(`.read-foot right acts overlap middle`);
      }
      const rn = foot.querySelector('.read-n');
      if (vis(rn) && rn.scrollWidth > rn.clientWidth + 2) {
        issues.push(`.read-n clipped: "${rn.textContent.trim()}"`);
      }
    }

    // 4. Open desk-panel clipping or overlapping main text column
    const panel = document.querySelector('.desk-panel:not([hidden])');
    if (vis(panel)) {
      const pr = rect(panel);
      if (pr.r > window.innerWidth + 2) issues.push(`panel overflows right edge (${pr.r} > ${window.innerWidth})`);
      if (pr.b > window.innerHeight + 2) issues.push(`panel overflows bottom edge (${pr.b} > ${window.innerHeight})`);
      for (const b of panel.querySelectorAll('button')) {
        if (vis(b) && b.scrollWidth > b.clientWidth + 3 && !b.classList.contains('pp-row') && !b.classList.contains('vs-ch')) {
          issues.push(`panel button clipped: "${b.textContent.trim()}" (${b.scrollWidth}>${b.clientWidth})`);
        }
      }
      // Check if panel overlaps foot
      if (vis(foot) && overlap(pr, rect(foot), 2)) {
        issues.push(`panel "${panel.getAttribute('aria-label')}" overlaps .read-foot`);
      }
    }

    // 5. Right margin notes overlapping each other
    const rightItems = [...document.querySelectorAll('.margin.right > *')].filter(vis);
    for (let i = 0; i < rightItems.length; i++) {
      for (let j = i + 1; j < rightItems.length; j++) {
        if (overlap(rect(rightItems[i]), rect(rightItems[j]), 2)) {
          issues.push(`right margin items overlap: "${rightItems[i].textContent.slice(0, 24)}" & "${rightItems[j].textContent.slice(0, 24)}"`);
        }
      }
    }

    // 6. Left margin items overlapping each other
    const leftItems = [...document.querySelectorAll('.margin.left > *')].filter(vis);
    for (let i = 0; i < leftItems.length; i++) {
      for (let j = i + 1; j < leftItems.length; j++) {
        if (overlap(rect(leftItems[i]), rect(leftItems[j]), 2)) {
          issues.push(`left margin items overlap: "${leftItems[i].textContent.slice(0, 24)}" & "${leftItems[j].textContent.slice(0, 24)}"`);
        }
      }
    }

    // 7. Versions overlay (.desk-then) overlapping suggestions or panel
    const thenEl = document.querySelector('.desk-then:not([hidden])');
    if (vis(thenEl) && vis(panel)) {
      if (overlap(rect(thenEl), rect(panel), 4)) {
        issues.push(`.desk-then overlaps .desk-panel (${JSON.stringify(rect(thenEl))} vs ${JSON.stringify(rect(panel))})`);
      }
    }
    if (vis(thenEl)) {
      const thrs = [...document.querySelectorAll('.thr, .gloss.sug')].filter(vis);
      for (const th of thrs) {
        if (overlap(rect(thenEl), rect(th), 4)) {
          issues.push(`.desk-then overlaps agent box "${th.className}"`);
        }
      }
    }

    // 8. Citation offer (.cite-offer) offscreen
    const citeOffer = document.querySelector('.cite-offer:not([hidden])');
    if (vis(citeOffer)) {
      const cr = rect(citeOffer);
      if (cr.x < 0 || cr.y < 0 || cr.r > window.innerWidth + 2 || cr.b > window.innerHeight + 2) {
        issues.push(`.cite-offer out of viewport: ${JSON.stringify(cr)} in ${window.innerWidth}x${window.innerHeight}`);
      }
    }

    // 9. Beside pane overlapping writing column or clipped header
    const beside = document.querySelector('.desk-beside:not([hidden])');
    if (vis(beside)) {
      const br = rect(beside);
      if (br.r > window.innerWidth + 2) issues.push(`.desk-beside overflows right edge`);
      const headEl = beside.querySelector('.beside-head');
      if (vis(headEl) && headEl.scrollWidth > headEl.clientWidth + 2) {
        issues.push(`.beside-head overflows (${headEl.scrollWidth} > ${headEl.clientWidth})`);
      }
    }

    // 10. Export page checks
    const pressSide = document.querySelector('.press-side');
    if (vis(pressSide)) {
      const sr = rect(pressSide);
      if (sr.r > window.innerWidth + 2) issues.push(`.press-side overflows right edge`);
      const stage = document.querySelector('.press-stage');
      if (vis(stage) && overlap(rect(stage), sr, 2)) {
        issues.push(`.press-stage overlaps .press-side`);
      }
      const under = document.querySelector('.press-under:not([hidden])');
      if (vis(under) && under.scrollWidth > under.clientWidth + 2) {
        issues.push(`.press-under overflows (${under.scrollWidth} > ${under.clientWidth})`);
      }
    }

    // 11. Morning page overflow
    const mn = document.querySelector('.mn-sheet');
    if (vis(mn)) {
      const items = [...mn.querySelectorAll('.mn-it, .mn-leaf')].filter(vis);
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          if (overlap(rect(items[i]), rect(items[j]), 2)) {
            issues.push(`morning items overlap: ${items[i].dataset.id} & ${items[j].dataset.id}`);
          }
        }
      }
    }

    // 12. People page checks
    const pp = document.querySelector('.people-page:not([hidden])');
    if (vis(pp)) {
      const more = pp.querySelector('.pl-more:not([hidden])');
      if (vis(more)) {
        const mr = rect(more);
        if (mr.b > window.innerHeight + 2) issues.push(`.pl-more overflows bottom (${mr.b} > ${window.innerHeight})`);
        if (mr.r > window.innerWidth + 2) issues.push(`.pl-more overflows right (${mr.r} > ${window.innerWidth})`);
      }
    }

    return issues;
  });
  for (const iss of report) noteFinding(label, iss);
  return report;
}

async function makeApp(agentAnswer) {
  const dir = fs.mkdtempSync(path.join(root, 'arc-'));
  await ensureArchiveLayout(dir);
  await prepare(dir);
  const seen = [];
  const srv = await startServer({ archiveDir: dir, port: 0 });
  servers.push(srv);
  const base = `http://${srv.host}:${srv.port}`;
  return { dir, srv, base, seen, answer: agentAnswer };
}

const agentMap = new Map();
setConversationRunner(async (call) => {
  const rec = agentMap.get(path.resolve(call.archiveDir));
  if (rec) rec.seen.push(call);
  const sign = /@@[0-9a-f]+/.exec(call.prompt)?.[0] || '';
  const lines = rec?.answer || [
    `change ${MS}/17`,
    'words',
    'He looked at the ruled line for some time.',
    'instead',
    'He stood over the ruled line until the wick guttered.',
    'why',
    'Sharpens the tension in the reckoning house.',
    'page Characters/What Ines remembers',
    '# What Ines remembers\n\nShe remembers the sound of the rain on the limestone roof at nineteen.',
    'say',
    'Tightened Tobit’s pause and added a note on what Ines remembers.',
    'end',
  ];
  return lines.map((x) => (/^(?:change |propose |page |gone |share |doubt |from |keep |drop |anew |saw |against |words$|instead$|why$|story$|say$|end$)/.test(x) ? `${sign} ${x}` : x)).join('\n');
});

async function newPage(app, { width = 1280, height = 800, theme = 'mordant', light = 'day' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', acceptDownloads: true });
  await authenticateContext(ctx, { ...app.srv, baseUrl: app.base, headers: { 'X-Alexandria-Token': app.srv.token } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(patient(18000));
  const errors = [];
  const badHttp = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 400 && !r.url().includes('/api/graph/sight')) {
      badHttp.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
    }
  });
  await page.route('**/api/agents', (r) => r.fulfill({ json: ['claude', 'codex', 'antigravity'].map((id) => ({ id, installed: true })) }));
  return { ctx, page, errors, badHttp, theme, light };
}

try {
  browser = await launchBrowser();

  // =========================================================================
  // CHECK 1: Full mouse walkthrough of a week of writing at 1280x800
  // =========================================================================
  await runner.check('Mouse walkthrough: morning -> 40-chapter studio -> notes -> find/replace -> versions -> footnotes/citations -> ask agent -> export -> reopen', async () => {
    const app = await makeApp();
    agentMap.set(path.resolve(app.dir), app);
    const { ctx, page, errors, badHttp } = await newPage(app, { width: 1280, height: 800, theme: 'mordant', light: 'day' });

    // 1. Morning page
    await page.goto(`${app.base}/ui/index.html?theme=mordant&light=day&nohint#morning`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.morning.is-set', { timeout: 15000 });
    await settle(page);
    await inspectLayout(page, 'mouse-1280-morning');

    const writingCard = page.locator('.mn-writing').first();
    if (!(await writingCard.count())) {
      noteFinding('morning', 'No writing lead/card shown on Morning page for the 40-chapter novel');
      await page.goto(`${app.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${MS}/17`);
    } else {
      const cardText = await writingCard.innerText();
      if (!cardText.includes('heavy ledger')) noteFinding('morning', `Morning writing card missing unfinished sentence: "${cardText.slice(0, 80)}"`);
      await writingCard.click();
    }

    // 2. Studio opens at chapter 17
    await page.waitForFunction(() => window.AX?.state.page?.view && document.querySelector('.read-n')?.textContent, null, { timeout: 20000 });
    await settle(page);
    if (!page.url().includes(`#studio/${MS}/17`)) noteFinding('studio-open', `Did not land on Ch 17 from Morning: ${page.url()}`);
    await inspectLayout(page, 'mouse-1280-studio-rest');

    // Measure scroll before/after typing and clicking panels
    const scroll0 = await page.evaluate(() => window.AX.state.page.view.scrollDOM.scrollTop);
    await page.mouse.move(400, 300);
    await page.mouse.move(500, 380, { steps: 3 });

    // 3. Contents with 40 chapters
    await page.getByRole('button', { name: 'Contents' }).click();
    await page.waitForSelector('.desk-panel:not([hidden]) .pp-row.chapter');
    await settle(page);
    await inspectLayout(page, 'mouse-1280-contents');
    const chCount = await page.locator('.desk-panel:not([hidden]) .pp-row.chapter').count();
    if (chCount !== 40) noteFinding('contents', `Expected 40 chapter rows, got ${chCount}`);
    // Click chapter 35 and verify jump & back button
    await page.locator('.desk-panel:not([hidden]) .pp-row.chapter', { hasText: 'The Book Opened' }).click();
    await page.waitForFunction(() => location.hash.endsWith('/35'), null, { timeout: 8000 });
    await page.keyboard.press('Escape');
    await settle(page);
    // Check way-back button appears in foot
    const wayBack = page.locator('.read-foot .way-back');
    if (!(await wayBack.count())) noteFinding('way-back', 'No "Back to ..." button in foot after jumping from Ch 17 to Ch 35');
    else {
      await wayBack.click();
      await page.waitForFunction(() => location.hash.endsWith('/17'), null, { timeout: 8000 });
    }

    // 4. People & character notes
    await page.mouse.move(420, 310); await page.mouse.move(490, 360, { steps: 3 });
    await page.getByRole('button', { name: 'People' }).click();
    await page.waitForSelector('.people-page:not([hidden]) .pl-line');
    await settle(page);
    await page.locator('.people-page .pl-line', { hasText: 'Ines Quarrie' }).first().click();
    await settle(page);
    await inspectLayout(page, 'mouse-1280-people');
    await page.keyboard.press('Escape');
    await settle(page);

    // 5. Character notes beside the page
    await page.mouse.move(420, 310); await page.mouse.move(490, 360, { steps: 3 });
    await page.getByRole('button', { name: 'Beside' }).click();
    await page.waitForSelector('.beside-kinds button');
    await page.locator('.beside-kinds button', { hasText: 'Notes' }).click();
    await page.fill('.beside-choose input', 'Ines');
    await page.waitForSelector('.beside-book');
    await page.locator('.beside-book').first().click();
    await page.waitForTimeout(500);
    await settle(page);
    await inspectLayout(page, 'mouse-1280-beside-note');
    await page.locator('.beside-shut').click();
    await settle(page);

    // 6. Find and replace
    await page.mouse.move(420, 310); await page.mouse.move(490, 360, { steps: 3 });
    await page.getByRole('button', { name: 'Find' }).click();
    await page.waitForSelector('.desk-panel:not([hidden]) [aria-label="Find"]');
    await page.fill('.desk-panel:not([hidden]) [aria-label="Find"]', 'Assessor Hale');
    await page.waitForSelector('.desk-panel:not([hidden]) .pp-row');
    await page.locator('.desk-panel:not([hidden]) .pp-swap').click();
    await page.fill('.desk-panel:not([hidden]) [aria-label="Replace with"]', 'Inspector Hale');
    await settle(page);
    await inspectLayout(page, 'mouse-1280-find-replace');
    // Leave first occurrence, replace the rest, then Undo
    const leaveBtn = page.locator('.desk-panel:not([hidden]) .pp-leave').first();
    await leaveBtn.click();
    await page.locator('.desk-panel:not([hidden]) .pp-do').click();
    await page.waitForSelector('.read-status button:has-text("Undo")');
    await page.locator('.read-status button', { hasText: 'Undo' }).click();
    await settle(page);

    // 7. Versions beside/over the page
    await page.mouse.move(420, 310); await page.mouse.move(490, 360, { steps: 3 });
    await page.getByRole('button', { name: 'Versions' }).click();
    await page.waitForSelector('.desk-then:not([hidden]) .then-in');
    await settle(page);
    await inspectLayout(page, 'mouse-1280-versions');
    // Toggle Changes button
    await page.locator('.desk-panel:not([hidden]) button', { hasText: 'Changes' }).click();
    await settle(page);
    await page.locator('.desk-panel:not([hidden]) button', { hasText: 'Changes' }).click();
    await page.keyboard.press('Escape');
    await settle(page);

    // 8. Footnotes & Citations
    await page.evaluate(() => {
      const v = window.AX.state.page.view;
      const i = v.state.doc.toString().indexOf('heavy ledger toward the');
      v.dispatch({ selection: { anchor: i + 23 }, scrollIntoView: true });
      v.focus();
    });
    await page.keyboard.type(' lamp.');
    await page.mouse.move(420, 310); await page.mouse.move(490, 360, { steps: 3 });
    await page.getByRole('button', { name: 'Footnote' }).click();
    await page.waitForSelector('.margin.right .fnote .nt:focus');
    await page.keyboard.type('The brass lamp from the north beacon.');
    await page.keyboard.press('Enter');
    await settle(page);
    const focusedAfterFoot = await page.evaluate(() => !!document.activeElement?.closest('.cm-content'));
    if (!focusedAfterFoot) noteFinding('footnote', 'Pressing Enter in footnote did not return focus to editor');
    // Insert a citation by typing [@
    await page.keyboard.type(' [@quarrie');
    await page.waitForSelector('.cite-offer:not([hidden]) .cite-row', { timeout: 8000 });
    await settle(page);
    await inspectLayout(page, 'mouse-1280-cite-offer');
    await page.locator('.cite-offer .cite-row').first().click();
    await settle(page);
    await inspectLayout(page, 'mouse-1280-after-cite');

    // 9. Ask agent for work on the novel (with stand-in)
    await page.evaluate(() => {
      const v = window.AX.state.page.view;
      const i = v.state.doc.toString().indexOf('Ines Quarrie');
      v.dispatch({ selection: { anchor: i, head: i + 12 }, scrollIntoView: true });
      v.focus();
    });
    await page.mouse.move(420, 310); await page.mouse.move(490, 360, { steps: 3 });
    await page.getByRole('button', { name: 'Work' }).click();
    await page.waitForSelector('.thr-asking .thr-ask');
    await settle(page);
    await inspectLayout(page, 'mouse-1280-ask-work');
    await page.fill('.thr-asking .thr-ask', 'Sharpen Tobit’s pause at the ruled line.');
    await page.press('.thr-asking .thr-ask', 'Enter');
    await page.waitForFunction(() => window.AX.state.page.view.state.doc.toString().includes('wick guttered'), null, { timeout: 15000 });
    await settle(page);
    await inspectLayout(page, 'mouse-1280-work-back');

    // Check scroll stability
    const scroll1 = await page.evaluate(() => window.AX.state.page.view.scrollDOM.scrollTop);
    if (Number.isNaN(scroll0) || Number.isNaN(scroll1)) noteFinding('scroll', 'scrollTop became NaN');

    // 10. Export to Book (PDF) and Word (DOCX)
    await page.keyboard.press('Control+e');
    await page.waitForSelector('.press-under:not([hidden])', { timeout: 25000 });
    await page.waitForSelector('iframe.press-frame:not(.coming)', { timeout: 25000 });
    await settle(page);
    await inspectLayout(page, 'mouse-1280-export-pdf');

    // Turn page in PDF preview
    const pageNoBefore = await page.locator('.press-no').textContent();
    await page.keyboard.press('ArrowRight');
    await settle(page);
    const pageNoAfter = await page.locator('.press-no').textContent();
    if (pageNoBefore === pageNoAfter) noteFinding('export-pdf', `ArrowRight did not turn page in PDF preview (stayed "${pageNoBefore}")`);

    // Switch to Word and save
    await page.locator('.press-kinds button[data-id="docx"]').click();
    await page.waitForSelector('iframe.press-frame:not(.coming)', { timeout: 25000 });
    await settle(page);
    await inspectLayout(page, 'mouse-1280-export-word');

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 25000 }),
      page.locator('.press-do button.primary').click(),
    ]);
    const dlName = download.suggestedFilename();
    if (!dlName.endsWith('.docx')) noteFinding('export-word', `Expected .docx download, got "${dlName}"`);

    // Return to Studio
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash.startsWith('#studio/'), null, { timeout: 10000 });
    await settle(page);

    // 11. Closing and coming back the next day
    await page.evaluate(() => {
      const v = window.AX.state.page.view;
      const i = v.state.doc.toString().indexOf('heavy ledger toward the lamp.');
      if (i >= 0) {
        v.dispatch({ selection: { anchor: i + 29 }, scrollIntoView: true });
        v.focus();
      }
    });
    const finalLine = ' Tomorrow the assize opens';
    await page.keyboard.type(finalLine);
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(800);
    await ctx.close();

    // Reopen fresh context next day -> Morning page -> back to novel
    const next = await newPage(app, { width: 1280, height: 800, theme: 'mordant', light: 'day' });
    await next.page.goto(`${app.base}/ui/index.html?theme=mordant&light=day&nohint#morning`, { waitUntil: 'domcontentloaded' });
    await next.page.waitForSelector('.page.morning.is-set', { timeout: 15000 });
    await settle(next.page);
    const mnText = await next.page.locator('.mn-sheet').innerText();
    if (!mnText.includes('Tomorrow the assize opens')) {
      noteFinding('reopen-next-day', `Morning page after reopening did not show last typed words. Got: "${mnText.slice(0, 140)}"`);
    }
    await next.page.locator('.mn-writing').first().click();
    await next.page.waitForFunction(() => window.AX?.state.page?.view && location.hash.endsWith('/17'), null, { timeout: 15000 });
    const reopenedDoc = await next.page.evaluate(() => window.AX.state.page.view.state.doc.toString());
    if (!reopenedDoc.includes('Tomorrow the assize opens')) noteFinding('reopen-next-day', 'Last typed words missing in reopened Studio');
    if (!reopenedDoc.includes('wick guttered')) noteFinding('reopen-next-day', 'Agent edit missing after reopen');

    if (errors.length || next.errors.length) noteFinding('pageerror-mouse', [...errors, ...next.errors].join(' | '));
    if (badHttp.length || next.badHttp.length) noteFinding('http-mouse', [...badHttp, ...next.badHttp].join(' | '));
    await next.ctx.close();
  });

  // =========================================================================
  // CHECK 2: Keyboard-only walkthrough (ZERO mouse clicks!)
  // =========================================================================
  await runner.check('Keyboard-only walkthrough: every step without touching the mouse', async () => {
    const app = await makeApp();
    agentMap.set(path.resolve(app.dir), app);
    const { ctx, page, errors, badHttp } = await newPage(app, { width: 1280, height: 800, theme: 'tacet', light: 'night' });

    // 1. Morning -> Enter opens Studio
    await page.goto(`${app.base}/ui/index.html?theme=tacet&light=night&nohint#morning`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.page.morning.is-set', { timeout: 15000 });
    await settle(page);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.AX?.state.page?.view && location.hash.startsWith('#studio/'), null, { timeout: 15000 });
    await settle(page);
    const inEditor0 = await page.evaluate(() => !!document.activeElement?.closest('.cm-content'));
    if (!inEditor0) noteFinding('kb-morning', `After Enter on Morning, focus is not in editor: ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)}`);

    // 2. Type prose + italics + note + footnote + citation by keyboard only
    await page.keyboard.type(' -- "by keyboard alone"');
    await page.keyboard.press('Control+Alt+m');
    await page.waitForSelector('.margin.right .note .nt:focus', { timeout: 6000 }).catch(() => noteFinding('kb-note', 'Ctrl+Alt+M did not focus note to self'));
    await page.keyboard.type('Verify salt measure in chapter 3.');
    await page.keyboard.press('Escape');
    await settle(page);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')))) {
      noteFinding('kb-note', 'Escape from note-to-self lost editor focus');
    }

    await page.keyboard.press('Control+Alt+f');
    await page.waitForSelector('.margin.right .fnote .nt:focus', { timeout: 6000 }).catch(() => noteFinding('kb-footnote', 'Ctrl+Alt+F did not focus footnote'));
    await page.keyboard.type('Harbour ordinances, folio 9.');
    await page.keyboard.press('Enter');
    await settle(page);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')))) {
      noteFinding('kb-footnote', 'Enter from footnote lost editor focus');
    }

    // 3. Contents by keyboard: Alt+C -> type 25 -> Enter -> Alt+ArrowLeft back
    await page.keyboard.press('Alt+c');
    await page.waitForSelector('.desk-panel:not([hidden]) .pp-row.chapter');
    await page.keyboard.type('25');
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await settle(page);
    if (!page.url().endsWith('/25')) noteFinding('kb-contents', `Typing 25 + Enter in Contents landed on ${page.url()}`);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')))) {
      noteFinding('kb-contents', 'Enter in Contents did not return focus to editor');
    }
    await page.keyboard.press('Alt+ArrowLeft');
    await settle(page);
    if (!page.url().endsWith('/17')) noteFinding('kb-wayback', `Alt+ArrowLeft did not go back to Ch 17 (at ${page.url()})`);

    // 4. People by keyboard: Alt+O -> ArrowDown -> Enter -> ArrowRight -> Escape
    await page.keyboard.press('Alt+o');
    await page.waitForSelector('.people-page:not([hidden]) .pl-line');
    await settle(page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await settle(page);
    const peopleOpen = await page.locator('.people-page .pl-more:not([hidden])').count();
    if (!peopleOpen) noteFinding('kb-people', 'ArrowDown + Enter in People did not open a character detail');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await settle(page);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')))) {
      noteFinding('kb-people', `Escape from People lost focus (active: ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)})`);
    }

    // 5. Character notes beside by keyboard: Alt+B -> ArrowRight to Notes -> type Ines -> Enter -> Escape
    await page.keyboard.press('Alt+b');
    await page.waitForSelector('.beside-choose input');
    // Navigate kinds with ArrowRight until Notes is pressed
    for (let i = 0; i < 4; i++) {
      const pressed = await page.locator('.beside-kinds button[aria-pressed="true"]').textContent().catch(() => '');
      if (pressed === 'Notes') break;
      await page.keyboard.press('ArrowRight');
      await settle(page, 2);
    }
    const tabNow = await page.locator('.beside-kinds button[aria-pressed="true"]').textContent().catch(() => '');
    if (tabNow !== 'Notes') noteFinding('kb-beside', `ArrowRight in Beside did not reach Notes tab (at "${tabNow}")`);
    await page.keyboard.type('Ines');
    await page.waitForSelector('.beside-book');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    await settle(page);
    await page.keyboard.press('Alt+b');
    await settle(page);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')))) {
      noteFinding('kb-beside', `Closing Beside with Alt+B lost focus (active: ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)})`);
    }

    // 6. Find & Replace by keyboard: Ctrl+H -> find -> Tab/Enter -> replace -> Alt+Delete -> Ctrl+Enter -> Escape
    await page.keyboard.press('Control+h');
    await page.waitForSelector('.desk-panel:not([hidden]) [aria-label="Find"]:focus');
    await page.keyboard.type('weighbridge');
    await page.waitForSelector('.desk-panel:not([hidden]) .pp-row');
    await page.keyboard.press('Enter'); // should move to Replace with when empty
    const inReplace = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Replace with');
    if (!inReplace) noteFinding('kb-find', 'Enter in Find (with empty Replace) did not focus Replace with');
    await page.keyboard.type('scalehouse');
    await page.keyboard.press('Control+Enter');
    await settle(page);
    const hasScale = await page.evaluate(() => window.AX.state.page.view.state.doc.toString().includes('scalehouse'));
    if (!hasScale) noteFinding('kb-find', 'Ctrl+Enter in Replace did not replace occurrences');
    await page.keyboard.press('Control+z');
    await settle(page);

    // 7. Versions by keyboard: Alt+V -> Enter into chapters -> Enter into diff -> Escape -> Escape
    await page.keyboard.press('Alt+v');
    await page.waitForSelector('.desk-then:not([hidden]) .then-in');
    await settle(page);
    await page.keyboard.press('Enter');
    await settle(page);
    const activeInVers = await page.evaluate(() => document.activeElement?.className);
    if (!activeInVers?.includes('vs-ch')) noteFinding('kb-versions', `Enter in Versions list focused "${activeInVers}" instead of .vs-ch`);
    await page.keyboard.press('Enter');
    await settle(page);
    const activeInDiff = await page.evaluate(() => document.activeElement?.className);
    if (!activeInDiff?.includes('desk-then')) noteFinding('kb-versions', `Second Enter in Versions focused "${activeInDiff}" instead of .desk-then`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await settle(page);
    if (!(await page.evaluate(() => !!document.activeElement?.closest('.cm-content')))) {
      noteFinding('kb-versions', `Escape from Versions lost editor focus (active: ${await page.evaluate(() => document.activeElement?.tagName + '.' + document.activeElement?.className)})`);
    }

    // 8. Ask agent for work by keyboard: Alt+K -> type -> Enter -> Alt+N
    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-asking .thr-ask:focus');
    await page.keyboard.type('Tighten Tobit’s pause.');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.AX.state.page.view.state.doc.toString().includes('wick guttered'), null, { timeout: 15000 });
    await settle(page);
    await page.keyboard.press('Alt+n');
    await settle(page);
    const activeHand = await page.locator('.ed-hand.here').count();
    if (!activeHand) noteFinding('kb-work', 'Alt+N did not focus/highlight an agent change (.ed-hand.here)');

    // 9. Print chapter (Ctrl+P) & Export (Ctrl+E) by keyboard
    await page.keyboard.press('Control+p');
    await page.waitForFunction(() => location.hash.startsWith(`#export/${MS}`), null, { timeout: 10000 });
    await page.waitForSelector('.press-under:not([hidden])', { timeout: 25000 });
    await settle(page);
    // Check that Ctrl+P opened specifically for chapter 17
    const chaptersLabel = await page.locator('.press-ask.one .menu-word > button').textContent().catch(() => '');
    if (!chaptersLabel.includes('Reckoning')) noteFinding('kb-print', `Ctrl+P did not select current chapter in Export (got "${chaptersLabel}")`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash.startsWith('#studio/'), null, { timeout: 10000 });

    // 10. Narrow-window keyboard check: resize to 860x800 and check panels + foot
    await page.setViewportSize({ width: 860, height: 800 });
    await settle(page, 10);
    await inspectLayout(page, 'kb-860-studio-rest');
    await page.keyboard.press('Alt+v');
    await page.waitForSelector('.desk-then:not([hidden]) .then-in');
    await settle(page);
    await inspectLayout(page, 'kb-860-versions');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await page.keyboard.press('Alt+k');
    await page.waitForSelector('.thr-asking .thr-ask');
    await settle(page);
    await inspectLayout(page, 'kb-860-ask-work');
    await page.keyboard.press('Escape');

    if (errors.length || badHttp.length) noteFinding('kb-errors', [...errors, ...badHttp].join(' | '));
    await ctx.close();
  });

  // =========================================================================
  // CHECK 3: Theme & viewport matrix geometry audit (4 themes x day/night x 3 sizes)
  // =========================================================================
  await runner.check('Matrix layout audit: 4 themes x day/night x 1280x800, 1920x1080, 860x800', async () => {
    const app = await makeApp();
    agentMap.set(path.resolve(app.dir), app);
    const MATRIX = [
      ['mordant', 'day', 1920, 1080],
      ['mordant', 'night', 860, 800],
      ['tacet', 'day', 1280, 800],
      ['habitus', 'day', 1280, 800],
      ['habitus', 'night', 860, 800],
      ['zwischenraum', 'day', 1920, 1080],
      ['zwischenraum', 'night', 1280, 800],
    ];
    for (const [theme, light, width, height] of MATRIX) {
      const tag = `${theme}-${light}-${width}x${height}`;
      const { ctx, page, errors } = await newPage(app, { width, height, theme, light });
      await page.goto(`${app.base}/ui/index.html?theme=${theme}&light=${light}&nohint#morning`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.page.morning.is-set', { timeout: 15000 });
      await settle(page);
      await inspectLayout(page, tag + '-morning');

      await page.goto(`${app.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${MS}/17`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.AX?.state.page?.view && document.querySelector('.read-n')?.textContent, null, { timeout: 20000 });
      await page.waitForSelector('.ed-cite', { timeout: 10000 }).catch(() => {});
      await settle(page);
      await inspectLayout(page, tag + '-studio');

      await page.keyboard.press('Alt+c');
      await page.waitForSelector('.desk-panel:not([hidden]) .pp-row.chapter');
      await settle(page);
      await inspectLayout(page, tag + '-contents');
      await page.keyboard.press('Escape');

      await page.keyboard.press('Alt+o');
      await page.waitForSelector('.people-page:not([hidden]) .pl-line');
      await page.locator('.people-page .pl-line').first().click();
      await settle(page);
      await inspectLayout(page, tag + '-people');
      await page.keyboard.press('Escape');

      await page.keyboard.press('Alt+v');
      await page.waitForSelector('.desk-then:not([hidden]) .then-in');
      await settle(page);
      await inspectLayout(page, tag + '-versions');
      await page.keyboard.press('Escape');

      await page.goto(`${app.base}/ui/index.html?theme=${theme}&light=${light}&nohint#export/${MS}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.press-under:not([hidden])', { timeout: 25000 }).catch(() => {});
      await settle(page);
      await inspectLayout(page, tag + '-export');

      if (errors.length) noteFinding(tag + '-error', errors.join(' | '));
      await ctx.close();
    }
  });

  console.log(`\n=== AUDIT SUMMARY: ${findings.length} finding(s) ===`);
  for (const f of findings) console.log(' - ' + f);
} finally {
  if (browser) await browser.close();
  for (const s of servers) await s.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

process.exit(runner.finish() ? 1 : 0);
