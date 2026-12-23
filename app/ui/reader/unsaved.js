// The words of notes that the archive does not have yet, in this browser's storage. Each window has an entry of its own
// for each note, because a window hears late of what the others write: one record for all of them, read and written back
// whole, took away the newest letters of another window.
const NOTES = 'alexandria.unsaved-notes', nameOf = (key) => NOTES + ' ' + key;

/** Of one entry, as it stands there, or null. */
export const rawOf = (local, key) => { try { return local.getItem(nameOf(key)); } catch { return null; } };
export const parsed = (raw) => { try { const w = JSON.parse(raw); return w && typeof w === 'object' && !Array.isArray(w) ? w : null; } catch { return null; } };
/** Tells whether it is there now. Without room it is not, and then the page still has the words. */
export function keepEntry(local, key, w) { try { local.setItem(nameOf(key), JSON.stringify(w)); return true; } catch { return false; } }
export function dropEntry(local, key) { try { if (local.getItem(nameOf(key)) === null) return false; local.removeItem(nameOf(key)); return true; } catch { return false; } }

/** All of them, of every window: [{ key, raw, w }], where a key is the window's name and the note's. */
export function allEntries(local) {
  const out = []; try {
    split(local);
    for (let i = 0; i < local.length; i++) { const name = local.key(i); if (!name?.startsWith(NOTES + ' ')) continue; const raw = local.getItem(name), w = parsed(raw); if (w) out.push({ key: name.slice(NOTES.length + 1), raw, w }); }
  } catch { /* no storage */ }
  return out.sort((a, b) => (a.w.at || 0) - (b.w.at || 0));
}
// Until December 2026 all windows had one record, and a tab from then may still write it: its newer words count. Each entry
// leaves the record before it is written by itself, because there may be no room for both; if there is none, it goes back.
function split(local) {
  const old = local.getItem(NOTES), rest = parsed(old); if (old === null) return; const put = () => Object.keys(rest).length ? local.setItem(NOTES, JSON.stringify(rest)) : local.removeItem(NOTES);
  if (rest) for (const [key, w] of Object.entries(rest)) {
    const had = parsed(rawOf(local, key)); delete rest[key]; put();
    if (w && (!had || (w.at || 0) > (had.at || 0)) && !keepEntry(local, key, w)) { local.setItem(NOTES, old); return; }
  } else local.removeItem(NOTES);
}
