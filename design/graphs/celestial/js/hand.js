// hand.js — the agent's hand on the plate.
//
// A sky has always been redrawn by whoever charted it: the same stars carry different figures in Bayer, Hevelius
// and Flamsteed. Here the stars (her records) and their relations stay fixed in the record; an agent may redraw the
// figures, rename constellations and asterisms, annotate the margin, change the plate's ink and light, dim or fold
// constellations, reorder the zodiac (saying so on the ecliptic), and frame, date and stage the view.
//
// Everything an agent does is a directive, shaped like a tool call, and every performance is a list of directives fed
// to one executor (window.graph.direct). Directive lists are generated from the corpus for whatever constellation is
// asked about; the three agents have three hands.

export const AGENTS = {
  claude: { name: 'Claude Code', short: 'Claude', glyph: 'Cl', ink: [[1.0, 0.66, 0.36], [0.62, 0.30, 0.05]], css: '#f0a464', cssChart: '#9c5a12', hand: 'the close reader' },
  codex: { name: 'Codex', short: 'Codex', glyph: 'Cx', ink: [[0.44, 0.74, 1.0], [0.08, 0.26, 0.58]], css: '#7cb8ff', cssChart: '#1f4e8c', hand: 'the philologist-engineer' },
  antigravity: { name: 'Antigravity', short: 'Antigravity', glyph: 'Ag', ink: [[1.0, 0.46, 0.62], [0.62, 0.10, 0.30]], css: '#ff7c9c', cssChart: '#9a1f45', hand: 'the associative researcher' },
};
export const AGENT_IDS = ['claude', 'codex', 'antigravity'];

export const VERBS = [
  ['order', 'composition', 'reorders the zodiac (by her years, by size, or by kinship); the ecliptic’s lettering changes to say so'],
  ['promote', 'composition', 'lifts one constellation (and any named companions) and lets the rest recede; nothing is hidden'],
  ['fold', 'composition', 'folds constellations below the horizon of attention: dimmed to a trace, never deleted, and counted on the plate'],
  ['ink', 'appearance', 'sets the plate’s condition (night or chart) and the tint of its sky; star colours are provenance and are refused'],
  ['light', 'appearance', 'sets exposure and bloom of the night plate; asking to recolour stars is refused'],
  ['weight', 'appearance', 'gives one kind of relation more weight and lets the others recede; the line language is kept'],
  ['redraw', 'figures', 'grows a new figure for a constellation from the agent’s own choice of its stars, in the agent’s ink and burin'],
  ['rename', 'figures', 'gives a constellation or an asterism the agent’s name for it; the record’s name stays beneath'],
  ['annotate', 'figures', 'writes a note in the margin of the plate, pinned to a star or constellation'],
  ['frame', 'camera', 'points the instrument: the whole plate, the opera glass on a constellation, or the telescope on a star'],
  ['epoch', 'time', 'sets the plate to a year (the sky fills to what she had written by then)'],
  ['horizon', 'camera', 'stands the viewer under the dome over Leith, turned so the target has risen'],
  ['pause', 'time', 'holds the plate still for a number of seconds (tempo)'],
  ['keep', 'keeping', 'keeps the current arrangement as a named view the owner can return to'],
  ['revert', 'keeping', 'takes every arrangement off the plate'],
];
const VERB_SET = new Set(VERBS.map((v) => v[0]));

const EMPTY = () => ({ fig: {}, names: {}, aster: {}, notes: [], ink: null, light: null, promote: null, fold: null, order: null, weight: null, agents: [] });
const clone = (o) => JSON.parse(JSON.stringify(o));

