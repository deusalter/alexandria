// Backup, a part of Settings: when the archive was last backed up, where to, and what is kept there.
// Any of them can be restored. What you have now is backed up first, so it stands at the top of the same list and can be restored too.
import { on } from '../js/bus.js';
import { h } from '../js/dom.js';

const day = (d, now) => { const at = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()), ago = Math.round((at(now) - at(d)) / 864e5); return ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `on ${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}`; };
const time = (d) => d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const seconds = (d) => time(d) + ':' + String(d.getSeconds()).padStart(2, '0');
const at = (iso, now = new Date()) => { const d = new Date(iso); return `${day(d, now)}, ${time(d)}`; };
/** "Today, 14:20" */
export const saidOf = (iso, now) => { const s = at(iso, now).replace(/^on /, ''); return s[0].toUpperCase() + s.slice(1); };
const holds = (c) => {
  const vals = { ...c, notes: (c.memories ?? c.memory ?? 0) + (c.notes || 0) };
  return [['works', 'book'], ['manuscripts', 'manuscript'], ['annotations', 'mark'], ['notes', 'note']]
    .map(([k, one]) => vals[k] ? `${vals[k].toLocaleString('en')} ${one}${vals[k] === 1 ? '' : 's'}` : '')
    .filter(Boolean).join(', ') || (c.files ? `${c.files.toLocaleString('en')} file${c.files === 1 ? '' : 's'}` : '');
};
export const sizeOf = (n) => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : n < 1e9 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB' : (n / 1e9).toFixed(1) + ' GB';

let brought = null; // said once, after the page has been read again
try { brought = JSON.parse(sessionStorage.getItem('backup.brought')); sessionStorage.removeItem('backup.brought'); } catch { /* not said */ }

// You came from the welcome to bring one back: the page asks for the folder at once.
let wanted = false;
export const toBringBack = () => { wanted = true; };

