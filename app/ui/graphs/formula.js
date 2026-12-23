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
   second there can be, whatever is true of a thing. Each part of the tree carries
     lo hi    between which numbers it lies
     slide    how far it can move within one second, leaps not counted
     bends    how often it can turn round within that second
     leaps    when it leaps, and how often within that second: two parts that leap at the same moment leap once
     visits   how often it can come past the same number within that second, where that is known better than from the bends
   A flash is once up and once down. What repeats (a sine, a remainder, noise, picking one after another) turns sliding into
   bends and leaps, and what joins two that move adds up theirs, and one more. */
const HUGE = 1e30; // a graphics card counts to 1e38
const SEEN = 0.1; // what goes up or down by less than a tenth is no flash
const once = v => (v > 0 ? Math.max(1, Math.ceil(v * (1 - 1e-6))) : 0),
  even = n => 2 * Math.ceil(n / 2);
const larger = g => Math.max(Math.abs(g.lo), Math.abs(g.hi)),
  /** How near to nothing it comes. */
  least = g => (g.lo <= 0 && g.hi >= 0 ? 0 : Math.min(Math.abs(g.lo), Math.abs(g.hi))),
  /** Between which numbers fn lies, when it is at its least and its most in the corners. */
  corners = (fn, ...parts) => {
    const all = parts
      .reduce(
        (so, g) =>
          so.flatMap(v => [
            [...v, g.lo],
            [...v, g.hi],
          ]),
        [[]],
      )
      .map(v => fn(...v));
    return [Math.min(...all), Math.max(...all)];
  };
const slides = parts => parts.reduce((n, g) => n + g.slide, 0),
  leapsOf = g => Object.values(g.leaps).reduce((n, k) => n + k, 0),
  visitsOf = g => (g.slide ? (g.visits ?? leapsOf(g) + (g.bends ? even(g.bends) : 1)) : 0);
/** Several that move, as one: when it turns and leaps. */
function joined(parts) {
  const moving = parts.filter(g => g.slide),
    leaps = {};
  for (const g of parts) for (const [k, n] of Object.entries(g.leaps)) leaps[k] = Math.max(n, leaps[k] || 0);
  return {
    slide: slides(parts),
    bends: parts.reduce((n, g) => n + g.bends, 0) + Math.max(0, moving.length - 1),
    leaps,
    visits: moving.length === 1 && parts.every(g => g === moving[0] || !leapsOf(g)) ? moving[0].visits : undefined,
  };
}
/** How often it comes to another whole number, when it moves so far. */
const wholes = (g, slide) => (slide ? once(slide) + (g.bends ? even(g.bends) : 0) + leapsOf(g) : 0);
const steps = (g, n, key) => ({ slide: 0, bends: 0, leaps: n ? { ...g.leaps, [key]: n } : g.leaps, visits: undefined });
const folds = (g, n = visitsOf(g)) => ({ ...g, bends: g.bends + n, visits: undefined });
const repeats = often => g => ({
  ...g,
  bends: g.bends + (g.slide ? once(2 * often * g.slide) + (g.bends ? even(g.bends) : 0) + leapsOf(g) : 0),
  visits: undefined,
});
/** What becomes of the bends and leaps of what goes in; those that are not here keep them. key: what the leaps go by. */
const TURNS = {
  wave: repeats(1),
  sin: repeats(1 / TAU),
  cos: repeats(1 / TAU),
  noise: repeats(1),
  clouds: repeats(2),
  line: repeats(1),
  lch: repeats(1),
  hump: g => folds(g),
  abs: g => folds(g),
  dist: g => folds(g),
  // it turns round on one side, and leaps from 1 to 0 on the other
  angle: (g, key) => {
    const n = visitsOf(g);
    return { ...folds(g, 2 * n), leaps: n ? { ...g.leaps, [key]: n } : g.leaps };
  },
  fract: (g, key) => goesRound(g, g.slide, key),
  floor: (g, key) => steps(g, wholes(g, g.slide), key),
  random: (g, key) => steps(g, wholes(g, 1024 * g.slide), key),
};
for (const f of ['step', '<', '<=', '>', '>=']) TURNS[f] = (g, key) => steps(g, visitsOf(g), key);
for (const f of ['==', '!=']) TURNS[f] = (g, key) => steps(g, 2 * visitsOf(g), key);
function goesRound(g, slide, key) {
  const n = wholes(g, slide);
  return { ...g, leaps: n ? { ...g.leaps, [key]: n } : g.leaps, visits: g.bends || leapsOf(g) ? undefined : n };
}
const power = FUNCTIONS.pow.js;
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
  lightness: a => [0, a.hi],
  mix: (a, b, t) => (a.kind === 'colour' ? [0, Math.max(a.hi, b.hi)] : corners(mixed, a, b, t)),
  if: (a, b, c) => [Math.min(b.lo, c.lo), Math.max(b.hi, c.hi)],
  colourful: a => [0, 3 * a.hi],
  ramp: (t, ...all) => [0, Math.max(...all.map(g => g.hi))],
  pick: (t, ...all) => [0, Math.max(...all.map(g => g.hi))],
};
const NOUGHT = { lo: 0, hi: 0 },
  ONE = { lo: 1, hi: 1 };
/** How far it slides when what goes in slides so far. Those that are not here: as far as that. None slides further than
    from its least to its most each time it turns or leaps. */
