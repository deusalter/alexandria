/* Settings: #settings/<part>. Each part is one entry of PARTS and draws itself into the host it is given. */
import { backup } from '../../desk/backup.js';
import { A, AGENTS, agentName, api, date, hasWords, isChapter, nameless, openChapter } from '../archive.js';
import { on } from '../bus.js';
import { every, keyLabel, run, whileTyping } from '../commands.js';
import { h } from '../dom.js';
import { HELD, PLACE_KEYS } from '../everywhere.js';
import { choice, markChoice, roam, toast } from '../pieces.js';
import { PLACES, lastText } from '../router.js';
import { paragraphs } from './notice.js';
import { state } from '../state.js';
import { store } from '../store.js';
import { chooseLight, currentTheme, followsComputer, themeOrder, themes, userSetTheme } from '../themes.js';
import { command, mayRead, sent, writing } from './agents-see.js';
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
/** Words from the book you were reading, so that you judge a theme by it: the first chapter from where you
    are, or from the start, that has a few lines of verse or a long enough paragraph. */
async function sample() {
  const here = lastText('reader'); if (!isChapter(here)) return '';
  await openChapter(here);
  const open = A.get(here), book = A.texts.filter(t => t.workId === open.workId), at = book.indexOf(open);
  for (const { id } of [...book.slice(at), ...book.slice(0, at)].slice(0, 12)) {
    if (!hasWords(id)) await openChapter(id);
    const t = A.get(id);
    const verse = t.blocks.filter(b => b.kind === 'verse');
    if (verse.length > t.blocks.length / 2) return verse.slice(0, 3).map(b => b.text).join('\n').split('\n').slice(0, 6).join('\n');
    const long = t.blocks.find(b => (b.text || '').length > 200); if (!long) continue;
    let out = ''; for (const s of long.text.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g)) { if (out && (out + s).length > 280) break; out += s; }
    return out.trim();
  }
  return '';
}
function look(host) {
  const row = h('div', { class: 'looks', role: 'radiogroup', 'aria-label': 'Theme' }, themeOrder.map(id => h('button', { type: 'button', class: 'look', role: 'radio', 'data-id': id, 'aria-label': themes[id].name, onclick: () => userSetTheme(id, { quiet: true }) },
    h('span', { class: 'look-name', 'aria-hidden': 'true' }, themes[id].name),
    h('span', { class: 'look-in', 'aria-hidden': 'true' }, h('b', null, themes[id].name)))));
  sample().then(words => { if (words) row.querySelectorAll('.look-in').forEach(el => el.append(h('span', { class: 'look-words' }, words))); }).catch(e => console.error(e));
  const light = choice('Light', [['day', 'Day'], ['night', 'Night'], ['computer', 'As the computer']], '', chooseLight);
  const opens = choice('Opens at', [['morning', 'The morning page'], ['left', 'Where you stopped']], store.get('opens', 'morning'), id => { store.set('opens', id); markChoice(opens, id); });
  const draw = () => {
    row.querySelectorAll('.look').forEach(b => { const s = skin(b.dataset.id, state.light); for (const k in SKIN) b.style.setProperty(k, s[k] || SKIN[k]); });
    markChoice(row, state.theme); markChoice(light, followsComputer() ? 'computer' : state.light);
    light.querySelectorAll('[data-id=day], [data-id=night]').forEach(b => { b.disabled = !currentTheme().conditions.includes(b.dataset.id); });
  };
  roam(row, id => userSetTheme(id, { quiet: true }));
  draw();
  host.append(row, lines(line('Light', light), line('Opens at', opens)));
  return on('theme', draw);
}

