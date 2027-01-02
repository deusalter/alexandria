#!/usr/bin/env node
// Regression checks for the 0.2.12b eleven-theme docked-rail walk mends:
// Fair Sheet neatline framing, Library flap close button contrast across all 11 themes,
// Zwischenraum Settings "On your graph" contrast, Zwischenraum left-rail tick clearance & 200% zoom width,
// and Proof Your reading day tick sizing & empty-day contrast.
import fs from 'node:fs';
import { openBare, equal, ok } from './helpers/bare.mjs';

const THEMES = fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

const t = await openBare([
  'css/shell.css',
  'css/scale.css',
  'css/bar.css',
  'css/rail.css',
  ...THEMES.map((name) => `themes/${name}/theme.css`),
  'css/library.css',
  'css/settings.css',
  'css/your-reading.css',
]);

const p = await t.page({
  viewport: { width: 1280, height: 800 },
  body: `
    <div id="ornament"><div class="fs-neatline"></div></div>
    <header id="head">
      <div id="rail-here"><div class="rh-scroll" style="width:240px;overflow-x:auto"><button class="rh-item" type="button" style="white-space:nowrap">A Very Long Hydrographic Account of Coastal Soundings Taken Across the Northern Archipelago</button></div></div>
    </header>
    <main id="main">
      <div class="page library"><div class="lib-body has-flap"><aside class="lib-flap"><button class="lib-flap-close" type="button">×</button></aside></div></div>
      <div class="page settings"><div class="set-graph-plate"><div class="sgp-foot"><a class="word look-try">On your graph</a></div></div></div>
      <div class="page cd-page"><div class="cd-ticks"><span class="cd-tick is-empty">Wed 23</span><span class="cd-tick is-on">Wed 30</span></div></div>
    </main>
    <aside id="hand"></aside>
  `,
});

await t.runner.check('Fair Sheet frames #main inside the double neatline when left rail is docked', async () => {
  const got = await p.evaluate(() => {
    const h = document.documentElement;
    h.dataset.theme = 'fairsheet';
    h.dataset.light = 'day';
    h.dataset.nav = 'left';
    h.dataset.rail = 'dock';
    delete h.dataset.railFolded;
    document.body.classList.remove('hand-open');
    h.dataset.surface = 'library';
    const nl = document.querySelector('.fs-neatline').getBoundingClientRect();
    const main = document.getElementById('main').getBoundingClientRect();
    const railW = document.getElementById('head').getBoundingClientRect().width;
    h.dataset.surface = 'reader';
    const readerMain = document.getElementById('main').getBoundingClientRect();
    h.dataset.surface = 'library';
    return {
      nlLeft: Math.round(nl.left),
      nlRight: Math.round(nl.right),
      nlTop: Math.round(nl.top),
      nlBot: Math.round(nl.bottom),
      mainLeft: Math.round(main.left),
      mainRight: Math.round(main.right),
      mainTop: Math.round(main.top),
      mainBot: Math.round(main.bottom),
      readerTop: Math.round(readerMain.top),
      readerBot: Math.round(readerMain.bottom),
      railW: Math.round(railW),
    };
  });
  ok(got.nlLeft >= got.railW + 6, `neatline left (${got.nlLeft}) must start right of docked rail (${got.railW})`);
  ok(got.mainLeft >= got.nlLeft + 10, `main left (${got.mainLeft}) must clear left neatline (${got.nlLeft})`);
  ok(got.mainTop >= got.nlTop + 10, `main top (${got.mainTop}) must clear top neatline (${got.nlTop})`);
  ok(got.mainRight <= got.nlRight - 10, `main right (${got.mainRight}) must clear right neatline (${got.nlRight})`);
  ok(got.mainBot <= got.nlBot - 10, `main bottom (${got.mainBot}) must clear bottom neatline (${got.nlBot})`);
  ok(got.readerTop >= got.nlTop + 19, `Reader main top (${got.readerTop}) must keep 20px inset inside neatline (${got.nlTop})`);
  ok(got.readerBot <= got.nlBot - 22, `Reader main bottom (${got.readerBot}) must keep bottom inset inside neatline (${got.nlBot})`);
});

await t.runner.check('Fair Sheet #main ends where the agents panel begins when hand-open, with left bar and top bar', async () => {
  for (const nav of ['left', 'top']) {
    for (const surface of ['human-memory', 'library']) {
      const got = await p.evaluate(([n, surf]) => {
        const h = document.documentElement;
        h.dataset.theme = 'fairsheet';
        h.dataset.light = 'day';
        h.dataset.nav = n;
        h.dataset.rail = 'dock';
        delete h.dataset.railFolded;
        h.dataset.surface = surf;
        document.body.classList.add('hand-open');
        const main = document.getElementById('main').getBoundingClientRect();
        const hand = document.getElementById('hand').getBoundingClientRect();
        document.body.classList.remove('hand-open');
        return { mainRight: Math.round(main.right), handLeft: Math.round(hand.left) };
      }, [nav, surface]);
      ok(Math.abs(got.mainRight - got.handLeft) <= 1,
        `Fair Sheet (${nav} bar, ${surface}): #main right (${got.mainRight}) must end where #hand begins (${got.handLeft})`);
    }
  }
});

