/* A composition: how one of the graphs looks, made up by an agent out of its own colours and formulas (formula.js).

     { graph: 'murmuration', title: 'Embers over a cold estuary',
       colours: { ash: '#3b3f46', ember: '#ff7a2f' },
       names: { heat: '(1 - read)^2' },
       bird: { colour: 'mix(ash, ember, heat)', light: 'heat' },
       sky: { colour: '...' } }

   PARTS says what can be said about each graph and what is true there. compose() reads a composition and writes the
   shader for each part; the graph puts it where its own drawing says MADE_BIRD, MADE_SKY and so on. */
import { read, check, glsl, value, fromLight, toLight, GLSL, FormulaError } from './formula.js';

export const STILL = 20; // the second a composition stands still at
const FASTEST = 3, // beats a second: more than that flashes
  DEAREST = 900; // for one part, where an addition is 1
const LONGEST = 1e5; // seconds, then the clock begins again
/* name: [what it means, its place in the shader, its most when that is not 1, its least when that is not 0]. What the
   graph works out itself is kept between the two (within), so that what is found about a formula is true of it. */
const THING = {
  age: ['how old it is among the person’s things: 0 the newest, 1 the oldest', 'fact(who, 0).x'],
  ties: ['how much it is tied to: 0 nothing, 1 the most', 'fact(who, 0).y'],
  read: ['how long since the person last opened its book: 0 today, 0.5 three weeks ago, 1 a year ago or never', 'fact(who, 0).z'],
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
  x: ['across the picture, 0 in the middle, 1 as far to the right as the picture is half high', 'here.x', 4, -4],
  y: ['up the picture, -1 the bottom, 1 the top', 'here.y', 1, -1],
  time: ['seconds', 'uClock', LONGEST],
};
const GLOBE = {
  gx: ['a place on the globe, for patterns that do not slide when it turns: gx, gy and gz, each -1 to 1', 'd.x', 1, -1],
  gy: ['', 'd.y', 1, -1],
  gz: ['', 'd.z', 1, -1],
  rim: ['0 in the middle of the globe, 1 at its edge', 'madeRim'],
  sun: ['0 away from the sun, 1 towards it', 'lit'],
  day: ['0 on the night side, 1 on the day side', 'day'],
  border: ['1 on the line between two groups', 'madeBorder'],
};
const PANE = {
  px: ['across this one pane, -1 to 1', 'uv.x', 1, -1],
  py: ['up this one pane, -1 to 1', 'uv.y', 1, -1],
  heart: ['0 at the metal, 1 in the middle of the pane', 'hgt'],
};
const TIED = {
  strength: ['how many ties it stands for: 1 the most between two groups, 0.3 a single one'],
  agent: ['1 when an agent supposed it, or most of them'],
};

/* a direction in the sky or on the globe, for patterns that stay with it when it turns */
const SKYWARD = {
  gx: [
    'a place on the sky, for patterns that turn with the stars: gx, gy and gz, each -1 to 1; gz is 1 at the pole, in the middle of the chart',
    'madeFar.x',
    1,
    -1,
  ],
  gy: ['', 'madeFar.y', 1, -1],
  gz: ['', 'madeFar.z', 1, -1],
};

