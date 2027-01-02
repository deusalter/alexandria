/* When the archive's check finds something new, it is said once, and never while you are writing. The list itself is
   in Settings, Archive (places/check-list.js). */
import { api } from './archive.js';
import { afterYou, on } from './bus.js';
import { toast } from './pieces.js';
import { go } from './router.js';
import { state } from './state.js';

const PAUSE = 2000; // after you stopped writing
let waits = false; // for you to stop writing

export const writing = () => state.route?.surface === 'studio' || !!document.activeElement?.closest?.('textarea, input, [contenteditable]');

// Said only for what can lose words: another empty file of the app's own waits to be seen, and so does a note that is no
// longer in its folder, for you may well have taken it out yourself, or an earlier version, for the page is there.
const tells = i => !i.file.startsWith('history/') && (i.code !== 'gone' || !i.file.startsWith('memory/notes/')) && (i.code !== 'empty' || /^(memory|summons|manuscripts)\//.test(i.file));

/** Once you are no longer writing, and not while you go from one field to the next. */
function afterwards() {
  afterYou(PAUSE, () => { if (writing()) afterwards(); else { waits = false; announce(); } });
}

export async function announce() {
  let items, noBackup;
  try { ({ items, noBackup } = await api('GET', '/api/archive/check')); } catch { return; }
  const fresh = items.filter(i => tells(i) && !i.notified);
  if (!fresh.length) { if (noBackup) none(noBackup); return; }
  if (writing()) { if (!waits) { waits = true; afterwards(); } return; }
  if (state.route?.hash?.startsWith('#settings/archive')) return;
  let ids;
  try { ({ ids } = await api('POST', '/api/archive/check/notice', { ids: fresh.map(i => i.id) })); } catch { return; }
  if (!ids.length || writing() || state.route?.hash?.startsWith('#settings/archive')) return;
  toast(ids.length === 1 ? 'One file needs a look.' : `${ids.length.toLocaleString()} files need a look.`, 8000, { label: 'See it', run: () => go('#settings/archive') });
}
/** The daily backup could not be made. */
const none = ({ last }) => import('./no-backup.js').then(m => m.remind(last)).catch(() => { /* told of again with the next try */ });

on('check', announce);
on('backup', none);
on('import:kept', () => {
  if (window.alexandriaDesktop?.chooseFolder) import('./no-backup.js').then(m => m.offerBackup()).catch(() => {});
});
