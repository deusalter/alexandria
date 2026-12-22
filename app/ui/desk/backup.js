// Backup, a part of Settings: when the archive was last backed up, where to, and what is kept there. Any of them can be
// brought back. What you have now is backed up first, so it stands at the top of the same list and can be brought back too.
import { h } from '../js/dom.js';

const day = (d, now) => { const at = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()), ago = Math.round((at(now) - at(d)) / 864e5); return ago === 0 ? 'today' : ago === 1 ? 'yesterday' : `on ${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}`; };
const time = (d) => d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** "Backed up today, 14:20" */
const at = (iso, now = new Date()) => { const d = new Date(iso); return `${day(d, now)}, ${time(d)}`; };
export const saidOf = (iso, now) => 'Backed up ' + at(iso, now);
const holds = (c) => [['works', 'book'], ['manuscripts', 'manuscript'], ['annotations', 'mark'], ['memories', 'note']].map(([k, one]) => c[k] ? `${c[k].toLocaleString('en')} ${one}${c[k] === 1 ? '' : 's'}` : '').filter(Boolean).join(', ') || 'Nothing in it';
export const sizeOf = (n) => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : n < 1e9 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB' : (n / 1e9).toFixed(1) + ' GB';

let brought = ''; // said once, after the page has been read again
try { brought = sessionStorage.getItem('backup.brought') || ''; sessionStorage.removeItem('backup.brought'); } catch { /* not said */ }

