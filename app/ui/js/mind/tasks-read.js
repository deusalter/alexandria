/* What a note asks of your tasks in the words of Tasks: one line for each thing that is asked, then their order, their groups and
   how many. It is read by the rules below. A line that is not known here is told by name, never guessed. */
import { Unknown, dayOf } from './base-read.js';
import { SIGNS } from './query-read.js';

const unknown = what => { throw new Unknown(what); };
const PRIORITY = [['🔺', 'highest', 0], ['⏫', 'high', 1], ['🔼', 'medium', 2], ['🔽', 'low', 4], ['⏬', 'lowest', 5]], NONE = 3;
const FIELDS = { due: 'due', scheduled: 'scheduled', starts: 'start', start: 'start', created: 'created', done: 'completion', happens: 'happens' };
const WRITTEN = /^[ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+\[(.)\][ \t]+(\S.*?)[ \t]*$/;

/** The tasks in a text that is in no index, as the index has them: { line, status, done, text }. */
export function tasksIn(text) {
  let fence = null;
  return String(text).split(/\r?\n/).flatMap((l, i) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? null : mark;
    const m = !fence && !mark && WRITTEN.exec(l);
    return m ? [{ line: i + 1, status: m[1], done: /x/i.test(m[1]), text: m[2] }] : [];
  });
}
const DATE = '(\\d{4}-\\d{2}-\\d{2})';
const SEEN = Object.entries(SIGNS).map(([name, signs]) => [name, new RegExp(`[${signs}]\\uFE0F?\\s*${DATE}|[[(]${name}::\\s*${DATE}\\s*[\\])]`, 'u')]);
function taskOf(t, row) {
  const on = {};
  for (const [name, find] of SEEN) { const m = find.exec(t.text); if (m) on[name] = dayOf(m[1] || m[2])?.ms; }
  on.happens = Math.min(...[on.start, on.scheduled, on.due].filter(x => x != null));
  if (on.happens === Infinity) delete on.happens;
  return { row, line: t.line, mark: t.status, done: t.done || t.status === '-', text: t.text.replace(/\s+\^[\w-]+$/, ''), on, rank: PRIORITY.find(([sign, name]) => t.text.includes(sign) || new RegExp(`[[(]priority::\\s*${name}\\s*[\\])]`, 'i').test(t.text))?.[2] ?? NONE, again: t.text.includes('🔁'), tags: [...t.text.matchAll(/(?<![\p{L}\p{N}_/&#])#[\p{L}\p{N}_/-]+/gu)].map(m => m[0].toLowerCase()) };
}

/* ---- days ---- */
const at = (d, days = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** A day as people say it, as the first and the last of the days it means. */
function spanOf(said, now) {
  const s = said.trim().toLowerCase(), one = d => [+d, +d], week = by => { const from = at(now, by * 7 - ((now.getDay() + 6) % 7)); return [+from, +at(from, 6)]; };
  const two = /^(\d{4}-\d\d-\d\d)\s+(\d{4}-\d\d-\d\d)$/.exec(s), n = /^(?:in\s+)?(\d+|an?|one|two)\s+(day|week|month)s?(\s+ago)?$/.exec(s), near = /^(last|this|next)\s+(week|month|year)$/.exec(s), day = /^(?:(last|this|next)\s+)?([a-z]+day)$/.exec(s);
  if (two && dayOf(two[1]) && dayOf(two[2])) return [dayOf(two[1]).ms, dayOf(two[2]).ms].sort((a, b) => a - b);
  if (/^\d{4}-\d\d-\d\d$/.test(s) && dayOf(s)) return one(dayOf(s).ms);
  if (['today', 'tomorrow', 'yesterday'].includes(s)) return one(at(now, { today: 0, tomorrow: 1, yesterday: -1 }[s]));
  if (n && (n[3] || s.startsWith('in '))) {
    const by = (n[3] ? -1 : 1) * (+n[1] || (n[1] === 'two' ? 2 : 1));
    return one(n[2] === 'month' ? new Date(now.getFullYear(), now.getMonth() + by, Math.min(now.getDate(), new Date(now.getFullYear(), now.getMonth() + by + 1, 0).getDate())) : at(now, by * (n[2] === 'week' ? 7 : 1)));
  }
  if (near) {
    const by = { last: -1, this: 0, next: 1 }[near[1]], y = now.getFullYear(), m = now.getMonth();
    return near[2] === 'week' ? week(by) : near[2] === 'month' ? [+new Date(y, m + by, 1), +new Date(y, m + by + 1, 0)] : [+new Date(y + by, 0, 1), +new Date(y + by, 11, 31)];
  }
  if (day && !day[1] && DAYS.includes(day[2])) return one(at(now, (DAYS.indexOf(day[2]) - now.getDay() + 7) % 7 || 7));
  return null;
}

/* ---- what one line asks ---- */
const folderOf = p => p.split('/').slice(0, -1).join('/') + '/', fileOf = p => p.split('/').pop();
const WORDS = { description: t => t.text, path: t => t.row.path, folder: t => folderOf(t.row.path), filename: t => fileOf(t.row.path), root: t => t.row.path.split('/').slice(0, -1)[0] || '/' };
function filterOf(line, now) {
  const s = line.trim(), low = s.toLowerCase();
  // Something that only Tasks fills in, or two questions on one line without their brackets: not words to look for.
  if (/\{\{.*\}\}/.test(s) || (/ (?:AND|OR|XOR) (?:NOT )?(?:not done|done|due|scheduled|starts|created|happens|no|has|is|priority|description|path|folder|filename|root|tags?|heading) ?/.test(s) && !s.startsWith('('))) return unknown(s);
  let m;
  if (low === 'done') return t => t.done;
  if (low === 'not done') return t => !t.done;
  if ((m = /^is (not )?recurring$/.exec(low))) return t => t.again === !m[1];
  if ((m = /^(no|has) (due|scheduled|start|created|done|happens) date$/.exec(low))) return t => (t.on[FIELDS[m[2]]] != null) === (m[1] === 'has');
  if ((m = /^(no|has) tags?$/.exec(low))) return t => t.tags.length > 0 === (m[1] === 'has');
  if ((m = /^priority (?:is )?(?:(above|below|not) )?(highest|high|medium|none|low|lowest)$/.exec(low))) {
    const than = PRIORITY.find(p => p[1] === m[2])?.[2] ?? NONE;
    return t => (m[1] === 'above' ? t.rank < than : m[1] === 'below' ? t.rank > than : (t.rank === than) === !m[1]);
  }
  if ((m = /^(due|scheduled|starts|created|done|happens) (?:(on or before|on or after|before|after|on|in(?! \d)(?! an?\b)(?! one\b)(?! two\b)) )?(.+)$/.exec(low))) {
    const span = spanOf(m[3], now), field = FIELDS[m[1]], [from, to] = span || unknown(s), way = m[2] || 'on';
    const fits = { before: d => d < from, after: d => d > to, on: d => d >= from && d <= to, in: d => d >= from && d <= to, 'on or before': d => d <= to, 'on or after': d => d >= from }[way];
    return t => (t.on[field] == null ? field === 'start' : fits(t.on[field])); // one that says no beginning has begun
  }
  if ((m = /^(description|path|folder|filename|root) (includes|does not include) (.+)$/i.exec(s))) {
    const words = m[3].toLowerCase(), of = WORDS[m[1].toLowerCase()], is = m[2].toLowerCase() === 'includes';
    return t => of(t).toLowerCase().includes(words) === is;
  }
  if ((m = /^tags? (includes?|do(?:es)? not include) (#?\S+)$/.exec(low))) return t => t.tags.some(x => x.includes(m[2])) === !/not/.test(m[1]);
  return null;
}
/** A line, or several in brackets with AND, OR and NOT between them. */
function askedBy(line, now) {
  const s = line.trim(), alone = filterOf(s, now);
  if (alone) return alone;
  if (!/^(?:NOT\s*)?\(/.test(s)) return unknown(s);
  let i = 0;
  const space = () => { while (/\s/.test(s[i] || '')) i++; }, word = w => { space(); if (!s.startsWith(w, i) || /\w/.test(s[i + w.length] || '')) return false; i += w.length; return true; };
  const part = () => {
    if (word('NOT')) { const x = part(); return t => !x(t); }
    space(); if (s[i] !== '(') unknown(s);
    let deep = 0, z = i; do { if (s[z] === '(') deep++; else if (s[z] === ')') deep--; z++; } while (deep && z < s.length);
    if (deep) unknown(s);
    const inner = s.slice(i + 1, z - 1); i = z;
    return askedBy(inner, now);
  };
  const both = () => { let x = part(); while (word('AND')) { const no = word('NOT'), a = x, b = part(); x = t => a(t) && b(t) !== no; } return x; };
  let x = both();
  while (word('OR')) { const a = x, b = both(); x = t => a(t) || b(t); }
  space(); if (i < s.length) unknown(s);
  return x;
}

/* ---- their order, and what they stand under ---- */
const late = (a, b) => (a ?? Infinity) === (b ?? Infinity) ? 0 : (a ?? Infinity) - (b ?? Infinity), byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const ORDER = { due: (a, b) => late(a.on.due, b.on.due), scheduled: (a, b) => late(a.on.scheduled, b.on.scheduled), start: (a, b) => late(a.on.start, b.on.start), created: (a, b) => late(a.on.created, b.on.created), done: (a, b) => late(a.on.completion, b.on.completion), happens: (a, b) => late(a.on.happens, b.on.happens), priority: (a, b) => a.rank - b.rank, status: (a, b) => a.done - b.done, description: (a, b) => byName(a.text, b.text), path: (a, b) => byName(a.row.path, b.row.path), filename: (a, b) => byName(fileOf(a.row.path), fileOf(b.row.path)) };
const written = ms => (ms == null ? null : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }));
const UNDER = { ...Object.fromEntries(['due', 'scheduled', 'start', 'created', 'done', 'happens'].map(k => [k, [t => written(t.on[FIELDS[k]]) || 'No date', ORDER[k]]])), priority: [t => ({ 0: 'Highest', 1: 'High', 2: 'Medium', 4: 'Low', 5: 'Lowest' })[t.rank] || 'No priority', ORDER.priority], status: [t => (t.done ? 'Done' : 'To do'), ORDER.status], path: [t => t.row.name || t.row.path.replace(/\.md$/i, ''), ORDER.path], filename: [t => t.row.name || fileOf(t.row.path).replace(/\.md$/i, ''), ORDER.filename], folder: [t => (t.row.name ? 'Daybook' : folderOf(t.row.path).slice(0, -1) || 'Notes'), (a, b) => byName(folderOf(a.row.path), folderOf(b.row.path))], root: [t => (t.row.name ? 'Daybook' : t.row.path.split('/').slice(0, -1)[0] || 'Notes'), ORDER.path] };

/** Reads what is asked: { filters, sorts, groups, limit, each }. now: the day it is. */
export function readTasks(text, now = new Date()) {
  const asked = { filters: [], sorts: [], groups: [], limit: Infinity, each: Infinity };
  for (const raw of text.replace(/\\\r?\n\s*/g, ' ').split(/\r?\n/)) {
    const line = raw.trim(), low = line.toLowerCase();
    if (!line || line.startsWith('#') || /^(?:hide|show) |^(?:short|short mode|full|full mode|explain|ignore global query)$/.test(low)) continue; // how it looks there
    let m;
    if ((m = /^limit (groups )?(?:to )?(\d+)(?: tasks?)?$/.exec(low))) asked[m[1] ? 'each' : 'limit'] = +m[2];
    else if ((m = /^sort by (\w+)( reverse)?$/.exec(low))) asked.sorts.push([(Object.hasOwn(ORDER, m[1]) && ORDER[m[1]]) || unknown(line), m[2] ? -1 : 1]);
    else if ((m = /^group by (\w+)( reverse)?$/.exec(low))) asked.groups.push([...((Object.hasOwn(UNDER, m[1]) && UNDER[m[1]]) || unknown(line)), m[2] ? -1 : 1]);
    else asked.filters.push(askedBy(line, now));
  }
  return asked;
}
/** → { groups: [{ name, tasks }], total }. rows: { path, tasks } of every note and day; a day has a `name` and an `href` too. */
export function theTasks(asked, rows) {
  const { filters, sorts, groups, limit, each } = asked, order = [...groups.map(([, by, way]) => [by, way]), ...sorts, [ORDER.status, 1], [ORDER.due, 1], [ORDER.priority, 1], [ORDER.path, 1], [(a, b) => a.line - b.line, 1]];
  let all = rows.flatMap(r => (r.tasks || []).map(t => taskOf(t, r))).filter(t => filters.every(f => f(t)));
  all = all.sort((a, b) => order.reduce((n, [by, way]) => n || (by(a, b) || 0) * way, 0));
  const total = all.length, by = Map.groupBy(all.slice(0, limit), t => groups.map(([name]) => name(t)).join(' · '));
  return { total, groups: [...by].map(([name, tasks]) => ({ name: groups.length ? name : null, tasks: tasks.slice(0, each) })) };
}