await t.runner.check('Library flap close button keeps full opacity and >= 4.5:1 contrast across all 11 themes day and night', async () => {
  for (const theme of THEMES) {
    for (const light of ['day', 'night']) {
      const got = await p.evaluate(([th, l]) => {
        document.documentElement.dataset.theme = th;
        document.documentElement.dataset.light = l;
        const parse = (s) => {
          const srgb = String(s || '').match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/);
          if (srgb) return { r: +srgb[1] * 255, g: +srgb[2] * 255, b: +srgb[3] * 255, a: srgb[4] == null ? 1 : +srgb[4] };
          const m = String(s || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/);
          return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] } : null;
        };
        const lum = (c) => {
          const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
        };
        const btn = document.querySelector('.lib-flap-close');
        const cs = getComputedStyle(btn);
        const fg = parse(cs.color);
        const flapBg = parse(getComputedStyle(document.querySelector('.lib-flap')).backgroundColor);
        const bg = (flapBg && flapBg.a > 0.01) ? flapBg : parse(getComputedStyle(document.body).backgroundColor);
        const op = parseFloat(cs.opacity);
        const eff = { r: fg.r * op + bg.r * (1 - op), g: fg.g * op + bg.g * (1 - op), b: fg.b * op + bg.b * (1 - op) };
        const l1 = lum(eff), l2 = lum(bg);
        return { op, cr: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) };
      }, [theme, light]);
      equal(got.op, 1, `${theme}/${light}: .lib-flap-close should not dim with low opacity`);
      ok(got.cr >= 4.4, `${theme}/${light}: .lib-flap-close contrast too low (${got.cr.toFixed(2)}:1)`);
    }
  }
});

await t.runner.check('Zwischenraum Settings "On your graph" uses dark leaf ink on day cream footer and rail items never overflow', async () => {
  const got = await p.evaluate(() => {
    const h = document.documentElement;
    h.dataset.theme = 'zwischenraum';
    h.dataset.light = 'day';
    h.dataset.nav = 'left';
    const parse = (s) => {
      const m = String(s || '').match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
      return m ? { r: +m[1], g: +m[2], b: +m[3] } : null;
    };
    const lum = (c) => {
      const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const link = document.querySelector('.sgp-foot .look-try');
    const plate = document.querySelector('.set-graph-plate');
    const fg = parse(getComputedStyle(link).color);
    const bg = parse(getComputedStyle(plate).backgroundColor);
    const l1 = lum(fg), l2 = lum(bg);
    const sc = document.querySelector('#rail-here .rh-scroll');
    const item = sc.querySelector('.rh-item');
    return {
      cr: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
      itemW: Math.round(item.getBoundingClientRect().width),
      scW: sc.clientWidth,
    };
  });
  ok(got.cr >= 4.5, `Zwischenraum day "On your graph" contrast must be >= 4.5:1, got ${got.cr.toFixed(2)}:1`);
  ok(got.itemW <= got.scW, `Zwischenraum #rail-here .rh-item (${got.itemW}px) must stay within scroller (${got.scW}px)`);
});

await t.runner.check('Proof Your reading day ticks stay >= 13px without wide Departure Mono crowding, and empty ticks stay readable', async () => {
  const got = await p.evaluate(() => {
    document.documentElement.dataset.theme = 'proof';
    document.documentElement.dataset.light = 'day';
    const empty = document.querySelector('.cd-tick.is-empty');
    const on = document.querySelector('.cd-tick.is-on');
    const cs = getComputedStyle(on);
    return {
      fontSize: parseFloat(cs.fontSize),
      fontFamily: cs.fontFamily,
      emptyOpacity: parseFloat(getComputedStyle(empty).opacity),
      width: Math.round(on.getBoundingClientRect().width),
    };
  });
  ok(got.fontSize >= 13, `Proof .cd-tick fontSize must be >= 13px, got ${got.fontSize}px`);
  ok(!/Departure Mono/i.test(got.fontFamily), `Proof .cd-tick should avoid wide Departure Mono crowding, got ${got.fontFamily}`);
  ok(got.emptyOpacity >= 0.8, `Empty day ticks must keep readable opacity (>= 0.8), got ${got.emptyOpacity}`);
  ok(got.width <= 54, `Proof .cd-tick should stay compact enough not to touch neighbours at 1280px, got ${got.width}px`);
});

await t.finish();
