#!/usr/bin/env node
import { openReader } from './helpers/reader.mjs'; import { prepare } from './looks/openings.mjs';
const T0 = Date.now(), say = (...a) => console.log('FAIL PROBE', ((Date.now() - T0) / 1000).toFixed(1), ...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x))), t = await openReader(['w-moby-dick']); await prepare(t.dir); await t.restart();
const measure = () => { const x = document.querySelector('.cm-scroller'), l = [...document.querySelectorAll('.cm-line:is(.ed-opening, .ed-part)')].map((e) => [e.textContent.slice(0, 12), Math.round(e.getBoundingClientRect().top)]); return [document.documentElement.dataset.theme, x?.scrollTop, x?.scrollHeight, l]; };
for (const [theme, n] of [['zwischenraum', '03'], ['zwischenraum', '03'], ['zwischenraum', '03'], ['zwischenraum', '02'], ['mordant', '03'], ['selvedge', '03'], ['fairsheet', '03'], ['engine', '03'], ['habitus', '03'], ['legenda', '03'], ['lucubration', '03']]) {
  const init = `(() => { window.__log = []; const go = () => { const s = document.querySelector('.cm-scroller'); const v = s ? s.scrollTop + '/' + s.scrollHeight : '-'; if (window.__log.at(-1)?.[1] !== v) window.__log.push([Math.round(performance.now()), v]); requestAnimationFrame(go); }; go(); })()`;
  const p = await t.page('#studio/ms-the-salt-road/' + n, { query: '?fresh&theme=' + theme + '&light=day', ready: '.cm-content', init }); await p.waitForTimeout(1800); say(theme, n, await p.evaluate(measure), await p.evaluate(() => window.__log.slice(0, 14))); await p.close();
}
process.exitCode = 1; setTimeout(() => process.exit(1), 500);
