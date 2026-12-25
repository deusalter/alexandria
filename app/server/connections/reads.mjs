// What an agent may read in one look for a discovery. The looking keeps to these numbers, and the question
// before the first look says what they come to, so that it cannot say less than is sent. A yes is kept with
// them: let one grow, and everybody is asked again.

import { SHORTLIST_BOOKS, SHORTLIST_OWN } from './bearing.mjs';

/** Calls to your agent in one look: when you are waiting for it, and when nobody asked. */
export const CALLS = Object.freeze({ asked: 4, unasked: 3 });
/** Most of what anybody writes down holds no idea to look for, so several passages are read with one call.
    Eight take your agent half a minute; when you are waiting it is four. */
export const AT_ONCE = Object.freeze({ asked: 4, unasked: 8 });

/** The most of one look: every call may carry other things of yours, or be about another of them, with other passages beside it.
    A look between two books you chose stays below: two passages a call, and up to three of your own answers to earlier thoughts. */
export const A_LOOK = Object.freeze({
  own: Math.max(CALLS.asked * AT_ONCE.asked, CALLS.unasked * AT_ONCE.unasked),
  others: Math.max(CALLS.asked, CALLS.unasked) * (SHORTLIST_BOOKS + SHORTLIST_OWN),
});
