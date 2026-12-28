// Studio Home: physical gathering forms (draft / plan / thought / empty), sewn bookbinding threads,
// drag & keyboard reordering with Step back, scalable notes pane (For this chapter + folders + find + one-line New note),
// distinct Continue vs Write buttons, centered solo-thought stage, and one step in / one step out.
import fs from 'node:fs';
import path from 'node:path';
import { openStudio, equal, ok } from './helpers/studio.mjs';
import { ALL_THEMES } from './ui-harness.mjs';

const t = await openStudio();
const { check } = t.runner;

const writeFile = (root, rel, text) => {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text, 'utf8');
};

async function open(a, hash = '#studio', theme = 'mordant') {
  const p = t.watch(await (await t.context()).newPage());
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint${hash}`, { timeout: 45000 });
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');
  await p.waitForSelector('.sh-pane-notes .sh-notes-head');
  await p.evaluate(() => document.fonts.ready);
  return p;
}

await check('Studio Home distinguishes draft/plan/thought/empty forms, uses Continue vs Write, scales notes, and steps in and out', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    parts: [{ n: 1, title: 'Low Water' }],
    chapters: [
      { n: 1, title: 'The Assessor’s Barge', part: 1, text: 'Ines stood at the quay while Hale checked the barrels.\n\nThe salt had crusted on the oak.' },
      { n: 2, title: 'White Ground', part: 1, text: '' },
      { n: 3, title: 'The Tally', part: 1, text: '' },
      { n: 4, title: 'The Dyke', part: 1, text: '' },
    ],
  });

  // Ch 2 = plan, Ch 3 = thought, Ch 4 = empty
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'planned',
    plan: 'Ines walks the low-water flats with Corviston before dusk.',
    scenes: ['Arrival at the third sluice', 'Checking the duplicate ledger'],
    lines: ['It was ruled in her own hand.'],
    questions: ['Did Hale hide the tally?'],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/3`, {
    status: 'thought',
    questions: ['Who opened the press after midnight?'],
  });

  // Add notes organized into subfolders under the book's folder
  writeFile(a.dir, 'memory/notes/The Salt Assize/Characters/Ines.md', '# Ines\n\nDeputy assessor who reads the [[Duplicate Ledger]] by lantern light.\n');
  writeFile(a.dir, 'memory/notes/The Salt Assize/Places/Duplicate Ledger.md', '# Duplicate Ledger\n\nKept behind the third sluice since 1889.\n');
  writeFile(a.dir, 'memory/notes/The Salt Assize/Places/Unrelated Harbour.md', '# Unrelated Harbour\n\nFar north across the straits.\n');

  // Add a real summons remark on chapter 2
  writeFile(a.dir, 'summons/s-1.json', JSON.stringify({
    id: 's-1',
    agent: 'codex',
    date: '2026-12-26T12:00:00.000Z',
    prompt: 'Check the chronology.',
    response: ['The 1889 ledger is cited as still sealed in Chapter 1.'],
    anchor: { textId: `${t.MS}/02`, quote: 'third sluice' },
  }));

  const p = await open(a, '#studio');

  // Top button says "Continue · <stopped chapter>" as one button; no duplicate Write below when same chapter selected
  equal(await p.locator('.sh-head .sh-continue-btn').textContent(), 'Continue · The Assessor’s Barge', 'top button says Continue · <chapter>');
  equal(await p.locator('.sh-write-btn-sub').count(), 0, 'no lower Write button when selected === stopped');

  // Four distinct card forms, no status word printed inside cards, no invented empty text or "plan words"
  const sheetInfo = await p.evaluate(() => [...document.querySelectorAll('.sh-chapter')].map((col) => {
    const sheetEl = col.querySelector('.sh-sheet');
    const sheet = sheetEl.getBoundingClientRect();
    const cap = col.querySelector('.sh-sheet-cap').getBoundingClientRect();
    const body = col.querySelector('.sh-sheet-body');
    return {
      n: Number(col.dataset.n),
      classes: sheetEl.className,
      fullText: sheetEl.textContent.trim(),
      bodyText: body ? body.textContent.trim() : '',
      bodyFontPx: body ? parseFloat(getComputedStyle(body).fontSize) : 14,
      sheetH: sheet.height,
      capBelowSheet: cap.top >= sheet.bottom + 4,
    };
  }));
  ok(sheetInfo[0].classes.includes('form-draft'), 'ch 1 is a physical draft gathering');
  ok(sheetInfo[1].classes.includes('form-plan'), 'ch 2 is a single-sheet plan');
  ok(sheetInfo[2].classes.includes('form-thought'), 'ch 3 is a loose thought slip');
  ok(sheetInfo[3].classes.includes('form-empty'), 'ch 4 is an empty dashed outline');
  ok(sheetInfo[2].sheetH < sheetInfo[0].sheetH - 20, 'thought slip is shorter than a draft gathering');
  equal(sheetInfo[3].bodyText, '', 'empty chapter has no invented body text');
  for (const s of sheetInfo) {
    ok(!/\b(Drafted|Planned|Thought|Revised)\b/.test(s.fullText), `sheet ${s.n} omits stage label from card`);
    ok(!/plan words/i.test(s.fullText), `sheet ${s.n} never prints "plan words"`);
    ok(!/quiet chapter waiting/i.test(s.fullText), `sheet ${s.n} never prints invented empty text`);
    ok(s.bodyFontPx >= 13, `sheet ${s.n} font >= 13px (${s.bodyFontPx})`);
    ok(s.capBelowSheet, `sheet ${s.n} title stands clear below sheet`);
  }

  // Selecting empty chapter 4 chooses NO stage (none of Thought/Planned/Drafted/Revised checked)
  await p.click('.sh-chapter[data-n="4"]');
  await p.waitForFunction(() => document.querySelectorAll('.sh-status-btn.is-on').length === 0);

  // Selecting chapter 2 reveals lower "Write" button, Codex remark in theme hand, and structured right pane
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-write-btn-sub');
  await p.waitForSelector('.sh-agent-spot .gloss.mk-agent[data-agent="codex"]');
  await p.waitForSelector('.sh-folder-line:has-text("Places")');
  equal(await p.locator('.sh-write-btn-sub').textContent(), 'Write', 'lower button says Write');
  ok(await p.locator('.sh-agent-spot .gloss.mk-agent[data-agent="codex"]').isVisible(), 'agent remark uses theme mk-agent hand');

  // Right pane: "For this chapter" notes (no "Open" button per row), folder lines with counts, Find field, one-line New note at bottom
  equal(await p.locator('.sh-notes-head-title').textContent(), 'The notes of this book · 3', 'single book-notes count');
  equal(await p.locator('.sh-note-link').count(), 0, 'no redundant Open button beside each note');
  await p.waitForSelector('.sh-note-title:has-text("Ines")');
  const shownNotes = await p.locator('.sh-note-title').allTextContents();
  ok(shownNotes.includes('Ines'), 'Ines note shown under For this chapter');
  ok(!shownNotes.includes('Unrelated Harbour'), 'unrelated note stays collapsed inside its folder');
  ok(await p.locator('.sh-folder-line:has-text("Places")').isVisible(), 'book subfolder shown as plain line');
  ok(await p.locator('.sh-newnote-line').isVisible(), 'one-line New note sits at bottom');
  ok(await p.locator('.sh-newnote-more').isHidden(), 'new note body stays collapsed until typing');

  // Find a note filters across all book notes
  await p.fill('.sh-note-find', 'Harbour');
  await p.waitForFunction(() => document.querySelector('.sh-note-title')?.textContent === 'Unrelated Harbour');
  await p.fill('.sh-note-find', '');

  // Expand Ines note inline by clicking its title, then follow [[Duplicate Ledger]] wikilink
  await p.click('.sh-note-title:has-text("Ines")');
  await p.waitForSelector('.sh-note-full .sh-wikilink');
  await p.click('.sh-note-full .sh-wikilink:has-text("Duplicate Ledger")');
  await p.waitForFunction(() => document.querySelector('.sh-note-card.is-open .sh-note-title')?.textContent === 'Duplicate Ledger');

  // One step into the writing page. From another place the Studio is where you left it; pressed once more it is its home.
  await p.click('.sh-write-btn-sub');
  await p.waitForSelector('.writing-page .cm-content');
  await p.click('#places >> text=Library');
  await p.waitForSelector('.page.library');
  await p.click('#places >> text=Studio');
  await p.waitForSelector('.writing-page .cm-content');
  await p.click('#places >> text=Studio');
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');
  await p.click('#places >> text=Library');
  await p.waitForSelector('.page.library');
  await p.click('#places >> text=Studio');
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');

  // Alt+H from writing page also returns to Home
  await p.click('.sh-head .sh-continue-btn');
  await p.waitForSelector('.writing-page .cm-content');
  await p.keyboard.press('Alt+h');
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');
  await p.close();
});

