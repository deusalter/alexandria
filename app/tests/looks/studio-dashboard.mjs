import fs from 'node:fs';
import path from 'node:path';
import { syncNoteIndex } from '../../server/notes/index-db.mjs';

const MS_1 = 'ms-dash-1';
const MS_12 = 'ms-dash-12';
const MS_40 = 'ms-dash-40';
const MS_VOL2 = 'ms-dash-vol2';
const MS_ESSAY = 'ms-dash-essay';
const MS_FILM = 'ms-dash-film';

const OPEN_CLOSING_PARAS = [
  'White ground stretched from the timber slipway to the outer stake where Ines knelt with her brass rule. The ebb had left a skin of salt over the shingle, bright enough to sting the eyes even before the sun cleared the weir.',
  'She checked the notch Corviston had cut at Candlemas. Half a hand lower than the winter register, and pared clean with a plane so the grain looked weathered by frost rather than iron. Anyone walking out at half tide would read the lower line and swear the marsh had sunk.',
  'Down by the drying pans, Hale lifted the shutter on the third sluice. Water ran thin and dark over the boards, carrying chaff and weed toward the channel where the commissioners’ barge would anchor at noon. Two gulls lifted off the salt wall and wheeled inland without a sound.',
  'By the time the barge cleared the bend, three parish bailiffs were already waiting on the stone apron with their wax boxes slung over their coats. None of them looked toward the new notch; all three watched Ines fold the brass rule and slip it into her apron pocket. <!-- ask Does Corviston know Hale lifted the third sluice before noon? -->',
  '“Leave the ledger open,” she called across the flats. “Let them read the old measure before they see the new one.”',
];

const CHAPTER_OPENINGS = [
  'White ground held the frost until mid-morning, and every iron ring along the timber slipway wore a collar of salt.',
  'At half ebb the low-water stake stood clear of the reed beds, its winter notch cut cleanly against the grain.',
  'Inside the parish storehouse, the oak press smelled of beeswax, wet wool, and three winters of brine tallies.',
  'Before noon the bells of the outer parish rang three strokes for the salt tally, and the bailiffs crossed the shingle.',
  'A flat-bottomed barge rounded the outer bend under grey canvas, carrying two commissioners and their sealed leather chest.',
  'Rain fell straight onto the drying boards all afternoon, washing the chalk boundaries back into the narrow brine channels.',
  'Hale dipped the wooden hydrometer twice into the third pan and held it up to the north window to read the brass collar.',
  'Corviston kept his winter ledger closed under one arm while the clerk called each parish assessor by name.',
];

const BODY_POOL = [
  'Along the sea wall, the salt-rakers stacked their broad oak shovels beneath the lee of the stone parapet and watched the tide creep over the outer mudflats. Every timber post carried its own history of winter storms in pale rings of dried foam, higher toward the weir where the north wind drove the channel back against the sluice gates.',
  'Ines laid both hazel tally sticks across the oak bench and ran her thumb along the older cuts. Each score had been drawn in good iron before the marsh was drained; none of them agreed with the fair copy Corviston had delivered to the county clerk in Michaelmas week. Hale leaned his shoulder against the doorframe, watching the candle flame dip whenever the wind shifted off the flats.',
  'The drying pans lay in four long terraces above the shingle, lined with clay that had been trodden firm by two generations of parish labourers. When the sluice boards were lifted at neap tide, clear brackish water ran over the slate lips without stirring the silt below, leaving a pale mirror that caught every passing cloud before the afternoon heat drew off the mist.',
  'Three cottages stood at the landward end of the causeway, their shutters painted with red ochre against the salt air. In the smallest of them, the retired weir-master kept a bundle of parish rolls tied in hemp twine—records of every high water since the dry winter, written in a cramped clerk’s hand that grew steadier whenever the harvest was lean.',
];

function buildChapterText(opening, targetWords, closingParas = null) {
  const paras = [opening];
  let words = opening.split(/\s+/).length;
  const closingWords = closingParas ? closingParas.reduce((s, p) => s + p.split(/\s+/).length, 0) : 0;
  let i = 0;
  while (words + closingWords < targetWords) {
    const p = BODY_POOL[(i + opening.length) % BODY_POOL.length];
    paras.push(p);
    words += p.split(/\s+/).length;
    i++;
  }
  if (closingParas) paras.push(...closingParas);
  return paras.join('\n\n');
}

