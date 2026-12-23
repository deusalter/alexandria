// Where a window keeps the words of a manuscript that the archive does not have yet. Each window has a record of its own,
// and holds a lock of its name for as long as it has the manuscript open. With one record for all, the window that wrote
// last took the words of the others away. What a window left that is no longer open is taken over by the next one.
const KEPT = 'alexandria.unsaved.', locks = globalThis.navigator?.locks;
const me = Math.random().toString(36).slice(2);   // this window, until it is closed or loaded again
const here = new Map();                           // manuscript -> what this window has of it: { users, claim }

const lockOf = (key) => 'alexandria.studio.' + key.slice(KEPT.length);
/** The manuscript whose words stand under this name, or null. */
export const manuscriptOf = (key) => key?.startsWith(KEPT) ? key.slice(KEPT.length).split(' ')[0] : null;
const parsed = (raw) => { try { const it = JSON.parse(raw); return Array.isArray(it?.order) && it.texts && it.base ? it : null; } catch { return null; } };
function recordsOf(local, id) {
  const out = []; try { for (let i = 0; i < local.length; i++) { const key = local.key(i), it = manuscriptOf(key) === id && parsed(local.getItem(key)); if (it) out.push({ key, it }); } } catch { /* no storage */ }
  return out.sort((a, b) => String(a.it.at || '').localeCompare(String(b.it.at || '')));   // the oldest first
}
// Gives what lets go of the lock, or null when another has it for longer than `wait`.
const hold = (key, wait) => new Promise((go) => { locks.request(lockOf(key), { signal: AbortSignal.timeout(wait) }, () => new Promise((free) => go(free))).catch(() => go(null)); });
/** Does something with a record that nobody has open. Null when somebody has. */
export const alone = (key, fn) => locks ? locks.request(lockOf(key), { ifAvailable: true }, (lock) => lock ? fn() : null) : fn();

/**
 * The record this window writes its words of a manuscript in: { key, free() }. The newest words that a closed window left
 * are gone on with, in their own record; `send(key)` brings older ones into the archive first, so that yours meet them there.
 */
export async function claimRecord(id, local, send) {
  if (!locks || !local) return { key: KEPT + id, free() {} };
  if (!here.has(id)) here.set(id, { users: 0, claim: claim(id, local, send) });
  const it = here.get(id); it.users++; const { key, free } = await it.claim; let left = false;
  return { key, free() { if (left) return; left = true; if (--it.users) return; here.delete(id); free(); } };   // you may have come back while the one you left was still being saved
}
async function claim(id, local, send) {
  // The lock of a window that was just closed or loaded again may be there for a moment longer.
  const mine = (await Promise.all(recordsOf(local, id).map(async ({ key, it }) => ({ key, free: await hold(key, it.clean ? 400 : 1500) })))).filter((x) => x.free).map((x) => ({ ...x, it: parsed(local.getItem(x.key)) }));
  const words = mine.filter((x) => x.it && !x.it.clean), chosen = words.at(-1) || mine.filter((x) => x.it).at(-1);
  for (const x of mine) if (x !== chosen) { try { if (x.it?.clean) local.removeItem(x.key); else if (x.it) await send(x.key); } catch { /* it stays, and is sent later */ } x.free(); }
  if (chosen) return chosen;
  const key = KEPT + id + ' ' + me; return { key, free: await hold(key, 3000) || (() => {}) };
}
