#!/usr/bin/env node
// UI test: a composition an agent made (ui/graphs/composed.js) is worn by the graphs and taken off again. Worn, it is what
// was asked for; for whoever asked for no movement it stands still; one that is refused changes nothing; of two asked for at
<<<<<<< HEAD
// once the last is worn; and without it the graph is exactly as it was.
import { PARTS } from '../ui/graphs/composed.js';
=======
// once the last is worn; and without it the graph is exactly as it was. A face that comes late moves no name.
>>>>>>> mind/as-it-was
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const MADE = {
  planet: [
    { land: { colour: '#c8a030', light: '0.6' }, sea: { colour: 'mix(#7a1030, #a01840, wave(time))' }, sky: { colour: '#5a0a24' } },
    { land: { colour: '#e8e4d8' }, sea: { colour: '#1c6a58' }, sky: { colour: '#0c4a3c' }, thing: { rise: '1 + ties' } },
  ],
  cloisonne: [
    { pane: { colour: 'mix(#c03050, #a02040, wave(time))', light: '0.4' }, ground: { colour: '#701028' }, behind: { colour: '#ffb0c0' } },
    { pane: { colour: '#20a080' }, ground: { colour: '#0a4a3c' }, lead: { colour: '#c0b070' } },
  ],
  murmuration: [
    { sky: { colour: 'mix(#7a1030, #a01840, wave(time * 0.5))' }, bird: { colour: '#ffd080', light: '1' } },
    {
      colours: { _far__off: '#0c6a50' },
      names: { __deep: '1 + age', a__b: '__deep' },
      sky: { colour: '_far__off' },
      bird: { colour: '#101418', size: 'a__b' },
      ties: { colour: 'agent ? #ffffff : #c0ffe0', seen: 'strength' },
    },
  ],
  celestial: [
    { sky: { colour: 'mix(#7a1030, #a01840, wave(time))' }, star: { colour: '#ffd080', light: '1' }, figure: { colour: '#ff8060' } },
    { sky: { colour: '#0c6a50' }, star: { colour: '#101418', size: '1 + age' }, chart: { colour: '#c0f0d0' } },
  ],
  pixelfield: [
    { plate: { colour: 'land > dither ? #c03050 : mix(#7a1030, #a01840, wave(time))' }, thing: { colour: '#ffd080', light: '1' } },
    { plate: { colour: '#0c6a50' }, thing: { colour: '#101418', size: '1 + age' }, dust: { seen: '0' } },
  ],
};
/** A composition that says everything that can be said about a graph, out of everything that is true there. */
const whole = name =>
  Object.fromEntries(
    Object.entries(PARTS[name]).map(([part, p]) => {
      const all = Object.keys(p.knows).join(' + ') || '0.5';
      return [
        part,
        Object.fromEntries(
          Object.entries(p.gives).map(([k, [kind]]) => [k, kind === 'colour' ? `lch(0.5, 0.1, 0.01 * (${all}))` : `0.05 * (${all})`]),
        ),
      ];
    }),
  );
const SIZE = { width: 420, height: 280 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null,
  desk = null; // a page that compares pictures

/** How far two pictures are from each other on average (0 to 255), and the middle colour of the second. */
const compare = (a, b) =>
  desk.evaluate(
    async pair => {
      const read = async base64 => {
        const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob()),
          pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
        pen.drawImage(image, 0, 0);
        return pen.getImageData(0, 0, image.width, image.height).data;
      };
      const [one, two] = await Promise.all(pair.map(read)),
        mean = [0, 0, 0];
      let apart = 0;
      for (let i = 0; i < two.length; i += 4)
        for (const k of [0, 1, 2]) {
          apart += Math.abs(one[i + k] - two[i + k]);
          mean[k] += two[i + k];
        }
      return { apart: apart / (two.length * 0.75), mean: mean.map(v => v / (two.length / 4)) };
    },
    [a, b].map(p => p.toString('base64')),
  );

