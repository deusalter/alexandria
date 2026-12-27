/* Settings, Agents: what one may be asked while you write, what they may read, and what was sent to them. */
import { A, agentName, api, date, isChapter, known as knownOf } from '../archive.js';
import { on, pressing } from '../bus.js';
import { h } from '../dom.js';
import { looseRef, sameName } from '../match.js';
import { calledOf } from '../mind/dates.js';
import { forget } from '../mind/folders.js';
import { choice, markChoice, pick, roam, toast, unread } from '../pieces.js';
import { hrefFor } from '../router.js';
import * as looks from '../discoveries-yes.js';
import { asks, says, setWhileWriting, whileWriting } from '../while-writing.js';
import { DOT, about, isIts, ITS_OWN, names, steps, together, visits, yoursIn } from './agents-visits.js';

const word = (label, onclick, more) => h('button', { type: 'button', class: 'word', onclick, ...more }, label);
const agentOf = id => (id === 'claude-code' ? 'claude' : id);

// ---------- what they may read ----------
const FOLDER = 'note-folder:', NOTE = 'note:';
const SCOPES = { 'all:memory': 'All your days and notes', 'all:notes': 'All your notes', 'all:linked-notes': 'All your folders', 'all:manuscripts': 'All your manuscripts' };
const isFolder = ref => ref.startsWith(FOLDER), isFiled = ref => isFolder(ref) || ref.startsWith(NOTE);
const pathOf = ref => (isFolder(ref) ? ref.slice(FOLDER.length) : ref.slice(NOTE.length));
const low = ref => (isFiled(ref) ? sameName(ref) : ref);
const lowOpen = /mac/i.test(navigator.platform) ? low : ref => (isFiled(ref) && /win/i.test(navigator.platform) ? ref.toLowerCase() : ref); // elsewhere a permission is about the one it names
const draftOf = ref => /^(ms-[^/]+)\/./i.exec(ref)?.[1]; // the manuscript that a chapter is of
const last = path => path.split('/').pop();
const above = path => path.split('/').slice(0, -1).join(' / ');

/** What stands over something, nearest first: its folders, and all of its kind. */
function over(ref) {
  const out = [];
  if (isFiled(ref)) {
    const parts = pathOf(ref).split('/');
    for (let i = parts.length - 1; i > 0; i--) out.push(FOLDER + parts.slice(0, i).join('/'));
    if (ref !== FOLDER + '.') out.push(FOLDER + '.');
    out.push('all:linked-notes', 'all:notes', 'all:memory');
  } else if (A.typeOf(ref) === 'memory') out.push('all:memory');
  else if (ref.startsWith('ms-')) out.push(...(draftOf(ref) ? [draftOf(ref)] : []), 'all:manuscripts');
  else if (A.typeOf(ref) === 'annotation') out.push('all:notes');
  else if (/^(cl|cx|ag)-[uihr]-\d+$/i.test(ref)) out.push('all:agent-memory');
  return out;
}
/** The rules, asked the way the server asks them: the nearest one counts, and private counts first. */
function reader(rules) {
  const shut = new Set(rules.items.map(x => low(x.ref))), open = new Set(rules.allow.map(x => lowOpen(x.ref))), older = new Set(rules.items.map(x => x.ref).filter(isFiled).map(looseRef));
  const isShut = ref => shut.has(low(ref)) || (isFiled(ref) && !open.has(lowOpen(ref)) && older.has(looseRef(ref)));
  const first = refs => { for (const ref of refs) { if (isShut(ref)) return false; if (open.has(lowOpen(ref))) return true; } return true; };
  const alike = new Set(Object.keys(rules.alike || {}).map(low)); // private because of a page they may be a copy of
  const own = ref => isShut(ref) || open.has(lowOpen(ref));
  return { may: ref => (!own(ref) && alike.has(low(ref)) ? false : first([ref, ...over(ref)])), mayAbove: ref => first(over(ref)) };
}
/** Opens one thing to agents, also where something over it is private. */
export async function letRead(ref, name) {
  const at = '/api/privacy/exclusions'; await api('DELETE', at + '?' + new URLSearchParams({ ref }));
  if (!reader(await api('GET', at)).may(ref)) await api('POST', at, { ref, label: name, allow: true });
}
function named(ref, label, vaults) {
  if (SCOPES[ref]) return { ref, name: SCOPES[ref], under: '' };
  if (isFiled(ref)) {
    const path = pathOf(ref);
    if (path === '.') return { ref, name: 'All your folders', under: '' };
    return { ref, name: isFolder(ref) ? last(path) : last(path).replace(/\.md$/i, ''), under: (isFolder(ref) ? 'Folder' : 'Note') + (above(path) ? ' in ' + above(path) : '') + (isFolder(ref) && vaults.has(sameName(path)) ? (above(path) ? ',' : '') + ' from Obsidian' : '') };
  }
  const x = A.get(ref), kind = A.typeOf(ref), draft = A.get(draftOf(ref));
  if (/^[at]-/.test(ref)) {
    const { book, title } = called({ ref }), says = label && label !== ref ? label : '', chapter = A.get(ref.split(':')[0])?.title, sort = kind === 'annotation' ? 'Note' : ref.includes(':') ? 'Passage' : 'Chapter';
    return { ref, name: (kind === 'annotation' && (x.note || x.quote)) || (sort === 'Passage' && says) || chapter || says || title, under: book ? `${sort} in ${book}` : '' };
  }
  if (draftOf(ref)) return { ref, name: label || x?.title || 'Chapter ' + Number.parseInt(last(ref), 10), under: 'Chapter' + (draft?.title ? ' in ' + draft.title : '') };
  if (kind === 'work') return { ref, name: x.title, under: 'Book' + (x.author ? ' by ' + x.author : '') };
  if (kind === 'manuscript') return { ref, name: x.title, under: 'Manuscript' };
  if (kind === 'memory') return { ref, name: calledOf(x) || date(x.date), under: ['Day', calledOf(x) ? date(x.date) : ''].filter(Boolean).join(', '), also: x.title };
  return { ref, name: x?.title || label || called({ ref }).title, under: '' };
}
const DAYS = 'days', MANY = 12; // so many of the days that came together stand on one line
const LIMIT = 12, MORE = 200; // how many stand there at first, and how many come with a press when there are too many for one

