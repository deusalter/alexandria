import crypto from 'node:crypto';

const NUMBERED = /^a-(\d+)(?:-|$)/i;

/**
 * Gives new marks and notes their ids: `a-<n>-<tail>`. The number only keeps them in the order they were made. The
 * tail is random, so no id ever comes twice: not after a note was removed, not after an older day or a backup came
 * back, and not on two computers that are apart. Notes from before keep the id they have.
 *
 * A highlight that is imported says what it is (`same`): the same one, at the same place, has the same id on every
 * computer. Imported on two of them it stays one after a sync, and what you keep from agents stays kept.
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
  return (same = null) => {
    if (same) {
      const its = `a-hl-${crypto.createHash('sha256').update(JSON.stringify(same)).digest('hex').slice(0, 16)}`;
      if (!seen.has(its)) {
        seen.add(its);
        return its;
      }
    }
    last += 1;
    let id;
    do id = `a-${String(last).padStart(3, '0')}-${crypto.randomBytes(4).toString('hex')}`;
    while (seen.has(id));
    seen.add(id);
    return id;
  };
}

/** The id of a removed note that comes back when another one has its id: named after it, and known before it comes. */
export function idBeside(id, raw) {
  return `${id}-${crypto.createHash('sha256').update(String(raw).trim()).digest('hex').slice(0, 6)}`;
}
