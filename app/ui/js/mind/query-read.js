/* What a note asks of your others in the words of Dataview: TABLE, LIST and TASK, with FROM, WHERE, SORT, GROUP BY, FLATTEN
   and LIMIT. It is read by the rules below and nothing in it is run. What is not known here is told by name, never guessed. */
import { before, day, dayOf, isDay, isFile, isLink, link, map, moved, sameNote, SPAN, stemOf, Unknown, valueOf, wordsOf, written } from './base-read.js';

const unknown = what => {
  throw new Unknown(what);
};
const file = row => ({ kind: 'file', row });
const page = (row, more = {}) => ({ kind: 'page', row, more }); // more: what FLATTEN put in it
const folderOf = p => p.split('/').slice(0, -1).join('/');

/* ---- its words ---- */
const TOKEN = /\s+|(\d{4}-\d{2}(?:-\d{2}(?:T\d{2}(?::\d{2}(?::\d{2}(?:\.\d+)?)?)?)?)?(?![\p{L}\p{N}]))|(\d+(?:\.\d+)?)|("(?:\\.|[^"\\])*")|(!?\[\[[^\]\n]*\]\])|(#[\p{L}\p{N}_/-]+)|([\p{L}\p{Extended_Pictographic}_][\p{L}\p{N}\p{Extended_Pictographic}\uFE0F_-]*)|(=>|!=|<=|>=|&&|\|\||[-+*/%<>=!&|()[\].,{}:])/uy;
const COMMANDS = ['from', 'where', 'sort', 'group', 'flatten', 'limit'],
  POWER = { or: 1, '||': 1, '|': 1, and: 2, '&&': 2, '&': 2, '=': 3, '!=': 3, '<': 3, '>': 3, '<=': 3, '>=': 3, '+': 4, '-': 4, '*': 5, '/': 5, '%': 5 },
  JOINS = { '||': 'or', '|': 'or', '&&': 'and', '&': 'and' };
function wordsIn(text) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex,
      m = TOKEN.exec(text);
    if (!m) unknown(text.slice(at, at + 60).split('\n')[0]);
    const [said, date, number, quoted, to, tag, name, sign] = m,
      add = w => out.push({ ...w, at, end: TOKEN.lastIndex });
    if (date) add({ is: 'date', said });
    else if (number) add({ is: 'value', value: Number(said) });
    else if (quoted) add({ is: 'value', value: said.slice(1, -1).replace(/\\(.)/g, '$1'), quoted: true });
    else if (to) add({ is: 'link', to: said.replace(/^!?\[\[|\]\]$/g, '') });
    else if (tag) add({ is: 'tag', value: said });
    else if (name) add({ is: 'name', name: said, low: said.toLowerCase() });
    else if (sign) add({ is: sign });
  }
  return out;
}
/** `3 days, 4 hours` as [{ n, unit }], or null. */
export function spansIn(said) {
  const all = said.split(/\s*,\s*|(?<=[a-z])\s+(?=[-+]?\d)/i).filter(Boolean).map(words => {
    const m = SPAN.exec(words) || /^\s*([-+]?\d+(?:\.\d+)?)\s*(mos?|yrs?|wks?|hrs?|mins?|secs?)\s*$/.exec(words);
    return m && { n: Number(m[1]), unit: m[2] === 'M' || m[2].startsWith('mo') ? 'M' : m[2][0] };
  });
  return all.length && all.every(Boolean) ? all : null;
}

