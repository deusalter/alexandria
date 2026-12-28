// Contest preview for studio/one-page (No Home at all):
// Made-up novel in 3, 12 and 40 chapters, with 0 and 800 notes, plus a new empty project.
import fs from 'node:fs';
import path from 'node:path';

const CH_TITLES = [
  'The Weighbridge', 'Low Water', 'The Salt Cart', 'Fog on the Mole',
  'The Customs Ledger', 'Winter Ferry', 'Harbour Bell', 'The East Slipway',
  'Night Watch', 'Letters from Calais', 'The Bailiff’s Clerk', 'Spring Tide',
  'Timber Yard', 'Rope Walk', 'The Old Lock', 'Lantern Oil',
  'Three Captains', 'The Sandbank', 'Mackerel Boats', 'North Pier',
  'Storm Glass', 'The Broken Chain', 'High Water', 'Custom House',
  'Black Ice', 'The Ferryman’s Son', 'Salt Pans', 'Grey Morning',
  'The Bell Foundry', 'Pilot Boat', 'Dry Dock', 'Coal Wharf',
  'South Channel', 'The Tide Table', 'Ambergris', 'Harbour Wall',
  'Empty Berth', 'First Light', 'The Crossing', 'Open Sea',
];

const OPENINGS = [
  'Before the first cart reached the weighbridge, the harbour fog had settled into the salt pans and muted every oarlock along the quay. Clara set her lantern beside the brass beam and waited for the customs clerk to finish counting the sacks.',
  'At low water the timber ribs of the old barge stood clear of the mud like the hull of a stranded whale. Thomas walked the narrow causeway with the tide table folded inside his coat.',
  'The bell above the customs house struck five before anyone unlocked the warehouse doors. Rain dripped steadily from the slate eaves into the barrels lined along the stone wall.',
  'No ferry had crossed since Tuesday, and the men waiting by the slipway spoke in the hushed voices people keep for sickrooms and empty chapels.',
  'On the third page of the ledger someone had crossed out two whole cargoes of coarse salt and written a date in October that did not exist on the calendar.',
  'By dusk the wind turned east and drove the smoke from the foundry low across the piers, carrying the smell of wet iron into the upper lanes.',
];

const SECOND_PARA = 'She turned the brass weight half an inch to the left until the arm hung level, then wrote the figure into the margin of her pocket book. Outside, the harbour master called once across the basin, and a lantern answered from the far end of the mole.';
const THIRD_PARA = 'Nobody on the quay believed the new clerk had come from London by accident. He asked too many questions about the winter cargoes and never once looked at the tide marks cut into the granite steps.';

function two(n) { return String(n).padStart(2, '0'); }

