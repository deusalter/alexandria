/* A composition: how one of the graphs looks, made up by an agent out of its own colours and formulas (formula.js).

     { graph: 'murmuration', title: 'Embers over a cold estuary',
       colours: { ash: '#3b3f46', ember: '#ff7a2f' },
       names: { heat: '(1 - read)^2' },
       bird: { colour: 'mix(ash, ember, heat)', light: 'heat' },
       sky: { colour: '...' } }

   PARTS says what can be said about each graph and what is true there. compose() reads a composition and writes the
   shader for each part; the graph puts it where its own drawing says MADE_BIRD, MADE_SKY and so on. */
import { read, check, glsl, value, fromLight, toLight, GLSL, FormulaError } from './formula.js';

const FASTEST = 3; // beats a second: more than that flashes
const time = { kind: 'number', rate: 1, most: 1000 };
/* name: [what it means, its place in the shader, its most when that is not 1] */
const THING = {
  age: ['how old it is among the person’s things: 0 the newest, 1 the oldest', 'fact(who, 0).x'],
  ties: ['how much it is tied to: 0 nothing, 1 the most', 'fact(who, 0).y'],
  read: ['how long since the person read it: 0 just now, 1 never or long ago', 'fact(who, 0).z'],
  crowd: ['how many things its group holds: 0 the smallest group, 1 the largest', 'fact(who, 0).w'],
  whole: ['1 when it is a whole work, 0 when it is a passage, a note or a thought', 'fact(who, 1).w'],
  group: ['the number of its group: 0, 1, 2, …', 'fact(who, 1).x', 48],
  yours: ['1 when the person wrote it', 'float(abs(fact(who, 1).y - 1.0) < 0.5)'],
  book: ['1 when it is from a book', 'float(fact(who, 1).y < 0.5)'],
  agent: ['1 when an agent supposed it', 'float(fact(who, 1).y > 1.5)'],
  one: ['a number of its own between 0 and 1, always the same', 'fact(who, 1).z'],
};
/* the same for a whole group, where a place belongs to a group and to no one thing of it */
const { whole, ...GROUP } = THING;
const PLACE = {
  x: ['across the picture, 0 in the middle, 1 as far to the right as the picture is half high', 'here.x', 2],
  y: ['up the picture, -1 the bottom, 1 the top', 'here.y', 1],
  time: ['seconds', 'uClock', 1000],
};
const GLOBE = {
  gx: ['a place on the globe, for patterns that do not slide when it turns: gx, gy and gz, each -1 to 1', 'd.x'],
  gy: ['', 'd.y'],
  gz: ['', 'd.z'],
  rim: ['0 in the middle of the globe, 1 at its edge', 'madeRim'],
  sun: ['0 away from the sun, 1 towards it', 'lit'],
  day: ['0 on the night side, 1 on the day side', 'day'],
  border: ['1 on the line between two groups', 'madeBorder'],
};
const PANE = {
  px: ['across this one pane, -1 to 1', 'uv.x'],
  py: ['up this one pane, -1 to 1', 'uv.y'],
  heart: ['0 at the metal, 1 in the middle of the pane', 'hgt'],
};

