#!/usr/bin/env node
// UI test: in Cloisonné you can tell where you are at every step from the whole window to a single pane: a folder or a book in
// sight has its name on it, no name lies over another, and what a pane tells of a note is its words, not its Markdown.
import fs from 'node:fs';
import path from 'node:path';
import { createSampleEpub, startRealServer, launchBrowser, authenticateContext, createRunner, importEpubApi } from './ui-harness.mjs';
import { plainWords } from '../ui/graphs/cloisonne/js/words.js';

const SIZE = { width: 1000, height: 640 };
const runner = createRunner();
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
let srv = null,
  browser = null;

await runner.check('the words of a note come without the marks they were written with', () => {
  for (const [name, text, words] of [
    ['Tides', '# Tides\n\nSee [[Harbour/Pilots|the pilots]] and [[Moon#Phases]].', 'See the pilots and Moon · Phases.'],
    ['Tides', '---\ntags: [sea]\n---\n## Spring\n- [x] **high** water\n- _low_ water, snake_case_name', 'Spring. high water low water, snake_case_name'],
    ['Tides', '> [!note] Mind\n> `ebb` ~~and~~ ==flow==[^1] ![[map.png]]\n\n```js\nlet a\n```\n%%not this%%', 'Mind ebb and flow'],
    ['Tides', '# The moon\n2 * 3 * 4 is 24, see [here](https://example.org).', 'The moon. 2 * 3 * 4 is 24, see here.'],
    ['Marées', '# MARÉES\r\nLa mer 海.', 'La mer 海.'],
    ['Tides', '# Tides', ''],
  ]) {
    const got = plainWords(text, name);
    must(got === words, `${JSON.stringify(text)} gave ${JSON.stringify(got)}`);
  }
});

