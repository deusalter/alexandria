/* Settings: #settings/<part>. Each part is one entry of PARTS and draws itself into the host it is given. */
import { backup, sizeOf } from '../../desk/backup.js';
import { openGuide } from '../guide.js';
import { A, AGENTS, agentName, api, date, hasWords, isChapter, nameless, openChapter } from '../archive.js';
import { on } from '../bus.js';
import { every, keyLabel, run, whileTyping } from '../commands.js';
import { h } from '../dom.js';
import { chosenFace, family, resolveFace, titleOf, voices } from '../typefaces.js';
import { faceList } from '../face-list.js';
import { HELD, PLACE_KEYS } from '../everywhere.js';
import { dayOf } from '../morning.js';
import { below, choice, markChoice, roam, toast } from '../pieces.js';
import { comingBack, getIt, whoIs } from '../no-agent.js';
import { PLACES, lastText, redraw } from '../router.js';
import { paragraphs } from './notice.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { handLine } from '../whole.js';
import { chooseLight, currentTheme, followsComputer, themeOrder, themes, turn, userSetTheme } from '../themes.js';
import { ownReads, ownWindows, readsAgain } from './agents-own.js';
import { discoveries, mayRead, sent, writing } from './agents-see.js';
import { checkList } from './check-list.js';
import { putBack } from './details.js';

const lines = (...kids) => h('div', { class: 'set-lines' }, kids);
const line = (name, ...what) => h('div', { class: 'set-line' }, h('span', { class: 'set-name' }, name), h('div', { class: 'set-what' }, what));
const word = (label, onclick) => h('button', { type: 'button', class: 'word', onclick }, label);

// ---------- look ----------
/** A theme's own inks and faces, read from its own style sheet, so that nothing is written twice. */
function skin(id, light) {
  const own = {};
  const day = `html[data-theme="${id}"]`, night = `${day}[data-light="night"]`;
  const read = rules => { for (const r of rules) {
    if (!r.selectorText) continue;
    const said = r.selectorText.split(',').map(s => s.trim().replace(/=([\w-]+)\]/g, '="$1"]'));
    if (said.includes(day) || (light !== 'day' && said.includes(night)) || said.includes(`${day}[data-light="${light}"]`)) for (const p of r.style) if (p.startsWith('--')) own[p] = r.style.getPropertyValue(p).trim();
  } };
  for (const s of document.styleSheets) if (s.href && s.href.includes('/themes/' + id + '/')) read(s.cssRules);
  return own;
}
const SKIN = { '--ground': '#fff', '--ground-ink': '#000', '--accent': '#000', '--f-display': 'serif', '--f-text': 'serif', '--title-style': 'normal', '--title-weight': '400' };
// Before you have a book open: the first lines of the Divine Comedy that comes with Alexandria.
const FIRST = { verse: true, words: 'Midway upon the journey of our life\nI found myself within a forest dark,\nFor the straightforward pathway had been lost.\nAh me! how hard a thing it is to say\nWhat was this forest savage, rough, and stern,\nWhich in the very thought renews the fear.' };
/** Words from the book you were reading, so that you judge a theme by it: the first chapter from where you
    are, or from the start, that has a few lines of verse or a long enough paragraph. */