// o: { api(method, url, body), again() reads the whole app again }
export function backup(host, o) {
  let set = null, broken = false, open = '', list = [], busy = false, dead = false;
  const chooser = window.alexandriaDesktop?.chooseFolder;
  const when = h('p', { class: 'set-title', role: 'status' }), say = h('p', { class: 'back-say', role: 'alert' }), go = h('button', { type: 'button', class: 'primary', hidden: true, onclick: () => broken ? mend() : run(now) }, 'Back up now');
  const now = () => o.api('POST', '/api/backup', { save: true, timestamped: true });
  const path = h('span', { class: 'set-path' }), pick = h('button', { type: 'button', class: 'word', onclick: ask });
  const typed = h('input', { type: 'text', class: 'back-path', 'aria-label': 'Backup folder', placeholder: 'Folder', autocomplete: 'off', spellcheck: 'false' });
  const form = h('form', { class: 'back-form', hidden: true, onsubmit: (e) => { e.preventDefault(); const to = typed.value.trim(); if (/^([a-z]:[\\/]|\/)/i.test(to)) use(to); else if (to) say.textContent = 'Write the whole path of the folder.'; }, onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); shut(); } } }, typed, h('button', { type: 'submit', class: 'word' }, 'Use'));
  const days = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'Every day' }, [[true, 'On'], [false, 'Off']].map(([v, name]) => h('button', { type: 'button', role: 'radio', 'data-on': String(v), onclick: () => daily(v) }, name)));
  days.addEventListener('keydown', (e) => { if (!/^Arrow/.test(e.key)) return; e.preventDefault(); daily(!set.enabled); days.querySelector('[tabindex="0"]').focus(); });
  const every = h('div', { class: 'set-line', hidden: true }, h('span', { class: 'set-name' }, 'Every day'), h('div', { class: 'set-what' }, days)), kept = h('ol', { class: 'back-list', 'aria-label': 'Backups' });
  const root = h('div', { class: 'back', hidden: true }, when, h('div', { class: 'back-do' }, go), say, h('div', { class: 'set-lines' }, h('div', { class: 'set-line' }, h('span', { class: 'set-name' }, 'Folder'), h('div', { class: 'set-what' }, path, pick, form)), every), kept); host.append(root);

  const shut = () => { form.hidden = true; path.hidden = pick.hidden = false; pick.focus(); };
  async function ask() { if (chooser) { const to = await chooser(set?.folder || ''); if (to && !dead) use(to); return; } typed.value = set?.folder || ''; form.hidden = false; path.hidden = pick.hidden = true; typed.focus(); typed.select(); }
  // The first folder chosen is also the first backup, and one a day from then on.
  const use = (folder) => run(async () => { const first = !set.folder; set = (await o.api('PUT', '/api/backup/settings', { folder, ...(first ? { enabled: true } : {}) })).settings; if (!form.hidden) shut(); await read(); if (!list.length) await now(); });
  async function daily(enabled) { if (enabled === set.enabled) return; const was = set.enabled; set.enabled = enabled; draw(); try { set = (await o.api('PUT', '/api/backup/settings', { enabled, runNow: enabled })).settings; if (enabled) await read(); } catch (e) { set.enabled = was; tell(e); } if (!dead) draw(); }
  const tell = (e, what = 'backed up') => { say.textContent = `It could not be ${what}. ${e.message}`; };
  // Everything as it was: what there is now is backed up first, and nothing is touched if that fails.
  const bring = (b) => run(async () => { await now(); try { await o.api('POST', '/api/backup/restore', { path: b.path }); } catch (e) { e.what = 'brought back'; throw e; } leave(`Everything is as it was ${at(b.mtime)}.`); }, 'Bringing it back');
  const mend = () => run(async () => { try { await o.api('POST', '/api/backup/recover'); } catch (e) { e.what = 'put back'; throw e; } leave('Everything is as it was before.'); }, 'Putting it back');
  function leave(words) { try { sessionStorage.setItem('backup.brought', words); } catch { /* not said */ } o.again(); }
  async function run(what, words = 'Backing up') {
    if (busy) return; busy = true; say.textContent = ''; go.disabled = true; root.classList.add('busy'); const slow = setTimeout(() => { when.textContent = words; }, 700);
    try { await what(); await read(); } catch (e) { if (!dead) { tell(e, e.what); await read().catch(() => {}); } } finally { clearTimeout(slow); busy = false; go.disabled = false; root.classList.remove('busy'); if (!dead) draw(); }
  }
  async function read() { if (set.folder) list = (await o.api('GET', '/api/backup/list')).backups; else list = []; }
  function draw() {
    root.hidden = false; when.textContent = broken ? 'A restore was cut short' : list.length ? saidOf(list[0].mtime) : 'No backup yet'; go.textContent = broken ? 'Put it back' : 'Back up now'; path.textContent = set.folder || ''; path.hidden = !form.hidden || !set.folder; pick.textContent = set.folder ? 'Change' : 'Choose a folder'; pick.className = set.folder ? 'word' : 'primary'; go.hidden = !broken && !set.folder; every.hidden = !set.folder;
    days.querySelectorAll('button').forEach((b) => { const is = b.dataset.on === String(set.enabled); b.setAttribute('aria-checked', String(is)); b.tabIndex = is ? 0 : -1; });
    const most = Math.max(1, ...list.map((b) => b.size)); let month = '';
    kept.replaceChildren(...list.map((b) => { const d = new Date(b.mtime), m = d.toLocaleDateString('en', { month: 'long', year: 'numeric' }), head = m !== month; month = m; const is = open === b.path, row = h('button', { type: 'button', class: 'back-row', 'aria-expanded': String(is), 'aria-label': `${d.getDate()} ${m}, ${time(d)}, ${sizeOf(b.size)}`, title: b.filename, onclick: () => turn(b) }, h('span', { class: 'back-month' }, head ? m : ''), h('span', { class: 'back-day' }, String(d.getDate())), h('span', { class: 'back-time' }, time(d)), h('i', { class: 'back-long', style: { '--long': b.size / most } }), h('span', { class: 'back-size' }, sizeOf(b.size))); return h('li', { class: (head ? 'first' : '') + (is ? ' on' : '') }, row, is ? inside(b) : null); }));
    const rows = [...kept.querySelectorAll('.back-row')]; rows.forEach((r, i) => { r.tabIndex = (open ? r.getAttribute('aria-expanded') === 'true' : !i) ? 0 : -1; });
  }
  // A backup opened: what it holds, and the way back to it.
  function inside(b) {
    const what = h('span', { class: 'back-holds' }, b.holds || ''), bringer = h('button', { type: 'button', class: 'primary', disabled: broken || busy, onclick: () => bring(b) }, 'Bring back');
    if (!b.holds) o.api('GET', '/api/backup/inspect?file=' + encodeURIComponent(b.filename)).then((x) => { b.holds = holds(x.counts); what.textContent = b.holds; }, (e) => { b.holds = 'It cannot be read. ' + e.message; what.textContent = b.holds; bringer.disabled = true; });
    return h('div', { class: 'back-open' }, what, h('div', { class: 'back-acts' }, bringer, h('button', { type: 'button', class: 'word', onclick: () => turn(b) }, 'Close')));
  }
  function turn(b) { if (busy) return; open = open === b.path ? '' : b.path; draw(); const i = list.indexOf(b); kept.children[i]?.querySelector('.back-row').focus({ preventScroll: true }); if (open) kept.children[i].scrollIntoView({ block: 'nearest' }); }
  kept.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); turn(list.find((b) => b.path === open)); return; }
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!by || !e.target.matches('.back-row')) return; e.preventDefault(); const rows = [...kept.querySelectorAll('.back-row')], to = rows[rows.indexOf(e.target) + by]; if (to) { rows.forEach((r) => { r.tabIndex = r === to ? 0 : -1; }); to.focus(); }
  });
  if (brought) { say.textContent = brought; brought = ''; }
  (async () => { try { const x = await o.api('GET', '/api/backup/settings'); set = x.settings; broken = !!x.interruptedRestore; } catch (e) { if (!dead) { root.hidden = false; say.textContent = e.message; } return; } try { await read(); } catch (e) { say.textContent = 'The folder could not be read. ' + e.message; } if (!dead) draw(); })();
  return () => { dead = true; };
}
