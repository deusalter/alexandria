/* How the parts tell each other what happened, without knowing each other.
     route            the address changed, or the current place must be drawn again   { restore?, keepScroll?, waits? }
     theme            the theme or the light changed                                  { id, light, chosen?, draw? }
     archive:changed  something was written to the archive or read from it again       { changes: [{ kind, action, id, workId, textId }] }
     elsewhere        another window, an agent or an editor wrote to the archive; told at once, before
                      anything is read again. changes: null when some were missed.
                      own: this window wrote it, though another may have in the same moment  { changes: [{ kind, action, id, relPath }], own? }
     archive:named    a chapter only its id was known of is here now                   { id }
     notes:changed    this window wrote, moved or threw away a note                    { words? } words: neither its name nor its links
     notes:renamed    files of yours took other names                                  { by } by: the new place of one, or null
     errands          the list of errands was read                                     (errands:changed: one of them changed)
     proposed         the notes agents proposed were read                              (proposed:changed: one of them changed)
     taken            what you took from an agent has changed
     menu:shut        the menu that was open is closed                                 {}
     selection        you selected words on a page, or let them go                     { page, quote }
     import:kept      one or more imports were saved                                  {}
     check            the archive's check has something that needs you                 {}
     highlights:wait  highlights came in that wait for their book                      {} */
const listeners = new Map();

/** Calls fn for every event of that name. Returns a function that stops it. */
export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}

const standing = new Map(); // how each that listens only while it stands in the page stops → what it is
/** The same for something in the page, for as long as it stands there. Not every page says when it goes, and what goes on
    listening is never thrown away: so whatever has gone meanwhile is let go when the next one comes, or at the next event. */
export function onWhileThere(el, name, fn) {
  for (const [stop, of] of standing) if (!of.isConnected) stop();
  const off = on(name, (detail) => (el.isConnected ? fn(detail) : stop()));
  const stop = () => { off(); standing.delete(stop); };
  standing.set(stop, el);
  return stop;
}

/** Tells everyone listening, in the order they started. One that fails does not stop the others. */
export function emit(name, detail = {}) {
  for (const fn of [...(listeners.get(name) || [])]) {
    try { fn(detail); } catch (e) { console.error('[' + name + ']', e); }
  }
}

/** Calls fn a moment after something else wrote files of this kind (`TOLD_OF` in server/index-db.mjs), with this id when one
    is given, or when some news was missed. Returns a function that stops it. */
export function onFiles(kind, fn, id = null) {
  let timer = null; // one saving often touches several files
  const off = on('elsewhere', ({ changes, own }) => {
    if (own || (changes && !changes.some(c => c.kind === kind && (id === null || !c.id || c.id === id)))) return;
    clearTimeout(timer);
    timer = setTimeout(fn, 200);
  });
  return () => { clearTimeout(timer); off(); };
}

// A press that is not over. The browser's own :active may stay behind when something was dragged, or a menu came up.
let pressed = null;
const OVER = ['pointerup', 'pointercancel', 'dragend', 'contextmenu'];
if (typeof document !== 'undefined') {
  addEventListener('pointerdown', e => { pressed = e.button ? null : e.target; }, true);
  for (const what of OVER) addEventListener(what, () => { pressed = null; }, true);
  addEventListener('blur', () => { pressed = null; }); // the window's own
}
/** Whether you are pressing something there: drawn again now, it would lose the press. */
export const pressing = where => !!pressed?.closest?.(where);

const DOING = [...OVER, 'blur', 'keyup', 'focusin', 'focusout', 'selectionchange'];
/** Calls fn once, when you have done something, or gone somewhere, and then nothing for so many ms. For what must wait until
    you are done with something: looking again every second whether you are would keep the computer busy while you do nothing. */
export function afterYou(ms, fn) {
  let timer = null;
  const did = () => { clearTimeout(timer); timer = setTimeout(done, ms); };
  const off = on('route', did);
  const done = () => {
    off();
    for (const what of DOING) removeEventListener(what, did, true);
    fn();
  };
  for (const what of DOING) addEventListener(what, did, true);
}