async function sample() {
  const here = lastText('reader'); if (!isChapter(here)) return FIRST;
  await openChapter(here);
  const open = A.get(here), book = A.texts.filter(t => t.workId === open.workId), at = book.indexOf(open);
  for (const { id } of [...book.slice(at), ...book.slice(0, at)].slice(0, 12)) {
    if (!hasWords(id)) await openChapter(id);
    const t = A.get(id);
    const verse = t.blocks.filter(b => b.kind === 'verse');
    if (verse.length > t.blocks.length / 2) { // a block is a stanza, except in a book that keeps each line by itself
      const some = verse.slice(0, 3).map(b => b.text), between = some.some(s => s.includes('\n')) ? '\n\n' : '\n'; let n = 0;
      return { verse: true, words: some.join(between).trim().split('\n').filter(l => (l.trim() ? ++n <= 6 : n < 6)).join('\n').trimEnd() };
    }
    const long = t.blocks.find(b => (b.text || '').length > 200); if (!long) continue;
    let out = ''; for (const s of long.text.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g)) { if (out && (out + s).length > 280) break; out += s; }
    return { words: out.trim() };
  }
  return FIRST;
}
function look(host) {
  let list;
  const row = h('div', { class: 'looks', role: 'radiogroup', 'aria-label': 'Theme' }, themeOrder.map(id => h('button', { type: 'button', class: 'look', role: 'radio', 'data-id': id, 'aria-label': themes[id].name, onclick: () => userSetTheme(id, { quiet: true, show: turn }) },
    h('span', { class: 'look-name', 'aria-hidden': 'true' }, themes[id].name),
    h('span', { class: 'look-in', 'aria-hidden': 'true' }, h('b', null, themes[id].name)))));
  sample().catch(e => { if (e.message !== 'Chapter not found.') console.error(e); return FIRST; }) // the book you read last may have been removed
    .then(({ words, verse }) => row.querySelectorAll('.look-in').forEach(el => el.append(h('span', { class: 'look-words' + (verse ? ' verse' : '') }, words.split('\n').map(l => h('span', { dir: 'auto' }, l.trim()))))));
  const light = choice('Light', [['day', 'Day'], ['night', 'Night'], ['computer', 'As the computer']], '', light => chooseLight(light, turn));
  const opens = choice('Opens at', [['morning', 'The morning page'], ['left', 'Where you stopped']], store.get('opens', 'morning'), id => { store.set('opens', id); markChoice(opens, id); });
  const draw = () => {
    row.querySelectorAll('.look').forEach(b => { const s = skin(b.dataset.id, state.light); for (const k in SKIN) b.style.setProperty(k, s[k] || SKIN[k]); });
    markChoice(row, state.theme); markChoice(light, followsComputer() ? 'computer' : state.light);
    light.querySelectorAll('[data-id=day], [data-id=night]').forEach(b => { b.disabled = !currentTheme().conditions.includes(b.dataset.id); });
  };
  roam(row, id => userSetTheme(id, { quiet: true, show: turn }));
  draw();
  const slot = h('div');
  const choices = Object.entries(voices).map(([voice, label]) => {
    const say = () => {
      const id = chosenFace(store, voice), name = titleOf(id);
      button.textContent = name;
      button.setAttribute('aria-label', label + ' · ' + name);
      button.style.setProperty('--cut', family(id));
      resolveFace(id, say);
    };
    const button = word('', () => {
      list?.destroy();
      row.hidden = true;
      const words = [...row.querySelector('.look-words')?.children || []].map(l => l.textContent).join(' ') || FIRST.words;
      list = faceList({ store, voice, host: slot, words, done() {
        list = null; row.hidden = false; say(); button.focus();
      } });
      host.parentNode.scrollTop = 0;
    });
    button.classList.add('set-face'); say();
    return line(label, button);
  });
  host.append(slot, row, lines(line('Light', light), ...choices, line('Opens at', opens)));
  const stop = on('theme', draw);
  const leave = () => { list?.destroy(); stop(); };
  leave.closeOne = () => { if (!list) return false; list.close(); return true; };
  return leave;
}