/** Does something with one of the graphs, where it is that hour of the day. */
async function on(name, work, { hour = 12, before = null } = {}) {
  const east = ((hour - new Date().getUTCHours() + 36) % 24) - 12,
    timezoneId = `Etc/GMT${east > 0 ? '-' : '+'}${Math.abs(east)}`;
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce', timezoneId });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
  try {
    await before?.(page);
    await page.goto(`${srv.baseUrl}/ui/graphs/${name}/index.html?embed=1&hosted=1&calm=0.2`, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.isReady && window.graph?.wear);
    const wear = made => page.evaluate(m => window.graph.wear(m).catch(e => e.message), made && { graph: name, ...made });
    // The picture once the graph says that it rests. Two alike would not do: on a busy computer nothing may have come yet between them.
    const rests = () => page.waitForFunction(() => document.fonts.status === 'loaded' && window.graph.resting());
    const picture = async () => {
      await rests();
      let last = await page.screenshot();
      for (let i = 0; i < 60; i++) {
        await page.waitForTimeout(120);
        await rests();
        const next = await page.screenshot();
        if (last.equals(next)) return next;
        last = next;
      }
      throw new Error('it never stands still');
    };
    const got = await work({ page, wear, picture, rests });
    must(!errors.length, errors.join(' | '));
    return got;
  } finally {
    await context.close();
  }
}

const wears = name =>
  on(name, async ({ page, wear, picture }) => {
    const [red, green] = MADE[name],
      plain = await picture();

    must((await wear(red)) === true, 'it was not worn');
    const worn = await picture(),
      first = await compare(plain, worn);
    must(first.apart > 12, `worn, it looks as before: ${first.apart}`);
    must(first.mean[0] > first.mean[1] * 1.3, `not the colours that were asked for: ${first.mean.map(Math.round)}`);

    const [part, some] = Object.keys(red),
      no = await wear({ ...red, [part]: { colour: 'wave(' } });
    must(/ends too early/.test(no), `not refused in words: ${no}`);
    const other = await page.evaluate(m => window.graph.wear(m).catch(e => e.message), { graph: 'nowhere', sky: { colour: '#112233' } });
    must(/^graph: /.test(other), `not refused as another graph's: ${other}`);
    must(/says nothing/.test(await wear({ [part]: {} })), 'one that says nothing was worn');
    must((await compare(worn, await picture())).apart < 0.5, 'a composition that was refused changed the picture');
    must((await wear({ ...red, [some]: {} })) === true, 'a part with nothing in it');
    await picture();
    must((await wear(red)) === true, 'it was not worn again');

    const both = await page.evaluate(
      ([a, b]) => Promise.all([window.graph.wear(a), window.graph.wear(b)]),
      [
        { graph: name, ...red },
        { graph: name, ...green },
      ],
    );
    must(!both[0] && both[1], `of two at once the last is worn: ${both}`);
    const second = await compare(worn, await picture());
    must(second.mean[1] > second.mean[0], `not the second one: ${second.mean.map(Math.round)}`);

    const all = await wear(whole(name));
    must(all === true, `not everything that can be said about it can be drawn: ${all}`);
    must((await wear(null)) === true, 'it was not taken off');
    const again = await compare(plain, await picture());
    must(again.apart < 0.5, `taken off, it is not as it was: ${again.apart}`);
  });

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Harbour Datums', author: 'Arthur Venn', year: '1902' }), 'two.epub');
  browser = await launchBrowser();
  desk = await (await browser.newContext()).newPage();
  for (const name of Object.keys(MADE)) await runner.check(`${name}: worn, refused, changed and taken off`, () => wears(name));
  await runner.check('murmuration: a face that comes after the names were measured leaves each where it belongs', async () => {
    const places = page => page.evaluate(() => [...document.querySelectorAll('.cap')].map(c => c.style.transform));
    const usual = await on('murmuration', async ({ page, rests }) => (await rests(), places(page)));
    let send;
    const held = new Promise(done => (send = done));
    const late = await on(
      'murmuration',
      async ({ page, rests }) => {
        await page.waitForFunction(() => document.querySelector('.cap')?.style.transform);
        const first = await places(page);
        send();
        await rests();
        return [first, await places(page)];
      },
      { before: page => page.route(/\.woff2/, async r => (await held, r.continue())) },
    );
    must(late[0].join() !== usual.join(), 'the names were not measured before their face came');
    must(late[1].join() === usual.join(), `they stand elsewhere: ${late[1]}, not ${usual}`);
  });
  await runner.check('a window worn at midnight is as light as at noon', async () => {
    const worn = await Promise.all(
      [12, 0].map(hour =>
        on('cloisonne', async ({ wear, picture }) => (must(await wear({ pane: { colour: '#e01404' } }), 'it was not worn'), picture()), {
          hour,
        }),
      ),
    );
    const { apart, mean } = await compare(...worn);
    must(apart < 0.5 && mean[0] > 40, `${apart} apart, ${mean.map(Math.round)} at midnight`);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