function dayIso(daysAgo) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function writeDays(workDir, pattern) {
  const daysDir = path.join(workDir, 'days');
  fs.mkdirSync(daysDir, { recursive: true });
  const byYear = new Map();
  for (const [ago, written] of pattern) {
    const day = dayIso(ago);
    const yr = day.slice(0, 4);
    const ts = new Date(`${day}T15:00:00Z`).toISOString();
    const row = JSON.stringify({ id: `${day}-dash`, day, written, out: 0, from: ts, at: ts });
    if (!byYear.has(yr)) byYear.set(yr, []);
    byYear.get(yr).push(row);
  }
  for (const [yr, rows] of byYear) {
    fs.writeFileSync(path.join(daysDir, `${yr}.jsonl`), rows.join('\n') + '\n');
  }
}

function writeManuscript(dir, { id, title, kind = 'novel', targetWords = null, parts = [], chapters = [], plans = {}, folders = [], days = [], asked = [], suggestions = [] }) {
  const work = path.join(dir, 'manuscripts', id);
  fs.mkdirSync(work, { recursive: true });
  const chMeta = chapters.map((c) => {
    const nn = String(c.n).padStart(2, '0');
    const slug = (c.title || `chapter-${c.n}`).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `chapter-${c.n}`;
    const file = `${nn}-${slug}.md`;
    fs.writeFileSync(path.join(work, file), c.text || '');
    const words = (c.text || '').trim() ? (c.text || '').trim().split(/\s+/).length : 0;
    return {
      id: `${id}/${nn}`, n: c.n, title: c.title || '', file, words,
      lastEdited: c.lastEdited || dayIso(0), ...(c.part != null ? { part: c.part } : {}),
    };
  });
  fs.writeFileSync(path.join(work, 'manuscript.json'), JSON.stringify({
    id, title, kind, started: '2026-10-12', lastEdited: dayIso(0),
    ...(targetWords ? { targetWords } : {}), parts, chapters: chMeta,
  }, null, 2));
  fs.writeFileSync(path.join(work, 'belongs.json'), JSON.stringify({ folders, showFirst: false }));
  if (Object.keys(plans).length) {
    const pDir = path.join(work, 'plans');
    fs.mkdirSync(pDir, { recursive: true });
    for (const [nStr, body] of Object.entries(plans)) {
      fs.writeFileSync(path.join(pDir, `${String(Number(nStr)).padStart(2, '0')}-plan.md`), body);
    }
  }
  if (days.length) writeDays(work, days);
  if (asked.length) {
    const aDir = path.join(work, 'asked');
    fs.mkdirSync(aDir, { recursive: true });
    for (const r of asked) fs.writeFileSync(path.join(aDir, `${r.id}.json`), JSON.stringify(r, null, 2));
  }
  if (suggestions.length) {
    fs.writeFileSync(path.join(work, 'suggestions.json'), JSON.stringify(suggestions, null, 2));
  }
}

function seed1000Notes(dir) {
  const root = path.join(dir, 'memory', 'notes', 'The Salt Assize');
  const write = (rel, body) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  };
  write('Characters/Ines.md', '# Ines\n\nDeputy salt assessor for the tidal parish. Keeps the winter register and her father’s brass rule.');
  write('Plot/Candlemas Notch.md', '# Candlemas Notch\n\nPared half a hand lower before the bailiffs arrived.');
  write('Places/The Slipway.md', '# The Slipway\n\nTimber slipway south of the drying pans.');

  const spec = [
    ['Characters', 'Witness', 75, 'Assessor witness from the outer marshes.'],
    ['Places', 'Landmark', 65, 'Tidal landmark along the salt flats.'],
    ['Plot', 'Sequence', 55, 'Sequence note for the hearings.'],
    ['World', 'Custom', 70, 'Customary tidal law and drying-pan measures.'],
    ['History', 'Register', 75, 'Earlier winter tides and parish rolls.'],
    ['Research', 'Extract', 240, 'Archival extract on coastal salt pans.'],
    ['Archive/superseded-drafts', 'Draft', 220, 'Earlier outline kept for reference.'],
    ['Reports/2026-10-14-notes', 'Session', 197, 'Older session notes.'],
  ];
  let count = 3;
  for (const [folder, prefix, target, line] of spec) {
    for (let i = 1; i <= target && count < 1000; i++) {
      const name = `${prefix} ${String(i).padStart(3, '0')}`;
      write(`${folder}/${name}.md`, `# ${name}\n\n${line}`);
      count++;
    }
  }
  // Notes-only 5th project
  const glass = path.join(dir, 'memory', 'notes', 'Glass Islands', 'Characters', 'Sera.md');
  fs.mkdirSync(path.dirname(glass), { recursive: true });
  fs.writeFileSync(glass, '# Sera\n\nWhat stays on the pier after the last winter ferry crosses the strait?');
}

