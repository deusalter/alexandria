/* A formula: what an agent writes to say how the graph looks. docs/design/mind.md says why.

     mix(ash, ember, (1 - read)^2) * (0.8 + 0.2 * wave(time * 0.1 + one))

   It is read into a tree here, checked, and written out again: as GLSL for the drawing, and as plain arithmetic for
   measuring it before anyone sees it. Nothing an agent sends is ever run, and no text of its own reaches the shader:
   only the numbers, the names and the functions of this file do.

   There are two kinds of value, numbers and colours. A colour is kept as OKLab, where halfway between two colours looks
   like halfway, and where times 0.5 is darker without being duller.

     read(text)                          the tree; throws a FormulaError that says what is wrong and where
     check(tree, names)                  { kind, cost, beat }; names: { age: 'number', ember: 'colour' }, a number from 0 to 1
                                         unless it says so: { kind: 'number', lo: -1, hi: 1, slide: how far it moves in a second }
     glsl(tree, names, kinds)            the same in GLSL; names: { age: 'facts.x' }, kinds: as for check. GLSL is what it calls
     value(tree, names)                  the same as a number or [L, a, b]; names: { age: 0.4 } */

export class FormulaError extends Error {}
const wrong = (text, at) => {
  throw new FormulaError(at === undefined ? text : `${text} (at character ${at + 1})`);
};

/* ---- reading ---- */
const TOKEN =
  /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|(#[0-9a-fA-F]{6}\b)|([A-Za-z_]\w*)|(<=|>=|==|!=|[-+*/%^()?:,<>]))/y;
const LONGEST = 1200,
  DEEPEST = 60; // a browser refuses a shader whose brackets go 256 deep, and a level here may be two or three there

/** The tree of a formula: ['number', 2], ['colour', '#ff8800'], ['name', 'age'], or [function, ...parts]. */
export function read(text) {
  if (typeof text === 'number' && Number.isFinite(text)) text = String(text);
  if (typeof text !== 'string' || !text.trim()) wrong('A formula is a line of text');
  if (text.length > LONGEST) wrong(`A formula has at most ${LONGEST} characters`);
  const tokens = [];
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < text.trimEnd().length;) {
    const at = TOKEN.lastIndex,
      m = TOKEN.exec(text);
    if (!m) wrong(`“${text.slice(at).trim().slice(0, 12)}” cannot be read`, at);
    tokens.push({ number: m[1], colour: m[2], name: m[3], sign: m[4], at });
  }
  let i = 0,
    deep = 0;
  const sign = s => tokens[i]?.sign === s && !!++i;
  const need = s => sign(s) || wrong(`“${s}” is missing`, tokens[i]?.at ?? text.length);
  const left = (next, signs) => () => {
    let tree = next();
    for (let s; signs.includes((s = tokens[i]?.sign));) {
      i++;
      tree = [s, tree, next()];
    }
    return tree;
  };
  const choice = () => {
    if (++deep > DEEPEST) wrong('It is nested too deep');
    const tree = either();
    let whole = tree;
    if (sign('?')) {
      const yes = choice();
      need(':');
      whole = ['if', tree, yes, choice()];
    }
    deep--;
    return whole;
  };
  const single = () => {
    const t = tokens[i++];
    if (!t) wrong('It ends too early');
    if (t.number) {
      const v = Number(t.number);
      return v <= 1e6 ? ['number', v < 1e-9 ? 0 : v] : wrong(`${t.number} is too large: at most a million`, t.at);
    }
    if (t.colour) return ['colour', t.colour.toLowerCase()];
    if (t.name === 'not' && tokens[i]?.sign !== '(') return ['not', single()];
    if (t.name && sign('(')) {
      if (!Object.hasOwn(FUNCTIONS, t.name))
        wrong(
          `There is no function “${t.name}”. There is: ${Object.keys(FUNCTIONS)
            .filter(k => /^[a-z]/.test(k))
            .join(', ')}`,
          t.at,
        );
      const parts = [];
      if (!sign(')')) {
        do parts.push(choice());
        while (sign(','));
        need(')');
      }
      return [t.name, ...parts];
    }
    if (t.name) return ['name', t.name];
    if (t.sign === '(') {
      const tree = choice();
      need(')');
      return tree;
    }
    return wrong(`“${t.sign}” is not expected here`, t.at);
  };
  const power = () => {
    const tree = single();
    return sign('^') ? ['pow', tree, minus()] : tree;
  };
  const minus = () => (sign('-') ? ['*', ['number', -1], minus()] : sign('+') ? minus() : power());
  const times = left(minus, ['*', '/', '%']);
  const plus = left(times, ['+', '-']);
  const compare = left(plus, ['<', '<=', '>', '>=', '==', '!=']);
  const both = () => {
    let tree = compare();
    while (tokens[i]?.name === 'and') (i++, (tree = ['and', tree, compare()]));
    return tree;
  };
  const either = () => {
    let tree = both();
    while (tokens[i]?.name === 'or') (i++, (tree = ['or', tree, both()]));
    return tree;
  };
  const tree = choice();
  if (i < tokens.length)
    wrong(`“${tokens[i].number || tokens[i].colour || tokens[i].name || tokens[i].sign}” is not expected here`, tokens[i].at);
  if (depth(tree) > DEEPEST) wrong(`It is nested too deep, or too long a chain of signs: at most ${DEEPEST}, one within the other`);
  return tree;
}
function depth(tree) {
  return 1 + tree.slice(1).reduce((most, part) => (Array.isArray(part) ? Math.max(most, depth(part)) : most), 0);
}

/* ---- colours ---- */
export const fromLight = ([r, g, b]) => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
    m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
