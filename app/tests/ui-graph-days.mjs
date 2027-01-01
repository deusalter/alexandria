#!/usr/bin/env node
// UI test: the graph through time, #graph/days. It plays from the first day to the last, stops on the one you press and
// says what came on it, finds that day again by its address, and gives the whole graph back when you leave.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startRealServer, launchBrowser, authenticateContext, createRunner, lettersApart } from './ui-harness.mjs';

const PATIENCE = process.env.CI ? 60000 : 20000; // a machine without a graphics card draws slowly
const runner = createRunner(),
  errors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-graph-days-'));
const put = (rel, body) => {
  const file = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
};
const book = (id, title, acquired) => {
  put(`books/${id}/meta.json`, { id, title, author: 'A. Pilot', year: 1850, ...(acquired ? { acquired } : {}) });
  for (const n of [1, 2, 3])
    put(`books/${id}/text/00${n}.json`, {
      id: `t-${id}-${n}`,
      title: `Chapter ${n}`,
      blocks: [{ id: `t-${id}-${n}:1`, kind: 'p', text: `The first words of chapter ${n}.` }],
      footnotes: [],
    });
};
book('w-soundings', 'The Northern Soundings', '2025-03-04');
book('w-datums', 'Harbour Datums', '2025-05-01');
book('w-undated', 'Of No Known Day');
put('memory/yours/2025-04-02-walk.md', '---\ntitle: A walk at low water\n---\n\nThe bar was dry.\n');
put('memory/yours/2025-05-01-fog.md', '---\ntitle: Fog all day\n---\n\nNothing to be seen.\n');
const DAYS = ['2025-03-04', '2025-04-02', '2025-05-01'];

let srv = null,
  browser = null;