// ---------- agents ----------
function agents(host) {
  const list = h('div', { class: 'set-lines' }); host.append(list);
  const rows = AGENTS.map(id => {
    const said = h('span', { class: 'set-soft' }), what = h('div', { class: 'set-what' }, said);
    list.append(h('div', { class: 'set-line set-agent' }, h('span', { class: 'set-name voice', 'data-agent': id }, agentName(id)), what));
    return { id, said, what };
  });
  const wide = (name, draw) => { const at = line(name); at.classList.add('set-wide'); list.append(at); draw(at.lastChild); };
  wide('While you write', writing);
  wide('Private', mayRead);
  wide('Sent', sent);
  list.append(line('Changes', word('Open the list', () => run('hand'))));
  Promise.all([api('GET', '/api/agents'), api('GET', '/api/mcp/commands').catch(() => ({}))]).then(([found, commands]) => rows.forEach(({ id, said, what }) => {
    const a = found.find(x => x.id === id);
    if (a && a.installed && commands[id]) what.append(command(commands[id].command));
    said.textContent = a && a.installed ? (String(a.version || '').match(/\d+(\.\d+)+/) || ['Installed'])[0] : 'Not installed';
  })).catch(e => rows.forEach(r => { r.said.textContent = e.message; }));
}

// ---------- archive ----------
function archive(host) {
  const where = h('span', { class: 'set-path' }), holds = h('span');
  host.append(lines(line('Folder', where), line('Holds', holds), line('Earlier days', h('a', { class: 'word', href: '#days' }, 'Go back')), line('Obsidian', h('a', { class: 'word', href: '#human-memory/movein' }, 'Move in'))));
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
    removed.append(...items.map(x => { const at = h('div', null, h('span', null, x.title, h('span', { class: 'set-soft' }, [nameless(x).author, date(x.trashedAt)].filter(Boolean).map(s => '  ' + s))),
      h('button', { type: 'button', class: 'word', onclick: async e => { e.target.disabled = true; if (await putBack(x.id)) { at.remove(); count(); kept.hidden = !removed.children.length; toast(`“${x.title}” is back in your Library.`); } else e.target.disabled = false; } }, 'Put back')); return at; }));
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

  const group = (name, rows) => h('section', null, h('h2', null, name), h('dl', null, rows.map(([key, what]) => h('div', null, h('dt', null, what), h('dd', null, keyLabel(key))))));
  const said = g => every().filter(c => c.group === g && c.keys).map(c => [c.keys.join('   '), c.name]);
  host.append(h('div', { class: 'set-sheet' }, group('Go', said('Go')),
    group('Everywhere', [...said('Everywhere'), ['Hold ' + HELD.key, HELD.name], ['Esc', 'Close'], whileTyping()]),
    PLACES.filter(p => PLACE_KEYS[p.id]).map(p => group(p.name, PLACE_KEYS[p.id]))));
  return stopCapture;
}

// ---------- about ----------
/** Every part the app ships that somebody else made, a line each, opening to its notice. */
function builtWith() {
  const list = h('section', { class: 'set-built', 'aria-labelledby': 'built-with' }, h('h2', { id: 'built-with' }, 'Built with'));
  fetch('/ui/THIRD-PARTY-LICENSES.json').then(res => (res.ok ? res.json() : Promise.reject(new Error(String(res.status))))).then(({ parts, terms }) => {
    for (const part of parts) {
      const row = h('details', null, h('summary', null, `${[part.name, part.version].filter(Boolean).join(' ')}, ${part.licence}`));
      row.addEventListener('toggle', () => {
        if (!row.open || row.childElementCount > 1) return;
        // A list the app wrote itself (`asIs`) keeps its lines; licence texts are set as prose.
        const own = part.asIs ? part.notice.split('\n\n') : paragraphs(part.notice);
        const shared = part.terms ? paragraphs(terms[part.terms]) : [];
        row.append(h('div', { class: 'set-notice' }, [...own, ...shared].map(p => h('p', null, p))));
      });
      list.append(row);
    }
  }).catch(() => list.append(h('p', { class: 'set-soft' }, 'Written when the app is built: npm run licences')));
  return list;
}