export const PARTS = {
  pixelfield: {
    plate: {
      at: 'MADE_PLATE',
      about:
        'everything the things lie on, in large square pixels, each of one flat colour. Things lie close together in clouds, which are the land; between them is open sea. What is true of a thing is told here for the group whose land it is, or the nearest one',
      knows: {
        ...GROUP,
        ...PLACE,
        wx: ['a place on the plate itself, for patterns that move with it: wx and wy, -1 to 1 over all things', 'madeWorld.x', 4, -4],
        wy: ['', 'madeWorld.y', 4, -4],
        land: ['0 in the open sea, 1 where most things lie together', 'madeLand'],
        shore: ['1 on the pixels where land begins', 'madeShore'],
        dither: [
          'another number from 0 to 1 for each pixel of a block of 8 by 8, evenly spread: land > dither prints as many pixels as there is land, and pick(floor(land * 4 + dither), a, b, c, d, e) goes from one colour to the next in pixels',
          'madeDither',
        ],
        printed: [
          '1 on the pixels that are blue when nobody has changed the graph: the land, its shores and the currents between two clouds',
          'madePrinted',
        ],
      },
      gives: { colour: ['colour', 'its colour', 'madeColour'] },
    },
    thing: {
      at: 'MADE_THING',
      about: 'every mark of a few pixels is one of the person’s things; its form says what it is and whose',
      knows: { ...THING, ...PLACE },
      gives: {
        colour: ['colour', 'its colour', 'madeColour'],
        size: ['number', 'times its size, 0.3 to 4', 'madeSize', 0.3, 4],
        light: ['number', 'the light it throws on the pixels around it: 0 none, 1 a lamp, 2 a bright lamp', 'madeLight', 0, 2],
      },
    },
    dust: {
      at: 'MADE_DUST',
      about: 'single pixels adrift on the open sea',
      knows: { ...PLACE },
      gives: { colour: ['colour', 'their colour', 'madeColour'], seen: ['number', '0 not there, 1 whole', 'madeSeen', 0, 1] },
    },
    ties: {
      about: 'the lines between things, and the broad roads between two clouds',
      knows: { strength: ['1 for the roads between two clouds, 0.3 for all others'], agent: ['1 when an agent supposed it'] },
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0.15 faint, 1 whole', '', 0.15, 1] },
    },
  },
  celestial: {
    star: {
      at: 'MADE_STAR',
      about: 'every star is one of the person’s things; the brightest are the most tied. A star stays where it is',
      knows: {
        ...THING,
        ...PLACE,
        ...SKYWARD,
        bright: ['0 the faintest star, 1 the brightest', 'madeBright'],
      },
      gives: {
        colour: ['colour', 'its colour', 'madeColour'],
        size: ['number', 'times its size, 0.3 to 4', 'madeSize', 0.3, 4],
        light: ['number', '0 painted, 1 a lamp with a glow around it, 2 a bright lamp', 'madeLight', 0, 2.5],
        rays: ['number', 'the fine cross of light on it: 0 none, 1 long', 'madeRays', 0, 1],
        seen: ['number', '0.25 faint, 1 whole; it cannot be gone', 'madeSeen', 0.25, 1],
      },
    },
    sky: {
      at: 'MADE_SKY',
      about: 'everything behind the stars',
      knows: {
        ...PLACE,
        ...SKYWARD,
        edge: ['0 in the middle of the chart, 1 at its rim, more than 1 outside', 'madeEdge', 4],
        outside: ['1 outside the round chart, 0 in it', 'madeOutside'],
        starry: ['1 where the stars are crowded, 0 where there are none', 'madeStarry'],
      },
      gives: { colour: ['colour', 'its colour', 'madeColour'] },
    },
    figure: {
      at: 'MADE_FIGURE',
      about:
        'the engraved figure of each constellation: its outline and hatching, and a wash of colour in its body. What is true of a thing is told here for its whole group',
      knows: {
        ...GROUP,
        ...PLACE,
        ...SKYWARD,
        shade: ['0 on the lit side of the body, 1 in its shadow', 'shade'],
        heart: ['0 at its outline, 1 in the middle of the body', 'madeHeart'],
      },
      gives: {
        colour: ['colour', 'the colour of its lines', 'madeColour'],
        seen: ['number', 'its lines: 0 not there, 1 whole. 0.5 unless you say otherwise', 'madeSeen', 0, 1],
        wash: ['colour', 'the colour of its body', 'madeWash'],
        fill: ['number', 'how thick that is: 0 to 1. 0.3 unless you say otherwise', 'madeFill', 0, 1],
      },
    },
    chart: {
      about: 'the circles and hours of the chart, and its rim: one colour for all of them',
      knows: {},
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0 not there, 1 whole', '', 0, 1] },
    },
    ties: {
      about: 'the lines that draw a constellation, and those between two of them',
      knows: {
        strength: ['1 for the lines that draw a constellation, 0.6 between two constellations, 0.3 for all others'],
        agent: ['1 when an agent supposed it'],
      },
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0.15 faint, 1 whole', '', 0.15, 1] },
    },
  },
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
        seen: ['number', '0 not there, 1 whole; a thing is never gone, 0.25 at least', 'madeSeen', 0, 1],
        across: ['number', 'moved to the right within its flock, in widths of it, -1 to 1', 'madeMove.x', -1, 1],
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
      knows: TIED,
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0.15 faint, 1 whole', '', 0.15, 1] },
    },
  },
  planet: {
    land: {
      at: 'MADE_LAND',
      about:
        'the ground the person’s things have raised; the sun models it by itself. What is true of a thing is told here for its whole group: the middle of all its things',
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
      knows: TIED,
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0.15 faint, 1 whole', '', 0.15, 1] },
    },
    thing: {
      about: 'each thing raises the ground where it lies',
      knows: { ...THING },
      gives: { rise: ['number', 'times its height, 0.3 to 4', '', 0.3, 4] },
    },
  },
  cloisonne: {
    pane: {
      at: 'MADE_PANE',
      about: 'every thing is a pane of glass; its grain says whose it is',
      knows: { ...THING, ...PLACE, ...PANE },
      gives: {
        colour: ['colour', 'the colour of the glass', 'madeColour'],
        light: ['number', 'light of its own: 0 to 2', 'madeLight', 0, 2],
      },
    },
    ground: {
      at: 'MADE_GROUND',
      about: 'the plain glass between the groups',
      knows: { ...PLACE, ...PANE, one: ['a number of its own between 0 and 1, always the same', 'h3.w'] },
      gives: {
        colour: ['colour', 'the colour of the glass', 'madeColour'],
        light: ['number', 'light of its own: 0 to 2', 'madeLight', 0, 2],
      },
    },
    behind: {
      at: 'MADE_BEHIND',
      about: 'the light behind the window, that all the glass is seen by',
      knows: { ...PLACE },
      gives: { colour: ['colour', 'its colour', 'madeColour'], light: ['number', 'how strong it is: 0.2 to 2', 'madeLight', 0.2, 2] },
    },
    ties: {
      about: 'the wires laid over the glass between two groups that are tied to each other',
      knows: TIED,
      gives: { colour: ['colour', 'its colour'], seen: ['number', '0.15 faint, 1 whole', '', 0.15, 1] },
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
float groupNumber(int g){ return texelFetch(uFacts, ivec2(g * 2 + 1, textureSize(uFacts, 0).y - 1), 0).x; } // the last row is about the groups
${GLSL}
// A lamp may be brighter than a screen can be. It keeps the hue it was given, and only its heart goes white.
vec3 f_knee(vec3 c, float soft, float white, float from){ float m = max(c.r, max(c.g, c.b)); if (m <= 0.7) return c;
  float to = 0.7 + 0.3 * (1.0 - exp(-(m - 0.7) / soft)); return mix(c * to / m, vec3(to), white * clamp((m - from) * 0.5, 0.0, 1.0)); }
vec3 f_screen(vec3 c){ return mix(12.92 * c, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }`;

const problem = (where, text) => {
  throw new FormulaError(`${where}: ${text}`);
};
const kindsOf = knows =>
  Object.fromEntries(Object.entries(knows).map(([k, [, , hi = 1, lo = 0]]) => [k, { kind: 'number', lo, hi, slide: +(k === 'time') }]));
const within = ([, place, hi = 1, lo = 0]) =>
  !place || /^(uClock$|fact\(|float\()/.test(place) ? place : `clamp(${place}, ${lo.toFixed(1)}, ${hi.toFixed(1)})`;
const NAME = /^[A-Za-z_]\w{0,23}$/;

/* What a composition holds besides its parts. */
/** As much of it as fits, to the end of a sentence, or else of a word. */
const ended = (s, most) => {
  if (s.length <= most) return s;
  const whole = /^.*(?:[.!?](?=\s)|[。！？])/s.exec(s.slice(0, most))?.[0],
    space = s.lastIndexOf(' ', most);
  return whole || [...s.slice(0, space > 0 ? space : most)].filter(x => !/^[\ud800-\udfff]$/.test(x)).join(''); // no half of a letter
};
const BESIDES = ['graph', 'title', 'reason', 'colours', 'names', 'groups', 'agent', 'made', 'id', 'wish'];
const object = (v, where) =>
  v === undefined ? {} : v && typeof v === 'object' && !Array.isArray(v) ? v : problem(where, 'write it as { "name": … }');
const line = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/** Reads a composition. { graph, title, parts: { bird: { code, value } } }; throws a FormulaError in words. */
export function compose(made) {
  object(made ?? null, 'composition');
  if (!Object.hasOwn(PARTS, made.graph)) problem('graph', `one of ${Object.keys(PARTS).join(', ')}`);
  const parts = PARTS[made.graph],
    colours = Object.entries(object(made.colours, 'colours')),
    names = Object.entries(object(made.names, 'names'));
  if (colours.length > 16) problem('colours', 'at most 16');
  if (names.length > 24) problem('names', 'at most 24');
  for (const [k, v] of colours) {
    if (!NAME.test(k)) problem('colours', `“${k.slice(0, 40)}” is not a name`);
    if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) problem(`colours.${k}`, 'write it as #rrggbb');
  }
  const own = Object.fromEntries(colours);
  const trees = names.map(([k, text]) => {
    if (!NAME.test(k)) problem('names', `“${k.slice(0, 40)}” is not a name`);
    if (Object.hasOwn(own, k)) problem(`names.${k}`, 'a colour has that name');
    try {
      return [k, read(text)];
    } catch (e) {
      return problem(`names.${k}`, e.message);
    }
  });
  const out = {};
  for (const [part, said] of Object.entries(made)) {
    if (BESIDES.includes(part)) continue;
    if (!Object.hasOwn(parts, part)) problem(part.slice(0, 40), `${made.graph} has no such part. It has ${Object.keys(parts).join(', ')}`);
    if (Object.keys(object(said, part)).length) out[part] = partOf(part, said, parts[part], colours, trees);
  }
  if (!Object.keys(out).length) problem('composition', `it says nothing about ${Object.keys(parts).join(', ')}`);
  const groups = Object.fromEntries(
    Object.entries(object(made.groups, 'groups')).filter(([, n]) => Number.isInteger(n) && n >= 0 && n < 48),
  );
  return { graph: made.graph, title: line(made.title, 80), reason: ended(line(made.reason, 1000), 300), parts: out, groups };
}
const OTHERWISE = {
  celestial: { star: { colour: '#e8e2d2' }, sky: { colour: '#161b28' } },
  cloisonne: { pane: { colour: 'lch(0.55, 0.12, one)' } },
  murmuration: { sky: { colour: '#20242e' }, bird: { colour: '#d8d2c4' } },
  pixelfield: { plate: { colour: 'printed ? #6d7f99 : #1a2130' }, thing: { colour: '#ece6d6' } },
  planet: { land: { colour: 'ramp(height, #6f6a5c, #d9d2c0)' }, sea: { colour: '#2a3342' }, sky: { colour: '#0c0f16' } },
};
/** The same where the ground is light: the things it says nothing about are dark there. */
const ON_LIGHT = {
  pixelfield: { ...OTHERWISE.pixelfield, thing: { colour: '#2a2218' } },
  celestial: { ...OTHERWISE.celestial, star: { colour: '#2a2218' } },
  murmuration: { ...OTHERWISE.murmuration, bird: { colour: '#2a2218' } },
};
/** The same, for a graph that is to wear it. otherwise: what the parts are, and the things they give, that it says nothing about. */
export function composeFor(graph, made, otherwise = OTHERWISE[graph]) {
  if (Object.hasOwn(PARTS, object(made ?? null, 'composition').graph) && made.graph !== graph)
    problem('graph', `this is the ${graph}, and the composition is for the ${made.graph}`);
  const composed = compose(made),
    parts = { ...composed.parts };
  for (const [part, said] of Object.entries(otherwise)) {
    const own = parts[part],
      left = Object.entries(said).filter(([channel]) => !own?.gives.includes(channel));
    if (!left.length) continue;
    const plain = compose({ graph, [part]: Object.fromEntries(left) }).parts[part];
    parts[part] = !own
      ? plain
      : {
          ...own,
          gives: [...plain.gives, ...own.gives],
          code: plain.code + own.code,
          uses: new Set([...plain.uses, ...own.uses]),
          value: (channel, truths) => (own.gives.includes(channel) ? own : plain).value(channel, truths),
        };
  }
  return { ...composed, parts };
}

function partOf(part, said, known, colours, trees) {
  const kinds = { ...kindsOf(known.knows), ...Object.fromEntries(colours.map(([k, v]) => [k, check(['colour', v], {})])) };
  const places = {
    ...Object.fromEntries(Object.entries(known.knows).map(([k, v]) => [k, within(v)])),
    ...Object.fromEntries(colours.map(([k, v]) => [k, glsl(['colour', v.toLowerCase()])])),
  };
  for (const [k] of [...colours, ...trees])
    if (Object.hasOwn(known.knows, k)) problem(k, `that name has a meaning already: ${known.knows[k][0]}`);
  // The names stand in any order, and one may be about what is true in another part only: it is not known here.
  const mine = new Map(),
    why = {};
  for (let left = trees, before = -1; left.length && left.length !== before;) {
    before = left.length;
    left = left.filter(([k, tree]) => {
      try {
        const is = check(tree, kinds);
        places[k] = `n_${mine.size}`; // by its number: what an agent called it is no word of the shader
        mine.set(k, { tree, is, place: places[k], code: glsl(tree, places, kinds), uses: usesOf(tree) });
        kinds[k] = is;
        return false;
      } catch (e) {
        why[k] = e.message;
        return true;
      }
    });
  }
  /** The name that is wrong itself, not one that only leans on it. */
  const blame = (k, seen = new Set([k])) => {
    const on = [...usesOf(trees.find(([name]) => name === k)[1])].filter(u => !mine.has(u) && Object.hasOwn(why, u));
    if (on.some(u => seen.has(u))) problem(`in “${k}”`, 'it leans on itself');
    if (on.length) blame(on[0], seen.add(on[0]));
    problem(`in “${k}”`, why[k]);
  };
  const used = new Set(),
    needs = k => {
      if (used.has(k) || !mine.has(k)) return;
      mine.get(k).uses.forEach(needs);
      used.add(k);
    };
  let cost = 0;
  const gives = Object.entries(said).map(([channel, text]) => {
    if (!Object.hasOwn(known.gives, channel))
      problem(`${part}.${channel.slice(0, 40)}`, `there is no such thing here. There is ${Object.keys(known.gives).join(', ')}`);
    const [kind, , place, lo, hi] = known.gives[channel];
    try {
      const tree = read(text),
        uses = usesOf(tree);
      for (const k of uses) if (!mine.has(k) && Object.hasOwn(why, k)) blame(k);
      const is = check(tree, kinds);
      if (is.kind !== kind) throw new FormulaError(`it gives a ${is.kind}, and should give a ${kind}`);
      if (!(is.beat <= FASTEST))
        throw new FormulaError(
          `it could flash ${Number.isFinite(is.beat) ? is.beat.toFixed(1) : 'more and more'} times a second, and at most ${FASTEST} is allowed: make what moves slower, wider or softer`,
        );
      uses.forEach(needs);
      cost += is.cost;
      const code = glsl(tree, places, kinds);
      return {
        channel,
        tree,
        uses,
        line: `  ${place} = ${kind === 'number' ? `clamp(${code}, ${lo.toFixed(2)}, ${hi.toFixed(2)})` : code};\n`,
      };
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      return problem(`${part}.${channel}`, e.message);
    }
  });
  for (const k of used) cost += mine.get(k).is.cost;
  if (cost > DEAREST) problem(part, `it is too much to draw: ${cost}, at most ${DEAREST}. clouds costs 40, noise 12, most others 1 to 4`);
  const code =
    [...used].map(k => `  ${mine.get(k).is.kind === 'colour' ? 'vec3' : 'float'} ${mine.get(k).place} = ${mine.get(k).code};\n`).join('') +
    gives.map(g => g.line).join('');
  return {
    at: known.at,
    gives: gives.map(g => g.channel),
    code,
    cost,
    uses: new Set([...gives, ...[...used].map(k => mine.get(k))].flatMap(g => [...g.uses])),
    /** What a channel comes to where these things are true: a number, or [r, g, b] of light. */
    value(channel, truths) {
      const give = gives.find(g => g.channel === channel);
      if (!give) return null;
      const all = { ...truths };
      for (const [k, v] of colours) all[k] = value(['colour', v.toLowerCase()]);
      for (const k of used) all[k] = value(mine.get(k).tree, all);
      const v = value(give.tree, all),
        [kind, , , lo, hi] = known.gives[channel];
      return kind === 'colour' ? toLight(v) : Math.min(hi, Math.max(lo, v));
    },
  };
}
function usesOf(tree, set = new Set()) {
  if (tree[0] === 'name') set.add(tree[1]);
  else tree.slice(1).forEach(p => Array.isArray(p) && usesOf(p, set));
  return set;
}

/** A graph's shader with the composition written into it. pixels: it is a fragment shader, and can measure a pixel. */
export function into(source, composed, pixels = false) {
  const defines = ['#define MADE', pixels && '#define F_PIXELS'];
  for (const [name, p] of Object.entries(composed.parts))
    if (p.code && source.includes(p.at)) defines.push(`#define HAS_${name.toUpperCase()}`);
  for (const [name, p] of Object.entries(composed.parts))
    for (const k of p.uses)
      if (source.includes(p.at) && Object.hasOwn(PARTS[composed.graph][name].knows, k)) defines.push(`#define USES_${k.toUpperCase()}`);
  let out = source.replace(/^(#version 300 es\r?\n)/, `$1${defines.filter(Boolean).join('\n')}\n`).replace('MADE_TOOLS', () => TOOLS);
  for (const [graph, parts] of Object.entries(PARTS))
    if (graph === composed.graph)
      for (const [name, p] of Object.entries(parts)) if (p.at) out = out.replace(p.at, () => `{\n${composed.parts[name]?.code || ''}  }`);
  return out;
}

/** The number each group goes by, { its id: number }. A composition remembers them (groups), so that its colours stay with
    the books they were given to when others come and go: a new group gets a number nobody has. */
export function numbered(graph, kept = {}) {
  const groups = graph.clusters || [],
    taken = new Set(Object.values(kept)),
    free = Array.from({ length: 48 }, (_, n) => n).filter(n => !taken.has(n));
  return Object.fromEntries(groups.map((g, i) => [g.id ?? i, Object.hasOwn(kept, g.id ?? i) ? kept[g.id ?? i] : (free.shift() ?? i % 48)]));
}

/** What is true of each thing, two texels for each: age ties read crowd | group whose one whole. In the last row the same
    of each group: the middle of its things, and whose most of them are. works: the archive's, which say when each was last opened. kept: the numbers its groups go by. */
export function facts(graph, works = [], { now = Date.now(), kept = {} } = {}) {
  const { nodes, edges } = graph,
    numbers = numbered(graph, kept),
    numberOf = g => numbers[graph.clusters?.[g]?.id ?? g] ?? g,
    opened = new Map(works.filter(w => w.lastOpened).map(w => [w.id, Date.parse(w.lastOpened)])),
    since = new Map(); // for each group, from the work it is the group of
  for (const n of nodes) {
    const days = n.type === 'work' ? (now - opened.get(n.ref ?? n.id)) / 864e5 : NaN;
    if (days >= -2) since.set(n.cluster || 0, Math.min(1, Math.log(1 + Math.max(0, days)) / Math.log(366)));
  }
  const rank = values => {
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
  for (const e of edges) (ties[e.source]++, ties[e.target]++);
  const year = nodes.map(n => n.year || 0),
    byYear = rank(year),
    byTies = spread(ties),
    count = new Map(),
    hands = ['book', 'human', 'claude', 'codex', 'antigravity'];
  for (const n of nodes) count.set(n.cluster || 0, (count.get(n.cluster || 0) || 0) + 1);
  const fewest = Math.log(Math.min(...count.values())),
    most = Math.log(Math.max(...count.values()));
  const rows = 1 + Math.max(1, Math.ceil((nodes.length * 2) / 1024)),
    data = new Float32Array(1024 * rows * 4);
  nodes.forEach((n, i) => {
    const s = Math.sin((i + 1) * 78.233) * 43758.5453;
    const all = {
      age: 1 - byYear(year[i]),
      ties: byTies(ties[i]),
      read: since.get(n.cluster || 0) ?? 1,
      crowd: most > fewest ? (Math.log(count.get(n.cluster || 0)) - fewest) / (most - fewest) : 0.5,
      group: numberOf(n.cluster || 0),
      whose: Math.max(0, hands.indexOf(n.provenance)),
      one: s - Math.floor(s),
      whole: +(n.type === 'work'),
    };
    data.set([all.age, all.ties, all.read, all.crowd, all.group, all.whose, all.one, all.whole], i * 8);
  });
  // the same for each group: what is true of its things on average
  const groups = 1 + Math.max(0, ...nodes.map(n => n.cluster || 0)),
    ofGroups = new Float32Array(1024 * 4),
    many = new Uint32Array(groups),
    theirs = Array.from({ length: groups }, () => [0, 0, 0]); // how many from a book, from the person, from agents
  nodes.forEach((n, i) => {
    const g = n.cluster || 0;
    many[g]++;
    theirs[g][Math.min(2, data[i * 8 + 5])]++;
    for (const k of [0, 1, 2, 3]) ofGroups[g * 8 + k] += data[i * 8 + k];
  });
  const share = Array.from({ length: groups }, (_, g) => ofGroups[g * 8 + 1] / (many[g] || 1)),
    byShare = spread(share);
  for (let g = 0; g < groups; g++) {
    for (const k of [0, 1, 2, 3]) ofGroups[g * 8 + k] /= many[g] || 1;
    ofGroups[g * 8 + 1] = byShare(share[g]);
    ofGroups[g * 8 + 4] = numberOf(g);
    ofGroups[g * 8 + 5] = theirs[g].indexOf(Math.max(...theirs[g]));
    ofGroups[g * 8 + 6] = (g * 0.618034 + 0.31) % 1;
  }
  data.set(ofGroups, 1024 * 4 * (rows - 1));
  const told = all => i => {
    const [age, ties, read, crowd, group, whose, one, whole] = all.subarray(i * 8, i * 8 + 8);
    return { age, ties, read, crowd, group, yours: +(Math.abs(whose - 1) < 0.5), book: +(whose < 0.5), agent: +(whose > 1.5), one, whole };
  };
  return { data, width: 1024, rows, of: told(data), groups: { data: ofGroups, width: 1024, rows: 1, many, of: told(ofGroups) } };
}
/* What a thing is drawn by, what lies around it, and what is true at a place where things lie, from few of them (0) to many (1),
   as it was seen in archives small and large.
   x and y go from -1 to 1 and are spread evenly over the picture, or over the round part of it: so wide, from the pole or
   the middle of the globe so many radians down to its edge. */
const round = (x, y, wide, down) => {
  const r = Math.sqrt((x + 1) / 2),
    [c, s] = [Math.cos(Math.PI * y), Math.sin(Math.PI * y)];
  return { x: wide * r * c, y: wide * r * s, edge: r, gx: Math.sin(r * down) * c, gy: Math.sin(r * down) * s, gz: Math.cos(r * down) };
};
/* Anywhere on the globe: it is turned, and what is behind now comes to the front. */
const turned = (x, y) => {
  const r = Math.sqrt(1 - x * x),
    [c, s] = [Math.cos(Math.PI * y), Math.sin(Math.PI * y)];
  return { x: 0.8 * r * c, y: 0.8 * r * s, gx: r * c, gy: r * s, gz: x };
};
const AROUND = {
  celestial: ['star', 'sky', (x, y, full) => ({ ...round(x, y, 0.88, 2.06), starry: 0.05 + 0.45 * full, outside: 0 })],
  cloisonne: ['pane', 'lead', (x, y) => ({ x: x * 1.4, y: y * 0.9, strong: 0.5 })],
  // above the water, which begins at -0.72
  murmuration: [
    'bird',
    'sky',
    (x, y, full) => ({ x: x * 1.4, y: 0.15 + y * 0.7, high: (0.87 + y * 0.7) / 1.72, near: 0.2 + 0.8 * full, water: 0, hills: 0 }),
  ],
  pixelfield: ['thing', 'plate', (x, y, full) => ({ x: x * 1.4, y: y * 0.9, wx: x, wy: y, land: 0.2 + 0.8 * full, shore: 0, printed: 1 })],
  planet: ['land', 'sea', (x, y) => ({ ...turned(x, y), coast: 1, depth: 0 })],
};
/** What a light looks like on a screen, as f_knee has it. */
const onScreen = c => {
  const m = Math.max(...c);
  if (m <= 0.7) return c;
  const to = 1 - 0.3 * Math.exp((0.7 - m) / 0.3),
    white = 0.35 * Math.min(1, Math.max(0, (m - 1) / 2));
  return c.map(v => ((v * to) / m) * (1 - white) + to * white);
};
const PLACES = 24;
const apart = (a, b) => (Math.max(a[0], b[0]) < 0.2 ? 0 : Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), // black on black is nothing
  LOST = 0.05,
  FOUND = 0.2; // what the app chooses itself has to be seen well
/** The places a graph is asked about: what is true there, and what a thing with these truths and the ground look like. */
function around(graph, parts) {
  const [name, ground, there] = AROUND[graph],
    // what a part knows of a place, where nothing better is known: the middle of it
    middle = part =>
      Object.fromEntries(Object.entries(PARTS[graph][part].knows).map(([k, [, , hi = 1, lo = 0]]) => [k, lo === 0 && hi === 1 ? 0.5 : 0])),
    here = { ...middle(name), follows: 0, crosses: 0, landed: 0, heart: 1, coast: 0, border: 0 },
    under = middle(ground),
    when = moments({ uses: new Set([name, ground, 'behind', 'ties'].flatMap(p => [...(parts[p]?.uses || [])])) }),
    // what a part gives there, with the light of its own; plain: its colour where it gives none
    lit = (part, truth, plain) => {
      const light = 1 + (part?.value('light', truth) ?? 0);
      return (part?.value('colour', truth) || plain).map(v => v * light);
    },
    // so many places, and at each what may differ from one moment and one square pixel to the next: the first moment is the still one
    pixels = graph === 'pixelfield' ? 3 : 1,
    places = spots(PLACES, 1).map(([x, y], k) =>
      when.map(time =>
        Array.from({ length: pixels }, (_, p) => {
          const at = { ...there(x, y, k / (PLACES - 1)), time, dither: ((k * pixels + p) * 0.618) % 1 },
            strong = parts.behind?.value('light', at) ?? 1;
          const through = parts.behind ? (parts.behind.value('colour', at) || toLight([0.9, 0, 0])).map(v => v * strong) : [1, 1, 1];
          return { at, through, grounds: new Map() };
        }),
      ),
    );
  return {
    name,
    ground,
    when,
    places,
    thing: ({ at, through }, truth) => fromLight(onScreen(lit(parts[name], { ...here, ...truth, ...at }).map((v, k) => v * through[k]))),
    under(place, group) {
      const { grounds, at } = place;
      if (!grounds.has(group?.group))
        grounds.set(group?.group, fromLight(onScreen(lit(parts[ground], { ...under, ...group, ...at }, [0.006, 0.006, 0.007])))); // the lead as it is
      return grounds.get(group?.group);
    },
  };
}
/* Whether the app chooses the colour of the things: they have none in it, and may be light or dark. */
const chosen = (graph, made) => !!ON_LIGHT[graph] && !compose(made).parts[AROUND[graph][0]]?.gives.includes('colour');
/** A composition as its graph wears it. Things it gives no colour are light or dark, whichever is seen in more of the
    places where things lie. */
export function wornAs(graph, made) {
  const light = composeFor(graph, made);
  if (!chosen(graph, made)) return light;
  const dark = composeFor(graph, made, ON_LIGHT[graph]),
    missed = ({ parts }) => {
      const { places, thing, under } = around(graph, parts);
      return places.flat(2).reduce((sum, place) => {
        const far = apart(thing(place), under(place));
        return sum + (far < FOUND ? 10 : 0) - far;
      }, 0);
    };
  return missed(dark) < missed(light) ? dark : light;
}
const WHOSE = [
  ['book', 'from a book'],
  ['yours', 'the person wrote'],
  ['agent', 'an agent supposed'],
];
/** A picture may make things and ties faint or small and may not hide them. What nobody would find in it, in words for
    the agent that made it, or nothing: a thing or a tie so nearly of the colour of what lies around it, most of the time
    or while it stands still, in more than an eighth of the picture. Asked of what is from a book, the person's and an
    agent's by themselves, however few they are. truths: facts() of the graph with these nodes. */
export function hidden(made, truths, nodes) {
  const { parts } = wornAs(made.graph, made),
    { name, ground, when, places, thing, under } = around(made.graph, parts),
    groups = made.graph === 'planet', // where the land of a group is what stands for its things
    none = !nodes.length, // of an archive without books one is asked about that may come
    of = none ? () => ({ book: 1 }) : groups ? truths.groups.of : truths.of,
    n = none ? 1 : groups ? truths.groups.many.length : nodes.length,
    least = chosen(made.graph, made) ? FOUND : LOST,
    mostly = (far, least) => far.sort((a, b) => a - b)[far.length >> 1] < least,
    // the places where it is lost, when they are more than so many of them: while it stands still, or most of the time
    never = (far, least = LOST, share = 1 / 8) => {
      const all = places.map(at => [at, at.map(pixels => pixels.map(far))]),
        many = lost => {
          const at = all.filter(([, seen]) => lost(seen)).map(([[[{ at }]]]) => at);
          return at.length > PLACES * share && at;
        };
      return many(seen => mostly([...seen[0]], least)) || (when.length > 1 && many(seen => mostly(seen.flat(), least)));
    },
    // which part of the picture that is, in what it was painted by
    where = at => {
      if (at.length === PLACES) return '';
      const by = Object.keys(at[0]).filter(k => k !== 'time' && k !== 'dither' && [name, ground].some(p => parts[p]?.uses.has(k))),
        one = at[at.length >> 1];
      return ` in ${at.length} of the ${PLACES} places that were looked at${by.length ? `, one of them where ${by.map(k => `${k} = ${+one[k].toFixed(2)}`).join(', ')}` : ''}`;
    },
    enough = when.length > 1 ? 20 : 80,
    found = [];
  for (const [whose, words] of WHOSE) {
    const all = Array.from({ length: n }, (_, i) => i).filter(i => of(i)[whose] && (none || !groups || truths.groups.many[i])),
      some = all.filter((_, k) => k % Math.ceil(all.length / enough) === 0);
    const lost = some.flatMap(i => {
      const truth = of(i),
        group = none ? null : groups ? truth : truths.groups.of(nodes[i].cluster || 0),
        at = never(place => apart(thing(place, truth), under(place, group)), least);
      return at ? [at] : [];
    });
    // one of a few may have been given that colour by chance
    const chance = lost.length <= Math.max(some.length / 10, some.length < 5 ? 0 : 1);
    if (some.length) found.push({ words, asked: some.length, lost: chance ? 0 : lost.length, at: chance ? null : lost[0] });
  }
  const gone = found.filter(f => f.lost),
    sum = key => gone.reduce((all, f) => all + f[key], 0);
  if (gone.length)
    return `${name}.colour: ${sum('lost')} of ${sum('asked')} ${groups ? 'groups' : 'things'}${gone.length < found.length ? ' ' + gone.map(f => f.words).join(' or ') : ''} have so nearly the colour of what lies around them that nobody would find them${where(gone[0].at)}. They may be faint or small, and may not be hidden.`;
  // over the glass of the window a wire lies on every colour there is, and is never lost on all of them
  if (parts.ties && made.graph !== 'cloisonne')
    for (const agent of [0, 1])
      for (const strength of [1, 0.6, 0.3]) {
        const colour = parts.ties.value('colour', { strength, agent });
        const at = colour && never(place => apart(fromLight(onScreen(colour)), under(place)), LOST, 1 / 2); // they have one colour everywhere
        if (at)
          return `ties.colour: ${agent ? 'those an agent supposed' : 'they'} have so nearly the colour of what lies around them that nobody would find them${where(at)}. They may be faint, and may not be hidden.`;
      }
  return null;
}
function factsTexture(gl, f) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [k, v] of [
    [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
    [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ])
    gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, f.width, f.rows, 0, gl.RGBA, gl.FLOAT, f.data);
  return t;
}

/** How a graph changes into a composition and out of it: wear = wardrobe(gl, programs, { land: [VS, FS] }), then
    await wear(composed, facts) gives { land, facts }, or null for none. One is worn at a time, the last one asked for:
    undefined when another was asked for meanwhile. What was worn before is let go of. */
export function wardrobe(gl, programs, sources) {
  let turn = 0,
    worn = null;
  const letGo = w => {
    if (!w) return;
    gl.deleteTexture(w.facts);
    for (const name of Object.keys(sources)) gl.deleteProgram(w[name].p);
  };
  return async (composed, truths) => {
    const mine = ++turn;
    let next = null;
    if (composed) {
      const made = Object.entries(sources).map(async ([name, [vs, fs]]) => [
        name,
        await programs.another(name, into(vs, composed), into(fs, composed, composed.graph !== 'pixelfield')), // its squares are too large to measure a line by
      ]);
      next = Object.fromEntries(await Promise.all(made));
      next.facts = factsTexture(gl, truths);
    }
    if (mine !== turn) return letGo(next);
    letGo(worn);
    return (worn = next);
  };
}
/** Of how many ties a line stands for, out of the most that one does: their strength. */
export const strength = (n, most) => 0.3 + 0.7 * Math.sqrt(Math.min(1, n / Math.max(1, most)));
const STEPS = 11;
/** For a shader that draws ties: tieOf(strength, agent) is their colour, and how much of them is seen. */
export const TIES = `
uniform vec4 uTies[${2 * STEPS}];
vec4 tieOf(float strength, bool agent){ return uTies[int(clamp(strength, 0.0, 1.0) * ${STEPS - 1}.0 + 0.5) + (agent ? ${STEPS} : 0)]; }`;
/** What it reads: [r, g, b, seen] for each strength, and again for the ties an agent supposed. colour, seen: what they
    are where the composition says nothing. */
export const tiesOf = (composed, colour, seen) =>
  new Float32Array(
    [0, 1].flatMap(agent =>
      Array.from({ length: STEPS }, (_, i) => {
        const at = { strength: i / (STEPS - 1), agent },
          t = composed.parts.ties;
        return [...(t?.value('colour', at) || colour), t?.value('seen', at) ?? seen];
      }).flat(),
    ),
  );
/** Before drawing with one of them: what is true of each thing, and the time, which stands still for whoever asked for no movement. */
export function dress(gl, worn, { u }, time, reduced, unit = 5) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, worn.facts);
  gl.uniform1i(u.uFacts ?? null, unit);
  gl.uniform1f(u.uClock ?? null, reduced ? STILL : time % LONGEST);
}

const written = c => toLight(c).map(v => Math.round(255 * Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
/** A light no lighter than most (0 to 1), as 'r, g, b'. */
export const shade = (light, most) => {
  const [l, a, b] = fromLight(light),
    k = Math.min(1, most / Math.max(l, 1e-3));
  return written([l * k, a * k, b * k]).join(', ');
};
/** A light as #rrggbb. */
export const hexOf = light =>
  '#' +
  written(fromLight(light))
    .map(v => v.toString(16).padStart(2, '0'))
    .join('');
/** The seconds to look at a part at, to see all that it comes to: one, where it does not change. */
export const moments = (part, reduced) => (part.uses.has('time') && !reduced ? [STILL, 0, 3, 8, 37, 59, 113, 211] : [STILL]);
/** n places spread over a picture so many of its half heights wide, in no pattern a formula could fall in with: [x, y]. */
export const spots = (n, wide = 1.5) =>
  Array.from({ length: n }, (_, i) => [wide * (2 * ((i * 0.754877666 + 0.5) % 1) - 1), 2 * ((i * 0.569840291 + 0.5) % 1) - 1]);
/** How names are written over a picture whose light there is one of these: ink, halo, and whether the ground is dark.
    least: how well the ink stands out where it does worst, 1 not at all to 21; firm: that is too little to read by
    without a halo that covers what is behind it. */
export function lettering(grounds) {
  const bright = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b,
    against = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
    hex = c => hexOf(toLight(c));
  const all = grounds.map(bright).sort((a, b) => a - b),
    dark = all[all.length >> 1] < 0.2,
    [l, a, b] = fromLight([0, 1, 2].map(i => grounds.reduce((n, g) => n + g[i], 0) / grounds.length)),
    ink = [dark ? 0.965 : 0.2, a * 0.12 + (dark ? 0.004 : 0), b * 0.12 + (dark ? 0.018 : 0)],
    least = against(bright(toLight(ink)), dark ? all.at(-1) : all[0]);
  return {
    dark,
    least,
    firm: least < 4.5,
    ink: hex(ink),
    soft: hex([dark ? 0.86 : 0.33, a * 0.15, b * 0.15 + (dark ? 0.02 : 0)]),
    halo: hex([dark ? Math.min(l, 0.32) : Math.max(l, 0.86), a * 0.7, b * 0.7]),
  };
}
export { fromLight, toLight, FormulaError };