const TITLES_12 = [
  'White Ground', 'The Low-Water Stake', 'The Locked Press', 'The Salt Tally',
  'The Commissioners’ Barge', 'Rain on the Boards', 'A Measure of Brine', 'The Parish Bailiffs',
  'Night Watch on the Weir', 'Ice on the Flats', 'The Winter Register', 'Spring Tide',
];
const WORDS_12 = [2150, 4850, 3100, 5900, 2350, 5400, 3950, 0, 0, 0, 0, 0];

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
const WORDS_40 = [2200, 4600, 3100, 5400, 2400, 4100, 3500, 5100, 2800, 3900, 2150, 5200, 2900, 5850, 3700, 4650];

const RICH_DAYS = [
  [26, 420], [24, 1180], [23, 640], [20, 1520], [18, 880], [16, 390], [14, 1690],
  [12, 940], [11, 520], [9, 1340], [7, 760], [5, 1120], [4, 680], [2, 1480], [1, 790], [0, 840],
];

const SAMPLE_ASKED = [
  {
    id: 'a-0001', agent: 'codex', state: 'done', at: new Date(Date.now() - 3600_000).toISOString(),
    ask: 'Verify the ebb tide heights across chapters 2 and 4.',
    answer: 'Checked Candlemas ebb timings: Chapter 2 matches the half-tide mark.',
    about: { n: 2 }, changes: [], pages: [], gone: [],
  },
];

const SAMPLE_SUGGESTIONS = [
  {
    id: 's-0001', n: 4, state: 'open', by: 'Word', from: 'Word',
    date: new Date(Date.now() - 1800_000).toISOString(),
    words: 'three parish bailiffs were already waiting on the stone apron',
    instead: 'three parish bailiffs waited on the stone apron',
    reason: 'Check whether the bailiffs wait on the apron or beside the slipway.',
  },
];

