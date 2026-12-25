// A passage you came for, from a search, a discovery, a note or the graph, is a visit. The place you were reading at in this
// book stays yours, with the way back in sight, until you have read on from the passage for a few pages, or up to that place.
const FEW = 4000, NEAR = 1500; // characters: two or three printed pages, and what is in sight at once

// o: { store, work, place, last: its two keys in the store, all: () characters in the book, upTo(textId) -> how far into the book a chapter begins }
export function makeVisit(o) {
  let on = false, began = null, next = null, seen = 0, met = false, was = null; // began: from where your reading on is counted; next: the same, for a chapter on its way
  const kept = () => o.store.get(o.place, null) || (o.store.get(o.last, null) ? { textId: o.store.get(o.last, null) } : null), far = (p) => p.book ?? o.upTo(p.textId);
  const few = () => Math.min(FEW, o.all() / 4);   // a book of a few pages is read on in too
  return {
    get on() { return on; }, get began() { return began; },
    /** Whether the visit ended because you read up to your own place. */
    get met() { return met; },
    /** Before a chapter is gone to: whether you come for a passage in it (count: or to one you came for before, and from where
        you read on there), or back to one you were visiting, which is returned. */
    comes(passage, textId, count = null) {
      was = [on, began, next]; const v = o.store.get('visiting', null); on = passage; began = null; next = count; met = false;
      if (passage || !textId || v?.work !== o.work || v.textId !== textId) return null;
      on = true; next = v.began ?? null; return v;
    },
    failed() { if (was) [on, began, next] = was; },
    /** You are there. Returns the place to lead back to, if you had begun this book elsewhere. */
    arrived(at) {
      if (!on) return null; const from = kept(); began ??= next ?? at.book; seen = at.book;
      if (from) { const past = (began - far(from)) * o.all(); if (past > -NEAR && past < few()) { on = false; return null; } }
      return from;
    },
    /** Whether your own place stays where it was, with you at this one. Being put somewhere else, or a leap over many pages, is not reading on: it is counted from there. */
    holds(at) {
      if (!on || began == null) return on; const step = Math.abs(at.book - seen) * o.all(), from = kept(); seen = at.book;
      if (step >= few() * (at.read ? 3 : 1)) began = at.book;
      else if (at.read) { met = !!from && began < far(from) && at.book >= far(from); on = !met && Math.abs(at.book - began) * o.all() < few(); }
      return on;
    },
    /** You went somewhere yourself. */
    ends() { on = false; },
  };
}