function about(host) {
  const desktop = window.alexandriaDesktop;
  const rows = A.meta && A.meta.version ? [line('Version', A.meta.version)] : [];
  let stopProgress = null;

  if (desktop && typeof desktop.checkForUpdates === 'function') {
    const status = h('span', { class: 'set-soft', role: 'status', 'aria-live': 'polite' });
    let phase = 'idle'; // idle | checking | available | downloading | verified
    let available = null;

    const btn = word('Check for a new version', async () => {
      if (phase === 'checking' || phase === 'downloading') return;
      if (phase === 'verified' && typeof desktop.openDownloadedUpdate === 'function') {
        const res = await desktop.openDownloadedUpdate();
        if (!res || !res.ok) status.textContent = (res && res.error) || 'Could not open the installer.';
        return;
      }
      if (phase === 'available' && available && available.hasInstaller && available.hasChecksum && typeof desktop.downloadUpdate === 'function') {
        phase = 'downloading';
        btn.disabled = true;
        btn.textContent = 'Downloading…';
        status.textContent = 'Checking release checksum…';
        const dl = await desktop.downloadUpdate();
        btn.disabled = false;
        if (!dl || !dl.ok) {
          phase = 'available';
          btn.textContent = `Take ${available.latestVersion}`;
          status.textContent = (dl && dl.error) || 'Download failed.';
          return;
        }
        phase = 'verified';
        btn.textContent = dl.isPortable ? 'Show in folder' : 'Open installer';
        status.textContent = `Verified (SHA-256 ${String(dl.sha256 || '').slice(0, 12)}…)`;
        if (typeof desktop.openDownloadedUpdate === 'function') {
          const opened = await desktop.openDownloadedUpdate();
          if (opened && !opened.ok && opened.error) status.textContent = opened.error;
        }
        return;
      }
      if (phase === 'available' && available && available.releaseUrl) {
        window.open(available.releaseUrl, '_blank', 'noopener');
        return;
      }

      phase = 'checking';
      btn.disabled = true;
      btn.textContent = 'Checking…';
      status.textContent = '';
      try {
        const res = await desktop.checkForUpdates();
        btn.disabled = false;
        if (res && res.status === 'available') {
          available = res;
          phase = 'available';
          const canTake = Boolean(res.hasInstaller && res.hasChecksum);
          btn.textContent = canTake ? `Take ${res.latestVersion}` : `Open ${res.latestVersion} release`;
          status.textContent = canTake
            ? `Version ${res.latestVersion} is ready to download and verify.`
            : `Version ${res.latestVersion} is available on GitHub.`;
        } else if (res && res.status === 'up-to-date') {
          phase = 'idle';
          btn.textContent = 'Check for a new version';
          status.textContent = res.noReleaseYet ? res.message : 'Up to date.';
        } else {
          phase = 'idle';
          btn.textContent = 'Check for a new version';
          status.textContent = (res && res.message) || 'Could not check for updates.';
        }
      } catch {
        btn.disabled = false;
        phase = 'idle';
        btn.textContent = 'Check for a new version';
        status.textContent = 'Could not check for updates.';
      }
    });

    if (typeof desktop.onUpdateProgress === 'function') {
      stopProgress = desktop.onUpdateProgress((p) => {
        if (phase !== 'downloading') return;
        if (p.phase === 'verifying') {
          status.textContent = 'Verifying SHA-256 checksum…';
        } else if (p.phase === 'downloading') {
          status.textContent = typeof p.percent === 'number' ? `Downloading… ${p.percent}%` : 'Downloading…';
        }
      });
    }

    rows.push(line('Updates', btn, status));
  }

  host.append(h('p', { class: 'set-title' }, 'Alexandria'), lines(...rows), builtWith());
  return stopProgress;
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
  const stop = draw(host);
  if (inNav) { inNav = false; nav.querySelector('.on').focus(); }
  const step = by => to(PARTS[(PARTS.findIndex(p => p[0] === id) + by + PARTS.length) % PARTS.length][0]);
  nav.addEventListener('keydown', e => { const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (by) { e.preventDefault(); step(by); } });
  ctx.onKey([']'], () => step(1));
  ctx.onKey(['['], () => step(-1));
  return { destroy: () => { if (stop) stop(); }, focus: () => nav.querySelector('.on') };
}
