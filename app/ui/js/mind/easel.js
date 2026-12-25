/* A graph out of sight, on which a composition is drawn before anybody sees it, and its picture taken. One at a time: what
   is asked for next waits. It is there while it is needed, and a minute longer. */
import { on } from '../bus.js';
import { h } from '../dom.js';

const PATIENCE = 40_000; // a planet of six thousand things on a slow computer
let stand = null, // { src, frame, ready }
  turn = Promise.resolve(),
  going = 0;

function letGo() {
  stand?.frame.remove();
  stand = null;
}
on('archive:changed', () => (turn = turn.then(letGo))); // its things are not what they were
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
  const ready = new Promise((done, no) => {
    const hear = e => {
      if (e.source !== frame.contentWindow || e.data?.type !== 'graph.ready') return;
      removeEventListener('message', hear);
      done();
    };
    addEventListener('message', hear);
    setTimeout(() => (removeEventListener('message', hear), no(new Error('The graph could not be drawn on this computer.'))), PATIENCE);
  });
  ready.catch(() => {});
  document.body.append(frame);
  return (stand = { src, frame, ready });
}
async function draw(graph, composition, sizes) {
  const src = addressOf(graph),
    { frame, ready } = stand?.src === src && stand.frame.isConnected ? stand : open(src);
  try {
    await ready;
  } catch (e) {
    letGo();
    throw e;
  }
  const page = frame.contentWindow.graph;
  await page.wear(composition);
  // It rests once everything has its place and its name, on a slow computer after many seconds.
  for (const end = performance.now() + PATIENCE / 2; performance.now() < end && !page.resting();) await wait(50);
  await wait(350); // names that fade in
  const out = [];
  for (const how of sizes) out.push(await page.picture(how));
  return out;
}
/** Pictures of a graph wearing a composition, or as it is (null): one for each of sizes, { width, names }. Fails in
    words when the composition cannot be drawn. */
export function pictures(graph, composition, sizes) {
  clearTimeout(going);
  const now = turn.then(() => draw(graph, composition, sizes));
  turn = now.then(
    () => {},
    () => {},
  );
  turn.then(() => {
    clearTimeout(going);
    going = setTimeout(() => (turn = turn.then(letGo)), 60_000);
  });
  return now;
}
