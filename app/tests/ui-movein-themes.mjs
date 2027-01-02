#!/usr/bin/env node
// UI test: the two pages of moving in from Obsidian, in every theme. The years and the agents' dots of a folder lie on
// nothing else, with nineteen folders of which one has a long name, and still when the window has another size; what has
// come is seen at once, without scrolling, and no word of it is cut in two.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticateContext, startRealServer, launchBrowser, createRunner, waitForCondition } from './ui-harness.mjs';

const THEMES = fs.readdirSync(new URL('../ui/themes', import.meta.url)).filter(n => fs.existsSync(new URL(`../ui/themes/${n}/theme.js`, import.meta.url)));
const runner = createRunner();
const errors = [];
let srv = null,
  browser = null;
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-vault-'));
const FOLDERS = ['Archive', 'Attachments', 'Dreams', 'Garden', 'Handwriting', 'Inbox', 'Languages', 'Letters', 'Novel', 'People', 'Places', 'Projects', 'Quotations', 'Reading in winter', 'Recipes', 'Tides', 'Walks', 'Work'];
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#9ab"/></svg>';
const note = (n, begins) => ({ path: `Places/${n}.md`, title: n, begins });
const CAME = {
  days: ['Fog until ten, then all at once the far side of the river. Sown today, in the shelter of the wall.', 'Sown today, in the shelter of the wall. The tide had turned before we were on the sand, and the whole way back we walked in our own steps.', 'Bread, twice. The second one better, and I do not know why. She said the mill was never finished.'].map((begins, i) => ({ id: 'me-' + i, date: `2026-12-${20 - i * 4}`, begins })),
  linked: { ...note('The river', 'It comes down from the lake in two arms and is one river only from the mill on. Everything I have written about this town has it somewhere, even where I did not see it.'), count: 254, from: [['After the choir 18', 'The field ends where The river begins, or did.'], ['Under the north road 30', 'There is a gate there that opens on The river and nothing else.'], ['Under the second map 19', 'Everything we carried up from The river was wet for a week.']].map(([title, sentence]) => ({ path: `Places/${title}.md`, title, sentence })) },
  picture: { path: 'Attachments/coast.svg', note: { path: 'Places/The river.md', title: 'The river' } },
  latest: [note('Towards the second map 17', 'She said the mill was never finished; the wheel was brought and stood in the yard for forty years. The tide had turned before we were on the sand.')],
};

