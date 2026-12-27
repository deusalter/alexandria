// Deterministic realistic archive for scaling tests and pictures:
// 2,300 notes in 190 folders with 6,800 explicit [[wikilinks]], 1 work (manuscript) of 2 chapters,
// and 30 books (8 lit/tied with reading progress, marks and citations; 22 unopened).
// Purely invented names and text; zero personal data.
import fs from 'node:fs/promises';
import path from 'node:path';

const LIT_BOOKS = [
  { id: 'w-walden', short: 'Walden', title: 'Walden; or, Life in the Woods', author: 'Henry David Thoreau', year: 1854, status: 'finished', progress: 100, words: ['pond', 'soundings', 'ice', 'cabin', 'winter', 'accounts', 'solitude'], chapters: ['Economy', 'Where I Lived, and What I Lived For', 'Reading', 'Sounds', 'Solitude', 'Visitors', 'The Bean-Field', 'The Village', 'The Ponds', 'Baker Farm', 'Higher Laws', 'Brute Neighbors', 'House-Warming', 'Former Inhabitants', 'Winter Animals', 'The Pond in Winter', 'Spring', 'Conclusion'] },
  { id: 'w-moby-dick', short: 'Moby-Dick', title: 'Moby-Dick; or, The Whale', author: 'Herman Melville', year: 1851, status: 'finished', progress: 100, words: ['whale', 'compass', 'harpoon', 'nautical', 'soundings', 'horizon', 'leviathan'], chapters: ['Loomings', 'The Carpet-Bag', 'The Spouter-Inn', 'The Counterpane', 'The Pulpit', 'The Ship', 'The Lee Shore', 'The Mast-Head', 'The Quarter-Deck', 'The Whiteness of the Whale', 'The Chart', 'The Pacific'] },
  { id: 'w-phaedrus', short: 'Phaedrus', title: 'Phaedrus', author: 'Plato', year: -370, status: 'finished', progress: 100, words: ['memory', 'writing', 'dialogue', 'charioteer', 'rhetoric', 'tablets', 'recollection'], chapters: ['By the Ilissus', 'Lysias on Love', 'First Palinode', 'The Charioteer', 'Wings of the Soul', 'Cicadas at Noon', 'Rhetoric and Truth', 'The Myth of Theuth', 'Living Speech', 'Prayer to Pan'] },
  { id: 'w-divine-comedy', short: 'The Divine Comedy', title: 'The Divine Comedy', author: 'Dante Alighieri', year: 1320, status: 'reading', progress: 64, words: ['pilgrim', 'stars', 'canticle', 'shore', 'light', 'threshold', 'memory'], chapters: ['Dark Wood', 'The Gate', 'Charon', 'Limbo', 'Circle of Wind', 'City of Dis', 'Wood of Thorns', 'Antepurgatory', 'Terrace of Pride', 'Earthly Paradise', 'Sphere of the Moon', 'Empyrean'] },
  { id: 'w-religio-medici', short: 'Religio Medici', title: 'Religio Medici', author: 'Thomas Browne', year: 1643, status: 'finished', progress: 100, words: ['urn', 'melancholy', 'candle', 'commonplace', 'glass', 'antiquity', 'wonder'], chapters: ['First Confession', 'Of Time and Eternity', 'Of Providence', 'The Scale of Creatures', 'Of Dreams', 'Charity and Fellowship', 'Of Friendship', 'The Close of Day'] },
  { id: 'w-emerson-essays', short: 'Essays', title: 'Essays: First Series', author: 'Ralph Waldo Emerson', year: 1841, status: 'reading', progress: 48, words: ['nature', 'circles', 'self', 'journals', 'consistency', 'experience', 'craft'], chapters: ['History', 'Self-Reliance', 'Compensation', 'Spiritual Laws', 'Love', 'Friendship', 'Prudence', 'Heroism', 'The Over-Soul', 'Circles', 'Intellect', 'Art'] },
  { id: 'w-frankenstein', short: 'Frankenstein', title: 'Frankenstein; or, The Modern Prometheus', author: 'Mary Shelley', year: 1818, status: 'finished', progress: 100, words: ['arctic', 'ice', 'letters', 'glacier', 'frame', 'witness', 'voyage'], chapters: ['Walton Letters', 'Geneva Childhood', 'Ingolstadt', 'The Workshop', 'The Awakening', 'Plainpalais', 'Mer de Glace', 'The Creature Speaks', 'Orkney', 'The Northern Ice'] },
  { id: 'w-origin-species', short: 'Origin of Species', title: 'On the Origin of Species', author: 'Charles Darwin', year: 1859, status: 'reading', progress: 52, words: ['islands', 'drift', 'plumage', 'marsh', 'variation', 'specimens', 'coastline'], chapters: ['Variation Under Domestication', 'Variation Under Nature', 'Struggle for Existence', 'Natural Selection', 'Laws of Variation', 'Difficulties on Theory', 'Instinct', 'Hybridism', 'Geological Record', 'Geographical Distribution', 'Mutual Affinities', 'Recapitulation'] },
];

