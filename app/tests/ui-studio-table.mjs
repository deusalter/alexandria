// Studio Dashboard (#studio/<id>/table): head links, primary Write button (Proof cobalt),
// flush writing-day marks, click-to-caret, global shortcuts (D/T) without text injection,
// clickable Changes/Open with one-key put-away & Step back, chapter reorder (drag + keyboard),
// zero-chapter + New chapter, calm single-chapter layout, zero-jump slow notes stream,
// Legenda night 1920 footer clearance, and 1280/1920/2560 layouts.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { nav } from './ui-harness.mjs';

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

await check('head links, Proof cobalt primary Write, flush days bars, click-to-caret, and D/T shortcuts without injecting text', async () => {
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
  equal(ways.map(([w]) => w), ['People', 'Note folder', 'Sources', 'Versions', 'Questions', 'Export'], 'all six head links shown');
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

  // 6. Alt+M returns to Table; global shortcuts D and T win, and plain letters never open or alter the manuscript
  await p.keyboard.press('Alt+m');
  await p.waitForSelector('.page.studio-table .tb-open-sheet');
  const ch2Before = fs.readFileSync(a.file(2), 'utf8');
  const lightBefore = await p.evaluate(() => document.documentElement.dataset.light);
  await p.keyboard.press('d');
  await p.waitForFunction((prev) => document.documentElement.dataset.light !== prev, lightBefore);
  ok(await p.locator('.page.studio-table').isVisible(), 'D toggles day/night without leaving the dashboard');

  const themeBefore = await p.evaluate(() => document.documentElement.dataset.theme);
  await p.locator('.tb-title-text').click();
  await p.keyboard.press('t');
  await p.waitForFunction((prev) => document.documentElement.dataset.theme !== prev, themeBefore);
  ok(await p.locator('.page.studio-table').isVisible(), 'T switches theme without leaving the dashboard');

  await p.keyboard.press('z');
  await p.keyboard.press('Q');
  await p.waitForTimeout(150);
  ok(await p.locator('.page.studio-table').isVisible(), 'typing letters stays on the dashboard');
  equal(await p.locator('.writing-page .cm-content').count(), 0, 'typing letters never opens the manuscript editor');
  equal(fs.readFileSync(a.file(2), 'utf8'), ch2Before, 'dashboard keystrokes never alter manuscript file');
  await p.click('.tb-write-btn');
  await p.waitForSelector('.writing-page .cm-content');
  const docAfter = await p.evaluate(() => window.AX?.state?.page?.view?.state?.doc?.toString() || '');
  ok(!docAfter.includes('flats.z') && !docAfter.includes('flats.Q') && !docAfter.includes('flats.d') && !docAfter.includes('flats.t'), 'opening the manuscript later injects no queued dashboard letters');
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

await check('zero-chapter manuscript offers New chapter in the middle and Legenda night 1920 footer leaves Bring in unclipped', async () => {
  const emptyBook = await t.archive({ title: 'Untouched Notebook', chapters: [] });
  const pEmpty = t.watch(await (await t.context()).newPage());
  await pEmpty.setViewportSize({ width: 1280, height: 800 });
  await pEmpty.goto(`${emptyBook.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/table`, { timeout: 45000 });
  await pEmpty.waitForSelector('.page.studio-table .tb-empty-start .tb-add-chapter');
  equal((await pEmpty.locator('.tb-empty-start .tb-add-chapter').textContent()).trim(), '+ New chapter', 'zero-chapter manuscript shows + New chapter in the middle');
  // Keyboard-only: Enter on + New chapter puts focus on the new sheet, Step back undoes it, and a second Enter opens it
  await pEmpty.locator('.tb-empty-start .tb-add-chapter').focus();
  await pEmpty.keyboard.press('Enter');
  await pEmpty.waitForSelector('.page.studio-table .tb-open-sheet[data-n="1"]');
  equal(emptyBook.meta().chapters.length, 1, 'pressing Enter on + New chapter creates chapter 1');
  await pEmpty.waitForTimeout(250);
  ok(await pEmpty.evaluate(() => document.activeElement?.matches('.tb-open-sheet[data-n="1"] .tb-open-hit')), 'focus lands on new sheet after + New chapter by keyboard');
  // One Step back takes the first chapter back
  await pEmpty.keyboard.press('Control+z');
  await pEmpty.waitForSelector('.page.studio-table .tb-empty-start .tb-add-chapter');
  equal(emptyBook.meta().chapters.length, 0, 'one Step back removes the newly added first chapter');
  ok(await pEmpty.evaluate(() => document.activeElement?.matches('.tb-empty-start .tb-add-chapter')), 'focus returns to + New chapter after Step back');
  // Press Enter once to create chapter 2, then Enter again immediately to open it in the editor
  await pEmpty.keyboard.press('Enter');
  await pEmpty.waitForSelector('.page.studio-table .tb-open-sheet .tb-open-hit');
  ok(await pEmpty.evaluate(() => document.activeElement?.matches('.tb-open-sheet .tb-open-hit')), 'focus is on the new sheet ready for Enter');
  await pEmpty.keyboard.press('Enter');
  await pEmpty.waitForSelector('.writing-page .cm-content');
  await pEmpty.close();

  const legendaBook = await t.archive({
    title: 'The Salt Line',
    chapters: [
      { n: 1, title: 'Harbour', text: 'A cold wind came off the flats.' },
      { n: 2, title: 'Low Tide', text: 'At low tide the mud shone like pewter.' },
    ],
  });
  await legendaBook.api('POST', '/api/manuscripts', { title: 'Winter Letters' });
  await legendaBook.api('POST', '/api/manuscripts', { title: 'UnbrokenTitleWithoutAnySpacesToTestGridClampingAtWideViewport' });
  const pLeg = await openTable(legendaBook, t.MS, { theme: 'legenda', light: 'night', width: 1920, height: 1080 });
  await pLeg.waitForSelector('.tb-proj-pile');
  const footMetrics = await pLeg.evaluate(() => {
    const root = document.querySelector('.page.studio-table');
    const foot = document.querySelector('.tb-projects-foot');
    const bring = [...document.querySelectorAll('.tb-foot-link')].find((el) => el.textContent.trim() === 'Bring in');
    const range = document.createRange();
    range.selectNodeContents(bring);
    const rr = root.getBoundingClientRect();
    const fr = foot.getBoundingClientRect();
    const br = bring.getBoundingClientRect();
    const tr = range.getBoundingClientRect();
    return {
      overflowX: root.scrollWidth - root.clientWidth,
      rectsCount: range.getClientRects().length,
      insideRoot: (rr.left + root.clientWidth) - br.right,
      linkRightPad: br.right - tr.right,
      footRightClear: fr.right - tr.right,
    };
  });
  ok(footMetrics.overflowX <= 1, `Legenda night 1920 no horizontal overflow (${footMetrics.overflowX})`);
  equal(footMetrics.rectsCount, 1, 'Bring in stays on a single line');
  ok(footMetrics.insideRoot >= 40, `Bring in stays inside page right edge (${footMetrics.insideRoot})`);
  ok(footMetrics.linkRightPad >= 1.5, `Bring in keeps right-edge glyph clearance inside its box (${footMetrics.linkRightPad})`);
  ok(footMetrics.footRightClear >= 4, `Bring in keeps right-edge clearance inside footer (${footMetrics.footRightClear})`);
  await pLeg.close();
});

await check('immediate Back after typing + Ctrl+I (including 1s held-up save), live later updates, immediate editor foot words, and formatted chapter lines', async () => {
  const baseWords = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree twentyfour twentyfive twentysix twentyseven twentyeight.';
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'Low Tide', text: 'A *salt* wind, **strong** and <u>clear</u>, ==marked here==, ~~crossed~~, `code *upright*`, and <span class="smallcaps">noon</span>. <!-- private note -->' },
      { n: 2, title: 'Harbour', text: baseWords },
      { n: 3, title: 'Long Word', text: 'supercalifragilisticexpialidocious'.repeat(6) },
    ],
  });
  const other = await a.api('POST', '/api/manuscripts', { title: 'Winter Letters', kind: 'essay' });
  const otherId = other.manuscript.id;
  const otherDraft = await a.api('GET', `/api/manuscripts/${encodeURIComponent(otherId)}/draft`);
  await a.api('PUT', `/api/manuscripts/${encodeURIComponent(otherId)}/draft`, {
    base: Object.fromEntries(Object.entries(otherDraft.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: otherDraft.orderRev,
    order: [{ n: 1, title: '' }],
    texts: { '01': 'A *distant* **iron** ~~rusty~~ bell across the harbour.' },
  });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=legenda&light=night&nohint#studio/${t.MS}/table?ch=2`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-table .tb-open-sheet[data-n="2"]');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('.tb-proj-pile .tb-proj-line');

  // Formatted chapter pile & Other projects line render inline styles with no raw signs
  const pileFormat = await p.evaluate(() => {
    const ex = document.querySelector('.tb-sheet[data-n="1"] .tb-sheet-excerpt');
    const longEx = document.querySelector('.tb-sheet[data-n="3"] .tb-sheet-excerpt');
    const proj = document.querySelector('.tb-proj-pile .tb-proj-line');
    return {
      em: [...(ex?.querySelectorAll('em') || [])].map((e) => e.textContent),
      emStyle: ex?.querySelector('em') ? getComputedStyle(ex.querySelector('em')).fontStyle : '',
      strong: ex?.querySelector('strong')?.textContent || '',
      u: ex?.querySelector('u')?.textContent || '',
      mark: ex?.querySelector('mark')?.textContent || '',
      text: ex?.textContent || '',
      longText: longEx?.textContent || '',
      longEllipsis: longEx ? getComputedStyle(longEx).textOverflow : '',
      longWrap: longEx ? getComputedStyle(longEx).overflowWrap : '',
      projText: proj?.textContent || '',
      projEm: proj?.querySelector('em')?.textContent || '',
      projStrong: proj?.querySelector('strong')?.textContent || '',
      projStrike: proj?.querySelector('s')?.textContent || '',
    };
  });
  equal(pileFormat.em, ['salt'], 'chapter pile renders italic only outside inline code');
  equal(pileFormat.emStyle, 'italic', 'chapter pile italic uses italic style');
  equal(pileFormat.strong, 'strong', 'chapter pile renders bold');
  equal(pileFormat.u, 'clear', 'chapter pile renders underline');
  equal(pileFormat.mark, 'marked here', 'chapter pile renders mark');
  ok(pileFormat.text.includes('code *upright*') && !pileFormat.text.includes('`'), `inline code shows no backticks and no italics inside (${pileFormat.text})`);
  ok(!/==|<u>|~~|<!--|<span/.test(pileFormat.text), `chapter pile hides raw signs (${pileFormat.text})`);
  ok(pileFormat.longText.endsWith('…'), `very long word cut at pile edge ends in ellipsis (${pileFormat.longText})`);
  equal([pileFormat.longEllipsis, pileFormat.longWrap], ['ellipsis', 'anywhere'], 'pile excerpt clamps long words with ellipsis');
  ok(pileFormat.projText.includes('distant') && !/[*~]/.test(pileFormat.projText), 'Other projects line hides raw signs');
  equal(pileFormat.projEm, 'distant', 'Other projects line renders italic');
  equal(pileFormat.projStrong, 'iron', 'Other projects line renders bold');
  equal(pileFormat.projStrike, 'rusty', 'Other projects line renders strike');

  // Open chapter 2 from the dashboard, type an 8-word sentence (28 -> 36 words), press Ctrl+I on a word
  const statsBefore = await p.locator('.tb-stats').textContent();
  const totalBefore = Number(/(\d+)\s+words/.exec(statsBefore)?.[1] || 0);
  ok(totalBefore >= 28, `initial dashboard word count shown (${statsBefore})`);
  await p.click('.tb-write-btn');
  await p.waitForSelector('.writing-page .cm-content');
  await p.keyboard.press('End');
  await p.keyboard.type(' The lantern burned slowly along the salt wall.');
  // Move caret onto the word "wall" and italicize it with Ctrl+I
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('Control+i');

  // Editor foot word count must update immediately (36 words, never late at 28)
  const footWordsNow = await p.locator('.read-foot .read-n').textContent();
  ok(footWordsNow.includes('36 words'), `editor foot updates immediately to 36 words (got: ${footWordsNow})`);

  // Hold up the parting PUT /draft for 1 second, then press Back at once
  let putSeen = false, putDone = false;
  await p.route(`**/api/manuscripts/${t.MS}/draft`, async (r) => {
    if (r.request().method() === 'PUT') {
      putSeen = true;
      await new Promise((res) => setTimeout(res, 1000));
      await r.continue();
      putDone = true;
      return;
    }
    await r.continue();
  });
  const saveDone = p.waitForResponse((res) => res.url().includes(`/api/manuscripts/${t.MS}/draft`) && res.request().method() === 'PUT' && res.ok(), { timeout: 15000 });
  await nav.clickHead(p, '#back');
  // Even while the 1s save is still in flight, the dashboard must show the book rather than a heading over nothing
  await p.waitForSelector('.page.studio-table .tb-open-sheet', { timeout: 900 });
  ok(putSeen && !putDone, 'dashboard painted immediately while slow save was still in flight');
  await saveDone;
  await p.waitForSelector('.page.studio-table .tb-open-prose em', { timeout: 15000 });
  await p.unroute(`**/api/manuscripts/${t.MS}/draft`);

  const openAfterBack = await p.evaluate(() => {
    const prose = document.querySelector('.tb-open-prose');
    const em = prose?.querySelector('em');
    const stats = document.querySelector('.tb-stats')?.textContent || '';
    const openWords = document.querySelector('.tb-open-words')?.textContent || '';
    return {
      text: prose?.textContent || '',
      emText: em?.textContent || '',
      emStyle: em ? getComputedStyle(em).fontStyle : '',
      stats,
      openWords,
    };
  });
  ok(openAfterBack.text.includes('The lantern burned slowly along the salt wall.'), 'dashboard shows the sentence written right before immediate Back');
  equal(openAfterBack.emText, 'wall', 'open sheet shows Ctrl+I word in italics');
  equal(openAfterBack.emStyle, 'italic', 'open sheet italic word is styled italic');
  ok(!openAfterBack.text.includes('*'), 'open sheet shows no raw * signs');
  equal(openAfterBack.openWords, '36 words', 'open sheet chapter word count updated to 36 words');
  ok(openAfterBack.stats.includes(`${totalBefore + 8} words`), `dashboard total word count includes the new 8 words (${openAfterBack.stats})`);

  // While the dashboard remains open, take in a later save with italic, bold, underline, and mark
  const curDraft = await a.api('GET', `/api/manuscripts/${t.MS}/draft`);
  await a.api('PUT', `/api/manuscripts/${t.MS}/draft`, {
    base: Object.fromEntries(Object.entries(curDraft.texts || {}).map(([k, v]) => [k, v.rev])),
    orderRev: curDraft.orderRev,
    order: curDraft.manuscript.chapters.map((c) => ({ n: c.n, title: c.title || '' })),
    texts: {
      '02': `${curDraft.texts['02'].text}\n\nLater came **bright** <u>tide</u> and ==amber== *glass*.`,
    },
  });
  await p.waitForFunction(() => document.querySelector('.tb-open-prose mark')?.textContent === 'amber', { timeout: 10000 });
  const liveAfter = await p.evaluate(() => {
    const prose = document.querySelector('.tb-open-prose');
    return {
      strong: prose.querySelector('strong')?.textContent || '',
      strongWeight: prose.querySelector('strong') ? Number(getComputedStyle(prose.querySelector('strong')).fontWeight) : 0,
      u: prose.querySelector('u')?.textContent || '',
      uDeco: prose.querySelector('u') ? getComputedStyle(prose.querySelector('u')).textDecorationLine : '',
      mark: prose.querySelector('mark')?.textContent || '',
      markBg: prose.querySelector('mark') ? getComputedStyle(prose.querySelector('mark')).backgroundColor : '',
      emAll: [...prose.querySelectorAll('em')].map((e) => e.textContent),
      text: prose.textContent || '',
      stats: document.querySelector('.tb-stats')?.textContent || '',
    };
  });
  equal(liveAfter.strong, 'bright', 'live update renders bold on open sheet');
  ok(liveAfter.strongWeight >= 600, `bold font-weight is bold (${liveAfter.strongWeight})`);
  equal(liveAfter.u, 'tide', 'live update renders underline on open sheet');
  ok(liveAfter.uDeco.includes('underline'), `underline decoration applied (${liveAfter.uDeco})`);
  equal(liveAfter.mark, 'amber', 'live update renders mark on open sheet');
  ok(liveAfter.markBg && liveAfter.markBg !== 'rgba(0, 0, 0, 0)' && liveAfter.markBg !== 'transparent', `mark has visible background (${liveAfter.markBg})`);
  ok(liveAfter.emAll.includes('glass'), 'live update renders italic on open sheet');
  ok(!/[*]|==|<u>|<\/u>/.test(liveAfter.text), `open sheet shows no raw signs (${liveAfter.text})`);
  const totalAfterLive = a.meta().chapters.reduce((s, c) => s + (c.words || 0), 0);
  ok(liveAfter.stats.includes(`${totalAfterLive} words`), `dashboard word count updates live (${liveAfter.stats})`);
  await p.close();
});

