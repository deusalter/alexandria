/* A graph out of sight, on which a composition is drawn before anybody sees it, and its picture taken. One at a time: what
   is asked for next waits, but not for one that only hangs on a wall. It is there while it is needed, and a minute longer. */
import { on } from '../bus.js';
import { h } from '../dom.js';

const PATIENCE = 40_000; // a planet of six thousand things on a slow computer
let stand = null, // { src, frame, ready, loaded }
  now = null, // the one that is being drawn
  old = false, // the archive has changed since then: the things on the stand are not what they were
  going = 0;
const queue = []; // asked for and not begun: { graph, composition, sizes, hangs, signal, done, no }

function letGo() {
  stand?.frame.remove();
  stand = null;
  old = false;
}
on('archive:changed', () => (now ? (old = true) : letGo()));
const wait = ms => new Promise(done => setTimeout(done, ms));

// Pixelfield has a plate for the day and one for the night (places/graph.js).
const addressOf = graph =>
  `graphs/${graph}/index.html?embed=1&hosted=1&calm=0${graph === 'pixelfield' && document.documentElement.dataset.light === 'night' ? '&theme=night' : ''}`;
function open(src) {
  letGo();
  const width = Math.min(1600, window.screen.width); // as large as you could see it, and no larger
  const frame = h('iframe', {
    class: 'easel',
    width,
    height: width / 1.6,
    src,
    tabindex: '-1',
    'aria-hidden': 'true',
  });
  const rec = { src, frame, ready: null, loaded: false };
  rec.ready = new Promise((done, no) => {
    const hear = e => {
      if (e.source !== frame.contentWindow || e.data?.type !== 'graph.ready') return;
      removeEventListener('message', hear);
      rec.loaded = true;
      done();
    };
    addEventListener('message', hear);
    setTimeout(() => (removeEventListener('message', hear), no(new Error('The graph could not be drawn on this computer.'))), PATIENCE);
  });
  rec.ready.catch(() => stand?.frame === frame && letGo());
  document.body.append(frame);
  return (stand = rec);
}
const LEFT = Symbol('left'); // why one was not drawn to its end: it was stopped, or another goes first
async function draw(it) {
  it.src = addressOf(it.graph);
  const left = new Promise((_, no) => (it.leave = () => no(LEFT))),
    or = what => Promise.race([what, left]);
  const { frame, ready } = stand?.src === it.src && stand.frame.isConnected ? stand : open(it.src);
  await or(ready);
  try { frame.contentWindow?.postMessage({ type: 'graph.control', op: 'sleep', on: false }, '*'); } catch {}
  const page = frame.contentWindow.graph;
  await or(page.wear(it.composition));
  // It rests once everything has its place and its name, on a slow computer after many seconds.
  for (const end = performance.now() + PATIENCE / 2; performance.now() < end && !page.resting();) await or(wait(50));
  if (it.sizes.some(how => how.names !== false)) await or(wait(350)); // names that fade in
  const out = [];
  for (const how of it.sizes) out.push(await or(page.picture(how)));
  return out;
}
const stopped = () => new Error('Stopped.');
async function work() {
  if (now) return;
  clearTimeout(going);
  while (queue.length) {
    const first = queue.findIndex(it => !it.hangs);
    [now] = queue.splice(Math.max(0, first), 1);
    if (old) letGo();
    try {
      now.done(await draw(now));
    } catch (e) {
      if (e !== LEFT) now.no(e);
      else if (now.signal?.aborted) {
        if (!stand?.loaded) letGo(); // do not leave a half-loaded WebGL graph churning behind a scroll
        now.no(stopped());
      } else queue.unshift(now); // drawn after the one it was left for
    }
  }
  now = null;
  if (old) letGo();
  else if (stand?.loaded) try { stand.frame.contentWindow?.postMessage({ type: 'graph.control', op: 'sleep', on: true }, '*'); } catch {}
  going = setTimeout(letGo, 60_000);
}
/** Pictures of a graph wearing a composition, or as it is (null): one for each of sizes, { width, names }. Fails in
    words when the composition cannot be drawn. hangs: it is only to be looked at, and waits while somebody needs another;
    signal: when that is stopped, what comes next does not wait for it. */
export function pictures(graph, composition, sizes, { hangs = false, signal = null } = {}) {
  return new Promise((done, no) => {
    if (signal?.aborted) return no(stopped());
    const it = { graph, composition, sizes, hangs, signal, done, no };
    signal?.addEventListener(
      'abort',
      () => {
        const i = queue.indexOf(it);
        if (it === now) it.leave();
        else if (i >= 0) (queue.splice(i, 1), no(stopped()));
      },
      { once: true },
    );
    queue.push(it);
    if (now?.hangs && !hangs && now.src !== addressOf(graph)) now.leave();
    work();
  });
}