export const toLight = ([L, a, b]) => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(v => Math.max(0, v));
};
export const ofHex = hex =>
  fromLight(
    [1, 3, 5].map(i => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }),
  );

/* ---- the functions ----
   takes: what goes in, n a number, c a colour, ? it may be left out, * more of the same; gives; cost, where 1 is an
   addition; and the two ways it is written. */
const clamp = (v, a = 0, b = 1) => Math.min(Math.max(a, b), Math.max(a, v)),
  mixed = (a, b, t) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * clamp(t)) : a + (b - a) * t),
  fract = v => v - Math.floor(v);
const hash = (x, y, z) => {
  // the same as f_hash below
  let a = fract(x * 0.1031),
    b = fract(y * 0.103),
    c = fract(z * 0.0973);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d;
  b += d;
  c += d;
  return fract((a + b) * c);
};
const slope = (x, y, z) => {
  // the same as f_slope below
  let a = fract(x * 0.1031),
    b = fract(y * 0.103),
    c = fract(z * 0.0973);
  const d = a * (b + 33.33) + b * (a + 33.33) + c * (c + 33.33);
  a += d;
  b += d;
  c += d;
  return [fract((a + b) * c) * 2 - 1, fract((a + a) * b) * 2 - 1, fract((b + a) * a) * 2 - 1];
};
const noise = (x, y, z = 0) => {
  // slopes at the corners of a grid, not heights: heights would show the grid
  const at = [x, y, z + 0.37],
    cell = at.map(Math.floor),
    f = at.map((v, i) => v - cell[i]),
    [u, v, w] = f.map(t => t * t * t * (t * (t * 6 - 15) + 10));
  const corner = (a, b, c) => slope(cell[0] + a, cell[1] + b, cell[2] + c).reduce((n, g, i) => n + g * (f[i] - [a, b, c][i]), 0),
    plane = c => mixed(mixed(corner(0, 0, c), corner(1, 0, c), u), mixed(corner(0, 1, c), corner(1, 1, c), u), v);
  return clamp(0.5 + mixed(plane(0), plane(1), w));
};
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (Math.abs(b - a) < 1e-6 ? 1e-6 : b - a));
  return t * t * (3 - 2 * t);
};
const TAU = Math.PI * 2;
const n = (takes, cost, js, gl) => ({ takes, gives: 'number', cost, js, gl });
const c = (takes, cost, js, gl) => ({ takes, gives: 'colour', cost, js, gl });
const call =
  name =>
  (...parts) =>
    `${name}(${parts.join(', ')})`;