export async function prepare(dir) {
  // 1. Calm 1-chapter manuscript (no goal, 4 writing days, no changes/open marks)
  writeManuscript(dir, {
    id: MS_1,
    title: 'White Ground', folders: ['White Ground'],
    chapters: [{ n: 1, title: 'Low Water', text: buildChapterText(CHAPTER_OPENINGS[0], 1480, OPEN_CLOSING_PARAS.map((p) => p.replace(/<!--[\s\S]*?-->/g, '').trim())) }, {n:2,title:"The Second Tide",text:""}],
    days: [[6, 520], [3, 810], [1, 640], [0, 480]],
  });

  // 2. 12-chapter novel with goal, rich days, Word comment, Codex answer, open marks, 1000 notes
  writeManuscript(dir, {
    id: MS_12,
    title: 'The Salt Assize',
    targetWords: 80000,
    folders: ['The Salt Assize'],
    chapters: TITLES_12.map((title, i) => ({
      n: i + 1, title,
      text: WORDS_12[i] ? buildChapterText(CHAPTER_OPENINGS[i % CHAPTER_OPENINGS.length], WORDS_12[i], i + 1 === 4 ? OPEN_CLOSING_PARAS : null) : '',
      lastEdited: i + 1 === 4 ? dayIso(0) : dayIso(3),
    })),
    plans: {
      2: 'Show the pared notch at half ebb before the bailiffs arrive.\n\n## Open\n- Was the winter register sealed in 1889 or 1891?',
      4: 'Let the bailiffs watch Ines fold the brass rule in silence.\n\nKeep the last line spoken across the flats, never indoors.',
      6: 'Rain washes the chalk lines while Hale checks the third pan.',
      8: 'The bailiffs read the winter register aloud beside the drying pans.\n\n## Open\n- Who speaks first when the wax boxes are opened?',
      9: 'Three lanterns burn along the sluice planks while Hale waits for Corviston.',
      10: 'Frost seals the outer channel; the causeway stones surface at dusk.',
    },
    days: RICH_DAYS,
    asked: SAMPLE_ASKED,
    suggestions: SAMPLE_SUGGESTIONS,
  });

  // 3. 40-chapter 4-part novel with 1000 notes
  writeManuscript(dir, {
    id: MS_40,
    title: 'The Great Salt Assize',
    targetWords: 120000,
    folders: ['The Salt Assize'],
    parts: [
      { n: 1, title: 'Part I · Low Water' },
      { n: 2, title: 'Part II · The Assize' },
      { n: 3, title: 'Part III · Ice on the Flats' },
      { n: 4, title: 'Part IV · Spring Tide' },
    ],
    chapters: TITLES_40.map((title, i) => ({
      n: i + 1, title, part: Math.floor(i / 10) + 1,
      text: i < WORDS_40.length ? buildChapterText(CHAPTER_OPENINGS[i % CHAPTER_OPENINGS.length], WORDS_40[i], i + 1 === 14 ? OPEN_CLOSING_PARAS : null) : '',
      lastEdited: i + 1 === 14 ? dayIso(0) : dayIso(2),
    })),
    plans: {
      12: 'Keep the rain steady over the boards until the commissioners land.\n\n## Open\n- Does Hale bring the second hazel stick to open court?',
      14: 'The parish bailiffs arrive with their wax boxes before noon.\n\nDo not let Corviston speak until the old measure has been read aloud.',
      16: 'Two hazel sticks on the oak bench contradict the Michaelmas roll.',
      17: 'Ines lays both hazel sticks on the ledger table.\n\n## Open\n- Which commissioner breaks the parish seal first?',
      18: 'Squalls cross the drying pans and wash out the chalk lines.',
      19: 'Hale testifies about the Candlemas tide.',
    },
    days: RICH_DAYS,
    asked: SAMPLE_ASKED,
    suggestions: [{ ...SAMPLE_SUGGESTIONS[0], n: 14 }],
  });

  // 4-5. Other projects for the 5-project dashboard states
  writeManuscript(dir, {
    id: MS_VOL2,
    title: 'Volume II · Spring Tide',
    folders: ['The Salt Assize'],
    chapters: [{ n: 1, title: 'First Thaw', text: buildChapterText('Ice broke along the upper channel before dawn, carrying timber scraps toward the weir.', 14200, ['By dusk the outer stake stood clear of ice, and Ines knelt to read the fresh spring mark.']) }],
  });
  writeManuscript(dir, {
    id: MS_ESSAY,
    title: 'Against Frictionless Reading',
    kind: 'essay',
    chapters: [{ n: 1, title: 'Memory as Geography', text: buildChapterText('Notebooks that lasted were never databases; they were rooms you could walk back into in the dark.', 6800, ['Every margin mark kept the temperature of the winter afternoon when you stopped to argue with a line.']) }],
  });
  writeManuscript(dir, {
    id: MS_FILM,
    title: 'The Salt Assize (Film)',
    kind: 'screenplay',
    chapters: [{ n: 1, title: 'Act I', text: buildChapterText('EXT. TIDAL SLIPWAY — DAWN. Salt crust glitters across the shingle as Ines unfolds her brass rule.', 4100, ['INES holds the brass rule against the pared notch. Silence across the flats.']) }],
  });

  seed1000Notes(dir);
  for (const folder of ['Witnesses','The harbour','Letters','Salt works','Trial records','Customs','Parish maps','Family','Weather','Voyages','Rumours','Winter market']) {
    const base = path.join(dir,'memory','notes','White Ground',folder);
    fs.mkdirSync(base,{recursive:true});
    for (let i=0;i<25;i++) {
      const name = ['The north quay','A promise at dawn','Under the bell','Old boundary stones','The disputed will','The tide book','The broken seal','Linen and ash','An unpaid debt','The last petition','The watchman','The ferry toll'][(folder.length+i)%12] + ' ' + (i+1);
      fs.writeFileSync(path.join(base,name+'.md'),'# '+name+'\n\n'+folder+' in winter.');
    }
  }
  await syncNoteIndex(dir);
}

