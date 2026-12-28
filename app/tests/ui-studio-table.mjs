// Studio Dashboard (#studio/<id>/table): head links, primary Write button (Proof cobalt),
// flush writing-day marks, click-to-caret, first-letter typing, clickable Changes/Open with
// one-key put-away & Step back, chapter reorder (drag + keyboard) & + new chapter,
// calm single-chapter layout, zero-jump slow notes stream, and 1280/1920/2560 layouts.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

const dayAgo = (n) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const dayLine = (daysAgo, written) => {
  const day = dayAgo(daysAgo);
  return JSON.stringify({ id: `${day}-test`, day, written, out: 0, from: `${day}T09:00:00.000Z`, at: `${day}T11:30:00.000Z` });
};

async function openTable(a, msId = t.MS, { theme = 'proof', light = 'night', width = 1920, height = 1080 } = {}) {
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width, height });
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&light=${light}&nohint#studio/${msId}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-table .tb-open-sheet');
  await p.evaluate(() => document.fonts.ready);
  return p;
}

await check('head links, Proof cobalt primary Write, flush days bars, click-to-caret and first-letter typing', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.\n\n<!-- ask Check the tide date at Candlemas -->\n\nShe folded the brass rule.' },
      { n: 2, title: 'The Salt Tally', text: 'Hale lifted the third sluice before noon.\n\nLeave the ledger open across the flats.' },
      { n: 3, title: 'Night Watch', text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'drafted',
    plan: 'Let the bailiffs watch Ines fold the brass rule.',
    questions: ['Did Hale tell Corviston before noon?', 'Who holds the second key?'],
  });
  writeFile(a.dir, 'memory/notes/Salt Notes/Ines.md', '# Ines\nParish assessor.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Salt Notes'] });
  const today = dayAgo(0);
  writeFile(a.dir, `manuscripts/${t.MS}/days/${today.slice(0, 4)}.jsonl`, `${dayLine(2, 620)}\n${dayLine(0, 480)}\n`);
  writeFile(a.dir, `manuscripts/${t.MS}/suggestions.json`, JSON.stringify([
    { id: 's-0001', chapter: 2, state: 'open', agent: 'claude', from: 'word', words: 'third sluice', instead: 'stone apron', why: 'Check whether the bailiffs wait on the apron.', date: new Date().toISOString() },
  ]));

  const p = await openTable(a, t.MS, { theme: 'proof', light: 'night' });
  await p.waitForSelector('.tb-going .tb-days-svg');
  await p.waitForSelector('.tb-changes .tb-ledger-row');
  await p.waitForSelector('.tb-open-marks .tb-ledger-row');

  // 1. Head links all present with real routes
  const ways = await p.locator('.tb-ways .tb-way').evaluateAll((els) => els.map((e) => [e.textContent, e.getAttribute('href')]));
  equal(ways.map(([w]) => w), ['People', 'Notes', 'Sources', 'Versions', 'Questions', 'Export'], 'all six head links shown');
  ok(ways[0][1].includes('?panel=people'), 'People opens panel=people');
  ok(ways[1][1].includes('#human-memory/f/Salt%20Notes'), 'Notes opens book folder');
  ok(ways[2][1].includes('?panel=sources'), 'Sources opens panel=sources');
  ok(ways[3][1].includes('?panel=versions'), 'Versions opens panel=versions');
  equal(ways[4][1], `#questions/${t.MS}`, 'Questions leads to the book');
  equal(ways[5][1], `#export/${t.MS}`, 'Export leads to book export');

  // 2. Write is the shared .primary button in Proof cobalt
  const writeStyle = await p.locator('.tb-write-btn.primary').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, text: el.textContent.trim() };
  });
  equal(writeStyle.text, 'Write', 'primary Write button label');
  equal(writeStyle.bg, 'rgb(43, 59, 217)', 'Proof primary button uses cobalt');

  // 3. Flush left edge on Days SVG + full column width
  const align = await p.evaluate(() => {
    const svg = document.querySelector('.tb-days-svg').getBoundingClientRect();
    const line = document.querySelector('.tb-going-line').getBoundingClientRect();
    return { dx: Math.abs(svg.left - line.left), dw: Math.abs(svg.width - line.width) };
  });
  ok(align.dx <= 2 && align.dw <= 2, `days bars flush with sentence (dx=${align.dx}, dw=${align.dw})`);

  // 4. One-key put-away (Delete) + opaque key digest + Step back (Ctrl+Z)
  const beforeOpen = await p.locator('.tb-open-marks .tb-ledger-row').count();
  await p.locator('.tb-open-marks .tb-ledger-row').first().focus();
  await p.keyboard.press('Delete');
  await p.waitForFunction((n) => document.querySelectorAll('.tb-open-marks .tb-ledger-row').length === n - 1, beforeOpen);
  const storedDismissed = await p.evaluate((id) => window.localStorage.getItem('ax:table.dismissed.' + id) || '', t.MS);
  ok(!storedDismissed.includes('Corviston') && !storedDismissed.includes('Candlemas'), 'dismissal storage keeps opaque keys only');
  ok(await p.locator('.tb-status .tb-status-undo').isVisible(), 'Step back offered after put-away');
  await p.keyboard.press('Control+z');
  await p.waitForFunction((n) => document.querySelectorAll('.tb-open-marks .tb-ledger-row').length === n, beforeOpen);

  // 4b. Clicking two distinct plan questions under Open selects each question in the plan card
  await p.locator('.tb-open-marks .tb-ledger-row', { hasText: 'second key' }).click();
  await p.waitForSelector('.tb-plan-card .tb-card-q[data-q-index="1"].is-lit');
  await p.locator('.tb-open-marks .tb-ledger-row', { hasText: 'Corviston' }).click();
  await p.waitForSelector('.tb-plan-card .tb-card-q[data-q-index="0"].is-lit');

  // 5. Clicking a suggestion row opens that chapter with exact suggestion item ID
  const sugRow = p.locator('.tb-changes .tb-ledger-row', { hasText: 'bailiffs' });
  ok((await sugRow.textContent()).includes('Ch. 2'), 'suggestion row reads real chapter field');
  ok((await sugRow.getAttribute('href')).includes('item=s-0001'), 'suggestion row carries item id');
  await sugRow.click();
  await p.waitForSelector('.writing-page .cm-content');
  // The editor normalizes the URL as soon as it saves the caret.
  await p.waitForSelector('.sug.here[data-id="s-0001"]');
  ok(p.url().includes('#studio/' + t.MS + '/02'), 'suggestion opens exact chapter and item');

  // 6. Alt+M returns to Table; cancelled load before leaving to Library does not inject a letter on a later visit
  await p.keyboard.press('Alt+m');
  await p.waitForSelector('.page.studio-table .tb-open-sheet');
  let releaseSlowDraft;
  const slowDraft = new Promise((r) => { releaseSlowDraft = r; });
  await p.route(`**/api/manuscripts/${t.MS}/draft`, async (r) => {
    if (r.request().method() === 'GET') await slowDraft;
    await r.continue();
  });
  await p.keyboard.press('Q');
  await p.evaluate(() => { window.location.hash = '#library'; });
  await p.waitForSelector('.page.library');
  releaseSlowDraft();
  await p.unroute(`**/api/manuscripts/${t.MS}/draft`);
  await p.evaluate((id) => { window.location.hash = `#studio/${id}/02?line=1`; }, t.MS);
  await p.waitForSelector('.writing-page .cm-content');
  const afterCancel = await p.evaluate(() => window.AX?.state?.page?.view?.state?.doc?.toString() || '');
  ok(!afterCancel.includes('QHale') && !afterCancel.includes('flats.Q'), 'cancelled load does not inject stale letter');

  // 7. Alt+M returns to Table; typing a first letter enters the open chapter at the end
  await p.keyboard.press('Alt+m');
  await p.waitForSelector('.page.studio-table .tb-open-sheet');
  await p.keyboard.press('Z');
  await p.waitForSelector('.writing-page .cm-content');
  await p.waitForFunction(() => window.AX?.state?.page?.view?.state?.doc?.toString()?.includes('flats.Z'));
  await p.close();
});

