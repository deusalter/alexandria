// What the three suites about agents and the pictures of your graph share: a page on a small archive, and an agent that is a
// stand-in. What it is asked is kept in the page, and says() answers the last question.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi, nav } from '../ui-harness.mjs';
import { keepComposition } from '../../server/compositions.mjs';

export const MADE = { graph: 'cloisonne', title: 'Embers Under Glass', colours: { ember: '#e01404' }, pane: { colour: 'ember' } };
export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const PICTURE = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]).toString('base64');

/** checks({ runner, page, srv, asked, says, shows, painter, direct, until }) says what to look at. kept: Claude Code has painted one before. */
export async function askedFor(checks, { kept = false } = {}) {
  const runner = createRunner(),
    errors = [];
  let srv = null,
    browser = null;
  try {
    srv = await startRealServer();
    await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');
    if (kept) await keepComposition(srv.archiveDir, { composition: MADE, agent: 'claude', wish: 'like the end of a fire', picture: PICTURE });
    browser = await launchBrowser();
    const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const real = window.fetch;
      window.asked = [];
      window.fetch = (url, o) => {
        const to = String(url).split('/api/')[1];
        if (to !== 'compositions/ask' && to !== 'arrange') return real(url, o);
        let line;
        const stream = new ReadableStream({ start: c => (line = c) });
        window.asked.push({ to, ...JSON.parse(o.body) });
        window.says = data => line.enqueue(new TextEncoder().encode(`event: done\ndata: ${JSON.stringify(data)}\n\n`));
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
      };
    });
    await page.route('**/api/agents', r =>
      r.fulfill({ json: { agents: ['claude', 'codex'].map(id => ({ id, installed: true, version: '1' })) } }),
    );
    /** Waits, and says what the page was doing when it took too long. */
    const until = (what, fn, arg) =>
      page.waitForFunction(fn, arg).catch(async e => {
        const seen = await page.evaluate(() => ({
          hash: location.hash,
          asked: window.asked.length,
          foot: document.querySelector('.gfoot-which .gn')?.textContent,
          graph: { ...document.querySelector('#graph-host')?.dataset },
          making: !!document.querySelector('[data-making]'),
          easel: document.querySelector('.easel')?.src.split('graphs/')[1],
          resting: document.querySelector('.easel')?.contentWindow.graph?.resting?.(),
          failed: document.querySelector('.sh-failed')?.textContent,
        }));
        throw new Error(`${what}: ${JSON.stringify(seen)} ${e.message.split('\n')[0]}`);
      });
    const asked = n => until(`question ${n}`, n => window.asked.length === n, n).then(() => page.evaluate(() => window.asked.at(-1)));
    const says = data => page.evaluate(d => window.says(d), data);
    const GRAPH_TITLES = new Set(['Uranographia', 'Cloisonné', 'Murmuration', 'Pixelfield', 'Planet']);
    const shows = async (title, graph) => {
      const isPlain = GRAPH_TITLES.has(title);
      await until(
        `the graph as ${title}`,
        ([t, g, plain]) =>
          location.hash === '#graph' &&
          (plain ? !document.querySelector('.gfoot-which') : document.querySelector('.gfoot-which .gn')?.textContent === t) &&
          document.querySelector(`#graph-host[data-state=ready][data-graph=${g}]`),
        [title, graph, isPlain],
      );
      // all of what it says: at 900 pixels the bar may leave out what was done
      return page.locator('#stamp').evaluate(el => [...el.children].map(c => c.textContent).join('\n'));
    };
    // who painted what the graph wears, at its foot; the bar above says who put it on
    const painter = () => page.locator('.gfoot-which .gn-by').innerText();
    const direct = list => page.evaluate(l => window.alexandria.direct(l), list);

    await checks({ runner, page, srv, asked, says, shows, painter, direct, until });
    must(!errors.length, errors.join(' | '));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}

/** The graph, as Murmuration: what an agent puts on it can be told from what was there. */
export async function atMurmuration({ page, srv, shows }) {
  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`);
  await nav.graph(page, 'Murmuration');
  await shows('Murmuration', 'murmuration');
}
