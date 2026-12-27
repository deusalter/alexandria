// Studio Home: chapter gatherings with plans and no prose, drag & keyboard reordering with Step back,
// aligned character/thread strands (including through folded acts on a 110-chapter novel),
// chapter-scoped notes, and one step into the writing page and one step out.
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

async function open(a, hash = '#studio', theme = 'mordant') {
  const p = t.watch(await (await t.context()).newPage());
  await p.goto(`${a.base}/ui/index.html?theme=${theme}&nohint${hash}`, { timeout: 45000 });
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');
  await p.evaluate(() => document.fonts.ready);
  return p;
}

await check('Studio Home opens on #studio, renders real prose/plan words, single Write button when same chapter, and steps in and out', async () => {
  const a = await t.archive({
    title: 'The Salt Assize',
    parts: [{ n: 1, title: 'Low Water' }],
    chapters: [
      { n: 1, title: 'The Assessor’s Barge', part: 1, text: 'Ines stood at the quay while Hale checked the barrels.\n\nThe salt had crusted on the oak.' },
      { n: 2, title: 'White Ground', part: 1, text: '' },
      { n: 3, title: 'The Tally', part: 1, text: '' },
    ],
  });

  // Give chapter 2 a plan (no prose) and chapter 3 a single open question (thought)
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

  // Add linked notes in a folder matching the novel
  writeFile(a.dir, 'memory/notes/The Salt Assize/Ines.md', '# Ines\n\nDeputy assessor who reads the [[Duplicate Ledger]] by lantern light.\n');
  writeFile(a.dir, 'memory/notes/The Salt Assize/Duplicate Ledger.md', '# Duplicate Ledger\n\nKept behind the third sluice since 1889.\n');
  writeFile(a.dir, 'memory/notes/The Salt Assize/Unrelated Harbour.md', '# Unrelated Harbour\n\nFar north across the straits.\n');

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

  // Top Write button stands beside stopped chapter; lower Write button is NOT duplicated when same chapter is selected
  equal(await p.locator('.sh-head .sh-write-btn').textContent(), 'Write', 'top button says Write');
  equal(await p.locator('.sh-head .sh-stopped').textContent(), 'The Assessor’s Barge', 'stopped chapter beside Write');
  equal(await p.locator('.sh-write-btn-sub').count(), 0, 'no duplicate Write button when selected === stopped');

  // Sheets show real words (prose on ch 1, plan on ch 2, question on ch 3) and nothing under 13px
  const sheetInfo = await p.evaluate(() => [...document.querySelectorAll('.sh-chapter')].map((col) => {
    const sheet = col.querySelector('.sh-sheet').getBoundingClientRect();
    const cap = col.querySelector('.sh-sheet-cap').getBoundingClientRect();
    const body = col.querySelector('.sh-sheet-body');
    return {
      n: Number(col.dataset.n),
      bodyText: body.textContent.trim(),
      bodyFontPx: parseFloat(getComputedStyle(body).fontSize),
      capBelowSheet: cap.top >= sheet.bottom + 4,
      title: col.querySelector('.sh-sheet-cap').textContent.trim(),
    };
  }));
  ok(sheetInfo[0].bodyText.includes('Ines stood at the quay'), 'ch 1 shows real prose');
  ok(sheetInfo[1].bodyText.includes('Ines walks the low-water flats'), 'ch 2 shows real plan words');
  ok(sheetInfo[2].bodyText.includes('Who opened the press'), 'ch 3 shows real question');
  for (const s of sheetInfo) {
    ok(s.bodyFontPx >= 13, `sheet ${s.n} font >= 13px (${s.bodyFontPx})`);
    ok(s.capBelowSheet, `sheet ${s.n} title stands clear below sheet`);
  }

  // Selecting chapter 2 reveals the lower Write button (since ch 2 !== stopped ch 1), its plan/scenes, agent remark in theme hand, and only matching notes
  await p.click('.sh-chapter[data-n="2"]');
  await p.waitForSelector('.sh-write-btn-sub');
  equal(await p.locator('.sh-write-btn-sub').textContent(), 'Write', 'lower Write button appears for a different chapter');
  ok(await p.locator('.sh-agent-spot .gloss.mk-agent[data-agent="codex"]').isVisible(), 'agent remark uses theme mk-agent hand');

  // Right pane shows book note count once and filters to matching notes (Ines, Duplicate Ledger; not Unrelated Harbour)
  const noteHead = await p.locator('.sh-notes-head-btn').textContent();
  equal(noteHead, 'The notes of this book · 3', 'single book-notes count');
  const shownNotes = await p.locator('.sh-note-title').allTextContents();
  ok(shownNotes.includes('Ines'), 'Ines note matched to ch 2');
  ok(!shownNotes.includes('Unrelated Harbour'), 'unrelated note stays off the chapter desk');

  // Expand Ines note inline and click [[Duplicate Ledger]] wikilink
  await p.click('.sh-note-title:has-text("Ines")');
  await p.waitForSelector('.sh-note-full .sh-wikilink');
  await p.click('.sh-note-full .sh-wikilink:has-text("Duplicate Ledger")');
  await p.waitForFunction(() => document.querySelector('.sh-note-card.is-open .sh-note-title')?.textContent === 'Duplicate Ledger');

  // One step into writing page and one step back out via Home button
  await p.click('.sh-write-btn-sub');
  await p.waitForSelector('.writing-page .cm-content');
  await p.click('.read-foot button:text-is("Home")');
  await p.waitForSelector('.page.studio.studio-home .sh-chapter');

  // And Alt+H from writing page also returns to Home
  await p.click('.sh-head .sh-write-btn');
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

await check('110-chapter 4-act novel folds inactive acts and aligns every strand knot to the exact center of its column', async () => {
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
  // Trigger people count once so /people is fresh
  await a.api('GET', `/api/manuscripts/${t.MS}/people?now=1`);

  const p = await open(a, `#studio/${t.MS}/home?ch=35`);
  // Act II (31 chapters) should be open, and the other 3 acts folded into spines
  equal(await p.locator('.sh-act-spine').count(), 3, '3 inactive acts folded into spines');
  equal(await p.locator('.sh-chapter').count(), 31, '31 chapters open in Act II');
  equal(await p.locator('.sh-act-count').first().textContent(), '31 chapters', 'no report-like showing X-Y text');

  // Verify every rendered knot sits horizontally centered directly under its column (<= 2px tolerance)
  await p.waitForSelector('.sh-strands:not([hidden]) .sh-knot');
  const align = await p.evaluate(() => {
    const track = document.querySelector('.sh-track');
    const tr = track.getBoundingClientRect();
    const sl = track.scrollLeft || 0;
    const colCenters = [...document.querySelectorAll('.sh-col')].map((el) => {
      const r = el.getBoundingClientRect();
      return r.left - tr.left + sl + r.width / 2;
    });
    const knots = [...document.querySelectorAll('.sh-strands-svg circle.sh-knot')];
    let maxErr = 0;
    for (const k of knots) {
      const cx = parseFloat(k.getAttribute('cx'));
      const nearest = Math.min(...colCenters.map((c) => Math.abs(c - cx)));
      if (nearest > maxErr) maxErr = nearest;
    }
    const actKnots = document.querySelectorAll('.sh-strands-svg circle.sh-knot-act-ring').length;
    return { knotCount: knots.length, actKnots, maxErr, colCount: colCenters.length };
  });
  ok(align.knotCount > 0, 'real knots drawn');
  ok(align.actKnots > 0, 'strands pass through closed act spines too');
  ok(align.maxErr <= 2, `every knot centered under its column (max error ${align.maxErr.toFixed(2)}px)`);

  // Opening a folded act expands it
  await p.locator('.sh-act-spine').first().click();
  await p.waitForFunction(() => document.querySelectorAll('.sh-act-spine').length === 2);
  await p.close();
});

await check('empty notes state never prints "No notes attached yet." and offers folder attach and inline new note', async () => {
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
  const paneText = await p.locator('.sh-pane-notes').textContent();
  ok(!/No notes attached yet/i.test(paneText), 'never shows "No notes attached yet."');
  ok(await p.locator('.sh-folder-pick:has-text("Winter Notes")').isVisible(), 'offers archive folder directly in place');
  ok(await p.locator('.sh-newnote-title').isVisible(), 'offers inline new note directly in place');

  // Attach folder in one click
  await p.click('.sh-folder-pick:has-text("Winter Notes")');
  await p.waitForFunction(() => document.querySelector('.sh-notes-head-btn')?.textContent === 'The notes of this book · 1');
  await p.close();
});

await t.finish();
