#!/usr/bin/env node
// Regression checks for the 0.2.12 eleven-theme visual walk style mends:
// folded Studio dashboard clearance, Zwischenraum chapter opening / Plan band / day graph bar,
// Selvedge dashboard warp / Settings graph names / folded corner offset, Fair Sheet neatline clearance
// and 1280 Settings fit, Glossa library flap primary alignment, and Habitus facing-page margin padding.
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
  'css/graph.css',
  'css/page.css',
  'css/desk.css',
  'css/studio-table.css',
  'css/settings.css',
  'css/mind.css',
  'css/notes.css',
  'css/questions.css',
  'css/bringin.css',
]);

const p = await t.page({
  viewport: { width: 1280, height: 800 },
  body: `
    <div id="ornament"><div class="sv-orn-warp warp-studio"></div><div class="sv-loom-rail"></div></div>
    <div id="rail-corner"><button id="rail-fold" type="button"></button></div>
    <div id="main">
      <div class="reader-place">
        <div class="page studio studio-table even"><header class="tb-head"><h1 class="tb-title-text">The Pond in Winter</h1></header><textarea class="tb-slip-editor">philosophy</textarea></div>
      </div>
    </div>
    <div class="desk-host">
      <div class="page writing-page">
        <div class="cm-content ed"><div class="cm-line ed-part">Ice</div><div class="ch-plan-slot"><button class="ch-plan-tab"><span class="ch-plan-label">Plan</span></button><textarea class="ch-plan-text">philosophy</textarea></div><div class="cm-line ed-opening">The Sounding</div></div>
      </div>
    </div>
    <div class="page writing-page blank-sheet"><div class="cm-content ed"><div class="cm-line ed-opening"><textarea class="blank-title">philosophy of f j y J Q and f d l</textarea></div></div></div>
    <div class="desk-begin"><div class="begin-in"><input class="begin-title" value="philosophy of f j y J Q and f d l" /></div></div>
    <div class="desk-panel" style="width: 320px; padding-inline: 24px"><input class="pp-field pp-book" value="philosophy of f j y J Q and f d l" /><textarea class="pp-about">philosophy</textarea></div>
    <div class="page mind" style="padding: 32px; width: 640px">
      <div class="ns-head"><textarea class="ns-title">philosophy of f j y J Q and f d l</textarea></div>
      <div class="nc-wrap" style="width: 240px"><input class="nc-name" value="philosophy" /></div>
      <div class="sh-wrap" style="width: 480px"><input class="sh-title" value="philosophy" /></div>
      <div class="dl-form" style="width: 480px"><textarea class="dl-line">philosophy</textarea><button type="button">Ask</button></div>
    </div>
    <div class="page asking" style="width: 900px"><div class="ask-main"><div class="ask-claim"><textarea class="ask-words big">philosophy of f j y J Q and f d l</textarea></div></div></div>
    <div class="bring-head" style="width: 600px"><textarea class="bring-title">philosophy</textarea></div>
    <div class="note-wrap" style="width: 260px; padding: 24px"><textarea class="note-input">philosophy</textarea></div>
    <div class="page graph"><div class="gfoot"><input class="gfoot-find" /></div></div>
    <div class="page settings">
      <div class="scroller">
        <div class="set-part set-look">
          <div class="looks"><div class="look-lectern"><a class="look-try">On your page</a></div><div class="look-case"></div></div>
          <div class="set-graph-block">
            <div class="set-graph-band">
              <div class="set-graph-plate"><div class="sgp-art"></div><div class="sgp-foot"><span class="sgp-name">Atlas</span><a class="look-try">On your graph</a></div></div>
              <div class="set-graphs"><button class="set-graph"><span class="sg-emb"></span><span class="sg-name">Uranographia</span></button></div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="page library"><div class="lib-body has-flap"><aside class="lib-flap"><div class="lib-flap-go"><a class="primary lib-flap-open">Read</a></div></aside></div></div>
    <div class="book turned"><aside class="margin left"><div class="summon answer mk-agent mk-inferred" data-agent="claude"><div class="ans-body">An answer</div></div></aside></div>
  `,
});

