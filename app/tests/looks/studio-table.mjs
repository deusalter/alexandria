import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';

const MS_EMPTY = 'ms-table-empty';
const MS_3 = 'ms-table-3';
const MS_12 = 'ms-table-12';
const MS_40 = 'ms-table-40';

const LONG_OPEN_CHAPTER = [
  'White ground stretched from the timber slipway to the outer stake where Ines knelt with her brass rule. The ebb had left a skin of salt over the shingle, bright enough to sting the eyes even before the sun cleared the weir.',
  'She checked the notch Corviston had cut at Candlemas. Half a hand lower than the winter register, and pared clean with a plane so the grain looked weathered by frost rather than iron. Anyone walking out at half tide would read the lower line and swear the marsh had sunk.',
  'Down by the drying pans, Hale lifted the shutter on the third sluice. Water ran thin and dark over the boards, carrying chaff and weed toward the channel where the commissioners’ barge would anchor at noon. Two gulls lifted off the salt wall and wheeled inland without a sound.',
  'By the time the barge cleared the bend, three parish bailiffs were already waiting on the stone apron with their wax boxes slung over their coats. None of them looked toward the new notch; all three watched Ines fold the brass rule and slip it into her apron pocket.',
  '“Leave the ledger open,” she called across the flats. “Let them read the old measure before they see the new one.”',
].join('\n\n');

const SAMPLE_PROSE = [
  'The outer lock held cold water until noon, and the iron rings along the parapet were slick with sea-mist.',
  'Ines laid both hazel tally sticks across the oak table while Hale trimmed the tallow candle by the window.',
  'Rain tapped steadily on the drying boards, washing the chalk boundaries back into the pale brine channels.',
  'Corviston stood by the quay lantern with his ledger closed under one arm, listening for the oar-strokes beyond the fog.',
  'At low water the old stone causeway surfaced in broken ribs from the parish house to the reed beds.',
];

const TITLES_12 = [
  'White Ground',
  'The Low-Water Stake',
  'The Locked Press',
  'The Salt Tally',
  'The Commissioners’ Barge',
  'Rain on the Boards',
  'A Measure of Brine',
  'The Parish Bailiffs',
  'Night Watch on the Weir',
  'Ice on the Flats',
  'The Winter Register',
  'Spring Tide',
];

const TITLES_40 = [
  'White Ground', 'The Low-Water Stake', 'The Locked Press', 'The Salt Tally', 'The Third Sluice',
  'Mist on the Shingle', 'A Hand Lower', 'The Wax Boxes', 'Chalk Boundaries', 'The Causeway Bell',
  'The Commissioners’ Barge', 'Rain on the Boards', 'A Measure of Brine', 'The Parish Bailiffs', 'Testimony at Noon',
  'The Iron Rings', 'Two Hazel Sticks', 'The Drying Pans', 'Salt on the Ledger', 'A Closed Book',
  'Night Watch on the Weir', 'Lantern Oil', 'The Outer Marker', 'Frost on the Grain', 'Three Oar-Strokes',
  'Ice on the Flats', 'The Sunken Causeway', 'Winter Register', 'The Quay Lantern', 'Cold Brine',
  'First Thaw', 'The Broken Weir', 'High Water Mark', 'The Bailiff’s Seal', 'Reed Beds at Dawn',
  'The Second Tally', 'Open Court', 'The New Measure', 'Clear Water', 'Spring Tide',
];

