#!/usr/bin/env node
// UI test: agents and the pictures of your graph, asked for in words (graph.compose and graph.wear, ui/js/hand.js). You see it
// painted, your graph wears it, signed; Step back gives back what you had, and what you choose yourself comes first.
// The agent is a stand-in; the graphs, the server and the files are real.
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const MADE = { graph: 'cloisonne', title: 'Embers Under Glass', colours: { ember: '#e01404' }, pane: { colour: 'ember' } };

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  // The agent's words: what it is asked is kept here, and says() answers the last question.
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
  const shows = async (title, graph) => {
    await until(
      `the graph as ${title}`,
      ([t, g]) =>
        location.hash === '#graph' &&
        document.querySelector('.gfoot-which .gn')?.textContent === t &&
        document.querySelector(`#graph-host[data-state=ready][data-graph=${g}]`),
      [title, graph],
    );
    // all of what it says: at 900 pixels the bar may leave out what was done
    return page.locator('#stamp').evaluate(el => [...el.children].map(c => c.textContent).join('\n'));
  };
  // who painted what the graph wears, at its foot; the bar above says who put it on
  const painter = () => page.locator('.gfoot-which .gn-by').innerText();
  const direct = list => page.evaluate(l => window.alexandria.direct(l), list);

  await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`).then(() => page.reload());
  await page.click('.gfoot-which');
  await page.click('.mind-menu >> text=Murmuration');
  await shows('Murmuration', 'murmuration');

  await runner.check('asked in words, an agent paints the graph while you look, and the graph wears it, signed', async () => {
    await page.click('.gfoot-which'); // the menu takes the focus out of the graph
    await page.keyboard.press('Escape');
    await page.waitForTimeout(760);
    await page.keyboard.press('@');
    await page.fill('.dl-line', 'like the end of a fire');
    await page.keyboard.press('Enter');
    const first = await asked(1);
    must(first.to === 'arrange' && first.state.supportedVerbs.includes('graph.compose'), 'it is not told that it can paint');
    await says({
      say: 'I will paint it.',
      scope: 'shell',
      do: [{ verb: 'graph.compose', target: {}, params: { graph: 'cloisonne', wish: 'like the end of a fire' } }],
    });
    await page.click('.sh-blank >> text=Send it');
    const second = await asked(2);
    must(
      second.to === 'compositions/ask' && second.wish === 'like the end of a fire' && second.graph === 'cloisonne',
      JSON.stringify(second).slice(0, 200),
    );
    must(
      (await page.evaluate(() => location.hash)) === '#graph/pictures' && (await page.locator('[data-making]').count()),
      'you do not see it painted',
    );
    await says({ composition: MADE });
    await asked(3);
    await says({ done: true });
    must(/Claude Code[\s\S]*Step back/.test(await shows(MADE.title, 'cloisonne')), 'it is not signed');
    must((await painter()) === 'Claude Code', `painted by ${await painter()}`);
  });

  await runner.check('Step back gives you the graph you had, where you asked', async () => {
    await page.evaluate(() => window.alexandria.stepBack());
    must(!/Step back/.test(await shows('Murmuration', 'murmuration')), 'it is still signed');
  });

  await runner.check('an agent puts one on that is kept, not one that is not there; what you choose comes before it', async () => {
    const [no] = await direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'nothing-of-the-kind' } }]);
    must(no.status === 'refused' && /no such picture/.test(no.why), JSON.stringify(no));
    // Also at the moment when something else is written to the archive, and the pictures are being read again.
    const [yes] = await page.evaluate(async () => {
      (await import('/ui/js/bus.js')).emit('archive:changed', { changes: [] });
      return window.alexandria.direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'embers-under-glass' } }]);
    });
    must(yes.status === 'applied', JSON.stringify(yes));
    const bar = await shows(MADE.title, 'cloisonne');
    must(/Codex\s*put on “Embers/.test(bar), `it is not signed by who put it on, or signed as if Codex had painted it: ${bar}`);
    must((await painter()) === 'Claude Code', `Codex put it on, and ${await painter()} is said to have painted it`);
    const covered = await page.evaluate(() => {
      const [t, f] = ['#toast', '.gfoot'].map(q => document.querySelector(q).getBoundingClientRect());
      return t.height > 0 && t.bottom > f.top;
    });
    must(!covered, 'what is said lies over the foot');
    await page.mouse.move(2, 2);
    await page.waitForFunction(() => document.getElementById('toast').hidden);
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Cloisonné');
    must(!/Step back/.test(await shows('Cloisonné', 'cloisonne')), 'your choice is still signed');
  });

  await runner.check('a look out of the graph’s own list takes the picture off, and Step back puts it on again', async () => {
    await direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'embers-under-glass' } }]);
    await shows(MADE.title, 'cloisonne');
    const light = target =>
      direct([{ agent: 'claude-code', verb: 'graph.direct', params: { list: [{ verb: 'light', target, params: { weather: 'rain' } }] } }]);
    await light({ motif: 'nobody' }); // the graph refuses it, and it stays on
    await page.waitForFunction(() => window.alexandria.log.at(-1).status === 'refused');
    await shows(MADE.title, 'cloisonne');
    await light({ all: true });
    await shows('Cloisonné', 'cloisonne');
    await page.waitForFunction(() => window.alexandria.log.at(-1).status !== 'sent');
    await page.evaluate(() => window.alexandria.stepBack());
    await shows(MADE.title, 'cloisonne');
  });

  await runner.check('asked to change the one it wears, an agent is given that one', async () => {
    const n = await page.evaluate(() => window.asked.length);
    await direct([{ agent: 'claude-code', verb: 'graph.compose', params: { graph: 'cloisonne', wish: 'colder', change: true } }]);
    const { from, wish } = await asked(n + 1);
    must(from === 'embers-under-glass' && wish === 'colder', `${from}, ${wish}`);
    await page.click('.sh-stop');
    await page.goBack();
    await shows(MADE.title, 'cloisonne');
  });

  await runner.check('a look an agent gave to one graph does not keep you from another', async () => {
    const choose = async name => {
      await page.click('.gfoot-which');
      await page.click(`.mind-menu >> text=${name}`);
      return shows(name, name === 'Cloisonné' ? 'cloisonne' : 'murmuration');
    };
    await choose('Cloisonné');
    await direct([
      {
        agent: 'claude-code',
        verb: 'graph.direct',
        params: { list: [{ verb: 'light', target: { all: true }, params: { weather: 'rain' } }] },
      },
    ]);
    await page.waitForFunction(() => window.alexandria.log.at(-1).status !== 'sent');
    must((await page.evaluate(() => window.alexandria.log.at(-1).status)) === 'applied', 'the graph refuses it');
    await choose('Murmuration');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#graph`); // without “fresh”, which forgets
    await shows('Murmuration', 'murmuration');
    must(/Step back/.test(await choose('Cloisonné')), 'the look it gave has gone from its graph');
    await choose('Murmuration');
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.click('.pictures[data-ready] .sh[data-here] >> text=Wear');
    must(!/Step back/.test(await shows(MADE.title, 'cloisonne')), 'what you put on is signed by an agent');
  });

  await runner.check('thrown away, a picture an agent put on is off the graph, and Undo puts it on', async () => {
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Murmuration');
    await direct([{ agent: 'codex', verb: 'graph.wear', params: { id: 'embers-under-glass' } }]);
    must(/Step back/.test(await shows(MADE.title, 'cloisonne')), 'it is not signed');
    await page.evaluate(() => (location.hash = '#graph/pictures'));
    await page.waitForSelector('.pictures[data-ready]');
    await page.waitForTimeout(760);
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => /is in the trash/.test(document.getElementById('toast').textContent));
    await page.evaluate(() => (location.hash = '#graph'));
    // The foot says so before the graph is drawn.
    await until('Murmuration at the foot', () => document.querySelector('.gfoot-which .gn')?.textContent === 'Murmuration');
    must(!/Step back/.test(await page.locator('#stamp').innerText()), 'its agent still signs it');
    await page.evaluate(() => document.querySelector('#toast button').click()); // on a slow machine the word has gone by now
    await shows(MADE.title, 'cloisonne');
  });

  await runner.check('from the Library, an agent knows what is kept, and can put it on', async () => {
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Murmuration');
    await page.goto(`${srv.baseUrl}/ui/index.html?nohint#library`).then(() => page.reload());
    await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
    // The app reads them by itself a moment after it has begun. (waitForFunction does not wait for what is promised.)
    const known = () => page.evaluate(async () => (await import('/ui/js/mind/compositions.js')).known().map(c => c.id));
    for (const end = Date.now() + 30000; Date.now() < end && !(await known()).length;) await page.waitForTimeout(100);
    await page.waitForTimeout(760);
    await page.keyboard.press('@');
    await page.fill('.dl-line', 'paint my graph like the sea');
    await page.keyboard.press('Enter');
    const { to, state } = await asked(1);
    must(
      to === 'arrange' && state.pictures?.[0].id === 'embers-under-glass',
      `${to}: ${JSON.stringify(state.pictures)}, and kept are ${await known()}`,
    );
    await says({
      say: 'This one is of the sea.',
      scope: 'shell',
      do: [{ verb: 'graph.wear', target: {}, params: { id: 'embers-under-glass' } }],
    });
    must(/Step back/.test(await shows(MADE.title, 'cloisonne')), 'it is not put on');
  });

  await runner.check(
    'asked while you look at another picture, you are asked first in the middle of the window, and it is signed Codex',
    async () => {
      await page.evaluate(() => (location.hash = '#graph/pictures'));
      await page.waitForSelector('.pictures[data-ready] .sh[data-here]:not(.sh-blank)');
      const before = await page.evaluate(() => window.asked.length);
      await direct([{ agent: 'codex', verb: 'graph.compose', params: { graph: 'cloisonne', wish: 'low water' } }]);
      await page.waitForFunction(() => document.activeElement?.matches('.sh-blank .mbt.main')); // Codex has not seen your graph before
      const at = await page.evaluate(() => {
        const b = document.activeElement.getBoundingClientRect();
        return [b.left, b.right, innerWidth, !!document.activeElement.closest('.sh[data-here]')];
      });
      must(at[0] >= 0 && at[1] <= at[2] && at[3], `“Send it” stands at ${at}`);
      await page.keyboard.press('Enter');
      const ask = await asked(before + 1);
      must(ask.to === 'compositions/ask' && ask.agent === 'codex', `asked ${JSON.stringify(ask).slice(0, 160)}`);
      await says({ composition: { ...MADE, title: 'Low Water' } });
      await asked(before + 2);
      await says({ done: true });
      const bar = await shows('Low Water', 'cloisonne');
      must(/^\s*Codex[\s\S]*Step back/.test(bar), `the bar says ${bar}`); // who laid something here before is named after it
      must((await painter()) === 'Codex', `painted by ${await painter()}`);
    },
  );

  await runner.check('a graph there is not is refused in words', async () => {
    const [r] = await direct([{ agent: 'codex', verb: 'graph.compose', params: { graph: 'cartography', wish: '' } }]);
    must(r.status === 'refused' && /cannot be painted. These can: Planet, Uranographia/.test(r.why), JSON.stringify(r));
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