await check('chapters and scenes reorder by keyboard and mouse drag, each with Step back undo', async () => {
  const a = await t.archive({
    title: 'Reordering Test',
    parts: [{ n: 1, title: 'Act I' }],
    chapters: [
      { n: 1, title: 'First', part: 1, text: 'Alpha prose.\n' },
      { n: 2, title: 'Second', part: 1, text: '' },
      { n: 3, title: 'Third', part: 1, text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'planned',
    plan: 'Plan for second.',
    scenes: ['Scene One', 'Scene Two'],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/3`, {
    status: 'planned',
    plan: 'Plan for third.',
    scenes: ['Scene Three'],
  });

  const p = await open(a, '#studio');
  const orderOf = () => p.locator('.sh-chapter').evaluateAll((els) => els.map((e) => Number(e.dataset.n)));
  equal(await orderOf(), [1, 2, 3], 'initial chapter order');

  // Keyboard move chapter 1 right (Alt+ArrowRight) -> [2, 1, 3]
  await p.locator('.sh-chapter[data-n="1"]').focus();
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-chapter')].map((e) => Number(e.dataset.n)).join(',') === '2,1,3');

  // Step back restores [1, 2, 3] and prose is untouched
  await p.click('.sh-undo-btn');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-chapter')].map((e) => Number(e.dataset.n)).join(',') === '1,2,3');
  equal((await a.files())['01'], 'Alpha prose.\n', 'prose never changed by chapter reorder');

  // Mouse drag chapter 3 before chapter 1 -> [3, 1, 2], then Step back -> [1, 2, 3]
  await p.dragAndDrop('.sh-chapter[data-n="3"]', '.sh-chapter[data-n="1"]');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-chapter')].map((e) => Number(e.dataset.n)).join(',') === '3,1,2');
  await p.click('.sh-undo-btn');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-chapter')].map((e) => Number(e.dataset.n)).join(',') === '1,2,3');

  // Select chapter 2, reorder scene by keyboard (Alt+ArrowDown), then move scene across to chapter 3 (Alt+ArrowRight), then Step back
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-scene-input');
  await p.locator('.sh-scene-input').first().focus();
  await p.keyboard.press('Alt+ArrowDown');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value).join('|') === 'Scene Two|Scene One');

  await p.locator('.sh-scene-input').first().focus();
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForFunction(() => document.querySelectorAll('.sh-scene-input').length === 1);
  const plansAfterMove = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans;
  equal(plansAfterMove['02'].scenes, ['Scene One'], 'ch 2 lost moved scene');
  equal(plansAfterMove['03'].scenes, ['Scene Three', 'Scene Two'], 'ch 3 received moved scene');

  // Step back returns Scene Two back to chapter 2
  await p.click('.sh-undo-btn');
  await p.waitForFunction(() => document.querySelectorAll('.sh-scene-input').length === 2);
  const plansAfterUndo = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans;
  equal(plansAfterUndo['02'].scenes, ['Scene Two', 'Scene One'], 'scene returned by Step back');
  equal(plansAfterUndo['03'].scenes, ['Scene Three'], 'ch 3 restored by Step back');
  await p.close();
});

await check('110-chapter 4-act novel folds inactive acts and aligns every sewn stitch and needle to its column', async () => {
  const parts = [
    { n: 1, title: 'Act I · Low Water' },
    { n: 2, title: 'Act II · The Assize' },
    { n: 3, title: 'Act III · Ice on the Flats' },
    { n: 4, title: 'Act IV · Spring Tide' },
  ];
  const counts = [28, 31, 27, 24];
  const chapters = [];
  let n = 1;
  for (let pi = 0; pi < parts.length; pi++) {
    for (let k = 0; k < counts[pi]; k++) {
      const hasProse = n <= 3 || n === 35 || n === 40 || n === 72 || n === 105;
      const text = hasProse
        ? `Ines met Hale at the sluice in chapter ${n}, while Corviston checked the brass scales.\n`
        : '';
      chapters.push({ n, title: `Chapter ${n} Gathering`, part: parts[pi].n, text });
      n++;
    }
  }
  const a = await t.archive({ title: 'The Great Assize', parts, chapters });
  // No manual /people?now=1 warm-up: Studio Home must fetch fresh threads automatically on first open!

  const p = await open(a, `#studio/${t.MS}/home?ch=35`);
  equal(await p.locator('.sh-act-spine').count(), 3, '3 inactive acts folded into spines');
  equal(await p.locator('.sh-chapter').count(), 31, '31 chapters open in Act II');
  equal(await p.locator('.sh-act-count').first().textContent(), '31 chapters', 'no report-like showing X-Y text');

  // Verify every sewn stitch sits centered under its column (<= 2px) and there are needles + zero grey baseline
  await p.waitForSelector('.sh-strands-wrap:not([hidden]) .sh-stitch', { state: 'attached' });
  const align = await p.evaluate(() => {
    const track = document.querySelector('.sh-track');
    const tr = track.getBoundingClientRect();
    const sl = track.scrollLeft || 0;
    const colCenters = [...document.querySelectorAll('.sh-col')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.left - tr.left + sl + r.width / 2;
    });
    const stitches = [...document.querySelectorAll('.sh-strands-svg [data-cx]')];
    let maxErr = 0;
    for (const s of stitches) {
      const cx = parseFloat(s.getAttribute('data-cx'));
      const nearest = Math.min(...colCenters.map((c) => Math.abs(c - cx)));
      if (nearest > maxErr) maxErr = nearest;
    }
    const actStitches = document.querySelectorAll('.sh-strands-svg .sh-stitch-act').length;
    const needles = document.querySelectorAll('.sh-strands-svg .sh-needle-shaft').length;
    const greyBaselines = document.querySelectorAll('.sh-strands-svg .sh-strand-base').length;
    return { stitchCount: stitches.length, actStitches, needles, greyBaselines, maxErr };
  });
  ok(align.stitchCount > 0, 'sewn stitches drawn');
  ok(align.actStitches > 0, 'sewn double stitches pass through closed act spines too');
  ok(align.needles > 0, 'threads end in a loose tail with a sewing needle');
  equal(align.greyBaselines, 0, 'no grey chart baseline across quiet chapters');
  ok(align.maxErr <= 2, `every stitch centered under its column (max error ${align.maxErr.toFixed(2)}px)`);

  // Opening a folded act expands it
  await p.locator('.sh-act-spine').first().click();
  await p.waitForFunction(() => document.querySelectorAll('.sh-act-spine').length === 2);
  await p.close();
});

await check('single thought alone centers on waiting cords and offers plain folder lines plus one-line new note', async () => {
  const a = await t.archive({
    title: 'Single Thought',
    parts: [],
    chapters: [{ n: 1, title: '', part: null, text: '' }],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, {
    status: 'thought',
    questions: ['What happens when the bridge closes for winter?'],
  });
  writeFile(a.dir, 'memory/notes/Winter Notes/Bridge.md', '# Bridge\n\nTimber piers over the estuary.\n');

  const p = await open(a, '#studio');
  // Solo thought title field below is empty and ready (no "Chapter 1" repeated in grey)
  equal(await p.locator('.sh-ch-title').getAttribute('placeholder'), '', 'solo thought title field has no repeated Chapter 1 placeholder');
  equal(await p.locator('.sh-solo-col .sh-sheet-cap').count(), 0, 'solo thought slip omits repeated Chapter 1 caption');
  ok(await p.locator('.sh-solo-stage .sh-waiting-cords').isVisible(), 'solo thought shows waiting sewing cords');
  ok(await p.locator('.sh-solo-sheet').isVisible(), 'solo thought shows generous centered slip');

  await p.waitForSelector('.sh-folder-line:has-text("Winter Notes")');
  const paneText = await p.locator('.sh-pane-notes').textContent();
  ok(!/No notes attached yet/i.test(paneText), 'never shows "No notes attached yet."');
  ok(await p.locator('.sh-folder-line:has-text("Winter Notes")').isVisible(), 'offers archive folder as plain line');
  ok(await p.locator('.sh-newnote-line').isVisible(), 'offers one-line New note');

  // Attach folder in one click
  await p.click('.sh-folder-line:has-text("Winter Notes")');
  await p.waitForFunction(() => document.querySelector('.sh-notes-head-title')?.textContent === 'The notes of this book · 1');
  await p.close();
});

await check('scenes written quickly one after the other all arrive, and what you are typing stays while an earlier one is saved', async () => {
  const a = await t.archive({ title: 'Quick Hands', chapters: [{ n: 1, title: 'One', text: '' }, { n: 2, title: 'Two', text: '' }] });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { status: 'planned', plan: 'The bell.', scenes: ['Old one', 'Old two'] });
  const p = await open(a, '#studio'); let slow = 350, fail = false;
  await p.route('**/plans/**', async (r) => {
    if (r.request().method() === 'GET') return r.fallback();
    if (fail) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The disk is full."}' });
    await new Promise((x) => setTimeout(x, slow)); return r.fallback();
  });
  const plan = async () => (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans['01'], rows = () => p.evaluate(() => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value)), add = '.sh-add-inline[placeholder="Add a scene"]';
  const shows = (want) => p.waitForFunction((w) => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value).join('|') === w, want);
  await p.click('.sh-chapter[data-n="1"]'); await p.waitForSelector('.sh-scene-input'); await p.click(add);
  for (const w of ['Salt', 'Lamps', 'Tide']) { await p.keyboard.type(w, { delay: 12 }); await p.keyboard.press('Enter'); }
  await p.keyboard.type('Half a th'); await shows('Old one|Old two|Salt|Lamps|Tide'); await p.keyboard.type('ought');
  equal(await p.inputValue(add), 'Half a thought', 'the words in hand, and the caret behind them'); equal((await plan()).scenes, ['Old one', 'Old two', 'Salt', 'Lamps', 'Tide'], 'all of them, in their order');
  ok(!await p.locator('.sh-plan-conflict').count(), 'your own changes are nobody else’s'); await p.keyboard.press('Enter'); await shows('Old one|Old two|Salt|Lamps|Tide|Half a thought');
  // Written anew and moved at once: the one it passes stays as it was.
  await p.locator('.sh-scene-input').first().fill('Old one, longer'); await p.locator('.sh-scene-input').first().press('Alt+ArrowDown'); await shows('Old two|Old one, longer|Salt|Lamps|Tide|Half a thought'); await p.waitForTimeout(900);
  equal(await rows(), ['Old two', 'Old one, longer', 'Salt', 'Lamps', 'Tide', 'Half a thought'], 'and it stays so'); equal((await plan()).scenes, await rows(), 'on the disk too');
  // Two taken away at once, while the first is still on its way.
  slow = 200; await p.locator('.sh-scene-row .sh-row-del').nth(0).click(); await p.locator('.sh-scene-row .sh-row-del').nth(1).click(); await shows('Salt|Lamps|Tide|Half a thought');
  // Nothing can be saved for a while: the words stay, and go along with the next.
  fail = true; await p.fill('.sh-plan-text', 'The bell, and after it the sea.'); await p.locator('.sh-plan-text').blur(); await p.waitForFunction(() => document.querySelector('.sh-undo-msg')?.textContent.includes('disk'));
  await p.click('.sh-chapter[data-n="2"]'); await p.click('.sh-chapter[data-n="1"]'); equal(await p.inputValue('.sh-plan-text'), 'The bell, and after it the sea.', 'they are still there when you come back');
  fail = false; slow = 0; await p.click(add); await p.keyboard.type('Last'); await p.keyboard.press('Enter'); await shows('Salt|Lamps|Tide|Half a thought|Last');
  const end = await plan(); equal([end.plan, end.scenes], ['The bell, and after it the sea.', ['Salt', 'Lamps', 'Tide', 'Half a thought', 'Last']], 'both are saved');
});

await check('words being typed are never lost across Step back, Alt+move, folder lookup, or concurrent edits', async () => {
  const a = await t.archive({
    title: 'Never Lose Words',
    parts: [{ n: 1, title: 'Act I' }],
    chapters: [
      { n: 1, title: 'One', part: 1, text: 'Ines waited at the quay.\n' },
      { n: 2, title: 'Two', part: 1, text: '' },
    ],
  });
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'planned',
    plan: 'Initial plan text.',
    scenes: ['Scene A', 'Scene B'],
  });
  writeFile(a.dir, 'memory/notes/Never Lose Words/Places/Quay.md', '# Quay\n\nTimber pier.\n');

  const p = await open(a, '#studio');

  // 1. Move a chapter, click + Chapter, write a plan for the new chapter, then Step back on "Moved chapter." -> new chapter stays!
  await p.locator('.sh-chapter[data-n="1"]').focus();
  await p.keyboard.press('Alt+ArrowRight');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-chapter')].map((e) => Number(e.dataset.n)).join(',') === '2,1');
  await p.click('.sh-add-chapter-head');
  await p.waitForFunction(() => document.querySelectorAll('.sh-chapter').length === 3);
  await p.fill('.sh-plan-text', 'Brand new chapter three plan.');
  await p.locator('.sh-plan-text').blur();
  await p.waitForTimeout(150);
  await p.click('.sh-undo-btn');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-chapter')].map((e) => Number(e.dataset.n)).join(',') === '1,2,3');
  const plansAfterUndo = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans;
  ok(plansAfterUndo['03']?.plan?.includes('Brand new chapter three plan.'), 'Step back on earlier move never deletes new chapter or its plan');

  // 2. Remove Scene A, add Scene C, then Step back -> [Scene A, Scene B, Scene C] (C preserved!)
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-scene-input');
  await p.locator('.sh-scene-row .sh-row-del').first().click();
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value).join('|') === 'Scene B');
  await p.fill('.sh-add-inline[placeholder="Add a scene"]', 'Scene C');
  await p.locator('.sh-add-inline[placeholder="Add a scene"]').press('Enter');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value).join('|') === 'Scene B|Scene C');
  await p.click('.sh-undo-btn');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value).join('|') === 'Scene A|Scene B|Scene C');

  // 3. Edit first scene and immediately press Alt+ArrowDown without blurring -> edited text is saved and moved!
  await p.locator('.sh-scene-input').first().fill('Scene A Edited');
  await p.locator('.sh-scene-input').first().press('Alt+ArrowDown');
  await p.waitForFunction(() => [...document.querySelectorAll('.sh-scene-input')].map((i) => i.value).join('|') === 'Scene B|Scene A Edited|Scene C');

  // 4. Typing a New note title + body, then opening a folder and typing into Find a note preserves the unsaved note draft!
  await p.fill('.sh-newnote-line', 'Draft Note Title');
  await p.fill('.sh-newnote-body', 'Important unsaved note words.');
  await p.click('.sh-folder-line:has-text("Places")');
  await p.fill('.sh-note-find', 'Quay');
  equal(await p.locator('.sh-newnote-line').inputValue(), 'Draft Note Title', 'new note title preserved across lookup');
  equal(await p.locator('.sh-newnote-body').inputValue(), 'Important unsaved note words.', 'new note body preserved across lookup');

  // 5. Concurrent external edit while plan textarea is focused triggers conflict notice keeping both versions (no silent overwrite),
  //    AND switching to another chapter and returning preserves local text so "Keep mine" saves it cleanly!
  await p.locator('.sh-plan-text').focus();
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/2`, {
    status: 'planned',
    plan: 'Edited in another window.',
    scenes: ['Scene B', 'Scene A Edited', 'Scene C'],
  });
  await p.waitForTimeout(300);
  await p.fill('.sh-plan-text', 'Edited in this window.');
  await p.locator('.sh-plan-text').blur();
  await p.waitForSelector('.sh-plan-conflict');
  const conflictText = await p.locator('.sh-plan-conflict').textContent();
  ok(conflictText.includes('Edited in another window.'), 'other version shown in conflict banner');
  equal(await p.locator('.sh-plan-text').inputValue(), 'Edited in this window.', 'this window draft preserved intact');

  // Switch away to ch 1 and return to ch 2 -> local draft must STILL be in the field, and Keep mine must save it
  await p.click('.sh-chapter[data-n="1"]');
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-plan-conflict');
  equal(await p.locator('.sh-plan-text').inputValue(), 'Edited in this window.', 'local conflicted draft survives chapter switch');
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const keptPlans = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans;
  equal(keptPlans['02'].plan, 'Edited in this window.', 'Keep mine saves the preserved local draft');

  // 6. Concurrent first saves on a chapter with no plan file yet detect conflict via emptyRev,
  //    AND adding words + changing stage during the conflict keeps BOTH text and stage on "Keep mine"!
  await p.click('.sh-chapter[data-n="1"]');
  await p.locator('.sh-plan-text').focus();
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/1`, { status: 'planned', plan: 'First save from window B.' });
  await p.waitForTimeout(300);
  await p.fill('.sh-plan-text', 'First save from window A.');
  await p.locator('.sh-plan-text').blur();
  await p.waitForSelector('.sh-plan-conflict');
  const firstConflict = await p.locator('.sh-plan-conflict').textContent();
  ok(firstConflict.includes('First save from window B.'), 'concurrent first save detects window B creation');

  await p.fill('.sh-plan-text', 'First save from window A with extra words.');
  await p.click('.sh-status-btn:has-text("Drafted")');
  equal(await p.locator('.sh-plan-text').inputValue(), 'First save from window A with extra words.', 'stage click during conflict keeps local text');
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const ch1Plans = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans;
  equal(ch1Plans['01'].plan, 'First save from window A with extra words.', 'Keep mine saves extra words typed during conflict');
  equal(ch1Plans['01'].status, 'drafted', 'Keep mine also saves stage changed during conflict');

  // 7. Stage-only conflict without touching the empty textarea preserves the other window's untouched plan text!
  await p.click('.sh-add-chapter-head');
  await p.waitForFunction(() => document.querySelectorAll('.sh-chapter').length === 4);
  await p.locator('.sh-plan-text').focus();
  await a.api('PUT', `/api/manuscripts/${t.MS}/plans/4`, { status: 'thought', plan: 'Remote words kept intact.' });
  await p.waitForTimeout(300);
  await p.click('.sh-status-btn:has-text("Planned")');
  await p.waitForSelector('.sh-plan-conflict');
  await p.click('.sh-status-btn:has-text("Drafted")');
  await p.click('.sh-plan-conflict-btn:has-text("Keep mine")');
  await p.waitForFunction(() => !document.querySelector('.sh-plan-conflict'));
  const ch4Plans = (await a.api('GET', `/api/manuscripts/${t.MS}/plans`)).plans;
  equal(ch4Plans['04'].status, 'drafted', 'stage-only Keep mine saves chosen stage');
  equal(ch4Plans['04'].plan, 'Remote words kept intact.', 'stage-only Keep mine never erases other window plan text');
  await p.close();
});