await t.runner.check('folded Studio dashboard clears #rail-corner across all 11 themes', async () => {
  for (const theme of THEMES) {
    const padTop = await p.evaluate((th) => {
      const h = document.documentElement;
      h.dataset.theme = th;
      h.dataset.light = 'day';
      h.dataset.nav = 'left';
      h.dataset.railFolded = 'true';
      h.dataset.surface = 'studio';
      delete h.dataset.railPeek;
      return parseFloat(getComputedStyle(document.querySelector('#main .page.studio-table')).paddingTop);
    }, theme);
    ok(padTop >= 44, `${theme}: expected studio-table paddingTop >= 44px when folded, got ${padTop}px`);
  }
});

await t.runner.check('Zwischenraum title cap, Plan cloth band, and day Graph .gfoot dark surface', async () => {
  const got = await p.evaluate(() => {
    const h = document.documentElement;
    h.dataset.theme = 'zwischenraum';
    h.dataset.light = 'day';
    const titleMost = getComputedStyle(h).getPropertyValue('--title-most').trim();
    const planBorderImg = getComputedStyle(document.querySelector('.ch-plan-slot')).borderImageSource;
    const gfootBg = getComputedStyle(document.querySelector('.page.graph .gfoot')).backgroundColor;
    const m = gfootBg.match(/\d+/g)?.map(Number) || [255, 255, 255];
    return { titleMost, planBorderImg, gfootBg, gfootMaxChannel: Math.max(m[0], m[1], m[2]) };
  });
  ok(/148/.test(got.titleMost), `expected Zwischenraum --title-most capped at 148u, got ${got.titleMost}`);
  ok(got.planBorderImg.includes('conic-gradient') || got.planBorderImg.includes('rgb(12, 12, 11)'), `expected Plan cloth band, got ${got.planBorderImg}`);
  ok(got.gfootMaxChannel < 40, `expected dark .gfoot surface by day in Zwischenraum, got ${got.gfootBg}`);
});

await t.runner.check('Selvedge readable Settings graph names and folded corner clears warp when present', async () => {
  const got = await p.evaluate(() => {
    const h = document.documentElement;
    h.dataset.theme = 'selvedge';
    h.dataset.light = 'day';
    h.dataset.nav = 'left';
    h.dataset.railFolded = 'true';
    h.dataset.surface = 'studio';
    const orn = document.getElementById('ornament');
    delete orn.dataset.svWarp;
    const cornerWithoutWarp = parseFloat(getComputedStyle(document.querySelector('#rail-corner')).left);
    const sgFont = getComputedStyle(document.querySelector('.sg-name')).fontFamily;
    const sgpFont = getComputedStyle(document.querySelector('.sgp-name')).fontFamily;
    const tryFont = getComputedStyle(document.querySelector('.look-try')).fontFamily;
    h.dataset.surface = 'reader';
    orn.dataset.svWarp = '1';
    const cornerLeftReader = parseFloat(getComputedStyle(document.querySelector('#rail-corner')).left);
    return { cornerWithoutWarp, sgFont, sgpFont, tryFont, cornerLeftReader };
  });
  ok(got.cornerWithoutWarp < 20, `Selvedge folded corner without warp should stay flush, got left=${got.cornerWithoutWarp}px`);
  ok(!/Jacquard/i.test(got.sgFont), `Settings graph list should not use Jacquard 24, got ${got.sgFont}`);
  ok(!/Jacquard/i.test(got.sgpFont), `Settings graph plate name should not use Jacquard 24, got ${got.sgpFont}`);
  ok(!/Jacquard/i.test(got.tryFont), `Settings "On your page/graph" should not use Jacquard 24, got ${got.tryFont}`);
  ok(got.cornerLeftReader >= 30, `Selvedge folded corner should clear warp strip on Reader, got left=${got.cornerLeftReader}px`);
});

