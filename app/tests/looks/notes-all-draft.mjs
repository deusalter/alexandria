// Look script: seed 300 realistic notes across 8 folders (with nested subfolders) for inspecting the all-notes catalogue.
import fs from 'node:fs';
import path from 'node:path';

const GROUPS = [
  {
    top: 'Novel',
    subs: ['Characters', 'Chapters', 'Places'],
    count: 54,
    titles: [
      'Clara at the Lens Bench', 'Henrik’s Sounding Book', 'Winter Fog on the Outer Bar', 'The Brass Chronometer',
      'Maren and the Tide Bell', 'Harbourmaster’s Ledger', 'Letter from Bergen', 'Night Watch in the Lantern Room',
      'Chapter 4 — The Breakwater', 'Chapter 7 — Low Slack', 'Soren’s Workshop', 'North Quay at First Light',
      'Salt on the Sextant', 'The Pilot Boat’s Return', 'Glass Annealing Notes', 'Old Wharf Pilings',
    ],
    lines: [
      'She checked the crown glass blank against the north window before the tide turned.',
      'By four bells the fog had settled thick enough to muffle the buoy off the point.',
      'The chronometer had lost two seconds since Tuesday, enough to throw the bearing off.',
      'Every entry in the harbourmaster’s book was written in iron-gall ink that had gone brown.',
    ],
  },
  {
    top: 'Research',
    subs: ['Optics', 'Navigation', 'Hydrography'],
    count: 48,
    titles: [
      'Fresnel Catadioptric Rings', 'Flint and Crown Dispersion', 'Mercator Rhumb Lines', 'Barometric Lags in Winter Gales',
      'Lead-Line Arming with Tallow', 'Tidal Harmonics of the North Sea', 'Clockwork Rotation of First-Order Lenses',
      'Magnetic Variation Tables 1848', 'Sextant Index Error', 'Fog Signal Audibility Across Cold Water',
    ],
    lines: [
      'A first-order catadioptric drum bends oblique rays into a horizontal sheet visible at twenty miles.',
      'Tallow pressed into the hollow foot of the sounding lead brings up sand, shell, or mud from the bottom.',
      'Atmospheric refraction shifts the apparent horizon whenever cold air lies over warmer shoal water.',
    ],
  },
  {
    top: 'Reading',
    subs: ['Maritime', 'Craft'],
    count: 42,
    titles: [
      'Harpoon Logs and Whaling Accounts', 'Notes on Moby-Dick', 'Walden — Pond Soundings', 'Two Years Before the Mast',
      'Slocum’s Dead Reckoning', 'Conrad on Seamanship', 'The Mirror of the Sea', 'Bowditch Epitome Extracts',
      'Hakluyt Voyages Index', 'Memoirs of a Lighthouse Builder',
    ],
    lines: [
      'Reading alongside nineteenth-century logbooks shows how spare the actual watch entries really were.',
      'He measured the depth of the pond through winter ice using a cod-line and a stone weight.',
      'The plainness of technical prose gives weight to the rare moments when weather breaks into metaphor.',
    ],
  },
  {
    top: 'Essays',
    subs: ['Drafts', 'Published'],
    count: 34,
    titles: [
      'On Keeping a Working Notebook', 'Against Smooth Interfaces', 'The Architecture of Indexes',
      'Marginalia as Slow Correspondence', 'Paper Grain and Memory', 'How Long Should a Chapter Be',
      'The Quietness of Good Tools', 'Typography of Reference Books',
    ],
    lines: [
      'An index earns its place when a single glance tells you both where you are and what else belongs nearby.',
      'What makes a notebook useful after five years is rarely its cleverness, only how fast it answers.',
    ],
  },
  {
    top: 'Field Notes',
    subs: ['Coast', 'Weather'],
    count: 38,
    titles: [
      'Headland Walk — Low Spring Tide', 'Basalt Pools After the Squall', 'Lantern Oil Viscosity in Frost',
      'Gull Roosts on the East Stack', 'Barograph Trace — November Gale', 'Harbour Silt Samples',
      'Driftwood Timber Marks', 'Morning Visibility from the Signal Hill',
    ],
    lines: [
      'At minus two feet the old granite slipway appeared completely clear of kelp for the first time since March.',
      'Wind veered northwest before dawn, clearing the haze off the outer islands within twenty minutes.',
    ],
  },
  {
    top: 'People',
    subs: [],
    count: 28,
    titles: [
      'Maren Hale', 'Jonas Lind', 'Clara Lindholm', 'Dr. Arthur Fenwick', 'Thomas Ward (Instrument Maker)',
      'Elinor Shaw', 'Captain N. Holm', 'G. Bell — Cartographer',
    ],
    lines: [
      'Instrument maker in Leith; corresponded about spirit levels and brass sighting vanes.',
      'Met at the harbour archive; lent two boxes of nineteenth-century tide tables for transcription.',
    ],
  },
  {
    top: 'Places',
    subs: ['Harbours', 'Islands'],
    count: 26,
    titles: [
      'North Quay', 'Outer Skerries', 'Signal Hill', 'Old Sail Loft', 'The Salt Marshes',
      'West Point Beacon', 'Sounding Creek', 'Granite Pier',
    ],
    lines: [
      'Sheltered from southwesterlies by the curved mole, though a heavy groundswell rolls in after gales.',
      'Two miles offshore; landing is only practical on the leeward shingle beach at half flood.',
    ],
  },
  {
    top: 'Archive',
    subs: ['2025', '2024'],
    count: 24,
    titles: [
      'Old Outline — First Version', 'Unused Prologue Fragments', 'Bibliography Backup', 'Map Scans Inventory',
      'Press Clippings — Harbour Centenary', 'Bookbinder Measurements', 'Type Specimen Notes',
    ],
    lines: [
      'Kept for reference after restructuring the middle chapters around the winter crossing.',
      'Inventory of glass negatives and folded charts stored in the flat drawers.',
    ],
  },
];

