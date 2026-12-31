// Studio Dashboard Request B: Notes folder picker & New folder, shared Alt+P / Alt+T switcher
// and quick thought, inline plan slip editing & Write/Plan on empty chapters, and lossless
// reading/editing of legacy plan files (status, scenes, lines, questions).
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { nav, waitInPage } from './ui-harness.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

async function openTable(a, msId = t.MS) {
  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#studio/${msId}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-table .tb-open-sheet');
  await p.evaluate(() => document.fonts.ready);
  return p;
}

await check('Notes link without folder opens folder chooser leaf with New folder, and attaches cleanly', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' },
      { n: 2, title: 'The Salt Tally', text: '' },
    ],
  });
  writeFile(a.dir, 'memory/notes/Harbour Notes/Ines.md', '# Ines\nAssessor.\n');
  await a.api('GET', '/api/notes/tree?sync=1');

  // Preserve an existing showFirst preference when attaching a folder
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { showFirst: true });

  const p = await openTable(a);
  const inRail = await nav.isRailOpen(p);
  const notesSel = inRail ? '#rail-here.is-studio .rh-studio-notes' : '.tb-way-notes';
  // Wait for initial notes check to finish so Notes knows no folder is attached yet
  await p.waitForSelector('.tb-way-notes', { state: 'attached' });
  await p.waitForSelector(notesSel);
  await p.click(notesSel);
  await p.waitForSelector('.tb-notes-leaf:not([hidden]) .tb-notes-leaf-item');
  equal(await p.getAttribute(notesSel, 'aria-expanded'), 'true', 'Notes button reports expanded while leaf is open');
  ok((await p.locator('.tb-notes-leaf-item').first().textContent()).includes('Harbour Notes'), 'lists existing archive folder');

  // Create and attach a brand-new folder without inventing any note file
  await p.fill('.tb-new-folder-input', 'Assize Dossier');
  await p.click('.tb-new-folder-btn');
  await p.waitForSelector(inRail ? '#rail-here .rh-studio-notes[href*="#human-memory/f/Assize%20Dossier"]' : '.tb-ways a.tb-way[href*="#human-memory/f/Assize%20Dossier"]');
  const belongs = await a.api('GET', `/api/manuscripts/${t.MS}/belongs`);
  equal(belongs.folders, ['Assize Dossier'], 'new folder attached in belongs.json');
  equal(belongs.showFirst, true, 'existing showFirst setting preserved');
  ok(fs.existsSync(path.join(a.dir, 'memory', 'notes', 'Assize Dossier')), 'new folder exists on disk');
  await p.close();
});

await check('Alt+P switches projects and Alt+T keeps a quick thought for another project without leaving the dashboard', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [{ n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' }],
  });
  const second = await a.api('POST', '/api/manuscripts', { title: 'Glass Islands' });
  const id2 = second.manuscript.id;
  writeFile(a.dir, 'memory/notes/Glass Islands/Pier.md', '# Pier\nWinter ferry.\n');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', `/api/manuscripts/${id2}/belongs`, { folders: ['Glass Islands'] });

  const p = await openTable(a);
  await p.waitForSelector('.tb-proj-pile');

  // Alt+T opens quick thought bar; reopening via Alt+P -> Note a thought preserves unsaved text
  await p.keyboard.press('Alt+t');
  await p.waitForSelector('.tb-quick-thought:not([hidden]) .sp-quick-input');
  await p.fill('.tb-quick-thought .sp-quick-input', 'Check the lantern oil before crossing.');
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.tb-switcher-menu:not([hidden]) .sh-works-thought');
  await p.click('.tb-switcher-menu .sh-works-thought');
  equal(await p.locator('.tb-quick-thought .sp-quick-input').inputValue(), 'Check the lantern oil before crossing.', 'reopening Note a thought keeps typed text');
  await p.click('.tb-quick-thought .sp-quick-save');
  await p.waitForSelector('.tb-quick-thought', { state: 'hidden' });
  const tree = await a.api('GET', '/api/notes/list?folder=Glass%20Islands');
  ok((tree.notes || []).some((n) => (n.title || '').includes('Check the lantern oil')), 'quick thought saved to target project folder');

  // Alt+P opens switcher menu and navigates to Glass Islands
  await p.keyboard.press('Alt+p');
  await p.waitForSelector('.tb-switcher-menu:not([hidden]) .sh-works-item');
  await p.locator('.tb-switcher-menu .sh-works-item', { hasText: 'Glass Islands' }).click();
  await p.waitForFunction((id) => document.querySelector('.page.studio-table')?.dataset?.ms === id, id2);
  await p.close();
});

