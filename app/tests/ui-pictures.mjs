#!/usr/bin/env node
// UI test: the pictures of your graph (ui/js/mind/pictures.js). An agent is asked, sees what it made and mends it; what is left
// is kept, leafed to, worn until you choose something else, thrown away and had back, handed on and taken in again.
// The agent is a stand-in; the graphs, the server and the files are real.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';

const runner = createRunner(),
  errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const MADE = {
  graph: 'cloisonne',
  title: 'Embers Under Glass',
  colours: { coal: '#200604', ember: '#e01404' },
  pane: { colour: 'mix(ember, coal, 0.1)' },
  ground: { colour: 'coal' },
  reason: 'Everything you own glows. The rest is for later.',
};

try {
  srv = await startRealServer();
  await importEpubApi(
    srv.baseUrl,
    createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }),
    'one.epub',
  );
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 560 }, reducedMotion: 'reduce', acceptDownloads: true });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/agents', r =>
    r.fulfill({ json: { agents: ['claude', 'codex', 'antigravity'].map(id => ({ id, installed: id !== 'codex', version: '1' })) } }),
  );
  // What an agent is asked is kept here, and says() answers the last question.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.asked = [];
    window.fetch = (url, o) => {
      if (!String(url).endsWith('/api/compositions/ask')) return real(url, o);
      let line;
      const stream = new ReadableStream({ start: c => (line = c) });
      window.asked.push(JSON.parse(o.body));
      window.says = (kind, data) => line.enqueue(new TextEncoder().encode(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`));
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  const open = async (how = 'fresh&') => {
    await page.goto(`${srv.baseUrl}/ui/index.html?${how}nohint&theme=mordant#graph/pictures`).then(() => page.reload());
    await page.waitForSelector('.pictures[data-ready]');
  };
  const asked = n => page.waitForFunction(n => window.asked.length === n, n).then(() => page.evaluate(() => window.asked.at(-1)));
  const says = (kind, data) => page.evaluate(([k, d]) => window.says(k, d), [kind, data]);
  const middle = title => page.waitForFunction(t => document.querySelector('.sh[data-here] .sh-title')?.textContent === t, title);
  const paintings = n => page.waitForFunction(n => document.querySelectorAll('.sh:not(.sh-blank, [data-id^=plain-])').length === n, n);
  const kept = () => {
    const dir = path.join(srv.archiveDir, 'compositions');
    return fs.existsSync(dir) ? fs.readdirSync(dir).sort().join() : '';
  };
  /** How red the middle of the window is, against its green. */
  const red = async () => {
    const shot = (await page.screenshot({ clip: { x: 250, y: 120, width: 400, height: 300 } })).toString('base64');
    return page.evaluate(async base64 => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))])),
        pen = new OffscreenCanvas(1, 1).getContext('2d');
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(image, 0, 0, 1, 1);
      const [r, g] = pen.getImageData(0, 0, 1, 1).data;
      return r - g;
    }, shot);
  };

  /** The painted graph as it is with nothing worn. */
  const byName = async () => {
    await page.click('.gfoot-which');
    await page.click('.mind-menu >> text=Cloisonné');
    await page.waitForFunction(() => /^Cloisonné/.test(document.querySelector('.gfoot-which').textContent));
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
    await page.waitForTimeout(700); // the picture that stood there until then has gone
    return red();
  };
  let plain = 0;

  await runner.check('without a painting the five drawings hang there, the one you have in front of you', async () => {
    await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#graph`);
    await page.waitForSelector('#graph-host[data-state=ready]');
    plain = await byName();
    await open();
    const all = await page.evaluate(() => [...document.querySelectorAll('.sh')].map(s => s.getAttribute('aria-label')));
    must(all.length === 6 && all[0] === 'A blank sheet' && all[1] === 'Cloisonné', all.join());
    await page.waitForFunction(() => document.querySelector('.sh[data-here] img').naturalWidth === 1600);
    must((await page.locator('.sh[data-here] >> text=Wear').count()) === 0, 'you are to put on what you have on');
  });

  await runner.check('the first sheet is blank, with the agents that are on this computer', async () => {
    await page.keyboard.press('Home');
    await page.waitForFunction(() => document.querySelectorAll('.sh-who button').length === 2);
    await page.locator('.sh-blank .choice >> text=Cloisonné').click();
    await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0);
  });

  await runner.check('before an agent is sent your graph for the first time, you see the picture that goes, and may say no', async () => {
    await page.fill('.sh-blank input.sh-title', 'warm, like the end of a fire');
    for (const answer of ['Not now', 'Send it']) {
      await page.click('.sh-who button[data-agent=claude]');
      await page.waitForFunction(() => document.activeElement.textContent === 'Send it');
      must(
        /titles in it, will be sent to Claude Code/.test(await page.locator('.sh-who').innerText()),
        'it does not say what goes to whom',
      );
      const whole = await page.evaluate(async () => {
        const img = document.querySelector('.sh-draft');
        await img.decode();
        const { filter, scale } = getComputedStyle(img);
        return `${img.naturalWidth} ${filter} ${scale} ${window.asked.length}`;
      });
      must(/^1280 none (1|none) 0$/.test(whole), `its width, blur, scale, and what was sent before your yes: ${whole}`);
      await page.click(`.sh-blank >> text=${answer}`);
      if (answer === 'Send it') continue;
      await page.waitForFunction(() => document.querySelectorAll('.sh-who button').length === 2);
      must((await page.inputValue('.sh-blank input.sh-title')) === 'warm, like the end of a fire', 'your words are gone');
    }
  });

  await runner.check('an agent gets your wish and the picture, is told why something was refused, and sees what it made', async () => {
    const first = await asked(1);
    must(first.agent === 'claude' && first.graph === 'cloisonne' && /end of a fire/.test(first.wish), JSON.stringify(first).slice(0, 200));
    must(first.picture.startsWith('/9j/') && !first.nameless, 'it was not shown the graph');
    await says('colour', { name: 'coal', hex: '#200604' });
    await says('colour', { name: 'ember', hex: '#e01404' });
    await page.waitForFunction(() => document.querySelectorAll('.sh-wash i').length === 2);
    await says('done', { refused: 'pane.colour: there is no fact called “warmth”.', attempt: { graph: 'cloisonne' } });
    const second = await asked(2);
    must(/warmth/.test(second.refused) && second.attempt.graph === 'cloisonne', 'it was not told why');
    must((await page.locator('.sh-draft').isHidden()) && !kept(), 'something is shown that was refused');
    await says('done', { composition: MADE });
    const third = await asked(3);
    must(third.composition.title === MADE.title && !third.refused, 'it was not given what it made');
    must(third.picture.startsWith('/9j/') && third.picture !== first.picture, 'it did not see what it made');
    must(!kept(), 'it was kept before the agent was done');
    await says('done', { done: true });
    await middle(MADE.title);
    must(kept() === 'embers-under-glass.jpg,embers-under-glass.json', kept());
    const foot = await page.locator('.sh[data-here] .sh-foot').innerText();
    must(/Claude Code/.test(foot) && /glows/.test(foot), foot);
    must((await page.inputValue('.sh-blank input.sh-title')) === '', 'the wish still stands on the blank sheet');
  });

  await runner.check('Enter wears it: the graph is drawn so, says whose it is, and is so again after a restart', async () => {
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.hash === '#graph');
    for (const again of [false, true]) {
      if (again)
        await page
          .goto(`${srv.baseUrl}/ui/index.html?nohint#library`)
          .then(() => page.goto(`${srv.baseUrl}/ui/index.html?nohint#graph`))
          .then(() => page.reload());
      await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
      must(/Embers Under Glass\s*Claude Code/.test(await page.locator('.gfoot-which').innerText()), 'its title is not at the foot');
      await page.waitForTimeout(700); // the picture that stood there until then has gone
      let now = 0;
      for (let i = 0; i < 60 && now <= plain + 15; i++) (await page.waitForTimeout(250), (now = await red())); // a slow computer draws the first one late
      must(now > plain + 15, `it does not wear it${again ? ' after a restart' : ''}: ${now}, and ${plain} without it`);
    }
  });

  await runner.check('a graph chosen by its name takes it off', async () => {
    const now = await byName();
    must(Math.abs(now - plain) <= 3, `it is still worn: ${now}, and ${plain} before it was`);
  });

  let file = null;
  await runner.check('handed on, it is a plain file without what is yours', async () => {
    await page.click('.gfoot >> text=Pictures');
    await page.waitForSelector('.pictures[data-ready]');
    await middle(MADE.title);
    const [got] = await Promise.all([page.waitForEvent('download'), page.click('.sh[data-here] >> text=Hand on')]);
    file = path.join(srv.archiveDir, '..', `handed-${path.basename(srv.archiveDir)}.json`);
    await got.saveAs(file);
    const given = JSON.parse(fs.readFileSync(file, 'utf8'));
    must(given.title === MADE.title && given.pane.colour === MADE.pane.colour, JSON.stringify(given));
    must(!given.reason && !given.wish && !given.groups, 'it carries words about your things');
  });

  await runner.check('thrown away it is in the trash, and Undo has it back', async () => {
    await page.waitForTimeout(760); // a key soon after another is taken for typing
    await page.keyboard.press('Delete');
    await paintings(0);
    must(!kept(), `still there: ${kept()}`);
    await page.waitForFunction(() => /is in the trash/.test(document.getElementById('toast').textContent));
    await page.evaluate(() => document.querySelector('#toast button').click()); // on a slow machine the word has gone by now
    await middle(MADE.title);
    must(kept() === 'embers-under-glass.jpg,embers-under-glass.json', kept());
  });

  await runner.check('a file from somebody else is drawn on your graph; one that is no picture is turned away', async () => {
    const other = file.replace('handed-', 'other-');
    fs.writeFileSync(other, '{"hello": 1}');
    await page.setInputFiles('.sh-blank input[type=file]', other);
    await page.waitForFunction(() => /not a picture/.test(document.getElementById('toast').textContent));
    await page.setInputFiles('.sh-blank input[type=file]', file);
    await paintings(2);
    fs.rmSync(other);
    fs.rmSync(file);
  });

  await runner.check(
    'a painting you stop at is drawn again with what has come since, and the one that is kept stays as it was',
    async () => {
      const file = path.join(srv.archiveDir, 'compositions', 'embers-under-glass.jpg'),
        was = fs.readFileSync(file, 'base64');
      await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'Low Tide', author: 'Clara Fenwick', year: '1901' }), 'two.epub');
      await open('');
      for (let i = 0; i < 9 && (await page.getAttribute('.sh[data-here]', 'data-id')) !== 'embers-under-glass'; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);
      }
      const now = page.locator('.sh[data-here][data-id=embers-under-glass] .sh-pic[src^="blob:"]');
      await now.waitFor();
      // The kept one hangs there first. How far what hangs there now is from it:
      const far = () =>
        now.evaluate(async (img, kept) => {
          const seen = async src => {
            const i = Object.assign(new Image(), { src }),
              pen = new OffscreenCanvas(64, 40).getContext('2d');
            await i.decode();
            pen.drawImage(i, 0, 0, 64, 40);
            return pen.getImageData(0, 0, 64, 40).data;
          };
          const [a, b] = [await seen(img.src), await seen(kept)];
          return a.reduce((most, v, k) => Math.max(most, Math.abs(v - b[k])), 0);
        }, `data:image/jpeg;base64,${was}`);
      let off = 0;
      for (const end = Date.now() + 60000; off <= 30 && Date.now() < end; off = await far()) await page.waitForTimeout(400);
      must(off > 30, `the picture is not of today: ${off}`);
      must(fs.readFileSync(file, 'base64') === was, 'the one that is kept was changed');
      // and when you come back to the pictures it hangs there, as it was drawn
      await page.evaluate(() => (location.hash = '#library'));
      await page.waitForSelector('.pictures', { state: 'detached' });
      await page.evaluate(() => (location.hash = '#graph/pictures'));
      await page.waitForFunction(() => document.querySelector('.sh[data-id=embers-under-glass] .sh-pic')?.naturalWidth > 0);
      off = await far();
      must(off > 30, `it is not the picture of today any more: ${off}`);
    },
  );

  await runner.check('arrows leaf from sheet to sheet', async () => {
    const at = () => page.evaluate(() => [...document.querySelectorAll('.sh')].findIndex(s => 'here' in s.dataset));
    for (const [key, want] of [
      ['Home', 0],
      ['ArrowRight', 1],
      ['End', 7],
      ['ArrowLeft', 6],
    ]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
      must((await at()) === want, `${key} leads to ${await at()}`);
    }
    // out of the line on the blank one as well, and no further than the first
    await page.keyboard.press('Home');
    await page.locator('.sh-blank input.sh-title').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(700);
    must((await at()) === 1, `out of the empty line the arrow leads to ${await at()}`);
    must(
      await page.evaluate(
        () => !document.querySelector('.sh[data-here] .sh-foot').inert && document.querySelector('.sheets').scrollLeft > 0,
      ),
      'its foot cannot be used',
    );
  });

  await runner.check(
    'Change lays the sheet over a picture: an agent gets that one and what should be different, and the first stays',
    async () => {
      const n = await page.evaluate(() => window.asked.length),
        before = kept();
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowRight');
      await page.click('.sh[data-here] >> text=Change');
      await page.waitForSelector('.sh-blank[data-here][data-over]');
      await page.waitForFunction(() => document.querySelector('.sh-under').naturalWidth > 0);
      await page.keyboard.type('colder');
      await page.click('.sh-who button[data-agent=claude]');
      const { from, wish, graph, composition } = await asked(n + 1);
      must(/^embers-under-glass/.test(from) && wish === 'colder' && graph === 'cloisonne' && !composition, `${from}, ${wish}, ${graph}`);
      await says('done', { composition: { ...MADE, title: 'Cold Glass', colours: { coal: '#041022', ember: '#2060e0' } } });
      must((await asked(n + 2)).from === from, 'at its second look it does not know what it was to change');
      await says('done', { done: true });
      await middle('Cold Glass');
      must(kept() === `cold-glass.jpg,cold-glass.json,${before}`, kept());
      must((await page.locator('.sh-blank[data-over]').count()) === 0, 'the sheet still lies on it');
    },
  );

  await runner.check('stopped, nothing is kept and the wish is still there', async () => {
    await page.keyboard.press('Home');
    const before = kept(),
      n = await page.evaluate(() => window.asked.length);
    await page.fill('.sh-blank input.sh-title', 'the sea at night');
    await page.click('.sh-who button[data-agent=antigravity]');
    await page.click('.sh-blank >> text=Send it');
    await asked(n + 1);
    await page.click('.sh-stop');
    await page.waitForSelector('.sh-blank:not([data-making])');
    must((await page.inputValue('.sh-blank input.sh-title')) === 'the sea at night', 'the wish has gone');
    must(kept() === before, 'something was kept');
  });

  await runner.check('Paint lays the blank sheet over one of the five, and Wear gives you that one as it is', async () => {
    await page.click('.sh-blank .choice >> text=Planet');
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(760);
    await page.keyboard.press('End');
    await page.click('.sh[data-here] >> text=Paint');
    await page.waitForFunction(() => /Pixelfield/.test(document.querySelector('.sh-blank .choice [aria-checked=true]')?.textContent));
    await page.evaluate(() => document.activeElement.blur());
    await page.waitForTimeout(760);
    await page.keyboard.press('End');
    await page.click('.sh[data-here] >> text=Wear');
    await page.waitForSelector('#graph-host[data-state=ready][data-graph=pixelfield]');
    must(/^Pixelfield/.test(await page.locator('.gfoot-which').innerText()), 'its name is not at the foot');
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
