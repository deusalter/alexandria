/**
 * Searches of the same kind take turns. Somebody who types asks again at every letter and lets go of what was asked
 * before: what nobody waits for any more when its turn comes is not looked up, so that the last letter never waits for
 * all the others. Different kinds (books, chapter names, chapter plans, notes) use separate lanes so a slow note scan
 * or note indexing never stalls book passages.
 */
const LONGEST_WAIT_MS = 1500; // behind one that takes long, the next goes ahead beside it
const lanes = new Map();

const pause = () => new Promise((go) => setImmediate(() => setImmediate(go))); // time to hear that a connection was closed

export function inTurn(res, work, lane = 'default') {
  let timer;
  const before = lanes.get(lane) || Promise.resolve();
  const patience = new Promise((go) => { timer = setTimeout(go, LONGEST_WAIT_MS); });
  const mine = Promise.race([before, patience]).then(async () => {
    clearTimeout(timer);
    await pause();
    return res.destroyed ? undefined : work();
  });
  const tail = mine.catch(() => {});
  lanes.set(lane, tail);
  tail.finally(() => { if (lanes.get(lane) === tail) lanes.delete(lane); });
  return mine;
}