export function createHand(K) {
  // K: { A, g, T, sky, n, C, comm, clusterName, KINDS, TYPES, asterisms, bundles, reduceMotion,
  //      frame(spec,over), setEpoch(year,over), horizon(c), growFigure(c, plan, agent), describeView(), onChange() }
  const { g, T, sky, n, C, comm, clusterName, KINDS, TYPES } = K;
  const LIVE = Boolean(K.A && K.A.meta && K.A.meta.live);
  const minYear = LIVE && g.stats && g.stats.yearRange ? Math.min(0, g.stats.yearRange[0]) : 2011;
  const maxYear = LIVE && g.stats && g.stats.yearRange ? Math.max(2026, g.stats.yearRange[1], new Date().getFullYear()) : 2026;
  const motifIdOf = (c) => (c >= 0 && g.clusters[c] ? (g.clusters[c].motif || clusterName[c].toLowerCase()) : '');
  const clusterOf = (t) => {
    if (t == null) return -1;
    if (typeof t === 'number') return t;
    const q = String(t.motif ?? t.constellation ?? t).toLowerCase().replace(/[-_]/g, ' ');
    let c = g.clusters.findIndex((cl) => String(cl.motif || '').toLowerCase().replace(/[-_]/g, ' ') === q);
    if (c < 0) c = clusterName.findIndex((nm) => nm.toLowerCase() === q);
    if (c < 0) c = clusterName.findIndex((nm) => nm.toLowerCase().includes(q));
    return c;
  };
  const nodeOf = (ref) => { if (ref == null) return -1; if (typeof ref === 'number') return ref; return g.nodes.findIndex((nd) => nd.id === ref || nd.ref === ref); };
  const refOf = (i) => g.nodes[i].ref || g.nodes[i].id;
  const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

  // ---------------------------------------------------------------- per-constellation facts (from the corpus)
  const members = sky.members;
  const realOf = Array.from({ length: C }, (_, c) => members[c].filter((i) => g.nodes[i].ref));
  const kindCount = Array.from({ length: C }, () => new Array(KINDS.length).fill(0));
  for (let e = 0; e < sky.E; e++) { const a = comm[sky.src[e]]; if (a === comm[sky.dst[e]]) kindCount[a][T.edgeKind[e]]++; }
  const domKind = (c) => { const kc = kindCount[c]; if (!kc) return { k: 0, name: KINDS[0], pct: 0 }; let b = 0; for (let k = 1; k < kc.length; k++) if (kc[k] > kc[b]) b = k; const tot = kc.reduce((p, x) => p + x, 0) || 1; return { k: b, name: KINDS[b], pct: Math.round(100 * kc[b] / tot) }; };
  const strongest = (c) => { let b = -1, bv = -1; for (let d = 0; d < C; d++) if (d !== c && sky.affinity[c][d] > bv) { bv = sky.affinity[c][d]; b = d; } return b; };
  const between = (a, b) => { const x = K.bundles.find((bd) => (bd.a === a && bd.b === b) || (bd.a === b && bd.b === a)); return x ? x.n : 0; };
  const label = (i) => g.nodes[i].label.replace(/\*/g, '');
  const titlePart = (s) => { const k = s.indexOf(' — '); return (k >= 0 ? s.slice(k + 3) : s).replace(/[“”"]/g, '').trim(); };
  const normName = (s) => String(s || '').toLowerCase().replace(/[“”"'`’‘.,;:·—–-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const sameAsCluster = (s, c) => {
    const a = normName(s), b = normName(clusterName[c]);
    if (!a || a === b) return true;
    const cur = arr && arr.names && arr.names[c] ? normName(arr.names[c].name) : '';
    if (cur && a === cur) return true;
    // reject trivial scene titles like "Existence Doubtful · 1 · Existence Doubtful"
    const stripped = a.replace(new RegExp('\\b' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g'), '').replace(/\b\d+\b/g, '').trim();
    return stripped.length < 3;
  };
  const yearsOf = (c) => { const m = new Map(); for (const i of members[c]) m.set(T.nodeYear[i], (m.get(T.nodeYear[i]) || 0) + 1); return [...m.entries()].sort((a, b) => a[0] - b[0]); };
  const brightestReal = (c, k = 1) => realOf[c].slice().sort((a, b) => sky.mag[a] - sky.mag[b] || T.nodeWeight[b] - T.nodeWeight[a]).slice(0, k);
  const today = (LIVE && K.A.meta && K.A.meta.today && K.A.formatDate) ? K.A.formatDate(K.A.meta.today) : '19 Dec 2026';

  // Antigravity's names come from the trades it wanders into: optics, hydrography, survey
  const LEX = ['the Fresnel Lens', 'Isobath', 'the Caustic', 'Sounding Line', 'Parallax', 'the Halo of 22°', 'Refraction', 'the Tide-Gauge', 'Luminous Wake', 'the Bench Mark', 'Snell’s Window', 'the Plumb', 'Mirage', 'the Lead and Line', 'Fathom Five', 'the Theodolite', 'Ice-Blink', 'the Glory', 'Brocken Spectre', 'Dead Reckoning', 'the Datum Plane', 'Green Flash', 'Sun-Dog', 'the Moiré'];
  const agName = (seed) => LEX[hash(seed) % LEX.length];

  // Codex's names are philological & surveyor's atlas terms in plain language; catalogue codes stay in the errata log.
  const CODEX_LEX = {
    contains: ['the Ledger Table', 'the Holding Vault', 'the Folio Frame', 'the Compendium'],
    wrote: ['the Scriptorium', 'the Autograph Field', 'the Draftsman’s Arc', 'the Fair Copy'],
    annotates: ['the Marginalia', 'the Glossarium', 'the Scholiast’s Arc', 'the Rubric Table'],
    echoes: ['the Resonance Meridian', 'the Echoing Arc', 'the Double Chord', 'the Refraining Field'],
    cites: ['the Citation Index', 'the Witness Quadrant', 'the Reference Chain', 'the Concordance'],
    recalls: ['the Recollection Arc', 'the Memory Table', 'the Recall Meridian', 'the Commonplace'],
    drafts: ['the Folio Draft', 'the Working Plate', 'the Proof Sheet', 'the Revision Arc'],
    inferred: ['the Conjectural Arc', 'the Surmise Field', 'the Apparatus', 'the Gloss Field'],
    bridges: ['the Crossing Meridian', 'the Bridge Table', 'the Transverse Arc', 'the Span Field'],
  };
  const CODEX_NOUN = {
    contains: 'Folio', wrote: 'Script', annotates: 'Gloss', echoes: 'Resonance',
    cites: 'Witness', recalls: 'Recall', drafts: 'Draft', inferred: 'Surmise', bridges: 'Span',
  };
  const codexName = (c) => {
    const kc = domKind(c);
    const pool = CODEX_LEX[kc.name] || CODEX_LEX.echoes;
    const h = hash(motifIdOf(c) + ':' + kc.name);
    for (let k = 0; k < pool.length; k++) {
      const cand = pool[(h + k) % pool.length];
      if (!sameAsCluster(cand, c)) return cand;
    }
    return pool[0];
  };
  const cleanTitle = (raw) => {
    let s = titlePart(raw).split(/\s*·\s*/)[0].trim();
    if (/^(list|journal|note|photo|index card|pencil|highlight|question|voice memo|margin)\b/i.test(s)) return '';
    return s;
  };

  const nameFor = (agent, c) => {
    if (agent === 'claude') {
      const cands = brightestReal(c, 28);
      const works = cands.filter((i) => TYPES[T.nodeType[i]] === 'work');
      const nonMotif = cands.filter((i) => TYPES[T.nodeType[i]] !== 'motif' && TYPES[T.nodeType[i]] !== 'work');
      const pick = [...works, ...nonMotif, ...cands]
        .map((i) => cleanTitle(label(i)))
        .find((s) => s.length > 3 && s.length < 30 && !sameAsCluster(s, c));
      return pick ? `“${pick}”` : null;
    }
    if (agent === 'codex') return codexName(c);
    const nb = strongest(c); return `${agName(motifIdOf(c) + nb)}`;
  };

  // ---------------------------------------------------------------- the three hands, for five requests
  // Every request returns a list of directives computed from the data for the chosen constellation.
  const REQUESTS = {
    redraw: { words: 'redraw this constellation', any: true },
    light: { words: 'make it the subject', any: true },
    name: { words: 'name its asterisms', any: true },
    years: { words: 'show me its years', any: true },
    recompose: { words: 'recompose the whole plate', any: false },
    folio: { words: 'hand-rubricated vellum folio', any: false },
    twilight: { words: 'boreal twilight planisphere', any: false },
  };

  function request(agent, kind, target) {
    const c = clusterOf(target);
    const tgt = c >= 0 ? { motif: motifIdOf(c) } : null;
    const D = (verb, t, params, reason) => ({ agent, verb, target: t, params, reason });
    const out = [];
    const nm = c >= 0 ? clusterName[c] : '';
    const kc = c >= 0 ? domKind(c) : null;
    const nb = c >= 0 ? strongest(c) : -1;
    if (kind === 'redraw' && c >= 0) {
      if (agent === 'claude') {
        const r = realOf[c].length;
        const proposedName = nameFor('claude', c);
        out.push(D('frame', tgt, { power: 'mid', over: 1.6 }, `Framed ${nm}.`));
        out.push(D('redraw', tgt, { plan: 'serpent', through: 'her real records, in the order she wrote them', stars: Math.min(9, r) }, `Joined the brightest of its ${r} real records by date.`));
        if (proposedName && !sameAsCluster(proposedName, c)) out.push(D('rename', tgt, { name: proposedName }, 'Named from its brightest work, in her words.'));
        const tail = brightestReal(c, 9).sort((a, b) => T.nodeYear[a] - T.nodeYear[b]).pop();
        if (tail != null) out.push(D('annotate', { star: refOf(tail) }, { text: `${T.nodeYear[tail]}: least sure here—the date join is mine.` }, 'Marked lowest confidence at the tail.'));
        out.push(D('ink', null, { condition: 'night', tint: 'sepia' }, 'Warm candlelit night for close reading.'));
        out.push(D('light', null, { exposure: 1.16, bloom: 0.62 }, 'Lifted candlelit warmth for close reading.'));
      } else if (agent === 'codex') {
        const code = `${sky.abbr[c]}·${members[c].length} (${kc.pct}% ${kc.name})`;
        out.push(D('ink', null, { condition: 'chart', tint: 'cyanotype' }, 'Ink on paper for measurement.'));
        out.push(D('frame', tgt, { power: 'mid', over: 1.2 }, `Framed ${nm}.`));
        out.push(D('redraw', tgt, { plan: 'survey', through: 'the 16 brightest stars, minimum spanning frame', stars: 16 }, `Minimum spanning frame over the 16 brightest of ${members[c].length} stars.`));
        out.push(D('rename', tgt, { name: nameFor('codex', c) }, `Catalogue key ${code}; named for its dominant relation.`));
        out.push(D('weight', null, { kind: kc.name, emphasis: 1.7 }, `Weighted ${kc.name} (${kindCount[c][kc.k]} internal relations).`));
      } else {
        out.push(D('light', null, { exposure: 1.14, bloom: 0.76, stars: 'violet' }, 'Brighter, with violet stars.'));
        out.push(D('frame', tgt, { power: 'mid', over: 2.2 }, `Swung over to ${nm}.`));
        out.push(D('redraw', tgt, { plan: 'comet', toward: nb >= 0 ? motifIdOf(nb) : null }, nb >= 0 ? `Tail streams toward ${clusterName[nb]} (${between(c, nb)} shared relations).` : 'Drawn as a comet.'));
        out.push(D('rename', tgt, { name: nameFor('antigravity', c) }, `Borrowed name: ${nameFor('antigravity', c)}.`));
        if (nb >= 0) out.push(D('promote', tgt, { with: [motifIdOf(nb)], others: 0.45 }, `Kept ${clusterName[nb]} lit beside it.`));
      }
    } else if (kind === 'light' && c >= 0) {
      if (agent === 'claude') {
        out.push(D('promote', tgt, { others: 0.50 }, `${nm} forward; the rest dimmed, not gone.`));
        out.push(D('ink', null, { condition: 'night', tint: 'sepia' }, 'Warm candlelit sky.'));
        out.push(D('light', null, { exposure: 1.18, bloom: 0.64 }, 'Warm candlelit exposure.'));
        out.push(D('frame', tgt, { power: 'mid', over: 1.8 }, `Framed ${nm} at the opera glass.`));
        const b = brightestReal(c, 1)[0];
        if (b != null) out.push(D('annotate', { star: refOf(b) }, { text: `Start here: ${titlePart(label(b))}.` }, 'First record to read.'));
      } else if (agent === 'codex') {
        out.push(D('promote', tgt, { others: 0.28 }, `${nm}: ${members[c].length} stars, ${realOf[c].length} real.`));
        out.push(D('weight', null, { kind: kc.name, emphasis: 1.8 }, `${kc.name}: ${kc.pct}% of its internal relations.`));
        out.push(D('ink', null, { condition: 'chart', tint: 'cyanotype' }, 'Chart condition.'));
        out.push(D('frame', tgt, { power: 'mid', over: 1.0 }, 'Framed.'));
      } else {
        out.push(D('promote', tgt, { with: nb >= 0 ? [motifIdOf(nb)] : [], others: 0.2 }, nb >= 0 ? `${nm} and ${clusterName[nb]} (${between(c, nb)} shared relations).` : `${nm}.`));
        out.push(D('light', null, { exposure: 1.14, bloom: 0.74 }, 'Crisp violet glow.'));
        out.push(D('ink', null, { condition: 'night', tint: 'violet' }, 'Amethyst night.'));
        out.push(D('horizon', tgt, {}, LIVE ? `Horizon dome with ${nm} risen.` : `Dome over Leith with ${nm} risen.`));
      }
    } else if (kind === 'name' && c >= 0) {
      const asts = (K.asterisms[c] || []).slice(0, 7);
      out.push(D('frame', tgt, { power: 'mid', over: agent === 'antigravity' ? 2 : 1.4 }, `Framed ${nm}’s asterisms.`));
      for (const a of asts) {
        const head = a.head, kn = KINDS[a.dom];
        let name = null, pickedLabel = cleanTitle(label(head));
        if (agent === 'claude') {
          let srcNode = head;
          if (!pickedLabel || sameAsCluster(pickedLabel, c)) {
            const alt = a.members
              .filter((i) => g.nodes[i].ref && TYPES[T.nodeType[i]] !== 'motif' && cleanTitle(label(i)) && !sameAsCluster(cleanTitle(label(i)), c))
              .sort((x, y) => (TYPES[T.nodeType[x]] === 'work' ? -1 : 0) - (TYPES[T.nodeType[y]] === 'work' ? -1 : 0) || sky.mag[x] - sky.mag[y] || T.nodeWeight[y] - T.nodeWeight[x])[0];
            if (alt == null) continue;
            srcNode = alt;
            pickedLabel = cleanTitle(label(srcNode));
          }
          const base = pickedLabel.split(/[,.(:;·]/)[0].trim().slice(0, 24);
          if (!base || base.length < 3 || sameAsCluster(base, c)) continue;
          name = `the ${base} group`;
          pickedLabel = base;
        } else if (agent === 'codex') name = `${K.greekOf(head)} ${CODEX_NOUN[kn] || 'Field'} (${a.members.length})`;
        else name = agName(refOf(head));
        const codexCode = `${K.greekOf(head)}-${sky.abbr[c]} · ${a.members.length} stars, ${a.pct}% ${kn}.`;
        out.push(D('rename', { asterism: refOf(head) }, { name }, agent === 'claude' ? `Named for ${pickedLabel}.` : agent === 'codex' ? codexCode : `Named ${name}.`));
      }
      if (agent === 'codex') out.push(D('weight', null, { kind: KINDS[asts[0] ? asts[0].dom : 0], emphasis: 1.5 }, 'Weighted the dominant kind.'));
      if (agent === 'antigravity') out.push(D('light', null, { bloom: 0.72, exposure: 1.1 }, 'Brighter for legibility.'));
    } else if (kind === 'years' && c >= 0) {
      const ys = yearsOf(c);
      if (!ys.length) return out;
      let stops;
      if (agent === 'claude') { const b = brightestReal(c, 1)[0]; stops = [ys[0][0], b != null ? T.nodeYear[b] : ys[Math.floor(ys.length / 2)][0], maxYear]; }
      else if (agent === 'codex') stops = ys.map((y) => y[0]);
      else { const j = ys.map((y, k) => [y[0], y[1] - (k ? ys[k - 1][1] : 0)]).sort((a, b) => b[1] - a[1]).slice(0, 3).map((y) => y[0]).sort((a, b) => a - b); stops = [...j, maxYear]; }
      stops = [...new Set(stops)];
      out.push(D('frame', tgt, { power: 'mid', over: 1.4 }, `${nm}, from ${ys[0][0]}.`));
      let cum = 0; const cumBy = new Map(); for (const [y, k] of ys) { cum += k; cumBy.set(y, cum); }
      for (const y of stops) {
        const have = [...cumBy.entries()].filter(([yy]) => yy <= y).pop();
        out.push(D('epoch', null, { year: y, over: agent === 'codex' ? 0.6 : 1.2 }, `${y}: ${have ? have[1] : 0} of ${members[c].length} stars.`));
        if (agent !== 'codex') {
          const rec = realOf[c].filter((i) => T.nodeYear[i] === y).sort((a, b) => sky.mag[a] - sky.mag[b])[0];
          if (rec != null) out.push(D('annotate', { star: refOf(rec) }, { text: `${y} · ${titlePart(label(rec))}` }, agent === 'claude' ? 'Written that year.' : 'The year it jumped.'));
        }
        out.push(D('pause', null, { for: agent === 'codex' ? 0.9 : agent === 'claude' ? 3.2 : 2.0 }, ''));
      }
    } else if (kind === 'recompose') {
      if (agent === 'claude') {
        out.push(D('frame', null, { power: 'far', over: 1.4 }, 'The whole plate.'));
        out.push(D('ink', null, { condition: 'night', tint: 'sepia' }, 'Kept her years on the ecliptic; warmed the plate to amber-vellum night.'));
        out.push(D('light', null, { exposure: 1.22, bloom: 0.68 }, 'Candlelit warmth across the plate.'));
        if (sky.pole >= 0) out.push(D('annotate', { motif: motifIdOf(sky.pole) }, { text: LIVE ? 'Kept the order on the ecliptic; warmed only the light.' : 'Kept her years on the ecliptic; warmed only the light.' }, 'Declined to reorder the ecliptic.'));
      } else if (agent === 'codex') {
        out.push(D('frame', null, { power: 'far', over: 1.0 }, 'The whole plate.'));
        out.push(D('ink', null, { condition: 'chart', tint: 'cyanotype' }, 'Chart condition.'));
        out.push(D('order', null, { by: 'size', over: 2.4 }, 'Ordered the zodiac by star count, largest first.'));
        const small = [...Array(C).keys()].filter((d) => d !== sky.pole).sort((a, b) => members[a].length - members[b].length).slice(0, 4);
        if (small.length) out.push(D('fold', { motifs: small.map(motifIdOf) }, { to: 0.12 }, `Folded the ${small.length} smallest (${small.map((d) => members[d].length).join(', ')} stars).`));
      } else {
        out.push(D('frame', null, { power: 'far', over: 1.6 }, 'The whole plate.'));
        out.push(D('order', null, { by: 'kin', over: 2.8 }, 'Ordered the zodiac by shared relations.'));
        out.push(D('ink', null, { condition: 'night', tint: 'violet' }, 'Deep amethyst-indigo night.'));
        out.push(D('light', null, { exposure: 1.12, bloom: 0.72 }, 'Crisp jewel contrast.'));
        const top = K.bundles[0]; if (top) out.push(D('promote', { motif: motifIdOf(top.a) }, { with: [motifIdOf(top.b)], others: 0.5 }, `${clusterName[top.a]} and ${clusterName[top.b]} share ${top.n} relations.`));
      }
    } else if (kind === 'folio') {
      out.push(D('frame', null, { power: 'far', over: 1.2 }, 'Whole plate as a hand-rubricated vellum folio.'));
      out.push(D('ink', null, { condition: 'chart', tint: 'vellum', plate: 'folio', depth: 0.72 }, 'Warm laid vellum paper, copperplate bevel, and vermilion-gilt rim.'));
      out.push(D('weight', null, { kind: 'echoes', emphasis: 1.45 }, 'Gave echoes a gentle ink emphasis across the folio.'));
    } else if (kind === 'twilight') {
      out.push(D('frame', null, { power: 'far', over: 1.4 }, 'Whole plate as a nautical twilight planisphere.'));
      out.push(D('ink', null, { condition: 'night', tint: 'boreal', plate: 'astrolabe', weather: 'aurora', depth: 0.85, projection: 'stereographic' }, 'Obsidian-teal astronomical dusk, boreal airglow, oxidized silver rim, and stereographic lens curvature.'));
      out.push(D('light', null, { exposure: 1.16, bloom: 0.70 }, 'Crisp twilight starlight and soft optical bloom.'));
    }
    return out;
  }

  // ---------------------------------------------------------------- the executor
  let arr = EMPTY();
  const base = EMPTY();
  const log = [];                // { d, words, refused, snap, view, batch }
  let queue = [], wait = 0, cursor = -1, batchSeq = 0;   // cursor: the log index being shown (-1 = latest)
  let proposal = null;           // { agent, snap, from, reason, preBatchesLen, preView }
  let baseView = null, lastBaseView = null, lastRevertMs = -1e9;
  const activeBatches = [];      // stack of { bid, preView, preArr, logFrom }
  const views = (() => { try { return JSON.parse(localStorage.getItem('uranographia.views') || '[]'); } catch (e) { return []; } })();

  const who = (a) => (AGENTS[a] ? AGENTS[a].name : a === 'owner' ? 'The owner' : a);
  const touch = (agent) => { if (AGENTS[agent] && !arr.agents.includes(agent)) arr.agents.push(agent); arr.lead = agent; };

  function words(d) {
    const a = who(d.agent), c = clusterOf(d.target), nm = c >= 0 ? clusterName[c] : 'the plate', p = d.params || {};
    switch (d.verb) {
      case 'order': return `${a} reordered the zodiac ${p.by === 'year' ? 'back into the order of her years' : p.by === 'size' ? 'by size' : 'by kinship'}`;
      case 'promote': return `${a} brought ${nm}${p.with && p.with.length ? ' and ' + p.with.map((m) => clusterName[clusterOf(m)]).join(', ') : ''} forward`;
      case 'fold': return `${a} folded ${(d.target.motifs || []).length} constellations below the horizon of attention`;
      case 'ink': {
        const extras = [p.tint, p.plate, p.weather, p.projection && p.projection !== 'equidistant' ? p.projection : null].filter(Boolean);
        return `${a} inked the plate as ${p.condition === 'chart' ? 'a chart' : 'a night'}${extras.length ? ', ' + extras.join(' · ') : ''}`;
      }
      case 'light': return `${a} set the light (exposure ${p.exposure ?? '—'}, bloom ${p.bloom ?? '—'})`;
      case 'weight': return `${a} gave ${p.kind} more weight`;
      case 'redraw': return `${a} redrew ${nm} as a ${p.plan === 'serpent' ? 'serpent through her records' : p.plan === 'survey' ? 'surveyor’s frame' : 'comet'}`;
      case 'rename': return d.target && d.target.asterism ? `${a} named an asterism ${p.name}` : `${a} renamed ${nm} ${p.name}`;
      case 'annotate': return `${a} noted: “${p.text}”`;
      case 'frame': return `${a} framed ${c >= 0 ? nm : 'the whole plate'}${p.power ? ' at ' + ({ far: 'the naked eye', mid: 'the opera glass', near: 'the telescope' }[p.power] || p.power) : ''}`;
      case 'epoch': return `${a} set the plate to ${p.year}`;
      case 'horizon': return `${a} stood the plate under the dome with ${nm} risen`;
      case 'pause': return `${a} held still ${p.for} s`;
      case 'keep': return `${a} kept this as “${p.name}”`;
      case 'revert': return `${a} took every arrangement off the plate`;
      default: return `${a}: ${d.verb}`;
    }
  }

  // pure check: would this directive be refused? (used by postMessage bridge and apply)
  function checkDirective(d) {
    if (!d || typeof d !== 'object' || !VERB_SET.has(d.verb)) return `There is no verb “${d && d.verb}” in this atlas.`;
    const p = d.params || {}, c = clusterOf(d.target);
    const needC = ['promote', 'redraw'].includes(d.verb) || (d.verb === 'rename' && !(d.target && d.target.asterism));
    if (needC && c < 0) return 'No such constellation in this sky.';
    switch (d.verb) {
      case 'order': if (!['year', 'size', 'kin'].includes(p.by)) return 'Order must be by year, size or kin.'; break;
      case 'fold': { const cs = ((d.target && d.target.motifs) || []).map(clusterOf).filter((x) => x >= 0 && x !== sky.pole); if (!cs.length) return 'Nothing eligible to fold.'; break; }
      case 'ink':
        if (p.stars) return 'Star colour encodes provenance and cannot be changed.';
        if (p.projection && !['equidistant', 'stereographic'].includes(p.projection)) return `Unknown projection “${p.projection}”.`;
        break;
      case 'light': if (p.stars) return `Light set, but “stars: ${p.stars}” refused: star colour encodes provenance.`; break;
      case 'weight': if (KINDS.indexOf(p.kind) < 0) return `No relation kind “${p.kind}”.`; break;
      case 'redraw': if (!['serpent', 'survey', 'comet'].includes(p.plan)) return 'A figure plan must be serpent, survey or comet.'; break;
      case 'rename':
        if (!p.name) return 'A name is needed.';
        if (d.target && d.target.asterism) { if (nodeOf(d.target.asterism) < 0) return 'No such star.'; }
        else { const cur = arr.names[c] ? arr.names[c].name : clusterName[c]; if (normName(p.name) === normName(cur)) return 'Constellation already bears that name.'; }
        break;
      case 'annotate': {
        const i = d.target && d.target.star ? nodeOf(d.target.star) : -1; const cc = i >= 0 ? comm[i] : c;
        if (i < 0 && cc < 0) return 'A note must be pinned to a star or constellation.';
        break;
      }
    }
    return null;
  }
  function previewRefusals(list) {
    const arrList = Array.isArray(list) ? list : [list];
    const refused = [];
    arrList.forEach((d, index) => {
      const reason = checkDirective(d);
      if (reason) refused.push({ index, verb: String((d && d.verb) || ''), reason });
    });
    return refused;
  }
  // true when a directive would change nothing on the current plate
  function isNoOp(d, state) {
    if (!d) return true;
    const p = d.params || {}, c = clusterOf(d.target);
    switch (d.verb) {
      case 'rename': {
        if (!p.name) return true;
        if (d.target && d.target.asterism) {
          const h = nodeOf(d.target.asterism);
          if (h < 0) return true;
          const cur = state.aster[h] ? state.aster[h].name : '';
          return Boolean(cur && normName(cur) === normName(p.name));
        }
        if (c < 0) return true;
        const cur = state.names[c] ? state.names[c].name : clusterName[c];
        return normName(p.name) === normName(cur) || (!state.names[c] && normName(p.name) === normName(clusterName[c]));
      }
      case 'redraw':
        return c >= 0 && Boolean(state.fig[c] && state.fig[c].agent === d.agent && state.fig[c].plan === p.plan);
      case 'order':
        return (state.order ? state.order.by : 'year') === p.by;
      case 'ink': {
        if (p.stars) return false;
        const cond = p.condition === 'chart' ? 1 : p.condition === 'night' ? 0 : null;
        return Boolean(
          state.ink
          && state.ink.condition === cond
          && (state.ink.tint || null) === (p.tint || null)
          && (state.ink.plate || null) === (p.plate || null)
          && (state.ink.weather || null) === (p.weather || null)
          && (state.ink.projection || null) === (p.projection || null)
          && Math.abs((state.ink.depth ?? 0) - (p.depth ?? 0)) < 1e-3
        );
      }
      case 'light': {
        if (p.stars) return false;
        const exp = Math.max(0.5, Math.min(1.6, p.exposure ?? 1));
        const bl = Math.max(0, Math.min(1.2, p.bloom ?? 0.5));
        return Boolean(state.light && Math.abs(state.light.exposure - exp) < 1e-3 && Math.abs(state.light.bloom - bl) < 1e-3);
      }
      case 'weight': {
        const k = KINDS.indexOf(p.kind);
        const em = Math.max(1, Math.min(2.2, p.emphasis ?? 1.6));
        return Boolean(state.weight && state.weight.kind === k && Math.abs(state.weight.emphasis - em) < 1e-3);
      }
      case 'promote': {
        if (c < 0) return true;
        const cs = [c, ...(p.with || []).map(clusterOf).filter((x) => x >= 0)];
        const oth = Math.max(0.12, Math.min(1, p.others ?? 0.4));
        return Boolean(state.promote && state.promote.cs.length === cs.length && state.promote.cs.every((x, k) => x === cs[k]) && Math.abs(state.promote.others - oth) < 1e-3);
      }
      default: return false;
    }
  }

  // apply one directive; returns { dur, refused }
  function apply(d, instant = false) {
    if (!d || !VERB_SET.has(d.verb)) return { dur: 0, refused: `There is no verb “${d && d.verb}” in this atlas.` };
    const p = d.params || {}, c = clusterOf(d.target), fast = instant || K.reduceMotion;
    const over = fast ? 0 : (p.over ?? 0);
    const needC = ['promote', 'redraw'].includes(d.verb) || (d.verb === 'rename' && !(d.target && d.target.asterism));
    if (needC && c < 0) return { dur: 0, refused: 'No such constellation in this sky.' };
    switch (d.verb) {
      case 'order': {
        if (!['year', 'size', 'kin'].includes(p.by)) return { dur: 0, refused: 'Order must be by year, size or kin.' };
        touch(d.agent); arr.order = p.by === 'year' ? null : { agent: d.agent, by: p.by }; return { dur: fast ? 0 : (p.over ?? 2.4) };
      }
      case 'promote': touch(d.agent); arr.promote = { agent: d.agent, cs: [c, ...(p.with || []).map(clusterOf).filter((x) => x >= 0)], others: Math.max(0.12, Math.min(1, p.others ?? 0.4)) }; return { dur: fast ? 0 : 0.8 };
      case 'fold': { const cs = ((d.target && d.target.motifs) || []).map(clusterOf).filter((x) => x >= 0 && x !== sky.pole); if (!cs.length) return { dur: 0, refused: 'Nothing eligible to fold.' }; touch(d.agent); arr.fold = { agent: d.agent, cs, to: Math.max(0.06, p.to ?? 0.12) }; return { dur: fast ? 0 : 0.8 }; }
      case 'ink': {
        if (p.stars) return { dur: 0, refused: 'Star colour encodes provenance and cannot be changed.' };
        if (p.projection && !['equidistant', 'stereographic'].includes(p.projection)) return { dur: 0, refused: `Unknown projection “${p.projection}”.` };
        touch(d.agent);
        arr.ink = {
          agent: d.agent,
          condition: p.condition === 'chart' ? 1 : p.condition === 'night' ? 0 : null,
          tint: p.tint || null,
          plate: p.plate || null,
          weather: p.weather || null,
          projection: p.projection || null,
          depth: p.depth != null ? Math.max(0, Math.min(1, Number(p.depth) || 0)) : 0,
        };
        return { dur: fast ? 0 : 0.65 };
      }
      case 'light': {
        touch(d.agent);
        arr.light = { agent: d.agent, exposure: Math.max(0.5, Math.min(1.6, p.exposure ?? 1)), bloom: Math.max(0, Math.min(1.2, p.bloom ?? 0.5)) };
        if (p.stars) return { dur: fast ? 0 : 0.3, refused: `Light set, but “stars: ${p.stars}” refused: star colour encodes provenance.` };
        return { dur: fast ? 0 : 0.6 };
      }
      case 'weight': { const k = KINDS.indexOf(p.kind); if (k < 0) return { dur: 0, refused: `No relation kind “${p.kind}”.` }; touch(d.agent); arr.weight = { agent: d.agent, kind: k, emphasis: Math.max(1, Math.min(2.2, p.emphasis ?? 1.6)) }; return { dur: fast ? 0 : 0.5 }; }
      case 'redraw': {
        if (!['serpent', 'survey', 'comet'].includes(p.plan)) return { dur: 0, refused: 'A figure plan must be serpent, survey or comet.' };
        touch(d.agent); arr.fig[c] = { agent: d.agent, plan: p.plan, toward: p.toward ? clusterOf(p.toward) : -1 };
        K.growFigure(c, arr.fig[c]); return { dur: fast ? 0 : 1.4 };
      }
      case 'rename': {
        if (!p.name) return { dur: 0, refused: 'A name is needed.' };
        if (d.target && d.target.asterism) {
          const h = nodeOf(d.target.asterism); if (h < 0) return { dur: 0, refused: 'No such star.' };
          touch(d.agent); arr.aster[h] = { agent: d.agent, name: String(p.name).slice(0, 48) };
        } else {
          const cur = arr.names[c] ? arr.names[c].name : clusterName[c];
          if (normName(p.name) === normName(cur)) return { dur: 0, refused: 'Constellation already bears that name.' };
          touch(d.agent); arr.names[c] = { agent: d.agent, name: String(p.name).slice(0, 40) };
        }
        return { dur: fast ? 0 : 0.5 };
      }
      case 'annotate': {
        const i = d.target && d.target.star ? nodeOf(d.target.star) : -1; const cc = i >= 0 ? comm[i] : c;
        if (i < 0 && cc < 0) return { dur: 0, refused: 'A note must be pinned to a star or constellation.' };
        touch(d.agent); arr.notes.push({ agent: d.agent, i, c: cc, text: String(p.text || '').slice(0, 160) }); if (arr.notes.length > 8) arr.notes.shift();
        return { dur: fast ? 0 : 0.8 };
      }
      case 'frame': K.frame({ c, star: d.target && d.target.star ? nodeOf(d.target.star) : -1, power: p.power || 'mid' }, over, fast); return { dur: over };
      case 'epoch': { const y = Math.max(minYear, Math.min(maxYear, Math.round(p.year ?? maxYear))); K.setEpoch(y, over); return { dur: over }; }
      case 'horizon': K.horizon(c, fast); return { dur: fast ? 0 : 2.2 };
      case 'pause': return { dur: fast ? 0 : Math.max(0, Math.min(20, p.for || 1)) };
      case 'keep': { const v = { name: String(p.name || `view ${views.length + 1}`), by: d.agent, at: today, arr: clone(arr), cam: K.cameraState() }; views.push(v); try { localStorage.setItem('uranographia.views', JSON.stringify(views)); } catch (e) {} return { dur: 0 }; }
      case 'revert': {
        const restoreTo = baseView;
        arr = EMPTY();
        cursor = -1;
        proposal = null;
        activeBatches.length = 0;
        if (restoreTo) { lastBaseView = restoreTo; baseView = null; }
        lastRevertMs = performance.now();
        K.revertLook(restoreTo, !!instant);
        return { dur: 0 };
      }
    }
    return { dur: 0 };
  }

  function ensureBatchRecorded(bid, preView, preArr, isReplay) {
    if (activeBatches.length && activeBatches[activeBatches.length - 1].bid === bid) return;
    if (baseView === null) {
      baseView = (isReplay && lastBaseView && (performance.now() - lastRevertMs) < 1200) ? lastBaseView : preView;
    }
    activeBatches.push({ bid, preView, preArr, logFrom: log.length });
  }

  function direct(list, opts = {}) {
    if (!Array.isArray(list)) list = [list];
    if (opts.now || opts.instant) { queue = []; wait = 0; }
    const bid = ++batchSeq;
    const isPureRevert = list.length === 1 && list[0] && list[0].verb === 'revert';
    if (isPureRevert) {
      queue = []; wait = 0;
      const d = list[0];
      const r = apply(d, !!opts.instant);
      log.push({ d, words: words(d), refused: r.refused || null, snap: clone(arr), view: lastBaseView, proposal: false, batch: bid });
      K.onChange({ instant: !!opts.instant, manual: true });
      return { queued: 0, applied: 1, verbs: VERBS.map((v) => v[0]) };
    }
    const refused = previewRefusals(list);
    const refIdx = new Set(refused.map((r) => r.index));
    const hasUndoable = list.some((d, idx) => d && !refIdx.has(idx) && d.verb !== 'revert' && d.verb !== 'keep' && d.verb !== 'pause');
    if (opts.instant) {
      if (cursor >= 0) { arr = clone(log[cursor].snap); cursor = -1; }
      if (hasUndoable) ensureBatchRecorded(bid, K.cameraState(), clone(arr), true);
      for (const d of list) {
        const r = apply(d, true);
        log.push({ d, words: words(d), refused: r.refused || null, snap: clone(arr), view: K.cameraState(), proposal: !!d.proposal, batch: bid });
      }
      K.onChange({ instant: true });
      return { queued: 0, applied: list.length, verbs: VERBS.map((v) => v[0]) };
    }
    const startNow = !busy();
    const preViewNow = startNow ? K.cameraState() : null;
    if (hasUndoable && startNow) {
      if (cursor >= 0) { arr = clone(log[cursor].snap); cursor = -1; }
      ensureBatchRecorded(bid, preViewNow, clone(arr), false);
    }
    for (const d of list) queue.push({ d, batch: bid, hasUndoable });
    cursor = -1;
    K.onChange();
    return { queued: list.length, verbs: VERBS.map((v) => v[0]) };
  }
  function tick(dt) {
    if (wait > 0) { wait -= dt; return; }
    while (queue.length && wait <= 0) {
      const item = queue.shift();
      const d = item.d || item, bid = item.batch || 0;
      if (cursor >= 0) { arr = clone(log[cursor].snap); cursor = -1; }
      if (item.hasUndoable) ensureBatchRecorded(bid, K.cameraState(), clone(arr), false);
      const r = apply(d, false);
      log.push({ d, words: words(d), refused: r.refused || null, snap: clone(arr), view: K.cameraState(), proposal: !!d.proposal, batch: bid });
      wait = r.dur;
      K.onChange();
    }
  }
  const busy = () => queue.length > 0 || wait > 0;

  // ---------------------------------------------------------------- the record of what was done
  function stepTo(k) {
    if (k < 0 || k >= log.length) return false;
    queue = []; wait = 0; proposal = null;
    cursor = k; arr = clone(log[k].snap); regrow();
    if (!arr.agents.length) {
      const restoreTo = baseView || log[k].view;
      activeBatches.length = 0;
      if (restoreTo) { lastBaseView = restoreTo; baseView = null; }
      K.revertLook(restoreTo, false);
    } else if (log[k].view) {
      K.restoreCamera(log[k].view, false);
    }
    K.onChange({ manual: true });
    return true;
  }
  function stepBack() {
    if (!activeBatches.length) return { ok: false, empty: true, message: 'Nothing to step back.' };
    queue = []; wait = 0; proposal = null;
    const b = activeBatches.pop();
    arr = clone(b.preArr);
    cursor = activeBatches.length ? Math.max(-1, b.logFrom - 1) : -1;
    regrow();
    if (!activeBatches.length) {
      const restoreTo = baseView || b.preView;
      lastBaseView = restoreTo;
      baseView = null;
      K.revertLook(restoreTo, false);
    } else {
      K.restoreCamera(b.preView, false);
    }
    K.onChange({ manual: true });
    return { ok: true, empty: false };
  }
  function revertAll(opts = {}) {
    queue = []; wait = 0;
    direct([{ agent: 'owner', verb: 'revert', target: null, params: {}, reason: 'Back to the plate as the record has it.' }], opts);
  }
  function regrow() { for (const c of Object.keys(arr.fig)) K.growFigure(+c, arr.fig[c]); }
  function loadView(k) {
    const v = views[k]; if (!v) return;
    queue = []; wait = 0; proposal = null;
    const bid = ++batchSeq;
    ensureBatchRecorded(bid, K.cameraState(), clone(arr), false);
    arr = clone(v.arr); regrow(); K.restoreCamera(v.cam, false);
    log.push({ d: { agent: 'owner', verb: 'keep', target: null, params: { name: v.name }, reason: 'returned to a kept view' }, words: `The owner returned to “${v.name}”`, refused: null, snap: clone(arr), view: v.cam, batch: bid });
    K.onChange({ manual: true });
  }

  // ---------------------------------------------------------------- unasked initiative (ambient)
  function propose(agent, c) {
    const kinds = ['redraw', 'name', 'light'];
    const start = hash(agent + c + log.length) % kinds.length;
    for (let t = 0; t < kinds.length; t++) {
      const kind = kinds[(start + t) % kinds.length];
      const list = request(agent, kind, c)
        .filter((d) => !['frame', 'horizon', 'pause', 'epoch'].includes(d.verb))
        .filter((d) => !isNoOp(d, arr))
        .map((d) => ({ ...d, proposal: true }));
      // skip any proposal that changes nothing substantive on the plate
      const substantive = list.filter((d) => !checkDirective(d) && !['pause'].includes(d.verb));
      if (!substantive.length) continue;
      proposal = { agent, c, kind, snap: clone(arr), from: log.length, preBatchesLen: activeBatches.length, preBaseView: baseView, reason: (substantive.find((d) => d.verb === 'redraw' || d.verb === 'promote' || d.verb === 'rename') || substantive[0]).reason };
      direct(list);
      return proposal;
    }
    return null;
  }
  function keepProposal() { if (!proposal) return; for (let k = proposal.from; k < log.length; k++) log[k].proposal = false; proposal = null; K.onChange(); }
  function dismissProposal() {
    if (!proposal) return;
    arr = proposal.snap;
    log.splice(proposal.from);
    activeBatches.length = proposal.preBatchesLen;
    baseView = proposal.preBaseView;
    regrow(); proposal = null; queue = []; wait = 0; K.onChange();
  }

  // ---------------------------------------------------------------- what the agent is given
  function describe() {
    const v = K.describeView();
    const L = [];
    L.push(`# Uranographia — the plate as an agent receives it (${today})`);
    L.push(`stars ${n} (real ${realOf.reduce((s, r) => s + r.length, 0)}) · relations ${sky.E} · constellations ${C} · epoch ${v.epoch}`);
    L.push(`view: ${v.instrument}${v.on >= 0 ? ' on ' + clusterName[v.on] : ''} · ${v.theme} · ${v.dome ? (LIVE ? 'horizon dome' : 'dome over Leith') : 'plate'} · decoration ${v.deco ? 'on' : 'off'}`);
    if (v.sel >= 0) L.push(`selected: ${K.greekOf(v.sel)} ${sky.abbr[comm[v.sel]]} “${label(v.sel)}” · ${TYPES[T.nodeType[v.sel]]}${LIVE ? '' : ` · ${g.nodes[v.sel].ref ? 'real' : 'generated'}`} · ${T.nodeDegree[v.sel]} relations`);
    L.push(LIVE ? 'constellations (name | id | stars/real | year | in view | strongest neighbour | arranged by):' : 'constellations (name | motif | stars/real | since | in view | strongest neighbour | arranged by):');
    const order = [...Array(C).keys()].sort((a, b) => members[b].length - members[a].length);
    for (const c of order) {
      const nb = strongest(c), ar = [arr.fig[c] && 'figure:' + arr.fig[c].agent, arr.names[c] && 'name:' + arr.names[c].agent].filter(Boolean).join(' ');
      const yrDisp = LIVE && sky.since[c] < 0 ? `${Math.abs(sky.since[c])} BC` : sky.since[c];
      L.push(`  ${clusterName[c]} | ${motifIdOf(c)} | ${members[c].length}/${realOf[c].length} | ${yrDisp} | ${v.inView[c] ? 'yes' : '—'} | ${nb >= 0 ? clusterName[nb] + ' ' + between(c, nb) : '—'} | ${ar || '—'}`);
    }
    const kt = new Array(KINDS.length).fill(0); for (let e = 0; e < sky.E; e++) kt[T.edgeKind[e]]++;
    L.push('relation kinds: ' + KINDS.map((k, i) => `${k} ${kt[i]}`).join(' · '));
    L.push(`arrangement: ${log.length} directives by ${arr.agents.map(who).join(', ') || 'no one'}${arr.order ? ' · zodiac by ' + arr.order.by : ''}${arr.ink ? ' · ink ' + (arr.ink.tint || '') : ''}`);
    L.push('verbs: ' + VERBS.map((x) => x[0]).join(' '));
    L.push(LIVE ? 'rules: never add, delete or invent a star or relation; star colour is provenance and position on the ecliptic is the years — an order directive must be shown on the ecliptic.' : 'rules: never add, delete or invent a star or relation; star colour is provenance and position on the ecliptic is her years — an order directive must be shown on the ecliptic.');
    return L.join('\n');
  }

  return {
    direct, tick, busy, request, REQUESTS, propose, keepProposal, dismissProposal, stepTo, stepBack, revertAll, loadView, describe, words, previewRefusals, isNoOp,
    get arr() { return arr; }, base, get baseView() { return baseView; }, get log() { return log; }, get cursor() { return cursor; }, get proposal() { return proposal; }, views,
    clusterOf, nodeOf, nameFor, domKind, strongest, realOf, motifIdOf,
  };
}
