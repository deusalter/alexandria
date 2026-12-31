#!/usr/bin/env node
// UI test: what holds in every graph, whatever an agent composes (ui/graphs/composed.js). The thing you have chosen stands
// out, also where the agent gave it the colour it lies on and said that it is not there. And a book's, yours and an agent's
// can be told apart in a grey picture, by how the thing is drawn or by how its name is written. The ring around what you
// have chosen lies over your notes too.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';
import { seedNotesGraphFixture } from './helpers/notes-graph-fixture.mjs';

const SIZE = { width: 560, height: 360 };
const GREY = '#4c4c4c';
// everything in one colour, and what can be left out or made small is
const HIDDEN = {
  planet: { land: { colour: GREY, shade: '0' }, sea: { colour: GREY, shade: '0' }, sky: { colour: GREY } },
  murmuration: { sky: { colour: GREY }, bird: { colour: GREY, seen: '0', size: '0.3' } },
  celestial: { sky: { colour: GREY }, star: { colour: GREY, seen: '0', size: '0.3' }, figure: { seen: '0', fill: '0' } },
  pixelfield: { plate: { colour: GREY }, thing: { colour: GREY, size: '0.3' }, dust: { seen: '0' } },
  cloisonne: { pane: { colour: GREY }, ground: { colour: GREY }, lead: { colour: GREY } },
};
const FLAT = {
  planet: { land: { colour: '#c8c2b0' }, sea: { colour: '#2a3342' }, sky: { colour: '#101010' } },
  murmuration: { sky: { colour: '#202020' }, bird: { colour: '#e0e0e0' } },
  celestial: { sky: { colour: '#202020' }, star: { colour: '#e0e0e0' }, figure: { seen: '0', fill: '0' } },
  pixelfield: { plate: { colour: '#202020' }, thing: { colour: '#e0e0e0' }, dust: { seen: '0' } },
  cloisonne: { pane: { colour: '#909090' }, ground: { colour: '#404040' } },
};
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null,
  desk = null; // a page that measures pictures

/** The graph wearing this, with the same one thing chosen in it, which is a book's, yours or an agent's: { shot, at }; and
    bare: the same without the ring. id: another thing, as it is. */