await check('legacy plan with status, scenes, lines and questions is readable, untouched until edited, editable inline, and empty chapters offer Write or Plan', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' },
      { n: 2, title: 'Night Watch', text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, {
    status: 'planned',
    plan: 'Ines walks the low-water flats.',
    scenes: ['Arrival at the third sluice'],
    lines: ['It was ruled in her own hand.'],
    questions: ['Check timing', 'Did Hale hide the tally?'],
  });
  const planFile = path.join(a.dir, 'manuscripts', t.MS, 'plans', '01-white-ground.md');
  const planDir = path.join(a.dir, 'manuscripts', t.MS, 'plans');
  const actualPlanPath = path.join(planDir, fs.readdirSync(planDir).find((f) => f.startsWith('01')) || path.basename(planFile));
  const rawBefore = fs.readFileSync(actualPlanPath, 'utf8');

  const p = await openTable(a);
  // All four legacy pieces (including stage and non-? question) are readable on the plan slip, and Open displays the questions
  const cardText = await p.locator('.tb-plan-card .tb-card-readonly').textContent();
  ok(cardText.includes('Stage: planned'), 'legacy stage readable');
  ok(cardText.includes('Ines walks the low-water flats.'), 'plan body readable');
  ok(cardText.includes('Arrival at the third sluice'), 'legacy scenes readable');
  ok(cardText.includes('It was ruled in her own hand.'), 'legacy lines readable');
  ok(cardText.includes('Check timing') && cardText.includes('Did Hale hide the tally?'), 'legacy questions readable');
  ok((await p.locator('.tb-open-marks').textContent()).includes('Check timing'), 'Open shows non-? plan question');

  // Opening and closing without editing leaves the file on disk byte-for-byte untouched
  await p.click('.tb-plan-card .tb-card-readonly');
  await p.waitForSelector('.tb-plan-card .tb-slip-editor');
  await p.keyboard.press('Escape');
  await p.waitForSelector('.tb-plan-card .tb-card-readonly');
  equal(fs.readFileSync(actualPlanPath, 'utf8'), rawBefore, 'plan file untouched when not edited');

  // Editing updates the plan cleanly, edits stage, preserves both ? and non-? questions, updates Open live, and settles on ax:save
  await p.click('.tb-plan-card .tb-card-readonly');
  await p.waitForSelector('.tb-plan-card .tb-slip-editor');
  const curVal = await p.locator('.tb-plan-card .tb-slip-editor').inputValue();
  const edited = curVal.replace('Stage: planned', 'Stage: revised').replace('third sluice', 'fourth sluice').replace('Did Hale hide the tally?', 'When did Hale hide the tally?') + '\n\nKeep the lantern low.';
  await p.fill('.tb-plan-card .tb-slip-editor', edited);
  await p.evaluate(async () => {
    window.dispatchEvent(new Event('ax:save'));
    const start = Date.now();
    while (document.documentElement.dataset.saved === 'no' && Date.now() - start < 5000) {
      await new Promise((r) => setTimeout(r, 30));
    }
  });
  equal(await p.evaluate(() => document.documentElement.dataset.saved), 'yes', 'ax:save settles plan edit');
  ok((await p.locator('.tb-open-marks').textContent()).includes('When did Hale hide the tally?'), 'Open updates live after question edit');
  const afterPlan = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['01'];
  equal(afterPlan.status, 'revised', 'stage editable and saved');
  ok(afterPlan.plan.includes('fourth sluice') && afterPlan.plan.includes('Keep the lantern low.'), 'edited prose saved');
  equal(afterPlan.questions, ['Check timing', 'When did Hale hide the tally?'], 'both non-? and ? questions preserved');
  equal(afterPlan.scenes || [], [], 'legacy scenes folded without duplication');

  // 409 conflict: keep editor focused while external save advances rev, verify Keep mine and Use theirs both resolve and settle ax:save
  await p.locator('.tb-plan-card .tb-slip-editor').focus();
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { plan: 'External change one.', rev: afterPlan.rev });
  await p.fill('.tb-plan-card .tb-slip-editor', 'Stage: revised\n\nMy local draft one.');
  await p.waitForSelector('.tb-plan-conflict .tb-conflict-btn');
  await p.locator('.tb-plan-conflict .tb-conflict-btn', { hasText: 'Keep mine' }).click();
  await p.waitForSelector('.tb-plan-conflict', { state: 'hidden' });
  const afterMine = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['01'];
  ok(afterMine.plan.includes('My local draft one.'), 'Keep mine persisted');

  await p.locator('.tb-plan-card .tb-slip-editor').focus();
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { plan: 'External change two.', rev: afterMine.rev });
  await p.fill('.tb-plan-card .tb-slip-editor', 'Stage: revised\n\nMy local draft two.');
  await p.waitForSelector('.tb-plan-conflict .tb-conflict-btn');
  await p.locator('.tb-plan-conflict .tb-conflict-btn', { hasText: 'Use theirs' }).click();
  await p.waitForSelector('.tb-plan-conflict', { state: 'hidden' });
  ok((await p.locator('.tb-plan-card .tb-slip-editor').inputValue()).includes('External change two.'), 'Use theirs adopted server text');
  await p.evaluate(async () => {
    document.documentElement.dataset.saved = '';
    window.dispatchEvent(new Event('ax:save'));
    const start = Date.now();
    while (document.documentElement.dataset.saved === 'no' && Date.now() - start < 5000) {
      await new Promise((r) => setTimeout(r, 30));
    }
  });
  ok(await p.evaluate(() => document.documentElement.dataset.saved !== 'error'), 'ax:save clean after Use theirs');

  // Bare empty chapter offers Write and Plan inline; choosing Plan lets you write a plan
  await p.keyboard.press('Escape');
  await p.click('.tb-sheet[data-n="2"] .tb-sheet-open');
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-empty-pick');
  const choices = await p.locator('.tb-slot[data-n="2"] .tb-empty-act').allTextContents();
  equal(choices, ['Write', 'Plan'], 'empty chapter offers Write and Plan');
  await p.locator('.tb-slot[data-n="2"] .tb-empty-act', { hasText: 'Plan' }).click();
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-slip-editor');
  await p.fill('.tb-slot[data-n="2"] .tb-slip-editor', 'Lanterns along the outer wall.');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('.tb-slot[data-n="2"]')?.textContent?.includes('Lanterns along the outer wall.'));
  await p.close();

  // Single empty chapter also offers Plan right on the focal empty sheet
  const blankOne = await t.archive({
    title: 'Blank Start',
    chapters: [{ n: 1, title: 'Opening', text: '' }],
  });
  const pBlank = await openTable(blankOne);
  await pBlank.waitForSelector('.tb-open-empty-pick .tb-empty-act');
  await pBlank.locator('.tb-open-empty-pick .tb-empty-act', { hasText: 'Plan' }).click();
  await pBlank.waitForSelector('.tb-plan-card .tb-slip-editor');
  await pBlank.close();
});

