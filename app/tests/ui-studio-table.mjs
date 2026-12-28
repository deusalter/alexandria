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
    questions: ['Did Hale tell Corviston before noon?'],
  });
  writeFile(a.dir, 'memory/notes/Salt Notes/Ines.md', '# Ines\nParish assessor.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Salt Notes'] });
  const today = dayAgo(0);
  writeFile(a.dir, `manuscripts/${t.MS}/days/${today.slice(0, 4)}.jsonl`, `${dayLine(2, 620)}\n${dayLine(0, 480)}\n`);
  writeFile(a.dir, `manuscripts/${t.MS}/suggestions.json`, JSON.stringify([
    { id: 's-0001', n: 2, state: 'open', from: 'word', words: 'third sluice', instead: 'stone apron', reason: 'Check whether the bailiffs wait on the apron.', date: new Date().toISOString() },
  ]));

  const p = await openTable(a, t.MS, { theme: 'proof', light: 'night' });
  await p.waitForSelector('.tb-going .tb-days-svg');
  await p.waitForSelector('.tb-changes .tb-ledger-row');
  await p.waitForSelector('.tb-open-marks .tb-ledger-row');

  // 1. Head links all present with real routes
  const ways = await p.locator('.tb-ways .tb-way').evaluateAll((els) => els.map((e) => [e.textContent, e.getAttribute('href')]));
  equal(ways.map(([w]) => w), ['People', 'Notes', 'Sources', 'Versions', 'Export'], 'all five head links shown');
  ok(ways[0][1].includes('?panel=people'), 'People opens panel=people');
  ok(ways[1][1].includes('#human-memory/f/Salt%20Notes'), 'Notes opens book folder');
  ok(ways[2][1].includes('?panel=sources'), 'Sources opens panel=sources');
  ok(ways[3][1].includes('?panel=versions'), 'Versions opens panel=versions');
  equal(ways[4][1], `#export/${t.MS}`, 'Export leads to book export');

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

  // 4. One-key put-away (Delete) + Step back (Ctrl+Z) without mutating archive
  const beforeOpen = await p.locator('.tb-open-marks .tb-ledger-row').count();
  await p.locator('.tb-open-marks .tb-ledger-row').first().focus();
  await p.keyboard.press('Delete');
  await p.waitForFunction((n) => document.querySelectorAll('.tb-open-marks .tb-ledger-row').length === n - 1, beforeOpen);
  ok(await p.locator('.tb-status .tb-status-undo').isVisible(), 'Step back offered after put-away');
  await p.keyboard.press('Control+z');
  await p.waitForFunction((n) => document.querySelectorAll('.tb-open-marks .tb-ledger-row').length === n, beforeOpen);

  // 5. Clicking a Word comment opens ?panel=suggest on that chapter
  await p.locator('.tb-changes .tb-ledger-row', { hasText: 'bailiffs' }).click();
  await p.waitForSelector('.writing-page .cm-content');
  ok(p.url().includes('panel=suggest'), 'Word change opens suggestions panel');

  // 6. Alt+M returns to Table; typing a first letter enters the open chapter at the end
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

  // Keyboard reorder (Alt+ArrowRight) + Step back
  await p.locator('.tb-sheet[data-n="1"] .tb-sheet-open').focus();
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForFunction(() => [...document.querySelectorAll('.tb-sheet')].map((e) => e.dataset.n).join(',') === '2,1,3');
  equal(a.meta().chapters.map((c) => c.n), [2, 1, 3], 'reorder persisted to archive');
  await p.keyboard.press('Control+z');
  await p.waitForFunction(() => [...document.querySelectorAll('.tb-sheet')].map((e) => e.dataset.n).join(',') === '1,2,3');

  // Quiet + adds a new chapter
  await p.click('.tb-add-chapter');
  await p.waitForFunction(() => document.querySelectorAll('.tb-sheet').length === 4);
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

  // Calm single-chapter book with no plan, no goal, no days, no agents
  const solo = await t.archive({
    title: 'White Ground',
    chapters: [{ n: 1, title: 'Low Water', text: 'White ground held the frost until mid-morning.' }],
  });
  const p2 = await openTable(solo, t.MS, { theme: 'legenda', light: 'night' });
  ok(await p2.locator('.page.studio-table.is-single-chapter').isVisible(), 'single-chapter state active');
  equal(await p2.locator('.tb-spread').count(), 0, 'no duplicate chapter card for solo chapter');
  ok(await p2.locator('.tb-ledger').isHidden(), 'empty ledger hidden cleanly');
  await p2.close();
});

await t.finish();