async function chosen(name, made, whose, id) {
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
  // One thing out of a book becomes a memory of one of the three. Everything else stays as it is.
  if (id) await page.addInitScript(id => (window.theOne = id), id);
  else
    await page.route('**/api/corpus.js*', async r => {
      const from = await r.fetch({ headers: { ...r.request().headers(), 'X-Alexandria-Token': srv.token } }); // its ticket is for a page alone
      await r.fulfill({
        response: from,
        body: `${await from.text()}
;(() => { const A = self.ALEXANDRIA, make = A.makeGraph;
  Object.defineProperty(A, 'makeGraph', { configurable: true, writable: true, value: o => {
    const g = make.call(A, o), n = g.nodes.find(n => self.theOne ? (n.ref || n.id) === self.theOne : !['work', 'author', 'motif', 'memory'].includes(n.type) && g.edges.some(e => g.nodes[e.source] === n || g.nodes[e.target] === n));
    if (n) Object.assign(n, { type: 'memory', provenance: '${whose}', label: 'The tide table' }), (self.theOne = n.ref || n.id);
    return g; } }); })();`,
      });
    });
  try {
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0&hour=12`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady && window.graph?.wear);
    must((await page.evaluate(m => window.graph.wear(m).catch(e => e.message), { graph: name, ...made })) === true, 'it was not worn');
    const rests = () => page.waitForFunction(() => document.fonts.status === 'loaded' && window.graph.resting());
    await rests();
    const id = await page.evaluate(() => (window.postMessage({ type: 'graph.control', op: 'go', id: window.theOne }, '*'), window.theOne));
    must(id, 'there is no such thing in the archive');
    await page.waitForFunction(id => window.graph.lit()[0]?.id === id, id);
    let last = null;
    for (let i = 0; i < 60; i++) {
      if (i > 0) await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      if (i > 2) await page.waitForTimeout(40);
      await rests();
      const next = await page.screenshot();
      if (last?.equals(next)) break;
      last = next;
    }
    const at = await page.evaluate(() => {
      const A = window.ALEXANDRIA.makeGraph({});
      return window.graph.at(A.nodes.findIndex(n => (n.ref || n.id) === window.theOne));
    });
    must(at, 'what was chosen is not in the window');
    must(!errors.length, errors.join(' | '));
    await page.addStyleTag({ content: '.here { visibility: hidden }' });
    return { shot: last.toString('base64'), at, bare: (await page.screenshot()).toString('base64') };
  } finally {
    await context.close();
  }
}

/** The light of a picture, 0 to 255, in a square of so many pixels each way around a place. */
const light = ({ shot, at }, half) =>
  desk.evaluate(
    async ([base64, [x, y], half]) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob()),
        n = 2 * half + 1,
        pen = new OffscreenCanvas(n, n).getContext('2d');
      pen.drawImage(image, half - Math.round(x), half - Math.round(y));
      const d = pen.getImageData(0, 0, n, n).data;
      return Array.from({ length: n * n }, (_, i) => d[4 * i] * 0.2126 + d[4 * i + 1] * 0.7152 + d[4 * i + 2] * 0.0722);
    },
    [shot, at, half],
  );

async function standsOut(name) {
  const half = 60,
    n = 2 * half + 1,
    all = await light(await chosen(name, HIDDEN[name], 'book'), half),
    ground = all.toSorted((a, b) => a - b)[all.length >> 1];
  // In how many directions from it something stands within 24 pixels that is far from the ground in light.
  let ways = 0;
  for (let k = 0; k < 24; k++) {
    const [c, s] = [Math.cos((k * Math.PI) / 12), Math.sin((k * Math.PI) / 12)];
    let most = 0;
    for (let r = 0; r <= 24; r++) most = Math.max(most, Math.abs(all[Math.round(half + r * s) * n + Math.round(half + r * c)] - ground));
    if (most > 60) ways++;
  }
  must(ways >= 8, `it is seen in ${ways} of 24 directions`);
}

/** All of the ring around a note is seen, and not only what comes out from under the page your notes lie on. */
async function ringed(name) {
  const { shot, at, bare } = await chosen(name, HIDDEN[name], 'human', 'note:Navigation/Soundings.md'),
    half = 20,
    n = 2 * half + 1,
    [on, off] = await Promise.all([light({ shot, at }, half), light({ shot: bare, at }, half)]);
  let ways = 0;
  for (let k = 0; k < 24; k++) {
    const [c, s] = [Math.cos((k * Math.PI) / 12), Math.sin((k * Math.PI) / 12)];
    let most = 0;
    for (let r = 11; r <= 17; r++) {
      const i = Math.round(half + r * s) * n + Math.round(half + r * c);
      most = Math.max(most, Math.abs(on[i] - off[i]));
    }
    if (most > 30) ways++;
  }
  must(ways >= 22, `it is seen in ${ways} of 24 directions`);
}

async function toldApart(name) {
  const [book, yours, agent, again] = await Promise.all(
    ['book', 'human', 'claude', 'book'].map(async whose => light(await chosen(name, FLAT[name], whose), 40)),
  );
  const far = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length,
    same = far(book, again),
    apart = [far(book, yours), far(book, agent), far(yours, agent)];
  must(same < 0.4, `the same thing twice is not drawn alike: ${same}`);
  // A mark of seventeen pixels against the same mark filled in every other pixel makes 1.4; nothing at all makes under 0.4.
  must(Math.min(...apart) > 1.2, `book and yours, book and agent, yours and agent: ${apart.map(v => v.toFixed(2))}`);
}

try {
  const launching = launchBrowser();
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'two.epub');
  browser = await launching;
  desk = await (await browser.newContext()).newPage();
  for (const name of Object.keys(HIDDEN)) {
    await runner.check(`${name}: what you have chosen stands out, whatever it wears`, () => standsOut(name));
    await runner.check(`${name}: a book's, yours and an agent's are told apart without colour`, () => toldApart(name));
  }
  await seedNotesGraphFixture(srv.archiveDir);
  // the window has its own way: gold in the lead around the pane
  for (const name of Object.keys(HIDDEN).filter(name => name !== 'cloisonne'))
    await runner.check(`${name}: the ring lies over your notes`, () => ringed(name));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
