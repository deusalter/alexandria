// The first shelf in Mordant: it stands and answers while the graphics card is still being told how the colours are mixed.
import { equal, ok, openStudio } from './helpers/studio.mjs'; import { patient } from './ui-harness.mjs';
const t = await openStudio(), { check } = t.runner;
const within = async (what, name) => { let why = ''; for (const end = Date.now() + patient(8000); Date.now() < end;) { try { if (await what()) return; why = ''; } catch (e) { why = ' (' + e.message + ')'; } await new Promise((r) => setTimeout(r, 50)); } throw new Error('never: ' + name + why); };
// held: the card says it is not done until the check lets it. none: it cannot say. spoilt: what it made is no good. What would wait for it is noted.
async function open(how, media = 'no-preference') {
  const a = await t.archive(null), p = t.watch(await (await t.context({ viewport: { width: 1280, height: 800 }, reducedMotion: media })).newPage());
  // Hold the actual shader compiler in the painting worker. The page must
  // never create a second WebGL context to paint the boards itself.
  function card(how) {
    const messages = new BroadcastChannel('card');
    const window = { __waits: [], __asked: 0, __go: how !== 'held', __line: [] };
    messages.onmessage = () => { window.__go = true; };
    const G = WebGL2RenderingContext.prototype, was = {}, done = new WeakSet(), DONE = 0x91b1;
    for (const k of ['getExtension', 'getProgramParameter', 'getShaderParameter', 'getProgramInfoLog', 'getShaderInfoLog', 'getUniformLocation', 'getAttribLocation', 'getActiveUniform', 'getActiveAttrib', 'useProgram', 'getError']) was[k] = G[k];
    // A card that can say it is told apart from one that cannot by this check, not by the machine it runs on.
    let can = false; G.getExtension = function (n) { const x = was.getExtension.call(this, n); if (n !== 'KHR_parallel_shader_compile') return x; can = !!x; return how === 'none' ? null : x || { COMPLETION_STATUS_KHR: DONE }; };
    let linked = 0; const link = G.linkProgram; G.linkProgram = function (p) { linked++; return link.call(this, p); };
    G.getProgramParameter = function (p, what) { if (what !== DONE) { if (what === this.LINK_STATUS) { window.__line.push(linked); if (how === 'spoilt') return false; } if (!done.has(p)) window.__waits.push('getProgramParameter'); return was.getProgramParameter.call(this, p, what); } window.__asked++; const is = window.__go && (!can || was.getProgramParameter.call(this, p, what)); if (is) done.add(p); return is; };
    for (const k of ['getProgramInfoLog', 'getUniformLocation', 'getAttribLocation', 'getActiveUniform', 'getActiveAttrib', 'useProgram']) G[k] = function (p, ...more) { if (p && !done.has(p)) window.__waits.push(k); return was[k].call(this, p, ...more); };
    for (const k of ['getShaderParameter', 'getShaderInfoLog', 'getError']) G[k] = function (...a) { window.__waits.push(k); return was[k].apply(this, a); };
    const ask = G.getProgramParameter;
    G.getProgramParameter = function (...args) { const result = ask.apply(this, args); messages.postMessage(window); return result; };
    const send = globalThis.postMessage.bind(globalThis);
    globalThis.postMessage = (...args) => { messages.postMessage(window); send(...args); };
  }
  await p.context().route('**/wash-worker.js', async route => {
    if (how === 'silent') return route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage = () => {};' });
    const response = await route.fetch();
    await route.fulfill({ response, body: `(${card})(${JSON.stringify(how)});\n${await response.text()}` });
  });
  await p.addInitScript(() => {
    const messages = new BroadcastChannel('card');
    window.__go = () => messages.postMessage('ready');
    window.__asked = window.__half = window.__contexts = 0;
    window.__sheets = window.__painted = window.__behindSearch = 0;
    window.__edges = [];
    const observe = MutationObserver.prototype.observe;
    MutationObserver.prototype.observe = function (target, options) {
      if (target.id === 'main' && target.inert && options?.attributeFilter?.includes('inert')) window.__held = true;
      return observe.call(this, target, options);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (job, ...more) {
      if (job?.all && job.n) {
        if (job.all[0].w === 126 && job.all[0].h === 400) window.__edges.push(job.all.length);
        if (job.all.some(o => o.shelf)) window.__sheets++;
        if (document.getElementById('main')?.inert) window.__behindSearch++;
        this.addEventListener('message', () => window.__painted++, { once: true });
      }
      return post.call(this, job, ...more);
    };
    window.__line = window.__waits = [];
    messages.onmessage = ({ data }) => { window.__asked = data.__asked; window.__waits = data.__waits; window.__line = data.__line; };
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) { if (args[0] === 'webgl2') window.__contexts++; return get.apply(this, args); };
    const C = window.CanvasRenderingContext2D.prototype, lay = C.drawImage; C.drawImage = function (...a) { if (this.globalAlpha > 0 && this.globalAlpha < 1 && this.canvas.closest?.('.m-shelf')) window.__half++; return lay.apply(this, a); };
  });
  await p.goto(`${a.base}/ui/index.html?theme=mordant&light=day&nohint#library`); await p.waitForSelector('.m-shelf .m-book'); return p;
}
// How much of the shelf is not bare paper, in hundredths: lines alone are little, a painted board is most of it.
const colour = (p) => p.evaluate(() => { let all = 0, laid = 0; for (const c of document.querySelectorAll('.m-shelf .m-paint')) { const { data: d } = c.getContext('2d').getImageData(0, 0, c.width, c.height); all += d.length / 4; for (let i = 0; i < d.length; i += 4) if (Math.min(d[i], d[i + 1], d[i + 2]) < 244) laid++; } return Math.round(100 * laid / all); });
const chosen = (p) => p.getAttribute('.m-book[aria-selected="true"]', 'id'), COLOUR = 15;