try {
  [srv, browser] = await Promise.all([startRealServer({ archiveDir: dir }), launchBrowser()]);
  const open = async (hash, motion = 'reduce') => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 }, reducedMotion: motion });
    await authenticateContext(ctx, srv);
    const page = await ctx.newPage();
    page.setDefaultTimeout(PATIENCE);
    page.on('pageerror', e => errors.push(e.message));
    // Every moment the drawing is told of.
    await page.addInitScript(() => {
      if (window.top === window) return;
      window.moments = [];
      let graph;
      Object.defineProperty(window, 'graph', {
        configurable: true,
        get: () => graph,
        set(g) {
          graph = g;
          let moment = g.moment; // some drawings add it later
          Object.defineProperty(g, 'moment', { configurable: true, enumerable: true, get: () => moment && (at => (moments.push(at), moment(at))), set: f => (moment = f) });
        },
      });
    });
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#${hash}`);
    await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
    return page;
  };
  const date = page => page.textContent('.gd-date');
  const stands = (page, day) => page.waitForFunction(d => location.hash.endsWith(`?d=${d}`), day);
  const names = page => page.locator('.gd-names button').allTextContents();
  const moments = page => page.evaluate(() => document.querySelector('#graph-host iframe').contentWindow.moments);
  // Letters pressed soon after another are taken for typing by the app: a person's next key comes later.
  const key = async (page, k) => {
    await lettersApart(page);
    await page.keyboard.press(k);
  };

  await runner.check('coming to it, it plays; Space stops it on a day and says what came', async () => {
    const page = await open('graph/days', 'no-preference');
    await page.waitForFunction(() => document.querySelector('.gd-play')?.textContent === 'Stop');
    await page.waitForFunction(() => document.querySelector('#graph-host iframe').contentWindow.moments.some(at => at > 0.2 && at < 3));
    await key(page, ' ');
    await page.waitForFunction(() => document.querySelector('.gd-play').textContent === 'Play' && /\?d=/.test(location.hash));
    must((await names(page)).length > 0, 'nothing is said to have come');
    await page.waitForFunction(() => Number.isInteger(document.querySelector('#graph-host iframe').contentWindow.moments.at(-1)));
    await page.context().close();
  });

  await runner.check('another theme goes on from where it was, and a day that is not there is none', async () => {
    const page = await open('graph/days?d=1999-01-01', 'no-preference');
    const now = () => page.evaluate(() => document.querySelector('#graph-host iframe:not([hidden])')?.contentWindow.moments?.filter(at => at !== null) || []);
    await page.waitForFunction(() => document.querySelector('.gd-play')?.textContent === 'Stop');
    must((await page.evaluate(() => location.hash)) === '#graph/days', 'the address keeps a day that is not there');
    let was = 0;
    for (const end = Date.now() + PATIENCE; was < 1 && Date.now() < end; await page.waitForTimeout(25)) was = (await now()).at(-1) || 0;
    must(was >= 1 && was < 3, `it does not play: ${was}`);
    await page.evaluate(() => (window.first = document.querySelector('.gdays')));
    const seen = (await now()).length;
    await key(page, 't');
    await page.waitForFunction(() => document.querySelector('.gdays') && document.querySelector('.gdays') !== window.first && document.querySelector('.gd-date').textContent);
    let next = null;
    for (const end = Date.now() + PATIENCE; next === null && Date.now() < end; await page.waitForTimeout(25)) {
      const list = await now();
      const fresh = list.length >= seen ? list.slice(seen) : list;
      next = fresh.find(at => at !== 0) ?? null;
    }
    must(next >= was, `it was at ${was} and began again at ${next}`);
    await page.context().close();
  });

  const page = await open('graph/days');
  await runner.check('where nothing is to move it stands on the last day, and plays only when asked', async () => {
    await stands(page, DAYS[2]);
    must((await date(page)) === '1 May 2025', `the date: ${await date(page)}`);
    must((await page.textContent('.gd-play')) === 'Play', 'it plays by itself');
    must((await names(page)).join() === 'Harbour Datums,Fog all day', `under the day: ${await names(page)}`);
    must((await moments(page)).at(-1) === 3, `the moment: ${await moments(page)}`);
  });

  await runner.check('one line for each day on which something came; pressing one stands on it', async () => {
    const said = await page.locator('.gd-edge [role=option]').evaluateAll(all => all.map(o => o.getAttribute('aria-label')));
    must(said.join() === '1 May 2025,2 April 2025,4 March 2025', `the days: ${said}`);
    await page.locator('.gd-edge [role=option]').last().click();
    await stands(page, DAYS[0]);
    must((await names(page)).join() === 'The Northern Soundings', `under the day: ${await names(page)}`);
    must((await moments(page)).at(-1) === 1, `the moment: ${await moments(page)}`);
  });

  await runner.check('the arrows go from day to day', async () => {
    await key(page, 'ArrowUp');
    await stands(page, DAYS[1]);
    must((await names(page)).join() === 'A walk at low water', `under the day: ${await names(page)}`);
  });

  await runner.check('what came opens its card, and the day stays', async () => {
    await page.click('.gd-names button');
    await page.waitForFunction(() => /low water/.test(document.querySelector('.gc h2')?.textContent || ''));
    await key(page, 'Escape');
    await page.waitForFunction(() => !document.querySelector('.gc')?.getClientRects().length);
    must((await date(page)) === '2 April 2025', 'another day');
  });

  await runner.check('Home is the last day and End the first, and Space presses what the keyboard is on', async () => {
    await key(page, 'End');
    await stands(page, DAYS[0]);
    await key(page, 'Home');
    await stands(page, DAYS[2]);
    await page.focus('.gd-names button');
    await key(page, ' ');
    await page.waitForFunction(() => /Datums/.test(document.querySelector('.gc h2')?.textContent || ''));
  });

  await runner.check('what is chosen is there on the day: its card goes with it, and what came later shows its own day', async () => {
    await page.locator('.gd-edge [role=option]').last().click();
    await stands(page, DAYS[0]);
    await page.waitForFunction(() => !document.querySelector('.gc')?.getClientRects().length);
    await page.evaluate(() => document.querySelector('#graph-host iframe').contentWindow.postMessage({ type: 'graph.control', op: 'go', id: 'w-datums' }, location.origin));
    await stands(page, DAYS[2]);
    await page.waitForFunction(() => /Datums/.test(document.querySelector('.gc h2')?.textContent || ''));
    await key(page, 'Escape');
    await page.waitForFunction(() => !document.querySelector('.gc')?.getClientRects().length);
    await page.locator('.gd-edge [role=option]').nth(1).click();
    await stands(page, DAYS[1]);
  });

  await runner.check('its address finds the day again', async () => {
    await page.reload();
    await page.waitForSelector('#graph-host[data-state=ready]', { state: 'attached' });
    await page.waitForFunction(() => document.querySelector('.gd-date')?.textContent === '2 April 2025');
    await page.waitForFunction(() => document.querySelector('#graph-host iframe').contentWindow.moments.at(-1) === 2);
  });

  await runner.check('Play goes day by day to the last one and stops there', async () => {
    await page.click('.gd-play');
    await stands(page, DAYS[2]);
    must(
      (await moments(page)).every(at => at === null || Number.isInteger(at)),
      'between two days, though nothing is to move',
    );
    must((await page.textContent('.gd-play')) === 'Play', 'it still plays');
  });

  await runner.check('Escape leaves, and the graph is whole again', async () => {
    await key(page, 'Escape');
    await page.waitForFunction(() => location.hash === '#graph');
    must(!(await page.locator('.gdays').count()), 'the days are still there');
    must((await moments(page)).at(-1) === null, 'it still looks back');
  });

  await runner.check('how long a day plays: a full one longer than a quiet one, all of them neither a blink nor for ever', async () => {
    const [few, many, order] = await page.evaluate(async () => {
      const { cameOn, pace } = await import('/ui/js/mind/graph-days.js');
      const sum = list => list.reduce((a, b) => a + b, 0),
        thing = (id, type, cluster, weight) => ({ id, type, cluster, weight });
      return [
        pace([1, 40, 1]),
        sum(pace(Array(2000).fill(3))),
        cameOn([thing('c', 'chapter', 0, 9), thing('n', 'note', 1, 1), thing('w', 'work', 0, 1), thing('m', 'note', 1, 5), thing('h', 'hypothesis', 1, 9)]).map(n => n.id),
      ];
    });
    must(few[1] > few[0] * 2, `a full day: ${few}`);
    must(few[0] + few[1] + few[2] >= 7 && many <= 45.001, `all of them: ${few}, ${many}`);
    must(order.join() === 'w,m,n,h', `the order: ${order}`);
  });

  await runner.check('a day has the room its strip leaves free, and none of its names is cut through', async () => {
    for (const name of ['Rope', 'Tar', 'Rain', 'Gulls', 'Oars']) put(`memory/yours/2025-04-02-${name}.md`, `---\ntitle: ${name}\n---\n\nA line.\n`);
    await srv.stop(false);
    srv = await startRealServer({ archiveDir: dir });
    const page = await open('graph/days?d=2025-04-02');
    const said = count => page.waitForFunction(n => {
      const box = document.querySelector('.gdays .eg-beneath'), names = box?.querySelectorAll('.gd-names button').length;
      return (n ? names === n && !box.querySelector('.gd-more') : names && names < 6 && box.querySelector('.gd-more')?.textContent === `and ${6 - names} more`) && box.scrollHeight <= box.clientHeight + 1;
    }, count);
    await said(6);
    await page.setViewportSize({ width: 1000, height: 460 });
    await said(0);
    await page.setViewportSize({ width: 1000, height: 640 });
    await said(6);
    await page.context().close();
  });

  await runner.check('with no known day it says so, and there is nothing to play', async () => {
    fs.rmSync(path.join(dir, 'memory'), { recursive: true });
    for (const id of ['w-soundings', 'w-datums']) {
      const file = path.join(dir, 'books', id, 'meta.json'),
        { acquired: _acquired, ...meta } = JSON.parse(fs.readFileSync(file, 'utf8'));
      fs.writeFileSync(file, JSON.stringify(meta));
    }
    await srv.stop(false);
    srv = await startRealServer({ archiveDir: dir });
    const page = await open('graph/days');
    await page.waitForFunction(() => document.querySelector('.gd-date')?.textContent === 'No days yet');
    must(!(await page.isVisible('.gd-play')), 'it can be played');
    await page.context().close();
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop(false);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
