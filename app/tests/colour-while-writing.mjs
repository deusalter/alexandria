// Simulate the painting queue, with each frame and worker reply under the
// test's control. The real artwork is checked by the browser suites.
import assert from 'node:assert/strict';

let now = 0;
const frames = [], timers = new Map(), listeners = new Map(), sent = [];
const input = (type = 'input') => listeners.get(type)({ type, target: { closest: selector => selector === '.writing-page' } });
const frame = () => { now += 16; for (const f of frames.splice(0)) f(now); };
const advance = ms => {
  now += ms;
  for (const [fn, when] of [...timers]) if (when <= now) {
    timers.delete(fn);
    fn();
  }
};
globalThis.location = { hash: '#studio/estuary/01' };
globalThis.document = { getElementById: () => null };
globalThis.addEventListener = (type, listener) => listeners.set(type, listener);
globalThis.requestAnimationFrame = cb => frames.push(cb);
globalThis.performance = { now: () => now };
globalThis.setTimeout = (fn, ms) => { timers.set(fn, now + ms); return fn; };
globalThis.clearTimeout = fn => timers.delete(fn);
globalThis.Worker = class {
  postMessage(job) { sent.push({ job, worker: this }); }
};

const { Wash } = await import('../ui/themes/mordant/wash.js');
input();
Wash.away(['edge'], () => {});
frame(); frame();
advance(410);
assert.equal(sent.length, 0, 'typing before the first job protects the next frame');
input();
advance(600);
assert.equal(sent.length, 0, 'typing again keeps the queue quiet');
advance(400);
assert.deepEqual(sent.map(x => x.job.all), [['edge']]);
const first = sent[0];
assert.equal(first.job.writing, true, 'resume the wash in smaller pieces');
const cancel = Wash.away(['old page'], () => {});
Wash.away(['new page'], () => {});
input();
first.worker.onmessage({ data: { n: first.job.n, pictures: [] } });
frame();
cancel();
advance(960);
assert.equal(sent.length, 1, 'a completed job does not start the next one while typing');
advance(24);
assert.deepEqual(sent.map(x => x.job.all), [['edge'], ['new page']], 'resume with the work still needed');
const reply = () => {
  const { worker, job } = sent.at(-1);
  worker.onmessage({ data: { n: job.n, pictures: [] } });
};
Wash.away(['shelf'], () => {});
input('keydown');
reply();
frame();
assert.equal(sent.length, 2, 'a key alone holds the next job');
location.hash = '#library';
Wash.arrive();
frame();
advance(234);
assert.equal(sent.length, 3, 'leaving replaces the longer writing timer');
assert.equal(sent.at(-1).job.writing, false, 'the shelf uses its usual strips');
for (const hash of ['#studio', '#studio/estuary/01']) {
  location.hash = hash;
  Wash.arrive();
  Wash.away([hash], () => {});
  reply();
  frame();
  advance(983);
  assert.notEqual(sent.at(-1).job.all[0], hash, 'a warm worker gives Studio a second');
  advance(1);
  assert.equal(sent.at(-1).job.all[0], hash);
}
console.log('failed: 0');