/** changed: called when something was made private, or opened. */
export function mayRead(host, changed = () => {}) {
  const list = h('div', { class: 'see-list' });
  const find = h('input', { type: 'search', class: 'see-find', placeholder: 'Find a book, a folder or a note', 'data-unsent': '', oninput: () => { upTo.found = LIMIT; draw(); } });
  host.append(find, list);
  let rules = null, vaults = new Set(), files = null, days = [], daysMay = false; // days, and whether they may be read, null for some of them: those that came from Obsidian closed, which are opened and closed together
  const upTo = { all: LIMIT, found: LIMIT };
  const turned = new Set(); // what you changed here stays in the list, to be changed back

  const take = async () => { rules = await api('GET', '/api/privacy/exclusions'); };
  /** Every folder and note there is, read once, when you begin to look for one. */
  const filed = () => (files ||= api('GET', '/api/notes/list?recursive=1&sort=name&limit=5000').then(({ notes }) => {
    const folders = new Set();
    for (const n of notes) for (let p = n.folder; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') folders.add(p);
    return [...[...folders].sort().map(p => FOLDER + p), ...notes.map(n => NOTE + n.path)];
  }).catch(e => { files = null; toast(e.message); return []; }));

  let line = Promise.resolve(); // one after the other, in the order you chose them
  const wanted = new Map(); // what you chose and is still being kept: a list drawn meanwhile says that, not what was
  const set = (x, may) => {
    const ref = low(x.ref), mine = { may }; turned.add(ref); wanted.set(ref, mine);
    return (line = line.then(() => put(x, may)).catch(e => toast(e.message, 6000)).then(take).catch(e => toast(e.message, 6000)).then(() => { if (wanted.get(ref) === mine) wanted.delete(ref); }).then(draw).then(changed));
  };
  async function put({ ref, name }, may) {
    if (ref === DAYS) {
      await api('POST', '/api/privacy/exclusions', { entries: days.map(x => ({ ref: x, label: A.get(x)?.title || '' })), excluded: !may });
      return take();
    }
    const send = (method, body) => api(method, '/api/privacy/exclusions' + (method === 'DELETE' ? '?' + new URLSearchParams(body) : ''), method === 'DELETE' ? null : body);
    if (isFolder(ref)) {
      // A folder made private closes all that is in it. One that is opened leaves a private one in it private.
      const inside = may ? [] : rules.allow.filter(x => isFiled(x.ref) && low(x.ref) !== low(ref) && (ref === FOLDER + '.' || sameName(pathOf(x.ref)).startsWith(sameName(pathOf(ref)) + '/'))).map(x => x.ref);
      const folder = r => (r === FOLDER + '.' ? '' : pathOf(r));
      await api('PUT', '/api/notes/privacy', { folders: [ref, ...inside.filter(isFolder)].map(r => ({ folder: folder(r), allowAgents: may })) });
      for (const r of inside.filter(x => !isFolder(x))) await send('DELETE', { ref: r, allow: '1' });
      forget();
    } else if (may) await send('DELETE', { ref });
    else await send('POST', { ref, label: name });
    await take();
    if (may && !reader(rules).may(ref)) await send('POST', { ref, label: name, allow: true }); // something over it is private
  }

  function row(x, may) {
    const chosen = choice(x.name, [['no', 'Private'], ['yes', 'Agents may read']], may == null ? '' : may ? 'yes' : 'no', id => { // neither, where some may be read and some not
      if ((id === 'yes') === chosen._may) return;
      chosen._may = id === 'yes'; markChoice(chosen, id); set(x, id === 'yes');
    }, () => {}); // arrows only move along it: what agents may read is pressed, never passed over
    chosen._may = may;
    if (may == null) chosen.firstChild.tabIndex = 0; // the keyboard comes to it all the same
    return h('div', { class: 'see-row', 'data-ref': x.ref }, h('div', { class: 'see-what' }, h('span', { class: 'see-name' }, x.name), x.under ? h('span', { class: 'see-under' }, x.under) : null), chosen);
  }
  let turn = 0;
  async function draw() {
    if (!rules) return;
    const mine = ++turn, words = sameName(find.value).split(/\s+/).filter(Boolean);
    const said = new Map([...Object.keys(rules.alike || {}).map(ref => ({ ref, label: '' })), ...rules.items, ...rules.allow].map(x => [low(x.ref), x]));
    let refs;
    if (words.length) {
      const fits = x => { const t = sameName([x.name, x.under, x.also].join(' ')); return words.every(w => t.includes(w)); };
      refs = [...A.works.map(w => w.id), ...A.manuscripts.map(m => m.id), ...await filed(), ...A.memories.map(m => m.id)];
      if (mine !== turn) return;
      refs = refs.map(ref => named(ref, '', vaults)).filter(fits);
      const starts = x => !sameName(x.name).startsWith(words[0]);
      refs.sort((x, y) => starts(x) - starts(y));
    } else {
      // What stands in a private folder is private with it, and is not said again.
      const now = reader(rules), seen = new Set(said.keys()); for (const r of turned) if (r !== DAYS) seen.add(r); // the days have a line of their own
      // Years of days that were closed as they came are one line. While most of them stand alike, the others are lines of their own.
      const here = brought.filter(r => A.get(r)), shut = here.filter(r => !now.may(r)), most = shut.length * 2 >= here.length;
      days = here.length > MANY ? here : [];
      if (days.length && most) for (const r of shut) if (!turned.has(low(r))) seen.delete(low(r));
      daysMay = shut.length ? (shut.length < here.length ? null : false) : true;
      refs = [...seen].filter(r => !isIts({ ref: r })).filter(r => turned.has(r) || now.may(said.get(r).ref) !== now.mayAbove(said.get(r).ref)).map(r => named(said.get(r)?.ref || known.get(r) || r, said.get(r)?.label, vaults));
      const kind = x => (SCOPES[x.ref] ? 0 : isFiled(x.ref) ? 1 : 2);
      refs.sort((x, y) => kind(x) - kind(y) || (kind(x) === 1 ? pathOf(x.ref).localeCompare(pathOf(y.ref), undefined, { numeric: true }) : (A.get(y.ref)?.date || '').localeCompare(A.get(x.ref)?.date || '') || x.name.localeCompare(y.name)));
      const num = n => n.toLocaleString('en');
      if (days.length) refs.unshift({ ref: DAYS, name: 'Days from Obsidian', under: daysMay === null ? `${num(shut.length)} of ${num(days.length)} private` : `${num(days.length)} days` });
    }
    for (const x of refs) known.set(low(x.ref), x.ref);
    const is = reader(rules), at = document.activeElement, held = list.contains(at) && [at.closest('.see-row')?.dataset.ref, at.matches('.see-row')];
    // A row that takes the keyboard itself: no key changes anything there, arrows scroll, and Tab goes on to its choice.
    const onto = (r, itself, how) => { const to = itself ? r : r?.querySelector('[aria-checked=true]'); if (itself && r) r.tabIndex = -1; to?.focus(how); };
    const which = words.length ? 'found' : 'all', some = refs.slice(0, upTo[which]), left = refs.length - some.length;
    list.replaceChildren(...some.map(x => row(x, wanted.get(low(x.ref))?.may ?? (x.ref === DAYS ? daysMay : !!is.may(x.ref)))), ...(words.length && !refs.length ? [h('p', { class: 'see-none' }, 'Nothing found')] : []),
      ...(left ? [word(left > MORE ? `${MORE} more of ${refs.length.toLocaleString()}` : `All ${refs.length.toLocaleString()}`, async () => { upTo[which] += MORE; await draw(); onto(list.querySelectorAll('.see-row')[some.length], true); })] : [])); // the keyboard goes on with the first that came
    if (held) onto([...list.querySelectorAll('.see-row')].find(r => r.dataset.ref === held[0]), held[1], { preventScroll: true });
  }
  let brought = [];
  const known = new Map(); // a name as it is written, by its name in small letters
  Promise.all([take(), api('GET', '/api/notes/import/obsidian/reports').then(({ reports }) => {
    brought = [...new Set(reports.flatMap(r => r.privacy?.excludedRefs || []))].filter(r => r.startsWith('h-'));
    for (const r of reports) for (const f of [...(r.privacy?.excludedFolders || []), ...(r.privacy?.allowedFolders || [])]) vaults.add(sameName(f));
  }).catch(() => {})]).then(draw).catch(e => list.replaceChildren(h('p', { class: 'see-none' }, e.message)));
  // Closed or opened in another window, by the other computer or in Notes: it says so here, after what you chose here meanwhile.
  return on('elsewhere', ({ changes, own }) => {
    if (!own && (!changes || changes.some(c => c.kind === 'rules'))) line = line.then(take).then(draw).catch(e => console.error(e));
  });
}

// ---------- while you write ----------
const A_DAY = [20, 40, 60, 100, 200];
export function writing(host) {
  const draw = (now, held) => {
    // Arrows only move along it: a yes that sends your words is pressed, never passed over.
    const answer = h('div', { class: 'choice' + (now.allowed === null ? ' open' : ''), role: 'radiogroup', 'aria-label': 'While you write' }, [[false, 'No'], [true, 'Yes']].map(([may, label]) =>
      h('button', { type: 'button', role: 'radio', 'data-id': may ? 'yes' : 'no', 'aria-checked': String(now.allowed === may), tabindex: (now.allowed ?? false) === may ? 0 : -1, onclick: () => { if (wanted !== may) set(may ? { allowed: may, agent: now.agent } : { allowed: may }); } }, label)));
    roam(answer, () => {});
    const days = [...new Set([...A_DAY, now.ceiling])].sort((a, b) => a - b).map(n => [n, `${n} a day`]);
    host.dataset.asks = now.agent;
    host.replaceChildren(h('div', { class: 'see-writing' }, h('p', null, (now.allowed ? says : asks)(now.agent)), answer),
      ...(now.allowed ? [h('div', { class: 'see-day' }, pick('While you write', days, now.ceiling, n => set({ ceiling: n })), h('span', { class: 'set-soft' }, `${now.usedToday} today`), now.trouble ? h('span', { class: 'set-soft' }, now.trouble) : null)] : []));
    if (held) host.querySelector(held)?.focus({ preventScroll: true });
  };
  // One after another, and only the newest is drawn: what you pressed last is what is said and kept.
  let last = null, wanted = null, turn = 0, waiting = 0, going = Promise.resolve();
  const set = change => {
    const mine = ++turn, held = 'ceiling' in change ? '.see-day button' : `[data-id=${change.allowed ? 'yes' : 'no'}]`, send = () => setWhileWriting(change);
    const settle = now => { last = now; if (mine === turn) { wanted = now.allowed; draw(now, held); } };
    if ('allowed' in change) wanted = change.allowed;
    if (wanted === false) draw({ ...last, allowed: false }, held);   // a no is so at once; it goes back only when it could not be kept
    if (change.allowed === false && waiting) send().catch(() => {});   // nor does it wait for what is slow; it is sent again after that
    waiting++;
    return going = going.then(send).then(settle).catch(e => { toast(e.message, 6000); return whileWriting().catch(() => last).then(settle).then(() => unread(host.querySelector('[data-id=yes]'))); }).finally(() => { waiting--; });   // another agent may have been chosen since
  };
  whileWriting().then(now => { last = now; wanted = now.allowed; draw(now); }).catch(e => host.replaceChildren(h('p', { class: 'see-none' }, e.message)));
}

// ---------- discoveries ----------
const MODES = [['off', 'Off'], ['ask', 'When you ask'], ['daily', 'A few a day']];
export function discoveries(host) {
  let s = null;
  const draw = held => {
    const mode = looks.modeNow(s);
    const answer = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Discoveries' }, MODES.map(([id, label]) =>
      h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(mode === id), tabindex: mode === id ? 0 : -1, onclick: () => { if (mode !== id || s.mode !== id) set(id); } }, label)));
    roam(answer, () => {});
    host.dataset.asks = s.agent;
    host.replaceChildren(h('div', { class: 'see-finding' }, h('p', null, s.asks ? looks.question(s) : looks.statement(s)), answer));
    if (held) host.querySelector(`[data-id=${held}]`)?.focus({ preventScroll: true });
  };
  const read = () => api('GET', '/api/discoveries/settings').then(now => { s = now; });
  const set = id => api('PUT', '/api/discoveries/settings', { mode: id, ...(id === 'off' ? {} : { yes: looks.yes(s) }) }).then(now => { s = now; draw(id); }, async e => {
    toast(e.message, 6000); await read(); draw(id);
    if (s.asks) host.querySelectorAll('[role=radio]:not([data-id=off])').forEach(unread);   // it may ask something else now
  });
  read().then(() => draw()).catch(e => host.replaceChildren(h('p', { class: 'see-none' }, e.message)));
}