function writeManuscript(dir, { id, title, parts = [], chapters = [], plans = {}, folders = [] }) {
  const work = path.join(dir, 'manuscripts', id);
  fs.mkdirSync(work, { recursive: true });
  const chMeta = chapters.map((c) => {
    const nn = String(c.n).padStart(2, '0');
    const slug = (c.title || `chapter-${c.n}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `chapter-${c.n}`;
    const file = `${nn}-${slug}.md`;
    fs.writeFileSync(path.join(work, file), c.text || '');
    const words = (c.text || '').trim() ? (c.text || '').trim().split(/\s+/).length : 0;
    return {
      id: `${id}/${nn}`,
      n: c.n,
      title: c.title || '',
      file,
      words,
      lastEdited: c.lastEdited || '2026-12-26',
      ...(c.part != null ? { part: c.part } : {}),
    };
  });
  fs.writeFileSync(path.join(work, 'manuscript.json'), JSON.stringify({
    id,
    title,
    kind: 'novel',
    started: '2026-11-01',
    lastEdited: '2026-12-26',
    parts,
    chapters: chMeta,
  }, null, 2));
  fs.writeFileSync(path.join(work, 'belongs.json'), JSON.stringify({ folders, showFirst: false }));
  const planEntries = Object.entries(plans);
  if (planEntries.length) {
    const pDir = path.join(work, 'plans');
    fs.mkdirSync(pDir, { recursive: true });
    for (const [nStr, body] of planEntries) {
      const nn = String(Number(nStr)).padStart(2, '0');
      fs.writeFileSync(path.join(pDir, `${nn}-plan.md`), body);
    }
  }
}

function seed800Notes(dir) {
  const root = path.join(dir, 'memory', 'notes', 'The Salt Assize');
  const write = (rel, body) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  };

  // Rich flagship notes in Characters, Places, Plot, World, Themes
  write('Characters/Ines.md', [
    '# Ines',
    '',
    'Deputy salt assessor for the tidal parish. Keeps the winter register and carries her father’s folded brass rule in her apron pocket.',
    '',
    '## Role in the assize',
    '- Suspects Corviston pared the Candlemas notch half a hand lower.',
    '- Wants the commissioners to read the old register before inspecting the stake.',
    '- Trusts Hale at the sluices, though Hale rarely speaks in open court.',
  ].join('\n'));
  write('Characters/Hale.md', '# Hale\n\nSenior sluice keeper at the third drying pan. Watches ebb tides from the stone parapet.');
  write('Characters/Corviston.md', '# Corviston\n\nMaster of the quay tallies. Cut the Candlemas mark when the flats were frozen.');
  write('Places/The Slipway.md', '# The Slipway\n\nTimber slipway south of the drying pans, slick with salt crust at half tide.');
  write('Places/The Weir.md', '# The Weir\n\nOld stone weir holding the upper channel back until the ebb bell rings.');
  write('Plot/Candlemas Notch.md', '# Candlemas Notch\n\nThe winter mark was pared half a hand lower to alter the parish salt tax.');

  const spec = [
    ['Characters', 'Witness', 62, 'Assessor witness from the outer marshes.'],
    ['Places', 'Landmark', 48, 'Tidal landmark along the salt flats and causeway.'],
    ['Plot', 'Sequence', 39, 'Sequence note for the salt assize hearings.'],
    ['World', 'Custom', 56, 'Customary tidal law and drying-pan measures.'],
    ['Themes', 'Motif', 24, 'Measure, memory, and the weight of old custom.'],
    ['History', 'Register', 55, 'Parish registers and earlier winter tides.'],
    ['Research', 'Extract', 190, 'Archival extract on coastal salt pans and tallies.'],
    ['Archive/superseded-drafts', 'Draft', 180, 'Older outline fragment kept for reference.'],
    ['Reports/2026-09-14-notes', 'Session', 140, 'Session log from earlier planning passes.'],
  ];

  let count = 6;
  for (const [folder, prefix, target, line] of spec) {
    for (let i = 1; i <= target && count < 800; i++) {
      const name = `${prefix} ${String(i).padStart(3, '0')}`;
      write(`${folder}/${name}.md`, `# ${name}\n\n${line}`);
      count++;
    }
  }
}

export async function prepare(dir) {
  // 1. New empty project (1 blank chapter, 0 words, 0 notes)
  writeManuscript(dir, {
    id: MS_EMPTY,
    title: 'Untitled',
    chapters: [{ n: 1, title: '', text: '' }],
  });

  // 2. 3-chapter novel with 0 notes
  writeManuscript(dir, {
    id: MS_3,
    title: 'The Salt Assize',
    chapters: [
      { n: 1, title: 'White Ground', text: SAMPLE_PROSE[0] + '\n\n' + SAMPLE_PROSE[1], lastEdited: '2026-12-24' },
      { n: 2, title: 'The Low-Water Stake', text: LONG_OPEN_CHAPTER, lastEdited: '2026-12-26' },
      { n: 3, title: 'The Locked Press', text: '', lastEdited: '2026-12-25' },
    ],
    plans: {
      2: 'Keep the pace quiet until the barge clears the bend.\n\nScenes\n- Ines measures the pared notch with her brass rule\n- Hale lifts the third sluice shutter\n- The parish bailiffs arrive with their wax boxes',
      3: 'Ines opens the oak press before the evening tide and discovers the second tally stick.',
    },
  });

  // 3. 12-chapter novel with 800 notes
  writeManuscript(dir, {
    id: MS_12,
    title: 'The Salt Assize',
    folders: ['The Salt Assize'],
    chapters: TITLES_12.map((title, i) => {
      const n = i + 1;
      const isOpen = n === 4;
      const text = isOpen
        ? LONG_OPEN_CHAPTER
        : n <= 7
          ? `${SAMPLE_PROSE[i % SAMPLE_PROSE.length]}\n\n${SAMPLE_PROSE[(i + 2) % SAMPLE_PROSE.length]}`
          : '';
      return { n, title, text, lastEdited: isOpen ? '2026-12-26' : '2026-12-20' };
    }),
    plans: {
      4: 'Let the bailiffs watch Ines fold the brass rule in silence.\n\nKeep the last line spoken across the flats, never indoors.',
      8: 'The bailiffs read the winter register aloud beside the drying pans.',
      9: 'Three lanterns burn along the sluice planks while Hale waits for Corviston.',
      10: 'Frost seals the outer channel; the causeway stones surface at dusk.',
    },
  });

  // 4. 40-chapter 4-part novel with 800 notes
  const parts40 = [
    { n: 1, title: 'Part I · Low Water' },
    { n: 2, title: 'Part II · The Assize' },
    { n: 3, title: 'Part III · Ice on the Flats' },
    { n: 4, title: 'Part IV · Spring Tide' },
  ];
  writeManuscript(dir, {
    id: MS_40,
    title: 'The Great Salt Assize',
    folders: ['The Salt Assize'],
    parts: parts40,
    chapters: TITLES_40.map((title, i) => {
      const n = i + 1;
      const part = Math.floor(i / 10) + 1;
      const isOpen = n === 14;
      const text = isOpen
        ? LONG_OPEN_CHAPTER
        : n <= 16
          ? `${SAMPLE_PROSE[i % SAMPLE_PROSE.length]}\n\n${SAMPLE_PROSE[(i + 1) % SAMPLE_PROSE.length]}`
          : '';
      return { n, title, part, text, lastEdited: isOpen ? '2026-12-26' : '2026-12-20' };
    }),
    plans: {
      14: 'The parish bailiffs arrive with their wax boxes before noon.\n\nDo not let Corviston speak until the old measure has been read aloud.',
      17: 'Ines lays both hazel sticks on the ledger table.',
      18: 'Squalls cross the drying pans and wash out the chalk lines.',
      19: 'Hale testifies about the Candlemas tide.',
    },
  });

  seed800Notes(dir);
  await syncNoteIndex(dir);
}

export default async function visit({ page, shot }) {
  // 1. New empty project
  await page.evaluate((id) => { location.hash = `#studio/${id}/home`; }, MS_EMPTY);
  await page.waitForSelector('.studio-table.is-blank-table .tb-open-sheet');
  await page.waitForSelector('.tb-notes-rail .tb-bring-link');
  await page.evaluate(() => document.fonts.ready);
  await shot('new-empty');

  // 2. 3 chapters, 0 notes
  await page.evaluate((id) => { location.hash = `#studio/${id}/home?ch=2`; }, MS_3);
  await page.waitForSelector('.studio-table:not(.is-blank-table) .tb-open-sheet[data-n="2"]');
  await page.waitForSelector('.tb-notes-rail.is-empty-notes');
  await shot('three-chapters-no-notes');

  // 3. 12 chapters, 800 notes (folders visible beside)
  await page.evaluate((id) => { location.hash = `#studio/${id}/home?ch=4`; }, MS_12);
  await page.waitForSelector('.tb-open-sheet[data-n="4"]');
  await page.waitForSelector('.tb-folder-row:has-text("Characters")');
  await shot('twelve-chapters-800-notes');

  // 4. 12 chapters, 800 notes — open Characters folder and read Ines right beside without leaving!
  await page.click('.tb-folder-row:has-text("Characters")');
  await page.waitForSelector('.tb-note-row:has-text("Ines")');
  await page.click('.tb-note-row:has-text("Ines")');
  await page.waitForSelector('.tb-reader-title:has-text("Ines")');
  await page.waitForSelector('.tb-reader-md:has-text("Deputy salt assessor")');
  await shot('twelve-chapters-reading-note');

  // 5. 40 chapters in 4 parts, 800 notes (final default shot)
  await page.evaluate((id) => { location.hash = `#studio/${id}/home?ch=14`; }, MS_40);
  await page.waitForSelector('.tb-open-sheet[data-n="14"]');
  await page.waitForSelector('.tb-part-tab.is-on:has-text("Part II")');
  await page.waitForSelector('.tb-folder-row:has-text("Characters")');
  await page.click('.tb-folder-row:has-text("Characters")');
  await page.waitForSelector('.tb-note-row:has-text("Ines")');
}