function makeManuscript(dir, id, title, count, { withParts = false, withHistory = false, summary = true } = {}) {
  const msDir = path.join(dir, 'manuscripts', id);
  const plansDir = path.join(msDir, 'plans');
  fs.mkdirSync(plansDir, { recursive: true });

  const chapters = [];
  const parts = withParts
    ? (count >= 30
      ? [{ n: 1, title: 'Part I · Low Water' }, { n: 2, title: 'Part II · The Ledger' }, { n: 3, title: 'Part III · Spring Tide' }]
      : [{ n: 1, title: 'Part I · Low Water' }, { n: 2, title: 'Part II · Spring Tide' }])
    : [];

  let totalWords = 0;
  for (let i = 1; i <= count; i++) {
    const chTitle = CH_TITLES[(i - 1) % CH_TITLES.length];
    const file = `${two(i)}-chapter.md`;
    const p1 = OPENINGS[(i - 1) % OPENINGS.length];
    const body = `${p1}\n\n${SECOND_PARA}\n\n${THIRD_PARA}\n`;
    fs.writeFileSync(path.join(msDir, file), body, 'utf8');
    const words = body.trim().split(/\s+/).length;
    totalWords += words;
    const part = withParts
      ? (count >= 30 ? (i <= 14 ? 1 : i <= 28 ? 2 : 3) : (i <= 6 ? 1 : 2))
      : undefined;
    chapters.push({
      id: `${id}/${two(i)}`,
      n: i,
      title: chTitle,
      file,
      words,
      ...(part != null ? { part } : {}),
      ...(summary && i === 1 ? { summary: 'Clara holds the weighbridge open after curfew.' } : {}),
    });
  }

  // Structured plan on Chapter 1 and Chapter 3 to verify readable lossless display in the Plan card
  fs.writeFileSync(
    path.join(plansDir, '01-the-weighbridge.md'),
    [
      '---',
      'status: drafted',
      '---',
      '',
      'The harbour closes before dawn. Clara refuses to leave the weighbridge until the last salt cart is weighed and entered.',
      '',
      '## Scenes',
      '- Fog on the quay before five',
      '- The customs clerk checks the ledger margin',
      '- Lantern signal from the far end of the mole',
      '',
      '## Lines',
      '> You can count the salt, not the sea.',
      '> Every tide pays back what the ledger hides.',
      '',
      '## Open',
      '- Does Thomas know the October date was forged?',
      '- Who left the brass weight turned half an inch?',
      '',
    ].join('\n'),
    'utf8'
  );
  if (count >= 3) {
    fs.writeFileSync(
      path.join(plansDir, '03-the-salt-cart.md'),
      'Rain keeps the drivers inside the customs shed while the bailiff inspects the iron seals.\n\n## Scenes\n- Unloading by lantern light\n- The missing tally stick\n',
      'utf8'
    );
  }

  fs.writeFileSync(
    path.join(msDir, 'manuscript.json'),
    JSON.stringify({ id, title, kind: 'novel', words: totalWords, targetWords: count >= 30 ? 80000 : null, parts, chapters }, null, 2),
    'utf8'
  );

  if (withHistory) {
    const vDir = path.join(msDir, 'versions');
    fs.mkdirSync(vDir, { recursive: true });
    fs.writeFileSync(
      path.join(vDir, 'v-2026-10-14.json'),
      JSON.stringify({
        id: 'v-2026-10-14',
        at: '2026-10-14T19:20:00Z',
        name: 'First draft',
        words: Math.max(120, totalWords - 180),
        order: chapters.map((c) => ({ n: c.n, title: c.title })),
        texts: { '01': OPENINGS[0] + '\n' },
      }),
      'utf8'
    );
    const dDir = path.join(msDir, 'days');
    fs.mkdirSync(dDir, { recursive: true });
    fs.writeFileSync(
      path.join(dDir, '2026.jsonl'),
      [
        JSON.stringify({ id: 'desk', from: '2026-10-12T18:00:00Z', at: '2026-10-12T19:10:00Z', day: '2026-10-12', written: 420, out: 0, before: 0, words: 420 }),
        JSON.stringify({ id: 'desk', from: '2026-10-14T18:00:00Z', at: '2026-10-14T19:30:00Z', day: '2026-10-14', written: 610, out: 0, before: 420, words: 1030 }),
        JSON.stringify({ id: 'desk', from: '2026-10-18T18:00:00Z', at: '2026-10-18T19:45:00Z', day: '2026-10-18', written: 540, out: 0, before: 1030, words: 1570 }),
      ].join('\n') + '\n',
      'utf8'
    );
  }
}

function writeNote(dir, relPath, title, body) {
  const full = path.join(dir, 'memory', 'notes', relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `# ${title}\n\n${body}\n`, 'utf8');
}