export async function prepare(dir) {
  const root = path.join(dir, 'memory', 'notes');
  fs.mkdirSync(root, { recursive: true });
  const now = Date.now();
  let n = 0;

  const writeNote = (rel, title, body, ageHours) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `# ${title}\n\n${body}\n`);
    const t = new Date(now - ageHours * 3600 * 1000);
    fs.utimesSync(abs, t, t);
    n++;
  };

  // Four freshest notes across different folders so the front band shines
  writeNote('Novel/Chapters/Chapter 9 — Night Crossing.md', 'Chapter 9 — Night Crossing', 'The bell buoy sounded twice through the sleet before the lantern caught the wet slate of the pier.', 0.5);
  writeNote('Research/Optics/Catadioptric Prisms.md', 'Catadioptric Prisms', 'Comparing crown-glass ring angles against Fresnel’s 1822 memoir; upper prisms carry forty percent of the beam.', 2.2);
  writeNote('Reading/Harpoon Logs.md', 'Harpoon Logs', 'Cross-referencing Nantucket logbooks with the winter passages in Moby-Dick; notice how sparse the weather entries stay.', 6.0);
  writeNote('Essays/The Architecture of Indexes.md', 'The Architecture of Indexes', 'A good catalogue lets the whole room be read at a glance without raising its voice or hiding what matters.', 14.0);

  // Fill up to 300 notes across the 8 folders + 2 loose root notes
  writeNote('Working Desk.md', 'Working Desk', 'Open threads for this week: check prism angles, finish Chapter 9, verify tide table dates.', 28);
  writeNote('Questions to Check.md', 'Questions to Check', 'When did the Northern Lighthouse Board switch from colza oil to paraffin?', 44);

  let age = 50;
  for (const g of GROUPS) {
    for (let i = 0; i < g.count && n < 300; i++) {
      const baseTitle = g.titles[i % g.titles.length];
      const suffix = i >= g.titles.length ? ` ${Math.floor(i / g.titles.length) + 1}` : '';
      const title = `${baseTitle}${suffix}`;
      const sub = g.subs.length && i % 3 !== 0 ? g.subs[i % g.subs.length] : '';
      const rel = sub ? `${g.top}/${sub}/${title}.md` : `${g.top}/${title}.md`;
      const body = g.lines[i % g.lines.length];
      writeNote(rel, title, body, age);
      age += 18 + (i % 7) * 5;
    }
  }
}

export default async ({ page }) => {
  await page.waitForSelector('.fp-cat .cat-leaf', { timeout: 15000 });
};
