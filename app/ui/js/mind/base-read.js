/* What a .base file says: which notes it shows, in what order, and what is worked out from their properties. It is read
   by the rules below and nothing in it is run. What is not known here is told by name, never guessed. */

/** Something a base asks for that is not known here. */
export class Unknown extends Error {}
const unknown = what => {
  throw new Unknown(what);
};

/* ---- its text: the part of YAML that a base is written in ---- */
const bare = s => {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    if (quote) {
      if ((s[i] === '\\' && quote === '"') || (quote === "'" && s.startsWith("''", i))) i++;
      else if (s[i] === quote) quote = null;
    } else if ((s[i] === '"' || s[i] === "'") && /(?:^|[\s[{,:-])$/.test(s.slice(0, i))) quote = s[i];
    else if (s[i] === '#' && (!i || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
};
const pieces = s => {
  const out = [''];
  let quote = null,
    deep = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\' && quote === '"') out[out.length - 1] += c + s[++i];
      else out[out.length - 1] += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === ',' && !deep) {
      out.push('');
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if ('[{('.includes(c)) deep++;
    if (']})'.includes(c)) deep--;
    out[out.length - 1] += c;
  }
  return out.map(x => x.trim()).filter(Boolean);
};
const KEY = /^("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^\s"'[\]{}#&*!|>%@`-][^:]*?|-[^\s:][^:]*?)\s*:(?:\s+|$)/;
function one(s) {
  if (/^".*"$/s.test(s)) return s.slice(1, -1).replace(/\\(u[\da-fA-F]{4}|.)/g, (_, c) => (c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : { n: '\n', t: '\t', r: '\r' }[c] ?? c));
  if (/^'.*'$/s.test(s)) return s.slice(1, -1).replaceAll("''", "'");
  if (/^\[.*\]$/s.test(s)) return pieces(s.slice(1, -1)).map(one);
  if (/^\{.*\}$/s.test(s))
    return Object.fromEntries(pieces(s.slice(1, -1)).map(p => {
      const m = KEY.exec(p.includes(': ') ? p : p + ': ');
      return m ? [one(m[1]), one(p.slice(m[0].length))] : [p, null];
    }));
  if (/^(?:\[[^\]]*|\{[^}]*)$/s.test(s)) unknown(s); // a list that never ends
  if (/^(?:null|~|)$/i.test(s)) return null;
  if (/^(?:true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : s;
}
/** The words of a base as lists and names. */
export function yamlOf(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => ({ deep: l.length - l.trimStart().length, raw: l, said: bare(l).trim() }));
  let i = 0;
  const skip = () => {
    while (i < lines.length && !lines[i].said) i++;
    return lines[i];
  };
  const block = (sign, deep) => {
    const out = [];
    while (i < lines.length && (!lines[i].raw.trim() || lines[i].deep > deep)) out.push(lines[i++].raw);
    const by = Math.min(...out.filter(l => l.trim()).map(l => l.length - l.trimStart().length)),
      words = out.map(l => l.slice(by).trimEnd());
    return (sign === '|' ? words.join('\n') : words.join(' ').replace(/\s+/g, ' ')).trimEnd();
  };
  /** What stands after a name or a dash, on its line or under it. */
  const after = (rest, deep, list) => {
    if (/^[|>][+-]?$/.test(rest)) return block(rest[0], deep);
    if (rest) {
      let s = rest;
      while (i < lines.length && lines[i].said && lines[i].deep > deep) s += ' ' + lines[i++].said; // a long line that goes on under itself
      return one(s);
    }
    const next = skip();
    return next && (next.deep > deep || (list && next.deep === deep && /^-(\s|$)/.test(next.said))) ? node(next.deep) : null;
  };
  const node = deep => {
    const first = skip();
    if (!first) return null;
    if (/^-(\s|$)/.test(first.said)) {
      const out = [];
      for (let l = skip(); l && l.deep === deep && /^-(\s|$)/.test(l.said); l = skip()) {
        const rest = l.said.slice(1).trimStart();
        if (KEY.test(rest)) {
          const at = deep + l.said.length - rest.length;
          lines[i] = { deep: at, raw: ' '.repeat(at) + rest, said: rest };
          out.push(node(at));
        } else i++, out.push(after(rest, deep));
      }
      return out;
    }
    const out = {};
    for (let l = skip(); l && l.deep === deep; l = skip()) {
      const m = KEY.exec(l.said);
      if (!m) unknown(l.said);
      i++;
      out[one(m[1])] = after(l.said.slice(m[0].length), deep, true);
    }
    return out;
  };
  const got = skip() ? node(skip().deep) : {};
  if (skip()) unknown(skip().said);
  return got;
}

/* ---- what is worked out ---- */
const TOKEN = /\s+|(\d+(?:\.\d+)?|\.\d+)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|([\p{L}_$][\p{L}\p{N}_$]*)|(&&|\|\||==|!=|<=|>=|[-+*/%<>!()[\].,])/uy,
  POWER = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
const known = new Map();
/** The words of a formula as a tree. */
export function formula(said) {
  const src = String(said);
  if (known.has(src)) return known.get(src);
  const words = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < src.length) {
    const at = TOKEN.lastIndex,
      m = TOKEN.exec(src);
    if (!m) unknown(src.slice(at, at + 24));
    if (m[1]) words.push({ is: 'value', value: Number(m[1]) });
    else if (m[2]) words.push({ is: 'value', value: m[2].slice(1, -1).replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' }[c] ?? c)) });
    else if (m[3]) words.push({ is: 'name', name: m[3] });
    else if (m[4]) words.push({ is: m[4] });
  }
  let i = 0;
  const want = sign => (words[i]?.is === sign ? i++ : unknown(src));
  const args = close => {
    const out = [];
    while (words[i]?.is !== close) {
      out.push(tree(0));
      if (words[i]?.is !== close) want(',');
    }
    i++;
    return out;
  };
  const atom = () => {
    const w = words[i++];
    let it;
    if (!w) unknown(src);
    if (w.is === 'value') it = w;
    else if (w.is === 'name') it = Object.hasOwn(NAMED, w.name) ? { is: 'value', value: NAMED[w.name] } : w;
    else if (w.is === '!' || w.is === '-') return { is: w.is === '!' ? 'not' : 'minus', a: tree(7) };
    else if (w.is === '(') (it = tree(0)), want(')');
    else if (w.is === '[') it = { is: 'list', of: args(']') };
    else unknown(src);
    for (;;) {
      const next = words[i]?.is;
      if (next === '.') {
        i++;
        if (words[i]?.is !== 'name') unknown(src);
        it = { is: 'part', of: it, name: words[i++].name };
      } else if (next === '(') i++, (it = { is: 'call', what: it, args: args(')') });
      else if (next === '[') (i++, (it = { is: 'at', of: it, at: tree(0) })), want(']');
      else return it;
    }
  };
  const tree = power => {
    let a = atom();
    while (POWER[words[i]?.is] > power) {
      const sign = words[i++].is;
      a = { is: 'both', sign, a, b: tree(POWER[sign]) };
    }
    return a;
  };
  const got = tree(0);
  if (i < words.length) unknown(src);
  checked(got);
  known.set(src, got);
  return got;
}
/** What is not known is told also where it would not be reached, or where a file has nothing it could be asked of. */
function checked(it) {
  if (!it || typeof it !== 'object') return;
  if (it.is === 'call') {
    const { what } = it;
    if (what.is === 'name' && what.name !== 'if' && !Object.hasOwn(ALONE, what.name)) unknown(what.name + '()');
    if (what.is === 'part' && !['filter', 'map'].includes(what.name) && ![ANY, ...Object.values(OF)].some(can => Object.hasOwn(can, what.name))) unknown(what.name + '()');
    checked(what.is === 'part' ? what.of : what.is === 'name' ? null : what);
    return it.args.forEach(checked);
  }
  if (it.is === 'part' && (it.of.is === 'name' ? it.of.name === 'file' : it.of.is === 'part' && it.of.name === 'file' && it.of.of.name === 'this') && !Object.hasOwn(FILE, it.name)) unknown('file.' + it.name);
  for (const x of [it.a, it.b, it.of, it.at]) Array.isArray(x) ? x.forEach(checked) : checked(x);
}
const NAMED = { true: true, false: false, null: null };

export const SPAN = /^\s*([-+]?\d+(?:\.\d+)?)\s*(y|years?|M|months?|w|weeks?|d|days?|h|hours?|m|minutes?|s|seconds?)\s*$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/,
  LINK = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/;
export const isDay = v => v?.kind === 'day';
export const isLink = v => v?.kind === 'link';
export const isFile = v => v?.kind === 'file';
export const map = of => ({ kind: 'map', of }), // a property with others in it
  day = (ms, time) => ({ kind: 'day', ms, time }),
  link = (to, shown) => ({ kind: 'link', to, shown: shown || null });
export function dayOf(v) {
  if (isDay(v)) return v;
  const m = DAY.exec(String(v ?? '').trim());
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > new Date(+m[1], +m[2], 0).getDate()) return null;
  const ms = m[7] ? Date.parse(String(v).trim().replace(' ', 'T')) : new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
  return Number.isNaN(ms) ? null : day(ms, !!m[4]);
}
/** A property as it was written, as what it is: a day, a link, a list, a number or words. */
export function valueOf(v) {
  if (Array.isArray(v)) return v.map(valueOf);
  if (v && typeof v === 'object') return map(v);
  if (typeof v !== 'string') return v ?? null;
  const m = LINK.exec(v.trim());
  return m ? link(m[1], m[2]) : dayOf(v) || v;
}
const propOf = (row, name) => valueOf(Object.hasOwn(row.props, name) ? row.props[name] : null);
export function moved(d, span, way) {
  const m = SPAN.exec(typeof span === 'string' ? span : unknown('days and ' + kindOf(span)));
  if (!m) unknown(span);
  const by = way * +m[1],
    unit = m[2] === 'M' ? 'M' : m[2].startsWith('mo') ? 'M' : m[2][0].toLowerCase(),
    at = new Date(d.ms);
  if (unit === 'y' || unit === 'M') {
    const was = at.getDate();
    at.setMonth(at.getMonth() + by * (unit === 'y' ? 12 : 1));
    if (at.getDate() !== was) at.setDate(0); // a month after the 31st of January is the last of February
  } else if (unit === 'w' || unit === 'd') at.setDate(at.getDate() + by * (unit === 'w' ? 7 : 1));
  else return day(d.ms + by * { h: 36e5, m: 6e4, s: 1e3 }[unit], true);
  return day(at.getTime(), d.time);
}
const kindOf = v => (v == null ? 'nothing' : Array.isArray(v) ? 'a list' : v.kind || typeof v);
export const stemOf = p => String(p).split('#')[0].replace(/^.*\//, '').replace(/\.md$/i, '');
/** Whether two ways to write a link lead to one note. */
export const sameNote = (a, b) => {
  const [x, y] = [a, b].map(p => String(p).split('#')[0].replace(/\.md$/i, '').replace(/^\.?\//, '').toLowerCase());
  return x === y || (!(x.includes('/') && y.includes('/')) && stemOf(x) === stemOf(y));
};
const pathIn = v => (isFile(v) ? v.row.path : isLink(v) ? v.to : (LINK.exec(String(v ?? ''))?.[1] ?? String(v ?? '')));
/** A value as words. */
export function wordsOf(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(wordsOf).join(', ');
  if (isDay(v)) return written(v, v.time ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD');
  if (isLink(v)) return v.shown || stemOf(v.to);
  if (isFile(v)) return stemOf(v.row.path);
  if (typeof v === 'number') return String(Number(v.toPrecision(12)));
  return v.kind === 'map' ? Object.entries(v.of).map(([k, x]) => `${k}: ${wordsOf(valueOf(x))}`).join(', ') : String(v);
}
const two = n => String(n).padStart(2, '0');
export function written(d, as) {
  const t = new Date(d.ms),
    name = o => t.toLocaleString('en', o);
  return as.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|Do|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|A|a|./gs, (x, plain) => plain ?? ({
    YYYY: t.getFullYear(), YY: two(t.getFullYear() % 100), MMMM: name({ month: 'long' }), MMM: name({ month: 'short' }), MM: two(t.getMonth() + 1), M: t.getMonth() + 1, DD: two(t.getDate()), D: t.getDate(),
    dddd: name({ weekday: 'long' }), ddd: name({ weekday: 'short' }), HH: two(t.getHours()), H: t.getHours(), hh: two(t.getHours() % 12 || 12), h: t.getHours() % 12 || 12, mm: two(t.getMinutes()), m: t.getMinutes(), ss: two(t.getSeconds()), s: t.getSeconds(),
    A: t.getHours() < 12 ? 'AM' : 'PM', a: t.getHours() < 12 ? 'am' : 'pm', Do: nth(t.getDate()),
  }[x] ?? x));
}
const nth = n => n + (n > 3 && n < 21 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const truth = v => (Array.isArray(v) ? v.length > 0 : !!v),
  empty = v => v == null || v === '' || (Array.isArray(v) && !v.length) || (v.kind === 'map' && !Object.keys(v.of).length);
function same(a, b) {
  if (isDay(a) || isDay(b)) return dayOf(a)?.ms === dayOf(b)?.ms;
  if ([a, b].some(v => isLink(v) || isFile(v))) return a != null && b != null && !Array.isArray(a) && !Array.isArray(b) && sameNote(pathIn(a), pathIn(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return a === b || (a ?? null) === (b ?? null);
}
const names = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Which of two values comes first; nothing comes last. */
export function before(a, b) {
  if (empty(a) || empty(b)) return empty(a) - empty(b);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (isDay(a) || isDay(b)) {
    const [x, y] = [dayOf(a), dayOf(b)];
    if (x && y) return x.ms - y.ms;
  }
  return names.compare(wordsOf(a), wordsOf(b));
}
function more(a, b) {
  if (a == null || b == null) return null;
  if (isDay(a) || isDay(b)) {
    const [x, y] = [dayOf(a), dayOf(b)];
    return x && y ? x.ms - y.ms : null;
  }
  return typeof a === typeof b && ['number', 'string'].includes(typeof a) ? (a < b ? -1 : +(a > b)) : null;
}

const holds = (v, x) => (Array.isArray(v) ? v.some(y => same(y, x) || (typeof y === 'string' && typeof x === 'string' && y.toLowerCase() === x.toLowerCase())) : wordsOf(v).toLowerCase().includes(wordsOf(x).toLowerCase()));
const num = v => (typeof v === 'number' ? v : isDay(v) ? v.ms : v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
/** What can be asked of a value, by its kind. */
const ANY = { isEmpty: v => empty(v), isTruthy: v => truth(v), toString: v => wordsOf(v) };
const OF = {
  string: {
    contains: holds, containsAny: (v, ...x) => x.some(y => holds(v, y)), containsAll: (v, ...x) => x.every(y => holds(v, y)), startsWith: (v, x) => v.startsWith(x), endsWith: (v, x) => v.endsWith(x),
    lower: v => v.toLowerCase(), upper: v => v.toUpperCase(), title: v => v.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()), trim: v => v.trim(), replace: (v, a, b) => v.replaceAll(String(a), () => String(b)), split: (v, by, n) => v.split(by).slice(0, n),
    slice: (v, a, z) => v.slice(a, z), reverse: v => [...v].reverse().join(''), repeat: (v, n) => v.repeat(Math.min(1000, Math.max(0, n))),
  },
  number: { abs: Math.abs, ceil: Math.ceil, floor: Math.floor, round: (v, n = 0) => Math.round(v * 10 ** n) / 10 ** n, toFixed: (v, n = 0) => v.toFixed(Math.min(20, Math.max(0, n))) },
  list: {
    contains: holds, containsAny: (v, ...x) => x.some(y => holds(v, y)), containsAll: (v, ...x) => x.every(y => holds(v, y)), join: (v, by = ', ') => v.map(wordsOf).join(by), reverse: v => [...v].reverse(), sort: v => [...v].sort(before),
    unique: v => v.filter((x, i) => v.findIndex(y => same(x, y)) === i), slice: (v, a, z) => v.slice(a, z), flat: v => v.flat(Infinity),
  },
  day: { format: (v, as) => written(v, String(as)), date: v => day(new Date(v.ms).setHours(0, 0, 0, 0), false), time: v => written(v, 'HH:mm:ss') },
  link: {},
  file: {
    hasTag: ({ row }, ...t) => t.some(x => { const want = String(x).replace(/^#/, '').toLowerCase(); return row.tags.some(y => y.toLowerCase() === want || y.toLowerCase().startsWith(want + '/')); }),
    inFolder: ({ row }, x) => { const f = String(x).replace(/^\/|\/$/g, '').toLowerCase(), at = folderOf(row.path).toLowerCase(); return !f || at === f || at.startsWith(f + '/'); },
    hasProperty: ({ row }, x) => Object.hasOwn(row.props, x), hasLink: ({ row }, x) => row.links.some(l => sameNote(l, pathIn(x))), asLink: ({ row }, shown) => link(row.path, shown && wordsOf(shown)),
  },
};
const folderOf = p => p.split('/').slice(0, -1).join('/');
const FILE = {
  name: r => r.path.split('/').pop(), basename: r => stemOf(r.path).replace(/\.\w+$/, x => (/\.md$/i.test(r.path) ? x : '')), path: r => r.path, folder: r => folderOf(r.path), ext: r => /\.([^./]+)$/.exec(r.path)?.[1] || '', size: r => r.size,
  mtime: r => day(r.mtime, true), ctime: r => (r.ctime ? day(r.ctime, true) : null), tags: r => r.tags, links: r => r.links.map(l => link(l)), embeds: r => r.embeds.map(l => link(l)), aliases: r => propOf(r, 'aliases'), file: r => ({ kind: 'file', row: r }),
  backlinks: (r, all) => all.filter(x => x.links.some(l => sameNote(l, r.path))).map(x => link(x.path)), properties: r => map(r.props),
};
const most = (v, of) => ((v = v.map(num).filter(x => x !== null)), v.length ? of(...v) : null);
const ALONE = {
  today: () => day(new Date().setHours(0, 0, 0, 0), false), now: () => day(Date.now(), true), date: v => dayOf(v), number: v => num(v), min: (...v) => most(v, Math.min), max: (...v) => most(v, Math.max), list: v => (Array.isArray(v) ? v : v == null ? [] : [v]),
  link: (to, shown) => link(pathIn(to), shown && wordsOf(shown)),
};
const ofKind = v => (Array.isArray(v) ? 'list' : v?.kind || typeof v);

/** Works out a formula for one file. at: { row, rows, formulas, self: the note it is shown in, names }. */
export function work(it, at) {
  const go = x => work(x, at);
  switch (it.is) {
    case 'value':
      return it.value;
    case 'list':
      return it.of.map(go);
    case 'not':
      return !truth(go(it.a));
    case 'minus': {
      const n = num(go(it.a));
      return n === null ? null : -n;
    }
    case 'name':
      if (at.names && Object.hasOwn(at.names, it.name)) return at.names[it.name];
      if (it.name === 'file') return { kind: 'file', row: at.row };
      if (it.name === 'note') return { kind: 'note', row: at.row };
      if (it.name === 'formula') return { kind: 'formulas' };
      if (it.name === 'this') return at.self ? { kind: 'this', row: at.self } : null;
      return propOf(at.row, it.name);
    case 'at': {
      const of = go(it.of),
        k = go(it.at);
      return Array.isArray(of) ? (Number.isInteger(k) ? of.at(k) ?? null : unknown(`[${wordsOf(k)}]`)) : part(of, String(k), at);
    }
    case 'part':
      return part(go(it.of), it.name, at);
    case 'call':
      return call(it, at);
    default: {
      const a = go(it.a);
      if (it.sign === '&&') return truth(a) ? go(it.b) : a;
      if (it.sign === '||') return truth(a) ? a : go(it.b);
      return both(it.sign, a, go(it.b));
    }
  }
}
function both(sign, a, b) {
  if (sign === '==') return same(a, b);
  if (sign === '!=') return !same(a, b);
  if ('<>='.includes(sign[0])) {
    const n = more(a, b);
    return n === null ? false : sign === '<' ? n < 0 : sign === '>' ? n > 0 : sign === '<=' ? n <= 0 : n >= 0;
  }
  if (isDay(a) && isDay(b) && sign === '-') return a.ms - b.ms;
  if (isDay(a) && (sign === '+' || sign === '-')) return b == null ? null : moved(a, b, sign === '+' ? 1 : -1);
  if ((a == null && SPAN.test(b)) || (b == null && SPAN.test(a))) return null; // no day, and none a month later
  if (sign === '+' && [a, b].some(v => typeof v === 'string' || Array.isArray(v) || isLink(v))) return wordsOf(a) + wordsOf(b);
  const [x, y] = [num(a), num(b)];
  if (x === null || y === null) return null;
  const n = sign === '+' ? x + y : sign === '-' ? x - y : sign === '*' ? x * y : sign === '/' ? x / y : x % y;
  return Number.isFinite(n) ? n : null;
}
const CLOCK = { year: 'getFullYear', month: 'getMonth', day: 'getDate', hour: 'getHours', minute: 'getMinutes', second: 'getSeconds' };
function part(of, name, at) {
  if (of == null) return null;
  if (of.kind === 'file') return Object.hasOwn(FILE, name) ? FILE[name](of.row, at.rows) : unknown('file.' + name);
  if (of.kind === 'note') return propOf(of.row, name);
  if (of.kind === 'this') return name === 'file' ? { kind: 'file', row: of.row } : propOf(of.row, name);
  if (of.kind === 'formulas') return formulaOf(name, at);
  if (name === 'length' && (typeof of === 'string' || Array.isArray(of))) return of.length;
  if (of.kind === 'day') {
    const get = Object.hasOwn(CLOCK, name) && CLOCK[name];
    return get ? new Date(of.ms)[get]() + (name === 'month' ? 1 : 0) : unknown(name);
  }
  return of.kind === 'map' ? valueOf(Object.hasOwn(of.of, name) ? of.of[name] : null) : unknown(name);
}
export function formulaOf(name, at) {
  const said = Object.hasOwn(at.formulas, name) ? at.formulas[name] : unknown('formula.' + name);
  if (at.within?.includes(name)) unknown(`formula.${name}, which asks for itself`);
  return work(formula(said), { ...at, names: null, within: [...(at.within || []), name] });
}
function call({ what, args }, at) {
  if (what.is === 'name') {
    if (what.name === 'if') return args.length > 1 ? (truth(work(args[0], at)) ? work(args[1], at) : args[2] ? work(args[2], at) : null) : unknown('if()');
    return Object.hasOwn(ALONE, what.name) ? ALONE[what.name](...args.map(a => work(a, at))) : unknown(what.name + '()');
  }
  if (what.is !== 'part') unknown('()');
  const of = work(what.of, at),
    name = what.name;
  if (Object.hasOwn(ANY, name)) return ANY[name](of);
  if (Array.isArray(of) && (name === 'filter' || name === 'map') && args.length === 1) {
    const each = (value, index) => work(args[0], { ...at, names: { ...at.names, value, index } });
    return name === 'map' ? of.map(each) : of.filter((v, i) => truth(each(v, i)));
  }
  if (of == null) return /^(contains|starts|ends|has|in)/.test(name) ? false : null;
  const can = OF[ofKind(of)];
  return can && Object.hasOwn(can, name) ? can[name](of, ...args.map(a => work(a, at))) : unknown(name + '()');
}

/** Whether a file passes a filter: words, or { and | or | not: [filters] }. */
export function passes(filter, at) {
  if (filter == null) return true;
  if (typeof filter === 'boolean') return filter;
  if (typeof filter === 'string') return truth(work(formula(filter), at));
  if (typeof filter !== 'object' || Array.isArray(filter)) return unknown('filters: ' + wordsOf(valueOf(filter)));
  return Object.entries(filter).every(([how, some]) => {
    const all = (Array.isArray(some) ? some : [some]).filter(x => x != null);
    if (how === 'and') return all.every(f => passes(f, at));
    if (how === 'or') return !all.length || all.some(f => passes(f, at));
    return how === 'not' ? !all.some(f => passes(f, at)) : unknown(how);
  });
}
/** Says what is not known in a filter, also where no file would come to it. */
const readable = (filter, formulas, seen = new Set()) => {
  if (filter == null || typeof filter === 'boolean') return;
  if (typeof filter === 'string') return asked(formula(filter), formulas, seen);
  if (typeof filter !== 'object' || Array.isArray(filter)) unknown('filters: ' + wordsOf(valueOf(filter)));
  for (const [how, some] of Object.entries(filter)) {
    if (!['and', 'or', 'not'].includes(how)) unknown(how);
    for (const one of Array.isArray(some) ? some : [some]) readable(one, formulas, seen);
  }
};
function asked(it, formulas, seen) {
  if (!it || typeof it !== 'object') return;
  if (Array.isArray(it)) return it.forEach(x => asked(x, formulas, seen));
  const name = it.is === 'part' && it.of.is === 'name' && it.of.name === 'formula' ? it.name : null;
  if (name !== null && !seen.has(name)) {
    seen.add(name);
    asked(formula(Object.hasOwn(formulas, name) ? formulas[name] : unknown('formula.' + name)), formulas, seen);
  }
  for (const x of [it.a, it.b, it.of, it.at, it.what, it.args]) asked(x, formulas, seen);
}
const DONE = { base: ['filters', 'formulas', 'properties', 'views'], view: ['type', 'name', 'filters', 'order', 'sort', 'groupBy', 'limit', 'image'] },
  // How wide or how high something is asks for nothing of the notes.
  LOOKS = ['columnSize', 'cardSize', 'imageFit', 'imageAspectRatio', 'rowHeight', 'markers', 'separator', 'indentProperties'];
/** What a base or its view asks for that is not done here, by name. */
export function leftOut(base, view) {
  const said = (v, name) => (empty(v) ? [] : [`${name}: ${wordsOf(valueOf(v))}`]);
  return [
    ...Object.keys(base).filter(k => !DONE.base.includes(k) && !empty(base[k])),
    ...Object.keys(view).filter(k => !DONE.view.includes(k) && !LOOKS.includes(k) && !empty(view[k])),
    ...(base.views == null || Array.isArray(base.views) ? [] : said(base.views, 'views')),
    ...(Array.isArray(view.order) ? [] : said(view.order, 'order')),
    ...(Array.isArray(view.sort) ? view.sort.filter(s => typeof s !== 'string' && !(s?.property ?? s?.column)) : [view.sort]).flatMap(s => said(s, 'sort')),
    ...(typeof view.groupBy === 'string' || view.groupBy?.property ? [] : said(view.groupBy, 'groupBy')),
    ...(Number(view.limit ?? 0) >= 0 ? [] : said(view.limit, 'limit')),
  ];
}
/** The value of a column: `file.name`, `note.height`, `height` or `formula.twice`. */
export function columnOf(id, at) {
  const m = /^(file|note|formula)\.(.+)$/s.exec(id);
  if (!m) return propOf(at.row, id);
  if (m[1] === 'formula') return formulaOf(m[2], at);
  return m[1] === 'note' ? propOf(at.row, m[2]) : m[2] === 'name' || m[2] === 'basename' ? { kind: 'file', row: at.row } : part({ kind: 'file', row: at.row }, m[2], at);
}

/** What one view of a base shows: { rows, groups: [{ name, rows }] }. rows: every file. self: the path of the note it is shown in, or that page itself where it is no file among them (a day). */
export function shownBy(base, view, rows, self) {
  const mine = self?.path ? self : rows.find(r => r.path === self) || null,
    here = row => ({ row, rows, formulas: base.formulas || {}, self: mine });
  readable(base.filters, base.formulas || {});
  readable(view.filters, base.formulas || {});
  let got = rows.filter(row => passes(base.filters, here(row)) && passes(view.filters, here(row)));
  const by = (Array.isArray(view.sort) ? view.sort : []).map(s => (typeof s === 'string' ? { property: s } : { property: s?.property ?? s?.column, direction: s?.direction })).filter(s => s.property);
  const group = view.groupBy && (typeof view.groupBy === 'string' ? { property: view.groupBy } : view.groupBy),
    sorts = [...(group?.property ? [group] : []), ...by, { property: 'file.name' }],
    keyed = got.map(row => ({ row, keys: sorts.map(s => columnOf(s.property, here(row))) }));
  keyed.sort((a, b) => {
    for (const [i, s] of sorts.entries()) {
      const [x, y] = [a.keys[i], b.keys[i]],
        n = before(x, y);
      if (n) return /^desc/i.test(s.direction || '') && !empty(x) && !empty(y) ? -n : n;
    }
    return 0;
  });
  if (Number(view.limit) > 0) keyed.length = Math.min(keyed.length, Number(view.limit));
  got = keyed.map(k => k.row);
  if (!group?.property) return { rows: got, groups: [{ value: null, rows: got }], here };
  const groups = [];
  for (const k of keyed) (groups.length && wordsOf(groups.at(-1).value) === wordsOf(k.keys[0]) ? groups.at(-1) : (groups.push({ value: k.keys[0], rows: [] }), groups.at(-1))).rows.push(k.row);
  return { rows: got, groups, here };
}
