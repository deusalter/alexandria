/* A backup every day is asked for, and none could be made for days: the disk it goes to is not there, or is full. It is
   said once a week at most, and never while you are writing. What is wrong stands in Settings, Backup. */
import { api } from './archive.js';
import { afterYou } from './bus.js';
import { writing } from './check.js';
import { toast } from './pieces.js';
import { go } from './router.js';
import { state } from './state.js';

const TOLD = 'backup.told', DAY = 864e5, LATE = 3, AGAIN = 7;

/** How many days it is since the last backup, when that is worth a word: more than three, and the last try failed. */
export const late = ({ settings, failed }, now = Date.now()) => { const days = (now - (Date.parse(settings?.lastBackupAt) || 0)) / DAY; return settings?.enabled && failed && days > LATE ? days : 0; };
export const saysLate = (last, now = new Date()) => { const d = new Date(last || NaN); return isNaN(d) ? 'There is no backup yet.' : `No backup since ${d.getDate()} ${d.toLocaleDateString('en', { month: 'long' })}${d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear()}.`; };

const afterwards = () => afterYou(2000, () => (writing() ? afterwards() : remind()));

export async function remind() {
  let told = 0; try { told = Number(localStorage.getItem(TOLD)) || 0; } catch { /* said again */ }
  if (Date.now() - told < AGAIN * DAY) return;
  let known; try { known = await api('GET', '/api/backup/settings'); } catch { return; }
  if (!late(known)) return;
  if (writing()) { afterwards(); return; }
  try { localStorage.setItem(TOLD, String(Date.now())); } catch { /* said again */ }
  if (state.route?.hash?.startsWith('#settings/backup')) return; // it is in front of you
  toast(saysLate(known.settings.lastBackupAt), 8000, { label: 'See it', run: () => go('#settings/backup') });
}
