// A passage you came for, from a search, a discovery, a note or the graph, is a visit. The place you were reading at in this
// book stays yours, with the way back in sight, until you have read on from the passage for a few pages, or up to that place.
const FEW = 4000, NEAR = 1500; // characters: two or three printed pages, and what is in sight at once

// o: { store, work, place, last: its two keys in the store, all: () characters in the book, upTo(textId) -> how far into the book a chapter begins }
export function makeVisit(o) {
  let on = false, began = null, was = null;
  const kept = () => o.store.get(o.place, null) || (o.store.get(o.last, null) ? { textId: o.store.get(o.last, null) } : null), far = (p) => p.book ?? o.upTo(p.textId);
  return {
    get on() { return on; }, get began() { return began; },
    /** Before a chapter is gone to: whether you come for a passage in it, or back to one you were visiting, which is returned. */
    comes(passage, textId) {
      was = [on, began]; const v = o.store.get('visiting', null); on = passage; began = null;
      if (passage || !textId || v?.work !== o.work || v.textId !== textId) return null;
      on = true; began = v.began ?? null; return v;
    },
    failed() { if (was) [on, began] = was; },
    /** You are there. Returns the place to lead back to, if you had begun this book elsewhere. */
    arrived(at) {
      if (!on) return null; const from = kept(); began ??= at.book;
      if (from) { const past = (began - far(from)) * o.all(); if (past > -NEAR && past < FEW) { on = false; return null; } }
      return from;
    },
    /** Whether your own place stays where it was, with you at this one. */
    holds(at) {
      if (on && at.read && began != null) { const from = kept(); if (Math.abs(at.book - began) * o.all() >= FEW || (from && began < far(from) && at.book >= far(from))) on = false; }
      return on;
    },
    /** You went somewhere yourself. */
    ends() { on = false; },
  };
}