// ---------- agents ----------
function agents(host) {
  const list = h('div', { class: 'set-lines' }); host.append(list);
  const wide = (name, draw) => { const at = line(name); at.classList.add('set-wide'); list.append(at); at.stop = draw(at.lastChild); return at; };
  const own = wide('Your archive', ownReads); own.classList.add('own-line'); // the choices stand on the agents' own rows
  const rows = AGENTS.map(id => {
    const said = h('span', { class: 'set-soft' }), at = h('div', { class: 'set-line set-agent', 'data-agent': id }, h('span', { class: 'set-name voice', 'data-agent': id }, agentName(id)), h('div', { class: 'set-what' }, h('div', { class: 'own-row' }, said)));
    list.append(at); return { id, said, at };
  });
  for (const at of [wide('While you write', writing), wide('Discoveries', discoveries)]) at.classList.add('set-asks');
  let away = null;
  const closed = wide('Private', at => mayRead(at, () => readsAgain(own)));
  const went = wide('Sent', sent);
  list.append(line('Changes', word('Open the list', () => run('hand'))));
  api('GET', '/api/agents').then(found => {
    const here = AGENTS.filter(id => found.find(x => x.id === id)?.installed);
    rows.forEach(({ id, said }) => { const a = found.find(x => x.id === id); said.textContent = here.includes(id) ? [(String(a.version || '').match(/\d+(\.\d+)+/) || ['Installed'])[0], [a.keepsCopy && 'It keeps its own copy of what it is asked.', a.warning].filter(Boolean).join(' ')].filter(Boolean).join('. ') : 'Not installed'; if (!here.includes(id)) said.after(getIt(id)); });
    // Nobody is asked about who is not here, and what you allowed before can still be taken back.
    list.dataset.here = here.join(' ') || 'none';
    if (here.length < AGENTS.length) away = comingBack(async () => { const now = await whoIs(); if (now && list.isConnected && AGENTS.some(id => now.includes(id) !== here.includes(id))) redraw(); });
    ownWindows(own, rows);
  }).catch(e => rows.forEach(r => { r.said.textContent = e.message; }));
  return () => { closed.stop(); went.stop(); away?.(); };
}

// ---------- archive ----------
function archive(host) {
  const where = h('span', { class: 'set-path' }), holds = h('span'), desktop = window.alexandriaDesktop;
  const inFolder = desktop?.revealArchive ? [word('Open', () => desktop.revealArchive()), word('Choose another', () => desktop.switchArchive())] : [];
  const words = choice('Words you look up', [['yes', 'Keep'], ['no', 'Do not keep']], store.get('words.keep', true) ? 'yes' : 'no', id => { store.set('words.keep', id === 'yes'); markChoice(words, id); });
  const time = h('span');
  api('GET', '/api/reading/keep').then(({ keep }) => {
    const row = choice('Reading time', [['yes', 'Keep'], ['no', 'Do not keep']], keep ? 'yes' : 'no', async id => {
      try { await api('PUT', '/api/reading/keep', { keep: id === 'yes' }); markChoice(row, id); }
      catch (e) { toast(e.message); }
    });
    time.replaceChildren(row);
  }).catch(e => { time.textContent = e.message; });
  host.append(lines(line('Folder', where, ...inFolder), line('Holds', holds), line('Words you look up', words), line('Reading time', time), line('Earlier days', h('a', { class: 'word', href: '#days' }, 'Go back')), line('Obsidian', h('a', { class: 'word', href: '#human-memory/movein' }, 'Move in'))));
  const stop = checkList(host);
  const n = (count, one, many = one + 's') => count ? count.toLocaleString() + ' ' + (count === 1 ? one : many) : null;
  const count = () => api('GET', '/api/health').then(x => {
    where.textContent = x.archive;
    holds.textContent = [n(x.counts.works, 'book'), n(x.counts.manuscripts, 'manuscript'), n(x.counts.annotations, 'mark'), n(x.counts.memory, 'note'), n(x.counts.summons, 'answer')].filter(Boolean).join(', ') || 'Nothing yet';
  }).catch(e => { where.textContent = e.message; });
  count();
  // What you removed can be put back.
  const removed = h('div', { class: 'set-removed' }), kept = line('Removed', removed); kept.hidden = true; host.lastChild.append(kept);
  api('GET', '/api/trash').then(({ items }) => {
    kept.hidden = !items.length;
    removed.append(...items.map(x => { const at = h('div', null, h('span', null, x.title, h('span', { class: 'set-soft' }, [nameless(x).author, date(dayOf(x.trashedAt))].filter(Boolean).map(s => '  ' + s))),
      h('button', { type: 'button', class: 'word', onclick: async e => { e.target.disabled = true; if (await putBack(x.id)) { const by = at.nextElementSibling || at.previousElementSibling; at.remove(); if (document.activeElement === document.body) (by?.querySelector('button') || document.querySelector('.set-nav .on')).focus({ preventScroll: true }); count(); kept.hidden = !removed.children.length; toast(`“${x.title}” is back in your Library.`); } else e.target.disabled = false; } }, 'Put back')); return at; }));
  }).catch(() => {});
  return stop;
}