const SLIDES = {
  wave: a => 3.15 * a.slide,
  noise: (...p) => 2 * slides(p),
  clouds: (...p) => 5 * slides(p),
  smoothstep: (a, b, x) => (1.5 * slides([a, b, x])) / Math.max(1e-6, least({ lo: b.lo - a.hi, hi: b.hi - a.lo })),
  hump: (x, at, wide) => (wide.slide ? HUGE : (0.86 * slides([x, at])) / Math.max(1e-4, least(wide))),
  ramp: (t, ...all) => t.slide * (all.length - 1) * Math.max(...all.map(g => g.hi)) + slides(all),
  pick: (t, ...all) => slides(all),
  if: (a, b, c) => b.slide + c.slide,
  lch: (l, c, h) => l.slide + c.slide + TAU * Math.min(0.4, larger(c)) * h.slide,
  mix: (a, b, t) => (a.slide + b.slide) * Math.max(1, larger(t)) + t.slide * (larger(a) + larger(b)),
  exp: a => Math.exp(Math.min(20, a.hi)) * a.slide,
  pow: (a, b) =>
    b.slide || b.lo !== b.hi || (a.lo <= 0 && b.hi < 1)
      ? HUGE
      : Math.abs(b.hi) * Math.max(power(a.lo, b.hi - 1), power(a.hi, b.hi - 1)) * a.slide,
  sqrt: () => HUGE,
  angle: () => HUGE,
  line: () => HUGE,
};
/** { kind, cost, beat } of a tree: beat is how often it can flash within a second. What else it gives back is for a name
    that stands for this formula: names may hold it. */
export function check(tree, names) {
  let cost = 0;
  const still = (kind, lo = 0, hi = 1) => ({ kind, lo, hi, slide: 0, bends: 0, leaps: {} });
  const walk = t => {
    const [f, ...parts] = t;
    if (f === 'number') return still('number', t[1], t[1]);
    if (f === 'colour') {
      const [l, a, b] = ofHex(t[1]);
      return still('colour', 0, l + Math.hypot(a, b));
    }
    if (f === 'name') {
      const is = Object.hasOwn(names, t[1]) && names[t[1]];
      if (!is) wrong(`There is no “${t[1]}” here. There is: ${Object.keys(names).join(', ')}`);
      return typeof is === 'string' ? still(is) : { ...still(is.kind), ...is };
    }
    const got = parts.map(walk),
      kinds = got.map(g => g.kind),
      key = JSON.stringify(t);
    const is = (kind, [lo, hi], turns, slide) => {
      if (!(Math.max(-lo, hi) < HUGE)) wrong(`“${f}” can grow without end here: keep it smaller`);
      if (turns.bends > 1e6) turns = { ...turns, bends: 1e6 };
      const most = (turns.bends + leapsOf(turns) + 1) * (hi - lo);
      return { kind, lo, hi, ...turns, slide: slide ? Math.min(slide, most, HUGE) : 0 };
    };
    if (Object.hasOwn(OPERATORS, f)) {
      const how = OPERATORS[f][kinds.join(' ')],
        [a, b] = got,
        light = how?.[0] === 'colour',
        both = joined(got);
      if (!how) wrong(`A ${kinds[0]} ${f} a ${kinds[1]} means nothing`);
      cost += how[3];
      if (f === '*') {
        const lies = light ? [0, larger(a) * larger(b)] : corners((x, y) => x * y, a, b);
        return is(how[0], lies, both, a.slide * larger(b) + b.slide * larger(a));
      }
      if (f === '/') {
        const floor = light ? 1e-3 : 1e-5,
          by = Math.max(floor, light ? b.lo : least(b)),
          most = larger(a) / by;
        // where it is divided by nothing it leaps from one end to the other
        const turns = b.slide && by === floor ? { ...folds(both), leaps: { ...both.leaps, [key]: visitsOf(b) } } : both;
        return is(
          how[0],
          light ? [0, most] : least(b) > floor ? corners((x, y) => x / y, a, b) : [-most, most],
          turns,
          a.slide / by + (b.slide * most) / by,
        );
      }
      return is(how[0], f === '+' ? [a.lo + b.lo, a.hi + b.hi] : [a.lo - b.hi, a.hi - b.lo], both, both.slide);
    }
    const how = FUNCTIONS[f],
      same = shape(f, how.takes, kinds);
    cost += how.cost * (f === 'ramp' || f === 'pick' ? parts.length / 2 : 1);
    let turns, slide;
    if (f === '%') {
      const [a, b] = got,
        by = Math.max(1e-9, least(b));
      turns = goesRound(joined(got), a.slide / by + (b.slide * larger(a)) / by ** 2, key);
      slide = a.slide + (b.slide * larger(a)) / by;
    } else if (f === 'if') turns = joined([TURNS.step(got[0], key), got[1], got[2]]);
    else if (f === 'pick') turns = joined([TURNS.floor(got[0], key), ...got.slice(1)]);
    else if (f === 'ramp') {
      const [t] = got,
        knots = parts.length - 3;
      turns = joined([folds(t, Math.min(knots * visitsOf(t), wholes(t, t.slide * (knots + 1)) + visitsOf(t))), ...got.slice(1)]);
    } else if (f === 'pow' && got[0].slide && got[0].lo <= 0 && got[1].lo < 0) {
      const both = joined(got); // nothing to a power below nothing: it leaps there
      turns = { ...both, leaps: { ...both.leaps, [key]: visitsOf(got[0]) } };
    } else turns = TURNS[f]?.(joined(got), key) || joined(got);
    return is(
      how.gives === 's' ? same : how.gives,
      LIES[f]?.(...got) || [0, 1],
      turns,
      slides(got) && (turns.slide || slide) ? (slide ?? SLIDES[f]?.(...got) ?? slides(got)) : 0,
    );
  };
  const all = walk(tree),
    leaps = leapsOf(all),
    far = all.slide + leaps * (all.hi - all.lo);
  return { ...all, beat: Math.min((all.bends + leaps * (all.slide ? 2 : 1)) / 2, far / (2 * SEEN)), cost: Math.round(cost) };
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
