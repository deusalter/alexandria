#!/usr/bin/env node
// Where you arrive, in every theme: the passage glows for a moment and nothing is drawn around it that stays; and the
// names over a leaf on your desk keep whole.
import fs from 'node:fs';
import { openBare, equal } from './helpers/bare.mjs';

const THEMES = fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
// In the order of index.html: the themes stand before the page, and win over it only by what they name.
const t = await openBare(['css/shell.css', 'css/scale.css', ...THEMES.map((name) => `themes/${name}/theme.css`), 'css/page.css', 'css/mind.css']);
const p = await t.page({ reduced: false, body: `<div class="book"><p class="flash">A paragraph you came to.</p><p><mark class="hl flash">Marked words you came to</mark></p><aside class="margin right"><div class="note flash">A note you came to</div></aside></div>
<div class="dk mind mk-agent" data-agent="claude"><div class="dk-pile" style="width: 200px"><article class="leaf r on"><a class="lf-head" style="font: 12px/16px monospace"><span class="lf-book">Emerson, Essays</span><span class="lf-chapter">SELF-RELIANCE</span></a></article></div></div>` });

for (const theme of THEMES) await t.runner.check(theme, async () => {
  const [stays, glows, broken] = await p.evaluate((theme) => {
    Object.assign(document.documentElement.dataset, { theme, light: 'day' });
    const all = [...document.querySelectorAll('.flash')], css = (el) => getComputedStyle(el);
    for (const a of document.getAnimations()) a.finish();
    const bare = all.map((el) => { const c = el.cloneNode(true); c.classList.remove('flash'); el.after(c); const was = css(c), now = css(el), more = ['outlineStyle', 'boxShadow', 'borderTopStyle'].filter((k) => was[k] !== now[k]).map((k) => `${el.className}: ${k} ${now[k]}`); c.remove(); return more; });
    const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; };
    return [bare.flat(), all.map((el) => css(el).animationName), [...document.querySelectorAll('.lf-head > span')].filter((el) => lines(el) > 1).map((el) => el.textContent)];
  }, theme);
  equal(stays, [], 'What stays around it');
  equal(glows, ['page-flash', 'page-flash', 'page-flash'], 'What it does');
  equal(broken, [], 'Names in two pieces');
});
await t.finish();