// o: { api(method, url, body), again() reads the whole app again, summary: link to the full list from Archive }
export function backup(host, o) {
  let set = null, broken = false, open = '', list = [], here = '', empty = false, busy = false, dead = false, turned = 0, making = 0; // making: Daily was turned on, and today's backup is on its way
  const chooser = window.alexandriaDesktop?.chooseFolder;
  const when = h('span', { class: 'back-when', role: 'status' }), say = h('p', { class: 'back-say', role: 'alert' }), go = h('button', { type: 'button', class: 'primary', hidden: true, onclick: () => broken ? mend() : run(asked) }, 'Back up now');
  const now = async () => { const made = await o.api('POST', '/api/backup', { save: true, timestamped: true }); set.lastBackupAt = new Date().toISOString(); return made; };
  // Choosing an empty folder makes a backup at once. Asked for again within moments, with nothing changed and that backup still there, it is not made twice.
  let just = null;
  const offChanged = on('archive:changed', (e) => { if (!e?.changes?.length || e.changes.some((c) => c.kind !== 'backup')) just = null; });
  const asked = async () => {
    if (just && Date.now() - just.at < 60000 && set.folder === just.folder) {
      await read();
      if (!gone && list.some((b) => b.filename === just.file && b.own !== false && b.whole !== false)) {
        say.textContent = 'Already backed up.';
        return;
      }
      just = null;
    }
    await now();
  };
  const pathInner = h('bdi', { dir: 'ltr' }), path = h('span', { class: 'set-path set-path-trim' }, pathInner), pick = h('button', { type: 'button', class: 'word', onclick: ask });
  const typed = h('input', { type: 'text', class: 'back-path', 'aria-label': 'Backup folder', placeholder: 'Folder', autocomplete: 'off', spellcheck: 'false' });
  const form = h('form', { class: 'back-form', hidden: true, onsubmit: (e) => { e.preventDefault(); const to = typed.value.trim(); if (/^([a-z]:[\\/]|\/)/i.test(to)) use(to); else if (to) say.textContent = 'Write the whole path of the folder.'; }, onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); } } }, typed, h('button', { type: 'submit', class: 'word' }, 'Use'));
  const days = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Daily' }, [[true, 'On'], [false, 'Off']].map(([v, name]) => h('button', { type: 'button', role: 'radio', 'data-on': String(v), onclick: () => daily(v) }, name)));
  days.addEventListener('keydown', (e) => { if (!/^Arrow/.test(e.key)) return; e.preventDefault(); daily(!set.enabled); days.querySelector('[tabindex="0"]').focus(); });
  const line = (name, ...what) => h('div', { class: 'set-line' }, h('span', { class: 'set-name' }, name), h('div', { class: 'set-what' }, what)), kept = h('ol', { class: 'back-list', 'aria-label': 'Backups' }), place = line('Folder', path, pick, form), every = line('Daily', days), restore = line('Restore', kept); place.classList.add('set-path-line'); restore.classList.add('back-restore');
  const see = h('a', { class: 'word', href: '#settings/backup', hidden: true }, 'See backups');
  const root = h('div', { class: 'back set-lines', hidden: true }, line('Last backup', h('div', { class: 'back-do' }, when, go, see)), say, place, every, restore); host.append(root);

  const fromOf = (b) => {
    const base = [b.library, b.computer].filter(Boolean).join(' · ');
    if (b.needsNewerApp) return base ? `${base} · Needs a newer Alexandria` : 'Needs a newer Alexandria';
    return base;
  };
  const shut = () => { form.hidden = true; place.hidden = path.hidden = !set.folder; pick.hidden = false; pick.focus(); };
  async function ask() { if (busy) return; if (chooser) { const to = await chooser(set?.folder || ''); if (to && !dead) use(to); return; } typed.value = set?.folder || ''; place.hidden = form.hidden = false; path.hidden = pick.hidden = true; typed.focus(); typed.select(); }
  // The first folder chosen turns Daily on, shows what is already there, and only writes a first backup when the folder is empty and this library is not.
  const use = (folder) => run(async () => { just = null; const first = !set.folder, before = Date.now(); set = (await o.api('PUT', '/api/backup/settings', { folder, ...(first ? { enabled: true } : {}) })).settings; if (!form.hidden) shut(); await read(); if (!list.length && !empty) await now(); if (first) { await read(); const made = !gone && list.find((b) => b.own !== false && b.whole !== false && +new Date(b.mtime) > before - 2000); if (made) just = { at: Date.now(), folder: set.folder, file: made.filename }; } });
  async function daily(enabled) {
    if (busy || enabled === set.enabled) return; const mine = ++turned, was = set.enabled; set.enabled = enabled; if (enabled || !gone) say.textContent = ''; if (enabled) making++; draw(); const slow = enabled && setTimeout(() => { if (mine === turned) when.textContent = 'Backing up'; }, 700);
    try { const got = await o.api('PUT', '/api/backup/settings', { enabled, runNow: enabled }); if (mine === turned) set = got.settings; if (enabled) { await read(); if (mine === turned) why(got.failed); } } catch (e) { if (mine === turned) { set.enabled = was; tell(e, enabled ? undefined : 'turned off'); } }
    clearTimeout(slow); if (enabled) making--; if (!dead) draw();
  }
  const tell = (e, what = 'backed up') => { say.textContent = `It could not be ${what}. ${e.message}`; };
  const why = (failed) => { if (failed && !say.textContent) tell({ message: failed.error }); };   // the daily one, which nobody was there to see
  // Everything as it was: what there is now is backed up first (unless the library is empty), and nothing is touched if that fails.
  const bring = (b) => run(async () => { const before = empty ? null : (await now()).filename; try { await o.api('POST', '/api/backup/restore', { path: b.path }); } catch (e) { e.what = 'restored'; throw e; } leave(`Everything is as it was ${at(b.createdAt || b.mtime)}.`, before); }, 'Restoring');
  const mend = () => run(async () => { try { await o.api('POST', '/api/backup/recover'); } catch (e) { e.what = 'put back'; throw e; } leave('Everything is as it was before.'); }, 'Putting it back');
  function leave(words, before) { try { sessionStorage.setItem('backup.brought', JSON.stringify({ words, before })); } catch { /* not said */ } o.again(); }
  async function run(what, words = 'Backing up') {
    if (busy || making) return; busy = true; say.textContent = ''; go.disabled = true; root.classList.add('busy'); const slow = setTimeout(() => { when.textContent = words; }, 700);
    try { await what(); await read(); } catch (e) { if (!dead) { tell(e, e.what); await read().catch(() => {}); } } finally { clearTimeout(slow); busy = false; go.disabled = false; root.classList.remove('busy'); if (!dead) draw(); }
  }
  // What stood in another folder is not in this one. Whether there is anything is not known until it could be read.
  const AWAY = 'The folder is not there.'; let unread = false, gone = false;
  async function read() { list = []; gone = false; unread = !!set.folder; if (set.folder) { const got = await o.api('GET', '/api/backup/list'); list = got.backups; gone = !!got.missing; empty = !!got.empty; if (gone) say.textContent ||= AWAY; else if (say.textContent === AWAY) say.textContent = ''; } unread = false; if (!list.some((b) => b.path === open)) open = ''; }
  function draw() {
    const ownFirst = list.find((b) => b.own !== false && b.whole !== false && !b.needsNewerApp);
    const ownNewer = !ownFirst && list.find((b) => b.own !== false && b.needsNewerApp);
    root.hidden = false; when.textContent = broken ? 'A restore was cut short' : ownFirst ? saidOf(ownFirst.mtime) : ownNewer ? saidOf(ownNewer.createdAt || ownNewer.mtime) : gone && set.lastBackupAt ? saidOf(set.lastBackupAt) : unread || gone ? 'Not known' : list.length ? 'None from this computer' : 'Never'; go.textContent = broken ? 'Put it back' : 'Back up now'; pathInner.textContent = set.folder || ''; path.title = set.folder || ''; path.hidden = !form.hidden || !set.folder; pick.textContent = set.folder ? 'Change' : 'Choose a folder'; pick.disabled = broken || !!making; go.disabled = busy || !!making; go.hidden = !broken && !set.folder; every.hidden = !set.folder; restore.hidden = o.summary || !list.length;
    // Before the first backup, the choice belongs beside ?Never?.
    place.hidden = !set.folder && form.hidden && !broken;
    if (place.hidden && pick.parentNode !== when.parentNode) when.after(pick);
    if (set.folder && pick.parentNode !== path.parentNode) path.after(pick);
    see.hidden = !o.summary || !list.length;
    days.querySelectorAll('button').forEach((b) => { const is = b.dataset.on === String(set.enabled); b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; });
    if (o.summary) return;
    const most = Math.max(1, ...list.map((b) => b.size));
    // Two of one minute are told apart by their seconds.
    const minute = (b) => Math.floor(+new Date(b.createdAt || b.mtime) / 60000), twice = new Set(list.map(minute).filter((m, i, all) => all.indexOf(m) !== i));
    const said = new Map(); // and two of one second by their number
    kept.replaceChildren(...list.map((b) => {
      const d = new Date(b.createdAt || b.mtime), name = `${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear()}`, is = open === b.path, from = fromOf(b);
      let clock = (twice.has(minute(b)) ? seconds : time)(d);
      const nth = (said.get(+new Date(Math.floor(+d / 1000) * 1000)) || 0) + 1; said.set(+new Date(Math.floor(+d / 1000) * 1000), nth); if (nth > 1) clock += ' · ' + nth;
      const row = h('button', { type: 'button', class: 'back-row', 'aria-expanded': String(is), 'aria-label': `${name}, ${clock}${from ? ', ' + from : ''}, ${sizeOf(b.size)}`, title: b.filename, onclick: () => turn(b) }, h('span', { class: 'back-day' }, name), h('span', { class: 'back-time' }, clock), h('span', { class: 'back-from' }, from), h('i', { class: 'back-long', style: { '--long': b.size / most } }), h('span', { class: 'back-size' }, sizeOf(b.size)));
      return h('li', { class: is ? 'on' : '' }, row, is ? inside(b) : null);
    }));
    const rows = [...kept.querySelectorAll('.back-row')]; rows.forEach((r, i) => { r.tabIndex = (open ? r.getAttribute('aria-expanded') === 'true' : !i) ? 0 : -1; });
  }
  // A backup opened: what it holds, and the way back to it.
  function inside(b) {
    if (b.needsNewerApp) {
      const what = h('span', { class: 'back-holds' }, 'This backup was made by a newer version of Alexandria. Update Alexandria before restoring it.');
      const bringer = h('button', { type: 'button', class: 'word', disabled: true }, 'Restore');
      return h('div', { class: 'back-open' }, what, h('div', { class: 'back-acts' }, bringer, h('button', { type: 'button', class: 'word', onclick: () => turn(b) }, 'Close')));
    }
    const what = h('span', { class: 'back-holds' }, b.holds || ''), bringer = h('button', { type: 'button', class: 'word', disabled: broken || busy || !!making || !b.sound, onclick: () => bring(b) }, 'Restore');
    if (!b.holds) o.api('GET', '/api/backup/inspect?file=' + encodeURIComponent(b.filename)).then((x) => { b.holds = holds(x.counts) || 'Nothing in it'; b.sound = true; what.textContent = b.holds; bringer.disabled = broken || busy || !!making; }, (e) => { b.holds = 'It cannot be read. ' + e.message; what.textContent = b.holds; });
    const warn = empty ? 'This restores this backup into this empty library.' : `This replaces everything here now${here ? ' (' + here + ')' : ''}, which is backed up first.`;
    return h('div', { class: 'back-open' }, what, h('p', { class: 'back-warn' }, warn), h('div', { class: 'back-acts' }, bringer, h('button', { type: 'button', class: 'word', onclick: () => turn(b) }, 'Close')));
  }
  function turn(b) { if (busy) return; open = open === b.path ? '' : b.path; draw(); const i = list.indexOf(b); kept.children[i]?.querySelector('.back-row').focus({ preventScroll: true }); if (open) kept.children[i].scrollIntoView({ block: 'nearest' }); }
  kept.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); turn(list.find((b) => b.path === open)); return; }
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!by || !e.target.matches('.back-row')) return; e.preventDefault(); const rows = [...kept.querySelectorAll('.back-row')], to = rows[rows.indexOf(e.target) + by]; if (to) { rows.forEach((r) => { r.tabIndex = r === to ? 0 : -1; }); to.focus(); }
  });
  if (brought) { const { words, before } = brought; brought = null; say.append(words, before ? h('button', { type: 'button', class: 'word', onclick: () => { const b = list.find((x) => x.filename === before); if (b) bring(b); } }, 'Undo') : ''); }
  (async () => { let failed; try { const x = await o.api('GET', '/api/backup/settings'); set = x.settings; failed = x.failed; o.api('GET', '/api/health').then((y) => { here = holds(y.counts || {}); }, () => {}); broken = !!x.interruptedRestore; } catch (e) { if (!dead) { root.hidden = false; say.textContent = e.message; } return; } try { await read(); why(failed); } catch (e) { say.textContent = 'The folder could not be read. ' + e.message; } if (dead) return; draw(); if (wanted) { wanted = false; if (!set.folder) ask(); else restore.scrollIntoView({ block: 'nearest' }); } })();
  return () => { dead = true; offChanged(); };
}
