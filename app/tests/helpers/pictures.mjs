// What the suites of the pictures of your graph share (ui-pictures, -kept, -again and the others): the window, the stand-in agent, and what
// they look for. A picture is a graph drawn until it rests, always the same number of frames: how long that takes is the
// computer's affair, five times as long on a busy one. So none of the suites has more than a few of them drawn.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi, nav } from '../ui-harness.mjs';

export const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
export const MADE = {
  graph: 'cloisonne',
  title: 'Embers Under Glass',
  colours: { coal: '#200604', ember: '#e01404' },
  pane: { colour: 'mix(ember, coal, 0.1)' },
  ground: { colour: 'coal' },
  reason: 'Everything you own glows. The rest is for later.',
};

/** checks(t) does the checks. */
export async function picturesSuite(checks) {
  const runner = createRunner(),
    errors = [];
  let srv = null,
    browser = null;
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
      await page.goto('about:blank'); // opened once: what is loaded again begins all its drawings again
      await page.goto(`${srv.baseUrl}/ui/index.html?${how}nohint&theme=mordant#graph/pictures`);
      await page.waitForSelector('.pictures[data-ready]');
    };
    /** Waits for something, and says what the pictures say if it does not come. */
    const until = (what, is, arg) =>
      page.waitForFunction(is, arg).catch(async () => {
        const seen = await page.evaluate(() => {
          const strip = document.querySelector('.sheets');
          return {
            asked: window.asked.length,
            theme: document.documentElement.dataset.theme,
            here: document.querySelector('.sh[data-here]')?.dataset.id,
            sheets: strip && [...strip.children].map(e => [e.dataset.id, e.offsetLeft, e.offsetWidth].join(' ')),
            at: strip && [strip.scrollLeft, strip.clientWidth],
            on: document.activeElement?.className,
            toast: document.getElementById('toast')?.textContent,
          };
        });
        must(false, `${what} does not come: ${JSON.stringify(seen)}`);
      });
    const asked = n => until(`question ${n}`, n => window.asked.length === n, n).then(() => page.evaluate(() => window.asked.at(-1)));
    const says = (kind, data) => page.evaluate(([k, d]) => window.says(k, d), [kind, data]);
    const middle = title => until(title, t => document.querySelector('.sh[data-here] .sh-title')?.textContent === t, title);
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
      await nav.graph(page, 'Cloisonné');
      await page.waitForFunction(() => /^Cloisonné/.test(document.querySelector('.gfoot-which').textContent));
      await page.waitForSelector('#graph-host[data-state=ready][data-graph=cloisonne]');
      await page.waitForFunction(() => !document.querySelector('.gfoot-which'));
      await page.waitForTimeout(700); // the picture that stood there until then has gone
      return red();
    };
    /** One that Claude Code painted earlier hangs there, drawn as it is on your graph. */
    const painted = async (one = MADE, id = 'embers-under-glass') => {
      await page.goto('about:blank'); // what is still being drawn for the page before is let go
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=mordant#library`);
      await page.waitForFunction(() => document.documentElement.dataset.surface === 'library');
      await page.evaluate(async made => {
        const [{ pictures }, { api }] = await Promise.all([import('/ui/js/mind/easel.js'), import('/ui/js/archive.js')]);
        const [picture] = await pictures(made.graph, made, [{ width: 1600 }]);
        const bytes = new Uint8Array(await picture.arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
        await api('POST', '/api/compositions', { composition: made, agent: 'claude', wish: 'warm, like the end of a fire', picture: btoa(text) });
      }, one);
      must(kept() === `${id}.jpg,${id}.json`, kept());
      await open('');
      await leafTo(id);
    };
    /** To a painting, by the arrow. */
    const leafTo = async id => {
      await page.keyboard.press('Home');
      for (let i = 0; i < 9 && (await page.getAttribute('.sh[data-here]', 'data-id')) !== id; i++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(150);
      }
    };
    await checks({ check: runner.check, srv, page, open, until, asked, says, middle, paintings, kept, red, byName, painted, leafTo });
    must(!errors.length, errors.join(' | '));
  } finally {
    if (browser) await browser.close();
    if (srv) await srv.stop();
  }
  process.exit(runner.finish() ? 1 : 0);
}
