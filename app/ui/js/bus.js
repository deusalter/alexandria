/* How the parts tell each other what happened, without knowing each other.
     route            the address changed, or the current place must be drawn again   { restore?, keepScroll?, waits? }
     theme            the theme or the light changed                                  { id, light, chosen?, draw? }
     archive:changed  something was written to the archive or read from it again       { changes: [{ kind, action, id, workId, textId }] }
     elsewhere        another window, an agent or an editor wrote to the archive; told at once, before
                      anything is read again. changes: null when some were missed.
                      own: this window wrote it, though another may have in the same moment  { changes: [{ kind, action, id, relPath }], own? }
     archive:named    a chapter only its id was known of is here now                   { id }
     errands          the list of errands was read                                     (errands:changed: one of them changed)
     taken            what you took from an errand has changed
     selection        you selected words on a page, or let them go                     { page, quote }
     check            the archive's check has something that needs you                 {}
     highlights:wait  highlights came in that wait for their book                      {} */
const listeners = new Map();

/** Calls fn for every event of that name. Returns a function that stops it. */
export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}

/** Tells everyone listening, in the order they started. One that fails does not stop the others. */
export function emit(name, detail = {}) {
  for (const fn of [...(listeners.get(name) || [])]) {
    try { fn(detail); } catch (e) { console.error('[' + name + ']', e); }
  }
}
