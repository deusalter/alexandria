import crypto from 'node:crypto';

const NUMBERED = /^a-(\d+)(?:-|$)/i;

/**
 * Gives new marks and notes their ids: `a-<n>-<tail>`. The number only keeps them in the order they were made. The
 * tail is random, so no id ever comes twice: not after a note was removed, not after an older day or a backup came
 * back, and not on two computers that are apart. Notes from before keep the id they have.
 */
export function noteIds(used) {
  const seen = new Set();
  let last = 0;
  for (const id of used) {
    if (typeof id !== 'string') continue;
    seen.add(id);
    const n = Number(NUMBERED.exec(id)?.[1]);
    if (Number.isSafeInteger(n) && n > last) last = n;
  }
  return () => {
    last += 1;
    let id;
    do id = `a-${String(last).padStart(3, '0')}-${crypto.randomBytes(4).toString('hex')}`;
    while (seen.has(id));
    seen.add(id);
    return id;
  };
}
