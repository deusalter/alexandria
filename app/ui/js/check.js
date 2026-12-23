/* When the archive's check finds something new, it is said once, and never while you are writing. The list itself is
   in Settings, Archive (places/check-list.js). */
import { api } from './archive.js';
import { afterYou, on } from './bus.js';
import { toast } from './pieces.js';
import { go } from './router.js';
import { state } from './state.js';

const SEEN = 'check.seen';
const PAUSE = 2000; // after you stopped writing
let waits = false; // for you to stop writing

const seen = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN)) || []); } catch { return new Set(); } };
export const writing = () => state.route?.surface === 'studio' || !!document.activeElement?.closest?.('textarea, input, [contenteditable]');

// Said only for what can lose words: an empty file of the app's own, beside yours, waits to be seen, and so does a note
// that is no longer in its folder, for you may well have taken it out yourself.
const tells = i => (i.code !== 'gone' || !i.file.startsWith('memory/notes/')) && (i.code !== 'empty' || /^(memory|summons)\//.test(i.file));

/** Once you are no longer writing, and not while you go from one field to the next. */
function afterwards() {
  afterYou(PAUSE, () => { if (writing()) afterwards(); else { waits = false; announce(); } });
}

/** True when it said something. */
export async function announce() {
  let items;
  try { ({ items } = await api('GET', '/api/archive/check')); } catch { return; }
  const known = seen(), fresh = items.filter(i => tells(i) && !known.has(i.id));
  if (!fresh.length) return;
  if (writing()) { if (!waits) { waits = true; afterwards(); } return; }
  try { localStorage.setItem(SEEN, JSON.stringify(items.map(i => i.id))); } catch { /* said again next time */ }
  if (state.route?.hash?.startsWith('#settings/archive')) return; // it is in front of you
  toast(fresh.length === 1 ? 'One file needs a look.' : `${fresh.length.toLocaleString()} files need a look.`, 8000, { label: 'See it', run: () => go('#settings/archive') });
  return true;
}

on('check', announce);