await check('a book asks for counts and its own matches, then releases the connection when you leave', async () => {
  const a = await t.archive({ title: 'Ferry', parts: [], chapters: [{ n: 1, title: 'The crossing', text: 'Orchard beside the river.' }] });
  for (let i = 0; i < 80; i++) writeFile(a.dir, 'memory/notes/Ferry/Places/Sand ' + i + '.md', 'Behind the dunes. '.repeat(20));
  writeFile(a.dir, 'memory/notes/Ferry/Places/Orchard.md', 'On the hill.');
  writeFile(a.dir, 'memory/notes/Another/Orchard.md', 'Elsewhere.');
  await a.api('GET', '/api/notes/tree?sync=1');
  await a.api('PUT', '/api/notes/privacy', { folders: [{ folder: 'Ferry/Places', allowAgents: false }] });
  const p = t.watch(await (await t.context()).newPage());
  const lists = [], cards = [];
  p.on('request', r => { if (r.url().includes('/api/notes/list?')) lists.push(r.url()); });
  p.on('response', r => { if (r.url().endsWith('/api/studio/notes')) cards.push(r); });
  await p.goto(a.base + '/ui/index.html?nohint#studio');
  await p.waitForSelector('.sh-note-title:has-text("Orchard")');
  equal(lists.length, 0, 'no archive list');
  const first = await cards[0].body();
  ok(first.length < 1500, 'no excerpts for closed folders: ' + first.length);
  const data = JSON.parse(first);
  equal(data.notes.map(n => n.path), ['Ferry/Places/Orchard.md'], 'the chapter match belongs to this book');
  equal(data.notes[0].allowAgents, false, 'a matching note stays closed');
  equal(data.total, 81, 'the other titles are counted');
  await p.click('.sh-folder-line:has-text("Places")');
  await p.waitForSelector('.sh-folder-contents .sh-note-card');
  const folder = await cards.find(r => r.request().postDataJSON().folder).json();
  equal(folder.notes.length, 81, 'the folder is brought on demand');
  ok(folder.notes.every(n => n.allowAgents === false), 'the folder keeps the same privacy');

  await p.evaluate(() => {
    const get = window.fetch;
    window.fetch = (url, init) => {
      if (!String(url).endsWith('/api/studio/notes') || !JSON.parse(init.body).find) return get(url, init);
      window.pendingFind = init.signal;
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    };
  });
  await p.fill('.sh-note-find', 'sand');
  await p.waitForFunction(() => window.pendingFind);
  await p.click('#places a[href="#human-memory"]');
  await p.waitForSelector('.nc-dir');
  ok(await p.evaluate(() => window.pendingFind.aborted), 'Find released when leaving');
  ok(!lists.some(url => url.includes('recursive=false')), 'the tree already names every direct note');
  await p.close();
});

