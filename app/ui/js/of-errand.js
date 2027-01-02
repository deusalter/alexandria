/** A claim you took from an errand or from two agents is kept among the notes agents proposed, with its passage from there.
    It is no such note. */
export const ofErrand = p => !p.source && /^[es]-\d+: /.test(p.reason || '');
