/**
 * Searches take turns. Somebody who types asks again at every letter and lets go of what was asked before: what nobody
 * waits for any more when its turn comes is not looked up, so that the last letter never waits for all the others.
 */
const LONGEST_WAIT_MS = 1500; // behind one that takes long, the next goes ahead beside it
let before = Promise.resolve();

const pause = () => new Promise((go) => setImmediate(() => setImmediate(go))); // time to hear that a connection was closed

export function inTurn(res, work) {
  let timer;
  const patience = new Promise((go) => { timer = setTimeout(go, LONGEST_WAIT_MS); });
  const mine = Promise.race([before, patience]).then(async () => {
    clearTimeout(timer);
    await pause();
    return res.destroyed ? undefined : work();
  });
  before = mine.catch(() => {});
  return mine;
}