export const PARTS = {
  murmuration: {
    bird: {
      at: 'MADE_BIRD',
      about: 'every bird is one of the person’s things or flies with one',
      knows: {
        ...THING,
        ...PLACE,
        own: ['a number between 0 and 1 for each bird, not only for each thing', 'fract(seed * 0.0137 + 0.5)'],
        follows: ['1 when it only flies along with a thing', 'float(kind == 1)'],
        crosses: ['1 when it carries a tie from one flock to another', 'float(kind == 2)'],
        rim: ['0 in the middle of its flock, 1 at the rim', 'madeRim'],
        turning: ['1 where the flock is seen edge on and the birds are close together', 'madeTurn'],
        landed: ['1 when its flock has come down to be read', 's'],
      },
      gives: {
        colour: ['colour', 'its colour', 'madeColour'],
        size: ['number', 'times its size, 0.3 to 4', 'madeSize', 0.3, 4],
        light: ['number', '0 painted, 1 a lamp, 2 a bright lamp', 'madeLight', 0, 2.5],
        seen: ['number', '0 not there, 1 whole', 'madeSeen', 0, 1],
        across: ['number', 'moved to the right, in widths of its flock, -1 to 1', 'madeMove.x', -1, 1],
        up: ['number', 'moved up, in widths of its flock, -1 to 1', 'madeMove.y', -1, 1],
      },
    },
    sky: {
      at: 'MADE_SKY',
      about: 'everything behind the birds; the water below mirrors it by itself',
      knows: {
        ...PLACE,
        high: ['0 at the horizon, 1 at the top', 'madeHigh'],
        water: ['1 on the water', 'madeWater'],
        hills: ['0 no hill, then 0.33, 0.67 and 1 for three rows of hills, the last one nearest', 'madeHills'],
        near: ['1 at the heart of a flock, 0 far from all of them', 'madeNear.x'],
        group: ['the number of the nearest flock', 'madeNear.y', 48],
      },
      gives: { colour: ['colour', 'its colour', 'madeColour'] },
    },
    ties: {
      about: 'the lines between things, seen when a flock has come down',
      knows: { strength: ['0 the weakest of them, 1 the strongest'], agent: ['1 when an agent supposed it'] },
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0 not there, 1 whole', '', 0, 1] },
    },
  },
  planet: {
    land: {
      at: 'MADE_LAND',
      about: 'the ground the person’s things have raised; the sun models it by itself. What is true of a thing is told here for its whole group: the middle of all its things',
      knows: {
        ...GROUP,
        ...PLACE,
        ...GLOBE,
        height: ['0 at the coast, 1 on the highest peak', 'madeHeight'],
        layer: ['the ground lies in layers of years: 0 the oldest, 1 the newest', '(float(k) / 15.0)'],
        steep: ['0 flat, 1 a cliff', 'madeSteep'],
        coast: ['1 on the line of the coast', 'madeCoast'],
        lately: ['1 where something was written lately', 'dens'],
      },
      gives: {
        colour: ['colour', 'its colour in plain light', 'madeColour'],
        shade: ['number', 'how much the sun models it: 0 flat, 1 deep shadows. 0.8 unless you say otherwise', 'madeShade', 0, 1],
        light: ['number', 'light of its own, seen in the dark too: 0 to 2', 'madeLight', 0, 2],
      },
    },
    sea: {
      at: 'MADE_SEA',
      about: 'where nothing is written',
      knows: {
        ...PLACE,
        ...GLOBE,
        depth: ['0 at the coast, 1 where it is deepest', 'madeDepth'],
        coast: ['1 on the line of the coast', 'madeCoast'],
      },
      gives: {
        colour: ['colour', 'its colour in plain light', 'madeColour'],
        shade: ['number', 'how much darker it is away from the sun: 0 to 1. 0.8 unless you say otherwise', 'madeShade', 0, 1],
        light: ['number', 'light of its own: 0 to 2', 'madeLight', 0, 2],
      },
    },
    sky: {
      at: 'MADE_SKY',
      about: 'what is beyond the globe',
      knows: {
        ...PLACE,
        air: ['1 at the edge of the globe, falling to 0 away from it', 'madeAir'],
        sunward: ['0 on the dark side of the globe, 1 on the side of the sun', 'dayK'],
        star: ['1 on a star, 0 between them', 'madeStar'],
      },
      gives: { colour: ['colour', 'its colour', 'madeColour'] },
    },
    ties: {
      about: 'the roads between two groups that are tied to each other',
      knows: { strength: ['0 the weakest of them, 1 the strongest'], agent: ['1 when an agent supposed it'] },
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0 not there, 1 whole', '', 0, 1] },
    },
    thing: {
      about: 'each thing raises the ground where it lies',
      knows: { ...THING },
      gives: { rise: ['number', 'times its height, 0 to 4', '', 0, 4] },
    },
  },
  cloisonne: {
    pane: {
      at: 'MADE_PANE',
      about: 'every thing is a pane of glass; its grain says whose it is',
      knows: { ...THING, ...PLACE, ...PANE },
      gives: { colour: ['colour', 'the colour of the glass', 'madeColour'], light: ['number', 'light of its own: 0 to 2', 'madeLight', 0, 2] },
    },
    ground: {
      at: 'MADE_GROUND',
      about: 'the plain glass between the groups',
      knows: { ...PLACE, ...PANE, one: ['a number of its own between 0 and 1, always the same', 'h3.w'] },
      gives: { colour: ['colour', 'the colour of the glass', 'madeColour'], light: ['number', 'light of its own: 0 to 2', 'madeLight', 0, 2] },
    },
    behind: {
      at: 'MADE_BEHIND',
      about: 'the light behind the window, that all the glass is seen by',
      knows: { ...PLACE },
      gives: { colour: ['colour', 'its colour', 'madeColour'], light: ['number', 'how strong it is: 0 to 2', 'madeLight', 0, 2] },
    },
    ties: {
      about: 'the wires laid over the glass between two groups that are tied to each other',
      knows: { strength: ['0 the weakest of them, 1 the strongest'], agent: ['1 when an agent supposed it'] },
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0 not there, 1 whole', '', 0, 1] },
    },
    lead: {
      at: 'MADE_LEAD',
      about: 'the metal between the panes',
      knows: { ...PLACE, strong: ['0 between two panes, 0.5 around a lot, 1 around a group', 'strong'] },
      gives: { colour: ['colour', 'its colour', 'madeColour'] },
    },
  },
};