// ---------- keys ----------
function acceleratorFromEvent(e) {
  if (e.getModifierState && e.getModifierState('AltGraph')) return null;
  const k = e.key;
  if (!k || k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') return null;
  const mods = [];
  if (e.metaKey || e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) return null;

  let keyPart = null;
  const code = e.code || '';
  if (/^Key([A-Z])$/.test(code)) keyPart = code.slice(3);
  else if (/^Digit([0-9])$/.test(code)) keyPart = code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(k)) keyPart = k.toUpperCase();
  else if (k === ' ') keyPart = 'Space';
  else if (k === 'ArrowUp') keyPart = 'Up';
  else if (k === 'ArrowDown') keyPart = 'Down';
  else if (k === 'ArrowLeft') keyPart = 'Left';
  else if (k === 'ArrowRight') keyPart = 'Right';
  else if (/^[a-zA-Z0-9,.;/'[\]\\`=-]$/.test(k)) keyPart = k.length === 1 ? k.toUpperCase() : k;
  if (!keyPart) return null;
  return [...mods, keyPart].join('+');
}

function keys(host) {
  const desktop = window.alexandriaDesktop;
  let stopCapture = null;
  if (desktop && typeof desktop.getQuickNoteShortcut === 'function') {
    let listening = false;
    let current = { enabled: false, label: 'Off', taken: false, error: null };
    const setSuspended = (on) => {
      if (typeof desktop.suspendQuickNoteShortcut === 'function') {
        desktop.suspendQuickNoteShortcut(on).catch(() => {});
      }
    };
    const valueBtn = word('…', () => {
      if (listening) return;
      listening = true;
      setSuspended(true);
      valueBtn.textContent = 'Press keys…';
      valueBtn.setAttribute('aria-pressed', 'true');
      note.textContent = '';
    });
    const note = h('span', { class: 'set-soft', role: 'status', 'aria-live': 'polite' });

    const renderState = (st, { resume = false } = {}) => {
      const wasListening = listening;
      current = st || current;
      listening = false;
      if (resume && wasListening) setSuspended(false);
      valueBtn.setAttribute('aria-pressed', 'false');
      valueBtn.textContent = current.enabled && current.label ? current.label : 'Off';
      note.textContent = current.taken ? (current.error || 'Taken by another program.') : '';
    };

    const onKeyDown = async (e) => {
      if (!listening) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        renderState(current, { resume: true });
        return;
      }
      if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const res = await desktop.setQuickNoteShortcut({ enabled: false, accelerator: '' });
        renderState(res);
        return;
      }
      const acc = acceleratorFromEvent(e);
      if (!acc) return;
      const res = await desktop.setQuickNoteShortcut({ enabled: true, accelerator: acc });
      renderState(res);
    };

    const onBlur = () => {
      if (listening) renderState(current, { resume: true });
    };

    window.addEventListener('keydown', onKeyDown, true);
    valueBtn.addEventListener('blur', onBlur);
    stopCapture = () => {
      if (listening) setSuspended(false);
      window.removeEventListener('keydown', onKeyDown, true);
      valueBtn.removeEventListener('blur', onBlur);
    };

    desktop
      .getQuickNoteShortcut()
      .then((st) => {
        current = st || current;
        if (!listening) renderState(current);
      })
      .catch(() => {});
    host.append(lines(line('Note from anywhere', valueBtn, note)));
  }

  const group = (name, rows) => h('section', null, h('h2', null, name), h('dl', null, rows.map(([key, what]) => h('div', null, h('dt', null, what), h('dd', { class: /^.$/u.test(keyLabel(key)) && !/[^\x20-\x7e]/.test(keyLabel(key)) ? 'one' : null }, keyLabel(key).split(/ {2,}/).flatMap((k, i) => [i ? h('span', { class: 'sr-only' }, ' ') : null, h('i', null, k)]))))));
  const typing = whileTyping();
  const said = g => every().filter(c => c.group === g && c.keys).map(c => [c.keys.join('   '), c.name]);
  host.append(h('div', { class: 'set-sheet' }, group('Go', said('Go')),
    group('Everywhere', [...said('Everywhere'), ['Hold ' + HELD.key, HELD.name], ['Esc', 'Close'], [typing[0], h('span', null, typing[1], h('span', { class: 'sr-only' }, ', or read with a screen reader'))]]),
    [...PLACES, { id: 'errands', name: 'Errands' }, { id: 'proposed', name: 'Proposed notes' }, { id: 'two', name: 'Agents together' }].filter(p => PLACE_KEYS[p.id]).map(p => group(p.name, PLACE_KEYS[p.id]))));
  return stopCapture;
}