await check('the chapters and the plan stand before anything that reads the notes has answered', async () => {
  const a = await t.archive({ title: 'Ferry', parts: [], chapters: [{ n: 1, title: 'The crossing', text: 'Orchard beside the river.' }, { n: 2, title: 'The far bank', text: 'Nobody waited.' }] });
  writeFile(a.dir, 'memory/notes/Ferry/Orchard.md', 'On the hill.');
  writeFile(a.dir, 'memory/notes/Ferry/Bank.md', 'The far bank is steep.');
  const p = t.watch(await (await t.context()).newPage()), held = { notes: [], asked: [], names: [] };
  await p.route('**/api/studio/notes', r => held.notes.push(r));
  await p.route('**/api/manuscripts/*/asked', r => held.asked.push(r));
  await p.route('**/api/manuscripts/*/people/notes', r => held.names.push(r));
  const until = async (what, n) => { while (held[what].length < n) await new Promise(r => setTimeout(r, 20)); };
  const beside = () => p.locator('.sh-pane-notes > *').count();
  await p.goto(a.base + '/ui/index.html?nohint#studio');
  await p.waitForSelector('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-pane-plan .sh-status-row');
  await until('names', 1); equal(await beside(), 0, 'nothing is said of the notes yet');
  await held.names[0].continue(); await until('notes', 1);
  // Another chapter is chosen meanwhile. Only its answer counts, and not that the first one failed.
  await p.click('.sh-chapter[data-n="1"]'); await until('notes', 2);
  await held.notes[0].abort(); await p.waitForTimeout(100);
  equal(await beside(), 0, 'what is not asked any more has no say');
  await held.notes[1].continue();
  await p.waitForSelector('.sh-note-title:has-text("Orchard")');
  equal(await p.locator('.sh-pane-plan .sh-agent-spot').count(), 0, 'nobody has answered yet');
  await held.asked[0].fulfill({ json: { asked: [{ state: 'done', agent: 'claude', about: { n: 1 }, ask: 'Does the river come first?', say: 'It stands in the second line.' }] } });
  await p.waitForSelector('.sh-pane-plan .sh-agent-spot:has-text("second line")');
  await p.close();
});

