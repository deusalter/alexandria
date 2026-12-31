/* A backup every day is asked for, and none could be made for days: the disk it goes to is not there, or is full. It is
   said once a week at most, and never while you are writing. What is wrong stands in Settings, Backup. */
import { api } from './archive.js';
import { afterYou, on } from './bus.js';
import { writing } from './check.js';
import { h } from './dom.js';
import { announce, toast } from './pieces.js';
import { go } from './router.js';
import { state } from './state.js';
import { store } from './store.js';

const TOLD = 'backup.told', DAY = 864e5, LATE = 3, AGAIN = 7;

/** Whether it is long enough since the last backup to be worth a word. */
export const late = (last, now = Date.now()) => (now - (Date.parse(last) || 0)) / DAY > LATE;
export const saysLate = (last, now = new Date()) => { const d = typeof last === 'string' && /^\d{4}-\d\d-\d\d$/.test(last.trim()) ? new Date(last.trim() + 'T12:00:00') : new Date(last || NaN); return isNaN(d) ? 'There is no backup yet.' : `No backup since ${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}.`; };

/** Once you are no longer writing: one may have been made by then, so it is asked again. */
let waits = false;
const afterwards = () => afterYou(2000, async () => {
  if (writing()) { afterwards(); return; }
  waits = false; const { settings, failed } = await api('GET', '/api/backup/settings').catch(() => ({})); if (failed) remind(settings.lastBackupAt);
});

/** last: when the last backup was made, or null. The server tells it, when the one of the day has failed. */
export function remind(last) {
  const told = Number(store.get(TOLD)) || 0;
  if (Date.now() - told < AGAIN * DAY || !late(last)) return;
  if (writing()) { if (!waits) { waits = true; afterwards(); } return; }
  store.set(TOLD, Date.now(), { immediate: true });
  if (/^#settings\/(backup|archive)\b/.test(state.route?.hash)) return; // it is in front of you
  toast(saysLate(last), 8000, { label: 'See it', run: () => go('#settings/backup') });
}

const OFFERED = 'backup.offered';
let waiting = false;

async function choose() {
  try {
    const folder = await window.alexandriaDesktop.chooseFolder('');
    if (!folder) return;
    // A second window may have chosen a folder while the picker was open.
    const current = await api('GET', '/api/backup/settings');
    if (current.settings.folder || current.interruptedRestore) return;
    const { failed } = await api('PUT', '/api/backup/settings', { folder, enabled: true, runNow: true });
    if (failed) throw new Error(failed.error);
    toast('Daily backups are on.');
  } catch (e) {
    toast(e.message || 'Could not back up.', 8000, { label: 'See it', run: () => go('#settings/backup') });
  }
}

function showChoice() {
  const question = 'Back up this archive daily?';
  const actions = [{ label: 'Choose a folder', run: choose }, { label: 'Close', run: () => {} }];
  const inLine = () => toast(question, 20000, actions);
  if (state.route?.surface !== 'library' || /details$|^(?:calibre|classics|waiting)$/.test(state.route.arg || '')) return inLine();
  let strip = document.querySelector('#main .page.library > .lib-hand, #main .page.library > .lib-body');
  const place = target => {
    if (!target) return;
    if (target.classList.contains('lib-body')) target.after(row);
    else target.before(row);
  };
  const row = h('div', { class: 'lib-backup' }, question, actions.map(a => h('button', {
    type: 'button', class: 'word', onclick: e => {
      stop();
      row.remove();
      if (e.detail === 0) (strip?.querySelector('.primary, .shelf') || document.querySelector('.shelf'))?.focus({ preventScroll: true });
      a.run();
    },
  }, a.label)));
  // The import can redraw the shelf again when the index catches up.
  const off = on('library:strip', next => { strip = next; place(strip); });
  const leave = on('route', () => { if (state.route?.surface !== 'library') stop(); });
  function stop() { off(); leave(); }
  place(strip);
  // A page of the Library without the strip of a book has no place for the row: then it is said in the line at the foot.
  if (!strip) setTimeout(() => { if (!row.isConnected && !strip) { stop(); inLine(); } }, 1500);
  announce(question + ' Choose a folder. Close.');
}

// Keep other messages (particularly Undo) until they have had their turn.
function whenFree() {
  if (document.hidden) { document.addEventListener('visibilitychange', whenFree, { once: true }); return; }
  if (writing()) { afterYou(1500, whenFree); return; }
  const line = document.getElementById('toast');
  if (!line.hidden) {
    const off = new MutationObserver(() => { if (line.hidden) { off.disconnect(); whenFree(); } });
    off.observe(line, { attributes: true, attributeFilter: ['hidden'] });
    return;
  }
  const show = async () => {
    const { state: known } = await api('GET', '/api/state');
    if (known[OFFERED]) return;
    const { settings, interruptedRestore } = await api('GET', '/api/backup/settings');
    if (settings.folder || settings.lastBackupAt || interruptedRestore) return;
    if (document.hidden || writing() || !line.hidden) { whenFree(); return; }
    const saved = store.set(OFFERED, true, { immediate: true });
    showChoice();
    await saved;
  };
  // Several windows can hear the same import.
  const shown = navigator.locks ? navigator.locks.request('first-backup', show) : show();
  shown.catch(() => { waiting = false; });
}

export function offerBackup() {
  if (waiting || store.get(OFFERED) || !window.alexandriaDesktop?.chooseFolder) return;
  waiting = true;
  whenFree();
}