export const FUNCTIONS = {
  '<': n(
    'nn',
    1,
    (a, b) => +(a < b),
    (a, b) => `float(${a} < ${b})`,
  ),
  '<=': n(
    'nn',
    1,
    (a, b) => +(a <= b),
    (a, b) => `float(${a} <= ${b})`,
  ),
  '>': n(
    'nn',
    1,
    (a, b) => +(a > b),
    (a, b) => `float(${a} > ${b})`,
  ),
  '>=': n(
    'nn',
    1,
    (a, b) => +(a >= b),
    (a, b) => `float(${a} >= ${b})`,
  ),
  '==': n(
    'nn',
    1,
    (a, b) => +(Math.abs(a - b) < 1e-3),
    (a, b) => `float(abs(${a} - ${b}) < 1e-3)`,
  ),
  '!=': n(
    'nn',
    1,
    (a, b) => +(Math.abs(a - b) >= 1e-3),
    (a, b) => `float(abs(${a} - ${b}) >= 1e-3)`,
  ),
  '%': n('nn', 2, (a, b) => (b ? a - b * Math.floor(a / b) : 0), call('f_mod')),
  and: n('nn', 1, Math.min, call('min')),
  or: n('nn', 1, Math.max, call('max')),
  not: n(
    'n',
    1,
    a => 1 - a,
    a => `(1.0 - ${a})`,
  ),
  sin: n('n', 2, Math.sin, call('sin')),
  cos: n('n', 2, Math.cos, call('cos')),
  wave: n('n', 2, a => 0.5 + 0.5 * Math.sin(a * TAU), call('f_wave')),
  abs: n('n', 1, Math.abs, call('abs')),
  floor: n('n', 1, Math.floor, call('floor')),
  fract: n('n', 1, fract, call('fract')),
  sqrt: n(
    'n',
    2,
    a => Math.sqrt(Math.max(0, a)),
    a => `sqrt(max(${a}, 0.0))`,
  ),
  exp: n(
    'n',
    3,
    a => Math.exp(Math.min(a, 20)),
    a => `exp(min(${a}, 20.0))`,
  ),
  pow: n('nn', 3, (a, b) => (a <= 0 ? 0 : Math.min(a ** b, 1e9)), call('f_pow')),
  min: n('nn*', 1, Math.min, (...p) => p.reduce((a, b) => `min(${a}, ${b})`)),
  max: n('nn*', 1, Math.max, (...p) => p.reduce((a, b) => `max(${a}, ${b})`)),
  clamp: n('nn?n?', 2, clamp, (a, lo = '0.0', hi = '1.0') => `f_clamp(${a}, ${lo}, ${hi})`),
  step: n('nn', 1, (edge, x) => +(x >= edge), call('step')),
  smoothstep: n('nnn', 3, smooth, call('f_smooth')),
  hump: n('nnn', 3, (x, at, wide) => Math.exp(-(((x - at) / Math.max(1e-4, Math.abs(wide))) ** 2)), call('f_hump')),
  dist: n('nn', 2, Math.hypot, (x, y) => `length(vec2(${x}, ${y}))`),
  angle: n('nn', 4, (x, y) => Math.atan2(y, x + 1e-9) / TAU + 0.5, call('f_angle')),
  line: n('nn', 3, (x, w) => 1 - smooth(0.02, 0.05, Math.abs(fract(x + 0.5) - 0.5) / Math.max(w, 1e-3)), call('F_LINE')),
  noise: n('nnn?', 12, noise, (x, y, z = '0.0') => `f_noise(vec3(${x}, ${y}, ${z}))`),
  clouds: n(
    'nnn?',
    40,
    (x, y, z = 0) =>
      0.53 * noise(x, y, z) + 0.27 * noise(x * 2.03 + 17, y * 2.03 + 5, z * 1.4) + 0.2 * noise(x * 4.1 + 3, y * 4.1 + 31, z * 1.9),
    (x, y, z = '0.0') => `f_clouds(vec3(${x}, ${y}, ${z}))`,
  ),
  random: n(
    'n',
    2,
    a => hash(Math.floor(a * 1024), 7, 3),
    a => `f_hash(vec3(floor(${a} * 1024.0), 7.0, 3.0))`,
  ),
  lightness: n(
    'c',
    1,
    a => a[0],
    a => `${a}.x`,
  ),

  mix: {
    takes: 'ssn',
    gives: 's',
    cost: 2,
    js: mixed,
    gl: (a, b, t) => `mix(${a}, ${b}, ${t})`,
    glc: (a, b, t) => `mix(${a}, ${b}, clamp(${t}, 0.0, 1.0))`,
  },
  if: { takes: 'nss', gives: 's', cost: 1, js: (a, b, d) => (a > 0.5 ? b : d), gl: (a, b, d) => `(${a} > 0.5 ? ${b} : ${d})` },
  ramp: c(
    'ncc*',
    6,
    (t, ...all) => {
      const at = clamp(t) * (all.length - 1),
        i = Math.min(all.length - 2, Math.floor(at));
      return mixed(all[i], all[i + 1], at - i);
    },
    call('f_ramp'),
  ),
  pick: c('ncc*', 4, (t, ...all) => all[((Math.floor(t + 0.001) % all.length) + all.length) % all.length], call('f_pick')),
  lch: c('nnn', 4, (l, ch, h) => [clamp(l), clamp(ch, 0, 0.4) * Math.cos(h * TAU), clamp(ch, 0, 0.4) * Math.sin(h * TAU)], call('f_lch')),
  light: c(
    'cn',
    1,
    (a, l) => [clamp(l), a[1], a[2]],
    (a, l) => `vec3(clamp(${l}, 0.0, 1.0), ${a}.yz)`,
  ),
  colourful: c(
    'cn',
    1,
    (a, k) => [a[0], a[1] * clamp(k, 0, 3), a[2] * clamp(k, 0, 3)],
    (a, k) => `(${a} * vec3(1.0, vec2(clamp(${k}, 0.0, 3.0))))`,
  ),
};
/* + - * / know numbers and colours. */
const plusLight = (a, b) => fromLight(toLight(a).map((v, i) => v + toLight(b)[i]));
const OPERATORS = {
  '+': {
    'number number': ['number', (a, b) => a + b, (a, b) => `(${a} + ${b})`, 1],
    'colour colour': ['colour', plusLight, call('f_add'), 12],
  },
  '-': { 'number number': ['number', (a, b) => a - b, (a, b) => `(${a} - ${b})`, 1] },
  '*': {
    'number number': ['number', (a, b) => a * b, (a, b) => `(${a} * ${b})`, 1],
    'colour number': ['colour', (a, b) => a.map(v => v * Math.max(0, b)), (a, b) => `(${a} * max(${b}, 0.0))`, 1],
    'number colour': ['colour', (a, b) => b.map(v => v * Math.max(0, a)), (a, b) => `(${b} * max(${a}, 0.0))`, 1],
  },
  '/': {
    'number number': ['number', (a, b) => a / (Math.abs(b) < 1e-5 ? 1e-5 : b), call('f_div'), 2],
    'colour number': ['colour', (a, b) => a.map(v => v / Math.max(b, 1e-3)), (a, b) => `(${a} / max(${b}, 1e-3))`, 2],
  },
};

/* Nothing is written twice, or a formula of a few lines could become a shader of millions: ramp and pick are functions,
   one for each number of colours. */
const MOST_COLOURS = 16;
const several = Array.from({ length: MOST_COLOURS - 1 }, (_, i) => i + 2)
  .map(n => {
    const all = Array.from({ length: n }, (_, i) => i),
      takes = all.map(i => `vec3 c${i}`).join(', ');
    return `vec3 f_ramp(float t, ${takes}){ t = clamp(t, 0.0, 1.0) * ${n - 1}.0; vec3 c = c0; ${all
      .slice(1)
      .map(i => `c = mix(c, c${i}, clamp(t - ${i - 1}.0, 0.0, 1.0));`)
      .join(' ')} return c; }
vec3 f_pick(float t, ${takes}){ t = f_mod(floor(t + 0.001), ${n}.0); return ${all
      .slice(1)
      .map(i => `t < ${i - 1}.5 ? c${i - 1} :`)
      .join(' ')} c${n - 1}; }`;
  })
  .join('\n');