await check('when the notes cannot be read, a new note goes to the folder of the book, which keeps it', async () => {
  const a = await t.archive({ title: 'Ferry', parts: [], chapters: [{ n: 1, title: 'The crossing', text: 'Orchard beside the river.' }] });
  writeFile(a.dir, 'memory/notes/Research/Orchard.md', 'On the hill.');
  await a.api('PUT', `/api/manuscripts/${t.MS}/belongs`, { folders: ['Research'], showFirst: false });
  const p = t.watch(await (await t.context()).newPage());
  await p.route('**/api/studio/notes', r => r.abort());
  await p.goto(a.base + '/ui/index.html?nohint#studio');
  await p.waitForSelector('.sh-newnote-one');
  await p.fill('.sh-newnote-one input', 'The bell');
  await p.focus('.sh-newnote-one textarea'); await p.keyboard.type('It rings twice.');
  await p.click('.sh-newnote-save');
  const at = path.join(a.dir, 'memory/notes/Research/The bell.md');
  for (let i = 0; i < 200 && !fs.existsSync(at); i++) await new Promise(r => setTimeout(r, 25));
  equal(fs.readFileSync(at, 'utf8').trim(), 'It rings twice.');
  equal((await a.api('GET', `/api/manuscripts/${t.MS}/belongs`)).folders, ['Research']);
  await p.close();
});

