/* A backup every day is asked for, and none could be made for days: the disk it goes to is not there, or is full. It is
   said once a week at most, and never while you are writing. What is wrong stands in Settings, Backup. */
import { api } from './archive.js';
import { afterYou } from './bus.js';
import { writing } from './check.js';
import { toast } from './pieces.js';
import { go } from './router.js';
import { state } from './state.js';

const TOLD = 'backup.told', DAY = 864e5, LATE = 3, AGAIN = 7;

/** Whether it is long enough since the last backup to be worth a word. */
export const late = (last, now = Date.now()) => (now - (Date.parse(last) || 0)) / DAY > LATE;
export const saysLate = (last, now = new Date()) => { const d = new Date(last || NaN); return isNaN(d) ? 'There is no backup yet.' : `No backup since ${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}.`; };

/** Once you are no longer writing: one may have been made by then, so it is asked again. */
let waits = false;
const afterwards = () => afterYou(2000, async () => {
  if (writing()) { afterwards(); return; }
  waits = false; const { settings, failed } = await api('GET', '/api/backup/settings').catch(() => ({})); if (failed) remind(settings.lastBackupAt);
});

/** last: when the last backup was made, or null. The server tells it, when the one of the day has failed. */
export function remind(last) {
  let told = 0; try { told = Number(localStorage.getItem(TOLD)) || 0; } catch { /* said again */ }
  if (Date.now() - told < AGAIN * DAY || !late(last)) return;
  if (writing()) { if (!waits) { waits = true; afterwards(); } return; }
  try { localStorage.setItem(TOLD, String(Date.now())); } catch { /* said again */ }
  if (/^#settings\/(backup|archive)\b/.test(state.route?.hash)) return; // it is in front of you
  toast(saysLate(last), 8000, { label: 'See it', run: () => go('#settings/backup') });
}