/** What the functions need. The place it is written into says whether F_LINE can measure a pixel (F_PIXELS). */
export const GLSL = `
float f_hash(vec3 p){ p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
vec3 f_slope(vec3 p){ p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx) * 2.0 - 1.0; }
float f_noise(vec3 p){ p.z += 0.37; vec3 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
#define F_AT(a, b, c) dot(f_slope(i + vec3(a, b, c)), f - vec3(a, b, c))
  float n = mix(mix(mix(F_AT(0,0,0), F_AT(1,0,0), u.x), mix(F_AT(0,1,0), F_AT(1,1,0), u.x), u.y),
                mix(mix(F_AT(0,0,1), F_AT(1,0,1), u.x), mix(F_AT(0,1,1), F_AT(1,1,1), u.x), u.y), u.z);
  return clamp(0.5 + n, 0.0, 1.0); }
float f_clouds(vec3 p){ return 0.53 * f_noise(p) + 0.27 * f_noise(p * vec3(2.03, 2.03, 1.4) + vec3(17.0, 5.0, 0.0)) + 0.2 * f_noise(p * vec3(4.1, 4.1, 1.9) + vec3(3.0, 31.0, 0.0)); }
float f_clamp(float x, float lo, float hi){ return clamp(x, lo, max(lo, hi)); }
float f_wave(float x){ return 0.5 + 0.5 * sin(x * 6.2831853); }
float f_mod(float a, float b){ return b == 0.0 ? 0.0 : a - b * floor(a / b); }
float f_pow(float a, float b){ return a <= 0.0 ? 0.0 : min(pow(a, b), 1e9); }
float f_div(float a, float b){ return a / (abs(b) < 1e-5 ? 1e-5 : b); }
float f_smooth(float a, float b, float x){ float d = b - a; float t = clamp((x - a) / (abs(d) < 1e-6 ? 1e-6 : d), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float f_hump(float x, float at, float w){ float d = (x - at) / max(abs(w), 1e-4); return exp(-d * d); }
float f_angle(float x, float y){ return atan(y, x + 1e-9) / 6.2831853 + 0.5; }
#ifdef F_PIXELS
float F_LINE(float x, float w){ float f = max(fwidth(x), 1e-6); w = max(w, 0.0); return (1.0 - smoothstep(max(w * 0.5 - 0.5, 0.0), w * 0.5 + 0.5, abs(fract(x + 0.5) - 0.5) / f)) * (1.0 - smoothstep(0.25, 0.6, f)); }
#else
float F_LINE(float x, float w){ return 1.0 - smoothstep(0.02, 0.05, abs(fract(x + 0.5) - 0.5) / max(w, 1e-3)); }
#endif
vec3 f_lch(float l, float c, float h){ c = clamp(c, 0.0, 0.4); return vec3(clamp(l, 0.0, 1.0), c * cos(h * 6.2831853), c * sin(h * 6.2831853)); }
vec3 f_light(vec3 c){ float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z, m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z, s = c.x - 0.0894841775 * c.y - 1.291485548 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return max(vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), 0.0); }
vec3 f_lab(vec3 c){ c = max(c, 0.0); vec3 k = pow(vec3(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b, 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b, 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b), vec3(1.0 / 3.0));
  return vec3(0.2104542553 * k.x + 0.793617785 * k.y - 0.0040720468 * k.z, 1.9779984951 * k.x - 2.428592205 * k.y + 0.4505937099 * k.z, 0.0259040371 * k.x + 0.7827717662 * k.y - 0.808675766 * k.z); }
vec3 f_add(vec3 a, vec3 b){ return f_lab(f_light(a) + f_light(b)); }
${several}
`;

/* ---- checking ---- */
const LETTERS = { n: 'number', c: 'colour' };
function shape(name, takes, given) {
  // what each part should be; s: the same as the other s
  const want = [];
  for (const m of takes.matchAll(/([ncs])([?*]?)/g)) {
    if (m[2] === '*') while (want.length < given.length) want.push(m[1]);
    else if (m[2] !== '?' || want.length < given.length) want.push(m[1]);
  }
  if (given.length > MOST_COLOURS + 1) wrong(`${name} takes at most ${MOST_COLOURS} ${takes.includes('c') ? 'colours' : 'numbers'}`);
  if (want.length !== given.length) wrong(`${name} takes ${want.length} parts, not ${given.length}`);
  const same = want.map((w, i) => w === 's' && given[i]).filter(Boolean);
  if (same.length && same.some(k => k !== same[0])) wrong(`${name} needs two numbers or two colours`);
  want.forEach(
    (w, i) => w !== 's' && LETTERS[w] !== given[i] && wrong(`Part ${i + 1} of ${name} is a ${given[i]}, and should be a ${LETTERS[w]}`),
  );
  return same[0];
}
/* Nothing may flash. How often a formula can go up and down within a second is found before it is drawn, for the worst
   second there can be, whatever is true of a thing. Each number in the tree carries
     lo hi    between which numbers it lies
     slide    how far it can move within one second, leaps not counted
     bends    how often it can turn round within that second
     kinks    how often it can go faster or slower: two that go the same way, one in steps and one evenly, turn as often
              when one is taken from the other
     leaps    when it leaps, and how often within that second: two parts that leap at the same moment leap once
     jump     how far all those leaps can go together
     visits   how often it can slide past the same number within that second, where that is known better than from the bends
     round    where it goes round and round (fract): the middle of what it goes through, and how far that is
   A colour carries that twice, for its lightness (light) and for its tint, which lies in a box and not between two numbers.
   A flash is once up and once down. What repeats (a sine, a remainder, noise, picking one after another) turns sliding into
   bends and leaps, and what joins two that move adds up theirs, and one more. */
const HUGE = 1e30; // a graphics card counts to 1e38
const SEEN = 0.1; // what goes up or down by less than a tenth is no flash
const NONE = {};
const sum = list => list.reduce((a, b) => a + b, 0);
const once = v => (v > 0 ? Math.max(1, Math.ceil(v * (1 - 1e-6))) : 0),
  even = n => 2 * Math.ceil(n / 2);
