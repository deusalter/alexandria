// Read before the app's own server (node --import): it counts what the server has started and not finished, and says so
// when it is asked over IPC. What is counted is described in still.mjs.
import cp from 'node:child_process';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { syncBuiltinESMExports } from 'node:module';

const armed = new Map(); // timer → { every, ms, at }
const ran = []; // what ran: { t, at }
const spawned = [];
const where = () => {
  const line = new Error().stack.split('\n').slice(3).find((l) => /[\\/]server[\\/]/.test(l) && !/still-server/.test(l));
  return line ? line.replace(/\\/g, '/').replace(/^.*\/server\//, 'server/').replace(/\)?$/, '') : '';
};

for (const every of [false, true]) {
  const name = every ? 'setInterval' : 'setTimeout', real = globalThis[name];
  const watched = (fn, ms, ...rest) => {
    const at = where();
    const timer = real((...args) => {
      if (!every) armed.delete(timer);
      ran.push({ t: Date.now(), at });
      return fn(...args);
    }, ms, ...rest);
    armed.set(timer, { every, ms: Number(ms) || 0, at });
    return timer;
  };
  globalThis[name] = Object.defineProperties(watched, Object.getOwnPropertyDescriptors(real));
}
for (const name of ['clearTimeout', 'clearInterval']) {
  const real = globalThis[name];
  globalThis[name] = (timer) => { armed.delete(timer); return real(timer); };
}
for (const name of ['spawn', 'execFile', 'exec', 'fork']) {
  const real = cp[name];
  cp[name] = Object.defineProperties((...args) => { spawned.push(path.basename(String(args[0]))); return real(...args); }, Object.getOwnPropertyDescriptors(real));
}
syncBuiltinESMExports();

process.on('message', (asked) => {
  if (asked !== 'what goes on') return;
  if (global.gc) { global.gc(); global.gc(); }
  const cpu = process.cpuUsage(), { heapUsed, rss } = process.memoryUsage();
  process.send({
    now: Date.now(), armed: [...armed.values()], ran: ran.splice(0), spawned: spawned.splice(0),
    cpuMs: (cpu.user + cpu.system) / 1000, turns: performance.nodeTiming.uvMetricsInfo?.loopCount ?? null, heapUsed, rss,
  });
});
process.channel?.unref();