const UNOPENED_TITLES = [
  ['Letters from Bergen', 'Henrik Solberg', 1882],
  ['The Cartographer’s Ledger', 'Willem Vermeer', 1764],
  ['A Treatise on Tides', 'Clara Lindholm', 1849],
  ['Winter Soundings', 'Owen MacAllister', 1903],
  ['Harbour Ordinances', 'Pietro Marchetti', 1698],
  ['Botany of the North Sea', 'Ingrid Halvorsen', 1871],
  ['Sextant and Meridian', 'Thomas Alverstone', 1815],
  ['Chronicle of the Fen', 'Beatrice Bramwell', 1894],
  ['Notes on Glassmaking', 'Balthasar Richter', 1732],
  ['Lives of the Pilots', 'Arthur Galloway', 1866],
  ['On Coastal Optics', 'Gaspard Delacroix', 1828],
  ['The Lantern-Maker’s Guild', 'Sabine Lindemann', 1791],
  ['Almanac of Currents', 'Mateo Benitez', 1857],
  ['Timber and Ballast', 'Elias Sorensen', 1834],
  ['Sermons at Low Water', 'Anselm Pellegrini', 1745],
  ['Antiquities of the Estuary', 'Lavinia Ferretti', 1889],
  ['Of Salt and Frost', 'Signe Holmberg', 1912],
  ['The Watchman’s Book', 'Julian Davenport', 1806],
  ['Voyage to Faroe', 'Soren Nystrom', 1842],
  ['Drawings of Sea-Birds', 'Miriam Telford', 1877],
  ['An Account of the Breakwater', 'Hector Whitmore', 1821],
  ['Observations of Barometers', 'Camille Valois', 1861],
];