const still = (lo, hi = lo) => ({ kind: 'number', lo, hi, slide: 0, jump: 0, bends: 0, kinks: 0, leaps: NONE });
const larger = g => Math.max(Math.abs(g.lo), Math.abs(g.hi)),
  /** How near to nothing it comes. */
  least = g => (g.lo <= 0 && g.hi >= 0 ? 0 : Math.min(Math.abs(g.lo), Math.abs(g.hi))),
  /** Between which numbers fn lies, when it is at its least and its most in the corners. */
  corners = (fn, ...parts) => {
    const all = parts.reduce((so, g) => so.flatMap(v => [g.lo, g.hi].map(x => [...v, x])), [[]]).map(v => fn(...v));
    return [Math.min(...all), Math.max(...all)];
  };
const moves = g => g.slide > 0 || g.jump > 0,
  leapsOf = g => sum(Object.values(g.leaps)),
  visitsOf = g => (g.slide ? (g.visits ?? leapsOf(g) + g.bends + 1) : 0);
/* A tint: [a, b] of a colour (OKLab), somewhere in a box. It has no sign, so its size counts from nothing. */
const tint = (box, moving = still(0)) => ({ ...moving, box, lo: 0, hi: Math.hypot(...box.map(([lo, hi]) => Math.max(-lo, hi))) });
const spanOf = g => (g.box ? Math.hypot(...g.box.map(([lo, hi]) => hi - lo)) : g.hi - g.lo),
  /** How far two of them can be apart. */
  apart = (a, b) =>
    a.box ? Math.hypot(...a.box.map(([lo, hi], i) => Math.max(b.box[i][1] - lo, hi - b.box[i][0]))) : Math.max(b.hi - a.lo, a.hi - b.lo),
  hull = all =>
    all[0].box
      ? tint([0, 1].map(i => [Math.min(...all.map(g => g.box[i][0])), Math.max(...all.map(g => g.box[i][1]))]))
      : { lo: Math.min(...all.map(g => g.lo)), hi: Math.max(...all.map(g => g.hi)) };

/** Several that move, as one: when it turns and leaps. */
function joined(parts) {
  const moving = parts.filter(moves),
    leaps = {};
  for (const g of moving) for (const [k, n] of Object.entries(g.leaps)) leaps[k] = Math.max(n, leaps[k] || 0);
  const more = Math.max(0, moving.filter(g => g.slide).length - 1),
    kinks = sum(moving.map(g => g.kinks)) + more;
  return {
    slide: sum(moving.map(g => g.slide)),
    jump: sum(moving.map(g => g.jump)),
    bends: more ? kinks : sum(moving.map(g => g.bends)),
    kinks,
    leaps,
    visits: moving.length === 1 ? moving[0].visits : undefined,
  };
}
/** How often it comes to another whole number, when it moves so far. */
const wholes = (g, slide) => (g.slide ? once(slide) + (g.bends ? even(g.bends) : 0) + leapsOf(g) : 0);
/** It leaps so often, and does not move between. */
const steps = (g, n, key) => ({ slide: 0, jump: 0, bends: 0, kinks: 0, leaps: n ? { ...g.leaps, [key]: n } : g.leaps });
const folds = (g, n = visitsOf(g)) => ({ ...g, bends: g.bends + n, kinks: g.kinks + n, visits: undefined, round: undefined });
/** It is turned over at a number: what lies below is as far above. */
function foldedAt(g, at = 0) {
  if (g.lo >= at || g.hi <= at) return { ...g, round: undefined };
  if (!g.round || Math.abs(g.round.at - at) > 1e-9 * g.round.far) return folds(g);
  // fract(x) - 0.5 leaps from one half to minus one half: turned over it does not leap, but goes to and fro
  const { [g.round.key]: gone, ...leaps } = g.leaps,
    inner = { ...g, leaps };
  return toAndFro(
    inner,
    folds({ ...inner, jump: g.round.jump }, once((2 * g.slide) / g.round.far) + (g.bends ? even(g.bends) : 0) + leapsOf(inner)),
  );
}
const repeats = (g, often = 1) => folds(g, g.slide ? once(2 * often * g.slide) + (g.bends ? even(g.bends) : 0) + leapsOf(g) : 0);
/** To and fro alike, again and again: it is past a number as often as it turns, where any other is once more. */
const toAndFro = (g, by) => (g.slide && !g.bends && !leapsOf(g) ? { ...by, visits: even(by.bends) } : by);
/** It goes round and round: so far in all, and it leaps so far each time. far: how far it goes each time, where that never changes. */
function round(g, slide, key, leap, far = leap) {
  const n = wholes(g, slide);
  return {
    ...g,
    leaps: n ? { ...g.leaps, [key]: n } : g.leaps,
    jump: g.jump + n * leap,
    visits: g.bends || leapsOf(g) ? undefined : n,
    round: far ? { at: far / 2, far, key, jump: g.jump } : undefined,
  };
}
const power = FUNCTIONS.pow.js;
const NOUGHT = still(0),
  ONE = still(1);
