// The checks of one suite side by side. Each lane has what it needs for itself (an archive, a server, a page) and runs the
// checks whose names are its own, one after the other; what no lane asks for is done by the last.

/** lanes: a pattern for every lane but the last. body(check, after, early) is run once for each of them; after(fn): fn is run
    at the end of the lane, however it ends; early: this is not the last lane. */
export async function inLanes(check, lanes, body) {
  const whose = (name) => { const n = lanes.findIndex((rx) => rx.test(name)); return n < 0 ? lanes.length : n; };
  const ends = await Promise.allSettled([...lanes, null].map(async (_, n) => {
    const last = [];
    try { await body((name, fn) => (whose(name) === n ? check(name, fn) : null), (fn) => last.unshift(fn), n < lanes.length); } finally { for (const fn of last) await fn(); }
  }));
  for (const { reason } of ends) if (reason) throw reason;
}