await t.runner.check('Fair Sheet folded corner clears double neatline & 1280 Settings compact height', async () => {
  const got = await p.evaluate(() => {
    const h = document.documentElement;
    h.dataset.theme = 'fairsheet';
    h.dataset.light = 'day';
    h.dataset.nav = 'left';
    h.dataset.railFolded = 'true';
    h.dataset.surface = 'settings';
    const corner = getComputedStyle(document.querySelector('#rail-corner'));
    const looksH = parseFloat(getComputedStyle(document.querySelector('.looks')).height);
    return { left: parseFloat(corner.left), top: parseFloat(corner.top), looksH };
  });
  ok(got.left >= 24, `Fair Sheet folded corner left should clear neatline (>=24px), got ${got.left}px`);
  ok(got.looksH <= 260, `Settings .looks at 800px height should stay compact (<=260px), got ${got.looksH}px`);
});

await t.runner.check('Glossa .lib-flap .primary aligns flush & Habitus facing margin answer keeps compact padding', async () => {
  const got = await p.evaluate(() => {
    const h = document.documentElement;
    h.dataset.theme = 'glossa';
    const glossaMarginLeft = parseFloat(getComputedStyle(document.querySelector('.lib-flap .primary')).marginLeft);
    h.dataset.theme = 'habitus';
    const habCard = getComputedStyle(document.querySelector('.book.turned .margin > .summon.mk-agent'));
    return {
      glossaMarginLeft,
      habPadLeft: parseFloat(habCard.paddingLeft),
      habPadRight: parseFloat(habCard.paddingRight),
    };
  });
  equal(got.glossaMarginLeft, 0, 'Glossa .lib-flap .primary flush with text column');
  ok(got.habPadLeft <= 16 && got.habPadRight <= 12, `Habitus facing margin card padding too wide: ${got.habPadLeft} / ${got.habPadRight}`);
});

await t.runner.check('editable italic title and note fields keep overhang room on both sides without shifting text across all 11 themes', async () => {
  const fields = [
    { sel: 'textarea.ns-title', alignParent: '.ns-head' },
    { sel: '.nc-name' },
    { sel: 'input.sh-title', alignParent: '.sh-wrap' },
    { sel: '.begin-title', alignParent: '.begin-in' },
    { sel: '.blank-title', alignParent: '.blank-sheet .cm-line' },
    { sel: '.pp-field.pp-book' },
    { sel: '.pp-about' },
    { sel: '.ch-plan-text' },
    { sel: '.tb-slip-editor' },
    { sel: '.note-input' },
    { sel: '.dl-line', alignParent: '.dl-form' },
    { sel: '.ask-words.big' },
    { sel: '.bring-title' },
  ];
  for (const theme of THEMES) {
    const failures = await p.evaluate(([th, list]) => {
      document.documentElement.dataset.theme = th;
      document.documentElement.dataset.light = 'day';
      const bad = [];
      for (const { sel, alignParent } of list) {
        const el = document.querySelector(sel);
        if (!el) { bad.push(`${sel}: missing`); continue; }
        const cs = getComputedStyle(el);
        const fs = parseFloat(cs.fontSize) || 16;
        const pl = parseFloat(cs.paddingLeft);
        const pr = parseFloat(cs.paddingRight);
        const need = Math.min(fs * 0.22, 16);
        if (pl < need - 0.5 || pr < need - 0.5) {
          bad.push(`${sel}: pad ${pl.toFixed(1)}/${pr.toFixed(1)} < ${need.toFixed(1)} (fs=${fs.toFixed(1)})`);
        }
        if (alignParent) {
          const par = document.querySelector(alignParent);
          const pcs = getComputedStyle(par);
          const expectedLeft = par.getBoundingClientRect().left + parseFloat(pcs.paddingLeft);
          const actualTextLeft = el.getBoundingClientRect().left + pl;
          if (Math.abs(actualTextLeft - expectedLeft) > 1.5) {
            bad.push(`${sel}: text shifted by ${(actualTextLeft - expectedLeft).toFixed(1)}px`);
          }
        }
      }
      return bad;
    }, [theme, fields]);
    equal(failures, [], `${theme}: editable italic field overhang/alignment`);
  }
});

await t.finish();
