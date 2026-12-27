// Deterministic, realistic synthetic archive generator for Alexandria.
// Produces plain files on disk matching app/CONTRACT.md and app/server/archive.mjs:
//   books/<work-id>/meta.json
//   books/<work-id>/text/<nnn>.json
//   notes/<work-id>.jsonl
//   manuscripts/<ms-id>/manuscript.json + <nn>-<slug>.md
//   memory/yours/<yyyy-mm-dd>-<slug>.md

import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureArchiveLayout } from '../server/archive.mjs';
import {
  atomicWriteFile,
  atomicWriteJson,
  ensureDir,
  safeResolve,
  slugify,
  wordCount,
} from '../server/fs-atomic.mjs';

const SPINE_PALETTE = [
  '#3c4f5c', '#6e2e32', '#354d3e', '#8c6a32',
  '#2b3a55', '#5a4334', '#5c6b57', '#4e374b',
  '#3b3b3d', '#7c432e', '#465446', '#61483b',
  '#3d4c53', '#6b443a', '#4a5a49', '#5c4f63',
];

const FORMATS = [
  { name: 'trade paperback', height: 229 },
  { name: 'paperback', height: 198 },
  { name: 'hardback', height: 234 },
  { name: 'small hardback', height: 178 },
  { name: 'slim hardback', height: 190 },
  { name: 'slim paperback', height: 190 },
  { name: 'folio', height: 310 },
  { name: 'pamphlet', height: 210 },
  { name: 'epub', height: 216 },
];

const KINDS = [
  'novel',
  'essays',
  'philosophy',
  'poetry',
  'natural history',
  'history',
  'cartography',
  'letters',
  'memoir',
  'treatise',
];

const STATUSES = ['reading', 'rereading', 'finished', 'unread', 'reference', 'abandoned'];

const EDITIONS = [
  'First edition',
  'Trade paperback',
  'Revised edition',
  'Critical edition',
  'Annotated edition',
  'Pocket edition',
  'University press edition',
  'EPUB',
];

const NON_ENGLISH_LANGS = [
  'French',
  'German',
  'Italian',
  'Spanish',
  'Latin',
  'Ancient Greek',
  'Japanese',
  'Arabic',
  'Russian',
  'Portuguese',
];

const ANCIENT_AUTHORS = [
  { name: 'Demetrius of Milete', sort: 'Demetrius of Milete', lang: 'Ancient Greek' },
  { name: 'Cassian of Ravenna', sort: 'Cassian of Ravenna', lang: 'Latin' },
  { name: 'Theodora of Cyrene', sort: 'Theodora of Cyrene', lang: 'Ancient Greek' },
  { name: 'Lucius Valerius Flaccus', sort: 'Flaccus, Lucius Valerius', lang: 'Latin' },
  { name: 'Ariston of Chios', sort: 'Ariston of Chios', lang: 'Ancient Greek' },
  { name: 'Gaius Petronius Severus', sort: 'Severus, Gaius Petronius', lang: 'Latin' },
  { name: 'Nicomachus of Smyrna', sort: 'Nicomachus of Smyrna', lang: 'Ancient Greek' },
  { name: 'Aurelia Cornelia', sort: 'Cornelia, Aurelia', lang: 'Latin' },
  { name: 'Philon of Byzantium', sort: 'Philon of Byzantium', lang: 'Ancient Greek' },
  { name: 'Quintus Fabius Pictor', sort: 'Pictor, Quintus Fabius', lang: 'Latin' },
  { name: 'Sosigenes of Pergamon', sort: 'Sosigenes of Pergamon', lang: 'Ancient Greek' },
  { name: 'Marcus Terentius Labeo', sort: 'Labeo, Marcus Terentius', lang: 'Latin' },
];

const GIVEN_NAMES = [
  'Clara', 'Thomas', 'Henrik', 'Elena', 'Gaspard', 'Miriam', 'Soren', 'Beatrice',
  'Kenji', 'Amara', 'Mateo', 'Nadia', 'Tariq', 'Marguerite', 'Balthasar', 'Anselm',
  'Hanna', 'Julian', 'Lavinia', 'Willem', 'Sabine', 'Owen', 'Camille', 'Dario',
  'Ingrid', 'Arthur', 'Leila', 'Pietro', 'Freya', 'Marek', 'Celia', 'Elias',
  'Signe', 'Rafael', 'Nora', 'Hector', 'Sylvie', 'Kaspar', 'Tessa', 'Lukas',
  'Yuki', 'Samira', 'Gideon', 'Rosa', 'Alvaro', 'Helena', 'Emil', 'Francesca',
  'Kieran', 'Mina', 'Joachim', 'Corinne', 'fiona', 'Bruno', 'Amina', 'Cedric',
].map((n) => n[0].toUpperCase() + n.slice(1));

const SURNAMES = [
  'Lindholm', 'Alverstone', 'Marchetti', 'Delacroix', 'Lindemann', 'Moretti',
  'Takahashi', 'Osei', 'Benitez', 'Kowalski', 'Halvorsen', 'Castellan',
  'Al-Mansur', 'Ferretti', 'Valois', 'Bramwell', 'Vermeer', 'Vandenberg',
  'Solberg', 'MacAllister', 'Montague', 'Richter', 'Pellegrini', 'Sorensen',
  'Nakashima', 'Berrigan', 'Cavalcanti', 'Kestrel', 'Holmberg', 'De Vries',
  'Carvalho', 'Ziegler', 'Kovacs', 'Abernathy', 'Aldridge', 'Bellini',
  'Chauvel', 'Davenport', 'Espinosa', 'Fairfax', 'Galloway', 'Hargreaves',
  'Iversen', 'Jardine', 'Keller', 'Langston', 'Mendoza', 'Nystrom',
  'Orlov', 'Pemberton', 'Quintero', 'Radcliffe', 'Sandoval', 'Telford',
  'Ullmann', 'Vargas', 'Whitmore', 'Yates', 'Zimmermann', 'Bouchard',
];

const TRANSLATORS = [
  'Margaret Holloway', 'Peter Ashworth', 'David L. Stern', 'Anne-Marie Laurent',
  'Richard B. Finch', 'Catherine Okafor', 'Hugh Carmichael', 'Sonia Velasquez',
  'Edward P. Gaskell', 'Judith Rosenberg', 'Martin Lindqvist', 'Rachel Trevithick',
  'Philippa Drayton', 'Nicholas Halstead', 'Hannah MacLeod', 'Gregory Vane',
];

const DIALOGUE_PAIRS = [
  ['Crito', 'Meno'],
  ['Philo', 'Cleanthes'],
  ['Hylas', 'Philonous'],
  ['Simplicio', 'Salviati'],
  ['Theaetetus', 'Diotima'],
  ['Valerius', 'Sabina'],
  ['Eudoxus', 'Callias'],
  ['Anselm', 'Bernhard'],
];

const PLACES = [
  'Edinburgh', 'Lisbon', 'Bergen', 'Trieste', 'Antwerp', 'Kyoto', 'Oxford',
  'Halifax', 'Bremen', 'Genoa', 'Cork', 'Valparaiso', 'Reykjavik', 'Padua',
  'Leiden', 'Aberdeen', 'Dunedin', 'Gdansk', 'Bordeaux', 'Thessaloniki',
  'Marseille', 'Basel', 'Bruges', 'Palermo', 'Cadiz', 'Lubeck', 'Oporto',
  'Uppsala', 'Verona', 'Ghent', 'Nuremberg', 'Dubrovnik', 'Freiburg', 'Gothenburg',
  'Inverness', 'Siena', 'Aarhus', 'Pisa', 'Rostock', 'Toulouse',
];

const STARTER_COLLECTIONS = [
  { rel: 'books', key: 'books', singular: 'book', plural: 'books' },
];

const SYNTHETIC_COLLECTIONS = [
  { rel: 'books', key: 'books', singular: 'book', plural: 'books' },
  { rel: 'notes', key: 'notes', singular: 'note file', plural: 'note files' },
  { rel: 'manuscripts', key: 'manuscripts', singular: 'manuscript', plural: 'manuscripts' },
  { rel: path.join('memory', 'yours'), key: 'memories', singular: 'memory', plural: 'memories' },
  { rel: path.join('memory', 'her'), key: 'memories', singular: 'memory', plural: 'memories' },
];

async function safeReadDirNames(dirPath) {
  try {
    return await fs.readdir(dirPath);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return [];
    throw err;
  }
}