await check('Escape during a 409 plan conflict on a non-focal chapter keeps the editor and conflict notice open', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' },
      { n: 2, title: 'Night Watch', text: '' },
    ],
  });
  const saved2 = await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: 'Original second plan.' });
  const rev2 = saved2.plan?.rev || saved2.rev;

  const p = await openTable(a);
  await p.locator('.tb-slot[data-n="2"] .tb-plan-edit-link').click({ force: true });
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-slip-editor');

  // External change advances server rev while local user edits non-focal chapter 2
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, { plan: 'Changed elsewhere on chapter 2.', rev: rev2 });
  await p.fill('.tb-slot[data-n="2"] .tb-slip-editor', 'My unsaved local draft on chapter 2.');
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-plan-conflict .tb-conflict-btn');

  // Pressing Escape must NOT close the field or hide the conflict notice while 409 is unresolved
  await p.keyboard.press('Escape');
  await p.waitForTimeout(120);
  ok(await p.locator('.tb-slot[data-n="2"] .tb-slip-editor').isVisible(), 'non-focal plan editor stays open on Escape during 409');
  ok(await p.locator('.tb-slot[data-n="2"] .tb-plan-conflict').isVisible(), 'non-focal conflict notice stays visible on Escape during 409');
  ok((await p.locator('.tb-slot[data-n="2"] .tb-slip-editor').inputValue()).includes('My unsaved local draft on chapter 2.'), 'unsaved local words remain in the editor');

  // Resolving via Keep mine saves local words and closes the editor
  await p.locator('.tb-slot[data-n="2"] .tb-plan-conflict .tb-conflict-btn', { hasText: 'Keep mine' }).click();
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-plan-conflict', { state: 'hidden' });
  const final2 = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['02'];
  ok(final2.plan.includes('My unsaved local draft on chapter 2.'), 'Keep mine saves non-focal chapter plan');
  await p.close();
});