const TOOLS = `
uniform highp sampler2D uFacts; uniform float uClock;
vec4 fact(int i, int k){ int j = i * 2 + k; return texelFetch(uFacts, ivec2(j & 1023, j >> 10), 0); }
${GLSL}`;

const problem = (where, text) => {
  throw new FormulaError(`${where}: ${text}`);
};
const kindsOf = knows => Object.fromEntries(Object.entries(knows).map(([k, v]) => [k, k === 'time' ? time : { kind: 'number', rate: 0, most: v[2] || 1 }]));
const NAME = /^[A-Za-z_]\w{0,23}$/;

/** Reads a composition. { graph, title, parts: { bird: { code, value } } }; throws a FormulaError in words. */
export function compose(made) {
  const parts = PARTS[made?.graph];
  if (!parts) problem('graph', `one of ${Object.keys(PARTS).join(', ')}`);
  const colours = Object.entries(made.colours || {}),
    names = Object.entries(made.names || {});
  if (colours.length > 16) problem('colours', 'at most 16');
  if (names.length > 24) problem('names', 'at most 24');
  for (const [k, v] of colours) {
    if (!NAME.test(k)) problem('colours', `“${k}” is not a name`);
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) problem(`colours.${k}`, 'write it as #rrggbb');
  }
  const trees = names.map(([k, text]) => {
    if (!NAME.test(k)) problem('names', `“${k}” is not a name`);
    try {
      return [k, read(text)];
    } catch (e) {
      return problem(`names.${k}`, e.message);
    }
  });
  const out = {};
  for (const [part, said] of Object.entries(made)) {
    if (['graph', 'title', 'colours', 'names', 'reason', 'agent', 'id', 'made', 'still'].includes(part)) continue;
    const known = parts[part];
    if (!known) problem(part, `${made.graph} has no such part. It has ${Object.keys(parts).join(', ')}`);
    const kinds = { ...kindsOf(known.knows), ...Object.fromEntries(colours.map(([k]) => [k, { kind: 'colour', rate: 0, most: 1 }])) };
    const places = {
      ...Object.fromEntries(Object.entries(known.knows).map(([k, v]) => [k, v[1]])),
      ...Object.fromEntries(colours.map(([k, v]) => [k, glsl(['colour', v.toLowerCase()])])),
    };
    // a name may use what is true in another part only: then it is not known here
    const unknown = {},
      own = [];
    for (const [k, tree] of trees) {
      if (known.knows[k] || made.colours?.[k]) problem(`names.${k}`, 'that name has a meaning already');
      try {
        const is = check(tree, kinds);
        own.push({ k, tree, kind: is.kind, cost: is.cost, code: glsl(tree, places, kinds), uses: usesOf(tree) });
        kinds[k] = { ...is };
        places[k] = 'n_' + k;
      } catch (e) {
        unknown[k] = e.message;
      }
    }
    let cost = 0,
      code = '';
    const used = new Set(),
      gives = [];
    const use = k => {
      const it = own.find(o => o.k === k);
      if (!it || used.has(k)) return;
      it.uses.forEach(use);
      used.add(k);
    };
    for (const [channel, text] of Object.entries(said)) {
      const to = known.gives[channel];
      if (!to) problem(`${part}.${channel}`, `there is no such thing here. There is ${Object.keys(known.gives).join(', ')}`);
      try {
        const tree = read(text),
          uses = usesOf(tree);
        uses.forEach(k => unknown[k] && problem(k, unknown[k]));
        const is = check(tree, kinds);
        if (is.kind !== to[0]) problem('it', `gives a ${is.kind}, and should give a ${to[0]}`);
        if (is.beat > FASTEST) problem('it', `beats ${is.beat.toFixed(1)} times a second; at most ${FASTEST}`);
        uses.forEach(use);
        cost += is.cost;
        const g = glsl(tree, places, kinds);
        gives.push({ channel, tree, line: `  ${to[2]} = ${to[0] === 'number' ? `clamp(${g}, ${to[3].toFixed(2)}, ${to[4].toFixed(2)})` : g};\n` });
      } catch (e) {
        problem(`${part}.${channel}`, e.message.replace(/^it: it/, 'it').replace(/^it: /, 'it '));
      }
    }
    for (const o of own) if (used.has(o.k)) (cost += o.cost), (code += `  ${o.kind === 'colour' ? 'vec3' : 'float'} n_${o.k} = ${o.code};\n`);
    code += gives.map(g => g.line).join('');
    const uses = new Set([...gives.flatMap(g => [...usesOf(g.tree)]), ...own.filter(o => used.has(o.k)).flatMap(o => [...o.uses])]);
    out[part] = {
      at: known.at,
      code,
      cost,
      uses,
      /** What a channel comes to where these things are true: a number, or [r, g, b] of light. */
      value(channel, truths) {
        const give = gives.find(g => g.channel === channel);
        if (!give) return null;
        const all = { ...truths };
        for (const [k, v] of colours) all[k] = value(['colour', v.toLowerCase()]);
        for (const o of own) if (used.has(o.k)) all[o.k] = value(o.tree, all);
        const v = value(give.tree, all);
        return Array.isArray(v) ? toLight(v) : v;
      },
    };
  }
  return { graph: made.graph, title: made.title || '', parts: out };
}
function usesOf(tree, set = new Set()) {
  if (tree[0] === 'name') set.add(tree[1]);
  else tree.slice(1).forEach(p => Array.isArray(p) && usesOf(p, set));
  return set;
}