/** Between which numbers a function lies. All others lie between 0 and 1. */
const LIES = {
  sin: () => [-1, 1],
  cos: () => [-1, 1],
  not: a => [1 - a.hi, 1 - a.lo],
  and: (a, b) => [Math.min(a.lo, b.lo), Math.min(a.hi, b.hi)],
  or: (a, b) => [Math.max(a.lo, b.lo), Math.max(a.hi, b.hi)],
  min: (...p) => [Math.min(...p.map(g => g.lo)), Math.min(...p.map(g => g.hi))],
  max: (...p) => [Math.max(...p.map(g => g.lo)), Math.max(...p.map(g => g.hi))],
  abs: a => [least(a), larger(a)],
  floor: a => [Math.floor(a.lo), Math.floor(a.hi)],
  sqrt: a => corners(FUNCTIONS.sqrt.js, a),
  exp: a => corners(FUNCTIONS.exp.js, a),
  pow: (a, b) => {
    const [lo, hi] = corners(power, a, b);
    return a.lo > 0 ? [lo, hi] : [0, a.hi <= 0 ? 0 : b.lo < 0 ? 1e9 : Math.max(1, hi)];
  },
  '%': (a, b) => [Math.min(0, b.lo), Math.max(0, b.hi)],
  clamp: (a, from = NOUGHT, to = ONE) => [clamp(a.lo, from.lo, Math.max(from.lo, to.lo)), clamp(a.hi, from.hi, Math.max(from.hi, to.hi))],
  dist: (a, b) => [Math.hypot(least(a), least(b)), Math.hypot(larger(a), larger(b))],
  '*': (a, b) => corners((x, y) => x * y, a, b),
  '+': (a, b) => [a.lo + b.lo, a.hi + b.hi],
  '-': (a, b) => [a.lo - b.hi, a.hi - b.lo],
  '/': (a, b) => (least(b) > NEAR ? corners((x, y) => x / y, a, b) : [-larger(a) / NEAR, larger(a) / NEAR]),
};
const NEAR = 1e-5, // nothing is divided by less
  nearest = b => Math.max(NEAR, least(b));
/** How far it moves when what goes in moves so far. Those that are not here: as far as all of that. */
const any = by => (by.some(v => v > 0) ? HUGE : 0);
const FAR = {
  wave: ([by]) => 3.15 * by,
  noise: by => 2 * sum(by),
  clouds: by => 5 * sum(by),
  smoothstep: (by, a, b) => (1.5 * sum(by)) / Math.max(1e-6, least({ lo: b.lo - a.hi, hi: b.hi - a.lo })),
  hump: ([x, at, w], a, b, wide) => (w ? HUGE : (0.86 * (x + at)) / Math.max(1e-4, least(wide))),
  exp: ([by], a) => Math.exp(Math.min(20, a.hi)) * by,
  pow: ([x, y], a, b) =>
    y || b.lo !== b.hi || (a.lo <= 0 && b.hi < 1)
      ? any([x, y])
      : Math.abs(b.hi) * Math.max(power(a.lo, b.hi - 1), power(a.hi, b.hi - 1)) * x,
  sqrt: any,
  angle: any,
  line: any,
  '*': ([x, y], a, b) => x * larger(b) + y * larger(a),
  '/': ([x, y], a, b) => (x + (y * larger(a)) / nearest(b)) / nearest(b),
  '%': ([x, y], a, b) => x + (y * larger(a)) / Math.max(1e-9, least(b)),
};
/** How often it goes faster or slower each time what goes in comes past. */
const KINKS = {
  min: 1,
  max: 1,
  and: 1,
  or: 1,
  clamp: 2,
  smoothstep: 4,
  hump: 4,
  line: 4,
  dist: 1,
  angle: 1,
  sqrt: 1,
  exp: 1,
  pow: 1,
  '/': 1,
};
/** Several that say together where something is: while each goes one way, so do they. */
const along = p => ({ ...joined(p), bends: sum(p.map(g => g.bends)) });
/** What becomes of the bends and leaps of what goes in; those that are not here join them. key: what the leaps go by. */
const TURNS = {
  wave: (key, a) => toAndFro(a, repeats(a)),
  sin: (key, a) => toAndFro(a, repeats(a, 1 / TAU)),
  cos: (key, a) => toAndFro(a, repeats(a, 1 / TAU)),
  noise: (key, ...p) => repeats(along(p)),
  clouds: (key, ...p) => repeats(along(p), 3),
  line: (key, ...p) => repeats(joined(p)),
  // it is (x - from) / (to - from)
  smoothstep: (key, from, to, x) => TURNS['/'](key, numberOf('-', [x, from]), numberOf('-', [to, from])),
  hump: (key, x, at, wide) => joined([foldedAt(numberOf('-', [x, at])), foldedAt(wide)]),
  abs: (key, a) => foldedAt(a),
  dist: (key, a, b) => joined([foldedAt(a), foldedAt(b)]),
  // it turns round on one side, and leaps from 1 to 0 on the other
  angle: (key, ...p) => {
    const g = joined(p),
      n = visitsOf(g);
    return { ...folds(g, 2 * n), leaps: n ? { ...g.leaps, [key]: n } : g.leaps };
  },
  fract: (key, a) => round(a, a.slide, key, 1),
  floor: (key, a) => steps(a, wholes(a, a.slide), key),
  random: (key, a) => steps(a, wholes(a, 1024 * a.slide), key),
  '%': (key, a, b) => {
    const by = Math.max(1e-9, least(b));
    return round(
      joined([a, b]),
      a.slide / by + (b.slide * larger(a)) / by ** 2,
      key,
      Math.max(larger(b), 1e-9),
      exact(b) && b.lo > 0 ? b.lo : 0,
    );
  },
  // where it is divided by nothing it leaps from one end to the other
  '/': (key, a, b) => {
    const g = joined([a, b]),
      n = least(b) > NEAR ? 0 : visitsOf(b);
    return n ? { ...folds(g), leaps: { ...g.leaps, [key]: n } } : g;
  },
  // nothing to a power below nothing: it leaps there
  pow: (key, a, b) => {
    const g = joined([a, b]),
      n = a.lo <= 0 && b.lo < 0 ? visitsOf(a) : 0;
    return n ? { ...g, leaps: { ...g.leaps, [key]: n } } : g;
  },
};
for (const f of ['step', '<', '<=', '>', '>=']) TURNS[f] = (key, ...p) => steps(joined(p), visitsOf(joined(p)), key);
for (const f of ['==', '!=']) TURNS[f] = (key, ...p) => steps(joined(p), 2 * visitsOf(joined(p)), key);
const LEAPS = ['step', '<', '<=', '>', '>=', '==', '!=', 'random', 'floor']; // they stand still, and leap

