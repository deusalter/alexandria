/* How the parts tell each other what happened, without knowing each other.
     route            the address changed, or the current place must be drawn again   { restore?, keepScroll? }
     theme            the theme or the light changed                                  { id, light, chosen?, draw? }
     archive:changed  something was written to the archive or read from it again       { changes: [{ kind, action, id, workId, textId }] }
     notes:elsewhere  notes were written outside this page                             { paths: Set of them, or null for any }
     sync             a page may have two versions now, or one again                    {}
     archive:named    a chapter only its id was known of is here now                   { id }
     selection        you selected words on a page, or let them go                     { page, quote } */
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