// 7 top-level regions containing 190 distinct subfolders (38 + 32 + 28 + 24 + 26 + 22 + 20 = 190).
const REGIONS = [
  {
    name: 'World',
    count: 38,
    seeds: ['Coast', 'Ports', 'Weather', 'Tides', 'Maps', 'Trade', 'Lighthouses', 'Estuaries', 'Quays', 'Islands', 'Marshes', 'Headlands', 'Breakwaters', 'Saltworks', 'Shipyards', 'Beacons', 'Channels', 'Shoals', 'Ferries', 'Customs', 'Warehouses', 'Bridges', 'Docks', 'Reefs', 'Soundings', 'Anchorage', 'Moorings', 'Pilotage', 'Storms', 'Sea Fog', 'Winter Ice', 'Spring Flood', 'Drainage', 'Dykes', 'Quarries', 'Timber', 'Bell Buoys', 'Lanterns'],
    terms: ['soundings', 'coastline', 'estuary', 'tidewater', 'breakwater', 'harbour', 'lighthouse'],
  },
  {
    name: 'Characters',
    count: 32,
    seeds: ['Keepers', 'Pilots', 'Scholars', 'Cartographers', 'Families', 'Witnesses', 'Voices', 'Apprentices', 'Magistrates', 'Merchants', 'Glaziers', 'Watchmen', 'Fishermen', 'Shipwrights', 'Clerks', 'Translators', 'Surveyors', 'Astronomers', 'Collectors', 'Travelers', 'Correspondents', 'Rivals', 'Elders', 'Children', 'Neighbors', 'Exiles', 'Captains', 'Mates', 'Chroniclers', 'Printers', 'Bookbinders', 'Navigators'],
    terms: ['witness', 'keeper', 'pilot', 'voice', 'ledger', 'letters', 'solitude'],
  },
  {
    name: 'Plot',
    count: 28,
    seeds: ['Act One', 'Act Two', 'Scenes', 'Timelines', 'Threads', 'Openings', 'Turnings', 'Endings', 'Arrivals', 'Departures', 'Discoveries', 'Reckonings', 'Letters Sent', 'Testimony', 'Inquest', 'Winter Thaw', 'Crossing', 'Return', 'Aftermath', 'Foreshadowing', 'Parallel Arcs', 'Missing Days', 'Night Watch', 'First Storm', 'Low Tide', 'High Water', 'Assize', 'Epilogue'],
    terms: ['sounding', 'reckoning', 'crossing', 'threshold', 'assize', 'winter', 'thaw'],
  },
  {
    name: 'Craft',
    count: 24,
    seeds: ['Prose', 'Dialogue', 'Pacing', 'Structure', 'Voice', 'Revision', 'Cadence', 'Beginnings', 'Transitions', 'Compression', 'Detail', 'Silence', 'Perspective', 'Tense', 'Chapters', 'Motifs', 'Imagery', 'Syntax', 'Metaphor', 'Rhythm', 'Scenes vs Summary', 'Cutting', 'Notebooks', 'Outlines'],
    terms: ['cadence', 'dialogue', 'framing', 'craft', 'prose', 'revision', 'structure'],
  },
  {
    name: 'Reading',
    count: 26,
    seeds: ['Marginalia', 'Natural History', 'Philosophy', 'Sea Voyages', 'Memory', 'Letters', 'Commonplace', 'Dialogues', 'Essays', 'Epic', 'Memoir', 'Travelogues', 'Treatises', 'Glosses', 'Translations', 'Prefaces', 'Footnotes', 'Indices', 'Cross-Refs', 'Quotations', 'Echoes', 'Sources', 'Editions', 'Chronology', 'Passages', 'Annotations'],
    terms: ['marginalia', 'commonplace', 'memory', 'writing', 'pond', 'whale', 'dialogue'],
  },
  {
    name: 'History',
    count: 22,
    seeds: ['Harbours', 'Navigation', 'Printing', 'Law', 'Guilds', 'Chronometers', 'Charts', 'Admiralty', 'Customs Houses', 'Light Dues', 'Salvage', 'Shipbuilding', 'Glassworks', 'Paper Mills', 'Libraries', 'Observatories', 'Almanacs', 'Trade Routes', 'Winter Freezes', 'Coastal Surveys', 'Port Books', 'Treaties'],
    terms: ['chronometer', 'navigation', 'printing', 'admiralty', 'ordinance', 'glass', 'antiquity'],
  },
  {
    name: 'Fieldnotes',
    count: 20,
    seeds: ['Soundings', 'Birds', 'Winter', 'Driftwood', 'Foghorns', 'Quarries', 'Ice', 'Barometer', 'Mudflats', 'Cordgrass', 'Sleet', 'Gales', 'Dawn Light', 'Dusk', 'Walks', 'Sketches', 'Waterlines', 'Shells', 'Seaweed', 'Wind'],
    terms: ['barometer', 'cordgrass', 'mudflats', 'foghorn', 'driftwood', 'ice', 'plumage'],
  },
];

const NOUNS = [
  'Ledger', 'Bearing', 'Sounding', 'Marker', 'Journal', 'Entry', 'Sketch', 'Passage',
  'Margin', 'Observation', 'Account', 'Draft', 'Fragment', 'Note', 'Memorandum', 'Study',
  'Record', 'Log', 'Table', 'Survey', 'Plate', 'Chart', 'Folio', 'Leaf',
];

function rng(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}

/**
 * Seeds a deterministic archive matching the realistic scale benchmark:
 *   2,300 linked notes in 190 folders with 6,800 explicit [[wikilinks]],
 *   1 manuscript of 2 chapters, and 30 books (8 lit/tied + 22 unopened).
 */