/** What a number comes to that is made of others. */
function made(f, turns, lies, slide, jump) {
  if (!lies.box && !(larger(lies) < HUGE)) wrong(`“${f}” can grow without end here: keep it smaller`);
  const leaps = leapsOf(turns),
    bends = Math.min(1e6, turns.bends),
    kinks = Math.min(1e6, Math.max(bends, turns.kinks)),
    span = spanOf(lies);
  const g = {
    kind: 'number',
    ...lies,
    slide: Math.min(slide, (bends + leaps + 1) * span, HUGE),
    jump: Math.min(jump, leaps * span, HUGE),
    bends,
    kinks,
    leaps: turns.leaps,
    visits: turns.visits,
    round: turns.round,
  };
  return moves(g) ? g : { ...g, bends: 0, kinks: 0, leaps: NONE, visits: undefined, round: undefined };
}
/** What a function makes of numbers. */
function numberOf(f, got, key = f) {
  const parts = TURNS[f]?.(key, ...got) || joined(got),
    curved = KINKS[f] && (f !== '/' || moves(got[1])) ? KINKS[f] * visitsOf(joined(got)) : 0,
    turns = curved ? { ...parts, kinks: parts.kinks + curved } : parts,
    [lo, hi] = LIES[f]?.(...got) || [0, 1],
    far = how =>
      FAR[f]?.(
        got.map(g => g[how]),
        ...got,
      ) ?? sum(got.map(g => g[how])),
    fresh = (turns.leaps[key] || 0) - Math.max(0, ...got.map(g => g.leaps[key] || 0));
  if (LEAPS.includes(f)) return made(f, turns, { lo, hi }, 0, f === 'floor' ? got[0].jump + leapsOf(turns) : HUGE);
  const g = made(f, turns, { lo, hi }, far('slide'), far('jump') + (fresh > 0 ? fresh * (hi - lo) : 0));
  if (f === '+' || f === '-' || f === '*' || f === '/') {
    // what goes round and round still does when it is moved or stretched
    const [a, b] = got,
      by = exact(b) ? b.lo : a.lo,
      it = exact(b) ? a.round : exact(a) && f !== '/' ? b.round : undefined;
    if (it) {
      const k = f === '*' ? by : f === '/' ? (Math.abs(by) > NEAR ? 1 / by : 0) : f === '-' && !exact(b) ? -1 : 1,
        at = f === '+' ? by : f === '-' ? (exact(b) ? -by : by) : 0;
      if (k) g.round = { ...it, at: it.at * k + at, far: it.far * Math.abs(k), jump: it.jump * Math.abs(k) };
    }
  } else if (f !== 'fract' && f !== '%') g.round = undefined;
  return g;
}
const exact = g => !moves(g) && g.lo === g.hi;

/** One of several, or what lies between two of them, as t says: for numbers, for how light colours are and for their tints. */
function between(f, t, all, key) {
  const lies = hull(all),
    // where t stands still, it moves no more than the one of them that moves most
    of = how => (moves(t) ? sum : list => Math.max(...list))(all.map(g => g[how])),
    next = (a, i) => (i ? apart(all[i - 1], a) : 0),
    step = Math.max(...all.map(next));
  if (f === 'if' || f === 'pick') {
    const leap = f === 'if' ? numberOf('step', [ONE, t], key) : numberOf('floor', [t], key),
      // t that leaps itself may pass over many of them at once
      far = f === 'if' ? step : t.jump ? spanOf(lies) : Math.max(step, apart(all.at(-1), all[0]));
    return made(f, joined([leap, ...all]), lies, of('slide'), of('jump') + leapsOf(leap) * far);
  }
  if (f === 'mix' && !all[0].box && (t.lo < 0 || t.hi > 1)) {
    // numbers are mixed beyond the two of them as well
    const [a, b] = all,
      [lo, hi] = corners(mixed, a, b, t),
      far = how => (a[how] + b[how]) * Math.max(1, larger(t), larger({ lo: 1 - t.hi, hi: 1 - t.lo })) + t[how] * step;
    return made(f, joined([t, ...all]), { lo, hi }, far('slide'), far('jump'));
  }
  // along several it turns round only at those where the way goes back
  const knots = all.length - 2,
    ways = all.map((g, i) => (i ? Math.sign(g.lo - all[i - 1].lo) : 0)).filter(Boolean),
    back = all.every(g => exact(g) && !g.box) ? ways.filter((way, i) => i && way !== ways[i - 1]).length : knots,
    past = n => Math.min(n * visitsOf(t), wholes(t, t.slide * (knots + 1)) + visitsOf(t)),
    turned = back ? folds(t, past(back)) : t,
    at = { ...turned, kinks: t.kinks + past(knots + 2) },
    far = how => of(how) + t[how] * (knots + 1) * step;
  return made(f, joined([at, ...all]), lies, far('slide'), far('jump'));
}
/** A tint so many times as strong. */
function stronger(f, a, k) {
  const box = a.box.map(([lo, hi]) => corners((x, y) => x * y, { lo, hi }, k));
  return made(f, joined([a, k]), tint(box), ...['slide', 'jump'].map(how => a[how] * larger(k) + k[how] * a.hi));
}
const coloured = (light, tint) => ({ kind: 'colour', light, tint });
const ANY = coloured(
  still(0, 1),
  tint([
    [-0.4, 0.4],
    [-0.4, 0.4],
  ]),
);
/** What a function makes of colours, or a colour of numbers. */
function colourOf(f, got, key) {
  const [a, b, c] = got,
    inside = g => numberOf('clamp', [g]);
  if (f === 'lightness') return a.light;
  if (f === 'light') return coloured(inside(b), a.tint);
  if (f === 'colourful') return coloured(a.light, stronger(f, a.tint, numberOf('clamp', [b, NOUGHT, still(3)])));
  if (f === 'lch') {
    const strong = numberOf('clamp', [b, NOUGHT, still(0.4)]),
      far = how => strong[how] + TAU * strong.hi * c[how],
      box = tint([0, 1].map(() => [-strong.hi, strong.hi]));
    return coloured(inside(a), made(f, joined([strong, repeats(c)]), box, far('slide'), far('jump')));
  }
  if (f === '*' || f === '/') {
    const [it, by] = a.kind === 'colour' ? [a, b] : [b, a],
      k = f === '*' ? numberOf('max', [by, NOUGHT]) : numberOf('/', [ONE, numberOf('max', [by, still(1e-3)])], key);
    return coloured(numberOf('*', [it.light, k]), stronger(f, it.tint, k));
  }
  if (f === '+') {
    const all = [a.light, b.light, a.tint, b.tint],
      size = a.tint.hi + b.tint.hi,
      both = lies => made(f, joined(all), lies, sum(all.map(g => g.slide)), sum(all.map(g => g.jump)));
    return coloured(
      both({ lo: Math.max(a.light.lo, b.light.lo), hi: a.light.hi + b.light.hi }),
      both(tint([0, 1].map(() => [-size, size]))),
    );
  }
  const t = f === 'mix' ? inside(c) : a,
    all = f === 'mix' ? [a, b] : got.slice(1);
  return coloured(
    ...['light', 'tint'].map(part =>
      between(
        f,
        t,
        all.map(g => g[part]),
        key,
      ),
    ),
  );
}
/** { kind, cost, beat } of a tree: beat is how often it can flash within a second. What else it gives back is for a name
    that stands for this formula: names may hold it. */