export default async function visit({ page, shot }) {
  if (await page.evaluate(() => document.documentElement.dataset.theme === 'mordant')) {
    await page.evaluate(async () => (await import('/ui/js/themes.js')).setLight('day', {transient:true}));
  }
  let soloMode = true;
  const fixtureAlts = new Set([MS_1, MS_12, MS_40]);
  await page.route('**/api/studio/projects', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    const cur = await page.evaluate(() => document.querySelector('.page.studio-table')?.dataset.ms || '');
    let projects;
    if (soloMode) {
      projects = (data.projects || [])
        .filter((p) => p.id === cur || p.chosenWorkId === cur || p.works?.some((w) => w.id === cur))
        .map((p) => ({ ...p, works: (p.works || []).filter((w) => w.id === cur) }));
    } else {
      projects = (data.projects || [])
        .map((p) => ({ ...p, works: (p.works || []).filter((w) => w.id === cur || !fixtureAlts.has(w.id)) }))
        .filter((p) => p.notesOnly || p.works.length > 0);
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ projects, totalWorks: projects.length }) });
  });

  // Show a live running agent alongside the completed Codex answer for the 12- and 40-chapter states
  await page.route('**/api/manuscripts/*/asked', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    const url = route.request().url();
    if (url.includes(MS_12) || url.includes(MS_40)) {
      const ch = url.includes(MS_40) ? 14 : 4;
      const live = {
        id: 'a-live', agent: 'claude', state: 'running', at: new Date().toISOString(),
        ask: 'Checking Candlemas tide dates across the opening chapters…',
        about: { n: ch }, changes: [], pages: [], gone: [],
      };
      data.asked = [live, ...(data.asked || [])];
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });

  await page.evaluate(id => { location.hash = '#studio/'+id+'/home'; }, MS_1);
  await page.waitForSelector('.tb-folio a');
  await page.evaluate(() => document.fonts.ready);
  if (await page.evaluate(() => document.documentElement.dataset.theme !== 'proof' || document.documentElement.dataset.light !== 'night')) return;
  await shot('young');
  const wide = await page.locator('.tb-open-sheet').elementHandle();
  await page.setViewportSize({width:1280,height:800});
  await wide.waitForElementState('hidden');
  await shot('young-small');
  const small = await page.locator('.tb-open-sheet').elementHandle();
  await page.setViewportSize({width:1920,height:1080});
  await small.waitForElementState('hidden');

  // 2. 12 chapters, 1 project (full book + days + changes + open marks, no other projects)
  soloMode = true;
  await page.evaluate((id) => { location.hash = `#studio/${id}/table?ch=4`; }, MS_12);
  await page.waitForSelector('.page.studio-table .tb-open-sheet[data-n="4"]');
  await page.waitForSelector('.tb-changes .tb-ledger-row');
  await page.waitForSelector('.tb-open-marks .tb-ledger-row');
  await page.evaluate(() => document.fonts.ready);
  await shot('12ch-1project');

  // 4. 40 chapters, 1,000 notes, 5 projects (default final shot — fits 1-4 without scrolling)
  soloMode = false;
  await page.evaluate((id) => { location.hash = `#studio/${id}/table?ch=14`; }, MS_40);
  await page.waitForSelector('.tb-notebook.is-band .tb-folio');
  await page.waitForSelector('.page.studio-table.has-other-projects .tb-open-sheet[data-n="14"]');
  await page.waitForSelector('.tb-part-tab.is-on:has-text("Part II")');
  await page.waitForSelector('.tb-changes .tb-ledger-row');
  await page.waitForSelector('.tb-open-marks .tb-ledger-row');
  await page.evaluate(() => document.fonts.ready);
}
