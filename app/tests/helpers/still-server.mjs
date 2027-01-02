// What the server starts and does not finish, and what it does in a whole day in which nobody touches it. Read before the
// app's own files: with node --import in a server of its own, or by import in a test.
// The day is not waited for. The clock is put forward to the next timer, that timer runs, what it began is finished, and so
// on until the day is over. A timer that would run every minute runs 1,440 times.
import cp from 'node:child_process';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import threads from 'node:worker_threads';

const real = { setTimeout, clearTimeout, setInterval, clearInterval, now: Date.now.bind(Date) };
const armed = new Map(); // timer → { fn, args, every, ms, due, at }
const spawned = [];
let ahead = 0;       // how far the clock was put forward
let passing = false; // the day goes by: timers wait for that clock

const now = () => real.now() + ahead;
globalThis.Date = class Date extends globalThis.Date {
  constructor(...a) { if (a.length) super(...a); else super(now()); }
  static now() { return now(); }
};

const where = () => {
  const line = new Error().stack.split('\n').slice(3).find((l) => /[\\/]server[\\/]/.test(l));
  return line ? line.replace(/\\/g, '/').replace(/^.*\/server\//, 'server/').replace(/:\d+\)?$/, '') : 'elsewhere';
};
for (const every of [false, true]) {
  const name = every ? 'setInterval' : 'setTimeout';
  const watched = (fn, ms = 0, ...args) => {
    const t = { fn, args, every, ms: Math.max(1, Number(ms) || 0), at: where() };
    t.due = now() + t.ms;
    const timer = real[name](() => {
      if (passing) return;
      if (!every) armed.delete(timer);
      fn(...args);
    }, passing ? 2 ** 31 - 1 : t.ms);
    if (passing) timer.unref();
    armed.set(timer, t);
    return timer;
  };
  globalThis[name] = Object.defineProperties(watched, Object.getOwnPropertyDescriptors(real[name]));
}
for (const name of ['clearTimeout', 'clearInterval']) globalThis[name] = (timer) => { armed.delete(timer); return real[name](timer); };
for (const name of ['spawn', 'execFile', 'exec', 'fork']) {
  const start = cp[name];
  cp[name] = Object.defineProperties((...args) => { spawned.push(path.basename(String(args[0]))); return start(...args); }, Object.getOwnPropertyDescriptors(start));
}
// Node does not name a thread among what is going on. The archive's check reads in one, and writes what it read at its end.
const working = new Set();
threads.Worker = class Worker extends threads.Worker {
  constructor(...args) { super(...args); working.add(this); this.once('exit', () => { this.over = true; working.delete(this); }); }
  // One that is kept for the next question, and waits for it, is let go of (the archive's reader): it does nothing.
  ref() { if (!this.over) working.add(this); return super.ref(); }
  unref() { working.delete(this); return super.unref(); }
};
syncBuiltinESMExports();

const moment = (ms) => new Promise((r) => { real.setTimeout(r, ms); });
/** Until no file is being read or written, no program or thread runs and nothing is about to go on. */
async function finished() {
  for (let calm = 0; calm < 3;) {
    await moment(2);
    calm = working.size || process.getActiveResourcesInfo().some((r) => /^(FSReq|FileHandle|ProcessWrap|Immediate)/.test(r)) ? 0 : calm + 1;
  }
}
/** The timer that is due first. When none is set, what ran last may not be over: only after half a second is there none. */
async function first() {
  for (let i = 0; !armed.size && i < 100; i++) await moment(5);
  return [...armed].sort((a, b) => a[1].due - b[1].due)[0] || [];
}

/** Lets hours go by. Says which timers ran and how often, at most `most` in all, and which programs were started. */
export async function pass(hours, { most = 2000 } = {}) {
  passing = true;
  const until = now() + hours * 3600_000, ran = {};
  let times = 0;
  spawned.length = 0;
  await finished();
  while (times < most) {
    const [timer, t] = await first();
    if (!timer || t.due > until) break;
    ahead += Math.max(0, t.due - now());
    if (t.every) t.due = now() + t.ms;
    else { armed.delete(timer); real.clearTimeout(timer); }
    times += 1;
    ran[t.at] = (ran[t.at] || 0) + 1;
    t.fn(...t.args);
    await finished();
  }
  const over = times < most;
  if (over) ahead += Math.max(0, until - now());
  passing = false; // what is still armed never runs now: a test ends with its day, or lets another one pass
  return { ran, times, over, spawned: spawned.splice(0) };
}

/** What is used of memory when what nobody needs is gone. */
export const heap = () => { global.gc?.(); global.gc?.(); return process.memoryUsage().heapUsed; };

if (process.send && process.env.ALEX_STILL) {
  process.on('message', async ({ hours }) => {
    const before = heap(), day = await pass(hours);
    process.send({ ...day, before, after: heap(), now: Date.now() });
  });
  process.channel.unref();
}