async function renameWithRetry(src, dest) {
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY')) {
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/**
 * Validate that archiveDir is either a directory or does not yet exist
 * (with no non-directory parent component blocking creation).
 */
export async function validateArchivePath(archiveDir) {
  const base = path.resolve(archiveDir);
  try {
    const st = await fs.stat(base);
    if (!st.isDirectory()) {
      throw new Error('Archive path exists and is not a directory.');
    }
    return base;
  } catch (err) {
    if (err && err.code === 'ENOTDIR') {
      throw new Error('Archive path cannot be created because a parent is not a directory.');
    }
    if (!err || err.code !== 'ENOENT') {
      throw err;
    }
  }

  // Handle a broken symlink directly at base
  try {
    await fs.lstat(base);
    throw new Error('Archive path exists and is not a directory.');
  } catch (lerr) {
    if (lerr && lerr.code === 'ENOTDIR') {
      throw new Error('Archive path cannot be created because a parent is not a directory.');
    }
    if (!lerr || lerr.code !== 'ENOENT') {
      throw lerr;
    }
  }

  // Walk parent directories (needed on Windows where stat(file/sub) returns ENOENT instead of ENOTDIR)
  let cur = path.dirname(base);
  while (true) {
    try {
      const st = await fs.stat(cur);
      if (!st.isDirectory()) {
        throw new Error('Archive path cannot be created because a parent is not a directory.');
      }
      break;
    } catch (perr) {
      if (perr && perr.code === 'ENOTDIR') {
        throw new Error('Archive path cannot be created because a parent is not a directory.');
      }
      if (perr && perr.code === 'ENOENT') {
        try {
          await fs.lstat(cur);
          throw new Error('Archive path cannot be created because a parent is not a directory.');
        } catch (plerr) {
          if (plerr && plerr.code === 'ENOTDIR') {
            throw new Error('Archive path cannot be created because a parent is not a directory.');
          }
          if (!plerr || plerr.code !== 'ENOENT') {
            throw plerr;
          }
        }
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
        continue;
      }
      throw perr;
    }
  }
  return base;
}

/**
 * Inspect whether existing archive collections already have content (files or subdirectories).
 * When booksOnly is true (starter library mode), only books/ is checked.
 * Otherwise checks books/, notes/, manuscripts/, memory/yours/, and memory/her/.
 */
export async function inspectExistingArchive(archiveDir, { booksOnly = false } = {}) {
  const base = path.resolve(archiveDir);
  const collections = booksOnly ? STARTER_COLLECTIONS : SYNTHETIC_COLLECTIONS;
  const counts = booksOnly
    ? { books: 0 }
    : { books: 0, notes: 0, manuscripts: 0, memories: 0 };

  for (const col of collections) {
    const entries = await safeReadDirNames(path.join(base, col.rel));
    counts[col.key] += entries.length;
  }
  const parts = [];
  const labels = booksOnly
    ? [['books', 'book', 'books']]
    : [
        ['books', 'book', 'books'],
        ['notes', 'note file', 'note files'],
        ['manuscripts', 'manuscript', 'manuscripts'],
        ['memories', 'memory', 'memories'],
      ];
  let total = 0;
  for (const [key, singular, plural] of labels) {
    const n = counts[key];
    total += n;
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  }
  return {
    hasContent: total > 0,
    total,
    counts,
    summary: parts.join(', '),
  };
}

/**
 * Move existing items from checked collections into <archive>/.trash/<timestamp>-pre-seed/.
 * When booksOnly is true (starter library mode), only books/ is moved.
 * Never unlinks or deletes user files.
 */
export async function moveExistingCollectionsToTrash(archiveDir, { booksOnly = false } = {}) {
  const base = path.resolve(archiveDir);
  const collections = booksOnly ? STARTER_COLLECTIONS : SYNTHETIC_COLLECTIONS;
  const pending = [];
  for (const col of collections) {
    const srcDir = safeResolve(base, col.rel);
    const entries = await safeReadDirNames(srcDir);
    if (entries.length > 0) {
      pending.push({ rel: col.rel, srcDir, entries });
    }
  }
  if (pending.length === 0) {
    return { moved: 0, trashDir: null };
  }

  const trashRoot = safeResolve(base, '.trash');
  await ensureDir(trashRoot);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let trashDir = null;
  for (let attempt = 0; attempt < 200; attempt++) {
    const folderName = attempt === 0 ? `${stamp}-pre-seed` : `${stamp}-pre-seed-${attempt + 1}`;
    const candidate = safeResolve(trashRoot, folderName);
    try {
      await fs.mkdir(candidate);
      trashDir = candidate;
      break;
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      throw err;
    }
  }
  if (!trashDir) {
    throw new Error('Could not create a unique backup folder in .trash.');
  }

  let moved = 0;
  for (const item of pending) {
    const destDir = safeResolve(trashDir, item.rel);
    await ensureDir(destDir);
    for (const name of item.entries) {
      await renameWithRetry(safeResolve(item.srcDir, name), safeResolve(destDir, name));
      moved += 1;
    }
  }
  return { moved, trashDir };
}

// Twenty distinct topical domains, each with three sub-facets.
// Every term is >= 5 lowercase ASCII letters and distinct from graph-real.mjs STOP_WORDS,
// producing genuine topical clusters and cross-work TF-IDF edges.
const DOMAINS = [
  {
    id: 'hydrography',
    name: 'Hydrography',
    subjects: ['Hydrography', 'Coastal navigation', 'Maritime surveys', 'Tidal records'],
    motifs: ['m-hydrography', 'm-tide', 'm-datum'],
    titleNouns: ['Soundings', 'Shoals', 'Estuaries', 'Headlands', 'Tide Tables', 'Coastal Channels', 'Anchorages', 'Harbour Logs'],
    titleQualifiers: ['Northern', 'Estuarine', 'Littoral', 'Winter', 'Admiralty', 'Shifting', 'Uncharted', 'Tidal'],
    chapterNouns: ['The Leadline', 'Shoal Water', 'The Breakwater', 'Tidal Slack', 'Chartroom Notes', 'Harbour Bearings', 'Sandbars', 'Pilotage'],
    facets: [
      {
        label: 'Estuarine Soundings',
        terms: ['bathymetry', 'soundings', 'estuaries', 'leadlines', 'shoals', 'sandbars', 'alluvium', 'fathoms', 'dredging', 'channels'],
        places: ['the Firth of Forth', 'the Humber siltbanks', 'the Tagus bar', 'the Scheldt channel'],
        instruments: ['the weighted leadline', 'the sounding pole', 'the copper tide-gauge', 'the brass plummet'],
        concepts: ['silt migration', 'estuarine scour', 'datum zero', 'spring-tide clearance'],
      },
      {
        label: 'Headland Pilotage',
        terms: ['headlands', 'anchorages', 'littorals', 'breakwaters', 'spindrift', 'pilotage', 'moorings', 'beacons', 'tidelands', 'kelpbeds'],
        places: ['the Outer Skerries', 'Cape Finisterre', 'the Pentland Firth', 'the Sound of Jura'],
        instruments: ['the station pointer', 'the harbour sector-light', 'the magnetic pelorus', 'the pilot ledger'],
        concepts: ['leeward drift', 'sheltered holding ground', 'slack water', 'eddy reversal'],
      },
      {
        label: 'Chartroom Instruments',
        terms: ['chronometers', 'sextants', 'azimuths', 'meridians', 'barometers', 'chartrooms', 'buoyancy', 'currents', 'eddies', 'bearings'],
        places: ['the Admiralty chartroom', 'the Greenwich dockyard', 'the Bergen hydrographic office', 'the Brest observatory'],
        instruments: ['the marine chronometer', 'the vernier sextant', 'the gimballed compass', 'the mercurial barometer'],
        concepts: ['longitude drift', 'magnetic declination', 'barometric swell', 'meridian transit'],
      },
    ],
  },
  {
    id: 'botany',
    name: 'Botany',
    subjects: ['Botany', 'Alpine flora', 'Herbaria', 'Plant taxonomy'],
    motifs: ['m-botany', 'm-specimen', 'm-fieldwork'],
    titleNouns: ['Herbaria', 'Alpine Flora', 'Lichens', 'Meadows', 'Seedbeds', 'Bryophytes', 'Arboreta', 'Field Floras'],
    titleQualifiers: ['Montane', 'Vascular', 'Perennial', 'Boreal', 'Coastal', 'Subalpine', 'Vernal', 'Mossy'],
    chapterNouns: ['The Drying Press', 'Granite Lichens', 'Peatland Mosses', 'Cambium Rings', 'Pollen Drift', 'Winter Rhizomes', 'Calcareous Slopes', 'The Herbarium Cabinet'],
    facets: [
      {
        label: 'Alpine Lichens',
        terms: ['herbaria', 'lichens', 'bryophytes', 'mosses', 'rhizomes', 'perennials', 'tundra', 'peatlands', 'fenlands', 'specimens'],
        places: ['the Cairngorm plateau', 'the Valais moraines', 'the Dovrefjell ridge', 'the Pyrenean cirques'],
        instruments: ['the wooden plant press', 'the pocket loupe', 'the linen vasculum', 'the blotting folio'],
        concepts: ['crustose colonization', 'frost-heave survival', 'slow thallus growth', 'nitrogen fixation'],
      },
      {
        label: 'Floral Morphology',
        terms: ['inflorescences', 'vasculature', 'pollen', 'calyces', 'stamens', 'taxonomy', 'chlorophyll', 'germination', 'seedbeds', 'seedlings'],
        places: ['the Padua botanical garden', 'the Uppsala conservatory', 'the Kew glasshouses', 'the Leiden hortus'],
        instruments: ['the dissecting needle', 'the brass camera lucida', 'the herbarium ledger', 'the glass bell-jar'],
        concepts: ['stamen arrangement', 'cross-pollination', 'dormant viability', 'binomial classification'],
      },
      {
        label: 'Woodland Canopies',
        terms: ['cambium', 'foliage', 'mycelium', 'conifers', 'hardwoods', 'arboreta', 'canopies', 'transpiration', 'meadows', 'flora'],
        places: ['the Black Forest timberlands', 'the Galloway oakwoods', 'the Vosges beech ridges', 'the Carpathian glades'],
        instruments: ['the increment borer', 'the caliper gauge', 'the dendrometer', 'the soil auger'],
        concepts: ['mycorrhizal exchange', 'sapwood conduction', 'shade tolerance', 'canopy stratification'],
      },
    ],
  },
  {
    id: 'optics',
    name: 'Optics',
    subjects: ['Optics', 'Glassmaking', 'Scientific instruments', 'Light and colour'],
    motifs: ['m-optics', 'm-glass', 'm-refraction'],
    titleNouns: ['Prisms', 'Lenses', 'Glassworks', 'Refractions', 'Mirrors', 'Apertures', 'Caustics', 'Spectra'],
    titleQualifiers: ['Achromatic', 'Dioptric', 'Vitreous', 'Chromatic', 'Parabolic', 'Annealed', 'Refracted', 'Silvered'],
    chapterNouns: ['The Annealing Kiln', 'Flint and Crown', 'Spherical Aberration', 'Silvering the Speculum', 'Focal Planes', 'Diffraction Fringes', 'Polarized Beams', 'The Grinding Bench'],
    facets: [
      {
        label: 'Glassmaking Furnaces',
        terms: ['annealing', 'crucibles', 'potash', 'silica', 'flintglass', 'crownglass', 'lensmaking', 'grinding', 'polishing', 'glassworks'],
        places: ['the Murano furnaces', 'the Jena glassworks', 'the Ravenscroft kiln', 'the Munich workshop'],
        instruments: ['the clay crucible', 'the pitch-lap polisher', 'the spherometer', 'the annealing lehr'],
        concepts: ['thermal strain', 'refractive homogeneity', 'bubble-free melt', 'lead-oxide dispersion'],
      },
      {
        label: 'Prismatic Refraction',
        terms: ['refraction', 'prisms', 'doublets', 'spectra', 'aberration', 'diffraction', 'caustics', 'spectrometers', 'polarizers', 'luminance'],
        places: ['the darkened camera obscura', 'the Leiden cabinet', 'the Royal Society bench', 'the Gottingen laboratory'],
        instruments: ['the flint-glass prism', 'the brass spectrometer', 'the Iceland-spar rhomb', 'the slit collimator'],
        concepts: ['spectral dispersion', 'interference fringes', 'achromatic doublets', 'angle of incidence'],
      },
      {
        label: 'Telescope Mirrors',
        terms: ['apertures', 'specula', 'dioptrics', 'mirrors', 'silvering', 'eyepieces', 'condensers', 'collimators', 'reticles', 'paraboloids'],
        places: ['the Slough workshop', 'the Parsonstown foundry', 'the Paris optical house', 'the Zurich attic'],
        instruments: ['the speculum mirror', 'the spider-line reticle', 'the brass drawtube', 'the Foucault knife-edge'],
        concepts: ['parabolic figuring', 'focal length', 'resolving power', 'axial alignment'],
      },
    ],
  },
  {
    id: 'cartography',
    name: 'Cartography',
    subjects: ['Cartography', 'Geodesy', 'Land surveying', 'Historical maps'],
    motifs: ['m-cartography', 'm-datum', 'm-survey'],
    titleNouns: ['Triangulations', 'Contours', 'Projections', 'Portolans', 'Benchmarks', 'Graticules', 'Surveys', 'Atlases'],
    titleQualifiers: ['Cadastral', 'Geodetic', 'Trigonometric', 'Copperplate', 'Topographic', 'Meridional', 'Engraved', 'Baseline'],
    chapterNouns: ['The Baseline Chain', 'Theodolite Sights', 'Hachures and Contours', 'Copperplate Proofs', 'The Datum Stone', 'Portolan Rhumbs', 'Parallax Error', 'Boundary Surveys'],
    facets: [
      {
        label: 'Trigonometric Surveys',
        terms: ['triangulation', 'theodolites', 'geodesy', 'alidades', 'parallax', 'datums', 'elevations', 'benchmarks', 'surveyors', 'baselines'],
        places: ['the Salisbury baseline', 'the Dunkirk meridian arc', 'the Ordnance summit cairn', 'the Alpine triangulation pillar'],
        instruments: ['the Ramsden theodolite', 'the steel measuring chain', 'the plane-table alidade', 'the spirit level'],
        concepts: ['spherical excess', 'closure error', 'trigonometric levelling', 'datum permanence'],
      },
      {
        label: 'Map Engraving',
        terms: ['projections', 'contours', 'hachures', 'graticules', 'cartouches', 'copperplates', 'engravings', 'scalebars', 'atlases', 'topography'],
        places: ['the Amsterdam map-house', 'the Antwerp pressroom', 'the Edinburgh engraving loft', 'the Venice chartshop'],
        instruments: ['the steel burin', 'the proportional dividers', 'the planimeter wheel', 'the rolling press'],
        concepts: ['conformal projection', 'slope shading', 'marginal ornament', 'scale distortion'],
      },
      {
        label: 'Portolan Charts',
        terms: ['portolans', 'rhumbs', 'cadastres', 'planimeters', 'quadrants', 'verniers', 'platting', 'isobars', 'meridians', 'compasses'],
        places: ['the Majorcan chartroom', 'the Genoa dockside', 'the Lisbon Casa da Mina', 'the Ragusa registry'],
        instruments: ['the vellum portolan', 'the brass divider pair', 'the azimuth quadrant', 'the vernier scale'],
        concepts: ['wind-rose intersections', 'coastal dead-reckoning', 'cadastral tenancy', 'parcel demarcation'],
      },
    ],
  },
  {
    id: 'memory-arts',
    name: 'Memory Arts',
    subjects: ['Art of memory', 'Rhetoric', 'Commonplace books', 'Intellectual history'],
    motifs: ['m-memory', 'm-commonplace', 'm-rhetoric'],
    titleNouns: ['Theatres of Memory', 'Commonplaces', 'Florilegia', 'Emblems', 'Glosses', 'Loci', 'Recollections', 'Tablets'],
    titleQualifiers: ['Mnemonic', 'Scholastic', 'Rhetorical', 'Dialectical', 'Indexical', 'Classical', 'Ordered', 'Architectural'],
    chapterNouns: ['Architectural Loci', 'Wax and Stylus', 'The Commonplace Ledger', 'Striking Images', 'Order of Recitation', 'Marginal Glosses', 'The Florilegium', 'Forgetting and Retrieval'],
    facets: [
      {
        label: 'Architectural Mnemonics',
        terms: ['mnemonics', 'palaces', 'emblems', 'recollection', 'memoria', 'inventio', 'dispositio', 'elocutio', 'rhetoric', 'imagery'],
        places: ['the cloister of Santa Maria', 'the Padua lecture hall', 'the Venetian wooden theatre', 'the Bologna portico'],
        instruments: ['the numbered intercolumniation', 'the emblematic wheel', 'the memory diagram', 'the cloister walk'],
        concepts: ['spatial ordering', 'active imagery', 'mental traversal', 'place-to-image binding'],
      },
      {
        label: 'Commonplace Ledgers',
        terms: ['commonplaces', 'florilegia', 'codices', 'marginalia', 'glosses', 'aphorisms', 'indices', 'taxonomy', 'treatises', 'pedagogy'],
        places: ['the Basel printing house', 'the Oxford college library', 'the Wittenberg study', 'the Louvain seminary'],
        instruments: ['the headed commonplace book', 'the alphabetical index slip', 'the quill rubricator', 'the folio notebook'],
        concepts: ['excerption by heading', 'cross-referenced citation', 'textual retrieval', 'sententia gathering'],
      },
      {
        label: 'Oral Dialectics',
        terms: ['dialectic', 'syllogisms', 'oratory', 'disputation', 'recitation', 'cadences', 'tablets', 'styluses', 'diptychs', 'scrolls'],
        places: ['the Athenian portico', 'the Roman basilica', 'the Paris disputation hall', 'the Salamanca courtyard'],
        instruments: ['the waxed diptych', 'the bone stylus', 'the water-clock clepsydra', 'the papyrus roll'],
        concepts: ['periodic cadence', 'syllogistic sequence', 'rehearsed delivery', 'written versus remembered speech'],
      },
    ],
  },
  {
    id: 'architecture',
    name: 'Architecture',
    subjects: ['Architecture', 'Stone masonry', 'Structural craft', 'Building history'],
    motifs: ['m-masonry', 'm-proportion', 'm-craft'],
    titleNouns: ['Vaults', 'Masonry', 'Colonnades', 'Buttresses', 'Trusses', 'Porticoes', 'Elevations', 'Quarries'],
    titleQualifiers: ['Ashlar', 'Vaulted', 'Cantilevered', 'Timber', 'Limestone', 'Civic', 'Structural', 'Measured'],
    chapterNouns: ['Dressing the Ashlar', 'The Keystone', 'Flying Buttresses', 'Clerestory Light', 'Lime Mortar', 'Timber Joinery', 'The Quarry Face', 'Measured Elevations'],
    facets: [
      {
        label: 'Stone Vaulting',
        terms: ['ashlar', 'buttresses', 'vaulting', 'voussoirs', 'keystones', 'transepts', 'clerestories', 'spandrels', 'corbels', 'masonry'],
        places: ['the Reims mason yard', 'the Durham nave', 'the Vicenza loggia', 'the Segovia aqueduct'],
        instruments: ['the iron plumb-bob', 'the wooden centering frame', 'the stone-dresser mallet', 'the bevel template'],
        concepts: ['lateral thrust', 'ribbed load transfer', 'dry-joint precision', 'equilibrium of arches'],
      },
      {
        label: 'Classical Orders',
        terms: ['cornices', 'pilasters', 'lintels', 'colonnades', 'porticoes', 'plinths', 'cupolas', 'balustrades', 'facades', 'elevations'],
        places: ['the Vicenza basilica', 'the Bath crescent', 'the Edinburgh New Town', 'the Florence piazza'],
        instruments: ['the brass proportional compass', 'the drafting T-square', 'the wash brush', 'the module rule'],
        concepts: ['entasis curvature', 'intercolumniation ratio', 'harmonic elevation', 'shadow projection'],
      },
      {
        label: 'Timber and Mortar',
        terms: ['mullions', 'tracery', 'mortar', 'limestone', 'quarries', 'drafting', 'cantilevers', 'trusses', 'timber', 'joinery'],
        places: ['the Portland stone cliffs', 'the Kentish oak yards', 'the Cotswold quarries', 'the Baltic timber wharf'],
        instruments: ['the mortise chisel', 'the slaking pit', 'the adze blade', 'the chalk snapping-line'],
        concepts: ['seasoned heartwood', 'hydraulic lime setting', 'mortise-and-tenon tension', 'cantilevered overhang'],
      },
    ],
  },
  {
    id: 'glaciology',
    name: 'Glaciology',
    subjects: ['Glaciology', 'Polar exploration', 'Ice sheets', 'Alpine geology'],
    motifs: ['m-ice', 'm-polar', 'm-whiteness'],
    titleNouns: ['Moraines', 'Icefields', 'Glaciers', 'Fjords', 'Nunataks', 'Pack Ice', 'Overwinterings', 'Snowlines'],
    titleQualifiers: ['Glacial', 'Polar', 'Katabatic', 'Boreal', 'Frozen', 'High-Latitude', 'Calving', 'White'],
    chapterNouns: ['The Firn Line', 'Lateral Moraines', 'Crevasse Fields', 'Winter Quarters', 'Calving Fronts', 'Sastrugi Ridges', 'Snow-Blindness', 'Spring Breakup'],
    facets: [
      {
        label: 'Valley Glaciers',
        terms: ['moraines', 'crevasses', 'firnfields', 'glaciers', 'ablation', 'cirques', 'seracs', 'meltwater', 'albedo', 'icecaps'],
        places: ['the Mer de Glace', 'the Aletsch basin', 'the Jostedalsbreen snout', 'the Rhone glacier'],
        instruments: ['the ash-wood stake line', 'the ice auger', 'the clinometer', 'the brass thermograph'],
        concepts: ['basal sliding', 'viscous creep', 'annual ablation rate', 'terminal moraine deposition'],
      },
      {
        label: 'Polar Pack Ice',
        terms: ['nunataks', 'icebergs', 'packice', 'calving', 'permafrost', 'driftwood', 'packfloes', 'fjords', 'icefields', 'tundra'],
        places: ['Disko Bay', 'the Scoresby Sound', 'the Svalbard coast', 'the Lancaster Strait'],
        instruments: ['the ice-anchor claw', 'the crow-nest glass', 'the sounding weight', 'the canvas sledge sail'],
        concepts: ['pressure-ridge rafting', 'polynya opening', 'tabular calving', 'circumpolar drift'],
      },
      {
        label: 'Winter Sledging',
        terms: ['sastrugi', 'blizzards', 'whiteouts', 'sledging', 'frostbite', 'auroras', 'overwintering', 'bivouacs', 'snowdrifts', 'sounders'],
        places: ['the Greenland inland ice', 'the Baffin winter harbour', 'the Franz Josef shelf', 'the Ellesmere depot'],
        instruments: ['the Nansen sledge', 'the smoked-glass goggles', 'the spirit stove', 'the canvas wind-baffle'],
        concepts: ['whiteout disorientation', 'katabatic gusts', 'ration weight', 'magnetic dip'],
      },
    ],
  },
  {
    id: 'astronomy',
    name: 'Astronomy',
    subjects: ['Astronomy', 'Horology', 'Celestial mechanics', 'Observatories'],
    motifs: ['m-astronomy', 'm-timekeeping', 'm-celestial'],
    titleNouns: ['Ephemerides', 'Astrolabes', 'Transits', 'Almanacs', 'Pendulums', 'Eclipses', 'Observatories', 'Orbits'],
    titleQualifiers: ['Sidereal', 'Celestial', 'Planetary', 'Elliptical', 'Horological', 'Equinoctial', 'Solar', 'Zenith'],
    chapterNouns: ['The Transit Circle', 'Sidereal Time', 'Pendulum Escapements', 'Lunar Occultations', 'Perihelion Passage', 'Cometary Tails', 'The Brass Orrery', 'Micrometer Readings'],
    facets: [
      {
        label: 'Positional Astronomy',
        terms: ['ephemerides', 'astrolabes', 'solstices', 'equinoxes', 'zeniths', 'nadirs', 'declination', 'precession', 'almanacs', 'starfields'],
        places: ['the Uraniborg ramparts', 'the Pulkovo dome', 'the Samarkand sextant trench', 'the Armagh observatory'],
        instruments: ['the mural quadrant', 'the brass planispheric astrolabe', 'the transit circle', 'the star catalogue'],
        concepts: ['precession of equinoxes', 'atmospheric refraction', 'sidereal reckoning', 'zenith distance'],
      },
      {
        label: 'Orbital Mechanics',
        terms: ['eclipses', 'perihelia', 'aphelia', 'occultations', 'nebulae', 'comets', 'transits', 'orbits', 'ellipses', 'perturbations'],
        places: ['the Cape of Good Hope station', 'the Breslau tower', 'the Bologna meridian hall', 'the Palermo dome'],
        instruments: ['the filar micrometer', 'the equatorial refractor', 'the clockwork drive', 'the logarithmic table'],
        concepts: ['secular perturbation', 'parabolic trajectory', 'apparent conjunction', 'orbital eccentricity'],
      },
      {
        label: 'Precision Horology',
        terms: ['orreries', 'escapements', 'pendulums', 'mainsprings', 'horology', 'observatories', 'telescopes', 'micrometers', 'conjunctions', 'parallax'],
        places: ['the Clerkenwell bench', 'the Neuchatel workshop', 'the Glashutte valley', 'the Paris clockmakers hall'],
        instruments: ['the deadbeat escapement', 'the gridiron pendulum', 'the fusee chain', 'the bimetallic balance'],
        concepts: ['isochronous swing', 'temperature compensation', 'daily rate error', 'jewelled pivot friction'],
      },
    ],
  },
  {
    id: 'typography',
    name: 'Typography',
    subjects: ['Typography', 'Bookbinding', 'History of printing', 'Paper craft'],
    motifs: ['m-type', 'm-bookcraft', 'm-paper'],
    titleNouns: ['Type Specimens', 'Colophons', 'Watermarks', 'Bindings', 'Folios', 'Presswork', 'Matrices', 'Endpapers'],
    titleQualifiers: ['Blackletter', 'Italic', 'Octavo', 'Rag-Paper', 'Hand-Set', 'Stitched', 'Rubricated', 'Vellum'],
    chapterNouns: ['Cutting the Punch', 'The Copper Matrix', 'Dampening the Rag', 'Setting the Galley', 'Imposition of Signatures', 'Marbled Endpapers', 'Linen Headbands', 'The Final Colophon'],
    facets: [
      {
        label: 'Typefounding',
        terms: ['punchcutters', 'matrices', 'ligatures', 'kerning', 'serifs', 'blackletter', 'typefaces', 'italics', 'compositors', 'galleys'],
        places: ['the Antwerp Plantin loft', 'the Venice Aldine press', 'the Haarlem foundry', 'the Lyon type-shop'],
        instruments: ['the steel counterpunch', 'the hand casting mould', 'the brass composing stick', 'the mahogany galley'],
        concepts: ['optical proportion', 'kerning overhang', 'punch-to-matrix strike', 'even typographic colour'],
      },
      {
        label: 'Papermaking & Presswork',
        terms: ['colophons', 'octavos', 'quartos', 'folios', 'ragpaper', 'watermarks', 'imposition', 'gatherings', 'presswork', 'inkballs'],
        places: ['the Fabriano vat-mill', 'the Auvergne paper valley', 'the Basel river press', 'the Oxford Sheldonian cellar'],
        instruments: ['the brass-wire deckle mould', 'the wooden screw press', 'the leather inkball', 'the oak drying rack'],
        concepts: ['chain-line grain', 'even impression', 'sheet folding', 'linseed varnish viscosity'],
      },
      {
        label: 'Bookbinding',
        terms: ['vellum', 'parchment', 'signatures', 'endpapers', 'marbling', 'bookcloth', 'headbands', 'stitching', 'rubrication', 'bindings'],
        places: ['the Bologna bindery', 'the Edinburgh finishing bench', 'the Nuremberg guild room', 'the Paris rue Saint-Jacques'],
        instruments: ['the wooden sewing frame', 'the brass fillet wheel', 'the bone folder', 'the plough press'],
        concepts: ['raised cord sewing', 'flat opening spine', 'alum-tawed cover', 'marbling trough comb'],
      },
    ],
  },
  {
    id: 'acoustics',
    name: 'Acoustics',
    subjects: ['Acoustics', 'Organ building', 'Musical temperament', 'Sound physics'],
    motifs: ['m-sound', 'm-resonance', 'm-temperament'],
    titleNouns: ['Harmonics', 'Temperaments', 'Diapasons', 'Windchests', 'Overtones', 'Soundboards', 'Resonances', 'Intervals'],
    titleQualifiers: ['Acoustic', 'Polyphonic', 'Echoic', 'Harmonic', 'Tempered', 'Chambered', 'Resonant', 'Voiced'],
    chapterNouns: ['The Monochord Division', 'Overtone Series', 'Voicing the Reed Pipe', 'Bellows Pressure', 'Vault Reverberation', 'Meantone Intervals', 'Spruce Soundboards', 'Counterpoint and Decay'],
    facets: [
      {
        label: 'Organ Building',
        terms: ['diapasons', 'bellows', 'windchests', 'reedpipes', 'organists', 'voicing', 'stopknobs', 'pedalboards', 'organlofts', 'acoustics'],
        places: ['the Lubeck organ loft', 'the Haarlem choir gallery', 'the Freiberg nave', 'the Toulouse basilica'],
        instruments: ['the tin-lead flue pipe', 'the wedge-bellows pair', 'the tracker rollerboard', 'the tuning cone'],
        concepts: ['steady wind pressure', 'pipe scaling ratio', 'speech transient', 'chorus blending'],
      },
      {
        label: 'Musical Temperament',
        terms: ['harmonics', 'overtones', 'temperament', 'tuning', 'intervals', 'cadences', 'counterpoint', 'polyphony', 'monochords', 'clavichords'],
        places: ['the Leipzig study', 'the Venice conservatory', 'the Bologna academy', 'the Vienna clavier room'],
        instruments: ['the graduated monochord', 'the fretted clavichord', 'the steel tuning fork', 'the pitch pipe'],
        concepts: ['Pythagorean comma', 'meantone thirds', 'wolf interval', 'enharmonic circulation'],
      },
      {
        label: 'Architectural Acoustics',
        terms: ['resonance', 'soundboards', 'timbre', 'reverberation', 'echoes', 'vibrato', 'waveforms', 'amplitudes', 'frequencies', 'damping'],
        places: ['the Verona amphitheatre', 'the Dresden concert hall', 'the Cremona luthier loft', 'the Padua dome'],
        instruments: ['the Helmholtz resonator', 'the quarter-sawn spruce plate', 'the smoked-drum phonautograph', 'the silk-damped string'],
        concepts: ['standing-wave modes', 'decay time', 'sympathetic vibration', 'nodal sand patterns'],
      },
    ],
  },
  {
    id: 'mineralogy',
    name: 'Mineralogy',
    subjects: ['Mineralogy', 'Salt works', 'Stratigraphy', 'Structural geology'],
    motifs: ['m-salt', 'm-stratum', 'm-subsidence'],
    titleNouns: ['Strata', 'Salt Pans', 'Evaporites', 'Outcrops', 'Crystals', 'Brine Wells', 'Quarries', 'Sediments'],
    titleQualifiers: ['Crystalline', 'Halite', 'Metamorphic', 'Sedimentary', 'Subterranean', 'Alluvial', 'Calcareous', 'Basalt'],
    chapterNouns: ['The Brine Hearth', 'Halite Cleavage', 'Subsidence Benchmarks', 'Quartzite Veins', 'Dolomite Ridges', 'Borehole Cores', 'Gypsum Beds', 'Saltern Panning'],
    facets: [
      {
        label: 'Salt Works & Subsidence',
        terms: ['evaporites', 'halite', 'brine', 'subsidence', 'salterns', 'saltpans', 'gypsum', 'boreholes', 'sediments', 'strata'],
        places: ['the Cheshire salt meadows', 'the Wieliczka galleries', 'the Aveiro saltpans', 'the Hallstatt adit'],
        instruments: ['the hydrometer float', 'the iron boiling pan', 'the levelling staff', 'the core barrel'],
        concepts: ['brine dissolution', 'pillar-and-stall collapse', 'solar crystallization', 'subsidence trough'],
      },
      {
        label: 'Crystalline Minerals',
        terms: ['feldspar', 'quartzite', 'calcite', 'pyrite', 'galena', 'cinnabar', 'cleavage', 'luster', 'crystals', 'veinlets'],
        places: ['the Freiberg mining academy', 'the Cornish tin lodes', 'the Elba iron ledges', 'the Harz adits'],
        instruments: ['the contact goniometer', 'the blowpipe flame', 'the porcelain streak-plate', 'the steel pocket-knife'],
        concepts: ['double refraction', 'basal cleavage planes', 'hydrothermal deposition', 'Mohs hardness scale'],
      },
      {
        label: 'Stratigraphy',
        terms: ['basalt', 'schist', 'dolomite', 'limestone', 'sandstone', 'outcrops', 'lithology', 'metamorphism', 'granites', 'quarrying'],
        places: ['Siccar Point', 'the Giant Causeway columns', 'the Jura escarpment', 'the Dolomite crags'],
        instruments: ['the geological hammer', 'the clinometer compass', 'the field notebook', 'the acid dropper bottle'],
        concepts: ['angular unconformity', 'columnar jointing', 'regional metamorphism', 'bedding plane dip'],
      },
    ],
  },
  {
    id: 'entomology',
    name: 'Entomology',
    subjects: ['Entomology', 'Field naturalism', 'Insect metamorphosis', 'Pollination'],
    motifs: ['m-naturalism', 'm-metamorphosis', 'm-specimen'],
    titleNouns: ['Chrysalids', 'Apiaries', 'Beetles', 'Pollinators', 'Cabinets', 'Migrations', 'Wingbeats', 'Meadows'],
    titleQualifiers: ['Nocturnal', 'Iridescent', 'Migratory', 'Larval', 'Field', 'Alpine', 'Vernal', 'Cabinet'],
    chapterNouns: ['The Chrysalis Case', 'Nocturnal Moths', 'The Apiary Ledger', 'Beetle Elytra', 'Stream Mayflies', 'Cabinet Pinning', 'Pollen Foraging', 'Stridulation at Dusk'],
    facets: [
      {
        label: 'Lepidoptera & Metamorphosis',
        terms: ['lepidoptera', 'chrysalids', 'metamorphosis', 'larvae', 'pupation', 'migrations', 'iridescence', 'probosces', 'wingscales', 'wingbeats'],
        places: ['the Surinam riverbanks', 'the Provençal garrigue', 'the Cambridgeshire fens', 'the Appennine passes'],
        instruments: ['the muslin sweep-net', 'the cork setting-board', 'the paraffin moth-lamp', 'the glass rearing-jar'],
        concepts: ['instars and moulting', 'wing-scale refraction', 'seasonal diapause', 'host-plant fidelity'],
      },
      {
        label: 'Coleoptera & Morphology',
        terms: ['carapaces', 'antennae', 'mandibles', 'thoraxes', 'elytra', 'beetles', 'specimens', 'pinning', 'cabinets', 'ommatidia'],
        places: ['the Vienna insect cabinet', 'the Geneva hillside', 'the New Forest deadwood', 'the Kyoto cedar grove'],
        instruments: ['the brass entomology pin', 'the cedarwood drawer', 'the killing bottle', 'the binocular lens'],
        concepts: ['chitinous articulation', 'ommatidial mosaic', 'forewing armour', 'decomposer niches'],
      },
      {
        label: 'Pollinators & Song',
        terms: ['pollinators', 'hivework', 'apiaries', 'cicadas', 'dragonflies', 'mayflies', 'stridulation', 'swarming', 'nectar', 'foraging'],
        places: ['the Tuscan olive slopes', 'the Heather moor hives', 'the Danube reedbeds', 'the Hampshire chalk stream'],
        instruments: ['the glass observation hive', 'the smoker bellows', 'the waxed tally-slate', 'the acoustic funnel'],
        concepts: ['waggle orientation', 'synchronized emergence', 'territorial patrolling', 'nectar constancy'],
      },
    ],
  },
  {
    id: 'maritime-law',
    name: 'Maritime Law',
    subjects: ['Maritime law', 'Admiralty courts', 'Shipping registries', 'Salvage history'],
    motifs: ['m-maritime', 'm-ledger', 'm-law'],
    titleNouns: ['Salvage Cases', 'Charterparties', 'Manifests', 'Admiralty Rolls', 'Customs Ledgers', 'Quarantines', 'Tribunals', 'Registries'],
    titleQualifiers: ['Admiralty', 'Mercantile', 'Port', 'Customhouse', 'Consular', 'Shipping', 'Coastal', 'Statutory'],
    chapterNouns: ['General Average', 'Flotsam and Jetsam', 'The Bill of Lading', 'Demurrage Claims', 'Quarantine Flags', 'The Harbormaster Roll', 'Underwriter Clauses', 'Bottomry Bonds'],
    facets: [
      {
        label: 'Salvage & Average',
        terms: ['salvage', 'admiralty', 'jettison', 'flotsam', 'jetsam', 'averages', 'indemnities', 'tribunals', 'seaworthiness', 'bottomry'],
        places: ['the Doctors Commons court', 'the Oleron roll house', 'the Hamburg maritime tribunal', 'the Marseille quay court'],
        instruments: ['the sealed protest book', 'the surveyor deposition', 'the salvage award roll', 'the wax admiralty seal'],
        concepts: ['general average contribution', 'voluntary jettison', 'perils of the sea', 'lien on hull'],
      },
      {
        label: 'Bills & Charters',
        terms: ['charterparties', 'demurrage', 'billheads', 'manifests', 'consignees', 'freightage', 'underwriters', 'barratry', 'registries', 'tonnage'],
        places: ['the London coffeehouse exchange', 'the Amsterdam bourse', 'the Cadiz trade house', 'the Bristol counting-room'],
        instruments: ['the triplicate bill of lading', 'the charterparty indenture', 'the underwriter slip', 'the tonnage rule'],
        concepts: ['lay-days and demurrage', 'insurable interest', 'registered burthen', 'barratrous deviation'],
      },
      {
        label: 'Ports & Quarantine',
        terms: ['blockades', 'contraband', 'quarantine', 'harbormasters', 'customhouses', 'wharfage', 'stevedores', 'lighterage', 'berthing', 'pilotage'],
        places: ['the Venice lazaretto', 'the Trieste free port', 'the Cork customs quay', 'the Dundee bonded warehouse'],
        instruments: ['the yellow quarantine bill', 'the customs gauging rod', 'the wharfage tariff', 'the berth allocation slate'],
        concepts: ['clean bill of health', 'bonded warehousing', 'lighterage liability', 'compulsory pilotage'],
      },
    ],
  },
  {
    id: 'perception',
    name: 'Philosophy of Perception',
    subjects: ['Epistemology', 'Philosophy of perception', 'Phenomenology', 'Logic'],
    motifs: ['m-perception', 'm-doubt', 'm-epistemology'],
    titleNouns: ['Appearances', 'Judgments', 'Sensations', 'Thresholds', 'Horizons', 'Inferences', 'Categories', 'Doubts'],
    titleQualifiers: ['Phenomenal', 'Epistemic', 'Perspectival', 'Empirical', 'Dialectical', 'Skeptical', 'Axiomatic', 'Attentive'],
    chapterNouns: ['The Sensory Threshold', 'Afterimages and Contrast', 'Binocular Depth', 'The Ground of Inference', 'Substance and Attribute', 'Contingent Evidence', 'Skeptical Objections', 'Duration in Attention'],
    facets: [
      {
        label: 'Sensory Phenomena',
        terms: ['phenomena', 'sensations', 'apperception', 'afterimages', 'stereopsis', 'perspectives', 'thresholds', 'attention', 'gestalts', 'horizons'],
        places: ['the Konigsberg study', 'the Freiburg seminar room', 'the Dublin library', 'the Paris lecture hall'],
        instruments: ['the stereoscope card', 'the colour-wheel disc', 'the blind-spot diagram', 'the metronome beat'],
        concepts: ['figure-ground reversal', 'perceptual constancy', 'minimal noticeable difference', 'perspectival shading'],
      },
      {
        label: 'Epistemic Doubt',
        terms: ['empiricism', 'epistemology', 'skepticism', 'judgment', 'conscience', 'inference', 'induction', 'deduction', 'intuition', 'dialectics'],
        places: ['the Edinburgh philosophical club', 'the Amsterdam canal study', 'the Geneva study', 'the Cambridge quadrangle'],
        instruments: ['the dialectical notebook', 'the table of counterexamples', 'the logical square', 'the marginal query'],
        concepts: ['problem of induction', 'warranted belief', 'fallible testimony', 'suspension of judgment'],
      },
      {
        label: 'Categories & Duration',
        terms: ['axioms', 'categories', 'substances', 'attributes', 'duration', 'continuity', 'contingency', 'necessity', 'syllogisms', 'contrasts'],
        places: ['the Marburg lecture room', 'the Padua colonnade', 'the Jena seminar', 'the Glasgow college'],
        instruments: ['the categorical schema', 'the axiomatic table', 'the scholastic distinction', 'the proof ledger'],
        concepts: ['modal necessity', 'temporal continuity', 'predicative unity', 'causal regularity'],
      },
    ],
  },
  {
    id: 'pastoral',
    name: 'Pastoral & Agrarian',
    subjects: ['Rural life', 'Pastoral poetry', 'Agrarian history', 'Natural seasons'],
    motifs: ['m-seasons', 'm-landscape', 'm-pastoral'],
    titleNouns: ['Hedgerows', 'Orchards', 'Pastures', 'Furrows', 'Millraces', 'Moorlands', 'Harvests', 'Drywalls'],
    titleQualifiers: ['Autumnal', 'Fallow', 'Vernal', 'Upland', 'Meadow', 'Winter', 'Shepherd', 'Coppiced'],
    chapterNouns: ['The Lower Meadow', 'Hedgerow Laying', 'Curlew Over Heather', 'The Cider Press', 'Winter Folding', 'Millrace and Weir', 'First Furrows', 'Gleaning the Stubble'],
    facets: [
      {
        label: 'Field & Harvest',
        terms: ['hedgerows', 'orchards', 'pastures', 'fallows', 'furrows', 'threshing', 'gleaning', 'sheaves', 'scythes', 'granaries'],
        places: ['the Suffolk claylands', 'the Herefordshire cider vales', 'the Loire terraced slopes', 'the Lothian barley rigs'],
        instruments: ['the ash-snath scythe', 'the wooden flail', 'the billhook blade', 'the bushel measure'],
        concepts: ['three-field rotation', 'winter ploughing', 'orchard grafting', 'stubble gleaning'],
      },
      {
        label: 'Upland Moor & Fold',
        terms: ['moorlands', 'heather', 'bracken', 'drywalls', 'shepherds', 'folding', 'transhumance', 'curlews', 'lapwings', 'meadowlands'],
        places: ['the Yorkshire dales', 'the Cevennes limestone plateau', 'the Wicklow heather hills', 'the Lammermuir ridge'],
        instruments: ['the hazel crook', 'the iron peat-spade', 'the drystone hammer', 'the wool-shears'],
        concepts: ['summer transhumance', 'drystone coping', 'heather burning', 'lambing shelter'],
      },
      {
        label: 'Water & Coppice',
        terms: ['millraces', 'weirs', 'coppices', 'brambles', 'hawthorns', 'blackbirds', 'solstices', 'harvests', 'ciderpresses', 'beehives'],
        places: ['the Cotswold mill valley', 'the Somerset willow levels', 'the Sussex hazel woods', 'the Devon cider barns'],
        instruments: ['the oak sluice-gate', 'the coppice froe', 'the straw skep', 'the stone millwheel'],
        concepts: ['seven-year coppice cycle', 'weir headwater', 'equinoctial frost', 'winter storage'],
      },
    ],
  },
  {
    id: 'epistolography',
    name: 'Epistolography',
    subjects: ['Letters', 'Diaries and correspondence', 'Postal history', 'Memoirs'],
    motifs: ['m-letters', 'm-correspondence', 'm-distance'],
    titleNouns: ['Letters', 'Dispatches', 'Postscripts', 'Letterbooks', 'Missives', 'Chronicles', 'Notebooks', 'Remembrances'],
    titleQualifiers: ['Selected', 'Winter', 'Packet-Boat', 'Foolscap', 'Unposted', 'Collected', 'Borderland', 'Provincial'],
    chapterNouns: ['First Packet', 'A Postscript from the Quay', 'Foolscap Sheets', 'Letters Delayed by Ice', 'The Ciphered Enclosure', 'On Turning Back', 'Replies from Trieste', 'Final Dispatch'],
    facets: [
      {
        label: 'Packet Boats & Posts',
        terms: ['correspondents', 'postscripts', 'dispatches', 'packetboats', 'postmarks', 'couriers', 'waybills', 'frankings', 'missives', 'enclosures'],
        places: ['the Dover packet pier', 'the Falmouth mail office', 'the Calais posthouse', 'the Vienna coaching inn'],
        instruments: ['the brass hand-stamp', 'the leather mailbag', 'the waybill docket', 'the wax seal matrix'],
        concepts: ['cross-channel delay', 'overland relay', 'franked privilege', 'lost enclosures'],
      },
      {
        label: 'Writing Desk & Paper',
        terms: ['sealingwax', 'foolscap', 'stationery', 'letterbooks', 'salutations', 'epistles', 'ciphers', 'penmanship', 'inkwells', 'blotters'],
        places: ['the window desk at Bath', 'the winter parlour in Delft', 'the Genoa consulate', 'the Prague study'],
        instruments: ['the folded foolscap sheet', 'the glass inkwell', 'the brass sand-shaker', 'the letter-copying press'],
        concepts: ['cross-written margins', 'ciphered initials', 'copied outgoing drafts', 'sealing-wax etiquette'],
      },
      {
        label: 'Journals & Chronicles',
        terms: ['confidants', 'greetings', 'farewells', 'replies', 'superscriptions', 'correspondence', 'memoirists', 'diarists', 'chronicles', 'remembrances'],
        places: ['the Bordeaux townhouse', 'the Dublin terrace', 'the Zurich boardinghouse', 'the Kyoto hillside villa'],
        instruments: ['the ribbon-tied bundle', 'the pocket almanac', 'the stitched octavo diary', 'the travel writing-slope'],
        concepts: ['asynchronous conversation', 'retrospective editing', 'epistolary distance', 'unanswered questions'],
      },
    ],
  },
  {
    id: 'paleography',
    name: 'Paleography',
    subjects: ['Paleography', 'Manuscript studies', 'Textual criticism', 'Archives'],
    motifs: ['m-archive', 'm-palimpsest', 'm-provenance'],
    titleNouns: ['Palimpsests', 'Cartularies', 'Charters', 'Collation Notes', 'Recensions', 'Scriptoria', 'Inventories', 'Stemma'],
    titleQualifiers: ['Uncial', 'Archival', 'Illuminated', 'Collated', 'Diplomatic', 'Rubricated', 'Parchment', 'Critical'],
    chapterNouns: ['Under-Text and Scrape', 'Iron-Gall Ink', 'The Cartulary Hand', 'Lacunae and Conjectures', 'The Stemma Codicum', 'Provenance Marks', 'Quaternions and Catchwords', 'Colophon Dates'],
    facets: [
      {
        label: 'Scripts & Inks',
        terms: ['palimpsests', 'uncials', 'minuscules', 'scriptoria', 'abbreviations', 'ligatures', 'parchment', 'irongall', 'rubrics', 'scribes'],
        places: ['the Bobbio abbey library', 'the St Gall scriptorium', 'the Tours cloister', 'the Sinai monastery'],
        instruments: ['the pumice scraper', 'the reed pen', 'the oak-gall inkpot', 'the ruling pricker'],
        concepts: ['erased under-text', 'carolingian clarity', 'suspension abbreviations', 'ink corrosion'],
      },
      {
        label: 'Textual Criticism',
        terms: ['collation', 'emendation', 'lacunae', 'stemmata', 'archetypes', 'recensions', 'glossators', 'transcripts', 'illuminations', 'quaternions'],
        places: ['the Vatican reading room', 'the Ambrosiana vault', 'the Bodleian Duke Humfrey', 'the Wolfenbuttel rotunda'],
        instruments: ['the collation table', 'the raking-light lamp', 'the ruled transcript slip', 'the magnifying glass'],
        concepts: ['shared conjunctive error', 'scribal eye-skip', 'marginal interpolation', 'archetype reconstruction'],
      },
      {
        label: 'Charters & Provenance',
        terms: ['charters', 'cartularies', 'diplomatics', 'colophons', 'folios', 'rectos', 'versos', 'provenance', 'archives', 'inventories'],
        places: ['the Simancas castle archive', 'the Venice Frari repository', 'the Kew Chancery rolls', 'the Ghent civic vault'],
        instruments: ['the shelf-list ledger', 'the linen tape tie', 'the acid-free folder', 'the seal-impression mould'],
        concepts: ['chain of custody', 'authentic chancery formula', 'recto-verso foliation', 'archival provenance'],
      },
    ],
  },
  {
    id: 'metallurgy',
    name: 'Metallurgy',
    subjects: ['Metallurgy', 'Assaying', 'Foundry craft', 'History of chemistry'],
    motifs: ['m-craft', 'm-furnace', 'm-assay'],
    titleNouns: ['Assays', 'Foundries', 'Crucibles', 'Alloys', 'Bloomeries', 'Touchstones', 'Alembics', 'Ingots'],
    titleQualifiers: ['Smelted', 'Annealed', 'Tempered', 'Cupelled', 'Cast', 'Metallurgical', 'Distilled', 'Gilded'],
    chapterNouns: ['The Bloomery Hearth', 'Cupellation of Silver', 'Quenching and Temper', 'Bronze Casting', 'The Touchstone Streak', 'Alembic and Retort', 'Slag and Flux', 'Patina and Verdigris'],
    facets: [
      {
        label: 'Smelting & Forging',
        terms: ['smelting', 'slagheaps', 'bellows', 'tuyeres', 'bloomeries', 'forging', 'tempering', 'quenching', 'annealing', 'foundries'],
        places: ['the Sheffield tilt-hammer valley', 'the Bergslagen ironworks', 'the Styrian forges', 'the Bilbao furnaces'],
        instruments: ['the water-driven bellows', 'the clay tuyere nozzle', 'the iron anvil horn', 'the oil quenching trough'],
        concepts: ['charcoal reduction', 'carbon diffusion', 'temper-colour oxide', 'slag viscosity'],
      },
      {
        label: 'Alloys & Casting',
        terms: ['alloying', 'pewter', 'bronze', 'brasswork', 'casting', 'molding', 'ingots', 'patina', 'verdigris', 'gilding'],
        places: ['the Nuremberg bell foundry', 'the Dinant brassworks', 'the Florence bronze yard', 'the Sakai casting quarter'],
        instruments: ['the loam bell-mould', 'the graphite crucible', 'the chasing hammer', 'the burnishing agate'],
        concepts: ['lost-wax venting', 'tin-copper proportion', 'shrinkage allowance', 'protective patina'],
      },
      {
        label: 'Assaying & Distillation',
        terms: ['cupellation', 'crucibles', 'calcination', 'distillation', 'alembics', 'retorts', 'assaying', 'touchstones', 'amalgams', 'mercury'],
        places: ['the Goslar assay house', 'the Tower mint laboratory', 'the Prague furnace room', 'the Potosi refining yard'],
        instruments: ['the bone-ash cupel', 'the Lydian touchstone', 'the glass alembic', 'the assay balance'],
        concepts: ['lead absorption of base oxides', 'fractional condensation', 'mercury amalgamation', 'fineness standard'],
      },
    ],
  },
  {
    id: 'climatology',
    name: 'Climatology',
    subjects: ['Climatology', 'Meteorology', 'Weather journals', 'Oceanography'],
    motifs: ['m-weather', 'm-barometer', 'm-wind'],
    titleNouns: ['Barometrics', 'Trade Winds', 'Isotherms', 'Squalls', 'Monsoons', 'Almanacs', 'Cloud Atlases', 'Weather Logs'],
    titleQualifiers: ['Barometric', 'Prevailing', 'Maritime', 'Equatorial', 'Temperate', 'Seasonal', 'Westerly', 'Cyclonic'],
    chapterNouns: ['The Rising Glass', 'Cirrus and Stratus', 'Prevailing Westerlies', 'The Monsoon Turn', 'Coastal Inversions', 'Dewpoint Readings', 'Ocean Upwelling', 'The Rain Gauge'],
    facets: [
      {
        label: 'Instruments & Pressure',
        terms: ['barometry', 'isotherms', 'anemometers', 'hygrometers', 'pressures', 'dewpoints', 'rainfall', 'gauges', 'almanacs', 'microclimates'],
        places: ['the Ben Nevis summit hut', 'the Kew weather lawn', 'the Bergen geophysical station', 'the Sonnblick ridge'],
        instruments: ['the Fortin cistern barometer', 'the cup anemometer', 'the hair hygrometer', 'the copper rain-gauge'],
        concepts: ['barometric gradient', 'diurnal pressure tide', 'wet-bulb depression', 'orographic rainfall'],
      },
      {
        label: 'Winds & Storms',
        terms: ['tradewinds', 'monsoons', 'doldrums', 'cyclones', 'anticyclones', 'squalls', 'gales', 'westerlies', 'easterlies', 'inversions'],
        places: ['the Azores high belt', 'the Bay of Bengal coast', 'the Roaring Forties', 'the Biscay weather ships'],
        instruments: ['the wind-rose chart', 'the brass vane dial', 'the synoptic telegram', 'the log-slate'],
        concepts: ['rotational deflection', 'monsoon reversal', 'squall-line advance', 'thermal inversion cap'],
      },
      {
        label: 'Clouds & Currents',
        terms: ['cumulus', 'cirrus', 'stratus', 'frostlines', 'cloudbanks', 'airmasses', 'thermoclines', 'upwelling', 'currents', 'climates'],
        places: ['the Humboldt current shelf', 'the North Atlantic drift', 'the Canary upwelling coast', 'the Hebridean weather shore'],
        instruments: ['the nephoscope mirror', 'the reversing thermometer', 'the cloud-classification plate', 'the drift bottle'],
        concepts: ['cold-water upwelling', 'cirrus forerunner', 'maritime moderation', 'frost-hollow drainage'],
      },
    ],
  },
  {
    id: 'fortification',
    name: 'Civic Fortification',
    subjects: ['Fortification', 'Urban topography', 'Military engineering', 'Civic history'],
    motifs: ['m-fortification', 'm-topography', 'm-stone'],
    titleNouns: ['Bastions', 'Citadels', 'Ramparts', 'Earthworks', 'Watchtowers', 'Garrisons', 'Curtain Walls', 'Escarpments'],
    titleQualifiers: ['Star-Shaped', 'Civic', 'Coastal', 'Polygonal', 'Garrison', 'Stone', 'Entrenched', 'Flanking'],
    chapterNouns: ['The Trace Italienne', 'Ravelin and Glacis', 'Casemate Vaults', 'Sightlines of the Bastion', 'The Sally Port', 'Counterscarp Galleries', 'Ordnance Ranges', 'Dismantled Ramparts'],
    facets: [
      {
        label: 'Bastion Geometry',
        terms: ['bastions', 'ravelins', 'curtainwalls', 'parapets', 'embrasures', 'glacis', 'counterscarps', 'revetments', 'chevrons', 'escarpments'],
        places: ['the Neuf-Brisach octagon', 'the Palmanova star-town', 'the Berwick ramparts', 'the Naarden moatworks'],
        instruments: ['the brass sector scale', 'the sighting plane-table', 'the fascine bundle', 'the slope template'],
        concepts: ['enfilading sightline', 'sloped glacis deflection', 'defilade geometry', 'flanking fire angles'],
      },
      {
        label: 'Citadels & Magazines',
        terms: ['casemates', 'citadels', 'redoubts', 'sallyports', 'ramparts', 'moatworks', 'garrisons', 'magazines', 'watchtowers', 'battlements'],
        places: ['the Antwerp citadel', 'the Valletta headland', 'the Cartagena seawall', 'the Suomenlinna islands'],
        instruments: ['the brass powder-measure', 'the stone cistern gauge', 'the drawbridge counterweight', 'the garrison roster'],
        concepts: ['bombproof vaulting', 'cistern provisioning', 'interior communications', 'dry-ditch drainage'],
      },
      {
        label: 'Siegecraft & Earthworks',
        terms: ['ordnance', 'culverins', 'siegecraft', 'sapping', 'portcullises', 'barbicans', 'stockades', 'palisades', 'earthworks', 'entrenchments'],
        places: ['the Lille approaches', 'the Ostend dunes', 'the Rhodes landward wall', 'the Bergen-op-Zoom works'],
        instruments: ['the wicker gabion', 'the gunner quadrant', 'the timber sap-roller', 'the range table'],
        concepts: ['parallel zig-zag trenches', 'countermining galleries', 'earthwork absorption', 'breach assessment'],
      },
    ],
  },
];

// --- Deterministic PRNG helpers ---

function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hashSeed(baseSeed, ...parts) {
  let h = (2166136261 ^ (baseSeed >>> 0)) >>> 0;
  for (const part of parts) {
    const s = String(part);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= 0xff;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function sampleUnique(rng, arr, count) {
  const pool = arr.slice();
  const out = [];
  const n = Math.min(count, pool.length);
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rng() * pool.length);
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return out;
}

// Deterministic ISO date in [startYear..endYear] without depending on wall-clock time.
function deterministicIsoDate(rng, startYear = 2014, endYear = 2026) {
  const startMs = Date.UTC(startYear, 0, 1);
  const endMs = Date.UTC(endYear, 11, 10);
  const days = Math.floor((endMs - startMs) / 86400000);
  const offset = Math.floor(rng() * (days + 1));
  return new Date(startMs + offset * 86400000).toISOString().slice(0, 10);
}

function shiftIsoDate(iso, addDays) {
  const [y, m, d] = iso.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + addDays * 86400000;
  const maxMs = Date.UTC(2026, 11, 15);
  return new Date(Math.min(ms, maxMs)).toISOString().slice(0, 10);
}

function romanNumeral(n) {
  const table = [
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let rem = Math.max(1, n);
  let out = '';
  for (const [val, sym] of table) {
    while (rem >= val) {
      out += sym;
      rem -= val;
    }
  }
  return out;
}

function yamlScalar(value) {
  const s = String(value ?? '');
  if (
    s === '' ||
    /^\s|\s$/.test(s) ||
    /[:#\r\n"'{}[\],&*!?|>%@`\\]/.test(s) ||
    /^[-?]\s/.test(s) ||
    /^(true|false|yes|no|on|off|null|~|[+-]?\d+(\.\d+)?)$/i.test(s)
  ) {
    return JSON.stringify(s);
  }
  return s;
}

// --- Content Generators ---

function generateAuthor(rng, year) {
  if (year !== null && year < 500) {
    const a = pick(rng, ANCIENT_AUTHORS);
    return { author: a.name, authorSort: a.sort, ancientLang: a.lang };
  }
  const given = pick(rng, GIVEN_NAMES);
  const surname = pick(rng, SURNAMES);
  const middle = rng() < 0.22 ? ` ${String.fromCharCode(65 + Math.floor(rng() * 24))}.` : '';
  return {
    author: `${given}${middle} ${surname}`,
    authorSort: `${surname}, ${given}${middle}`,
    ancientLang: null,
  };
}

function generatePublicationYear(rng, index) {
  // Ensure realistic variety across eras, including guaranteed null years.
  if (index % 13 === 11) {
    return { year: null, yearLabel: '' };
  }
  const bucket = index % 17;
  if (bucket === 2) {
    const y = -randInt(rng, 40, 750);
    return { year: y, yearLabel: rng() < 0.5 ? `c. ${Math.abs(y)} BC` : `${Math.abs(y)} BC` };
  }
  if (bucket === 5 || bucket === 12) {
    const y = randInt(rng, 1320, 1699);
    return { year: y, yearLabel: String(y) };
  }
  if (bucket === 1 || bucket === 7 || bucket === 10 || bucket === 15) {
    const y = randInt(rng, 1700, 1899);
    return { year: y, yearLabel: String(y) };
  }
  if (rng() < 0.05) {
    return { year: null, yearLabel: '' };
  }
  const y = randInt(rng, 1900, 2025);
  return { year: y, yearLabel: String(y) };
}

function buildBookTitleCandidate(rng, domain, facet, secondaryDomain, kind, attempt) {
  const q = pick(rng, domain.titleQualifiers);
  const q2 = pick(rng, secondaryDomain.titleQualifiers);
  const n = pick(rng, domain.titleNouns);
  const n2 = pick(rng, secondaryDomain.titleNouns);
  const place = pick(rng, PLACES);
  const season = pick(rng, ['Winter', 'Autumn', 'Spring', 'Summer', 'Northern', 'Coastal', 'Inland', 'Late']);

  let short = '';
  let subtitle = '';

  if (attempt === 0) {
    if (kind === 'poetry') {
      const poeticPatterns = [
        () => ({ short: `${q} ${n}`, subtitle: `Poems from ${place}` }),
        () => ({ short: `Elegies of ${n}`, subtitle: '' }),
        () => ({ short: `Cantos of ${place}`, subtitle: `${facet.label} in Verse` }),
        () => ({ short: `${n} of ${season}`, subtitle: 'Collected Verses' }),
        () => ({ short: `Lines on ${n} and ${n2}`, subtitle: '' }),
      ];
      ({ short, subtitle } = pick(rng, poeticPatterns)());
    } else if (kind === 'letters') {
      short = rng() < 0.5 ? `Letters from ${place}` : `Letters on ${q} ${n}`;
      subtitle = rng() < 0.6 ? `Observations on ${facet.label}` : '';
    } else if (kind === 'philosophy') {
      const philPatterns = [
        () => ({ short: `On ${n} and ${n2}`, subtitle: `An Inquiry into ${facet.label}` }),
        () => ({ short: `Dialogues on ${q} ${n}`, subtitle: '' }),
        () => ({ short: `The Measure of ${q} ${n}`, subtitle: `Studies in ${domain.name}` }),
        () => ({ short: `Principles of ${q} ${n}`, subtitle: '' }),
      ];
      ({ short, subtitle } = pick(rng, philPatterns)());
    } else {
      const pattern = randInt(rng, 0, 9);
      switch (pattern) {
        case 0:
          short = `The ${q} ${n}`;
          subtitle = rng() < 0.5 ? `Notes on ${facet.label}` : '';
          break;
        case 1:
          short = `${n} of ${place}`;
          subtitle = rng() < 0.45 ? `A Study in ${domain.name}` : '';
          break;
        case 2:
          short = `On ${q} ${n}`;
          subtitle = rng() < 0.55 ? `With Remarks on ${n2}` : '';
          break;
        case 3:
          short = `${facet.label}`;
          subtitle = rng() < 0.5 ? `Records from ${place}` : '';
          break;
        case 4:
          short = `A Treatise on ${q} ${n}`;
          subtitle = rng() < 0.45 ? `Methods and Instruments of ${domain.name}` : '';
          break;
        case 5:
          short = `The ${place} ${n} Ledger`;
          subtitle = rng() < 0.5 ? `Field Accounts of ${facet.label}` : '';
          break;
        case 6:
          short = `${n} and ${n2}`;
          subtitle = rng() < 0.4 ? `Essays in ${domain.name}` : '';
          break;
        case 7:
          short = `Notes Toward ${q} ${n}`;
          subtitle = '';
          break;
        case 8:
          short = `The Book of ${q} ${n}`;
          subtitle = rng() < 0.45 ? `Compiled at ${place}` : '';
          break;
        default:
          short = `Studies in ${facet.label}`;
          subtitle = rng() < 0.5 ? `From the ${place} Archive` : '';
          break;
      }
    }
  } else {
    // Rich combinatorial fallback templates so hundreds or thousands of books all get natural unique short titles.
    const altPatterns = [
      () => ({ short: `${q} ${n} of ${place}`, subtitle: `Notes on ${facet.label}` }),
      () => ({ short: `${q} ${n} and ${n2}`, subtitle: `Studies in ${domain.name}` }),
      () => ({ short: `${place} ${n}`, subtitle: `${q} Accounts and Tables` }),
      () => ({ short: `Notes on ${q} ${n} at ${place}`, subtitle: '' }),
      () => ({ short: `${season} ${n} of ${place}`, subtitle: `Records of ${facet.label}` }),
      () => ({ short: `${n} of ${place} and ${n2}`, subtitle: '' }),
      () => ({ short: `A ${q} Survey of ${n}`, subtitle: `From the ${place} Archive` }),
      () => ({ short: `${q} ${n} and ${q2} ${n2}`, subtitle: '' }),
      () => ({ short: `The ${place} Book of ${n}`, subtitle: `With Remarks on ${n2}` }),
      () => ({ short: `Dispatches on ${q} ${n}`, subtitle: `Collected at ${place}` }),
      () => ({ short: `An Account of ${q} ${n}`, subtitle: `Observations from ${place}` }),
      () => ({ short: `${facet.label} at ${place}`, subtitle: `Notes on ${n2}` }),
    ];
    ({ short, subtitle } = altPatterns[(attempt - 1) % altPatterns.length]());
  }

  return { short, subtitle };
}

function generateBookTitle(rng, domain, facet, secondaryDomain, kind, usedShortTitles) {
  let chosen = null;
  for (let attempt = 0; attempt < 48; attempt++) {
    const cand = buildBookTitleCandidate(rng, domain, facet, secondaryDomain, kind, attempt);
    const key = cand.short.toLowerCase();
    if (!usedShortTitles || !usedShortTitles.has(key)) {
      chosen = cand;
      if (usedShortTitles) usedShortTitles.add(key);
      break;
    }
  }
  if (!chosen) {
    const base = buildBookTitleCandidate(rng, domain, facet, secondaryDomain, kind, 1);
    let series = 2;
    let candidateShort = `${base.short}, Book ${romanNumeral(series)}`;
    while (usedShortTitles && usedShortTitles.has(candidateShort.toLowerCase())) {
      series += 1;
      candidateShort = `${base.short}, Book ${romanNumeral(series)}`;
    }
    if (usedShortTitles) usedShortTitles.add(candidateShort.toLowerCase());
    chosen = { short: candidateShort, subtitle: base.subtitle };
  }

  const { short, subtitle } = chosen;
  const title = subtitle ? `${short}: ${subtitle}` : short;
  return { title, short, subtitle: subtitle || null };
}

const PROSE_TEMPLATE_COUNT = 20;

function generateProseSentence(rng, facet, secFacet, kind, templateIdx) {
  const [t1, t2, t3] = sampleUnique(rng, facet.terms, 3);
  const [s1, s2] = sampleUnique(rng, secFacet.terms, 2);
  const place = pick(rng, facet.places);
  const secPlace = pick(rng, secFacet.places);
  const inst = pick(rng, facet.instruments);
  const concept = pick(rng, facet.concepts);
  const secConcept = pick(rng, secFacet.concepts);
  const season = pick(rng, ['late autumn', 'early spring', 'midwinter', 'dry August', 'equinoctial March', 'calm November']);
  const observer = kind === 'novel' || kind === 'memoir'
    ? pick(rng, ['the surveyor', 'the clerk', 'the apprentice', 'the keeper', 'the traveller', 'the draftsman'])
    : pick(rng, ['an attentive observer', 'the compiler', 'the field witness', 'an exact practitioner', 'the archive clerk', 'a careful reader']);

  switch (templateIdx % PROSE_TEMPLATE_COUNT) {
    case 0:
      return `At ${place}, ${observer} recorded ${t1} alongside ${t2} using ${inst}, noting how ${concept} altered every reading after ${season}.`;
    case 1:
      return `The earlier register treats notes on ${t1} as an isolated anomaly, yet closer inspection of ${t2} and ${t3} reveals a steady link with ${secConcept}.`;
    case 2:
      return `Without ${inst}, neither ${t1} nor ${t2} can be separated from local drift; the margin between ${concept} and error stays narrow.`;
    case 3:
      return `During ${season}, measurements taken near ${place} showed variations in ${t1} tracking ${t3}, a pattern already remarked in accounts of ${s1}.`;
    case 4:
      return `Compare the plain ledger of ${t2} with the fuller commentary on ${t1}: where ${concept} holds steady, the record of ${t3} keeps predictable precision.`;
    case 5:
      return `In the notebooks kept at ${place}, each entry pairs ${t1} with ${s1}, insisting that ${inst} must be checked before sunrise.`;
    case 6:
      return `Practitioners who trust memory over ${inst} overlook subtle changes in ${t2}, especially when shifts in ${t3} compound the effect of ${concept}.`;
    case 7:
      return `Across three seasons between ${place} and ${secPlace}, the correspondence between ${t1} and ${s2} proved stronger than older manuals allowed.`;
    case 8:
      return `What first appears as an erratic record of ${t1} resolves, once set beside ${t2}, into a disciplined sequence governed by ${concept}.`;
    case 9:
      return `Every surviving sheet from ${place} carries marginal corrections beside ${t3}, testifying to the difficulty of fixing ${t1} under changing conditions.`;
    case 10:
      return `When accounts of ${s1} are placed beside ${t1} and ${t2}, the vocabulary of ${secConcept} clarifies what older descriptions left unnamed.`;
    case 11:
      return `Even a modest change in ${t2} obliges ${observer} to recalibrate ${inst} and reopen the question of ${t3}.`;
    case 12:
      return `The quiet discipline of documenting ${t1} lies less in ornament than in patience: checking ${t2}, verifying ${t3}, and leaving doubtful figures marked.`;
    case 13:
      return `Neither haste nor conjecture improves a survey of ${t1}; only steady returns to ${place} expose how ${concept} behaves over decades.`;
    case 14:
      return `Between the first rough sketch of ${t2} and the finished table of ${t3}, ${observer} discarded every figure that ${inst} could not confirm twice.`;
    case 15:
      return `Later editions omitted the appendix on ${s2}, though its comparison with ${t1} remains indispensable for understanding ${concept}.`;
    case 16:
      return `Before setting out from ${place} in ${season}, ${observer} copied the older tables of ${t1} and checked them against fresh notes on ${t2}.`;
    case 17:
      return `Where ${secConcept} complicates the evidence of ${s1}, returning to ${inst} restores a clear distinction between ${t1} and ${t3}.`;
    case 18:
      return `Margin notes from ${secPlace} point out that records of ${t2} and ${s2} rarely move independently once ${concept} takes hold.`;
    default:
      return `A second reading of the entries on ${t3} confirms what ${observer} suspected at ${place}: no single reckoning of ${t1} outlasts a change of season.`;
  }
}

function generateProseParagraph(rng, facet, secFacet, kind, state = null) {
  const count = randInt(rng, 2, 4);
  const allIndices = Array.from({ length: PROSE_TEMPLATE_COUNT }, (_, idx) => idx);
  const prevIdx = state && typeof state.lastTemplateIdx === 'number' ? state.lastTemplateIdx : -1;
  const chosen = sampleUnique(rng, allIndices, count);
  if (prevIdx >= 0 && chosen[0] === prevIdx) {
    const replacement = allIndices.find((idx) => idx !== prevIdx && !chosen.includes(idx));
    if (replacement !== undefined) chosen[0] = replacement;
  }
  const sentences = chosen.map((idx) => generateProseSentence(rng, facet, secFacet, kind, idx));
  if (state) state.lastTemplateIdx = chosen[chosen.length - 1];
  return sentences.join(' ');
}

function generateBlockquote(rng, facet, secFacet) {
  const [t1, t2] = sampleUnique(rng, facet.terms, 2);
  const s1 = pick(rng, secFacet.terms);
  const place = pick(rng, facet.places);
  const inst = pick(rng, facet.instruments);
  const quotes = [
    `“Mark nothing as certain at ${place} until ${inst} has answered twice; careless notes on ${t1} deceive the eye more readily than ${t2}.”`,
    `“Who keeps an honest account of ${t1} must leave room in the margin for ${t2} and for the unmeasured influence of ${s1}.”`,
    `“We trusted the old table of ${t2} until ${place} taught us otherwise; true knowledge of ${t1} belongs to living observation, not to copied ink.”`,
    `“Let every figure of ${t1} bear its date and instrument, for reports of ${t2} without provenance are only rumour dressed as record.”`,
  ];
  return pick(rng, quotes);
}

function generateVerseStanza(rng, facet, secFacet, startLine) {
  const lineCount = randInt(rng, 3, 4);
  const [t1, t2, t3, t4] = sampleUnique(rng, facet.terms, 4);
  const [s1, s2] = sampleUnique(rng, secFacet.terms, 2);
  const place = pick(rng, facet.places);
  const concept = pick(rng, facet.concepts);

  const lineTemplates = [
    `Across ${place} the drift of ${t1} turns,`,
    `Where ${t2} will keep a cold and quiet measure,`,
    `Beneath a sky that names neither ${t3} nor rest,`,
    `And memories of ${s1} answer from the farther wall.`,
    `No ledger holds the whole of ${concept},`,
    `Though traces of ${t4} linger in the salt and grain,`,
    `While signs of ${t1} gather where the lantern fails,`,
    `And dust of ${s2} settles in the silent stone.`,
    `Count once the drift of ${t2} before the frost,`,
    `Trace ${t3} along the weathered margin line,`,
    `Until the dark admits both ${t1} and ${s1},`,
    `And morning clears the glass of ${t4}.`,
  ];

  const chosen = sampleUnique(rng, lineTemplates, lineCount);
  const lines = chosen.map((text, idx) => ({ n: startLine + idx, text }));
  return {
    lines,
    text: lines.map((l) => l.text).join('\n'),
    nextLine: startLine + lineCount,
  };
}

function generateSpeech(rng, speaker, facet, secFacet, turnIdx, state = null) {
  const [t1, t2, t3] = sampleUnique(rng, facet.terms, 3);
  const s1 = pick(rng, secFacet.terms);
  const inst = pick(rng, facet.instruments);
  const concept = pick(rng, facet.concepts);

  if (turnIdx % 2 === 0) {
    const prompts = [
      `Tell me then, when we speak of ${t1}, do we name what ${inst} can measure, or only the likeness left in memory?`,
      `Suppose a witness distinguishes ${t1} from ${t2} with great care—does that distinction belong to ${concept}, or merely to our words?`,
      `Consider ${t3} beside ${s1}: if both alter under observation, what remains constant enough to call knowledge?`,
      `Yet you granted earlier that ${concept} governs ${t1}; how can the same rule hold when evidence of ${t2} appears to contradict it?`,
    ];
    let idx = Math.floor(rng() * prompts.length);
    if (state && idx === state.lastPromptIdx) {
      idx = (idx + 1) % prompts.length;
    }
    if (state) state.lastPromptIdx = idx;
    return { speaker, text: prompts[idx] };
  }
  const replies = [
    `Neither altogether, for ${t1} cannot be grasped without ${t2}, yet the measure taken by ${inst} corrects our haste whenever ${concept} grows obscure.`,
    `It belongs to the relation itself. Examine ${t2} and ${t3} together, and you will see that attention to ${s1} clarifies the boundary rather than dissolving it.`,
    `Only the method of comparison remains constant: by testing ${t1} against ${t3}, we learn where ${concept} ceases to apply.`,
    `There is no contradiction once we separate appearance from proportion; accounts of ${t1} shift in scale, while ${t2} can still preserve the ratio.`,
  ];
  let idx = Math.floor(rng() * replies.length);
  if (state && idx === state.lastReplyIdx) {
    idx = (idx + 1) % replies.length;
  }
  if (state) state.lastReplyIdx = idx;
  return { speaker, text: replies[idx] };
}

function generateFootnoteParagraph(rng, facet, secFacet, bookYear) {
  const [t1, t2] = sampleUnique(rng, facet.terms, 2);
  const s1 = pick(rng, secFacet.terms);
  const place = pick(rng, facet.places);
  const refYear = bookYear != null && bookYear > 1500 ? bookYear - randInt(rng, 4, 35) : randInt(rng, 1740, 1920);
  const notes = [
    `Compare the earlier manuscript register preserved at ${place} (${refYear}), where entries on ${t1} appear under ${t2} without the later correction.`,
    `In the second impression, the passage on ${t1} was expanded to address ${s1}; the wording here follows the first fair copy.`,
    `The technical sense of ${t2} here reflects usage current around ${refYear} at ${place}, before standardized tables replaced local gauges.`,
    `Marginal annotation in the working copy links ${t1} directly to contemporary debates over ${s1} and ${t2}.`,
  ];
  return pick(rng, notes);
}

function computeEmRange(text, phrase) {
  const idx = text.indexOf(phrase);
  if (idx < 0) return null;
  return [[idx, idx + phrase.length]];
}

function generateChapter({ rng, workId, workSlug, chNum, kind, domain, facet, secDomain, secFacet, bookYear, dialoguePair }) {
  const textId = `t-${workSlug}-${chNum}`;
  const isPoetry = kind === 'poetry';
  const isDialogue = kind === 'philosophy' && dialoguePair !== null;

  const chNoun = pick(rng, domain.chapterNouns);
  const roman = romanNumeral(chNum);
  let title;
  let label;
  let short;
  if (isPoetry) {
    title = `Canto ${roman}: ${chNoun}`;
    label = `Canto ${roman}`;
    short = `canto ${chNum}`;
  } else if (kind === 'letters') {
    title = `Letter ${roman}: ${chNoun}`;
    label = `Letter ${roman}`;
    short = `letter ${chNum}`;
  } else if (kind === 'essays') {
    title = `${roman}. On ${chNoun}`;
    label = `Essay ${chNum}`;
    short = `essay ${chNum}`;
  } else {
    title = `Chapter ${chNum}: ${chNoun}`;
    label = `Chapter ${chNum}`;
    short = `ch. ${chNum}`;
  }

  const blocks = [];
  const footnotes = [];
  let blockN = 1;

  if (isPoetry) {
    const stanzaCount = randInt(rng, 4, 6);
    let lineN = 1;
    for (let s = 0; s < stanzaCount; s++) {
      const st = generateVerseStanza(rng, facet, secFacet, lineN);
      lineN = st.nextLine;
      blocks.push({
        id: `${textId}:${blockN}`,
        n: blockN,
        type: 'stanza',
        kind: 'verse',
        text: st.text,
        lines: st.lines,
      });
      blockN++;
    }
  } else if (isDialogue) {
    const turns = randInt(rng, 6, 10);
    const speechState = { lastPromptIdx: -1, lastReplyIdx: -1 };
    for (let t = 0; t < turns; t++) {
      const speaker = dialoguePair[t % dialoguePair.length];
      const sp = generateSpeech(rng, speaker, facet, secFacet, t, speechState);
      blocks.push({
        id: `${textId}:${blockN}`,
        n: blockN,
        type: 'speech',
        kind: 'p',
        speaker: sp.speaker,
        text: sp.text,
      });
      blockN++;
    }
  } else {
    // Optional opening subheading
    if (rng() < 0.45) {
      blocks.push({
        id: `${textId}:${blockN}`,
        n: blockN,
        type: 'para',
        kind: 'h',
        text: `${roman}. ${facet.label}`,
      });
      blockN++;
    }

    const paraCount = randInt(rng, 4, 7);
    const quotePos = rng() < 0.4 ? randInt(rng, 1, paraCount - 1) : -1;
    const versePos = (kind === 'essays' || kind === 'memoir' || kind === 'letters') && rng() < 0.25 ? paraCount - 1 : -1;
    const paraState = { lastTemplateIdx: -1 };

    for (let p = 0; p < paraCount; p++) {
      if (p === quotePos) {
        blocks.push({
          id: `${textId}:${blockN}`,
          n: blockN,
          type: 'para',
          kind: 'quote',
          text: generateBlockquote(rng, facet, secFacet),
        });
        blockN++;
      }

      const paraText = generateProseParagraph(rng, facet, secFacet, kind, paraState);
      const emTarget = pick(rng, facet.concepts);
      const em = rng() < 0.35 ? computeEmRange(paraText, emTarget) : null;
      blocks.push({
        id: `${textId}:${blockN}`,
        n: blockN,
        type: 'para',
        kind: 'p',
        text: paraText,
        ...(em ? { em } : {}),
      });
      blockN++;

      if (p === versePos) {
        const st = generateVerseStanza(rng, facet, secFacet, 1);
        blocks.push({
          id: `${textId}:${blockN}`,
          n: blockN,
          type: 'stanza',
          kind: 'verse',
          text: st.text,
          lines: st.lines,
        });
        blockN++;
      }
    }
  }

  // Add 1-2 footnotes on roughly 45% of chapters (and always on ch 1 of every 3rd book via rng)
  const paraBlocks = blocks.filter((b) => b.kind === 'p' || b.type === 'speech' || b.type === 'stanza');
  if (paraBlocks.length > 0 && (chNum === 1 || rng() < 0.45)) {
    const fnCount = rng() < 0.28 ? 2 : 1;
    const chosenBlocks = sampleUnique(rng, paraBlocks, fnCount);
    for (let fi = 0; fi < chosenBlocks.length; fi++) {
      const host = chosenBlocks[fi];
      const fnId = `${textId}:fn${fi + 1}`;
      const fnText = generateFootnoteParagraph(rng, facet, secFacet, bookYear);
      footnotes.push({
        id: fnId,
        mark: String(fi + 1),
        block: host.id,
        paragraphs: [fnText],
      });
      if (!host.fn) host.fn = [];
      host.fn.push(fnId);
    }
  }

  const form = isPoetry ? 'verse' : isDialogue ? 'dialogue' : 'prose';
  const words =
    blocks.reduce((sum, b) => sum + wordCount(b.text), 0) +
    footnotes.reduce((sum, f) => sum + wordCount(f.paragraphs), 0);

  return {
    filename: `${String(chNum).padStart(3, '0')}.json`,
    data: {
      id: textId,
      workId,
      n: chNum,
      title,
      short,
      label,
      form,
      words,
      blocks,
      footnotes,
    },
  };
}

function generateBookNote(rng, domain, facet) {
  if (rng() > 0.48) return '';
  const term = pick(rng, facet.terms);
  const concept = pick(rng, facet.concepts);
  const templates = [
    `Strong section on ${term} and ${concept}; worth returning to for cross-reference.`,
    `Clear working examples of ${concept}, especially in the early chapters.`,
    `Useful counterweight to standard accounts of ${domain.name.toLowerCase()}.`,
    `Dense terminology around ${term}, though the marginal examples carry the argument.`,
    `Keep beside the coastal notebooks; the observations on ${concept} hold up well.`,
  ];
  return pick(rng, templates);
}

function pickAnnotationQuote(rng, text) {
  const clean = String(text || '').trim();
  if (!clean) return { quote: '', start: 0, end: 0 };
  // Try picking a clean sentence or clause between 24 and 110 chars.
  const sentences = clean.split(/(?<=[.?!;])\s+/).filter((s) => s.length >= 20);
  let candidate = sentences.length ? pick(rng, sentences) : clean;
  if (candidate.length > 110) {
    const cut = candidate.lastIndexOf(' ', 105);
    candidate = candidate.slice(0, cut > 24 ? cut : 96).trim();
  }
  const start = clean.indexOf(candidate);
  if (start >= 0) {
    return { quote: candidate, start, end: start + candidate.length };
  }
  const fallback = clean.slice(0, Math.min(clean.length, 64));
  return { quote: fallback, start: 0, end: fallback.length };
}

function generateAnnotationNote(rng, kind, domain, facet) {
  if (kind === 'mark' || kind === 'highlight') return '';
  const term = pick(rng, facet.terms);
  const concept = pick(rng, facet.concepts);
  if (kind === 'objection') {
    return pick(rng, [
      `This overstates the uniformity of ${concept}; local records show far wider variance.`,
      `Check the date here—references to ${term} did not enter standard practice until decades later.`,
      `Assumes ideal conditions without accounting for instrument drift.`,
    ]);
  }
  if (kind === 'question') {
    return pick(rng, [
      `Does the later edition keep this definition of ${term}, or revise it in the appendix?`,
      `Where does this claim about ${concept} come from? Need to trace the primary ledger.`,
      `How far does this measurement hold outside the immediate region?`,
    ]);
  }
  if (kind === 'crossref') {
    return pick(rng, [
      `Echoes the same treatment of ${term} across the neighbouring shelf.`,
      `Direct parallel with the linked passage on ${concept}.`,
      `Compare terminology here with the linked chapter in ${domain.name.toLowerCase()}.`,
    ]);
  }
  return pick(rng, [
    `Key formulation of ${concept}; notice how the passage on ${term} anchors the paragraph.`,
    `Good concrete detail for the working index on ${domain.name.toLowerCase()}.`,
    `Worth comparing with field entries from the same period.`,
    `Clean statement of method—short, exact, and verifiable.`,
  ]);
}

// --- Concurrency pool ---

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const runners = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

// --- Main Generator API ---

export function defaultSyntheticCounts(booksCount) {
  if (booksCount <= 0) {
    return { notes: 0, manuscripts: 0, memories: 0 };
  }
  return {
    notes: Math.min(250, Math.max(6, Math.round(booksCount * 0.5))),
    manuscripts: Math.min(6, Math.max(2, Math.floor(Math.log2(booksCount + 1)))),
    memories: Math.min(60, Math.max(5, Math.round(booksCount * 0.2))),
  };
}

/**
 * Pure, in-memory deterministic archive planner (no filesystem I/O).
 * Produces the exact books, chapters, manuscripts, memories, and annotations
 * that generateSyntheticArchive writes to disk.
 * @param {object} [options]
 * @param {number} [options.books=25] - Number of synthetic books (>= 0)
 * @param {number} [options.seed=1] - Integer PRNG seed
 * @param {number|null} [options.chapters=null] - Exact chapters per book (null = varied 3..7)
 * @param {number|null} [options.notes=null] - Annotations count (null = scaled default)
 * @param {number|null} [options.manuscripts=null] - Manuscripts count (null = scaled default)
 * @param {number|null} [options.memories=null] - Human memory entries count (null = scaled default)
 */
export function planSyntheticArchive(options = {}) {
  const booksCount = options.books ?? 25;
  const seed = (options.seed ?? 1) | 0;
  const chaptersOverride = options.chapters ?? null;
  const defaults = defaultSyntheticCounts(booksCount);
  const notesCount = options.notes ?? defaults.notes;
  const manuscriptsCount = options.manuscripts ?? defaults.manuscripts;
  const memoriesCount = options.memories ?? defaults.memories;

  // 1. Plan all books sequentially so workIds and short titles are 100% unique and deterministic.
  const usedWorkIds = new Set();
  const usedShortTitles = new Set();
  const bookPlans = [];
  let totalChapters = 0;

  // Build a deterministic domain permutation from seed.
  const domainOrder = DOMAINS.slice();
  const orderRng = mulberry32(hashSeed(seed, 'domain-order'));
  for (let idx = domainOrder.length - 1; idx > 0; idx--) {
    const j = Math.floor(orderRng() * (idx + 1));
    [domainOrder[idx], domainOrder[j]] = [domainOrder[j], domainOrder[idx]];
  }

  for (let i = 0; i < booksCount; i++) {
    const rng = mulberry32(hashSeed(seed, 'book', i));
    // First 30 books cluster across 10 domains so small archives form rich TF-IDF bridges;
    // larger archives span all 20 domains. Purely a function of (seed, i).
    const poolSize = i < 30 ? Math.min(10, domainOrder.length) : domainOrder.length;
    const domainIdx = i < poolSize ? i : Math.floor(rng() * poolSize);
    const domain = domainOrder[domainIdx];
    const secOffset = 1 + Math.floor(rng() * Math.max(1, poolSize - 1));
    const secDomain = domainOrder[(domainIdx + secOffset) % poolSize];
    const facet = domain.facets[Math.floor(rng() * domain.facets.length)];
    const secFacet = secDomain.facets[Math.floor(rng() * secDomain.facets.length)];

    // Guarantee all core kinds appear in early indices, then vary freely.
    const kind = i < KINDS.length ? KINDS[i] : pick(rng, KINDS);
    const { year, yearLabel } = generatePublicationYear(rng, i);
    const { author, authorSort, ancientLang } = generateAuthor(rng, year);
    const { title, short, subtitle } = generateBookTitle(rng, domain, facet, secDomain, kind, usedShortTitles);

    // Unique deterministic workId
    const baseSlug = slugify(short, `work-${i + 1}`);
    let workSlug = baseSlug;
    let workId = `w-${workSlug}`;
    let dup = 2;
    while (usedWorkIds.has(workId)) {
      workSlug = `${baseSlug}-${dup++}`;
      workId = `w-${workSlug}`;
    }
    usedWorkIds.add(workId);

    // Language & translation
    let language = 'English';
    let originalLanguage = 'English';
    let translator = null;
    let translationYear = null;

    if (ancientLang) {
      originalLanguage = ancientLang;
      translator = pick(rng, TRANSLATORS);
      translationYear = randInt(rng, 1885, 2022);
    } else {
      const langRoll = rng();
      if (langRoll < 0.18) {
        originalLanguage = pick(rng, NON_ENGLISH_LANGS);
        translator = pick(rng, TRANSLATORS);
        translationYear = year != null ? Math.min(2025, Math.max(year + 1, randInt(rng, Math.min(2020, year + 2), 2025))) : randInt(rng, 1960, 2024);
      } else if (langRoll < 0.28) {
        language = pick(rng, NON_ENGLISH_LANGS.slice(0, 5));
        originalLanguage = language;
      }
    }

    const chapterCount = chaptersOverride != null
      ? chaptersOverride
      : kind === 'poetry'
        ? randInt(rng, 3, 5)
        : kind === 'novel'
          ? randInt(rng, 5, 7)
          : randInt(rng, 3, 6);

    const dialoguePair = kind === 'philosophy' && rng() < 0.45 ? pick(rng, DIALOGUE_PAIRS) : null;

    const chapters = [];
    let totalWords = 0;
    for (let c = 1; c <= chapterCount; c++) {
      const chRng = mulberry32(hashSeed(seed, 'chapter', i, c));
      const chFacet = c === 1 ? facet : domain.facets[(Math.floor(chRng() * domain.facets.length))];
      const ch = generateChapter({
        rng: chRng,
        workId,
        workSlug,
        chNum: c,
        kind,
        domain,
        facet: chFacet,
        secDomain,
        secFacet,
        bookYear: year,
        dialoguePair,
      });
      totalWords += ch.data.words;
      totalChapters += 1;
      chapters.push(ch);
    }

    const status = pick(rng, STATUSES);
    const progress = status === 'unread'
      ? 0
      : (status === 'finished' || status === 'rereading')
        ? 1
        : Math.round((0.12 + rng() * 0.78) * 100) / 100;
    const timesRead = status === 'finished' ? randInt(rng, 1, 2) : status === 'rereading' ? randInt(rng, 2, 4) : 0;
    const acquired = deterministicIsoDate(rng, 2014, 2026);
    const lastOpened = status === 'unread' ? null : shiftIsoDate(acquired, randInt(rng, 0, 180));

    const fmtObj = pick(rng, FORMATS);
    const h = fnv1a(workId);
    const pages = Math.max(48, Math.min(720, Math.round((totalWords / 250) * randInt(rng, 4, 14))));
    const heightMm = fmtObj.height + (h % 9) - 4;
    const spineMm = Math.max(8, Math.min(58, Math.round(pages * 0.055 + 4)));
    const spineColor = SPINE_PALETTE[h % SPINE_PALETTE.length];

    const subjects = sampleUnique(rng, domain.subjects, 2).concat([secDomain.subjects[0]]);
    const motifs = sampleUnique(rng, domain.motifs, Math.min(2, domain.motifs.length));
    const rights = year != null && year < 1928 ? 'public domain' : 'personal copy';

    const meta = {
      id: workId,
      title,
      short,
      ...(subtitle ? { subtitle } : {}),
      author,
      authorSort,
      year,
      yearLabel,
      translator,
      translationYear,
      language,
      originalLanguage,
      kind,
      subjects,
      motifs,
      acquired,
      lastOpened,
      status,
      progress,
      timesRead,
      note: generateBookNote(rng, domain, facet),
      edition: pick(rng, EDITIONS),
      pages,
      format: fmtObj.name,
      heightMm,
      spineMm,
      spineColor,
      rights,
      quotable: true,
      textIds: chapters.map((c) => c.data.id),
    };

    bookPlans.push({
      workId,
      domain,
      facet,
      meta,
      chapters,
    });
  }

  // 2. Plan manuscripts
  const usedMsIds = new Set();
  const manuscriptPlans = [];
  const msTitleStarts = [
    'The Barometric Ledger', 'Salt and Timber', 'Notes Toward a Coastal Atlas',
    'On Keeping a Cold Room', 'The Glassmaker Index', 'Winter in the Observatory',
    'Meridian and Silt', 'The Quarry Notebook', 'Letters to a Surveyor',
    'A Grammar of Soundings', 'The Palimpsest Room', 'Northern Bearings',
  ];

  for (let i = 0; i < manuscriptsCount; i++) {
    const rng = mulberry32(hashSeed(seed, 'manuscript', i));
    const domain = DOMAINS[i % DOMAINS.length];
    const secDomain = DOMAINS[(i + 5) % DOMAINS.length];
    const facet = domain.facets[i % domain.facets.length];
    const secFacet = secDomain.facets[i % secDomain.facets.length];

    const baseTitle = i < msTitleStarts.length
      ? msTitleStarts[i]
      : `The ${pick(rng, domain.titleQualifiers)} ${pick(rng, domain.titleNouns)}`;
    const baseSlug = slugify(baseTitle, `draft-${i + 1}`);
    let msId = `ms-${baseSlug}`;
    let dup = 2;
    while (usedMsIds.has(msId)) {
      msId = `ms-${baseSlug}-${dup++}`;
    }
    usedMsIds.add(msId);

    const kind = i % 3 === 2 ? 'essays' : 'novel';
    const started = deterministicIsoDate(rng, 2021, 2025);
    const chCount = randInt(rng, 3, 5);
    const msChapters = [];
    const chFiles = [];
    let msWords = 0;

    for (let c = 1; c <= chCount; c++) {
      const chTitle = pick(rng, domain.chapterNouns);
      const nn = String(c).padStart(2, '0');
      const file = `${nn}-${slugify(chTitle, `chapter-${c}`)}.md`;
      const paras = [];
      const pCount = randInt(rng, 3, 5);
      const msParaState = { lastTemplateIdx: -1 };
      for (let p = 0; p < pCount; p++) {
        paras.push(generateProseParagraph(rng, facet, secFacet, kind, msParaState));
      }
      const rawMarkdown = paras.join('\n\n') + '\n';
      const wCount = wordCount(rawMarkdown);
      msWords += wCount;
      const lastEdited = shiftIsoDate(started, c * randInt(rng, 10, 35));
      const chStatus = c === 1 ? 'revised' : c === chCount ? 'drafting' : 'drafted';

      msChapters.push({
        id: `${msId}/${nn}`,
        manuscriptId: msId,
        n: c,
        title: chTitle,
        file,
        part: 1,
        words: wCount,
        status: chStatus,
        lastEdited,
        summary: `Working draft on ${facet.label.toLowerCase()} and ${pick(rng, facet.concepts)}.`,
        motifs: domain.motifs.slice(0, 2),
      });
      chFiles.push({ file, content: rawMarkdown });
    }

    const characters = kind === 'novel'
      ? Array.from({ length: randInt(rng, 2, 3) }, (_, ci) => {
          const name = `${pick(rng, GIVEN_NAMES)} ${pick(rng, SURNAMES)}`;
          const role = pick(rng, ['surveyor', 'archivist', 'glassmaker', 'harbour pilot', 'conservator', 'botanist']);
          return {
            id: `c-${msId.replace(/^ms-/, '')}-${ci + 1}`,
            name,
            role,
            note: `Works near ${pick(rng, facet.places)} keeping records of ${pick(rng, facet.concepts)}.`,
          };
        })
      : [];

    const meta = {
      id: msId,
      title: baseTitle,
      subtitle: kind === 'essays' ? `Essays on ${domain.name}` : '',
      kind,
      status: 'drafting',
      started,
      words: msWords,
      targetWords: kind === 'novel' ? 80000 : 30000,
      premise: `A working ${kind === 'novel' ? 'novel' : 'collection'} exploring ${facet.label.toLowerCase()} and ${secFacet.label.toLowerCase()}.`,
      synopsis: [
        generateProseParagraph(rng, facet, secFacet, kind),
      ],
      parts: [{ n: 1, title: 'Part One', span: `1–${chCount}`, status: 'drafting' }],
      characters,
      motifs: domain.motifs.slice(0, 2),
      chapters: msChapters,
    };

    manuscriptPlans.push({ msId, meta, chFiles });
  }

  // 3. Plan human memories (memory/yours/<yyyy-mm-dd>-<slug>.md)
  const usedMemFiles = new Set();
  const usedMemIds = new Set();
  const memoryPlans = [];
  const memKinds = ['journal', 'field-note', 'reading-note', 'notebook', 'letter'];

  for (let i = 0; i < memoriesCount; i++) {
    const rng = mulberry32(hashSeed(seed, 'memory', i));
    const book = bookPlans.length > 0 ? bookPlans[i % bookPlans.length] : null;
    const domain = book ? book.domain : DOMAINS[i % DOMAINS.length];
    const facet = book ? book.facet : domain.facets[i % domain.facets.length];
    const secDomain = DOMAINS[(DOMAINS.indexOf(domain) + 3) % DOMAINS.length];
    const secFacet = secDomain.facets[i % secDomain.facets.length];

    const date = deterministicIsoDate(rng, 2018, 2026);
    const place = pick(rng, PLACES);
    const memKind = pick(rng, memKinds);
    const title = pick(rng, [
      `Notes from ${place} on ${facet.label}`,
      `Morning observations on ${pick(rng, facet.terms)}`,
      `After reading ${book ? book.meta.short : domain.name}`,
      `Field entry: ${pick(rng, domain.chapterNouns)}`,
      `Margin check on ${pick(rng, facet.concepts)}`,
    ]);

    const slug = slugify(title, `entry-${i + 1}`);
    let filename = `${date}-${slug}.md`;
    let dup = 2;
    while (usedMemFiles.has(filename)) {
      filename = `${date}-${slug}-${dup++}.md`;
    }
    usedMemFiles.add(filename);

    let id = `h-${date}`;
    if (usedMemIds.has(id)) {
      id = `h-${date}-${slug}`;
      let idDup = 2;
      while (usedMemIds.has(id)) {
        id = `h-${date}-${slug}-${idDup++}`;
      }
    }
    usedMemIds.add(id);

    const links = [];
    if (book) {
      links.push(book.workId);
      if (book.chapters.length > 0) {
        links.push(book.chapters[0].data.id);
      }
    }
    if (manuscriptPlans.length > 0 && rng() < 0.35) {
      const ms = manuscriptPlans[i % manuscriptPlans.length];
      if (ms.meta.chapters.length > 0) links.push(ms.meta.chapters[0].id);
    }

    const memParaState = { lastTemplateIdx: -1 };
    const bodyParas = [
      generateProseParagraph(rng, facet, secFacet, 'memoir', memParaState),
      generateProseParagraph(rng, facet, secFacet, 'essays', memParaState),
    ];
    const fmLines = [
      '---',
      `id: ${yamlScalar(id)}`,
      `date: ${date}`,
      `title: ${yamlScalar(title)}`,
      `kind: ${yamlScalar(memKind)}`,
      `place: ${yamlScalar(place)}`,
      `motifs: [${domain.motifs.slice(0, 2).join(', ')}]`,
      `links: [${links.join(', ')}]`,
      '---',
      '',
    ];
    const content = fmLines.join('\n') + '\n' + bodyParas.join('\n\n') + '\n';

    memoryPlans.push({ id, filename, content });
  }

  // 4. Plan annotations (notes/<work-id>.jsonl)
  const notesByWork = new Map();
  const usedAnnotationIds = new Set();
  let actualNotesCount = 0;
  const annKinds = ['note', 'note', 'highlight', 'mark', 'crossref', 'objection', 'question'];

  if (bookPlans.length > 0 && notesCount > 0) {
    const padWidth = notesCount >= 1000 ? 4 : 3;
    let nextAnnSeq = 1;
    for (let i = 0; i < notesCount; i++) {
      const rng = mulberry32(hashSeed(seed, 'note', i));
      const book = bookPlans[i % bookPlans.length];
      const ch = book.chapters[Math.floor(rng() * book.chapters.length)];
      const textData = ch.data;

      // Occasionally annotate a footnote if available
      const useFootnote = textData.footnotes.length > 0 && rng() < 0.15;
      let target;
      let targetType;
      let targetText;

      if (useFootnote) {
        const fn = pick(rng, textData.footnotes);
        target = fn.id;
        targetType = 'footnote';
        targetText = fn.paragraphs.join('\n\n');
      } else {
        const candidates = textData.blocks.filter((b) => b.text && b.text.length >= 24 && b.kind !== 'h');
        const block = candidates.length ? pick(rng, candidates) : textData.blocks[0];
        if (!block) continue;
        target = block.id;
        targetType = 'block';
        targetText = block.lines ? block.lines.map((l) => l.text).join('\n') : block.text;
      }

      const { quote, start, end } = pickAnnotationQuote(rng, targetText);
      const kind = pick(rng, annKinds);
      const date = shiftIsoDate(book.meta.acquired, randInt(rng, 1, 240));
      const links = [];
      if (kind === 'crossref' || rng() < 0.2) {
        if (bookPlans.length > 1) {
          const otherBook = bookPlans[(i + 1 + Math.floor(rng() * (bookPlans.length - 1))) % bookPlans.length];
          if (otherBook.chapters.length > 0) {
            links.push(otherBook.chapters[0].data.id);
          }
        }
        if (memoryPlans.length > 0 && rng() < 0.4) {
          links.push(memoryPlans[i % memoryPlans.length].id);
        }
      }

      let annId = `a-${String(nextAnnSeq++).padStart(padWidth, '0')}`;
      while (usedAnnotationIds.has(annId)) {
        annId = `a-${String(nextAnnSeq++).padStart(padWidth, '0')}`;
      }
      usedAnnotationIds.add(annId);

      const annotation = {
        id: annId,
        date,
        kind,
        workId: book.workId,
        textId: textData.id,
        target,
        targetType,
        quote,
        start,
        end,
        note: generateAnnotationNote(rng, kind, book.domain, book.facet),
        motifs: book.meta.motifs.slice(0, 2),
        links,
      };

      if (!notesByWork.has(book.workId)) notesByWork.set(book.workId, []);
      notesByWork.get(book.workId).push(annotation);
      actualNotesCount++;
    }
  }

  return {
    seed,
    bookPlans,
    manuscriptPlans,
    memoryPlans,
    notesByWork,
    counts: {
      works: bookPlans.length,
      texts: totalChapters,
      annotations: actualNotesCount,
      manuscripts: manuscriptPlans.length,
      memory: memoryPlans.length,
    },
  };
}

/**
 * Deterministically generate a realistic archive on disk.
 * @param {object} options
 * @param {string} options.archiveDir
 * @param {number} options.books - Number of synthetic books (>= 0)
 * @param {number} [options.seed=1] - Integer PRNG seed
 * @param {number|null} [options.chapters=null] - Exact chapters per book (null = varied 3..7)
 * @param {number|null} [options.notes=null] - Annotations count (null = scaled default)
 * @param {number|null} [options.manuscripts=null] - Manuscripts count (null = scaled default)
 * @param {number|null} [options.memories=null] - Human memory entries count (null = scaled default)
 * @param {number} [options.concurrency=24] - Concurrent disk write workers
 */
export async function generateSyntheticArchive(options) {
  const t0 = performance.now();
  const archiveDir = path.resolve(options.archiveDir);
  const concurrency = options.concurrency ?? 24;
  const force = Boolean(options.force);

  await validateArchivePath(archiveDir);
  let trashDir = null;
  const existing = await inspectExistingArchive(archiveDir);
  if (existing.hasContent) {
    if (!force) {
      throw new Error(
        `Archive already has ${existing.summary}; pass --force to move existing items to .trash and re-seed.`
      );
    }
    const moved = await moveExistingCollectionsToTrash(archiveDir);
    trashDir = moved.trashDir;
  }

  await ensureArchiveLayout(archiveDir);

  const plan = planSyntheticArchive({
    books: options.books,
    seed: options.seed,
    chapters: options.chapters,
    notes: options.notes,
    manuscripts: options.manuscripts,
    memories: options.memories,
  });

  // 5. Write everything atomically with bounded concurrency (never unlinking user files)
  let totalChaptersWritten = 0;

  await runPool(plan.bookPlans, concurrency, async (bookPlan) => {
    const bookDir = safeResolve(archiveDir, 'books', bookPlan.workId);
    const textDir = safeResolve(bookDir, 'text');
    await ensureDir(textDir);

    for (const ch of bookPlan.chapters) {
      await atomicWriteJson(safeResolve(textDir, ch.filename), ch.data);
      totalChaptersWritten++;
    }
    await atomicWriteJson(safeResolve(bookDir, 'meta.json'), bookPlan.meta);
  });

  const noteEntries = Array.from(plan.notesByWork.entries());
  await runPool(noteEntries, concurrency, async ([workId, rows]) => {
    const notesPath = safeResolve(archiveDir, 'notes', `${workId}.jsonl`);
    const payload = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
    await atomicWriteFile(notesPath, payload, 'utf8');
  });

  const msBaseMs = Date.UTC(2025, 0, 1);
  const msCount = plan.manuscriptPlans.length;
  const indexedMsPlans = plan.manuscriptPlans.map((msPlan, msIdx) => ({ msPlan, msIdx }));
  await runPool(indexedMsPlans, concurrency, async ({ msPlan, msIdx }) => {
    const msDir = safeResolve(archiveDir, 'manuscripts', msPlan.msId);
    await ensureDir(msDir);
    const dirBaseMs = msBaseMs + (msCount - 1 - msIdx) * 86400_000;
    let latestMs = dirBaseMs;
    for (let idx = 0; idx < msPlan.chFiles.length; idx++) {
      const cf = msPlan.chFiles[idx];
      const chPath = safeResolve(msDir, cf.file);
      await atomicWriteFile(chPath, cf.content, 'utf8');
      const tMs = dirBaseMs + (idx + 1) * 1000;
      latestMs = tMs;
      const tSec = tMs / 1000;
      await fs.utimes(chPath, tSec, tSec);
    }
    const metaPath = safeResolve(msDir, 'manuscript.json');
    await atomicWriteJson(metaPath, msPlan.meta);
    const metaSec = latestMs / 1000;
    await fs.utimes(metaPath, metaSec, metaSec);
  });

  await runPool(plan.memoryPlans, concurrency, async (memPlan) => {
    const memPath = safeResolve(archiveDir, 'memory', 'yours', memPlan.filename);
    await atomicWriteFile(memPath, memPlan.content, 'utf8');
  });

  const elapsedMs = Math.round(performance.now() - t0);
  return {
    archive: archiveDir,
    seed: plan.seed,
    trashDir,
    counts: {
      works: plan.bookPlans.length,
      texts: totalChaptersWritten,
      annotations: plan.counts.annotations,
      manuscripts: plan.manuscriptPlans.length,
      memory: plan.memoryPlans.length,
    },
    elapsedMs,
  };
}