await check('early book (up to 4 chapters) sets open leaf large without scrollbars, keeps empty chapters small, hides strands under 3 written chapters, uses one focus mark, and opens on Enter/double-click', async () => {
  const longOpening = [
    'White ground stretched from the timber slipway to the outer stake where Ines knelt with her brass rule.',
    'She checked the notch Corviston had cut at Candlemas, half a hand lower than the winter register.',
    'Down by the drying pans, Hale lifted the shutter on the third sluice while the bell rang.',
  ].join('\n\n');
  const a = await t.archive({
    title: 'The Salt Assize',
    parts: [],
    chapters: [
      { n: 1, title: 'White Ground', text: longOpening },
      { n: 2, title: 'The Salt Tally', text: '' },
    ],
  });
  await a.api('GET', `/api/manuscripts/${t.MS}/people?now=1`);
  const p = await open(a, `#studio/${t.MS}/home`);
  await p.waitForSelector('.sh-panorama.is-early .sh-chapter.is-early-lead');
  await p.waitForTimeout(250);

  // Keyboard focus on the already-open chapter shows ONE mark (no outer outline on .sh-chapter or double outline on .sh-sheet)
  await p.keyboard.press('Tab');
  await p.locator('.sh-chapter[data-n="1"]').focus();
  const initial = await p.evaluate(() => {
    const col1 = document.querySelector('.sh-chapter[data-n="1"]');
    const col2 = document.querySelector('.sh-chapter[data-n="2"]');
    const sheet1 = col1.querySelector('.sh-sheet');
    const track = document.querySelector('.sh-track');
    const strandsWrap = document.querySelector('.sh-strands-wrap');
    const paras = [...col1.querySelectorAll('.sh-leaf-p')].map((e) => e.textContent);
    return {
      lead1: col1.classList.contains('is-early-lead'),
      lead2: col2.classList.contains('is-early-lead'),
      w1: Math.round(col1.getBoundingClientRect().width),
      w2: Math.round(col2.getBoundingClientRect().width),
      noScroll: track.scrollWidth <= track.clientWidth + 1,
      strandsHidden: strandsWrap.hidden,
      colOutline: getComputedStyle(col1).outlineStyle,
      sheetOutline: getComputedStyle(sheet1).outlineStyle,
      paras,
    };
  });
  ok(initial.lead1 && !initial.lead2, 'written chapter 1 leads the early-book row');
  ok(initial.w1 > initial.w2 * 1.4, `written leaf (${initial.w1}px) is substantially wider than empty companion (${initial.w2}px)`);
  ok(initial.noScroll, 'no horizontal overflow or scrollbar with two chapters');
  ok(initial.strandsHidden, 'strands stay hidden until three chapters have words');
  equal(initial.colOutline, 'none', 'no outer focus box around the chapter wrapper');
  equal(initial.sheetOutline, 'none', 'selected focused sheet uses a single border mark instead of a second outline');
  equal(initial.paras.length, 3, 'all real opening paragraphs appear intact on the leaf');
  ok(initial.paras[2].endsWith('bell rang.'), 'opening words are never shortened mid-word');

  // Selecting the empty chapter moves only the mark and plan desk; chapter 1 keeps the large leaf (no jump)
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForFunction(() => document.querySelector('.sh-chapter[data-n="2"]')?.classList.contains('is-selected'));
  const afterEmptyClick = await p.evaluate(() => {
    const col1 = document.querySelector('.sh-chapter[data-n="1"]');
    const col2 = document.querySelector('.sh-chapter[data-n="2"]');
    return {
      lead1: col1.classList.contains('is-early-lead'),
      lead2: col2.classList.contains('is-early-lead'),
      w1: Math.round(col1.getBoundingClientRect().width),
      w2: Math.round(col2.getBoundingClientRect().width),
    };
  });
  ok(afterEmptyClick.lead1 && !afterEmptyClick.lead2, 'empty chapter never takes the large room');
  equal(afterEmptyClick.w1, initial.w1, 'chapter 1 width does not jump when selecting empty chapter');
  equal(afterEmptyClick.w2, initial.w2, 'chapter 2 width does not jump when selected');

  // Enter on the large leaf opens the chapter writing page
  await p.click('.sh-chapter[data-n="1"]');
  await p.locator('.sh-chapter[data-n="1"]').focus();
  await p.keyboard.press('Enter');
  await p.waitForFunction((id) => location.hash.includes(`#studio/${id}/01`), t.MS);

  // Return to Home and double-click the large leaf -> opens writing page too
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, t.MS);
  await p.waitForSelector('.sh-chapter[data-n="1"].is-early-lead');
  await p.dblclick('.sh-chapter[data-n="1"]');
  await p.waitForFunction((id) => location.hash.includes(`#studio/${id}/01`), t.MS);

  // Five chapters stay in the standard panorama row (not early-book mode)
  await p.evaluate((id) => { location.hash = `#studio/${id}/home`; }, t.MS);
  await p.waitForSelector('.sh-add-chapter-head');
  for (let i = 0; i < 3; i++) {
    await p.click('.sh-add-chapter-head');
    const want = 3 + i;
    await p.waitForFunction((n) => document.querySelectorAll('.sh-chapter').length === n, want);
  }
  equal(await p.locator('.sh-panorama.is-early').count(), 0, 'five chapters leave early-book mode');
  await p.close();
});