await check('dashboard plan card closes and keeps changes on a press beside, while preserving drags and 409 conflicts', async () => {
  const a = await t.archive({
    title: 'Press Beside Plan',
    chapters: [
      { n: 1, title: 'Low Water', text: 'Ines stood beside the harbour mole.' },
      { n: 2, title: 'High Water', text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { plan: 'Opening note.' });

  const p = await openTable(a);
  // Focal plan card: edit, press beside on empty header space -> closes and saves.
  await p.click('.tb-plan-card .tb-card-readonly');
  await p.waitForSelector('.tb-plan-card .tb-slip-editor');
  await p.fill('.tb-plan-card .tb-slip-editor', 'Ines checks the outer tide mark.');
  // Drag starting inside the textarea and releasing outside does NOT close the card.
  const taBox = await p.locator('.tb-plan-card .tb-slip-editor').boundingBox();
  await p.mouse.move(taBox.x + 20, taBox.y + 20);
  await p.mouse.down();
  await p.mouse.move(taBox.x + taBox.width + 60, taBox.y + 20);
  await p.mouse.up();
  equal(await p.locator('.tb-plan-card .tb-slip-editor').count(), 1, 'dragging selection out of textarea keeps plan card open');

  // Press beside on the dashboard header closes and keeps the edited plan.
  const headBox = await p.locator('.tb-head').boundingBox();
  await p.mouse.click(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2);
  await p.waitForSelector('.tb-plan-card .tb-card-readonly');
  ok((await p.locator('.tb-plan-card .tb-card-readonly').textContent()).includes('Ines checks the outer tide mark.'), 'focal plan card closed and displays saved words');
  await waitInPage(p, async (url) => {
    const r = await fetch(url).then((x) => x.json());
    return r?.plans?.['01']?.plan?.includes('Ines checks the outer tide mark.');
  }, `/api/manuscripts/${t.MS}/plans`, 'focal plan card saved');

  // Spread chapter inline plan card: open, edit, press beside -> closes and keeps.
  await p.locator('.tb-slot[data-n="2"] .tb-empty-act', { hasText: 'Plan' }).click();
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-slip-editor');
  await p.fill('.tb-slot[data-n="2"] .tb-slip-editor', 'Hale checks the northern sluice.');
  await p.mouse.click(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2);
  await p.waitForSelector('.tb-slot[data-n="2"] .tb-slip-editor', { state: 'detached' });
  ok((await p.locator('.tb-slot[data-n="2"]').textContent()).includes('Hale checks the northern sluice.'), 'spread plan editor closed and shows kept text');

  // When a 409 conflict is shown, pressing beside keeps the editor and conflict alert open.
  const curPlans = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['01'];
  await p.click('.tb-plan-card .tb-card-readonly');
  await p.waitForSelector('.tb-plan-card .tb-slip-editor');
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { plan: 'Changed elsewhere.', rev: curPlans.rev });
  await p.fill('.tb-plan-card .tb-slip-editor', 'My conflicting edit.');
  await p.waitForSelector('.tb-plan-conflict');
  await p.mouse.click(headBox.x + headBox.width / 2, headBox.y + headBox.height / 2);
  equal(await p.locator('.tb-plan-conflict').count(), 1, 'pressing beside does not dismiss an unresolved 409 conflict');
  await p.close();
});

await check('Notes chooser opened from the left bar anchors beside the bar instead of floating detached over the manuscript', async () => {
  const a = await t.archive({
    title: 'The Salt Clock',
    chapters: [{ n: 1, title: 'Low Water', text: 'Maren stood by the pilings.' }],
  });
  writeFile(a.dir, 'memory/notes/plot/Act One.md', '# Act One\nNotes.\n');
  await a.api('GET', '/api/notes/tree?sync=1');

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint&nav=left#studio/${t.MS}/table`, { timeout: 45000 });
  await p.waitForSelector('.tb-way-notes', { state: 'attached' });
  await p.waitForSelector('#rail-here.is-studio .rh-studio-notes');
  await p.click('#rail-here.is-studio .rh-studio-notes');
  await p.waitForSelector('.tb-notes-leaf:not([hidden]) .tb-notes-leaf-item');

  const box = await p.evaluate(() => {
    const head = document.getElementById('head').getBoundingClientRect();
    const btn = document.querySelector('#rail-here.is-studio .rh-studio-notes').getBoundingClientRect();
    const leaf = document.querySelector('.tb-notes-leaf').getBoundingClientRect();
    return { headRight: head.right, btnTop: btn.top, leafLeft: leaf.left, leafTop: leaf.top, leafRight: leaf.right, leafBottom: leaf.bottom, vw: innerWidth, vh: innerHeight };
  });
  ok(Math.abs(box.leafLeft - (box.headRight + 8)) <= 4, `chooser not beside left rail: ${JSON.stringify(box)}`);
  ok(Math.abs(box.leafTop - box.btnTop) <= 180, `chooser vertically detached from Notes button: ${JSON.stringify(box)}`);
  ok(box.leafRight <= box.vw - 8 && box.leafBottom <= box.vh - 8 && box.leafTop >= 8, `chooser clipped outside viewport: ${JSON.stringify(box)}`);

  await p.click('.tb-notes-leaf-item');
  await p.waitForSelector('.tb-notes-leaf', { state: 'hidden' });
  equal(await p.evaluate(() => document.querySelector('.tb-notes-leaf')?.style.position || ''), '', 'inline fixed positioning cleared on close');
  await p.close();
});

await check('existing draft chapters offer Plan with a roomy non-overlapping editor and Done button, and Proof marks are corner ticks', async () => {
  const chapters = Array.from({ length: 8 }, (_, i) => ({
    n: i + 1,
    title: `Chapter ${i + 1}`,
    text: `Chapter ${i + 1} already has drafted prose on the page.`,
  }));
  const a = await t.archive({ title: 'The Salt Clock', chapters });

  const p = t.watch(await (await t.context()).newPage());
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint&nav=left#studio/${t.MS}/table`, { timeout: 45000 });
  await p.waitForSelector('.tb-open-sheet.can-plan .tb-open-plan-add');

  // Proof's decorative mark on draft cards is a corner tick, not a pseudo-element '+' cross
  const proofMark = await p.evaluate(() => {
    const m = document.querySelector('.tb-sheet.form-draft .tb-reg.is-sheet');
    if (!m) return null;
    const cs = getComputedStyle(m);
    const bef = getComputedStyle(m, '::before').content;
    const aft = getComputedStyle(m, '::after').content;
    return { pointer: cs.pointerEvents, bef, aft, bt: cs.borderTopStyle, br: cs.borderRightStyle };
  });
  ok(proofMark && proofMark.pointer === 'none' && proofMark.bef === 'none' && proofMark.aft === 'none' && proofMark.bt === 'solid' && proofMark.br === 'solid', `Proof mark should be a corner tick: ${JSON.stringify(proofMark)}`);

  // Start a plan on the focal draft chapter that already has prose
  await p.click('.tb-open-plan-add');
  await p.waitForSelector('.tb-plan-card.is-editing .tb-slip-editor');
  const focalBox = await p.evaluate(() => {
    const card = document.querySelector('.tb-plan-card.is-editing').getBoundingClientRect();
    const ta = document.querySelector('.tb-plan-card.is-editing .tb-slip-editor').getBoundingClientRect();
    const sheet = document.querySelector('.tb-open-sheet').getBoundingClientRect();
    return { cardW: card.width, taH: ta.height, overlap: sheet.right > card.left + 1 };
  });
  ok(focalBox.cardW >= 300 && focalBox.taH >= 140 && !focalBox.overlap, `focal plan editor geometry: ${JSON.stringify(focalBox)}`);
  await p.fill('.tb-plan-card .tb-slip-editor', 'Maren measures the tide against the lower brass pin.');
  await p.click('.tb-plan-card .tb-plan-done');
  await p.waitForSelector('.tb-plan-card .tb-card-readonly');
  ok((await p.locator('.tb-plan-card .tb-card-readonly').textContent()).includes('lower brass pin'), 'Done button saved and closed focal plan');

  // Start a plan on a non-focal spread draft chapter via its Plan button
  await p.locator('.tb-sheet[data-n="3"]').hover();
  await p.click('.tb-sheet[data-n="3"] .tb-sheet-plan-add');
  await p.waitForSelector('.tb-slot[data-n="3"].is-editing-plan .tb-slip-editor');
  const spreadGeo = await p.evaluate(() => {
    const ed = document.querySelector('.tb-slot[data-n="3"] .tb-slot-plan-editor').getBoundingClientRect();
    const ta = document.querySelector('.tb-slot[data-n="3"] .tb-slip-editor').getBoundingClientRect();
    const others = [...document.querySelectorAll('.tb-sheets .tb-slot:not([data-n="3"])')].map((el) => el.getBoundingClientRect());
    const overlap = others.some((r) => r.left < ed.right - 1 && r.right > ed.left + 1 && r.top < ed.bottom - 1 && r.bottom > ed.top + 1);
    return { edW: ed.width, taH: ta.height, overlap };
  });
  ok(spreadGeo.edW >= 340 && spreadGeo.taH >= 140 && !spreadGeo.overlap, `spread plan editor must be roomy and never overlap other cards: ${JSON.stringify(spreadGeo)}`);
  await p.fill('.tb-slot[data-n="3"] .tb-slip-editor', 'The council convenes while the weir gate is jammed.');
  await p.click('.tb-slot[data-n="3"] .tb-plan-done');
  await p.waitForSelector('.tb-slot[data-n="3"] .tb-slip-editor', { state: 'detached' });
  await p.waitForSelector('.tb-slot[data-n="3"] .tb-sheet-slip');
  ok((await p.locator('.tb-slot[data-n="3"] .tb-sheet-slip').textContent()).includes('weir gate is jammed'), 'Done button saved spread plan and attached slip');

  // Spread plan slips and plan-only cards show plan prose without the editor's "Stage: ..." prefix
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/3`, {
    status: 'drafted',
    plan: 'The council convenes while the weir gate is jammed.',
  });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.tb-slot[data-n="3"] .tb-sheet-slip');
  const slipText = (await p.locator('.tb-slot[data-n="3"] .tb-sheet-slip').textContent()).trim();
  ok(slipText.includes('The council convenes') && !/^Stage:/i.test(slipText), `spread slip shows plan prose without Stage prefix: "${slipText}"`);
  // Opening the slip still shows Stage: drafted in the editable textarea
  await p.click('.tb-slot[data-n="3"] .tb-sheet-slip');
  await p.waitForSelector('.tb-slot[data-n="3"] .tb-slip-editor');
  ok((await p.inputValue('.tb-slot[data-n="3"] .tb-slip-editor')).includes('Stage: drafted'), 'editor textarea preserves Stage line');
  await p.close();
});

await check('dashboard: status without Step back omits "null", Enter on a part tab keeps focus, double-pressing + New chapter adds one, plain letters never open or alter chapters, and Enter/Write open at end', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    parts: [{ n: 1, title: 'Part I · Ebb' }, { n: 2, title: 'Part II · Flood' }],
    chapters: [
      { n: 1, part: 1, title: 'White Ground', text: 'Ines knelt beside the outer stake.' },
      { n: 2, part: 2, title: 'The Salt Tally', text: 'Hale lifted the third sluice before noon.' },
    ],
  });
  const p = await openTable(a);

  // 1. Enter on a part tab switches parts AND keeps keyboard focus on that tab
  const part1Tab = p.locator('.tb-part-tab', { hasText: 'Part I · Ebb' });
  await part1Tab.focus();
  await p.keyboard.press('Enter');
  await p.waitForSelector('.tb-sheet[data-n="1"]');
  const focusedTab = await p.evaluate(() => ({
    isTab: document.activeElement?.classList.contains('tb-part-tab'),
    selected: document.activeElement?.getAttribute('aria-selected'),
    text: document.activeElement?.textContent || '',
  }));
  equal(focusedTab.isTab, true, 'Enter on a part tab keeps focus on the part tab');
  equal(focusedTab.selected, 'true', 'Focused part tab is selected');
  ok(focusedTab.text.includes('Part I · Ebb'), 'Focus stayed on Part I tab');

  // 2. Double-pressing + New chapter adds only ONE chapter, whether the PUT is delayed or fast
  let putCount = 0;
  await p.route(`**/api/manuscripts/${t.MS}/draft`, async (route) => {
    if (route.request().method() === 'PUT') {
      putCount++;
      await new Promise((r) => setTimeout(r, 150));
    }
    await route.continue();
  });
  const addBtn = p.locator('.tb-add-chapter');
  await addBtn.dblclick();
  await p.waitForFunction(() => document.querySelectorAll('.tb-sheet').length >= 2);
  await p.waitForTimeout(300);
  await p.unroute(`**/api/manuscripts/${t.MS}/draft`);
  equal(putCount, 1, 'double-pressing + New chapter sends only one PUT when delayed');
  equal(a.meta().chapters.length, 3, 'double-pressing + New chapter adds only one chapter when delayed');

  // 2b. Fast un-delayed double-press also adds only ONE chapter
  await p.waitForTimeout(200);
  let fastPutCount = 0;
  await p.route(`**/api/manuscripts/${t.MS}/draft`, async (route) => {
    if (route.request().method() === 'PUT') fastPutCount++;
    await route.continue();
  });
  await p.locator('.tb-add-chapter').click();
  await p.waitForTimeout(50);
  await p.locator('.tb-add-chapter').click();
  await p.waitForFunction(() => document.querySelectorAll('.tb-sheet').length >= 3);
  await p.waitForTimeout(500);
  await p.unroute(`**/api/manuscripts/${t.MS}/draft`);
  equal(fastPutCount, 1, 'fast double-press on + New chapter sends only one PUT');
  equal(a.meta().chapters.length, 4, 'fast double-press on + New chapter adds only one chapter');

  // 3. Status message without Step back never appends the literal word "null"
  await p.route(`**/api/manuscripts/${t.MS}/draft`, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Disk full.' }) }) : route.continue()));
  await p.click('.tb-add-chapter');
  await p.waitForSelector('.tb-status:not([hidden])');
  const statusText = await p.locator('.tb-status').textContent();
  await p.unroute(`**/api/manuscripts/${t.MS}/draft`);
  ok(!statusText.includes('null'), `status without Step back must not contain "null" (got "${statusText}")`);

  // 4. Plain letters typed on the dashboard never open or alter any chapter file, at 90 ms or 30 ms per key
  const filesBefore = a.files();
  const phrases = ['the tide turned', 'he waited', 'dawn came', 'salt and tide'];
  for (const delay of [90, 30]) {
    for (const phrase of phrases) {
      if (await p.evaluate(() => !document.getElementById('hand')?.hidden)) {
        await p.keyboard.press('Escape');
        await p.waitForFunction(() => document.getElementById('hand')?.hidden);
      }
      await p.locator('.tb-title-text').click();
      await p.keyboard.type(phrase, { delay });
      await p.waitForTimeout(120);
      ok(await p.locator('.page.studio-table').isVisible(), `"${phrase}" at ${delay} ms stays on the dashboard`);
      equal(await p.locator('.writing-page .cm-content').count(), 0, `"${phrase}" at ${delay} ms never opens the editor`);
      equal(a.files(), filesBefore, `"${phrase}" at ${delay} ms leaves every chapter file byte for byte as it was`);
    }
  }
  if (await p.evaluate(() => !document.getElementById('hand')?.hidden)) {
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.getElementById('hand')?.hidden);
  }

  // 5. Enter on the dashboard opens the chapter you stopped in with the caret at the end
  await p.locator('.tb-title-text').click();
  await p.keyboard.press('Enter');
  await p.waitForSelector('.writing-page .cm-content');
  const caretFromEnter = await p.evaluate(() => {
    const v = window.AX.state.page.view;
    const head = v.state.selection.main.head;
    const doc = v.state.doc.toString();
    return {
      hash: location.hash,
      before: doc.slice(Math.max(0, head - 12), head),
      afterChar: doc[head] || '',
    };
  });
  ok(caretFromEnter.hash.includes('#studio/' + t.MS + '/02'), `Enter opens stopped chapter 2 (got ${caretFromEnter.hash})`);
  equal(caretFromEnter.before, 'before noon.', 'Enter puts caret at the end of the stopped chapter');
  ok(caretFromEnter.afterChar === '' || caretFromEnter.afterChar === '\uE000' || caretFromEnter.afterChar === '\n', `caret is at chapter end (afterChar=${JSON.stringify(caretFromEnter.afterChar)})`);
  equal(a.files(), filesBefore, 'Enter leaves chapter files unchanged');

  // 6. Plain Write button also opens the stopped chapter with the caret at the end
  await p.keyboard.press('Alt+m');
  await p.waitForSelector('.page.studio-table .tb-write-btn');
  await p.click('.tb-write-btn');
  await p.waitForSelector('.writing-page .cm-content');
  const caretFromWrite = await p.evaluate(() => {
    const v = window.AX.state.page.view;
    const head = v.state.selection.main.head;
    const doc = v.state.doc.toString();
    return {
      hash: location.hash,
      before: doc.slice(Math.max(0, head - 12), head),
      afterChar: doc[head] || '',
    };
  });
  ok(caretFromWrite.hash.includes('#studio/' + t.MS + '/02'), `Write opens stopped chapter 2 (got ${caretFromWrite.hash})`);
  equal(caretFromWrite.before, 'before noon.', 'Write puts caret at the end of the stopped chapter');
  ok(caretFromWrite.afterChar === '' || caretFromWrite.afterChar === '\uE000' || caretFromWrite.afterChar === '\n', `caret is at chapter end (afterChar=${JSON.stringify(caretFromWrite.afterChar)})`);
  equal(a.files(), filesBefore, 'Write leaves chapter files unchanged');
  await p.close();
});

await check('long-named 25-chapter novel: wrapped dashboard Part tabs stay clear, cards carry full-title tooltips, and embedded left bar stays roomy with compact Part headings and Mordant vine clearance', async () => {
  const parts = [
    { n: 1, title: 'Part I · The Low-Water Reckoning' },
    { n: 2, title: 'Part II · The Flooded Causeway and the Stolen Wheel' },
    { n: 3, title: 'Part III · The Council Chamber and the Admiralty Chart' },
    { n: 4, title: 'Part IV · The Equinox Tide' },
  ];
  const chapters = Array.from({ length: 25 }, (_, i) => ({
    n: i + 1,
    part: i < 6 ? 1 : i < 13 ? 2 : i < 19 ? 3 : 4,
    title: `Chapter ${i + 1}: The Harbourmaster's Reckoning Beside the Flooded Causeway at Dusk`,
    text: `Opening lines of chapter ${i + 1} with enough words to count cleanly.`,
  }));
  const a = await t.archive({ title: "The Clockmaker's Tidal Ledger of Varnhaven", parts, chapters });
  const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint&nav=left#studio/${t.MS}/table`, { timeout: 45000 });
  await p.waitForSelector('.page.studio-table .tb-part-tab');
  await p.evaluate(() => document.fonts.ready);

  // 1. Wrapped Part tabs on Dashboard: active tab on row 1 never overlaps row 2, and cards have full title tooltips
  await p.locator('.tb-part-tab').nth(1).click();
  await p.waitForSelector('.tb-sheet[data-n="13"] .tb-sheet-open');
  const dashRes = await p.evaluate(() => {
    const tabs = [...document.querySelectorAll('.tb-part-tab')].map((el) => ({
      on: el.classList.contains('is-on'),
      mb: getComputedStyle(el).marginBottom,
      r: el.getBoundingClientRect(),
    }));
    const onTab = tabs.find((x) => x.on);
    const belowTab = tabs.find((x) => x.r.top > onTab.r.top + 8);
    const cardBtn = document.querySelector('.tb-sheet[data-n="13"] .tb-sheet-open');
    return {
      mb: onTab?.mb,
      clearOfRow2: !belowTab || onTab.r.bottom <= belowTab.r.top + 1,
      cardTitle: cardBtn?.getAttribute('title') || '',
    };
  });
  equal(dashRes.mb, '0px', 'Part tab has no negative margin pushing its underline into row 2');
  equal(dashRes.clearOfRow2, true, 'Active wrapped Part tab stays clear of row 2');
  ok(dashRes.cardTitle.includes("Chapter 13: The Harbourmaster's Reckoning Beside the Flooded Causeway at Dusk"), 'Chapter card exposes full title tooltip');

  // 2. Embedded left bar at 1280x800 in Mordant: compact Part heading, 4+ visible chapters, Mordant vine clearance, and single-line words-of row in Edit
  await p.click('.tb-sheet[data-n="13"] .tb-sheet-open');
  await p.waitForSelector('.writing-page .cm-content');
  await p.click('#rail-edge');
  await p.waitForSelector('#rail-here.is-studio .pp-row.here');
  const railGeo = await p.evaluate(() => {
    const head = document.getElementById('head').getBoundingClientRect();
    const list = document.querySelector('#rail-here.is-studio .pp-list').getBoundingClientRect();
    const rows = [...document.querySelectorAll('#rail-here.is-studio .pp-row')];
    const visChapters = rows.filter((el) => el.classList.contains('chapter')).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > list.top + 8 && r.top < list.bottom - 8;
    }).length;
    const part3 = rows.find((el) => el.classList.contains('part') && el.textContent.includes('Part III'));
    const hereW = document.querySelector('#rail-here.is-studio .pp-row.here .pp-w').getBoundingClientRect();
    return {
      part3H: part3 ? Math.round(part3.getBoundingClientRect().height) : 999,
      visChapters,
      vineClearance: Math.round(head.right - hereW.right),
    };
  });
  ok(railGeo.part3H <= 68, `Embedded Part heading should be compact (got ${railGeo.part3H}px)`);
  ok(railGeo.visChapters >= 4, `At least 4 chapters should fit in view at 1280x800 (got ${railGeo.visChapters})`);
  ok(railGeo.vineClearance >= 30, `Mordant chapter word count must clear the right-edge vine (got ${railGeo.vineClearance}px)`);

  await p.locator('#rail-here.is-studio .pp-row.here').hover();
  await p.locator('#rail-here.is-studio .pp-row.here .pp-more').click();
  await p.waitForSelector('#rail-here.is-studio .pp-edit:not([hidden]) .pp-long');
  const editRow = await p.evaluate(() => {
    const el = document.querySelector('#rail-here.is-studio .pp-edit .pp-long');
    const r = el.getBoundingClientRect();
    return { h: Math.round(r.height), text: el.textContent.replace(/\s+/g, ' ').trim() };
  });
  ok(editRow.h <= 32, `Embedded Edit word-count line must stay on one line (got ${editRow.h}px)`);
  ok(editRow.text.includes('words of'), `Embedded Edit preserves spacing in "${editRow.text}"`);
  await p.close();
});

await t.finish();