try {
  FOLDERS.forEach((name, i) => {
    for (let k = 0; k <= i % 5; k++) {
      const at = path.join(vault, name, `${name} ${k}.md`),
        day = Date.parse(`${2014 + ((i + k * 3) % 12)}-05-02T09:00:00Z`) / 1000;
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, 'Low water. '.repeat(1 + ((i * 37) % 200)) + '\n');
      fs.utimesSync(at, day, day);
    }
  });
  fs.mkdirSync(path.join(vault, 'Journal')); // your days: a second place on the shelf, with a name over it
  for (let i = 1; i < 6; i++) fs.writeFileSync(path.join(vault, 'Journal', `2024-05-0${i}.md`), 'Low water.\n');
  fs.mkdirSync(path.join(vault, '.obsidian'));
  fs.writeFileSync(path.join(vault, '.obsidian/app.json'), '{}');
  srv = await startRealServer();
  browser = await launchBrowser();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await authenticateContext(ctx, srv);
  const page = await ctx.newPage();
  page.setDefaultTimeout(process.env.CI ? 20000 : 9000);
  page.on('pageerror', e => errors.push(e.message));
  let asked = 0; // a copy that is under way when you come, and done a moment later
  const coming = r => r.fulfill({ json: asked++ ? { running: false, lastReport: { vaultPath: vault, copied: 254, notesImported: 251, daybookEntries: 3, attachments: 1, conflicts: [], errors: [], skipped: [{ path: '.obsidian', why: 'Obsidian configuration folder' }], unresolved: [{ path: 'Work/Work 0.md', link: '[[Nobody]]' }] } } : { running: true, done: 3, total: 9, folder: 'Tides' } });

  for (const theme of THEMES) {
    await runner.check(`${theme}: the years of a folder lie on nothing`, async () => {
      await page.route('**/api/import/found*', r => r.fulfill({ json: { obsidian: [] } }));
      await page.goto(`${srv.baseUrl}/ui/index.html?fresh&nohint&theme=${theme}#human-memory/movein`);
      await page.fill('.mv-where', vault);
      await page.keyboard.press('Enter');
      await page.waitForSelector('.nb .nb-slip', { state: 'attached' });
      await page.click('.lib-do [data-key="may|*"]');
      await page.click('.mind-menu >> text="all of it"');
      await page.focus('.nb .shelf'); // and the frame round the one in hand is seen
      await page.keyboard.press('ArrowRight');
      const lies = () =>
        page.evaluate(() => {
          const box = x => x.getBoundingClientRect(),
            words = el => {
              const r = document.createRange();
              r.selectNodeContents(el);
              const a = r.getBoundingClientRect(), // the room a face keeps above and below its letters is not theirs
                b = box(el);
              return { left: a.left, right: a.right, top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) };
            },
            over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5,
            seen = x => x.width && x.height;
          const all = [...document.querySelectorAll('.nb [role=option]')],
            slips = all.flatMap(o => [...o.querySelectorAll('.nb-slip > *')].map(x => ({ of: o.getAttribute('aria-label').split(',')[0], at: box(x) })).filter(x => seen(x.at)));
          const leaves = [...all.flatMap(o => [...o.querySelectorAll('*')].filter(x => !x.closest('.nb-slip') && !x.children.length && x.textContent.trim())), ...document.querySelectorAll('.nb .st-group')].map(x => ({ of: x.textContent, at: words(x) }));
          // What a theme draws round its books or on top of them: a frame has nothing in it, so its four sides are what counts.
          const frames = [...document.querySelectorAll('.nb .z-photo')].flatMap(x => {
            const a = box(x),
              w = parseFloat(getComputedStyle(x).borderTopWidth);
            return [{ of: 'a frame', at: { left: a.left, right: a.right, top: a.top, bottom: a.top + w } }];
          });
          const chosen = document.querySelector('.nb [role=option][aria-selected=true]'),
            ring = getComputedStyle(chosen);
          if (ring.outlineStyle === 'none') return 'no frame round the one in hand';
          const c = box(chosen),
            out = parseFloat(ring.outlineOffset),
            thick = parseFloat(ring.outlineWidth);
          const own = chosen.querySelector('.nb-slip:not(.nb-under)');
          if (own && out > 0 && parseFloat(getComputedStyle(own).paddingBottom) <= out + thick) return 'the frame round the one in hand goes through its years';
          const turned = new DOMMatrix(getComputedStyle(chosen).transform).b !== 0; // on a bent shelf its box says nothing of its edges
          if (own && !turned) frames.push({ of: 'the frame round the one in hand', at: { left: c.left - out, right: c.right + out, top: c.top - out - thick, bottom: c.top - out } });
          const tabs = [...document.querySelectorAll('.nb .lg-tabs i')].map(x => ({ of: 'a tab', at: box(x) }));
          const shelf = box(document.querySelector('.nb .shelf'));
          if (all.length < 20 && !document.querySelector('.nb .shelf[data-scrolls=true]')) return `${all.length} things`;
          if (!slips.length) return 'no years';
          for (const s of slips) {
            const on = [...leaves, ...frames, ...tabs].find(x => over(s.at, x.at)) || slips.find(x => x !== s && over(s.at, x.at));
            if (on) return `${s.of}: over ${on.of}`;
            if (s.at.top < shelf.top - 8) return `${s.of}: above the shelf`;
          }
          return '';
        });
      for (const [width, height] of [[1280, 800], [1120, 720]]) {
        let wrong = null;
        await page.setViewportSize({ width, height });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r, 100))));
        await waitForCondition(async () => (wrong = await lies()) === '', 'the years').catch(() => {
          throw new Error(`${wrong}, ${width} wide`);
        });
      }
      await page.setViewportSize({ width: 1280, height: 800 });
    });

    await runner.check(`${theme}: what has come is seen at once`, async () => {
      asked = 0;
      await page.route('**/api/notes/import/obsidian/progress*', coming);
      await page.route('**/api/notes/import/obsidian/arrival*', r => r.fulfill({ json: CAME }));
      await page.route('**/api/notes/raw*', r => r.fulfill({ contentType: 'image/svg+xml', body: SVG }));
      await page.reload();
      await page.waitForSelector('.ar .ar-under');
      await page.evaluate(() => document.fonts.ready);
      const words = JSON.stringify(CAME);
      for (const width of [1280, 900]) {
        let now = '';
        await page.setViewportSize({ width, height: 800 });
        await waitForCondition(async () => {
          now = await page.evaluate(words => {
            const m = document.querySelector('.ar-main');
            if (m.scrollHeight > m.clientHeight + 1 || m.querySelectorAll('.ar-one').length !== 4) return `${m.scrollHeight} high in ${m.clientHeight}, ${m.querySelectorAll('.ar-one').length} below`;
            const cut = [...m.querySelectorAll('.mk-you')].map(x => x.textContent).find(t => {
              const said = t.replace(/…$/, ''),
                i = words.indexOf(said);
              return i < 0 || /\p{L}/u.test(words[i + said.length]) || (t === said && !/[.!?]$/.test(t));
            });
            return cut ? 'cut in two: ' + cut : '';
          }, words);
          return now === '';
        }, 'the page').catch(() => {
          throw new Error(`${now}, ${width} wide`);
        });
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    });
  }

  await runner.check('nothing failed on the page', async () => must(!errors.length, errors.join(' | ')));
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
  fs.rmSync(vault, { recursive: true, force: true });
}
process.exit(runner.finish() ? 1 : 0);
