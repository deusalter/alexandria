// What a check opened (pages, servers) is closed when that check ends. Kept until the end of a suite, thirty pages and thirty
// servers take nine gigabytes; two such suites side by side fill the memory of a machine, and then nothing is drawn in time.
import { AsyncLocalStorage } from 'node:async_hooks';

const during = new AsyncLocalStorage();

/** The runner, whose checks close what they said they opened, the last first. */
export const closing = (runner) => ({ ...runner, check: (name, fn) => runner.check(name, async () => {
  const mine = [];
  try { await during.run(mine, fn); } finally { for (const close of mine.reverse()) await close(); }
}) });
/** Said of something just opened. Outside a check it stays, and the suite closes it. */
export const opened = (close) => { during.getStore()?.push(close); };
/** A context: what is still held back in it is let be, so that no answer comes to a page that has gone. */
export const openedContext = (c) => {
  let gone = false; c.once('close', () => { gone = true; });   // a check may close it itself
  opened(async () => { if (gone) return; for (const x of [...c.pages(), c]) await x.unrouteAll({ behavior: 'ignoreErrors' }); await c.close(); });
};
/** One of these servers, which the suite then need not stop. */
export const openedServer = (servers, srv) => { servers.push(srv); opened(() => { servers.splice(servers.indexOf(srv), 1); return srv.stop(); }); };