await Promise.all([
  () => check('while the colours are being made the shelf stands in ink and answers, nothing waits for them, and then they come', async () => {
    const p = await open('held'); await p.waitForFunction(() => window.__asked > 2); const ink = await colour(p), first = await chosen(p); ok(ink < COLOUR, 'no colour yet: ' + ink); ok(await p.$('.m-paint[data-dry]'), 'it says so');
    ok(await p.evaluate(() => [...document.querySelectorAll('.m-shelf canvas')].some((c) => { const { data: d } = c.getContext('2d').getImageData(0, 0, c.width, c.height); let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 120) n++; return n > 200; })), 'the drawing is there');
    const pale = () => p.evaluate(() => { const b = document.querySelector('.m-shelf .m-book'), was = b.className; b.className = 'm-book face'; const c = getComputedStyle(b).color; b.className = was; return c.match(/\d+/g).slice(0, 3).every((v) => v > 200); }); equal(await pale(), false, 'what stands on a dark board is ink as long as the board is bare');
    await p.locator('.m-book[aria-selected="false"]').first().click(); await within(async () => (await chosen(p)) !== first, 'another book is chosen'); equal(await p.evaluate(() => window.__waits), [], 'nothing waits');
    await p.click('#to-search');
    await p.locator('#finder input').fill('t');
    await p.waitForSelector('#finder .fi-hit mark');
    await p.evaluate(() => window.__go());
    await p.waitForFunction(() => window.__painted > 0);
    await p.waitForFunction(() => window.__held || window.__behindSearch);
    equal(await p.evaluate(() => window.__behindSearch), 0, 'no new washes while Search is open');
    equal(await p.evaluate(() => window.__edges), [1], 'Search can come between the first and second edges');
    await p.keyboard.press('Escape');
    await within(async () => (await colour(p)) > COLOUR, 'the colour comes'); equal(await p.evaluate(() => window.__waits), [], 'nor afterwards'); await p.waitForFunction(() => !document.querySelector('[data-dry]')); ok(await p.evaluate(() => window.__half > 0), 'softly'); equal(await pale(), true, 'and pale on its colour');
    equal(await p.evaluate(() => window.__contexts), 0, 'no shader work on the page');
    const before = await colour(p);
    const jobs = await p.evaluate(async () => {
      window.oldShelf = document.querySelector('.m-shelf');
      const jobs = window.__sheets;
      (await import('/ui/js/router.js')).redraw();
      return jobs;
    });
    ok(jobs > 0, 'the first shelf went to the worker');
    await p.waitForFunction(() => !window.oldShelf.isConnected && document.querySelector('.m-shelf .m-book'));
    equal(await p.locator('.m-shelf [data-dry]').count(), 0, 'the same shelf returns in colour');
    equal(await colour(p), before, 'the colours stay on the books');
    equal(await p.evaluate(() => window.__sheets), jobs, 'no second coat');
  }),
  () => check('with less motion the colours are there at once', async () => {
    const p = await open('held', 'reduce'); await p.waitForFunction(() => window.__asked > 2); ok((await colour(p)) < COLOUR, 'no colour yet');
    await p.evaluate(() => {
      // The first board waited five seconds outside the painter, as when Search is open.
      const post = Worker.prototype.postMessage, now = performance.now.bind(performance);
      Worker.prototype.postMessage = function (job, ...more) {
        if (job?.all?.some(o => o.shelf) && !window.__sheets) performance.now = () => now() + 5000;
        return post.call(this, job, ...more);
      };
      window.__go();
    });
    await within(async () => (await colour(p)) > COLOUR, 'the colour comes'); equal(await p.evaluate(() => window.__half), 0, 'in one step');
    ok(await p.evaluate(() => window.__sheets > 1), 'the next boards still get watercolour');
  }),
  () => check('a card that cannot say when it is done paints them too', async () => { const p = await open('none'); await within(async () => (await colour(p)) > COLOUR, 'the colour comes'); equal(await p.evaluate(() => window.__asked), 0, 'it was not asked'); equal(await p.evaluate(() => window.__line.slice(0, 3)), [1, 2, 3], 'each is begun when the one before is done'); }),
  () => check('when the card never answers the shelf still gets its colour', async () => {
    const p = await open('silent');
    await p.waitForFunction(() => window.__edges.length && document.querySelector('.m-shelf [data-dry]'));
    await p.waitForFunction(() => !document.querySelector('.m-shelf [data-dry]'), null, { timeout: patient(15000) });
    ok(await colour(p) > COLOUR, 'filled boards');
  }),
  () => check('when the card cannot make them the boards are filled flat', async () => { const p = await open('spoilt'); await within(async () => (await colour(p)) > COLOUR, 'the colour comes'); await within(async () => !(await p.$('[data-dry]')), 'nothing goes on waiting'); }),
].map((f) => f()));
await t.finish();