export async function seedLargeScaleFixture(archiveDir, {
  noteCount = 2300,
  linkTarget = 6800,
  seed = 42,
} = {}) {
  const rand = rng(seed);
  const put = async (rel, content) => {
    const abs = path.join(archiveDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n', 'utf8');
  };

  // 1. 30 books (8 lit/tied + 22 unopened)
  for (let i = 0; i < LIT_BOOKS.length; i++) {
    const b = LIT_BOOKS[i];
    await put(`books/${b.id}/meta.json`, {
      id: b.id,
      title: b.title,
      short: b.short,
      author: b.author,
      year: b.year,
      status: b.status,
      progress: b.progress,
      acquired: `2025-0${(i % 9) + 1}-12`,
      subjects: b.words.slice(0, 4),
    });
    for (let c = 0; c < b.chapters.length; c++) {
      const tid = `t-${b.id.slice(2)}-${c + 1}`;
      const chTitle = b.chapters[c];
      const w0 = b.words[c % b.words.length];
      const w1 = b.words[(c + 2) % b.words.length];
      const w2 = b.words[(c + 4) % b.words.length];
      await put(`books/${b.id}/text/${String(c + 1).padStart(3, '0')}.json`, {
        id: tid,
        workId: b.id,
        n: c + 1,
        short: chTitle,
        title: `${b.short} — ${chTitle}`,
        words: 1200 + c * 90,
        blocks: [
          { id: `${tid}:1`, n: 1, text: `In ${chTitle}, ${b.author} turns to ${w0}, ${w1}, and ${w2}, weighing what remains when the season shifts.` },
          { id: `${tid}:2`, n: 2, text: `Along the ${w1} edge the record keeps ${w0} beside ${w2}, clear enough to return to months later.` },
        ],
      });
    }
    // Real marks/annotations on every lit book (3–5 per book)
    const anns = [];
    const nMarks = 3 + (i % 3);
    for (let m = 0; m < nMarks; m++) {
      const chIdx = (m * 3) % b.chapters.length;
      const tid = `t-${b.id.slice(2)}-${chIdx + 1}`;
      anns.push(JSON.stringify({
        id: `a-${b.id.slice(2)}-${m + 1}`,
        workId: b.id,
        textId: tid,
        target: `${tid}:1`,
        kind: m === 0 ? 'note' : 'mark',
        date: `2026-0${(m % 8) + 1}-${String(10 + i).padStart(2, '0')}`,
        quote: `${b.chapters[chIdx]} turns to ${b.words[chIdx % b.words.length]}`,
        note: m === 0 ? `Keep beside The Salt Assize — ${b.words[m % b.words.length]} motif.` : '',
      }));
    }
    await put(`notes/${b.id}.jsonl`, anns.join('\n') + '\n');
  }

  for (let i = 0; i < UNOPENED_TITLES.length; i++) {
    const [title, author, year] = UNOPENED_TITLES[i];
    const id = `w-unopened-${String(i + 1).padStart(2, '0')}-${slug(title).slice(0, 24)}`;
    await put(`books/${id}/meta.json`, {
      id,
      title,
      short: title,
      author,
      year,
      status: 'unread',
      progress: 0,
      acquired: `2025-11-${String((i % 27) + 1).padStart(2, '0')}`,
      subjects: ['reference'],
    });
    for (let c = 0; c < 10; c++) {
      const tid = `t-${id.slice(2)}-${c + 1}`;
      await put(`books/${id}/text/${String(c + 1).padStart(3, '0')}.json`, {
        id: tid,
        workId: id,
        n: c + 1,
        short: `Chapter ${c + 1}`,
        title: `${title} — Chapter ${c + 1}`,
        words: 1400,
        blocks: [
          { id: `${tid}:1`, n: 1, text: `Chapter ${c + 1} of ${title} by ${author}, kept on the shelf unread.` },
        ],
      });
    }
  }

  // 2. 1 work (manuscript) of 2 chapters
  const msId = 'ms-the-salt-assize';
  await put(`manuscripts/${msId}/manuscript.json`, {
    id: msId,
    title: 'The Salt Assize',
    kind: 'novel',
    started: '2025-09-14',
    chapters: [
      { id: `${msId}/01`, n: 1, title: 'The Sounding', file: '01-the-sounding.md', status: 'drafted', words: 2450, lastEdited: '2026-12-10' },
      { id: `${msId}/02`, n: 2, title: 'What Was Left', file: '02-what-was-left.md', status: 'drafted', words: 1980, lastEdited: '2026-12-22' },
    ],
  });
  await put(
    `manuscripts/${msId}/01-the-sounding.md`,
    'At first light the lead line went down through winter ice along the harbour breakwater, taking soundings where the pond meets the tidewater. Thoreau measured Walden in the same stillness; the whaleboat compass and chronometer ledger lie open beside the lantern.\n',
  );
  await put(
    `manuscripts/${msId}/02-what-was-left.md`,
    'What was left in the customs house were the marginalia, the commonplace notebooks, and the Phaedrus dialogue on living speech and recollection. The keeper marked the barometer drop before the spring flood reached the cordgrass mudflats.\n',
  );

  // 3. 2,300 notes across 190 folders with 6,800 explicit [[wikilinks]]
  const folders = [];
  for (const reg of REGIONS) {
    for (let k = 0; k < reg.count; k++) {
      const sub = reg.seeds[k] || `${reg.name} ${k + 1}`;
      folders.push({ region: reg.name, sub, path: `${reg.name}/${sub}`, terms: reg.terms, notes: [] });
    }
  }
  // Distribute 2,300 notes across all 190 folders (every folder gets at least 8 notes; primary folders slightly richer)
  const notes = [];
  for (let i = 0; i < noteCount; i++) {
    const fi = i < folders.length * 8
      ? i % folders.length
      : Math.floor(Math.pow(rand(), 1.35) * folders.length);
    const f = folders[fi];
    const seq = f.notes.length + 1;
    const noun = NOUNS[(i + fi * 3) % NOUNS.length];
    const title = `${f.sub} ${noun} ${seq}`;
    const rel = `${f.path}/${slug(title)}.md`;
    const rec = { idx: i, fi, folder: f, title, rel, links: new Set() };
    f.notes.push(rec);
    notes.push(rec);
  }

  // Generate exactly `linkTarget` (6,800) resolved links: ~72% within folder/region, ~28% cross-region bridges
  let linkCount = 0;
  const byRegion = new Map();
  for (const n of notes) {
    let arr = byRegion.get(n.folder.region);
    if (!arr) { arr = []; byRegion.set(n.folder.region, arr); }
    arr.push(n);
  }
  // Backbone: chain each folder's notes so every folder is coherent
  for (const f of folders) {
    for (let k = 0; k + 1 < f.notes.length && linkCount < linkTarget; k++) {
      const a = f.notes[k], b = f.notes[k + 1];
      if (!a.links.has(b.title)) { a.links.add(b.title); linkCount++; }
    }
  }
  // Fill remaining links up to 6,800 (biased toward hub notes & cross-region bridges)
  let guard = 0;
  while (linkCount < linkTarget && guard++ < linkTarget * 8) {
    const a = notes[Math.floor(rand() * notes.length)];
    const r = rand();
    let b;
    if (r < 0.42 && a.folder.notes.length > 1) {
      b = a.folder.notes[Math.floor(rand() * a.folder.notes.length)];
    } else if (r < 0.74) {
      const pool = byRegion.get(a.folder.region);
      b = pool[Math.floor(rand() * pool.length)];
    } else {
      b = notes[Math.floor(rand() * notes.length)];
    }
    if (b === a || a.links.has(b.title)) continue;
    a.links.add(b.title);
    linkCount++;
  }

  // Write notes in fast parallel batches
  const notesRoot = path.join(archiveDir, 'memory', 'notes');
  const uniqueDirs = new Set(folders.map((f) => path.join(notesRoot, f.region, f.sub)));
  await Promise.all([...uniqueDirs].map((d) => fs.mkdir(d, { recursive: true })));

  const BATCH = 100;
  for (let i = 0; i < notes.length; i += BATCH) {
    const slice = notes.slice(i, i + BATCH);
    await Promise.all(slice.map((n) => {
      const t0 = n.folder.terms[n.idx % n.folder.terms.length];
      const t1 = n.folder.terms[(n.idx + 2) % n.folder.terms.length];
      const linkStr = [...n.links].map((t) => `[[${t}]]`).join(', ');
      const day = String((n.idx % 28) + 1).padStart(2, '0');
      const mon = String((n.idx % 11) + 1).padStart(2, '0');
      const body = `---\ntitle: "${n.title}"\nupdated: 2026-${mon}-${day}\n---\n\n# ${n.title}\n\nNotes on ${t0} and ${t1} in ${n.folder.sub}.${linkStr ? ` Connects ${linkStr}.` : ''}\n`;
      return fs.writeFile(path.join(notesRoot, ...n.rel.split('/')), body, 'utf8');
    }));
  }

  return { books: LIT_BOOKS.length + UNOPENED_TITLES.length, litBooks: LIT_BOOKS.length, unopenedBooks: UNOPENED_TITLES.length, folders: folders.length, notes: notes.length, links: linkCount, manuscripts: 1, chapters: 2 };
}