/** A graph's shader with the composition written into it. pixels: it is a fragment shader, and can measure a pixel. */
export function into(source, composed, pixels = false) {
  const defines = ['#define MADE', pixels && '#define F_PIXELS'];
  for (const [name, p] of Object.entries(composed.parts)) if (p.code && source.includes(p.at)) defines.push(`#define HAS_${name.toUpperCase()}`);
  for (const p of Object.values(composed.parts)) for (const k of p.uses) if (source.includes(p.at)) defines.push(`#define USES_${k.toUpperCase()}`);
  let out = source.replace(/^(#version 300 es\r?\n)/, `$1${defines.filter(Boolean).join('\n')}\n`).replace('MADE_TOOLS', () => TOOLS);
  for (const [graph, parts] of Object.entries(PARTS))
    if (graph === composed.graph) for (const [name, p] of Object.entries(parts)) if (p.at) out = out.replace(p.at, () => `{\n${composed.parts[name]?.code || ''}  }`);
  return out;
}

/** What is true of each thing, two texels for each: age ties read crowd | group whose one whole. */
export function facts(graph, readAt = null) {
  const { nodes, edges } = graph,
    rank = values => {
      const sorted = [...new Set(values)].sort((a, b) => a - b);
      const at = new Map(sorted.map((v, i) => [v, sorted.length > 1 ? i / (sorted.length - 1) : 0]));
      return v => at.get(v) ?? 0;
    };
  const spread = values => {
    // where each lies among all of them, evenly from 0 to 1, whatever they are
    const sorted = Float64Array.from(values).sort(),
      at = new Map();
    sorted.forEach((v, i) => at.set(v, [at.get(v)?.[0] ?? i, i]));
    return v => (sorted[0] === sorted.at(-1) ? 0.5 : (at.get(v)[0] + at.get(v)[1]) / 2 / (sorted.length - 1));
  };
  const ties = new Uint32Array(nodes.length);
  for (const e of edges) ties[e.source]++, ties[e.target]++;
  const year = nodes.map(n => n.year || 0),
    byYear = rank(year),
    byTies = spread(ties),
    count = new Map(),
    hands = ['book', 'human', 'claude', 'codex', 'antigravity'];
  for (const n of nodes) count.set(n.cluster || 0, (count.get(n.cluster || 0) || 0) + 1);
  const fewest = Math.log(Math.min(...count.values())),
    most = Math.log(Math.max(...count.values()));
  const rows = Math.max(1, Math.ceil((nodes.length * 2) / 1024)),
    data = new Float32Array(1024 * rows * 4);
  nodes.forEach((n, i) => {
    const s = Math.sin((i + 1) * 78.233) * 43758.5453;
    const all = {
      age: 1 - byYear(year[i]),
      ties: byTies(ties[i]),
      read: readAt?.(n) ?? 1,
      crowd: most > fewest ? (Math.log(count.get(n.cluster || 0)) - fewest) / (most - fewest) : 0.5,
      group: n.cluster || 0,
      whose: Math.max(0, hands.indexOf(n.provenance)),
      one: s - Math.floor(s),
      whole: +(n.type === 'work'),
    };
    data.set([all.age, all.ties, all.read, all.crowd, all.group, all.whose, all.one, all.whole], i * 8);
  });
  // the same for each group: what is true of its things on average
  const groups = 1 + Math.max(0, ...nodes.map(n => n.cluster || 0)),
    ofGroups = new Float32Array(1024 * 4),
    many = new Uint32Array(groups);
  nodes.forEach((n, i) => {
    const g = n.cluster || 0;
    many[g]++;
    for (const k of [0, 1, 2, 3, 5]) ofGroups[g * 8 + k] += data[i * 8 + k];
  });
  const share = Array.from({ length: groups }, (_, g) => ofGroups[g * 8 + 1] / (many[g] || 1)),
    byShare = spread(share);
  for (let g = 0; g < groups; g++) {
    for (const k of [0, 1, 2, 3, 5]) ofGroups[g * 8 + k] /= many[g] || 1;
    ofGroups[g * 8 + 1] = byShare(share[g]);
    ofGroups[g * 8 + 4] = g;
    ofGroups[g * 8 + 6] = (g * 0.618034 + 0.31) % 1;
  }
  const told = all => i => {
    const [age, ties, read, crowd, group, whose, one, whole] = all.subarray(i * 8, i * 8 + 8);
    return { age, ties, read, crowd, group, yours: +(Math.abs(whose - 1) < 0.5), book: +(whose < 0.5), agent: +(whose > 1.5), one, whole };
  };
  return { data, width: 1024, rows, of: told(data), groups: { data: ofGroups, width: 1024, rows: 1, many, of: told(ofGroups) } };
}
export function factsTexture(gl, f) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, f.width, f.rows, 0, gl.RGBA, gl.FLOAT, f.data);
  return t;
}

