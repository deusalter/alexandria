/* What is on screen now.
     theme, light   ids of the theme and its light
     route          the address in parts (router.js, parse)
     place          what the open place's mount() returned: { destroy(), focus(), page? }
     about          what is chosen in a place that has no page: { ref } or { refs }, and its title. A question is about it
     page           the open reading page, when there is one: { page, body, col, left, right, items, … } */
export const state = {
  theme: 'mordant',
  light: 'day',
  route: null,
  place: null,
  about: null,
  get page() { return (this.place && this.place.page) || null; },
};

const renaming = new Map();
/** Registers an in-flight rename for `ref` (e.g. `note:Old.md`) so callers can wait until it settles. */
export function trackRename(ref, promise) {
  if (!ref || !promise) return;
  const p = Promise.resolve(promise).catch(() => {});
  renaming.set(ref, p);
  p.finally(() => { if (renaming.get(ref) === p) renaming.delete(ref); });
}
/** Returns the in-flight rename promise for `ref` (or any ref in an array), or null. */
export function pendingRename(refOrRefs) {
  const list = Array.isArray(refOrRefs) ? refOrRefs : [refOrRefs];
  const waits = list.map(r => r && renaming.get(r)).filter(Boolean);
  return waits.length ? Promise.all(waits) : null;
}
