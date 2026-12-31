#!/usr/bin/env node
// Tacet: how high a book stands on its staff, what stands on the rail beside a text, and that a 4 keeps its hairlines.
import assert from 'node:assert/strict';
import { authenticateContext, createRunner, createSampleEpub, importEpubApi, launchBrowser, startRealServer } from './ui-harness.mjs';

const runner = createRunner(), srv = await startRealServer(), browser = await launchBrowser();
const call = async (url, body, method = 'POST') => { const r = await fetch(srv.baseUrl + url, { method, headers: { ...srv.headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }); assert.ok(r.ok, `${url}: ${r.status}`); return r.json(); };
const add = async (title, year) => { const { id } = (await importEpubApi(srv.baseUrl, createSampleEpub({ title, author: 'By ' + title, year: '' }), title + '.epub')).work; if (year) await call('/api/works/' + id, { year }, 'PATCH'); return id; };
try {
  const late = await add('Late', 1899), early = await add('Early', 1658), middle = await add('Middle', 1841), none = await add('No year');
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); await authenticateContext(context, srv);
  const page = await context.newPage(); page.setDefaultTimeout(8000); const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${srv.baseUrl}/ui/index.html?fresh&theme=tacet&light=day#${hash}`); };
  await runner.check('books stand in Urtext score-edition bindings with engraved five-line bands', async () => {
    await open('library'); await page.waitForFunction(() => document.querySelectorAll('.st-book').length === 4);
    const info = await page.evaluate(() => [...document.querySelectorAll('.st-book')].map((b) => ({ high: b.getBoundingClientRect().height, stave: !!b.querySelector('.t-stave-top'), text: b.textContent.trim().length > 0 })));
    assert.ok(info.every((x) => x.high > 80 && x.stave && x.text), JSON.stringify(info));
  });
  await runner.check('when another book comes, it joins the shelf without a reload', async () => {
    const between = await add('Between', 1750); await page.waitForSelector(`#book-${between}`);
    assert.equal(await page.locator('.st-book').count(), 5);
  });
  await runner.check('on the rail beside a text stand the places you marked, and nothing else', async () => {
    const work = await (await fetch(`${srv.baseUrl}/api/works/${late}`, { headers: srv.headers })).json(), textId = (work.work || work).texts?.[0]?.id || `${late.replace(/^w-/, 't-')}-1`;
    await open('reader/' + textId); await page.waitForSelector('.t-playhead-rail'); assert.equal(await page.locator('.t-playhead-rail .t-marked').count(), 0); assert.ok(await page.locator('.t-playhead-rail').evaluateAll((all) => all.every((r) => r.querySelectorAll('svg line').length === 1)), 'the line alone');
    const block = page.locator('#main [data-block]').first(), id = await block.getAttribute('data-block'), text = await page.evaluate((i) => document.querySelector(`[data-block="${i}"]`).textContent, id);
    const said = text.trim().slice(10, 24), start = text.indexOf(said); await call('/api/annotations', { textId, block: id, start, end: start + said.length, quote: said, kind: 'mark' });
    await open('reader/' + textId); await page.waitForSelector('mark.hl'); await page.waitForFunction(() => document.querySelectorAll('.t-playhead-rail .t-marked').length === 1);
  });
  await runner.check('the letters of the display face keep their hairlines, however a rule sets them', async () => {
    for (const [place, ready] of [['settings/keys', '.page.settings h2'], ['sources', '.page.sources h1'], ['library/' + late, '.lib-title'], ['morning', '#main h1, #main h2'], ['errands', '#main h1, #main h2']]) {
      await open(place); await page.waitForSelector(ready);
      const thin = await page.evaluate(() => [...document.querySelectorAll('#main *, #head *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && /Bodoni/.test(getComputedStyle(e).fontFamily) && getComputedStyle(e).fontVariationSettings === 'normal').map((e) => e.textContent.trim().slice(0, 20)));
      assert.deepEqual(thin, [], place);
    }
  });
  await runner.check('a line that runs down the page bears heads, not notes lying on their side', async () => {
    const got = await page.evaluate(async () => {
      const { strand } = await import('/ui/themes/tacet/strand.js'), draw = (transform) => { const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); if (transform) g.setAttribute('transform', transform); strand(g, { from: 0, to: 200, hits: [20, 60, 60], half: () => 3, unit: 1, kind: 'people' }); return [g.querySelectorAll('ellipse').length, g.querySelectorAll('path').length]; };
      return [draw('translate(3 0) rotate(90)'), draw('translate(3 0) rotate(4)'), draw('')];
    });
    assert.deepEqual(got[0], [2, 1]); assert.equal(got[1][0], 0); assert.ok(got[1][1] > 2); assert.deepEqual(got[2], got[1]);
  });
  await runner.check('Book page uses unframed staves, barline primary cue, and keeps Bodoni hairlines', async () => {
    await open(`library/${late}/details`);
    await page.waitForSelector('.page.book-sheet .bs-title');
    const m = await page.evaluate(() => {
      const head = getComputedStyle(document.querySelector('.page.book-sheet .bs-head'));
      const act = document.querySelector('.page.book-sheet .bs-actions .primary');
      const actCss = act ? getComputedStyle(act) : null;
      const thin = [...document.querySelectorAll('#main *, #head *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && /Bodoni/.test(getComputedStyle(e).fontFamily) && getComputedStyle(e).fontVariationSettings === 'normal').map((e) => e.textContent.trim().slice(0, 20));
      return {
        stave: /repeating-linear-gradient/.test(head.backgroundImage),
        actBg: actCss?.backgroundColor,
        actRight: actCss?.borderRightWidth,
        thin,
      };
    });
    assert.ok(m.stave, 'Book page head draws a five-line staff');
    assert.notEqual(m.actBg, 'rgba(0, 0, 0, 0)', 'Primary cue has bold solid ground');
    assert.equal(m.actRight, '5px', 'Primary cue carries final double barline');
    assert.deepEqual(m.thin, [], 'Bodoni hairlines preserved on Book page');
  });
} finally { await browser.close(); await srv.stop(); }
process.exit(runner.finish() ? 1 : 0);