/** Reads what is asked: { kind, bare, columns: [{ of, name, as }], steps }. */
export function readQuery(text) {
  const src = text.replace(/^[ \t]*\/\/.*$/gm, ''),
    words = wordsIn(src);
  let i = 0;
  const near = (k = i) => src.slice(words[k]?.at ?? words.at(-1)?.at ?? 0).trim().split('\n')[0].slice(0, 60),
    bad = k => unknown(near(k)),
    is = (...names) => names.includes(words[i]?.low),
    sign = s => words[i]?.is === s,
    want = s => (sign(s) ? i++ : bad()),
    said = (from, to) => src.slice(words[from].at, words[to - 1].end).replace(/\s+/g, ' '),
    over = () => !words[i] || (COMMANDS.includes(words[i].low) && (words[i].low !== 'group' || words[i + 1]?.low === 'by'));

  const list = close => {
    const out = [];
    while (!sign(close)) {
      out.push(tree(0));
      if (!sign(close)) want(',');
    }
    i++;
    return out;
  };
  /** (x) => … , or (x, y) => … */
  const each = () => {
    const names = [];
    let k = i;
    while (words[k]?.is === 'name') {
      names.push(words[k++].name);
      if (words[k]?.is === ',') k++;
    }
    if (words[k]?.is !== ')' || words[k + 1]?.is !== '=>') return null;
    i = k + 2;
    return { is: 'each', names, of: tree(0) };
  };
  /** What stands between the brackets of date(…) and dur(…) can be words of their own. */
  const inside = () => {
    const from = i;
    for (let deep = 1; deep; i++) {
      if (!words[i]) bad(from);
      deep += sign('(') ? 1 : sign(')') ? -1 : 0;
    }
    return src.slice(words[from].at, words[i - 1].at).trim();
  };
  const asked = name => {
    const from = i;
    if (name.low === 'dur') {
      const words = inside();
      return { is: 'value', value: { kind: 'span', of: spansIn(words.replace(/^"|"$/g, '')) || unknown(`dur(${words})`) } };
    }
    if (name.low === 'date') {
      const day = inside().toLowerCase();
      if (Object.hasOwn(DAYS, day)) return { is: 'day', name: day };
      i = from;
    }
    return { is: 'call', name: Object.hasOwn(DOES, name.low) ? name.low : unknown(name.name + '()'), args: list(')') };
  };
  const atom = () => {
    const w = words[i++];
    let it;
    if (!w) bad();
    if (w.is === 'value' || w.is === 'link') it = w;
    else if (w.is === 'tag') it = { is: 'value', value: w.value };
    else if (w.is === 'date') it = { is: 'value', value: dayOf(w.said + (w.said.length === 7 ? '-01' : w.said.length === 13 ? ':00' : '')) || bad(i - 1) };
    else if (w.is === '-' || w.is === '!') return { is: w.is === '-' ? 'minus' : 'not', a: tree(6) };
    else if (w.is === '(') {
      const fn = each();
      if (fn) return fn;
      it = tree(0);
      want(')');
    } else if (w.is === '[') it = { is: 'list', of: list(']') };
    else if (w.is === 'name') {
      if (sign('(')) i++, (it = asked(w));
      else it = ['true', 'false', 'null'].includes(w.low) ? { is: 'value', value: { true: true, false: false, null: null }[w.low] } : w;
    } else bad(i - 1);
    for (;;) {
      if (sign('.')) {
        const name = words[++i];
        if (name?.is !== 'name') bad();
        i++;
        if (it.low === 'file' && it.is === 'name' && !Object.hasOwn(FILE, name.name)) unknown('file.' + name.name);
        it = { is: 'part', of: it, name: name.name };
      } else if (sign('[')) i++, (it = { is: 'part', of: it, by: tree(0) }), want(']');
      else return it;
    }
  };
  const tree = power => {
    let a = atom();
    while (!over()) {
      const by = words[i].low ?? words[i].is;
      if (!Object.hasOwn(POWER, by) || POWER[by] <= power) break;
      i++;
      a = { is: 'both', sign: JOINS[by] || by, a, b: tree(POWER[by]) };
    }
    return a;
  };
  /** Where the notes come from: a folder, a tag, a note that is linked to or that links, and these together. */
  const source = power => {
    const w = words[i++];
    let a;
    if (!w) bad();
    if (w.is === '-' || w.is === '!') a = { is: 'not', a: source(3) };
    else if (w.is === '(') (a = source(0)), want(')');
    else if (w.quoted) a = { is: 'folder', path: w.value };
    else if (w.is === 'tag') a = { is: 'tag', tag: w.value };
    else if (w.is === 'link') a = { is: 'to', to: w.to };
    else if (['outgoing', 'incoming'].includes(w.low) && sign('(')) {
      i++;
      if (!sign('link')) bad();
      a = { is: w.low === 'outgoing' ? 'from' : 'to', to: words[i++].to };
      want(')');
    } else bad(i - 1);
    while (words[i]) {
      const by = JOINS[words[i].is] || words[i].low;
      if (!['and', 'or'].includes(by) || POWER[by] <= power) break;
      i++;
      a = { is: 'both', sign: by, a, b: source(POWER[by]) };
    }
    return a;
  };
  /** A thing with the name it has: `length(rows) AS "How many"` */
  const named = () => {
    const from = i,
      of = tree(0),
      name = said(from, i);
    if (!is('as')) return { of, name };
    const w = words[++i];
    i++;
    return { of, name: w?.is === 'name' ? w.name : w?.quoted ? w.value : bad(i - 1), as: true };
  };

  if (!is('table', 'list', 'task')) bad();
  const kind = words[i++].low,
    columns = [],
    steps = [];
  let bare = false;
  if (is('without') && words[i + 1]?.low === 'id') (bare = true), (i += 2);
  while (!over()) {
    columns.push(named());
    if (!sign(',')) break;
    i++;
  }
  if (!over() || (kind === 'list' && columns.length > 1) || (kind === 'task' && columns.length)) bad();
  while (words[i]) {
    const at = i,
      does = words[i++].low;
    if (does === 'from') {
      if (steps.length) bad(at);
      steps.push({ does, of: source(0) });
    } else if (does === 'where' || does === 'limit') steps.push({ does, of: tree(0) });
    else if (does === 'flatten') steps.push({ does, ...named() });
    else if (does === 'group') i++, steps.push({ does, ...named() });
    else {
      const by = [];
      do {
        if (by.length) i++;
        by.push({ of: tree(0), down: is('desc', 'descending') });
        if (is('asc', 'ascending', 'desc', 'descending')) i++;
      } while (sign(','));
      steps.push({ does, by });
    }
    if (!over()) bad();
  }
  return { kind, bare, columns, steps };
}