await check('Continue button shortens long titles with an end ellipsis and preserves room on both sides in every theme, width and script', async () => {
  const titles = [
    { n: 1, label: 'long-en', title: 'A Very Long Chapter Title Across the Winter Estuary and Beyond', expectClip: true },
    { n: 2, label: 'german', title: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe', expectClip: true },
    { n: 3, label: 'arabic', title: 'رحلة طويلة عبر المصب الشتوي وما وراءه إلى البحر البعيد', expectClip: true },
    { n: 4, label: 'chinese', title: '冬日河口漫长航程与远方海岸线上的灯塔守望者', expectClip: true },
    { n: 5, label: 'devanagari', title: 'शीतकालीन मुहाने के पार दूर समुद्र तट की लंबी यात्रा', expectClip: true },
    { n: 6, label: 'short', title: 'Toll', expectClip: false },
  ];
  const a = await t.archive({
    title: 'The Salt Assize',
    parts: [{ n: 1, title: 'Low Water' }],
    chapters: titles.map((c) => ({ n: c.n, title: c.title, part: 1, text: `Words for chapter ${c.n}.\n` })),
  });
  const p = await open(a, `#studio/${t.MS}/home`, 'proof');

  const inspectButton = (expectClip, ctxLabel) => p.evaluate(({ expectClip: shouldClip, label }) => {
    const head = document.querySelector('.sh-head');
    const btn = document.querySelector('.sh-continue-btn');
    const lbl = btn?.querySelector('.sh-write-label');
    if (!head || !btn || !lbl) return [`${label}: missing continue button or label`];
    const errs = [];
    const hr = head.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const lr = lbl.getBoundingClientRect();
    const cs = getComputedStyle(btn);
    const lcs = getComputedStyle(lbl);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const bl = parseFloat(cs.borderLeftWidth) || 0;
    const brw = parseFloat(cs.borderRightWidth) || 0;
    if (br.left < -1 || br.right > window.innerWidth + 1) errs.push(`${label}: outside viewport (${Math.round(br.left)}..${Math.round(br.right)} vs ${window.innerWidth})`);
    if (br.right > hr.right + 1.5) errs.push(`${label}: past header right (${Math.round(br.right)} > ${Math.round(hr.right)})`);
    if (br.height < 24) errs.push(`${label}: shorter than 24px (${Math.round(br.height)})`);
    if (btn.scrollWidth > btn.clientWidth + 1) errs.push(`${label}: button overflows itself (${btn.scrollWidth} > ${btn.clientWidth})`);
    if (lr.left < br.left + bl + padL - 1.5) errs.push(`${label}: left padding lost (${Math.round(lr.left - br.left)} < ${Math.round(bl + padL)})`);
    if (br.right - brw - lr.right < padR - 1.5) errs.push(`${label}: right padding lost (${Math.round(br.right - brw - lr.right)} < ${Math.round(padR)})`);
    const textNode = [...lbl.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (textNode) {
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 1);
      const fr = range.getBoundingClientRect();
      if (fr.left < br.left + bl + padL - 1.5) errs.push(`${label}: start clipped on left (${Math.round(fr.left - br.left)} < ${Math.round(bl + padL)})`);
    }
    const clipped = lbl.scrollWidth > lbl.clientWidth + 1;
    if (shouldClip && !clipped) errs.push(`${label}: expected long title to truncate`);
    if (!shouldClip && clipped) errs.push(`${label}: short title unexpectedly truncated (${lbl.scrollWidth} > ${lbl.clientWidth})`);
    if (clipped && (lcs.textOverflow !== 'ellipsis' || lcs.overflowX !== 'hidden')) {
      errs.push(`${label}: clipped without ellipsis (${lcs.textOverflow}/${lcs.overflowX})`);
    }
    for (const tool of document.querySelectorAll('.sh-tools a')) {
      const tr = tool.getBoundingClientRect();
      if (tr.right > br.left + 1 && br.right > tr.left + 1 && tr.bottom > br.top + 1 && br.bottom > tr.top + 1) {
        errs.push(`${label}: overlaps tool link "${tool.textContent.trim()}"`);
      }
    }
    return errs;
  }, { expectClip, label: ctxLabel });

  // 1. All 11 themes at key widths with long English chapter title
  await a.api('PUT', '/api/state', { key: `place.${t.MS}`, value: { n: 1 } });
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/home`);
  await p.waitForSelector('.sh-continue-btn .sh-write-label');
  await p.evaluate(() => document.fonts.ready);
  equal(await p.locator('.sh-continue-btn').getAttribute('title'), `Continue · ${titles[0].title}`, 'long-en button exposes full title');

  const failures = [];
  for (const theme of ALL_THEMES) {
    const lights = ['proof', 'mordant', 'legenda'].includes(theme) ? ['night', 'day'] : ['day'];
    for (const light of lights) {
      await p.evaluate(async ([th, li]) => {
        const { setTheme, setLight } = await import('/ui/js/themes.js');
        setTheme(th, { transient: true });
        setLight(li, { transient: true });
      }, [theme, light]);
      await p.waitForFunction(([th, li]) => document.documentElement.dataset.theme === th && document.documentElement.dataset.light === li, [theme, light]);
      await p.evaluate(() => document.fonts.ready);
      const widths = theme === 'proof' ? [[320, 768], [1024, 768], [1280, 800], [1920, 1080], [2560, 1440]] : [[1024, 768], [1280, 800], [1920, 1080]];
      for (const [w, h] of widths) {
        await p.setViewportSize({ width: w, height: h });
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        failures.push(...await inspectButton(true, `${theme}/${light}/${w}`));
      }
    }
  }

  // 2. 150% text scaling at 1280x800 in Proof dark
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.evaluate(async () => {
    const { setTheme, setLight } = await import('/ui/js/themes.js');
    setTheme('proof', { transient: true });
    setLight('night', { transient: true });
    document.documentElement.style.fontSize = '24px';
  });
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'proof' && document.documentElement.dataset.light === 'night');
  await p.evaluate(() => document.fonts.ready);
  failures.push(...await inspectButton(true, 'proof/night/1280/150%'));
  await p.evaluate(() => { document.documentElement.style.fontSize = ''; });

  // 3. German compound, Arabic, Chinese, Devanagari, and short title in Proof dark 1920x1080
  await p.setViewportSize({ width: 1920, height: 1080 });
  for (const c of titles.slice(1)) {
    await a.api('PUT', '/api/state', { key: `place.${t.MS}`, value: { n: c.n } });
    await p.reload();
    await p.waitForSelector('.sh-continue-btn .sh-write-label');
    await p.evaluate(() => document.fonts.ready);
    equal(await p.locator('.sh-continue-btn').getAttribute('title'), `Continue · ${c.title}`, `${c.label} button exposes full title`);
    failures.push(...await inspectButton(c.expectClip, `proof/night/1920/${c.label}`));
  }

  equal(failures, [], 'Continue button geometry across all themes, widths, scaling and scripts');
  await p.close();
});

await check('Studio Home switcher, gathering sheets at 150% scale, strands, and editor drawers stay uncropped', async () => {
  const prose = (lead) =>
    `${lead} The sounding lead came up coated with pale clay and shell fragments from forty fathoms below the ridge. ` +
    `Eleanor and Marco checked the compass bearing while Captain Hargrave noted the drift in the winter logbook. `;
  const a = await t.archive({
    title: 'The Winter Estuary and the Soundings Beneath',
    parts: [{ n: 1, title: 'Out' }],
    chapters: [1, 2, 3, 4, 5].map((n) => ({
      n,
      part: 1,
      title: n === 1 ? 'An Account of the Soundings Under the Ice Sheet' : `Chapter ${n}`,
      text: prose(`Chapter ${n} opening.`).repeat(4),
    })),
  });
  await a.api('POST', '/api/manuscripts', { title: 'The Cost of a Thing Across Two Winters' });
  await a.api('PUT', '/api/state', { key: `place.${t.MS}`, value: { n: 4 } });
  writeFile(
    a.dir,
    'memory/notes/Reading/An Account of the Soundings Under the Ice Sheet and Foghorn Acoustics.md',
    '# An Account of the Soundings Under the Ice Sheet and Foghorn Acoustics\n\nNotes on winter soundings.\n'
  );
  await a.api('GET', '/api/notes/tree?sync=1');

  const p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 } })).newPage());
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/home`, { timeout: 45000 });
  await p.waitForSelector('.sh-chapter');
  await p.waitForSelector('.sh-proj-direct .sh-proj-label');

  const failures = [];
  for (const [theme, light, fsPx] of [
    ['proof', 'night', ''],
    ['proof', 'night', '20px'],
    ['proof', 'night', '24px'],
    ['mordant', 'day', ''],
    ['mordant', 'day', '24px'],
    ['legenda', 'night', ''],
    ['legenda', 'night', '24px'],
  ]) {
    await p.evaluate(async ([th, li, fsz]) => {
      const { setTheme, setLight } = await import('/ui/js/themes.js');
      setTheme(th, { transient: true });
      setLight(li, { transient: true });
      document.documentElement.style.fontSize = fsz;
      window.dispatchEvent(new Event('resize'));
    }, [theme, light, fsPx]);
    await p.waitForFunction(([th, li]) => document.documentElement.dataset.theme === th && document.documentElement.dataset.light === li, [theme, light]);
    await p.evaluate(() => document.fonts.ready);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const tag = `${theme}/${light}/${fsPx || '100%'}`;
    const errs = await p.evaluate((label) => {
      const out = [];
      const proj = document.querySelector('.sh-proj-direct');
      const projLbl = proj?.querySelector('.sh-proj-label');
      const more = document.querySelector('.sh-works-toggle');
      if (!proj || !projLbl || !more) {
        out.push(`${label}: missing switcher elements`);
      } else {
        const pr = proj.getBoundingClientRect();
        const mr = more.getBoundingClientRect();
        const lcs = getComputedStyle(projLbl);
        if (proj.scrollWidth > proj.clientWidth + 1) out.push(`${label}: sh-proj-direct overflows itself`);
        if (pr.right > mr.left + 1 && pr.bottom > mr.top + 1 && mr.bottom > pr.top + 1) {
          out.push(`${label}: sh-proj-direct overlaps More`);
        }
        if (projLbl.scrollWidth > projLbl.clientWidth + 1 && (lcs.textOverflow !== 'ellipsis' || lcs.overflowX !== 'hidden')) {
          out.push(`${label}: sh-proj-label clipped without ellipsis`);
        }
      }
      for (const ch of document.querySelectorAll('.sh-chapter')) {
        const sh = ch.querySelector('.sh-sheet')?.getBoundingClientRect();
        const body = ch.querySelector('.sh-sheet-body')?.getBoundingClientRect();
        const foot = ch.querySelector('.sh-sheet-foot')?.getBoundingClientRect();
        const cap = ch.querySelector('.sh-sheet-cap')?.getBoundingClientRect();
        if (sh && foot && foot.bottom > sh.bottom + 1.5) out.push(`${label}: sh-sheet-foot overflows sh-sheet`);
        if (body && foot && body.bottom > foot.top + 1.5) out.push(`${label}: sh-sheet-body overlaps sh-sheet-foot`);
        if (foot && cap && foot.bottom > cap.top + 1.5) out.push(`${label}: sh-sheet-foot overlaps sh-sheet-cap`);
      }
      for (const btn of document.querySelectorAll('.sh-strand-name')) {
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height < 23.5) out.push(`${label}: sh-strand-name shorter than 24px (${Math.round(r.height)})`);
      }
      return out;
    }, tag);
    failures.push(...errs);
  }

  // Check Studio editor Contents (.pp-more >= 24px) and Beside (.begin-name / .begin-n stay in bounds)
  await p.setViewportSize({ width: 1024, height: 768 });
  await p.evaluate(() => { document.documentElement.style.fontSize = ''; });
  await p.goto(`${a.base}/ui/index.html?theme=proof&light=night&nohint#studio/${t.MS}/01`, { timeout: 45000 });
  await p.waitForSelector('.writing-page .cm-content');
  await p.locator('.read-foot button', { hasText: /^Contents$/ }).click();
  await p.waitForSelector('.desk-panel:not([hidden])');
  failures.push(...await p.evaluate(() => {
    const out = [];
    for (const b of document.querySelectorAll('.pp-more')) {
      const r = b.getBoundingClientRect();
      if (r.width > 0 && (r.width < 23.5 || r.height < 23.5)) out.push(`contents pp-more too small (${Math.round(r.width)}x${Math.round(r.height)})`);
    }
    return out;
  }));
  await p.keyboard.press('Escape');

  await p.locator('.read-foot button', { hasText: /^Beside$|^Notes$/ }).click();
  await p.waitForSelector('.desk-beside:not([hidden]) .beside-book:has-text("Soundings Under the Ice Sheet")');
  failures.push(...await p.evaluate(() => {
    const out = [];
    const panel = document.querySelector('.desk-beside')?.getBoundingClientRect();
    if (!panel) return ['missing desk-beside'];
    const rows = [...document.querySelectorAll('.beside-choose .beside-book')];
    if (!rows.some((r) => /Soundings Under the Ice Sheet/.test(r.textContent || ''))) {
      out.push('beside drawer did not list the long-titled note');
    }
    for (const row of rows) {
      const nm = row.querySelector('.begin-name');
      const nn = row.querySelector('.begin-n');
      if (nm) {
        const r = nm.getBoundingClientRect();
        if (r.right > panel.right + 1) out.push(`beside begin-name overflows panel (${Math.round(r.right)} > ${Math.round(panel.right)})`);
      }
      if (nn) {
        const r = nn.getBoundingClientRect();
        if (r.right > panel.right + 1) out.push(`beside begin-n overflows panel (${Math.round(r.right)} > ${Math.round(panel.right)})`);
      }
    }
    return out;
  }));

  equal(failures, [], 'Studio Home switcher, gathering sheets, strands, Contents and Beside drawer geometry');
  await p.close();
});

await t.finish();