// ---------- about ----------
/** Every part the app ships that somebody else made, run in as on the last page of a book, a typeface in itself. Each opens to its notice, one at a time, and Esc closes it. */
function builtWith() {
  const faces = new Set([...document.fonts].map(f => f.family.replace(/["']/g, '')));
  const list = h('section', { class: 'set-built', 'aria-labelledby': 'built-with' }, h('h2', { id: 'built-with' }, 'Built with'));
  fetch('/ui/THIRD-PARTY-LICENSES.json').then(res => (res.ok ? res.json() : Promise.reject(new Error(String(res.status))))).then(({ parts, terms }) => {
    for (const part of parts) {
      const name = h('summary', faces.has(part.name) ? { class: 'face', style: { fontFamily: `"${part.name}", var(--f-text)` } } : null, [part.name, part.version].filter(Boolean).join(' '), h('span', { class: 'set-by' }, `, ${part.licence}`)), row = h('details', { name: 'built-with' }, name);
      row.addEventListener('toggle', () => {
        if (!row.open) return;
        name.scrollIntoView({ block: 'nearest' }); // a long one that closed above it takes it along
        if (row.childElementCount > 1) return;
        // A list the app wrote itself (`asIs`) keeps its lines; licence texts are set as prose.
        const own = part.asIs ? part.notice.split('\n\n') : paragraphs(part.notice);
        const shared = part.terms ? paragraphs(terms[part.terms]) : [];
        row.append(h('div', { class: 'set-notice' }, [...own, ...shared].map(p => h('p', null, p))));
      });
      list.append(row, ' ');
    }
  }).catch(() => list.remove()); // only a built app has the list
  return list;
}

/** Closes the notice you read, wherever the keyboard is meanwhile, and goes back to its name. False when none is open. */
function closeNotice(host) {
  const row = host.querySelector('.set-built details[open]'); if (!row) return false;
  row.open = false; row.firstChild.focus(); row.firstChild.scrollIntoView({ block: 'nearest' }); return true;
}

/** New versions. The row shows what the window knows, so a download goes on when you leave and is here when you come back. */
function newVersions(desktop) {
  const said = h('span', { class: 'set-soft', role: 'status' });
  let now = { phase: 'checking' };
  const go = word('', async () => {
    if (now.phase === 'checking' || now.phase === 'downloading') return;
    if (now.phase === 'available' && !now.canTake) return void window.open(now.releaseUrl, '_blank', 'noopener');
    show(await { idle: desktop.checkForUpdates, available: desktop.downloadUpdate, ready: desktop.openDownloadedUpdate }[now.phase]());
  });
  const enough = word('Stop', async () => { go.focus(); show(await desktop.stopUpdate()); });
  function show(next) {
    if (!next) return;
    const { phase, version, percent, size, canTake, isPortable, message } = now = next, coming = phase === 'downloading';
    go.textContent = { idle: 'Check for a new version', checking: 'Checking…', available: canTake ? `Update to ${version}` : `See ${version} on GitHub`, downloading: `Downloading ${version}…`, ready: isPortable ? 'Show in folder' : 'Open installer' }[phase];
    go.setAttribute('aria-disabled', String(coming || phase === 'checking')); // not `disabled`, which would take the focus away
    said.setAttribute('aria-live', coming ? 'off' : 'polite');
    said.textContent = message || (coming && percent !== null ? `${percent}%` : phase === 'available' && canTake && size ? sizeOf(size) : phase === 'ready' ? version : '');
    if (phase === 'ready' && !message) said.append(h('span', { class: 'sr-only' }, ' downloaded')); // the button that changed is not read out
    if (coming && !enough.isConnected) said.after(enough); // once: put there again it would lose the keyboard, and a press half done
    else if (!coming) {
      if (enough === document.activeElement) go.focus();
      enough.remove();
    }
  }
  const stop = desktop.onUpdateState(show); desktop.getUpdateState().then((s) => show(s && s.phase === 'idle' ? { ...s, message: '' } : s)); // "Up to date" was true when you asked
  return { row: line('Updates', go, said), stop };
}

function about(host) {
  const desktop = window.alexandriaDesktop, news = desktop?.getUpdateState ? newVersions(desktop) : null, version = A.meta && A.meta.version;
  const guide = line('The guide', word('Read', () => openGuide()));
  api('GET', '/api/starters').then(got => { if (got.guide.newer) guide.lastElementChild.append(word('Add the new one', () => openGuide({ beside: true }))); }).catch(() => {});
  host.append(h('p', { class: 'set-title' }, 'Alexandria'), lines(guide, line('The Pharos', h('a', { class: 'word', href: '#pharos?from=settings' }, 'Open')), version ? line('Version', version) : null, news && news.row, desktop?.revealLogs ? line('Logs', word('Open', () => desktop.revealLogs())) : null), builtWith());
  return news && news.stop;
}

let inNav = false; // the focus was in the list of parts, and stays there
const PARTS = [['look', 'Look', look], ['agents', 'Agents', agents], ['archive', 'Archive', archive], ['backup', 'Backup', host => backup(host, { api, again: () => location.reload() })], ['keys', 'Keys', keys], ['about', 'About', about]];

export function mount(main, route, ctx) {
  const to = p => { inNav = nav.contains(document.activeElement); ctx.go('#settings/' + p, { replace: true }); };
  const [id, , draw] = PARTS.find(p => p[0] === route.arg) || PARTS[0];
  const host = h('div', { class: 'set-part set-' + id });
  const nav = h('nav', { class: 'set-nav', 'aria-label': 'Settings' }, PARTS.map(([p, name]) => h('a', { href: '#settings/' + p, class: p === id ? 'on' : null, 'aria-current': p === id ? 'true' : null,
    onclick: e => { e.preventDefault(); to(p); } }, name)));
  main.append(h('div', { class: 'page settings even' }, h('h1', { class: 'sr-only' }, 'Settings'), nav, h('div', { class: 'scroller' }, host)));
  const under = () => handLine(nav.querySelector('.on'), id), unlined = on('theme', under); under();
  const stop = draw(host);
  if (['archive', 'backup', 'about'].includes(id)) below(host, id);
  if (inNav) { inNav = false; nav.querySelector('.on').focus(); }
  const step = by => to(PARTS[(PARTS.findIndex(p => p[0] === id) + by + PARTS.length) % PARTS.length][0]);
  nav.addEventListener('keydown', e => { const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (by) { e.preventDefault(); step(by); } });
  ctx.onKey([']'], () => step(1));
  ctx.onKey(['['], () => step(-1));
  return { destroy: () => { unlined(); if (stop) stop(); }, focus: () => nav.querySelector('.on'), closeOne: () => stop?.closeOne?.() || closeNotice(host) };
}