try {
  srv = await startRealServer();
  await importEpubApi(srv.baseUrl, createSampleEpub({ title: 'The Northern Soundings', author: 'Clara Fenwick', year: '1894' }), 'one.epub');
  const notes = path.join(srv.archiveDir, 'memory', 'notes'),
    write = (folder, name) => {
      fs.mkdirSync(path.join(notes, folder), { recursive: true });
      fs.writeFileSync(path.join(notes, folder, `${name}.md`), `# ${name}\n\nSet down on the **quay**, see [[${folder} 1|the first]] of 2 * 3 * 4.\n`);
    };
  for (let i = 1; i <= 260; i++) write('Harbour', `Harbour ${i}`);
  for (let i = 1; i <= 90; i++) write('Weather', `Weather ${i}`);
  for (const name of ['Snow', 'Ice', 'Frost']) write('Winter', name);
  for (let i = 1; i <= 40; i++) write('Letters', `Principles of Harbour Soundings · Letter ${i}, Quaternions and Catchwords`);
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await authenticateContext(context, srv);
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(90000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => addEventListener('message', e => e.data?.type === 'graph.ready' && (window.isReady = true)));
  await page.goto(`${srv.baseUrl}/ui/graphs/cloisonne/index.html?embed=1&hosted=1&calm=0&hour=12`, { waitUntil: 'commit' });
  const control = m => page.evaluate(m => window.postMessage({ type: 'graph.control', ...m }, location.origin), m);
  const rests = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.waitForFunction(() => window.isReady && window.graph?.resting?.());
  };
  await rests();
  await page.evaluate(() => document.fonts.ready);
  await rests(); // and the names are set in them

  /** The names on the window, and the bloom whose glass takes up most of it. */
  const look = () =>
    page.evaluate(() => {
      const { W, state } = window.__cloisonne,
        box = el => (({ left, top, right, bottom }) => [left, top, right, bottom])(el.getBoundingClientRect()),
        seen = new Map();
      for (let i = 0; i < W.N; i++) {
        const at = window.graph.at(i);
        if (at) seen.set(W.cl[i], (seen.get(W.cl[i]) || 0) + W.incR[i] ** 2);
      }
      const most = [...seen].sort((a, b) => b[1] - a[1])[0];
      return {
        closer: state.zoom,
        kept: state.nameRects.map(r => r.slice(0, 4)),
        most: most && W.g.clusters[most[0]].name,
        lingers: [...document.querySelectorAll('.bname')].filter(el => +el.style.opacity === 0 && +getComputedStyle(el).opacity > 0).map(el => el.textContent),
        blooms: [...document.querySelectorAll('.bname')].filter(el => +el.style.opacity > 0.9).map(el => ({ name: el.textContent.replace('\n', ' '), box: box(el) })),
        panes: [...document.querySelectorAll('.ins.on')].map(el => ({ name: el.querySelector('.tt').textContent, says: el.querySelector('.qq')?.textContent, box: box(el.querySelector('.ins-card')) })),
      };
    });
  const steps = [];
  await runner.check('at every step nearer, the folder you are in has its name', async () => {
    for (let step = 0; step < 14; step++) {
      const now = await look();
      steps.push(now);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/near-${step}.png` });
      must(now.blooms.some(b => b.name === now.most), `step ${step}: ${now.most} fills the window, and the names are ${now.blooms.map(b => b.name).join(', ') || 'none'}`);
      await control({ op: 'nearer' });
      await rests();
    }
    must(steps.at(-1).closer > steps[0].closer * 8, 'it never came close');
  });
  await runner.check('no name lies over another, or beyond the window', () => {
    for (const [step, { blooms, panes, lingers }] of steps.entries()) {
      must(!lingers.length, `step ${step}: ${lingers} is still there`);
      const all = [...blooms, ...panes];
      for (const [i, { name, box: a }] of all.entries()) {
        must(Math.min(a[0], a[1], SIZE.width - a[2], SIZE.height - a[3]) >= 0, `step ${step}: ${name} is cut by the window: ${a.map(Math.round)}`);
        for (const { name: other, box: b } of all.slice(i + 1)) must(a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3], `step ${step}: ${name} and ${other}`);
      }
    }
  });
  await runner.check('a name has as much room kept for it as it takes', () => {
    for (const [step, { blooms, kept }] of steps.entries())
      for (const { name, box } of blooms) must(kept.some(k => k[0] <= box[0] + 1 && k[1] <= box[1] + 1 && k[2] >= box[2] - 1 && k[3] >= box[3] - 1), `step ${step}: ${name} takes ${box.map(Math.round)} and has ${kept.map(k => k.map(Math.round)).join(' or ')}`);
    must(steps.some(s => s.blooms.some(b => b.name === 'The Northern Soundings')), 'the name of the book was never seen');
  });
  await runner.check('close by, a pane reads as the note does', async () => {
    const says = steps.flatMap(s => s.panes.map(p => p.says)).filter(Boolean);
    for (let i = 0; i < 8 && !says.length; i++) {
      says.push(...(await look()).panes.map(p => p.says).filter(Boolean));
      await control({ op: 'nearer' });
      await rests();
    }
    must(says.length, 'no pane said anything');
    must(!says.some(s => /#|\*\*|\[/.test(s)), `with its marks: ${says.find(s => /#|\*\*|\[/.test(s))}`);
    must(says.some(s => s.includes('2 * 3 * 4')), `the stars of a sum are gone: ${says[0]}`);
    must(says.some(s => s.startsWith('Set down on the quay, see the first')), says[0]);
  });
  await runner.check('a name that is there stays there as you come closer', async () => {
    await control({ op: 'go', id: 'note:Letters/Principles of Harbour Soundings · Letter 7, Quaternions and Catchwords.md' });
    await rests();
    await control({ op: 'clear' });
    for (let i = 0; i < 12; i++) await control({ op: 'further' });
    await rests();
    const had = new Map();
    let both = 0;
    for (let step = 0; step < 16; step++) {
      // The panes that are whole in the window, and the name in the middle of each.
      const whole = await page.evaluate(() => {
        const { W, state } = window.__cloisonne,
          names = [...document.querySelectorAll('.ins.on')].map(el => ({ r: el.getBoundingClientRect(), name: el.querySelector('.tt').textContent, says: !!el.querySelector('.qq') })),
          out = [];
        for (let i = 0; i < W.N; i++) {
          const [x, y] = window.graph.at(i) || [-1, -1], r = W.incR[i] * state.zoom;
          if (x < r || y < r || x + r > innerWidth || y + r > innerHeight) continue;
          const its = names.find(n => Math.hypot(n.r.x + n.r.width / 2 - x, n.r.y + n.r.height / 2 - y) < 3);
          out.push({ i, r, name: its?.name, says: its?.says });
        }
        return out;
      });
      const lost = whole.filter(p => !p.name && had.has(p.i));
      must(!lost.length, `step ${step}: ${lost.length} of ${whole.length} have lost their name, like ${had.get(lost[0]?.i)}`);
      for (const p of whole) if (p.name) had.set(p.i, p.name);
      both += whole.filter(p => p.says).length;
      await control({ op: 'nearer' });
      await rests();
    }
    must([...had.values()].filter(n => /^Principles/.test(n)).length > 6, `only these had a name: ${[...had.values()].join(', ')}`);
    must(both, 'no pane told its first lines');
  });
  await runner.check('in a small folder every note has its name, and the folder too', async () => {
    await control({ op: 'go', id: 'note:Winter/Snow.md' });
    await rests();
    await control({ op: 'clear' });
    await rests();
    for (let i = 0; i < 6; i++) {
      const { blooms, panes } = await look(),
        names = panes.map(p => p.name);
      if (['Snow', 'Ice', 'Frost'].every(n => names.includes(n)) && blooms.some(b => b.name === 'Winter')) return;
      await control({ op: i < 3 ? 'nearer' : 'further' });
      await rests();
    }
    const { blooms, panes } = await look();
    throw new Error(`names: ${[...blooms, ...panes].map(n => n.name).join(', ')}`);
  });
  must(!errors.length, errors.join(' | '));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