await check('chapter keyboard reorder + Step back, quiet + new chapter, calm single-chapter book, zero-jump slow notes, and 1280/1920/2560', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'First chapter words.' },
      { n: 2, title: 'Low Water', text: 'Second chapter words.' },
      { n: 3, title: 'The Tally', text: 'Third chapter words.' },
    ],
  });
  const today = dayAgo(0);
  writeFile(a.dir, `manuscripts/${t.MS}/days/${today.slice(0, 4)}.jsonl`, `${dayLine(0, 320)}\n`);
  writeFile(a.dir, 'memory/notes/Salt Notes/Ines.md', '# Ines\nAssessor.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Salt Notes'] });

  // Zero-jump test: hold /api/studio/notes for 800ms and verify open sheet box does not shift when it arrives
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  let releaseNotes;
  const held = new Promise((r) => { releaseNotes = r; });
  await p.route('**/api/studio/notes', async (r) => { await held; await r.continue(); });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-table .tb-open-sheet');
  const boxBefore = await p.locator('.tb-open-sheet').boundingBox();
  releaseNotes();
  await p.waitForSelector('.tb-changes .tb-ledger-row');
  const boxAfter = await p.locator('.tb-open-sheet').boundingBox();
  equal(Math.round(boxBefore.x), Math.round(boxAfter.x), 'open sheet x stays fixed');
  equal(Math.round(boxBefore.width), Math.round(boxAfter.width), 'open sheet width stays fixed (zero jump)');
  await p.unroute('**/api/studio/notes');

  // A longer book keeps the open chapter in the ordered spread.
  // Here the current sheet is shown only once, beside its neighbours.
  // Keyboard reorder (Alt+ArrowRight) + Step back
  await p.locator('.tb-sheet[data-n="1"] .tb-sheet-open, .tb-open-sheet[data-n="1"] .tb-open-hit').focus();
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForFunction(() => document.querySelector('[data-n="1"] :is(.tb-sheet-no, .tb-folio-no)')?.textContent.trim() === '2');
  equal(a.meta().chapters.map((c) => c.n), [2, 1, 3], 'reorder persisted to archive');
  await p.keyboard.press('Control+z');
  await p.waitForFunction(() => document.querySelector('[data-n="1"] :is(.tb-sheet-no, .tb-folio-no)')?.textContent.trim() === '1');

  // Quiet + adds a new chapter
  await p.click('.tb-add-chapter');
  await p.waitForFunction(() => document.querySelectorAll('.tb-sheet, .tb-open-sheet').length === 4);
  equal(a.meta().chapters.length, 4, 'new chapter saved');

  // 1280x800, 1920x1080, and 2560x1440: zero horizontal overflow and zero overlap between ledger and footer
  for (const [w, h] of [[1280, 800], [1920, 1080], [2560, 1440]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(120);
    const geom = await p.evaluate(() => {
      const page = document.querySelector('.page.studio-table');
      const grid = document.querySelector('.tb-dash-grid').getBoundingClientRect();
      const foot = document.querySelector('.tb-projects-foot').getBoundingClientRect();
      return { overflowX: page.scrollWidth - page.clientWidth, gap: Math.round(foot.top - grid.bottom) };
    });
    ok(geom.overflowX <= 2, `${w}x${h} no horizontal overflow (${geom.overflowX})`);
    ok(geom.gap >= 0, `${w}x${h} footer stays below grid without overlap (gap=${geom.gap})`);
  }
  await p.close();

  // Calm single-chapter book with no plan, no goal, no days, no agents (and quiet + still reachable)
  const solo = await t.archive({
    title: 'White Ground',
    chapters: [{ n: 1, title: 'Low Water', text: 'White ground held the frost until mid-morning.' }],
  });
  const p2 = await openTable(solo, t.MS, { theme: 'legenda', light: 'night' });
  ok(await p2.locator('.page.studio-table.is-single-chapter').isVisible(), 'single-chapter state active');
  equal(await p2.locator('.tb-spread').count(), 0, 'no duplicate chapter card for solo chapter');
  ok(await p2.locator('.tb-ledger').isHidden(), 'empty ledger hidden cleanly');
  ok(await p2.locator('.tb-add-chapter').isVisible(), 'solo chapter can add chapter 2');
  await p2.close();

  // Multi-part operations: + in Part 1 stays in Part 1, Alt+ArrowRight within Part 1 stays in Part 1, and prologue + 1 part shows both tabs
  const parted = await t.archive({
    title: 'The Salt Assize',
    parts: [{ n: 1, title: 'Part I' }, { n: 2, title: 'Part II' }],
    chapters: [
      { n: 1, title: 'Alpha', part: 1, text: 'First words.' },
      { n: 2, title: 'Beta', part: 1, text: 'Second words.' },
      { n: 3, title: 'Gamma', part: 2, text: 'Third words.' },
    ],
  });
  const p3 = await openTable(parted, t.MS, { theme: 'mordant', light: 'day' });
  await p3.locator('.tb-part-tab', { hasText: 'Part I' }).first().click();
  await p3.locator('.tb-sheet[data-n="1"] .tb-sheet-open').focus();
  await p3.keyboard.press('Alt+ArrowRight');
  await p3.waitForFunction(() => [...document.querySelectorAll('.tb-sheet')].map((e) => e.dataset.n).join(',') === '2,1');
  equal(parted.meta().chapters.map((c) => [c.n, c.part]), [[2, 1], [1, 1], [3, 2]], 'Alt+Right stays in Part I');
  await p3.click('.tb-add-chapter');
  await p3.waitForFunction(() => document.querySelectorAll('.tb-sheet').length === 3);
  equal(parted.meta().chapters.map((c) => c.part), [1, 1, 1, 2], '+ in Part I inserts cleanly inside Part I');
  await p3.close();

  const prologued = await t.archive({
    title: 'Prologue Book',
    parts: [{ n: 1, title: 'Part I' }],
    chapters: [
      { n: 1, title: 'Prologue', part: null, text: 'Before the flood.' },
      { n: 2, title: 'Chapter One', part: 1, text: 'After the flood.' },
    ],
  });
  // Start stopped in Part I (ch=2), switch to Opening, add a chapter there, and switch back to Part I
  const p4 = t.watch(await (await t.context()).newPage());
  await p4.setViewportSize({ width: 1920, height: 1080 });
  await p4.goto(`${prologued.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table?ch=2`, { timeout: 45000 });
  await p4.waitForSelector('.page.studio-table .tb-part-tab');
  equal(await p4.locator('.tb-part-tab').count(), 2, 'prologue + single part renders both tabs');
  await p4.locator('.tb-part-tab', { hasText: 'Opening' }).click();
  await p4.waitForFunction(() => [...document.querySelectorAll('.tb-sheet')].map((e) => e.dataset.n).join(',') === '1');
  await p4.click('.tb-add-chapter');
  await p4.waitForFunction(() => document.querySelectorAll('.tb-sheet').length === 2);
  equal(prologued.meta().chapters.map((c) => c.part), [null, null, 1], '+ in Opening inserts inside Opening');
  await p4.locator('.tb-part-tab', { hasText: 'Part I' }).click();
  await p4.waitForFunction(() => [...document.querySelectorAll('.tb-sheet')].map((e) => e.dataset.n).join(',') === '2');
  await p4.close();
});

await t.finish();