export function prepare(dir) {
  // Remove seeded sample manuscripts so our switcher is clean and focused
  const msRoot = path.join(dir, 'manuscripts');
  if (fs.existsSync(msRoot)) fs.rmSync(msRoot, { recursive: true, force: true });
  fs.mkdirSync(msRoot, { recursive: true });

  // 1) 3 chapters, 0 notes (explicitly bound to an empty folder so it has 0 book notes)
  makeManuscript(dir, 'ms-salt-3', 'Low Water', 3, { withParts: false, withHistory: false });
  fs.writeFileSync(path.join(msRoot, 'ms-salt-3', 'belongs.json'), JSON.stringify({ folders: ['Empty Book Folder'] }), 'utf8');

  // 2) 12 chapters, 24 notes, versions + days + people
  makeManuscript(dir, 'ms-salt-12', 'The Salt Weighbridge', 12, { withParts: true, withHistory: true });
  fs.writeFileSync(path.join(msRoot, 'ms-salt-12', 'belongs.json'), JSON.stringify({ folders: ['Salt Twelve'] }), 'utf8');
  const folders12 = [
    ['Characters', ['Clara Vane', 'Thomas Hale', 'The Customs Clerk', 'Harbour Master', 'Bailiff Mercer', 'Old Ferryman']],
    ['Places', ['The Weighbridge', 'East Slipway', 'Customs House', 'The Mole', 'Salt Pans', 'Bell Foundry']],
    ['Tide Tables', ['October Springs', 'Winter Neaps', 'Forged Entry', 'Fog Signals', 'Channel Depths', 'Lock Timings']],
    ['Drafting', ['Opening cadence', 'Act Two turn', 'Lantern motif', 'Sound of the bell', 'Closing image', 'Chapter 3 notes']],
  ];
  for (const [sub, names] of folders12) {
    for (const nm of names) {
      writeNote(
        dir,
        path.join('Salt Twelve', sub, `${nm}.md`),
        nm,
        `Notes on ${nm} for The Salt Weighbridge. Mentioned beside the harbour wall and the brass balance at low water.`
      );
    }
  }

  // 3) 40 chapters, 800 notes across realistic living + archive folders
  makeManuscript(dir, 'ms-salt-40', 'Harbour of Salt', 40, { withParts: true, withHistory: true });
  fs.writeFileSync(path.join(msRoot, 'ms-salt-40', 'belongs.json'), JSON.stringify({ folders: ['Salt Forty'] }), 'utf8');
  const charNames = [
    'Clara Vane', 'Thomas Hale', 'Bailiff Mercer', 'Old Ferryman', 'Harbour Master', 'Customs Clerk',
    'Agnes Ward', 'Captain Finch', 'Miller Boyd', 'Signaller Moss', 'Widow Greer', 'Pilot Rowe',
    'Cooper Shaw', 'Clerk Hollis',
  ];
  const dist800 = [
    ['Characters', 14],
    ['Places', 36],
    ['Harbour Law', 75],
    ['Correspondence', 105],
    ['Scenes and Beats', 150],
    ['Archive/Old drafts', 240],
    ['Archive/Review rounds', 180],
  ];
  let idx = 1;
  for (const [sub, cnt] of dist800) {
    for (let k = 1; k <= cnt; k++) {
      const baseName = sub === 'Characters'
        ? charNames[k - 1]
        : `${sub.split('/').pop()} ${two(k)} — ${CH_TITLES[(idx - 1) % CH_TITLES.length].replace(/’/g, '')}`;
      writeNote(
        dir,
        path.join('Salt Forty', sub, `${baseName}.md`),
        baseName,
        `Reference note ${idx} in ${sub}. Clara, Thomas, and the customs ledger along the northern quay.`
      );
      idx++;
    }
  }
}