await check('a plan being typed is not touched when another window edits another chapter (space, double space, line break, mid-cursor)', async () => {
  const a = await t.archive({
    title: 'Two Windows',
    chapters: [
      { n: 1, title: 'Harbour', text: 'First words on the quay.' },
      { n: 2, title: 'Empty Crossing', text: '' },
    ],
  });
  const pDash = await openTable(a, t.MS, { theme: 'mordant', light: 'day', width: 1920, height: 1080 });
  const pEd = t.watch(await (await t.context()).newPage());
  await pEd.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${t.MS}/01`, { timeout: 45000 });
  await pEd.waitForSelector('.writing-page .cm-content');

  // Press Plan on empty chapter 2
  await pDash.locator('.tb-slot[data-n="2"] .tb-empty-act:text-is("Plan")').click();
  const taSel = '[data-plan-n="2"] .tb-slip-editor';
  await pDash.waitForSelector(`${taSel}:focus`);

  // Helper: write a word in chapter 1 from the second window and wait for the dashboard to reflect it
  let editSeq = 0;
  const editOtherWindow = async () => {
    const token = `wave${++editSeq}`;
    await pEd.evaluate((w) => {
      const v = AX.state.page.view;
      const doc = v.state.doc.toString();
      const at = doc.indexOf('quay.') + 5;
      v.dispatch({ changes: { from: at, insert: ' ' + w }, userEvent: 'input.type' });
    }, token);
    await pDash.waitForFunction((w) => document.querySelector('.tb-open-prose')?.textContent?.includes(w), token, { timeout: 10000 });
  };

  // Mark the living textarea instance so we also confirm it is kept intact across redraws
  await pDash.evaluate((sel) => { document.querySelector(sel).__sameNode = true; }, taSel);

  // 1. Trailing single space
  await pDash.keyboard.type('alpha beta ');
  await pDash.waitForTimeout(900); // allow planKeeper auto-save to flush trimmed plan
  await editOtherWindow();
  await pDash.keyboard.type('gamma');
  equal(await pDash.locator(taSel).inputValue(), 'alpha beta gamma', 'trailing single space survives redraw');
  ok(await pDash.evaluate((sel) => document.querySelector(sel)?.__sameNode === true, taSel), 'living editor node preserved');

  // 2. Trailing double space
  await pDash.keyboard.press('Control+a');
  await pDash.keyboard.type('alpha beta  ');
  await pDash.waitForTimeout(900);
  await editOtherWindow();
  await pDash.keyboard.type('gamma');
  equal(await pDash.locator(taSel).inputValue(), 'alpha beta  gamma', 'trailing double space survives redraw');

  // 3. Trailing line break (Enter)
  await pDash.keyboard.press('Control+a');
  await pDash.keyboard.type('alpha beta');
  await pDash.keyboard.press('Enter');
  await pDash.waitForTimeout(900);
  await editOtherWindow();
  await pDash.keyboard.type('gamma');
  equal(await pDash.locator(taSel).inputValue(), 'alpha beta\ngamma', 'trailing line break survives redraw');

  // 4. Cursor in the middle of text
  await pDash.keyboard.press('Control+a');
  await pDash.keyboard.type('alpha gamma');
  await pDash.evaluate((sel) => { const el = document.querySelector(sel); el.setSelectionRange(6, 6); }, taSel);
  await pDash.waitForTimeout(900);
  await editOtherWindow();
  await pDash.keyboard.type('beta ');
  equal(await pDash.locator(taSel).inputValue(), 'alpha beta gamma', 'mid-text cursor survives redraw');

  // Close with Escape and verify saved plan matches exactly what was typed
  await pDash.keyboard.press('Escape');
  await pDash.waitForSelector(taSel, { state: 'detached' });
  let savedPlan = '';
  for (let i = 0; i < 40; i++) {
    const res = await a.api('GET', `/api/manuscripts/${t.MS}/plans`);
    savedPlan = res?.plans?.['02']?.plan || '';
    if (savedPlan === 'alpha beta gamma') break;
    await pDash.waitForTimeout(100);
  }
  equal(savedPlan, 'alpha beta gamma', 'saved plan matches exact typed text');

  await pEd.close();
  await pDash.close();
});

await check('a plan slip left open takes the newer plan', async () => {
  const a = await t.archive({
    title: 'Open Slip',
    chapters: [
      { n: 1, title: 'Harbour', text: 'First words on the quay.' },
      { n: 2, title: 'Crossing', text: 'The ferry left at dusk.' },
      { n: 3, title: 'Headland', text: 'The beacon showed through fog.' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: 'Old plan for chapter two.' });
  const p = await openTable(a, t.MS, { theme: 'mordant', light: 'day', width: 1920, height: 1080 });

  // Open chapter 2's plan slip (non-focal chapter with prose + plan) and leave it open without focus
  await p.locator('.tb-slot[data-n="2"] .tb-sheet-slip').click();
  const taSel = '[data-plan-n="2"] .tb-slip-editor';
  await p.waitForSelector(`${taSel}:focus`);
  equal(await p.locator(taSel).inputValue(), 'Old plan for chapter two.');
  await p.locator('.tb-head').click();
  await p.waitForFunction((sel) => document.activeElement !== document.querySelector(sel), taSel);

  // Replace chapter 2's plan from elsewhere with longer text
  const before = await a.api('GET', `/api/manuscripts/${t.MS}/plans`);
  const rev1 = before.plans['02'].rev;
  const newerPlan = 'Newer plan written from another window with extra detail.';
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: newerPlan, expectedRev: rev1 });

  // The unfocused slip adopts the newer plan automatically
  await p.waitForFunction(
    ({ sel, want }) => document.querySelector(sel)?.value === want,
    { sel: taSel, want: newerPlan },
    { timeout: 10000 }
  );

  // Typing afterwards appends to the newer plan rather than overwriting it with the old text
  await p.locator(taSel).click();
  await p.keyboard.press('Control+End');
  await p.keyboard.type(' And home.');
  let saved = '';
  for (let i = 0; i < 40; i++) {
    const res = await a.api('GET', `/api/manuscripts/${t.MS}/plans`);
    saved = res?.plans?.['02']?.plan || '';
    if (saved === `${newerPlan} And home.`) break;
    await p.waitForTimeout(100);
  }
  equal(saved, `${newerPlan} And home.`, 'typing after external update appends to newer plan');

  // If the open unfocused slip DOES have an unsaved draft, an external edit surfaces the conflict choice instead of discarding it
  await p.route(`**/api/manuscripts/${t.MS}/plans/2`, (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()));
  await p.keyboard.type(' Local draft.');
  await p.locator('.tb-head').click();
  await p.waitForTimeout(200);
  const mid = await a.api('GET', `/api/manuscripts/${t.MS}/plans`);
  const rev2 = mid.plans['02'].rev;
  const externalDraft = 'Third version from another window.';
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: externalDraft, expectedRev: rev2 });
  await p.unroute(`**/api/manuscripts/${t.MS}/plans/2`);
  await p.locator(taSel).click();
  await p.locator(taSel).blur();
  await p.waitForSelector('[data-plan-n="2"] .tb-plan-conflict', { timeout: 10000 });
  ok((await p.locator(taSel).inputValue()).includes('Local draft.'), 'unsaved draft is preserved when conflict appears');
  await p.locator('[data-plan-n="2"] .tb-conflict-btn:text-is("Use theirs")').click();
  await p.waitForFunction(
    ({ sel, want }) => document.querySelector(sel)?.value === want,
    { sel: taSel, want: externalDraft },
    { timeout: 5000 }
  );

  await p.close();
});

await check('at 1920 in Proof dark, roomy chapter cards and planning note folders fill the table without overflow', async () => {
  const para = 'The upper weir froze hard after the second gale, leaving a shelf of pewter ice along both banks and a narrow channel running dark through the middle of the flats.';
  const prose = [para, para, para, para].join('\n\n');
  const a = await t.archive({
    title: 'The Winter Weir',
    parts: [{ n: 1, title: 'Ice' }, { n: 2, title: 'Thaw' }],
    chapters: [
      { n: 1, part: 1, title: 'Frost', text: prose },
      { n: 2, part: 1, title: 'Soundings', text: prose },
      { n: 3, part: 1, title: 'Low Water', text: prose },
      { n: 4, part: 2, title: 'The Village', text: prose },
      { n: 5, part: 2, title: 'Spring', text: prose },
      { n: 6, part: 2, title: 'What Was Left', text: prose },
    ],
  });
  await a.api('POST', '/api/manuscripts', { title: 'The Cost of a Thing', kind: 'essay' });
  for (const [folder, names] of [['People', ['Aldous Fen', 'Clara Fenwick', 'Owen Pritchard', 'Nadia Haddad']], ['Plot', ['The Ice Breaks', 'The Lantern Signal', 'Tally Dispute']], ['Places', ['North Breakwater', 'The Old Weir', 'Salt Flats']]]) {
    for (const name of names) writeFile(a.dir, `memory/notes/Weir Notes/${folder}/${name}.md`, `# ${name}\nField note for ${name}.\n`);
  }
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Weir Notes'] });

  const p = await openTable(a, t.MS, { theme: 'proof', light: 'night', width: 1920, height: 1080 });
  await p.waitForSelector('.tb-notebook:not([hidden]) .tb-folio');
  const m = await p.evaluate(() => {
    const page = document.querySelector('.page.studio-table');
    const cards = [...document.querySelectorAll('.tb-sheet.form-draft')].map((c) => Math.round(c.getBoundingClientRect().height));
    const nb = document.querySelector('.tb-notebook').getBoundingClientRect();
    const foot = document.querySelector('.tb-projects-foot').getBoundingClientRect();
    const folios = [...document.querySelectorAll('.tb-folio')].map((f) => [...f.querySelectorAll(':scope > a')].filter((a) => getComputedStyle(a).display !== 'none').length);
    return {
      roomy: !!document.querySelector('.tb-spread.is-roomy'),
      overflowX: page.scrollWidth - page.clientWidth,
      overflowY: page.scrollHeight - page.clientHeight,
      minCardH: Math.min(...cards),
      folios,
      gapToFoot: Math.round(foot.top - nb.bottom),
    };
  });
  ok(m.roomy, 'part with <= 6 chapters uses roomy card layout');
  ok(m.overflowX <= 1 && m.overflowY <= 1, `no overflow at 1920x1080 (ox=${m.overflowX}, oy=${m.overflowY})`);
  ok(m.minCardH >= 148, `roomy chapter cards are substantial (${m.minCardH}px)`);
  ok(m.folios.length === 3 && m.folios.every((n) => n >= 3), `all three planning folders expanded (${JSON.stringify(m.folios)})`);
  ok(m.gapToFoot >= 0 && m.gapToFoot <= 160, `balanced gap above Other projects (${m.gapToFoot}px)`);
  await p.close();
});

await t.finish();
