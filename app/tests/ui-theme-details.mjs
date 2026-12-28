#!/usr/bin/env node
// Small things a theme can get wrong by what it says of everything, looked at in every theme: a passage you arrive at glows
// and nothing stays around it; the mark whose note you are at stands out without a box around each of its lines; verses and
// quotations keep their space; the names over a leaf on your desk keep whole, with no rule upon the first line; the question
// under an agent's note is not stretched across the margin.
import fs from 'node:fs';
import { openBare, equal, ok } from './helpers/bare.mjs';

const THEMES = fs.readdirSync(new URL('../ui/themes/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
// In the order of index.html: the themes stand before the page, and win over it only by what they name.
const KINDS = ['mark', 'note', 'crossref', 'objection', 'question'], KEPT = ['<div class="blk stanza"><span class="line">A verse</span></div>', '<blockquote class="blk blk-quote">A quotation</blockquote>', '<div class="blk letter">A letter</div>', '<figure class="blk plate">A picture</figure>'];
const t = await openBare(['css/shell.css', 'css/scale.css', ...THEMES.map((name) => `themes/${name}/theme.css`), 'css/page.css', 'css/desk.css', 'css/mind.css']);
const body = `<div class="book"><p class="flash">A paragraph you came to.</p><p><mark class="hl flash">Marked words you came to</mark></p><aside class="margin left"><div class="gloss mk-agent" data-agent="claude"><div class="gx">A note</div><div class="gf label">Does he mean slowly, or on purpose?</div></div></aside><aside class="margin right"><div class="note flash">A note you came to</div></aside>${KINDS.map((k) => `<p><mark class="hl k-${k}" data-kind="${k}">Marked words</mark></p>`).join('')}${KEPT.join('')}</div>
<div class="dk mind mk-agent" data-agent="claude"><div class="dk-pile" style="width: 200px"><article class="leaf r on"><a class="lf-head" href="#x" style="font: 12px/16px monospace"><span class="lf-book">Emerson, Essays</span><span class="lf-chapter">SELF-RELIANCE</span></a></article></div></div>`;
const AGENTS = ['claude', 'codex', 'antigravity'];
const AGENT_PLACES = AGENTS.flatMap((a) => [
  `<div class="book"><aside class="margin left"><div class="gloss mk-agent mk-inferred" data-agent="${a}"><div class="gx" data-agent-text="${a}:reader-gloss">A gloss</div></div><div class="dl-a summon answer mk-agent mk-inferred" data-agent="${a}"><div class="ans-body"><p data-agent-text="${a}:reader-margin">A margin answer.</p></div></div></aside></div>`,
  `<div class="path"><div class="pa-why mk-agent" data-agent="${a}"><p data-agent-text="${a}:foot-path">A path reason.</p></div></div>`,
  `<div class="desk-host"><div class="page writing-page"><aside class="margin left"><div class="dl-a summon answer mk-agent mk-inferred" data-agent="${a}"><div class="ans-body"><p data-agent-text="${a}:studio-margin">A studio answer.</p></div></div></aside></div><div class="desk-dock"><div class="dl-a summon answer mk-agent" data-agent="${a}"><div class="ans-body"><p data-agent-text="${a}:studio-foot">A dock answer.</p></div></div></div></div>`,
  `<div class="page memory"><div class="db-turn mk-agent" data-agent="${a}"><p data-agent-text="${a}:notes-daybook">A note turn.</p></div><div class="turn mk-agent mk-inferred" data-agent="${a}"><p data-agent-text="${a}:notes-memory">A memory turn.</p></div></div>`,
  `<div class="dl-out"><div class="dl-talk"><div class="summon answer mk-agent mk-inferred" data-agent="${a}"><div class="ans-body"><p data-agent-text="${a}:ask-open">An open answer with <s data-agent-asked="line-through">crossed</s> and <u data-agent-asked="underline">marked</u> words.</p></div></div></div></div>`,
]).join('');
const p = await t.page({ reduced: false, body: body + '<p class="ec-say mk-agent on" data-agent="claude">A claim</p><p class="du-say mk-agent" data-agent="claude">A claim</p>' + AGENT_PLACES }), still = await t.page({ reduced: true, body });

for (const theme of THEMES) await t.runner.check(theme, async () => {
  const [stays, glows, broken, rule, set] = await p.evaluate((theme) => {
    Object.assign(document.documentElement.dataset, { theme, light: 'day' });
    const all = [...document.querySelectorAll('.flash')], css = (el) => getComputedStyle(el);
    for (const a of document.getAnimations()) a.finish();
    const bare = all.map((el) => { const c = el.cloneNode(true); c.classList.remove('flash'); el.after(c); const was = css(c), now = css(el), more = ['outlineStyle', 'boxShadow', 'borderTopStyle'].filter((k) => was[k] !== now[k]).map((k) => `${el.className}: ${k} ${now[k]}`); c.remove(); return more; });
    const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; };
    return [bare.flat(), all.map((el) => css(el).animationName), [...document.querySelectorAll('.lf-head > span')].filter((el) => lines(el) > 1).map((el) => el.textContent), css(document.querySelector('.lf-head')).borderBottomStyle, css(document.querySelector('.gf')).textAlign];
  }, theme);
  equal(stays, [], 'What stays around it');
  equal(glows, ['page-flash', 'page-flash', 'page-flash'], 'What it does');
  equal(broken, [], 'Names in two pieces');
  equal(rule, 'none', 'Under the names');
  ok(set !== 'justify', 'The question is stretched');
  equal(await p.evaluate(() => [...document.querySelectorAll('.ec-say, .du-say')].filter((el) => getComputedStyle(el).textAlign === 'justify').map((el) => el.className)), [], 'Claims that are stretched');
  // Who wants no movement sees where they came to as well: the same light, that is there and then is not.
  equal(await still.evaluate((theme) => {
    Object.assign(document.documentElement.dataset, { theme, light: 'day' });
    return [...document.querySelectorAll('.flash')].map((el) => { // you arrive anew in every theme
      el.classList.remove('flash'); const bare = getComputedStyle(el).backgroundColor; el.classList.add('flash');
      const [a] = el.getAnimations(), at = (ms) => { if (a) a.currentTime = ms; return getComputedStyle(el).backgroundColor; };
      a?.pause(); return at(1) === at(1300) && at(1) !== bare;
    });
  }, theme), [true, true, true], 'The light without movement');
  for (const light of ['day', 'night']) {
    const [boxed, alike, tight, lined, lostAsked] = await p.evaluate((light) => {
      document.documentElement.dataset.light = light;
      const css = (el) => getComputedStyle(el), SHOWS = ['backgroundColor', 'boxShadow', 'textDecorationLine', 'textDecorationColor', 'textDecorationThickness', 'borderBottomColor'], look = (el) => SHOWS.map((k) => css(el)[k]).join();
      const marks = [...document.querySelectorAll('mark[data-kind]')], was = marks.map(look); marks.forEach((m) => m.classList.add('lit'));
      const got = [marks.filter((m) => css(m).outlineStyle !== 'none').map((m) => m.dataset.kind), marks.filter((m, i) => look(m) === was[i]).map((m) => m.dataset.kind),
        [...document.querySelectorAll('.stanza, .blk-quote, .letter, .plate')].filter((el) => css(el).marginBottom !== (el.matches('.stanza') ? css(el.parentElement).getPropertyValue('--line').trim() : css(el).marginTop)).map((el) => `${el.className} ${css(el).marginBottom}`),
        [...document.querySelectorAll('[data-agent-text]')].filter((el) => css(el).textDecorationLine !== 'none').map((el) => `${el.dataset.agentText}:${css(el).textDecorationLine}`),
        [...document.querySelectorAll('[data-agent-asked]')].filter((el) => !css(el).textDecorationLine.includes(el.dataset.agentAsked)).map((el) => `${el.tagName}:${css(el).textDecorationLine}`)];
      marks.forEach((m) => m.classList.remove('lit')); return got;
    }, light);
    equal(boxed, [], `A box around each line of a mark, by ${light}`); equal(alike, [], `Marks that look the same when you are at them, by ${light}`); equal(tight, [], 'Too little space below'); equal(lined, [], `Agent text carrying an unasked line, by ${light}`); equal(lostAsked, [], `Agent text lost an asked-for line, by ${light}`);
  }
});
await t.finish();