/* ---- what is asked of a note ---- */
/** The notes by their paths and names, and which lead to which: looked for once for all. */
const known = new WeakMap();
function here(rows) {
  if (known.has(rows)) return known.get(rows);
  const names = new Map(),
    from = new Map(),
    key = p => String(p).split('#')[0].replace(/\.md$/i, '').replace(/^\.?\//, '').toLowerCase();
  for (const r of rows) {
    if (!names.has(key(r.path))) names.set(key(r.path), r);
    for (const to of new Set([...r.links, ...r.embeds].map(key))) from.has(to) ? from.get(to).push(r) : from.set(to, [r]);
  }
  for (const r of rows) if (!names.has(key(stemOf(r.path)))) names.set(key(stemOf(r.path)), r); // a name alone, where no note is there by that path
  const got = { find: to => names.get(key(to)) || null, to: r => (from.get(key(r.path)) || []).filter(x => x !== r) };
  known.set(rows, got);
  return got;
}
const plain = s => String(s).replace(/(?<![\p{L}\p{N}])[*_~`]+|[*_~`]+(?![\p{L}\p{N}])/gu, '').trim().toLowerCase().replace(/\s+/g, '-');
/** A property by its name, or by how Dataview writes that name: `Date seen` is `date-seen` too. */
function propOf(props, name) {
  if (Object.hasOwn(props, name)) return valueOf(props[name]);
  const want = plain(name),
    key = Object.keys(props).find(k => plain(k) === want);
  return key === undefined ? null : valueOf(props[key]);
}
/** What was said in the text itself, `Seen:: 2026-03-14`: a number, a day, links, a length of time, or words. */
function fieldOf(fields, name) {
  const want = plain(name),
    all = Object.entries(fields || {}).filter(([k]) => plain(k) === want).flatMap(([, v]) => v).map(meant);
  return all.length ? (all.length > 1 ? all.flat() : all[0]) : null;
}
function meant(said) {
  const s = said.trim(),
    many = /^(?:\[\[[^\]]*\]\]|"[^"]*")(?:\s*,\s*(?:\[\[[^\]]*\]\]|"[^"]*"))*$/.test(s) && s.match(/\[\[[^\]]*\]\]|"[^"]*"/g).map(x => (x[0] === '"' ? x.slice(1, -1) : valueOf(x)));
  if (many) return many.length > 1 ? many : many[0];
  if (/^[-+]?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  if (/^(?:true|false)$/i.test(s)) return s.toLowerCase() === 'true';
  const span = /^\d/.test(s) && spansIn(s);
  return span ? { kind: 'span', of: span, said: s } : s ? valueOf(s) : null; // what was written is shown as it was written
}
const start = ms => day(new Date(ms).setHours(0, 0, 0, 0), false);
const FILE = {
  name: r => stemOf(r.path), folder: r => folderOf(r.path), path: r => r.path, ext: r => /\.([^./]+)$/.exec(r.path)?.[1] || '', link: file, size: r => r.size, frontmatter: r => map(r.props),
  mtime: r => day(r.mtime, true), mday: r => start(r.mtime), ctime: r => (r.ctime ? day(r.ctime, true) : null), cday: r => (r.ctime ? start(r.ctime) : null),
  etags: r => r.tags.map(t => '#' + t), tags: r => [...new Set(r.tags.flatMap(t => t.split('/').map((_, i, all) => '#' + all.slice(0, i + 1).join('/'))))],
  inlinks: (r, rows) => here(rows).to(r).map(file), outlinks: (r, rows) => [...new Set([...r.links, ...r.embeds])].map(to => { const at = here(rows).find(to); return at ? file(at) : link(to); }),
  aliases: r => listOf(propOf(r.props, 'aliases') ?? propOf(r.props, 'alias')), tasks: r => tasksOf(r),
  day: r => { const m = /(?<!\d)(\d{4})-?(\d{2})-?(\d{2})(?!\d)/.exec(stemOf(r.path)); return (m && dayOf(m.slice(1).join('-'))) || dayOf(propOf(r.props, 'date')); },
};
/* ---- what is to be done ---- */
export const SIGNS = { due: '📅🗓📆', scheduled: '⏳⌛', start: '🛫', created: '➕', completion: '✅' };
/** The tasks of a note, each with what it says of itself. */
const tasksOf = row => (row.tasks || []).map(t => {
  const own = {};
  for (const m of t.text.matchAll(/[[(]([^[\]():]+)::((?:\[\[[^\]]*\]\]|[^[\]()])*)[\])]/g)) own[m[1].trim()] = [m[2]];
  for (const [name, signs] of Object.entries(SIGNS)) {
    const m = new RegExp(`[${signs}]\\uFE0F?\\s*(\\d{4}-\\d{2}-\\d{2})`, 'u').exec(t.text);
    if (m) own[name] ??= [m[1]];
  }
  return { kind: 'task', row, own, more: {}, mark: t.status, text: t.text.replace(/\s+\^[\w-]+$/, ''), done: t.done, line: t.line };
});
const TASK = {
  text: t => t.text, status: t => t.mark, completed: t => t.done, checked: t => t.mark !== ' ', line: t => t.line, task: () => true, path: t => t.row.path, link: t => file(t.row),
  tags: t => [...t.text.matchAll(/(?<![\p{L}\p{N}_/&#])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map(m => m[0]),
};
/** Of a task's place in its note only the line is known. */
const NOT = ['section', 'header', 'subtasks', 'children', 'parent', 'position', 'blockId', 'outlinks', 'fullyCompleted', 'annotated', 'symbol', 'real'];

/* ---- what is worked out ---- */
const empty = v => v == null || v === '' || (Array.isArray(v) && !v.length),
  truth = v => (Array.isArray(v) ? v.length > 0 : !!v),
  listOf = v => (Array.isArray(v) ? v : v == null ? [] : [v]),
  pathIn = v => (isFile(v) || v?.kind === 'page' ? v.row.path : isLink(v) ? v.to : null);
function same(a, b) {
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  if (isDay(a) || isDay(b)) return dayOf(a)?.ms !== undefined && dayOf(a)?.ms === dayOf(b)?.ms;
  if (long(a) !== null && long(b) !== null) return long(a) === long(b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const [x, y] = [pathIn(a), pathIn(b)];
  return x !== null || y !== null ? x !== null && y !== null && sameNote(x, y) : a === b;
}
/** What two values that are the same have in common, to find one among many. */
function keyOf(v, rows) {
  if (empty(v)) return '';
  if (Array.isArray(v)) return `[${v.map(x => keyOf(x, rows)).join()}]`;
  const note = isLink(v) ? here(rows).find(v.to)?.path : pathIn(v);
  if (note || isLink(v)) return note ? 'note ' + note : 'link ' + v.to.toLowerCase();
  return isDay(v) ? 'day ' + v.ms : isLong(v) ? 'long ' + long(v) : typeof v === 'object' ? 'map ' + JSON.stringify(v.of) : typeof v + ' ' + v;
}
/** Which of two comes first; things of another kind than each other are not compared. */
function order(a, b) {
  if (isDay(a) || isDay(b)) {
    const [x, y] = [dayOf(a), dayOf(b)];
    return x && y ? x.ms - y.ms : null;
  }
  if (long(a) !== null && long(b) !== null) return long(a) - long(b);
  return typeof a === typeof b && ['number', 'string', 'boolean'].includes(typeof a) ? (a < b ? -1 : +(a > b)) : null;
}
/** The order of a list: what has nothing stands first, as Dataview has it. */
const sorted = (a, b) => (empty(a) || empty(b) ? empty(b) - empty(a) : long(a) !== null && long(b) !== null ? long(a) - long(b) : before(a, b));

/* A length of time: what was written, as [{ n, unit }], or what lies between two days. */
const UNITS = { y: 'year', M: 'month', w: 'week', d: 'day', h: 'hour', m: 'minute', s: 'second' },
  MS = { y: 31536e6, M: 2592e6, w: 6048e5, d: 864e5, h: 36e5, m: 6e4, s: 1e3 };
const isLong = v => v?.kind === 'span',
  long = v => (isLong(v) ? v.of.reduce((ms, x) => ms + x.n * MS[x.unit], 0) : null);
function between(a, b) {
  const way = a.ms < b.ms ? -1 : 1,
    of = [];
  let [from, to] = way < 0 ? [a, b] : [b, a];
  for (const unit of ['y', 'M', 'd']) {
    let n = Math.max(0, Math.floor((to.ms - from.ms) / MS[unit]) - 1);
    while (moved(from, `${n + 1}${unit}`, 1).ms <= to.ms) n++;
    if (n) of.push({ n: way * n, unit });
    from = moved(from, `${n}${unit}`, 1);
  }
  let left = Math.round((to.ms - from.ms) / 1e3);
  for (const [unit, s] of [['h', 3600], ['m', 60], ['s', 1]]) {
    if (left >= s) of.push({ n: way * Math.floor(left / s), unit });
    left %= s;
  }
  return { kind: 'span', of };
}
const lasting = v => v.said || v.of.map(({ n, unit }) => `${n} ${UNITS[unit]}${Math.abs(n) === 1 ? '' : 's'}`).join(', ') || '0 days';
const later = (d, span, way) => span.of.reduce((to, x) => moved(to, `${x.n}${x.unit}`, way), d);

const said = v => (isLong(v) ? lasting(v) : v?.kind === 'page' ? wordsOf(file(v.row)) : v?.kind === 'task' ? v.text : Array.isArray(v) ? v.map(said).join(', ') : wordsOf(v)),
  every = (v, of) => (Array.isArray(v) ? v.map(x => every(x, of)) : v == null ? null : of(v)),
  letters = of => (v, ...more) => every(v, x => of(said(x), ...more)),
  figures = of => (v, ...more) => every(v, x => (typeof x === 'number' ? of(x, ...more) : null)),
  holds = (v, x, eq) => (Array.isArray(v) ? v.some(y => holds(y, x, eq)) : typeof v === 'string' && typeof x === 'string' ? eq(v, x) : v?.kind === 'map' ? Object.hasOwn(v.of, String(x)) : v != null && same(v, x)),
  low = v => (typeof v === 'string' ? v.toLowerCase() : Array.isArray(v) ? v.map(low) : v),
  numbers = v => listOf(v).filter(x => typeof x === 'number'),
  most = (v, way) => listOf(v.length === 1 ? v[0] : v).filter(x => !empty(x)).sort((a, b) => way * sorted(a, b))[0] ?? null,
  by = (v, of, at, way) => listOf(v).map(x => [at(of, x), x]).filter(x => !empty(x[0])).sort((a, b) => way * sorted(a[0], b[0]))[0]?.[1] ?? null;
const LUXON = { yyyy: 'YYYY', yy: 'YY', LLLL: 'MMMM', LLL: 'MMM', LL: 'MM', L: 'M', MMMM: 'MMMM', MMM: 'MMM', MM: 'MM', M: 'M', dd: 'DD', d: 'D', cccc: 'dddd', ccc: 'ddd', EEEE: 'dddd', EEE: 'ddd', HH: 'HH', H: 'H', hh: 'hh', h: 'h', mm: 'mm', m: 'm', ss: 'ss', s: 's', a: 'A' };
const dated = (d, as) => String(as).replace(/'([^']*)'|([a-zA-Z])\2*|[^a-zA-Z']+/g, (all, words, letter) => words ?? (letter ? written(d, Object.hasOwn(LUXON, all) ? LUXON[all] : unknown(`dateformat(…, "${as}")`)) : all));
/** What can be done to a value. The last ones do something to each thing in a list: at(of, x) works it out for one. */
const DOES = {
  length: v => (v == null ? 0 : typeof v === 'string' || Array.isArray(v) ? v.length : v.kind === 'map' ? Object.keys(v.of).length : null),
  contains: (v, x) => holds(v, x, (a, b) => a.includes(b)), icontains: (v, x) => holds(low(v), low(x), (a, b) => a.includes(b)), econtains: (v, x) => (Array.isArray(v) ? v.some(y => same(y, x)) : holds(v, x, (a, b) => a.includes(b))),
  containsword: letters((v, x) => v.toLowerCase().split(/[^\p{L}\p{N}_]+/u).includes(said(x).toLowerCase())), startswith: letters((v, x) => v.startsWith(said(x))), endswith: letters((v, x) => v.endsWith(said(x))),
  lower: letters(v => v.toLowerCase()), upper: letters(v => v.toUpperCase()), replace: letters((v, a, b) => v.replaceAll(said(a), () => said(b))), split: (v, on, n) => (v == null ? null : said(v).split(said(on)).slice(0, n ?? undefined)), substring: letters((v, a, z) => v.slice(a, z ?? undefined)),
  truncate: letters((v, n, end = '...') => (v.length > n ? v.slice(0, Math.max(0, n - end.length)) + end : v)), padleft: letters((v, n, on = ' ') => v.padStart(Math.min(n, 1000), on)), padright: letters((v, n, on = ' ') => v.padEnd(Math.min(n, 1000), on)),
  round: figures((v, n = 0) => Math.round(v * 10 ** n) / 10 ** n), trunc: figures(v => Math.trunc(v)), floor: figures(v => Math.floor(v)), ceil: figures(v => Math.ceil(v)), number: v => every(v, x => (typeof x === 'number' ? x : /[-+]?\d+(?:\.\d+)?/.test(said(x)) ? Number(/[-+]?\d+(?:\.\d+)?/.exec(said(x))[0]) : null)),
  default: (v, or) => (Array.isArray(v) ? v.map(x => x ?? or) : (v ?? or)), ldefault: (v, or) => v ?? or, choice: (v, yes, no) => (truth(v) ? yes : no) ?? null, string: v => said(v),
  join: (v, on = ', ') => listOf(v).map(said).join(on), reverse: v => (Array.isArray(v) ? [...v].reverse() : v), unique: v => listOf(v).filter((x, i, all) => all.findIndex(y => same(x, y)) === i), nonnull: v => listOf(v).filter(x => x != null), flat: (v, n = 1) => listOf(v).flat(n), slice: (v, a, z) => listOf(v).slice(a, z ?? undefined),
  sum: v => numbers(v).reduce((a, b) => a + b, 0), product: v => numbers(v).reduce((a, b) => a * b, 1), average: v => ((v = numbers(v)), v.length ? v.reduce((a, b) => a + b, 0) / v.length : null), min: (...v) => most(v, 1), max: (...v) => most(v, -1), list: (...v) => v, array: (...v) => v,
  date: (v, as) => (as === undefined ? every(v, x => dayOf(pathIn(x) === null ? x : stemOf(pathIn(x)))) : unknown('date(…, …)')), striptime: v => every(v, x => (isDay(x) ? start(x.ms) : null)), dateformat: (v, as) => every(v, x => (isDay(x) ? dated(x, as) : null)),
  link: (to, shown) => (to == null ? null : link(pathIn(to) ?? said(to), shown == null ? null : said(shown))), typeof: v => (v == null ? 'null' : Array.isArray(v) ? 'array' : isDay(v) ? 'date' : isLong(v) ? 'duration' : pathIn(v) !== null ? 'link' : typeof v === 'object' ? 'object' : typeof v),
  any: (v, of, at) => listOf(v).some(x => truth(of ? at(of, x) : x)), all: (v, of, at) => listOf(v).every(x => truth(of ? at(of, x) : x)), none: (v, of, at) => !listOf(v).some(x => truth(of ? at(of, x) : x)), filter: (v, of, at) => listOf(v).filter(x => truth(at(of, x))),
  map: (v, of, at) => listOf(v).map(x => at(of, x)), sort: (v, of, at) => (of ? listOf(v).map(x => [at(of, x), x]).sort((a, b) => sorted(a[0], b[0])).map(x => x[1]) : [...listOf(v)].sort(sorted)), minby: (v, of, at) => by(v, of, at, 1), maxby: (v, of, at) => by(v, of, at, -1),
};
const TO_EACH = ['any', 'all', 'none', 'filter', 'map', 'sort', 'minby', 'maxby'];
const today = (n = 0) => moved(start(Date.now()), `${n}d`, 1),
  inYear = (y, m, d) => day(new Date(new Date().getFullYear() + y, m, d).getTime(), false),
  month = () => new Date().getMonth(),
  weekday = d => (d.getDay() + 6) % 7;
const DAYS = {
  now: () => day(Date.now(), true), today: () => today(), tomorrow: () => today(1), yesterday: () => today(-1), sow: () => today(-weekday(new Date())), eow: () => today(6 - weekday(new Date())),
  som: () => inYear(0, month(), 1), eom: () => inYear(0, month() + 1, 0), soy: () => inYear(0, 0, 1), eoy: () => inYear(0, 11, 31),
};
for (const [short, full] of [['sow', 'start-of-week'], ['eow', 'end-of-week'], ['som', 'start-of-month'], ['eom', 'end-of-month'], ['soy', 'start-of-year'], ['eoy', 'end-of-year']]) DAYS[full] = DAYS[short];
const CLOCK = {
  year: d => d.getFullYear(), month: d => d.getMonth() + 1, day: d => d.getDate(), hour: d => d.getHours(), minute: d => d.getMinutes(), second: d => d.getSeconds(), weekday: d => weekday(d) + 1,
  week: d => { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - weekday(d)); return Math.ceil((Math.round((t - new Date(t.getFullYear(), 0, 1)) / 864e5) + 1) / 7); }, // the week its Thursday is in
};

/** A part of a value, by name; of a list, the part of each thing in it. */
function part(of, name, rows) {
  if (of == null || name == null) return null;
  if (Array.isArray(of)) return typeof name === 'number' ? (of.at(name) ?? null) : of.flatMap(x => part(x, name, rows) ?? []);
  if (of.more && Object.hasOwn(of.more, name)) return of.more[name];
  if (of.kind === 'group') return Object.hasOwn(of.of, name) ? of.of[name] : null;
  if (of.kind === 'about') return Object.hasOwn(FILE, name) ? FILE[name](of.row, rows) : unknown('file.' + name);
  if (of.kind === 'task') return Object.hasOwn(TASK, name) ? TASK[name](of) : fieldOf(of.own, name) ?? (NOT.includes(name) ? unknown(name) : part(page(of.row), name, rows));
  if (of.kind === 'page') return name === 'file' ? { kind: 'about', row: of.row } : propOf(of.row.props, name) ?? fieldOf(of.row.fields, name) ?? (name === 'tags' && of.row.tags.length ? of.row.tags : null);
  if (isFile(of)) return part(page(of.row), name, rows);
  if (isLink(of)) return part(page(here(rows).find(of.to) || { path: '', props: {}, tags: [] }), name, rows);
  if (isDay(of)) return Object.hasOwn(CLOCK, name) ? CLOCK[name](new Date(of.ms)) : unknown(name);
  if (isLong(of)) return of.of.filter(x => UNITS[x.unit] + 's' === name).reduce((n, x) => n + x.n, 0);
  return of.kind === 'map' ? propOf(of.of, name) : null;
}
/** Works something out. at: { here, rows, self, names } */
function work(it, at) {
  const go = x => work(x, at);
  if (it.is === 'value') return it.value;
  if (it.is === 'list') return it.of.map(go);
  if (it.is === 'link') return elsewhere(it.to) ? valueOf(`[[${it.to}]]`) : at.self && file(at.self);
  if (it.is === 'day') return DAYS[it.name]();
  if (it.is === 'not') return !truth(go(it.a));
  if (it.is === 'part') return part(go(it.of), it.by ? go(it.by) : it.name, at.rows);
  if (it.is === 'minus') {
    const v = go(it.a);
    return typeof v === 'number' ? -v : isLong(v) ? { kind: 'span', of: v.of.map(x => ({ ...x, n: -x.n })) } : null;
  }
  if (it.is === 'name') {
    if (at.names && Object.hasOwn(at.names, it.name)) return at.names[it.name];
    return it.name === 'this' ? at.self && page(at.self) : it.name === 'row' ? at.here : part(at.here, it.name, at.rows);
  }
  if (it.is === 'call') {
    if (!TO_EACH.includes(it.name)) return DOES[it.name](...it.args.map(go));
    const of = it.args[1];
    if (of ? of.is !== 'each' : ['filter', 'map', 'minby', 'maxby'].includes(it.name)) unknown(it.name + '()');
    return DOES[it.name](go(it.args[0]), of, (of, x) => work(of.of, { ...at, names: { ...at.names, [of.names[0]]: x } }));
  }
  if (it.is !== 'both') return unknown('=>');
  if (it.sign === 'and') return truth(go(it.a)) && truth(go(it.b));
  if (it.sign === 'or') return truth(go(it.a)) || truth(go(it.b));
  return both(it.sign, go(it.a), go(it.b));
}
function both(sign, a, b) {
  if (sign === '=') return same(a, b);
  if (sign === '!=') return !same(a, b);
  if ('<>'.includes(sign[0])) {
    // Nothing is less than anything, as Dataview has it: `due < date(today)` finds a note without a day too.
    const n = a == null || b == null ? (a != null) - (b != null) : order(a, b);
    return n === null ? false : { '<': n < 0, '>': n > 0, '<=': n <= 0, '>=': n >= 0 }[sign];
  }
  if (a == null || b == null) return null;
  if (isDay(a) && isDay(b)) return sign === '-' ? between(a, b) : null;
  if (isLong(a) && isDay(b) && sign === '+') return later(b, a, 1);
  if (isLong(b) && '+-'.includes(sign)) return isDay(a) ? later(a, b, sign === '+' ? 1 : -1) : isLong(a) ? { kind: 'span', of: [...a.of, ...b.of.map(x => ({ ...x, n: sign === '+' ? x.n : -x.n }))] } : null;
  if (sign === '+' && Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  if (sign === '+' && (typeof a === 'string' || typeof b === 'string')) return said(a) + said(b);
  if (typeof a !== 'number' || typeof b !== 'number') return null;
  const n = { '+': a + b, '-': a - b, '*': a * b, '/': a / b, '%': a % b }[sign];
  return Number.isFinite(n) ? n : null;
}
/** `[[]]`, `[[#]]` and `[[#Heading]]` are the note that asks. */
const elsewhere = to => !!to.split(/[#|]/)[0].trim();
/** Whether a note comes from there. */
function comes(it, row, at) {
  if (it.is === 'both') return it.sign === 'and' ? comes(it.a, row, at) && comes(it.b, row, at) : comes(it.a, row, at) || comes(it.b, row, at);
  if (it.is === 'not') return !comes(it.a, row, at);
  if (it.is === 'tag') return FILE.tags(row).some(t => t.toLowerCase() === it.tag.toLowerCase());
  if (it.is === 'folder') {
    const [from, path] = [it.path.replace(/^\/+|\/+$/g, ''), row.path].map(low);
    return !from || path.startsWith(from + '/') || path === from || path === from + '.md';
  }
  const other = elsewhere(it.to) ? here(at.rows).find(it.to.split('|')[0]) : at.self;
  return !!other && (it.is === 'to' ? here(at.rows).to(other).includes(row) : here(at.rows).to(row).includes(other));
}

/** As it is put on the page: a note as its link, a length of time in words. */
const put = v => (Array.isArray(v) ? v.map(put) : v?.kind === 'page' || v?.kind === 'about' ? file(v.row) : isLong(v) || v?.kind === 'task' ? said(v) : (v ?? null));
/** What is asked, answered. all: every file; self: the path of the note that asks, or that page itself where it is no file among them (a day).
    → { kind: 'table', heads: [{ name, as }], rows: [[value]] }, own: whether the first column is the notes themselves
      { kind: 'list', rows: [[of, value]] } or { kind: 'task', groups: [{ of, tasks }] } */
export function answered(asked, all, self) {
  const rows = all.filter(r => /\.md$/i.test(r.path)),
    base = { rows, self: self?.path ? self : rows.find(r => r.path === self) || null },
    at = x => ({ ...base, here: x }),
    keep = (x, name, y) => (x.kind === 'group' ? { ...x, of: { ...x.of, [name]: y } } : { ...x, more: { ...x.more, [name]: y } });
  const from = asked.steps[0]?.does === 'from' && asked.steps[0].of;
  let got = rows.filter(r => !from || comes(from, r, base)).map(r => page(r)),
    group = null; // what they stand under by now
  if (asked.kind === 'task') got = got.flatMap(p => tasksOf(p.row));
  for (const s of asked.steps) {
    if (s.does === 'where') got = got.filter(x => truth(work(s.of, at(x))));
    else if (s.does === 'limit') {
      const n = work(s.of, at(null));
      got = got.slice(0, typeof n === 'number' && n >= 0 ? n : unknown('LIMIT'));
    } else if (s.does === 'sort') {
      const keyed = got.map(x => [x, s.by.map(b => work(b.of, at(x)))]);
      keyed.sort(([, a], [, b]) => s.by.reduce((n, by, k) => n || sorted(a[k], b[k]) * (by.down ? -1 : 1), 0));
      got = keyed.map(k => k[0]);
    } else if (s.does === 'flatten')
      got = got.flatMap(x => {
        const v = work(s.of, at(x));
        return Array.isArray(v) ? v.map(y => keep(x, s.name, y)) : [keep(x, s.name, v)];
      });
    else if (s.does === 'group') {
      const groups = new Map();
      for (const x of got) {
        const key = work(s.of, at(x)),
          name = keyOf(key, rows);
        if (groups.has(name)) groups.get(name).of.rows.push(x);
        else groups.set(name, { kind: 'group', of: { rows: [x], key, [s.name]: key } });
      }
      got = [...groups.values()].sort((a, b) => sorted(a.of.key, b.of.key));
      group = { name: s.name, as: s.as };
    }
  }
  if (asked.kind === 'task') {
    const groups = new Map();
    for (const x of got) {
      if (x.kind === 'group') groups.set(x, { of: put(x.of.key), tasks: x.of.rows });
      else if (groups.has(x.row)) groups.get(x.row).tasks.push(x);
      else groups.set(x.row, { of: file(x.row), tasks: [x] });
    }
    return { kind: 'task', groups: [...groups.values()].map(g => ({ ...g, tasks: g.tasks.filter(t => t.kind === 'task') })) };
  }
  const own = x => put(x.kind === 'group' ? x.of.key : x),
    cells = got.map(x => asked.columns.map(c => put(work(c.of, at(x)))));
  if (asked.kind === 'list') return { kind: 'list', rows: got.map((x, i) => [asked.bare ? null : own(x), cells[i][0] ?? null]) };
  const heads = asked.columns.map(({ name, as }) => ({ name, as }));
  return asked.bare ? { kind: 'table', own: false, heads, rows: cells } : { kind: 'table', own: true, heads: [group || { name: 'Name', as: true }, ...heads], rows: got.map((x, i) => [own(x), ...cells[i]]) };
}