export function check(tree, names) {
  let cost = 0;
  const walk = t => {
    const [f, ...parts] = t;
    if (f === 'number') return still(t[1]);
    if (f === 'colour') {
      const [l, a, b] = ofHex(t[1]);
      return coloured(
        still(l),
        tint([
          [a, a],
          [b, b],
        ]),
      );
    }
    if (f === 'name') {
      const is = Object.hasOwn(names, t[1]) && names[t[1]];
      if (!is) wrong(`There is no “${t[1]}” here. ${Object.keys(names).length ? `There is: ${Object.keys(names).join(', ')}` : 'It is one for the whole graph, and knows nothing.'}`);
      return is === 'colour' ? ANY : is === 'number' ? still(0, 1) : is.kind === 'colour' ? is : { ...still(0, 1), ...is };
    }
    const got = parts.map(walk),
      kinds = got.map(g => g.kind),
      key = JSON.stringify(t);
    if (Object.hasOwn(OPERATORS, f)) {
      const how = OPERATORS[f][kinds.join(' ')];
      if (!how) wrong(`A ${kinds[0]} ${f} a ${kinds[1]} means nothing`);
      cost += how[3];
      return how[0] === 'colour' ? colourOf(f, got, key) : numberOf(f, got, key);
    }
    const how = FUNCTIONS[f];
    shape(f, how.takes, kinds);
    cost += how.cost * (f === 'ramp' || f === 'pick' ? parts.length / 2 : 1);
    if (kinds.includes('colour') || how.gives === 'colour') return colourOf(f, got, key);
    return f === 'mix'
      ? between(f, got[2], got.slice(0, 2), key)
      : f === 'if'
        ? between(f, got[0], got.slice(1), key)
        : numberOf(f, got, key);
  };
  const all = walk(tree),
    beats = g => (spanOf(g) < SEEN ? 0 : Math.min((g.bends + leapsOf(g) * (g.slide ? 2 : 1)) / 2, (g.slide + g.jump) / (2 * SEEN)));
  return { ...all, beat: all.kind === 'colour' ? Math.max(beats(all.light), beats(all.tint)) : beats(all), cost: Math.round(cost) };
}

/* ---- the two ways it is written ---- */
const number = v => {
  const s = String(Math.abs(v) < 1e-9 ? 0 : Number(v.toPrecision(8)));
  return v < 0 ? `(${number(-v)})`.replace('(', '(-') : /[.e]/.test(s) ? s : s + '.0';
};
const kindIn = (tree, kinds) => check(tree, kinds).kind;

export function glsl(tree, names, kinds) {
  const write = t => {
    const [f, ...parts] = t;
    if (f === 'number') return number(t[1]);
    if (f === 'colour') return `vec3(${ofHex(t[1]).map(number).join(', ')})`;
    if (f === 'name') return names[t[1]];
    const inner = parts.map(write);
    if (Object.hasOwn(OPERATORS, f)) return OPERATORS[f][parts.map(p => kindIn(p, kinds)).join(' ')][2](...inner);
    const how = FUNCTIONS[f];
    return how.glc && kindIn(parts[0], kinds) === 'colour' ? how.glc(...inner) : how.gl(...inner);
  };
  return write(tree);
}

export function value(tree, names) {
  const [f, ...parts] = tree;
  if (f === 'number') return tree[1];
  if (f === 'colour') return ofHex(tree[1]);
  if (f === 'name') return names[tree[1]];
  const got = parts.map(p => value(p, names));
  if (Object.hasOwn(OPERATORS, f)) return OPERATORS[f][got.map(v => (Array.isArray(v) ? 'colour' : 'number')).join(' ')][1](...got);
  return FUNCTIONS[f].js(...got);
}