// ---------- what was sent ----------
const clock = at => { const d = new Date(at); return isNaN(d) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const dayOf = r => { const d = new Date(r.at); return isNaN(d) ? r.date : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SORTS = [[/^[tp]-/, 'A passage'], [/^a-/, 'Your note'], [/^h-/, 'A day'], [/^ms-/, 'A manuscript'], [/^w-/, 'A book'], [/^s-/, 'What was said before']];
/** The chapter that something sent is, or is in: also for a footnote, and for a chapter sent whole. */
const within = ref => { const id = String(ref || '').split(/[:#]/)[0]; return isChapter(id) ? id : null; };
/** What something that was sent is called, and the book it is in. Our own numbers for it say nothing to you. */
function called(x) {
  const ref = x.ref || '', it = A.get(ref), text = A.get(ref.split(/[:#]/)[0]) || (x.title && x.title !== ref ? null : knownOf(within(ref))), book = (A.get(x.workId) || A.get(it?.workId) || A.get(text?.workId) || {}).title || '';
  const sort = SORTS.find(([is]) => is.test(ref))?.[1] || '', by = x.kind === 'conversation-turn' && /^(\w[\w-]*) \(turn-/.exec(x.title || '')?.[1];
  const title = /^a-/.test(ref) ? sort + (book ? ' in ' + book : '')
    : x.kind === 'archive-context' ? 'From your archive' : /-question$/.test(x.kind || '') ? 'Your question'
    : x.kind === 'anchor' && book ? [book, text?.title].filter(Boolean).join(' · ')
    : by ? (/^(reader|you)$/i.test(by) ? 'You' : agentName(agentOf(by)))
    : x.title && x.title !== ref ? x.title : (it !== text && it?.title) || [book, text?.title, text && /:\d+$/.test(ref) ? '¶' + ref.split(':')[1] : ''].filter(Boolean).join(' · ') || sort || ref;
  return { title, book };
}
/** What was kept back: the book you closed, or what was in the way of a rule. */
const keptBack = x => { const ref = x.ref || x.matchedExclusion || '', rule = A.typeOf(x.matchedExclusion) === 'work' ? x.matchedExclusion : ref; return isFiled(rule) || SCOPES[rule] ? named(rule, '', new Set()).name : called({ ref: rule, workId: x.workId }).title.replace(/ · ¶\d+$/, ''); };

export function sent(host) {
  const list = h('div', { class: 'see-list see-fills' }); host.append(list);
  const open = new Set();
  const MOST = 1000, read = n => api('GET', '/api/privacy/outbound?limit=' + n).then(r => r.records), rowsNow = () => list.querySelectorAll('.see-open');
  let ask = 50, records = null, shown = new Map(); // shown: what stands there, by the calls that are in it
  const load = async (from = -1) => {
    try {
      let got = await read(ask);
      while (visits(got).length < 10 && got.length === ask && ask < MOST) got = await read(ask = Math.min(MOST, ask * 5)); // one long visit fills no page
      draw(got, got.length === ask && ask < MOST);
      if (from >= 0) (rowsNow()[from] || [...rowsNow()].at(-1)).focus(); // the first of those that came
    } catch (e) { records = null; shown = new Map(); list.replaceChildren(h('p', { class: 'see-none' }, e.message), word('Try again', () => inTurn(load))); }
  };

  /** What was sent since. The list ends where it ended, so nothing leaves it while you read. */
  const more = async () => {
    if (!records?.length) return load();
    const newest = records[0].id, oldest = records.at(-1).id;
    let got = [];
    for (let n = Math.min(MOST, records.length + 50); ; n = Math.min(MOST, n * 5)) { got = await read(n); if (n === MOST || got.length < n || got.some(r => r.id === newest)) break; }
    while (inHand()) await new Promise(r => setTimeout(r, 300));
    const end = got.findIndex(r => r.id === oldest) + 1;
    draw(end ? got.slice(0, end) : got, end ? end < got.length : got.length < MOST && !!list.querySelector(':scope > .word'));
  };
  /** Words you select, or a press half done, would be lost with the row they are in. */
  const inHand = () => { const sel = getSelection(); return list.isConnected && (pressing('.see-list') || (!sel.isCollapsed && list.contains(sel.anchorNode))); };

  function draw(now, earlier) {
    records = now;
    if (!visits(now).length) { list.replaceChildren(h('p', { class: 'see-none' }, 'Nothing yet')); return; }
    const was = shown, at = document.activeElement, held = list.contains(at) && at.closest('.see-entry'), which = held && [...held.querySelectorAll('button, a')].indexOf(at);
    const scroller = list.closest('.scroller'), top = scroller?.getBoundingClientRect().top;
    // What you look at stays where it is on the screen. At the top of the list there is nothing to hold: what came is seen to come.
    const inSight = scroller && list.getBoundingClientRect().top < top ? [...list.querySelectorAll('.see-entry')].find(x => x.getBoundingClientRect().bottom > top) : null, stood = inSight?.getBoundingClientRect().top;
    shown = new Map(visits(now).map(x => { const calls = x.calls || [x], key = calls.map(r => r.id + (r.unsent ? ' unsent' : '')).join(); return [key, was.get(key) || Object.assign(x.calls ? visit(x.calls) : entry(x), { calls })]; }));
    const rows = [...shown.values()], later = x => (rows.includes(x) ? x : rows.find(y => y.calls.some(r => x.calls?.some(q => q.id === r.id)))); // the same visit, with what it asked since
    const to = [...rows, ...(earlier ? [word('Earlier', e => { e.target.disabled = true; ask = Math.min(MOST, Math.max(ask, records.length) * 5); inTurn(() => load(shown.size)); })] : [])];
    const pressed = at?.matches('.see-list > .word') && list.contains(at);
    for (const x of [...list.children]) if (!to.includes(x)) x.remove();
    let next = list.firstChild;
    for (const x of to) if (x === next) next = x.nextSibling; else list.insertBefore(x, next); // a row that stays is not touched, nor is what is in it
    if (inSight && later(inSight)) scroller.scrollTop += later(inSight).getBoundingClientRect().top - stood;
    if (held && !held.isConnected) later(held)?.querySelectorAll('button, a')[which]?.focus({ preventScroll: true });
    else if (pressed) list.querySelector(':scope > .word')?.focus({ preventScroll: true });
  }

  // One after another, and of many words that something was sent only one waits.
  let going = Promise.resolve(), waits = false;
  const inTurn = what => (going = going.then(() => list.isConnected && what()).catch(() => {}));
  const stop = on('elsewhere', ({ changes }) => { if (waits || (changes && !changes.some(c => c.kind === 'sent'))) return; waits = true; inTurn(() => { waits = false; return more(); }); });

  function entry(r) {
    const id = agentOf(r.agent), items = r.items || [], its = items.some(isIts), said = x => /^(errand|conversation|archive)-/.test(x.kind || ''); // what was said, and the list of what there is, is no passage
    const no = (r.excluded || []).filter(x => r.tool && x.ref === r.tool), kept = (r.excluded || []).filter(x => !no.includes(x)); // a call that was refused holds nothing back: it was never let in
    const what = [r.unsent ? 'Not sent' : no.length ? 'Refused' : '', r.query ? `“${r.query}”` : '', ...names(items.filter(x => !said(x) && !isIts(x)), called)].filter(Boolean);
    const sent = kind => items.some(x => x.kind === kind), rest = sent('archive-context') ? 'From your archive' : its ? ITS_OWN : sent('conversation-turn') ? 'Only what was said' : /^conversation/.test(r.purpose || '') ? 'Only your question' : 'No passages';
    return row(id, [r], what.join(DOT) || rest, '', () =>
      [...[r.unsent, ...no.map(x => x.reason)].filter(Boolean).map(under), ...passages(items), ...(its && (what.length || rest !== ITS_OWN) ? [under(ITS_OWN)] : []), ...held(kept)]);
  }
  const under = text => h('p', { class: 'see-under' }, text);
  const held = all => { const kept = all.filter(x => !isIts(x)); return kept.length ? [under('Not sent: ' + [...new Set(kept.map(keptBack))].join(', '))] : []; };

  /** An agent in its own window: what it asked for, one thing after another. */
  function visit(calls) {
    return row(agentOf(calls[0].agent), calls, about(calls, called), calls[0].project || '', () => steps(calls).flatMap(s => [
      h('p', { class: 'see-did' }, s.did), ...s.why.map(under), ...passages(s.items),
      ...held(s.kept), ...(s.why.length || s.items.length || s.kept.length ? [] : [under('Nothing found')])]));
  }

  function row(id, records, what, place, fill) {
    const r = records.at(-1), body = h('div', { class: 'see-sent', hidden: true });
    const say = h('button', { type: 'button', class: 'see-row see-open', 'aria-expanded': 'false', onclick: () => show(body.hidden) },
      h('span', { class: 'see-agent voice', 'data-agent': id }, agentName(id)), h('span', { class: 'see-name' }, what), place ? h('span', { class: 'see-under see-place' }, place) : null,
      h('span', { class: 'see-when' }, date(dayOf(r)) + '  ' + clock(r.at)));
    const show = on => {
      body.hidden = !on; say.setAttribute('aria-expanded', String(on)); for (const x of records) if (on) open.add(x.id); else open.delete(x.id);
      if (on && !body.firstChild) body.append(...fill());
      if (on && !body.firstChild) body.append(under('No passages'));
    };
    if (records.some(x => open.has(x.id))) show(true);
    return h('div', { class: 'see-entry' }, say, body);
  }
  const passages = items => together(items.flatMap(x => (isIts(x) ? yoursIn(x) : [x])), called).map(({ name, items: its }) => {
    const href = its[0].ref && hrefFor(within(its[0].ref) ? its[0].ref.replace('#', ':') : its[0].ref), of = h(href ? 'a' : 'span', { class: 'see-of', href }, name);
    // The chapter may still be on its way.
    const chapter = within(its[0].ref), off = chapter && !A.get(chapter) && on('archive:named', ({ id }) => { if (id === chapter) { of.textContent = together(its, called)[0].name; off(); } });
    return h('div', { class: 'see-passage' }, of, its.map(x => h('p', null, x.text || x.excerpt || '')));
  });
  going = load();
  return stop;
}