async function waitStudio(page) {
  await page.waitForSelector('.writing-page .cm-content', { timeout: 25000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(260);
}

export default async function ({ page, shot }) {
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));

  // 1) 3 chapters, 0 notes — Plan card slid out above Chapter 1 + left drawer open on Chapters
  await page.evaluate(() => { location.hash = '#studio/ms-salt-3/01'; });
  await waitStudio(page);
  await page.locator('.read-foot button', { hasText: 'Contents' }).click();
  await page.waitForSelector('.pp-toc:not([hidden]) .pp-row.chapter', { timeout: 15000 });
  const planTab = page.locator('.ch-plan-slot').first().locator('.ch-plan-tab');
  await planTab.waitFor({ timeout: 15000 });
  await planTab.click();
  await page.waitForSelector('.ch-plan-slot.is-open .ch-plan-text', { timeout: 15000 });
  await page.waitForSelector('.pp-drawer-foot:not([hidden])', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(260);
  await shot('01-3ch-0notes-plan');

  // 1b) 3 chapters, 0 notes — Notes tab showing 0-notes state (New note / Bring in)
  await page.locator('.pp-toc .pp-tab').nth(1).click();
  await page.waitForSelector('.pp-notes-pane:not([hidden]) .pp-bring-box', { timeout: 15000 });
  await page.waitForTimeout(200);
  await shot('02-3ch-0notes-drawer');

  // 2) 12 chapters — Left drawer open on Chapters (with first words, parts, drawer foot) + Plan tab tucked quietly above Chapter 3
  await page.evaluate(() => { location.hash = '#studio/ms-salt-12/03?panel=contents'; });
  await waitStudio(page);
  await page.waitForSelector('.pp-toc:not([hidden]) .pp-row.chapter', { timeout: 15000 });
  await page.waitForSelector('.pp-drawer-foot:not([hidden])', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(350);
  await shot('03-12ch-chapters');

  // 3) 12 chapters — Project switcher unfolded under title + a note opened beside the page (at 1920 both sit side by side; at 1280 opening a note closes the drawer cleanly so nothing overlaps)
  await page.locator('.pp-toc .pp-tab').nth(1).click();
  await page.waitForSelector('.pp-notes-pane:not([hidden]) .pp-folder', { timeout: 15000 });
  const firstNote = page.locator('.pp-note-row').first();
  if (!(await firstNote.isVisible().catch(() => false))) {
    await page.locator('.pp-folder').first().click();
    await firstNote.waitFor({ timeout: 10000 });
  }
  await firstNote.click();
  await page.waitForSelector('.desk-beside:not([hidden]) .note-beside', { timeout: 15000 });
  const drawerVisible = await page.locator('.pp-toc:not([hidden])').isVisible();
  if (drawerVisible) {
    await page.click('.pp-book-switch');
    await page.waitForSelector('.pp-projects:not([hidden]) .pp-proj-row', { timeout: 10000 });
  }
  await page.waitForTimeout(260);
  await shot('04-12ch-switcher-and-note');

  // 4) 40 chapters, 800 notes — Chapters tab scrolled to Chapter 18
  await page.evaluate(() => { location.hash = '#studio/ms-salt-40/18?panel=contents'; });
  await waitStudio(page);
  await page.waitForSelector('.pp-toc:not([hidden]) .pp-row.chapter', { timeout: 15000 });
  await page.waitForTimeout(350);
  await shot('05-40ch-800notes-chapters');

  // 5) 40 chapters, 800 notes — Notes tab showing folders with counts (800 notes total) + one folder expanded
  await page.locator('.pp-toc .pp-tab').nth(1).click();
  await page.waitForSelector('.pp-notes-pane:not([hidden]) .pp-folder', { timeout: 15000 });
  await page.locator('.pp-folder', { hasText: 'Characters' }).click();
  await page.waitForSelector('.pp-folder-notes .pp-note-row', { timeout: 15000 });
  await page.waitForTimeout(260);
  await shot('06-40ch-800notes-folders');

  // 6) New, empty project — Blank page beside left drawer open on Notes and Bring in
  await page.evaluate(() => { location.hash = '#studio/new'; });
  await page.waitForSelector('.blank-table .blank-title', { timeout: 15000 });
  await page.waitForSelector('.blank-table .pp-bring-box', { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(260);
  if (errs.length) throw new Error('pageerror: ' + errs.join(' | '));
}
