/* Alexandria shell — named whole-image looks, agent improviser, and safety validator
   for the five standalone graphs (celestial, cloisonne, murmuration, pixelfield, planet).
   Every look and improvisation uses verified graph-native verbs and parameter bounds,
   applies as one graph.direct batch, and reverses cleanly in a single stepBack. */
(function () {
  'use strict';
  const AX = window.AX = window.AX || {};

  const normAgent = (a) => {
    const s = String(a || '').toLowerCase().trim();
    if (s === 'claude' || s === 'claude-code') return 'claude';
    if (s === 'codex') return 'codex';
    if (s === 'antigravity' || s === 'ag') return 'antigravity';
    return 'claude';
  };
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // Each standalone graph's preferred agent string in its own directive list.
  const AGENT_KEY = {
    celestial:   { claude: 'claude',      codex: 'codex', antigravity: 'antigravity' },
    cloisonne:   { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
    murmuration: { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
    pixelfield:  { claude: 'claude',      codex: 'codex', antigravity: 'antigravity' },
    planet:      { claude: 'claude-code', codex: 'codex', antigravity: 'antigravity' },
  };
  const agentKey = (gid, agent) => {
    const a = normAgent(agent);
    return (AGENT_KEY[gid] && AGENT_KEY[gid][a]) || a;
  };

  // Three recognisable agent manners across every graph.
  const MANNERS = {
    claude: {
      id: 'claude',
      name: 'Claude Code',
      summary: 'Quiet, bookish, unhurried: warm paper, vellum, dusk, mist and amber light; restrained emphasis on literary echoes and close ties; preserves her years.',
      keywords: ['warm', 'vellum', 'dusk', 'mist', 'amber', 'quiet', 'soft', 'evening', 'folio', 'alpenglow', 'haar', 'verdigris', 'shafts'],
    },
    codex: {
      id: 'codex',
      name: 'Codex',
      summary: 'Measured, exact, tabular: high-clarity daylight, cyanotype, frost, clerestory, blueprint and vellum plates; graticules, line screens and ranked orders.',
      keywords: ['day', 'clear', 'cyanotype', 'frost', 'clerestory', 'blueprint', 'grisaille', 'rank', 'ranked', 'order', 'measure', 'measured', 'survey', 'line', 'graticule', 'chart', 'tabular'],
    },
    antigravity: {
      id: 'antigravity',
      name: 'Antigravity',
      summary: 'Bold, nocturnal, exploratory: aurora, kiln, boreal planisphere, amber isobars, portolan and copperplate plates; dome and stereographic shifts; long-range cross-motif ties.',
      keywords: ['night', 'dark', 'aurora', 'boreal', 'kiln', 'isobars', 'portolan', 'copperplate', 'flare', 'dome', 'violet', 'squall', 'sheet', 'nocturne', 'phosphor', 'orrery', 'stereographic'],
    },
  };

  // Real corpus motifs verified in design/shared/corpus.all.js & makeGraph (5000 nodes).
  const MOTIFS = {
    literary: ['Whiteness', 'Salt', 'Mothers', 'Fog and white-out', 'The art of memory', 'Lighthouses', 'Snow and ice'],
    measured: ['Whiteness', 'The blank on the map', 'Archive, ledger, log', 'Salt', 'Datum', 'Surveying', 'Existence doubtful'],
    bold:     ['Whiteness', 'Salt', 'Snow and ice', 'Lighthouses', 'The blank on the map', 'Existence doubtful', 'Tides'],
    smallest: ['Signal', 'Snow and ice', 'Circle and horizon', 'Ruin and dust'],
  };

  // Verified pairs with >= 5 real cross-cluster relations in makeGraph (safe for murmuration stream).
  const REAL_PAIRS = [
    ['Whiteness', 'Mothers'],
    ['Whiteness', 'Fog and white-out'],
    ['Whiteness', 'Snow and ice'],
    ['Whiteness', 'The blank on the map'],
    ['Whiteness', 'Salt'],
    ['Lighthouses', 'Signal'],
    ['Salt', 'The art of memory'],
    ['Existence doubtful', 'Archive, ledger, log'],
    ['The blank on the map', 'Surveying'],
    ['Datum', 'Fathers'],
  ];

  // Helper to build a directive object with the graph's verified agent string.
  const dir = (gid, agent, verb, target, params, reason) => ({
    agent: agentKey(gid, agent),
    verb,
    target: target === undefined ? null : target,
    params: params || {},
    reason: reason || '',
  });

  // ============================================================================
  // 30 named whole-image looks (6 per standalone graph: 2 per agent).
  // Every name is 2–3 crisp words; every directive matches each graph's verified
  // verb table and NOTES.md JSON, applies with ok:true, and reverses in 1 stepBack.
  // ============================================================================
  const CATALOG = {
    celestial: [
      {
        id: 'celestial-cellarius-vellum',
        agent: 'claude',
        name: 'Cellarius vellum',
        reason: 'Warm laid vellum folio with copperplate bevel, vermilion rim, and gentle echo emphasis.',
        keywords: ['vellum', 'cellarius', 'folio', 'paper', 'day', 'chart', 'warm', 'quiet', 'echoes', 'book'],
        list: [
          dir('celestial', 'claude', 'frame', null, { power: 'far', over: 1.2 }, 'Whole plate as a hand-rubricated vellum folio.'),
          dir('celestial', 'claude', 'ink', null, { condition: 'chart', tint: 'vellum', plate: 'folio', depth: 0.72 }, 'Warm laid vellum paper, copperplate bevel, and vermilion-gilt rim.'),
          dir('celestial', 'claude', 'weight', null, { kind: 'echoes', emphasis: 1.45 }, 'Gave echoes a gentle ink emphasis across the folio.'),
        ],
      },
      {
        id: 'celestial-candlelit-dusk',
        agent: 'claude',
        name: 'Candlelit dusk',
        reason: 'Warm amber-sepia night sky keeping her years untouched on the ecliptic.',
        keywords: ['candlelit', 'candle', 'dusk', 'sepia', 'amber', 'night', 'warm', 'quiet', 'evening'],
        list: [
          dir('celestial', 'claude', 'frame', null, { power: 'far', over: 1.4 }, 'Whole plate in candlelit dusk.'),
          dir('celestial', 'claude', 'ink', null, { condition: 'night', tint: 'sepia' }, 'Kept her years on the ecliptic; warmed the plate to amber-vellum night.'),
          dir('celestial', 'claude', 'light', null, { exposure: 1.22, bloom: 0.66 }, 'Lifted candlelit warmth across the plate.'),
          dir('celestial', 'claude', 'weight', null, { kind: 'recalls', emphasis: 1.4 }, 'Lifted memory recalls gently in the dusk.'),
        ],
      },
      {
        id: 'celestial-cyanotype-plate',
        agent: 'codex',
        name: 'Cyanotype plate',
        reason: 'Engraved cyanotype chart plate with citations weighted for exact reading.',
        keywords: ['cyanotype', 'plate', 'chart', 'day', 'blue', 'blueprint', 'survey', 'clear', 'measure'],
        list: [
          dir('celestial', 'codex', 'frame', null, { power: 'far', over: 1.0 }, 'Full plate set for measurement.'),
          dir('celestial', 'codex', 'ink', null, { condition: 'chart', tint: 'cyanotype', depth: 0.48 }, 'Engraved Prussian cyanotype chart on cool paper.'),
          dir('celestial', 'codex', 'weight', null, { kind: 'cites', emphasis: 1.75 }, 'Weighted citations across the plate.'),
        ],
      },
      {
        id: 'celestial-ranked-zodiac',
        agent: 'codex',
        name: 'Ranked zodiac',
        reason: 'Cyanotype chart reordered by star count with the four smallest constellations folded.',
        keywords: ['ranked', 'rank', 'zodiac', 'order', 'size', 'tabular', 'fold', 'chart', 'cyanotype'],
        list: [
          dir('celestial', 'codex', 'frame', null, { power: 'far', over: 1.0 }, 'Whole plate framed for reordering.'),
          dir('celestial', 'codex', 'ink', null, { condition: 'chart', tint: 'cyanotype' }, 'Chart condition for ranked comparison.'),
          dir('celestial', 'codex', 'order', null, { by: 'size', over: 2.2 }, 'Ordered the zodiac by star count, largest first.'),
          dir('celestial', 'codex', 'fold', { motifs: MOTIFS.smallest }, { to: 0.14 }, 'Folded the four smallest constellations to a trace.'),
        ],
      },
      {
        id: 'celestial-boreal-planisphere',
        agent: 'antigravity',
        name: 'Boreal planisphere',
        reason: 'Obsidian-teal twilight astrolabe with boreal aurora veil and stereographic curvature.',
        keywords: ['boreal', 'planisphere', 'aurora', 'astrolabe', 'stereographic', 'twilight', 'night', 'teal'],
        list: [
          dir('celestial', 'antigravity', 'frame', null, { power: 'far', over: 1.4 }, 'Whole plate as a nautical twilight planisphere.'),
          dir('celestial', 'antigravity', 'ink', null, { condition: 'night', tint: 'boreal', plate: 'astrolabe', weather: 'aurora', depth: 0.85, projection: 'stereographic' }, 'Obsidian-teal astronomical dusk, boreal airglow, oxidized silver rim, and stereographic lens curvature.'),
          dir('celestial', 'antigravity', 'light', null, { exposure: 1.16, bloom: 0.70 }, 'Crisp twilight starlight and soft optical bloom.'),
        ],
      },
      {
        id: 'celestial-violet-dome',
        agent: 'antigravity',
        name: 'Violet dome',
        reason: 'Amethyst night sky viewed from under the Leith dome with Whiteness and Salt risen.',
        keywords: ['violet', 'dome', 'amethyst', 'horizon', 'leith', 'night', 'dark', 'purple'],
        list: [
          dir('celestial', 'antigravity', 'ink', null, { condition: 'night', tint: 'violet' }, 'Deep amethyst-indigo night.'),
          dir('celestial', 'antigravity', 'light', null, { exposure: 1.14, bloom: 0.74 }, 'Crisp jewel contrast under the dome.'),
          dir('celestial', 'antigravity', 'promote', { motif: 'Whiteness' }, { with: ['Salt'], others: 0.36 }, 'Whiteness and Salt lifted together above the horizon.'),
          dir('celestial', 'antigravity', 'horizon', { motif: 'Whiteness' }, {}, 'Stood under the dome over Leith with Whiteness risen.'),
        ],
      },
    ],

    cloisonne: [
      {
        id: 'cloisonne-cathedral-shafts',
        agent: 'claude',
        name: 'Cathedral shafts',
        reason: 'Diagonal afternoon cathedral sun-shafts raking across the full leaded window.',
        keywords: ['cathedral', 'shafts', 'sun', 'afternoon', 'warm', 'amber', 'evening', 'gold'],
        list: [
          dir('cloisonne', 'claude', 'light', { all: true }, { hour: 17.4, weather: 'shafts' }, 'Diagonal cathedral afternoon sun-shafts across the full window.'),
        ],
      },
      {
        id: 'cloisonne-dawn-mist',
        agent: 'claude',
        name: 'Dawn mist',
        reason: 'Soft rose dawn mist behind muted glass so Whiteness rests calmly in view.',
        keywords: ['dawn', 'mist', 'rose', 'morning', 'quiet', 'soft', 'calm', 'muted'],
        list: [
          dir('cloisonne', 'claude', 'refire', { all: true }, { palette: 'quiet', except: { motif: 'Whiteness' } }, 'Mutes surrounding blooms softly while keeping Whiteness in full colour.'),
          dir('cloisonne', 'claude', 'light', { motif: 'Whiteness' }, { hour: 7.4, weather: 'mist', dim: 0.35 }, 'Soft rose dawn mist behind the glass.'),
        ],
      },
      {
        id: 'cloisonne-sunlit-clerestory',
        agent: 'codex',
        name: 'Sunlit clerestory',
        reason: 'Frosted spun crown-glass quarries in crisp noon daylight with silhouetted wrought-lead armature.',
        keywords: ['clerestory', 'sunlit', 'crown', 'day', 'daylight', 'noon', 'bright', 'clear', 'chart'],
        list: [
          dir('cloisonne', 'codex', 'light', { all: true }, { hour: 12.2, weather: 'clerestory' }, 'Sets the window in sunlit clerestory daylight: frosted spun crown-glass quarries, silhouetted wrought-lead armature, and prismatic bevel caustics.'),
        ],
      },
      {
        id: 'cloisonne-north-grisaille',
        agent: 'codex',
        name: 'North grisaille',
        reason: 'Unrelated blooms silvered into architectural grisaille under diffused north overcast light.',
        keywords: ['grisaille', 'north', 'overcast', 'silver', 'quiet', 'calm', 'measured', 'day'],
        list: [
          dir('cloisonne', 'codex', 'refire', { all: true }, { palette: 'grisaille', except: { motifs: ['Whiteness', 'Salt', 'The blank on the map'] } }, 'Silvers unrelated blooms into architectural grisaille while keeping Whiteness, Salt and The blank on the map in full glass.'),
          dir('cloisonne', 'codex', 'light', { all: true }, { hour: 11.2, weather: 'overcast' }, 'Calm, diffused north overcast skylight.'),
        ],
      },
      {
        id: 'cloisonne-annealing-kiln',
        agent: 'antigravity',
        name: 'Annealing kiln',
        reason: 'Molten pooled glaze, thermal crazing, and forged glowing cloisons over a dark basalt hearth.',
        keywords: ['kiln', 'annealing', 'hearth', 'molten', 'fire', 'amber', 'forged', 'night', 'dark'],
        list: [
          dir('cloisonne', 'antigravity', 'light', { all: true }, { hour: 21.4, weather: 'kiln' }, 'Draws the window from the annealing kiln: molten pooled glaze, thermal crazing, and forged glowing cloisons over a dark basalt hearth.'),
        ],
      },
      {
        id: 'cloisonne-night-lantern',
        agent: 'antigravity',
        name: 'Night lantern',
        reason: 'Twilight plating over distant blooms with a warm room-lamp lantern behind the core motifs.',
        keywords: ['night', 'lantern', 'lamp', 'nightlamp', 'twilight', 'dark', 'nocturne', 'fold'],
        list: [
          dir('cloisonne', 'antigravity', 'fold', { motifs: ['Whiteness', 'Salt', 'Lighthouses', 'Fog and white-out', 'Mothers'] }, { rest: true }, 'Plates distant blooms into twilight hush without removing a single pane.'),
          dir('cloisonne', 'antigravity', 'light', { motif: 'Whiteness' }, { hour: 23.0, weather: 'nightlamp', dim: 0.66 }, 'Night window lit by room lamp and a single lantern behind Whiteness.'),
        ],
      },
    ],

    murmuration: [
      {
        id: 'murmuration-silver-sea-haar',
        agent: 'claude',
        name: 'Silver sea-haar',
        reason: 'Pale Scottish coastal mist rolling up the Forth with glassy pewter water and hushed drift.',
        keywords: ['haar', 'silver', 'mist', 'fog', 'sea', 'quiet', 'pale', 'day', 'calm', 'slow'],
        list: [
          dir('murmuration', 'claude', 'light', null, { sun: -1.15, mood: 'haar', with: true }, 'Pale silver sea-haar rolling up the Forth.'),
          dir('murmuration', 'claude', 'weather', null, { cloud: 0.22, haze: 0.92, wind: 0.06, mist: 0.90, with: true }, 'Still pewter water and drifting coastal mist.'),
          dir('murmuration', 'claude', 'tempo', null, { rate: 0.58, with: true }, 'Hushed, unhurried drift.'),
          dir('murmuration', 'claude', 'frame', 'all', { over: 1.6 }, 'The whole firth in silver mist.'),
        ],
      },
      {
        id: 'murmuration-velvet-afterglow',
        agent: 'claude',
        name: 'Velvet afterglow',
        reason: 'Rose-ember sunset behind Fife with Whiteness brought forward and lightly gilded.',
        keywords: ['afterglow', 'velvet', 'dusk', 'sunset', 'warm', 'amber', 'evening', 'ember', 'gild'],
        list: [
          dir('murmuration', 'claude', 'light', null, { sun: -3.2, mood: 'afterglow', with: true }, 'Velvet plum-indigo dusk and rose-ember horizon.'),
          dir('murmuration', 'claude', 'weather', null, { cloud: 0.54, haze: 0.42, wind: 0.14, with: true }, 'Low backlit stratus over a calm firth.'),
          dir('murmuration', 'claude', 'tempo', null, { rate: 0.72, with: true }, 'Unhurried evening pace.'),
          dir('murmuration', 'claude', 'promote', { flock: 'Whiteness' }, { scale: 1.32, with: true }, 'Whiteness brought gently forward.'),
          dir('murmuration', 'claude', 'gild', { flock: 'Whiteness' }, { amount: 0.62, with: true }, 'Warm catchlight along its turning wings.'),
          dir('murmuration', 'claude', 'frame', 'all', { over: 1.6 }, 'The whole sky in late afterglow.'),
        ],
      },
      {
        id: 'murmuration-alpine-frost',
        agent: 'codex',
        name: 'Alpine frost',
        reason: 'Crystalline silver-cobalt winter air, zero haze, and glass-still mirror water.',
        keywords: ['frost', 'alpine', 'winter', 'clear', 'day', 'crisp', 'still', 'chart', 'cold'],
        list: [
          dir('murmuration', 'codex', 'light', null, { sun: -1.7, mood: 'frost', with: true }, 'Crystalline alpine frost twilight for sharp contrast.'),
          dir('murmuration', 'codex', 'weather', null, { cloud: 0.06, haze: 0.04, wind: 0.05, with: true }, 'Clear winter air and glass-still mirror water.'),
          dir('murmuration', 'codex', 'tempo', null, { rate: 0.9, with: true }, 'Steady, even tempo.'),
          dir('murmuration', 'codex', 'frame', 'all', { over: 1.4 }, 'Full estuary framed evenly.'),
        ],
      },
      {
        id: 'murmuration-measured-rank',
        agent: 'codex',
        name: 'Measured rank',
        reason: 'Frost-clear sky ordered west to east by flock size from smallest to largest.',
        keywords: ['rank', 'ranked', 'measured', 'order', 'size', 'tabular', 'frost', 'sort'],
        list: [
          dir('murmuration', 'codex', 'light', null, { sun: -1.7, mood: 'frost', with: true }, 'Frost-clear light for a clean measure.'),
          dir('murmuration', 'codex', 'weather', null, { cloud: 0.08, haze: 0.04, wind: 0.05, with: true }, 'Still firth and sharp shore.'),
          dir('murmuration', 'codex', 'order', 'all', { by: 'size', with: true }, 'Ordered west to east by number of birds.'),
          dir('murmuration', 'codex', 'frame', 'all', { over: 1.6 }, 'The full ordered sky in one frame.'),
        ],
      },
      {
        id: 'murmuration-firth-borealis',
        agent: 'antigravity',
        name: 'Firth borealis',
        reason: 'Winter solstice northern lights over Fife with brisk wheeling and real long-range streams.',
        keywords: ['borealis', 'aurora', 'northern', 'lights', 'firth', 'night', 'solstice', 'emerald', 'boreal'],
        list: [
          dir('murmuration', 'antigravity', 'light', null, { sun: -7.6, mood: 'aurora', with: true }, 'Winter solstice northern lights over Fife.'),
          dir('murmuration', 'antigravity', 'weather', null, { cloud: 0.14, haze: 0.08, wind: 0.62, aurora: 1.0, with: true }, 'Clear northern sky and wind-rippled emerald water.'),
          dir('murmuration', 'antigravity', 'tempo', null, { rate: 1.38, with: true }, 'Brisk wheeling under the curtains.'),
          dir('murmuration', 'antigravity', 'stream', { from: 'Whiteness', to: 'Mothers' }, { with: true }, 'Long-range real ties luminous against the aurora.'),
          dir('murmuration', 'antigravity', 'stream', { from: 'Whiteness', to: 'Fog and white-out' }, { with: true }, 'Distant archival crossings lit against the aurora.'),
          dir('murmuration', 'antigravity', 'frame', 'all', { over: 1.6 }, 'Wide under the northern lights.'),
        ],
      },
      {
        id: 'murmuration-blue-hour-squall',
        agent: 'antigravity',
        name: 'Blue-hour squall',
        reason: 'Cobalt-violet storm break, parted clouds, wind off the firth, and gilded Whiteness–Salt ties.',
        keywords: ['squall', 'blue', 'storm', 'wind', 'night', 'nocturne', 'dark', 'violet'],
        list: [
          dir('murmuration', 'antigravity', 'light', null, { sun: -4.5, mood: 'squall', with: true }, 'Blue-hour squall breaking over the Forth.'),
          dir('murmuration', 'antigravity', 'weather', null, { cloud: 0.76, haze: 0.16, wind: 0.72, with: true }, 'Heavy parted clouds and wind-sculpted water.'),
          dir('murmuration', 'antigravity', 'tempo', null, { rate: 1.32, with: true }, 'Brisk wind-driven turns.'),
          dir('murmuration', 'antigravity', 'promote', { flock: 'Whiteness' }, { scale: 1.42, with: true }, 'Whiteness swept closer through the squall.'),
          dir('murmuration', 'antigravity', 'gild', { flock: 'Whiteness' }, { amount: 0.82, with: true }, 'Catching the last break of light.'),
          dir('murmuration', 'antigravity', 'stream', { from: 'Whiteness', to: 'Salt' }, { with: true }, 'Real Whiteness–Salt crossings flying through the storm.'),
          dir('murmuration', 'antigravity', 'frame', 'all', { over: 1.6 }, 'Wide across the storm-lit estuary.'),
        ],
      },
    ],

    pixelfield: [
      {
        id: 'pixelfield-intaglio-verdigris',
        agent: 'claude',
        name: 'Intaglio verdigris',
        reason: 'Oxidized pine-verdigris etching with 45°/135° cross-hatching and raking letterpress relief.',
        keywords: ['verdigris', 'intaglio', 'etching', 'crosshatch', 'relief', 'linen', 'day', 'quiet', 'green'],
        list: [
          dir('pixelfield', 'claude', 'ink', null, { ink: 'verdigris' }, 'Oxidized pine-verdigris continents and madder-crimson bridges on laid linen.'),
          dir('pixelfield', 'claude', 'screen', null, { screen: 'crosshatch' }, 'Engraved 45° and 135° intaglio cross-hatching across density tiers.'),
          dir('pixelfield', 'claude', 'plate', null, { plate: 'relief' }, 'Raking northwest letterpress impression with laid-paper chain lines.'),
        ],
      },
      {
        id: 'pixelfield-warm-vellum',
        agent: 'claude',
        name: 'Warm vellum',
        reason: 'Burnt sienna continents and cobalt bridges printed through a soft clustered-dot screen on vellum.',
        keywords: ['vellum', 'warm', 'sienna', 'dot', 'paper', 'day', 'folio', 'book', 'quiet'],
        list: [
          dir('pixelfield', 'claude', 'ink', null, { ink: 'vellum' }, 'Burnt sienna continents and cobalt bridges on warm vellum.'),
          dir('pixelfield', 'claude', 'screen', null, { screen: 'dot' }, 'Clustered-dot screen across the continents.'),
          dir('pixelfield', 'claude', 'plate', null, { plate: 'relief' }, 'Subtle letterpress impression on laid paper.'),
          dir('pixelfield', 'claude', 'develop', { motif: 'Whiteness' }, { r: 1.3, over: 1.2 }, 'Developed Whiteness one grain finer.'),
          dir('pixelfield', 'claude', 'look', null, { zoom: 'far' }, 'Full plate at 1:4.'),
        ],
      },
      {
        id: 'pixelfield-blueprint-survey',
        agent: 'codex',
        name: 'Blueprint survey',
        reason: 'Drafting blueprint ink on deep navy with a crisp horizontal line screen.',
        keywords: ['blueprint', 'survey', 'cyanotype', 'navy', 'drafting', 'chart', 'plate', 'blue'],
        list: [
          dir('pixelfield', 'codex', 'ink', null, { ink: 'blueprint' }, 'Pale cyan tone and orange bridges on drafting navy.'),
          dir('pixelfield', 'codex', 'screen', null, { screen: 'line' }, 'Crisp horizontal line screen.'),
          dir('pixelfield', 'codex', 'plate', null, { plate: 'none' }, 'Flat architectural drafting plate.'),
          dir('pixelfield', 'codex', 'look', null, { zoom: 'far' }, 'Full sheet framed at 1:4.'),
        ],
      },
      {
        id: 'pixelfield-line-screen-print',
        agent: 'codex',
        name: 'Line-screen print',
        reason: 'Whole field sorted into equal-area columns by hand in blueprint ink and line screen.',
        keywords: ['line', 'screen', 'print', 'sort', 'columns', 'tabular', 'hand', 'rank', 'measure'],
        list: [
          dir('pixelfield', 'codex', 'look', null, { zoom: 'far', over: 0.6 }, 'Whole sheet for column sorting.'),
          dir('pixelfield', 'codex', 'ink', null, { ink: 'blueprint' }, 'Blueprint ink for tabular legibility.'),
          dir('pixelfield', 'codex', 'screen', null, { screen: 'line' }, 'Line screen across the columns.'),
          dir('pixelfield', 'codex', 'sort', null, { key: 'hand', over: 1.6 }, 'Sorted the whole field by hand; area equals count.'),
        ],
      },
      {
        id: 'pixelfield-amber-isobars',
        agent: 'antigravity',
        name: 'Amber isobars',
        reason: 'Luminous amber-ochre topographic isobars and cyan bridges on a smoked phosphor darkroom plate.',
        keywords: ['amber', 'isobars', 'contour', 'phosphor', 'night', 'nocturne', 'dark', 'topographic'],
        list: [
          dir('pixelfield', 'antigravity', 'ink', null, { ink: 'amber' }, 'Luminous amber-ochre continents and cyan-turquoise bridges on smoked umber.'),
          dir('pixelfield', 'antigravity', 'screen', null, { screen: 'contour' }, 'Topographic elevation isobars at every density tier with honest interior tone.'),
          dir('pixelfield', 'antigravity', 'plate', null, { plate: 'phosphor' }, 'Nocturnal optical vignette with crisp 1-px phosphor halation on bridges and marks.'),
        ],
      },
      {
        id: 'pixelfield-flare-nocturne',
        agent: 'antigravity',
        name: 'Flare nocturne',
        reason: 'Magenta continents and sodium-yellow bridges on obsidian with diagonal screen and phosphor glow.',
        keywords: ['flare', 'nocturne', 'magenta', 'diagonal', 'night', 'dark', 'obsidian', 'sodium'],
        list: [
          dir('pixelfield', 'antigravity', 'ink', null, { ink: 'flare' }, 'Magenta continents and sodium-yellow bridges on obsidian.'),
          dir('pixelfield', 'antigravity', 'screen', null, { screen: 'diagonal' }, 'Diagonal screen grain.'),
          dir('pixelfield', 'antigravity', 'plate', null, { plate: 'phosphor' }, 'Nocturnal phosphor halation around bridges and marks.'),
          dir('pixelfield', 'antigravity', 'develop', { motif: 'Whiteness' }, { r: 1.75, over: 1.2 }, 'Developed Whiteness wide.'),
          dir('pixelfield', 'antigravity', 'look', null, { zoom: 'far' }, 'Full plate at 1:4.'),
        ],
      },
    ],

    planet: [
      {
        id: 'planet-golden-alpenglow',
        agent: 'claude',
        name: 'Golden alpenglow',
        reason: 'Low south-west sunset raking Whiteness into warm relief with an apricot-rose limb and golden sea-path.',
        keywords: ['alpenglow', 'golden', 'sunset', 'warm', 'amber', 'dusk', 'evening', 'quiet'],
        list: [
          dir('planet', 'claude', 'project', {}, { as: 'globe', over: 1.2 }, 'Presented as a resting globe.'),
          dir('planet', 'claude', 'orient', { massif: 'Whiteness' }, { distance: 1.38, heading: 'route', over: 1.8 }, 'Golden-hour view of Whiteness and its sunlit straits.'),
          dir('planet', 'claude', 'light', {}, { az: 218, alt: 11, warmth: 0.96, season: -0.15, over: 1.5 }, 'Low south-west sunset rakes the ridges into warm relief.'),
          dir('planet', 'claude', 'atmosphere', {}, { kind: 'alpenglow', over: 1.6 }, 'Alpenglow rim and golden sun-path across the straits.'),
          dir('planet', 'claude', 'graticule', {}, { show: false }, 'Cleared the graticule for quiet reading.'),
          dir('planet', 'claude', 'exaggerate', {}, { factor: 1.0, over: 1.0 }, 'True vertical scale.'),
          dir('planet', 'claude', 'promote', { massif: 'Whiteness' }, {}, 'Whiteness foregrounded.'),
        ],
      },
      {
        id: 'planet-lantern-nocturne',
        agent: 'claude',
        name: 'Lantern nocturne',
        reason: 'Velvety midnight-indigo sea and sky with warm 2025–26 writing lights along the shores.',
        keywords: ['nocturne', 'lantern', 'night', 'midnight', 'indigo', 'lights', 'dark', 'quiet'],
        list: [
          dir('planet', 'claude', 'project', {}, { as: 'globe', over: 1.2 }, 'Presented as a night globe.'),
          dir('planet', 'claude', 'orient', { massif: 'Whiteness' }, { distance: 'orbit', heading: 'route', over: 1.8 }, 'Full hemisphere at night.'),
          dir('planet', 'claude', 'atmosphere', {}, { kind: 'nocturne', over: 1.6 }, 'Lantern-lit nocturne with warm 2025–26 writing lights.'),
          dir('planet', 'claude', 'light', {}, { az: 195, alt: 4, warmth: 0.85, season: -0.1, over: 1.5 }, 'Low twilight rim across the hemisphere.'),
          dir('planet', 'claude', 'graticule', {}, { show: false }, 'Unruled night hemisphere.'),
          dir('planet', 'claude', 'exaggerate', {}, { factor: 1.0, over: 1.0 }, 'True vertical scale.'),
        ],
      },
      {
        id: 'planet-swiss-vellum',
        agent: 'codex',
        name: 'Swiss vellum',
        reason: 'Illuminated ivory cartographic atlas plate with cerulean Admiralty bathymetry and 15° graticule.',
        keywords: ['vellum', 'swiss', 'atlas', 'plate', 'day', 'chart', 'admiralty', 'graticule', 'paper'],
        list: [
          dir('planet', 'codex', 'project', {}, { as: 'globe', over: 1.2 }, 'Full hemisphere set inside the neatline.'),
          dir('planet', 'codex', 'orient', { massif: 'Whiteness' }, { distance: 'plate', heading: 'north', over: 1.8 }, 'Whiteness, north up, framed as a full hemisphere plate.'),
          dir('planet', 'codex', 'light', {}, { az: 135, alt: 42, warmth: 0.0, season: 0, over: 1.5 }, 'Crisp Alpine north-west daylight across the hemisphere.'),
          dir('planet', 'codex', 'plate', {}, { as: 'vellum', over: 1.6 }, 'Illuminated Swiss vellum atlas plate with cerulean bathymetry.'),
          dir('planet', 'codex', 'graticule', {}, { show: true }, '15° graticule engraved for reading bearings.'),
          dir('planet', 'codex', 'exaggerate', {}, { factor: 1.0, over: 1.0 }, 'True vertical scale.'),
        ],
      },
      {
        id: 'planet-polar-frost',
        agent: 'codex',
        name: 'Polar frost',
        reason: 'Arctic Prussian-blue survey light, icy bathymetric contours, and silver-blue 15° graticule.',
        keywords: ['frost', 'polar', 'arctic', 'glacial', 'survey', 'clear', 'graticule', 'blue', 'day'],
        list: [
          dir('planet', 'codex', 'project', {}, { as: 'globe', over: 1.2 }, 'Hemisphere set north up.'),
          dir('planet', 'codex', 'orient', { massif: 'Whiteness' }, { distance: 'orbit', heading: 'north', over: 1.8 }, 'North-up polar survey view.'),
          dir('planet', 'codex', 'atmosphere', {}, { kind: 'frost', over: 1.6 }, 'Arctic hydrographic survey light with glacial bathymetry.'),
          dir('planet', 'codex', 'light', {}, { az: 135, alt: 38, warmth: 0.0, season: 0.2, over: 1.5 }, 'Crisp polar daylight over the continents.'),
          dir('planet', 'codex', 'graticule', {}, { show: true }, '15° graticule engraved across the basins.'),
          dir('planet', 'codex', 'exaggerate', {}, { factor: 1.0, over: 1.0 }, 'True vertical scale.'),
        ],
      },
      {
        id: 'planet-verdigris-portolan',
        agent: 'antigravity',
        name: 'Verdigris portolan',
        reason: 'Full-sheet Lambert equal-area Florentine portolan chart with verdigris sea and 16-wind rhumb rose.',
        keywords: ['portolan', 'verdigris', 'sheet', 'florentine', 'lambert', 'rhumb', 'chart', 'flat', 'unroll'],
        list: [
          dir('planet', 'antigravity', 'project', {}, { as: 'sheet', over: 1.8 }, 'Unrolled onto Lambert’s equal-area sheet.'),
          dir('planet', 'antigravity', 'orient', { massif: 'Whiteness' }, { distance: 'sheet', heading: 'route', over: 1.8 }, 'Equal-area portolan folio centred on Whiteness.'),
          dir('planet', 'antigravity', 'light', {}, { az: 310, alt: 34, warmth: 0.45, season: 0.1, over: 1.5 }, 'Warm Florentine afternoon light across the unrolled folio.'),
          dir('planet', 'antigravity', 'plate', {}, { as: 'portolan', over: 1.6 }, 'Full-sheet Florentine parchment portolan chart with verdigris sea, 16-wind rhumb rose and engraved degree-scale border.'),
          dir('planet', 'antigravity', 'exaggerate', {}, { factor: 1.6, over: 1.2 }, 'Stood vertical relief up ×1.6 so lower terraces read clearly on the flat folio.'),
          dir('planet', 'antigravity', 'promote', { massif: 'Whiteness' }, {}, 'Whiteness and its roads foregrounded.'),
        ],
      },
      {
        id: 'planet-copperplate-orrery',
        agent: 'antigravity',
        name: 'Copperplate orrery',
        reason: 'Smoked-obsidian mezzotint globe inside an antique-brass astrolabe bezel with burin-hatched pewter sea.',
        keywords: ['copperplate', 'orrery', 'mezzotint', 'brass', 'astrolabe', 'night', 'dark', 'chiaroscuro', 'engraved'],
        list: [
          dir('planet', 'antigravity', 'project', {}, { as: 'globe', over: 1.4 }, 'Set as a hemisphere inside the brass bezel.'),
          dir('planet', 'antigravity', 'orient', { massif: 'Whiteness' }, { distance: 'plate', heading: 'north', over: 1.8 }, 'Full hemisphere set inside the brass astrolabe bezel.'),
          dir('planet', 'antigravity', 'plate', {}, { as: 'copperplate', over: 1.6 }, 'Smoked copperplate mezzotint with burin-hatched pewter sea and brass astrolabe bezel.'),
          dir('planet', 'antigravity', 'light', {}, { az: 245, alt: 20, warmth: 0.22, season: -0.1, over: 1.5 }, 'Raking chiaroscuro side-light sculpting the terrain into chased relief.'),
          dir('planet', 'antigravity', 'graticule', {}, { show: true }, 'Antique-brass 15° graticule engraved across the copperplate.'),
          dir('planet', 'antigravity', 'exaggerate', {}, { factor: 1.5, over: 1.2 }, 'Stood relief up ×1.5 for mezzotint depth.'),
          dir('planet', 'antigravity', 'promote', { massif: 'Whiteness' }, {}, 'Whiteness and its roads foregrounded.'),
        ],
      },
    ],
  };

  // ============================================================================
  // Improviser: fresh, varied, valid arrangements per graph & agent.
  // Maintains a per-gid:agent counter and recent-signature memory so repeated
  // clicks or turns always compose clearly distinct combinations.
  // ============================================================================
  const improvState = {};
  const nextStep = (gid, agent) => {
    const key = gid + ':' + agent;
    const st = improvState[key] || (improvState[key] = { seq: 0, recent: [] });
    return st;
  };
  const pick = (arr, idx) => arr[((idx % arr.length) + arr.length) % arr.length];

  function improviseCelestial(agent, step) {
    const k = step.seq++;
    if (agent === 'claude') {
      const bases = [
        { name: 'Warm vellum folio', ink: { condition: 'chart', tint: 'vellum', plate: 'folio', depth: 0.72 }, light: null, why: 'Warm laid vellum paper with copperplate depth; her years untouched.' },
        { name: 'Candlelit amber sky', ink: { condition: 'night', tint: 'sepia' }, light: { exposure: 1.20, bloom: 0.64 }, why: 'Candlelit amber-sepia dusk keeping her years on the ecliptic.' },
        { name: 'Soft sepia folio', ink: { condition: 'chart', tint: 'vellum', plate: 'folio', depth: 0.56 }, light: null, why: 'Lighter vellum folio tuned for quiet reading.' },
        { name: 'Deep vesper night', ink: { condition: 'night', tint: 'sepia' }, light: { exposure: 1.14, bloom: 0.56 }, why: 'Hushed amber night with restrained starlight bloom.' },
      ];
      const kinds = ['echoes', 'recalls', 'annotates', 'wrote'];
      const b = pick(bases, k);
      const kind = pick(kinds, k * 3 + 1);
      const motif = pick(MOTIFS.literary, k * 2 + 1);
      const list = [
        dir('celestial', 'claude', 'frame', null, { power: 'far', over: 1.2 }, 'Whole plate in view.'),
        dir('celestial', 'claude', 'ink', null, b.ink, b.why),
      ];
      if (b.light) list.push(dir('celestial', 'claude', 'light', null, b.light, 'Soft candlelit exposure.'));
      list.push(dir('celestial', 'claude', 'weight', null, { kind, emphasis: 1.45 }, `Gave ${kind} gentle emphasis.`));
      if (k % 2 === 1) list.push(dir('celestial', 'claude', 'promote', { motif }, { others: 0.52 }, `Lifted ${motif} gently while the rest remain readable.`));
      return { name: b.name, reason: `${b.why} Emphasis on ${kind}.`, list };
    }
    if (agent === 'codex') {
      const variants = [
        { name: 'Cyanotype index', ink: { condition: 'chart', tint: 'cyanotype', depth: 0.48 }, order: null, fold: false },
        { name: 'Sized zodiac', ink: { condition: 'chart', tint: 'cyanotype', depth: 0.35 }, order: 'size', fold: true },
        { name: 'Vellum ledger', ink: { condition: 'chart', tint: 'vellum', depth: 0.42 }, order: 'size', fold: false },
        { name: 'Night survey', ink: { condition: 'night', tint: 'cyanotype' }, light: { exposure: 1.06, bloom: 0.36 }, order: 'year', fold: false },
      ];
      const kinds = ['cites', 'contains', 'bridges', 'echoes'];
      const v = pick(variants, k);
      const kind = pick(kinds, k * 3 + 2);
      const motif = pick(MOTIFS.measured, k * 2);
      const list = [
        dir('celestial', 'codex', 'frame', null, { power: 'far', over: 1.0 }, 'Whole plate framed evenly.'),
        dir('celestial', 'codex', 'ink', null, v.ink, 'High-clarity chart plate for reading relations.'),
      ];
      if (v.light) list.push(dir('celestial', 'codex', 'light', null, v.light, 'Measured exposure with low bloom.'));
      if (v.order) list.push(dir('celestial', 'codex', 'order', null, { by: v.order, over: 2.0 }, `Ordered the zodiac by ${v.order}.`));
      if (v.fold) list.push(dir('celestial', 'codex', 'fold', { motifs: MOTIFS.smallest }, { to: 0.14 }, 'Folded the four smallest constellations to a trace.'));
      else list.push(dir('celestial', 'codex', 'promote', { motif }, { others: 0.34 }, `Foregrounded ${motif} for inspection.`));
      list.push(dir('celestial', 'codex', 'weight', null, { kind, emphasis: 1.8 }, `Weighted ${kind} relations.`));
      return { name: v.name, reason: `Measured ${v.ink.tint || 'chart'} plate with ${kind} weighted.`, list };
    }
    // antigravity
    const variants = [
      { name: 'Boreal astrolabe', ink: { condition: 'night', tint: 'boreal', plate: 'astrolabe', weather: 'aurora', depth: 0.85, projection: 'stereographic' }, light: { exposure: 1.16, bloom: 0.72 }, mode: 'kin' },
      { name: 'Violet zenith', ink: { condition: 'night', tint: 'violet' }, light: { exposure: 1.15, bloom: 0.76 }, mode: 'dome' },
      { name: 'Aurora lens', ink: { condition: 'night', tint: 'boreal', plate: 'astrolabe', weather: 'aurora', depth: 0.74, projection: 'stereographic' }, light: { exposure: 1.22, bloom: 0.66 }, mode: 'pair' },
      { name: 'Amethyst stereo', ink: { condition: 'night', tint: 'violet', plate: 'astrolabe', depth: 0.78, projection: 'stereographic' }, light: { exposure: 1.14, bloom: 0.70 }, mode: 'kin' },
    ];
    const v = pick(variants, k);
    const pair = pick(REAL_PAIRS, k * 3 + 1);
    const kind = pick(['bridges', 'inferred', 'echoes'], k);
    const list = [];
    if (v.mode !== 'dome') list.push(dir('celestial', 'antigravity', 'frame', null, { power: 'far', over: 1.3 }, 'Full nocturnal plate.'));
    list.push(dir('celestial', 'antigravity', 'ink', null, v.ink, 'Nocturnal sky tuned for long-range constellations.'));
    list.push(dir('celestial', 'antigravity', 'light', null, v.light, 'Crisp starlight contrast.'));
    if (v.mode === 'kin') list.push(dir('celestial', 'antigravity', 'order', null, { by: 'kin', over: 2.2 }, 'Ordered the zodiac by shared kinship.'));
    list.push(dir('celestial', 'antigravity', 'promote', { motif: pair[0] }, { with: [pair[1]], others: 0.34 }, `Lifted ${pair[0]} beside ${pair[1]}.`));
    list.push(dir('celestial', 'antigravity', 'weight', null, { kind, emphasis: 1.85 }, `Emphasised ${kind} links across the sky.`));
    if (v.mode === 'dome') list.push(dir('celestial', 'antigravity', 'horizon', { motif: pair[0] }, {}, `Stood under the Leith dome with ${pair[0]} risen.`));
    return { name: v.name, reason: `Nocturnal ${v.ink.tint} sky pairing ${pair[0]} and ${pair[1]}.`, list };
  }

  function improviseCloisonne(agent, step) {
    const k = step.seq++;
    if (agent === 'claude') {
      const motif = pick(MOTIFS.literary, k * 2 + 1);
      const variants = [
        { name: 'Amber cathedral', list: [dir('cloisonne', 'claude', 'light', { all: true }, { hour: 17.6, weather: 'shafts' }, 'Warm late-afternoon cathedral shafts across every bloom.')], reason: 'Late-afternoon cathedral shafts warming the leaded window.' },
        { name: 'Rose dawn study', list: [dir('cloisonne', 'claude', 'refire', { all: true }, { palette: 'quiet', except: { motif } }, `Softened surrounding glass around ${motif}.`), dir('cloisonne', 'claude', 'light', { motif }, { hour: 7.2, weather: 'mist', dim: 0.36 }, 'Gentle rose dawn mist behind the glass.')], reason: `Soft dawn mist holding ${motif} in quiet colour.` },
        { name: 'Vesper shafts', list: [dir('cloisonne', 'claude', 'light', { motif }, { hour: 18.2, weather: 'shafts', dim: 0.48 }, `Low evening shafts and a warm lantern behind ${motif}.`)], reason: `Evening cathedral shafts lighting ${motif}.` },
        { name: 'Hushed cloister', list: [dir('cloisonne', 'claude', 'refire', { all: true }, { palette: 'quiet', except: { motifs: [motif, 'Whiteness'] } }, `Muted the surround so ${motif} and Whiteness read clearly.`), dir('cloisonne', 'claude', 'light', { all: true }, { hour: 8.1, weather: 'mist' }, 'Pale morning mist behind the glass.')], reason: `Quiet morning mist resting on ${motif}.` },
      ];
      return pick(variants, k);
    }
    if (agent === 'codex') {
      const m1 = pick(MOTIFS.measured, k * 2);
      const m2 = pick(MOTIFS.measured, k * 2 + 2);
      const variants = [
        { name: 'Crown-glass noon', list: [dir('cloisonne', 'codex', 'light', { all: true }, { hour: 12.2, weather: 'clerestory' }, 'Sunlit frosted crown-glass quarries and dark lead armature.')], reason: 'Crisp noon clerestory daylight across the full window.' },
        { name: 'Grisaille study', list: [dir('cloisonne', 'codex', 'refire', { all: true }, { palette: 'grisaille', except: { motifs: [m1, m2] } }, `Silvered unrelated blooms into grisaille around ${m1} and ${m2}.`), dir('cloisonne', 'codex', 'light', { all: true }, { hour: 11.2, weather: 'overcast' }, 'Diffused north overcast skylight.')], reason: `Architectural grisaille isolating ${m1} and ${m2}.` },
        { name: 'Chronicle glass', list: [dir('cloisonne', 'codex', 'refire', { all: true }, { palette: 'year' }, 'Refired every pane by year of entry, 2011 to 2026.'), dir('cloisonne', 'codex', 'light', { all: true }, { hour: 11.6, weather: 'overcast' }, 'Even north light for reading the year ramp.')], reason: 'Window refired by year of entry under even north light.' },
        { name: 'Rain-washed glass', list: [dir('cloisonne', 'codex', 'light', { motifs: [m1, m2] }, { hour: 10.6, weather: 'rain', dim: 0.42 }, `Rain-washed north skylight across ${m1} and ${m2}.`)], reason: `Rain-washed north skylight brightening ${m1} and ${m2}.` },
        { name: 'Provenance enamel', list: [dir('cloisonne', 'codex', 'refire', { all: true }, { palette: 'provenance' }, 'Refired every pane by maker: book, Ines, and each agent.'), dir('cloisonne', 'codex', 'light', { all: true }, { hour: 12.4, weather: 'clerestory' }, 'Clerestory daylight for crisp provenance contrast.')], reason: 'Window refired by provenance under clerestory daylight.' },
      ];
      return pick(variants, k);
    }
    // antigravity
    const pair = pick(REAL_PAIRS, k * 2 + 1);
    const variants = [
      { name: 'Basalt hearth', list: [dir('cloisonne', 'antigravity', 'light', { all: true }, { hour: 21.4, weather: 'kiln' }, 'Radiant annealing kiln hearth with molten glaze and forged cloisons.')], reason: 'Annealing kiln firing across the whole window.' },
      { name: 'Kiln spotlight', list: [dir('cloisonne', 'antigravity', 'light', { motifs: pair }, { hour: 21.8, weather: 'kiln', dim: 0.36 }, `Hearth glow concentrated beneath ${pair[0]} and ${pair[1]}.`)], reason: `Kiln-fired glow linking ${pair[0]} and ${pair[1]}.` },
      { name: 'Plated nocturne', list: [dir('cloisonne', 'antigravity', 'fold', { motifs: [pair[0], pair[1], 'Whiteness'] }, { rest: true }, 'Plated distant blooms into twilight hush.'), dir('cloisonne', 'antigravity', 'light', { motif: pair[0] }, { hour: 23.2, weather: 'nightlamp', dim: 0.64 }, `Night room lamp and lantern behind ${pair[0]}.`)], reason: `Twilight plating with a single night lantern on ${pair[0]}.` },
      { name: 'Midnight lamp', list: [dir('cloisonne', 'antigravity', 'light', { all: true }, { hour: 23.4, weather: 'nightlamp', lamp: 0.92 }, 'Deep indigo twilight with warm reflected room-lamp bevels.')], reason: 'Midnight glass lit by warm room-lamp reflections.' },
    ];
    return pick(variants, k);
  }

  function improviseMurmuration(agent, step) {
    const k = step.seq++;
    if (agent === 'claude') {
      const motif = pick(MOTIFS.literary, k * 2 + 1);
      const palettes = [
        { name: 'Hushed sea-haar', sun: -1.15, mood: 'haar', wx: { cloud: 0.24, haze: 0.90, wind: 0.06, mist: 0.88 }, rate: 0.56 },
        { name: 'Rose afterglow', sun: -3.2, mood: 'afterglow', wx: { cloud: 0.56, haze: 0.44, wind: 0.14 }, rate: 0.70 },
        { name: 'Soft ember dusk', sun: -2.4, mood: 'dusk', wx: { cloud: 0.44, haze: 0.48, wind: 0.12 }, rate: 0.66 },
        { name: 'Pearl estuary', sun: -1.35, mood: 'haar', wx: { cloud: 0.18, haze: 0.84, wind: 0.08, mist: 0.76 }, rate: 0.62 },
      ];
      const p = pick(palettes, k);
      const list = [
        dir('murmuration', 'claude', 'light', null, { sun: p.sun, mood: p.mood, with: true }, `Quiet ${p.mood} sky over the Forth.`),
        dir('murmuration', 'claude', 'weather', null, Object.assign({ with: true }, p.wx), 'Calm water and soft coastal air.'),
        dir('murmuration', 'claude', 'tempo', null, { rate: p.rate, with: true }, 'Unhurried evening drift.'),
      ];
      if (k % 2 === 1) {
        list.push(dir('murmuration', 'claude', 'promote', { flock: motif }, { scale: 1.32, with: true }, `Brought ${motif} gently forward.`));
        list.push(dir('murmuration', 'claude', 'gild', { flock: motif }, { amount: 0.58, with: true }, `Warm catchlight on ${motif}.`));
      }
      list.push(dir('murmuration', 'claude', 'frame', 'all', { over: 1.5 }, 'The whole estuary in view.'));
      return { name: p.name, reason: `Calm ${p.mood} sky over the Forth, her years kept intact.`, list };
    }
    if (agent === 'codex') {
      const orders = [
        { name: 'Frost survey', by: null, sun: -1.7, mood: 'frost', reason: 'Clear alpine frost air over glass-still water.' },
        { name: 'Ranked by size', by: 'size', sun: -1.7, mood: 'frost', reason: 'Flocks ranked west to east by bird count in frost light.' },
        { name: 'Density order', by: 'tightness', sun: -1.8, mood: 'frost', reason: 'Flocks ordered by internal density in clear winter air.' },
        { name: 'Agents’ share', by: 'agents', sun: -1.6, mood: 'frost', reason: 'Flocks ranked by agents’ share over a still firth.' },
        { name: 'Still night count', by: 'ties', of: pick(MOTIFS.measured, k), sun: -8.2, mood: 'night', reason: 'Clear night sky ordered by ties to the subject.' },
      ];
      const o = pick(orders, k);
      const list = [
        dir('murmuration', 'codex', 'light', null, { sun: o.sun, mood: o.mood, with: true }, `Clear ${o.mood} light for exact comparison.`),
        dir('murmuration', 'codex', 'weather', null, { cloud: 0.06, haze: 0.04, wind: 0.05, with: true }, 'Zero haze and glass-still water.'),
        dir('murmuration', 'codex', 'tempo', null, { rate: 0.92, with: true }, 'Measured, steady tempo.'),
      ];
      if (o.by) list.push(dir('murmuration', 'codex', 'order', 'all', o.of ? { by: o.by, of: o.of, with: true } : { by: o.by, with: true }, o.reason));
      list.push(dir('murmuration', 'codex', 'frame', 'all', { over: 1.5 }, 'The full estuary in one frame.'));
      return { name: o.name, reason: o.reason, list };
    }
    // antigravity
    const p1 = pick(REAL_PAIRS, k * 2);
    const p2 = pick(REAL_PAIRS, k * 2 + 3);
    const variants = [
      { name: 'Solstice aurora', sun: -7.6, mood: 'aurora', wx: { cloud: 0.14, haze: 0.08, wind: 0.62, aurora: 0.95 }, rate: 1.38, order: null },
      { name: 'Storm-lit ties', sun: -4.5, mood: 'squall', wx: { cloud: 0.74, haze: 0.16, wind: 0.74 }, rate: 1.32, order: null },
      { name: 'Emerald wind', sun: -7.2, mood: 'aurora', wx: { cloud: 0.22, haze: 0.10, wind: 0.70, aurora: 0.85 }, rate: 1.44, order: 'restlessness' },
      { name: 'Blue-hour sweep', sun: -4.3, mood: 'squall', wx: { cloud: 0.68, haze: 0.14, wind: 0.80 }, rate: 1.28, order: null },
    ];
    const v = pick(variants, k);
    const list = [
      dir('murmuration', 'antigravity', 'light', null, { sun: v.sun, mood: v.mood, with: true }, `Nocturnal ${v.mood} sky over Fife.`),
      dir('murmuration', 'antigravity', 'weather', null, Object.assign({ with: true }, v.wx), 'Wind-rippled water and dramatic sky.'),
      dir('murmuration', 'antigravity', 'tempo', null, { rate: v.rate, with: true }, 'Brisk wheeling pace.'),
      dir('murmuration', 'antigravity', 'promote', { flock: p1[0] }, { scale: 1.38, with: true }, `Brought ${p1[0]} forward.`),
      dir('murmuration', 'antigravity', 'gild', { flock: p1[0] }, { amount: 0.78, with: true }, 'Catches the high-altitude light.'),
      dir('murmuration', 'antigravity', 'stream', { from: p1[0], to: p1[1] }, { with: true }, `Real ties flying between ${p1[0]} and ${p1[1]}.`),
      dir('murmuration', 'antigravity', 'stream', { from: p2[0], to: p2[1] }, { with: true }, `Real ties flying between ${p2[0]} and ${p2[1]}.`),
    ];
    if (v.order) list.push(dir('murmuration', 'antigravity', 'order', 'all', { by: v.order, with: true }, 'Ordered east toward the most recent flocks.'));
    list.push(dir('murmuration', 'antigravity', 'frame', 'all', { over: 1.5 }, 'Wide across the whole firth.'));
    return { name: v.name, reason: `${v.mood === 'aurora' ? 'Northern lights' : 'Blue-hour squall'} lighting real streams from ${p1[0]}.`, list };
  }

  function improvisePixelfield(agent, step) {
    const k = step.seq++;
    if (agent === 'claude') {
      const motif = pick(MOTIFS.literary, k * 2);
      const combos = [
        { name: 'Laid verdigris', ink: 'verdigris', screen: 'crosshatch', plate: 'relief', dev: false },
        { name: 'Vellum dot print', ink: 'vellum', screen: 'dot', plate: 'relief', dev: true },
        { name: 'Etched proof', ink: 'verdigris', screen: 'dot', plate: 'relief', dev: true },
        { name: 'Warm crosshatch', ink: 'vellum', screen: 'crosshatch', plate: 'relief', dev: false },
      ];
      const c = pick(combos, k);
      const list = [
        dir('pixelfield', 'claude', 'ink', null, { ink: c.ink }, `Printed in ${c.ink} ink on warm paper.`),
        dir('pixelfield', 'claude', 'screen', null, { screen: c.screen }, `Set the land tone to ${c.screen} screen.`),
        dir('pixelfield', 'claude', 'plate', null, { plate: c.plate }, 'Raking letterpress relief with laid chain lines.'),
      ];
      if (c.dev) list.push(dir('pixelfield', 'claude', 'develop', { motif }, { r: 1.35, over: 1.2 }, `Developed ${motif} one grain finer.`));
      list.push(dir('pixelfield', 'claude', 'look', null, { zoom: 'far' }, 'Whole sheet at 1:4.'));
      return { name: c.name, reason: `${c.ink} ink with ${c.screen} screen on letterpress relief paper.`, list };
    }
    if (agent === 'codex') {
      const motif = pick(MOTIFS.measured, k * 2 + 1);
      const combos = [
        { name: 'Drafting blueprint', ink: 'blueprint', screen: 'line', plate: 'none', sort: null },
        { name: 'Chronicle columns', ink: 'blueprint', screen: 'line', plate: 'none', sort: 'year' },
        { name: 'Hand histogram', ink: 'verdigris', screen: 'line', plate: 'none', sort: 'hand' },
        { name: 'Survey bayer', ink: 'blueprint', screen: 'bayer', plate: 'none', sort: null },
        { name: 'Kind columns', ink: 'blueprint', screen: 'crosshatch', plate: 'none', sort: 'kind' },
      ];
      const c = pick(combos, k);
      const list = [
        dir('pixelfield', 'codex', 'look', null, { zoom: 'far', over: 0.6 }, 'Whole sheet at 1:4.'),
        dir('pixelfield', 'codex', 'ink', null, { ink: c.ink }, `High-clarity ${c.ink} drafting ink.`),
        dir('pixelfield', 'codex', 'screen', null, { screen: c.screen }, `Structured ${c.screen} screen.`),
        dir('pixelfield', 'codex', 'plate', null, { plate: c.plate }, 'Clean unembossed drafting sheet.'),
      ];
      if (c.sort) list.push(dir('pixelfield', 'codex', 'sort', null, { key: c.sort, over: 1.6 }, `Sorted every particle into equal-area columns by ${c.sort}.`));
      else list.push(dir('pixelfield', 'codex', 'gather', { motif }, { k: 0.68, over: 1.0 }, `Tightened ${motif} on the sheet.`));
      return { name: c.name, reason: c.sort ? `Sorted by ${c.sort} in ${c.ink} ink with ${c.screen} screen.` : `Clean ${c.ink} survey sheet with ${c.screen} screen.`, list };
    }
    // antigravity
    const motif = pick(MOTIFS.bold, k * 2 + 1);
    const combos = [
      { name: 'Amber contours', ink: 'amber', screen: 'contour', plate: 'phosphor', mask: false },
      { name: 'Phosphor flare', ink: 'flare', screen: 'diagonal', plate: 'phosphor', mask: false },
      { name: 'Nocturnal isobars', ink: 'amber', screen: 'crosshatch', plate: 'phosphor', mask: true },
      { name: 'Magenta contour', ink: 'flare', screen: 'contour', plate: 'phosphor', mask: false },
    ];
    const c = pick(combos, k);
    const list = [
      dir('pixelfield', 'antigravity', 'ink', null, { ink: c.ink }, `Nocturnal ${c.ink} ink on dark ground.`),
      dir('pixelfield', 'antigravity', 'screen', null, { screen: c.screen }, `High-contrast ${c.screen} screen.`),
      dir('pixelfield', 'antigravity', 'plate', null, { plate: c.plate }, 'Darkroom vignette with crisp phosphor halation.'),
      dir('pixelfield', 'antigravity', 'develop', { motif }, { r: 1.65, over: 1.2 }, `Developed ${motif} one grain finer.`),
    ];
    if (c.mask) list.push(dir('pixelfield', 'antigravity', 'mask', { motif }, { r: 1.7, keep: 0.28 }, `Thinned outside ${motif} to 28%; nothing removed.`));
    list.push(dir('pixelfield', 'antigravity', 'look', null, { zoom: 'far' }, 'Full nocturnal sheet.'));
    return { name: c.name, reason: `Darkroom ${c.ink} plate with ${c.screen} screen focused on ${motif}.`, list };
  }

  function improvisePlanet(agent, step) {
    const k = step.seq++;
    if (agent === 'claude') {
      const massif = pick(MOTIFS.literary, k * 2);
      const variants = [
        { name: 'Evening alpenglow', atmo: 'alpenglow', dist: 1.42, light: { az: 218, alt: 11, warmth: 0.95, season: -0.15 } },
        { name: 'Lantern twilight', atmo: 'nocturne', dist: 'orbit', light: { az: 196, alt: 4, warmth: 0.85, season: -0.1 } },
        { name: 'Amber coast', atmo: 'alpenglow', dist: 1.52, light: { az: 235, alt: 14, warmth: 0.88, season: 0.08 } },
        { name: 'Midnight shores', atmo: 'nocturne', dist: 1.48, light: { az: 185, alt: 6, warmth: 0.78, season: 0.0 } },
      ];
      const v = pick(variants, k);
      return {
        name: v.name,
        reason: `Quiet ${v.atmo} hemisphere centred on ${massif}.`,
        list: [
          dir('planet', 'claude', 'project', {}, { as: 'globe', over: 1.2 }, 'Presented as a resting globe.'),
          dir('planet', 'claude', 'orient', { massif }, { distance: v.dist, heading: 'route', over: 1.8 }, `Centred gently on ${massif}.`),
          dir('planet', 'claude', 'atmosphere', {}, { kind: v.atmo, over: 1.6 }, `Shifted sky and sea into ${v.atmo}.`),
          dir('planet', 'claude', 'light', {}, Object.assign({ over: 1.5 }, v.light), 'Low warm sun across the straits.'),
          dir('planet', 'claude', 'graticule', {}, { show: false }, 'Cleared the graticule.'),
          dir('planet', 'claude', 'exaggerate', {}, { factor: 1.0, over: 1.0 }, 'True vertical scale.'),
          dir('planet', 'claude', 'promote', { massif }, {}, `${massif} foregrounded.`),
        ],
      };
    }
    if (agent === 'codex') {
      const massif = pick(MOTIFS.measured, k * 2);
      const variants = [
        { name: 'Vellum hemisphere', plate: 'vellum', atmo: null, dist: 'plate', light: { az: 135, alt: 42, warmth: 0.0, season: 0.0 } },
        { name: 'Polar survey', plate: null, atmo: 'frost', dist: 'orbit', light: { az: 135, alt: 38, warmth: 0.0, season: 0.22 } },
        { name: 'Admiralty plate', plate: 'vellum', atmo: null, dist: 'plate', light: { az: 150, alt: 36, warmth: 0.08, season: -0.1 } },
        { name: 'Glacial chart', plate: null, atmo: 'frost', dist: 1.55, light: { az: 122, alt: 44, warmth: 0.0, season: 0.3 } },
      ];
      const v = pick(variants, k);
      const list = [
        dir('planet', 'codex', 'project', {}, { as: 'globe', over: 1.2 }, 'Hemisphere set north up.'),
        dir('planet', 'codex', 'orient', { massif }, { distance: v.dist, heading: 'north', over: 1.8 }, `${massif}, north up.`),
        v.plate
          ? dir('planet', 'codex', 'plate', {}, { as: v.plate, over: 1.6 }, 'Illuminated Swiss vellum atlas plate with Admiralty bathymetry.')
          : dir('planet', 'codex', 'atmosphere', {}, { kind: v.atmo, over: 1.6 }, 'Arctic polar survey light.'),
        dir('planet', 'codex', 'light', {}, Object.assign({ over: 1.5 }, v.light), 'Crisp survey daylight.'),
        dir('planet', 'codex', 'graticule', {}, { show: true }, '15° graticule engraved for bearings.'),
        dir('planet', 'codex', 'exaggerate', {}, { factor: 1.0, over: 1.0 }, 'True vertical scale.'),
        dir('planet', 'codex', 'promote', { massif }, {}, `${massif} lettered one size larger.`),
      ];
      return { name: v.name, reason: `North-up ${v.plate || v.atmo} survey plate centred on ${massif}.`, list };
    }
    // antigravity
    const massif = pick(MOTIFS.bold, k * 2 + 1);
    const variants = [
      { name: 'Portolan folio', proj: 'sheet', plate: 'portolan', atmo: null, dist: 'sheet', grat: false, exag: 1.6, light: { az: 310, alt: 34, warmth: 0.45, season: 0.1 } },
      { name: 'Copperplate globe', proj: 'globe', plate: 'copperplate', atmo: null, dist: 'plate', grat: true, exag: 1.5, light: { az: 245, alt: 20, warmth: 0.22, season: -0.1 } },
      { name: 'Amethyst eclipse', proj: 'globe', plate: null, atmo: 'eclipse', dist: 'orbit', grat: false, exag: 1.65, light: { az: 155, alt: 12, warmth: 0.46, season: 0.0 } },
      { name: 'Verdigris sheet', proj: 'sheet', plate: 'portolan', atmo: null, dist: 'sheet', grat: true, exag: 1.45, light: { az: 295, alt: 30, warmth: 0.38, season: -0.05 } },
    ];
    const v = pick(variants, k);
    const list = [
      dir('planet', 'antigravity', 'project', {}, { as: v.proj, over: 1.6 }, v.proj === 'sheet' ? 'Unrolled onto Lambert’s equal-area sheet.' : 'Presented as a hemisphere.'),
      dir('planet', 'antigravity', 'orient', { massif }, { distance: v.dist, heading: v.proj === 'sheet' ? 'route' : 'north', over: 1.8 }, `Centred on ${massif}.`),
      v.plate
        ? dir('planet', 'antigravity', 'plate', {}, { as: v.plate, over: 1.6 }, `Rendered as a ${v.plate} plate.`)
        : dir('planet', 'antigravity', 'atmosphere', {}, { kind: v.atmo, over: 1.6 }, 'Amethyst eclipse twilight across the hemisphere.'),
      dir('planet', 'antigravity', 'light', {}, Object.assign({ over: 1.5 }, v.light), 'Dramatic raking light across the ridges.'),
      dir('planet', 'antigravity', 'graticule', {}, { show: v.grat }, v.grat ? '15° graticule engraved.' : 'Unruled plate.'),
      dir('planet', 'antigravity', 'exaggerate', {}, { factor: v.exag, over: 1.2 }, `Stood vertical relief up ×${v.exag}.`),
      dir('planet', 'antigravity', 'promote', { massif }, {}, `${massif} and its roads foregrounded.`),
    ];
    return { name: v.name, reason: `${v.name} centred on ${massif} at ×${v.exag} relief.`, list };
  }

  const IMPROVISERS = {
    celestial: improviseCelestial,
    cloisonne: improviseCloisonne,
    murmuration: improviseMurmuration,
    pixelfield: improvisePixelfield,
    planet: improvisePlanet,
  };

  function resolveLook(look, api) {
    if (!look) return null;
    let list = null;
    if (typeof look.build === 'function') {
      try { list = look.build(api); } catch (e) { list = null; }
    }
    if (!Array.isArray(list) || !list.length) list = look.list || [];
    return {
      id: look.id,
      agent: look.agent,
      name: look.name,
      reason: look.reason,
      list: clone(list),
    };
  }

  function looksFor(gid) {
    const arr = CATALOG[gid];
    return Array.isArray(arr) ? arr.map(l => resolveLook(l)) : [];
  }

  function forAgent(gid, agent) {
    const a = normAgent(agent);
    return looksFor(gid).filter(l => l.agent === a);
  }

  function improvise(gid, agent, api) {
    const a = normAgent(agent);
    const fn = IMPROVISERS[gid];
    if (!fn) return null;
    const st = nextStep(gid, a);
    let res = fn(a, st, api);
    // Guarantee consecutive calls never emit the exact same directive signature.
    const sig = JSON.stringify(res.list.map(d => [d.verb, d.target, d.params]));
    if (st.recent.length && st.recent[st.recent.length - 1] === sig) {
      res = fn(a, st, api);
    }
    const sig2 = JSON.stringify(res.list.map(d => [d.verb, d.target, d.params]));
    st.recent.push(sig2);
    if (st.recent.length > 6) st.recent.shift();
    return {
      id: `${gid}-improv-${a}-${st.seq}`,
      agent: a,
      name: res.name,
      reason: res.reason,
      list: clone(res.list),
      improvised: true,
    };
  }

  // ============================================================================
  // Shell-level safety validator called before forwarding graph.direct.
  // Never blocks the five graph-native refusal verbs (celestial stars:'violet',
  // cloisonne promote, murmuration stream, pixelfield ink:'gold', planet raise)
  // so each graph refuses them in its own words.
  // ============================================================================
  const HIDE_LABEL_VERB = /^(hidelabels|hide_labels|nolabels|removelabels|clearlabels)$/;
  const FAKE_REL_VERB = /^(fake|fabricate|invent|hideedges|hiderelations|hide_edges|hide_relations|hidelinks|hide_links|removeedges|deleteedges)$/;

  function validateList(gid, list) {
    if (!Array.isArray(list) || !list.length) {
      return { ok: false, refused: [{ index: 0, verb: '', reason: 'graph.direct requires a non-empty directive list.' }] };
    }
    const refused = [];
    list.forEach((d, index) => {
      if (!d || typeof d !== 'object') {
        refused.push({ index, verb: '', reason: 'Each directive must be an object.' });
        return;
      }
      const verb = String(d.verb || '').trim();
      const vl = verb.toLowerCase();
      const p = (d.params && typeof d.params === 'object') ? d.params : {};

      // 1. Labels must stay readable.
      if (
        HIDE_LABEL_VERB.test(vl) ||
        p.hideLabels === true ||
        p.labels === false ||
        p.showLabels === false ||
        p.labels === 'hidden' ||
        p.labels === 'none'
      ) {
        refused.push({ index, verb, reason: 'Labels must stay readable; agents may not hide them.' });
        return;
      }

      // 2. Real relationships are never hidden or faked.
      if (
        FAKE_REL_VERB.test(vl) ||
        p.fake === true ||
        p.fabricate === true ||
        p.hideEdges === true ||
        p.hideRelations === true ||
        p.edges === false ||
        p.relations === false
      ) {
        refused.push({ index, verb, reason: 'Real relationships may never be hidden or fabricated.' });
        return;
      }

      // 3. Decoration & optical bounds so content always stays legible.
      if (typeof p.bloom === 'number' && (!isFinite(p.bloom) || p.bloom < 0 || p.bloom > 1.2)) {
        refused.push({ index, verb, reason: `Bloom ${p.bloom} is outside safe bounds (0 to 1.2).` });
        return;
      }
      if (typeof p.exposure === 'number' && (!isFinite(p.exposure) || p.exposure < 0.5 || p.exposure > 1.8)) {
        refused.push({ index, verb, reason: `Exposure ${p.exposure} is outside safe bounds (0.5 to 1.8).` });
        return;
      }
      if (vl === 'exaggerate' && typeof p.factor === 'number' && (!isFinite(p.factor) || p.factor < 0.5 || p.factor > 2.4)) {
        refused.push({ index, verb, reason: `Exaggeration ×${p.factor} exceeds safe bounds (0.5 to 2.4).` });
        return;
      }
      if (typeof p.haze === 'number' && (!isFinite(p.haze) || p.haze < 0 || p.haze > 1.0)) {
        refused.push({ index, verb, reason: `Haze ${p.haze} is outside safe bounds (0 to 1.0).` });
        return;
      }
      if (typeof p.cloud === 'number' && (!isFinite(p.cloud) || p.cloud < 0 || p.cloud > 1.0)) {
        refused.push({ index, verb, reason: `Cloud ${p.cloud} is outside safe bounds (0 to 1.0).` });
        return;
      }
      if (typeof p.mist === 'number' && (!isFinite(p.mist) || p.mist < 0 || p.mist > 1.0)) {
        refused.push({ index, verb, reason: `Mist ${p.mist} is outside safe bounds (0 to 1.0).` });
        return;
      }
      if (typeof p.aurora === 'number' && (!isFinite(p.aurora) || p.aurora < 0 || p.aurora > 1.0)) {
        refused.push({ index, verb, reason: `Aurora ${p.aurora} is outside safe bounds (0 to 1.0).` });
        return;
      }
      if (vl === 'mask' && typeof p.keep === 'number' && (!isFinite(p.keep) || p.keep < 0.1 || p.keep > 1.0)) {
        refused.push({ index, verb, reason: `Mask keep ${p.keep} is below the 0.1 legibility floor.` });
        return;
      }
    });
    return { ok: refused.length === 0, refused };
  }

  // ============================================================================
  // Keyword look matcher for Ask an agent / Summon.
  // ============================================================================
  const GENERIC_KW = new Set(['day', 'night', 'dark', 'warm', 'quiet', 'chart', 'sheet', 'plate', 'blue', 'clear', 'soft', 'calm', 'paper', 'evening', 'light', 'lights']);

  function matchLook(gid, query, agent) {
    const raw = CATALOG[gid];
    if (!Array.isArray(raw) || !raw.length) return null;
    const q = String(query || '').toLowerCase().trim();
    if (!q) return null;
    const pref = agent ? normAgent(agent) : null;

    let best = null;
    let bestScore = 0;

    for (const look of raw) {
      let score = 0;
      const nm = look.name.toLowerCase();
      if (q.includes(nm)) score += 100;
      const words = nm.split(/[\s-]+/).filter(w => w.length >= 3);
      for (const w of words) {
        if (new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(q)) {
          score += GENERIC_KW.has(w) ? 14 : 36;
        }
      }
      for (const kw of (look.keywords || [])) {
        const re = new RegExp('\\b' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
        if (re.test(q) || (kw.length >= 5 && q.includes(kw))) {
          score += GENERIC_KW.has(kw) ? 10 : 28;
        }
      }
      if (score > 0 && pref && look.agent === pref) score += 12;
      if (score > bestScore) {
        bestScore = score;
        best = look;
      }
    }
    return best ? resolveLook(best) : null;
  }

  AX.graphLooks = {
    MANNERS,
    AGENT_KEY,
    looksFor,
    forAgent,
    resolveLook,
    improvise,
    validateList,
    matchLook,
  };
})();