const written = c => toLight(c).map(v => Math.round(255 * Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
/** A light no lighter than most (0 to 1), as 'r, g, b'. */
export const shade = (light, most) => {
  const [l, a, b] = fromLight(light),
    k = Math.min(1, most / Math.max(l, 1e-3));
  return written([l * k, a * k, b * k]).join(', ');
};
/** How names are written over a picture whose light there is one of these: ink, halo, and whether the ground is dark. */
export function lettering(grounds) {
  const bright = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b,
    hex = c => '#' + written(c).map(v => v.toString(16).padStart(2, '0')).join('');
  const all = grounds.map(bright).sort((a, b) => a - b),
    dark = all[all.length >> 1] < 0.2,
    [l, a, b] = fromLight([0, 1, 2].map(i => grounds.reduce((n, g) => n + g[i], 0) / grounds.length));
  return {
    dark,
    ink: hex([dark ? 0.965 : 0.2, a * 0.12 + (dark ? 0.004 : 0), b * 0.12 + (dark ? 0.018 : 0)]),
    soft: hex([dark ? 0.86 : 0.33, a * 0.15, b * 0.15 + (dark ? 0.02 : 0)]),
    halo: hex([dark ? Math.min(l, 0.32) : Math.max(l, 0.86), a * 0.7, b * 0.7]),
  };
}
export { fromLight, toLight, FormulaError };
