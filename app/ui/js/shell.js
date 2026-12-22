/* The frame around every place: the head, drawing the open place, and starting the app.
   What a place must provide, and what it is given, is in docs/PLACES.md. */
import { askOnRedraw, openAsk } from './ask.js';
import { A, known } from './archive.js';
import { on } from './bus.js';
import { h } from './dom.js';
import { hand } from './hand.js';
import { clearPlaceKeys, onKey, toggleKeys } from './keys.js';
import { drawFurniture } from './page.js';
import { toast } from './pieces.js';
import { places } from './places/index.js';
import { PLACES, back, behind, go, lastText, parse, placeName, replace, savedScroll, scrollTop, startRouter } from './router.js';
import { fitScale } from './scale.js';
import { state } from './state.js';
import { loadStore, store } from './store.js';
import { decorate, lightFor, slot, themeMenu, themeOrder, themes, wear } from './themes.js';

// ---------- the head ----------
// The head never leaves the screen: it condenses step by step until it fits (below about 1200 px it
// starts condensed). Whatever a theme's fonts do, the check is made on the head as drawn.
function fitHead() {
  const html = document.documentElement, row = document.querySelector('#head .head-row'); if (!row) return;
  // Overflow, a control past the edge, or two neighbours drawn over each other (a theme's letter-spacing
  // or fixed widths can make the open-text labels run into the next place).
  const clash = () => {
    const els = [...row.querySelectorAll('#places .place, .tool')].filter(e => e.offsetParent !== null);
    for (let i = 1; i < els.length; i++) {
      const a = els[i - 1], b = els[i].getBoundingClientRect();
      if (Math.abs(a.getBoundingClientRect().top - b.top) > 20) continue;
      const ends = [a, ...a.querySelectorAll('.sub')].map(e => e.getBoundingClientRect().right);
      if (Math.max(...ends) > b.left + 1) return true;
    }
    return false;
  };
  const over = () => row.scrollWidth > row.clientWidth + 1 || [...row.querySelectorAll('.tool')].some(b => b.getBoundingClientRect().right > innerWidth - 2) || clash();
  // Two dials. data-sub: the open texts beside Reader and Studio (full: book and place; book: the book only;
  // none). data-head: the tools (w: words; s1: short words; s2: tighter; s3: Back names the place only; s4: no wordmark; c1: icons; c2: swatch; c3: Back
  // arrow only; c4: no wordmark). At 1280 and wider the open book is always named (full, then book only)
  // and the tools give way instead; below 1280 the names go first and the words last.
  const wide = innerWidth >= 1280;
  const steps = wide
    ? [['full', 'w'], ['book', 'w'], ['book', 's1'], ['book', 's2'], ['book', 's3'], ['book', 's4'], ['book', 'c1'], ['book', 'c2'], ['book', 'c3'], ['book', 'c4']]
    : [['book', 'w'], ['none', 'w'], ['none', 's1'], ['none', 's2'], ['none', 's3'], ['none', 's4'], ['none', 'c1'], ['none', 'c2'], ['none', 'c3'], ['none', 'c4']];
  let lv = 0;
  const set = () => { html.dataset.sub = steps[lv][0]; html.dataset.head = steps[lv][1]; };
  set();
  while (over() && lv < steps.length - 1) { lv++; set(); }
}

function drawHead() {
  const nav = document.getElementById('places'); nav.innerHTML = '';
  const r = state.route;
  for (const p of PLACES) {
    const here = p.id === r.surface;
    const sub = openText(p.id);
    nav.append(h('a', { href: '#' + p.id, class: 'place' + (here ? ' here' : ''), 'aria-current': here ? 'page' : null, title: (sub ? p.name + ': ' + sub.textContent + '. ' : '') + p.line + ' (' + p.key + ')' },
      h('span', { class: 'n' }, p.key), ' ', h('span', { class: 'nm' }, p.name), sub));
  }
  const prev = behind();
  const b = document.getElementById('back');
  // Destination first: the place you will land in is what the label is for.
  // .bl-place the place, .bl-more ' · the book' (dropped at the tightest word step, s3; the spoken name keeps it)
  const bl = document.getElementById('back-label'); bl.innerHTML = '';
  if (!prev) bl.textContent = 'Back';
  else { const full = placeName(parse(prev.hash)), i = full.indexOf(' · '); bl.append(h('span', { class: 'bl-place' }, i < 0 ? full : full.slice(0, i)), i < 0 ? '' : h('span', { class: 'bl-more' }, full.slice(i))); }
  b.title = prev ? 'Back to ' + placeName(parse(prev.hash)) + ' (Alt+←)' : 'Nothing to go back to';
  b.setAttribute('aria-label', prev ? 'Back to ' + placeName(parse(prev.hash)) : 'Back');
  b.disabled = !prev;
  fitHead();
}

// Under Reader and Studio: the text each will open (what you had open last).
function openText(id) {
  if (!['reader', 'studio'].includes(id)) return null;
  const x = known(lastText(id)); if (!x) return null;
  let book, loc = '';
  if (id === 'studio') { const ms = A.get(x.manuscriptId); book = ms ? ms.title : ''; if (x.n) loc = ' · ' + x.n; }
  else { const w = x.workId ? A.get(x.workId) : x; book = w.short || w.title; if (x.short && x.workId) loc = ' · ' + x.short; }
  // .sb the book (always shown at 1280 and wider), .sl the place in it (dropped first)
  return h('span', { class: 'sub sub-' + id }, h('span', { class: 'sb' }, book), loc ? h('span', { class: 'sl' }, loc) : null);
}

// ---------- drawing a place ----------
/** What every place is given besides its host and its address. */
const ctx = {
  go, replace, back, onKey,
  furniture: drawFurniture,
  /** Draws the open place once more, now that what it waited for is here, where it was to be scrolled to. */
  again: () => render({ restore: landing }),
};
let landing = null; // where the last drawing was to be scrolled to

function render({ restore = null, keepScroll = false } = {}) {
  const r = state.route, main = document.getElementById('main');
  const keep = !keepScroll ? null : state.place && state.place.arriving ? landing : scrollTop();
  document.documentElement.dataset.surface = r.surface;
  askOnRedraw();
  if (state.place && state.place.destroy) try { state.place.destroy(); } catch (e) { console.error(e); }
  state.place = null;
  clearPlaceKeys();
  main.innerHTML = '';
  try { state.place = (places[r.surface] || places.library).mount(main, r, ctx) || {}; }
  catch (e) { console.error(e); state.place = {}; main.append(h('p', { class: 'err' }, 'This place failed to draw: ' + e.message)); }
  drawHead();
  const ornament = document.getElementById('ornament'); ornament.innerHTML = '';
  slot('ornament', ornament, { surface: r.surface, light: state.light });
  decorate(main, { surface: r.surface, light: state.light });
  hand.applyLayout();
  const scroll = landing = restore != null ? restore : keep != null ? keep : savedScroll(r);
  const scroller = main.querySelector('.scroller');
  if (scroller) scroller.scrollTop = 0;
  if (scroll != null) requestAnimationFrame(() => { const s = main.querySelector('.scroller'); if (s) s.scrollTop = scroll; });
  document.body.classList.remove('quiet');
}

function rememberPlace() {
  const r = state.route;
  if (store.get('lastPlace', null) !== r.hash) store.set('lastPlace', r.hash);
  if (store.get('lastPlaceState', null) !== r.state) store.set('lastPlaceState', r.state);
}

// ---------- starting ----------
function wireHead() {
  const id = x => document.getElementById(x);
  id('back').onclick = back;
  id('theme-btn').onclick = e => { e.stopPropagation(); themeMenu(); };
  id('hand-btn').onclick = () => hand.toggle();
  id('keys-btn').onclick = e => { e.stopPropagation(); toggleKeys(); };
  id('ask').onclick = () => openAsk();
  // Skip to the page: past the head, to where the place's work is (the Open button, the evidence, the text).
  id('skip').onclick = () => {
    document.body.classList.remove('quiet');
    const first = state.place.focus && state.place.focus();
    if (first) { first.focus(); return; }
    const main = id('main');
    (main.querySelector('.page a[href], .page button:not([disabled]), .page [tabindex="0"]') || main).focus();
  };
  document.addEventListener('click', e => {
    if (!e.target.closest('#theme-switch')) themeMenu(false);
    if (!id('keys').hidden && !e.target.closest('#keys, #keys-btn')) toggleKeys(false);
  });
  // The head gets out of the way while you read on; it is back as soon as you scroll up, or reach for it.
  document.addEventListener('scroll', e => {
    const s = e.target;
    if (!s.classList || !s.classList.contains('scroller') || !['reader', 'studio'].includes(state.route.surface)) return;
    const up = s.scrollTop < (s._axLast || 0) - 4; s._axLast = s.scrollTop;
    document.body.classList.toggle('quiet', s.scrollTop > 140 && !up);
  }, true);
  document.addEventListener('mousemove', e => { if (e.clientY < 70) document.body.classList.remove('quiet'); });
  id('head').addEventListener('focusin', () => document.body.classList.remove('quiet'));
  addEventListener('resize', () => { fitScale(); fitHead(); });
  // A theme's faces may come after it is put on, and are wider or narrower than what stood in for them.
  document.fonts.addEventListener('loadingdone', fitHead);
}

/** Starts the app: what it remembers, the theme, then the place you left. */
export async function start() {
  const q = new URLSearchParams(location.search), fresh = q.has('fresh');
  await loadStore({ fresh });
  const asked = q.get('theme') || store.get('theme', null);
  const theme = themes[asked] ? asked : themeOrder[0];
  wear(theme, themes[theme].conditions.includes(q.get('light')) ? q.get('light') : lightFor(theme));
  hand.start();
  wireHead();
  on('route', render);
  on('route', rememberPlace);
  on('archive:named', drawHead);
  on('address', () => { drawHead(); rememberPlace(); });
  on('theme', () => render({ keepScroll: true }));
  startRouter({ fresh });
  // Once, on the first visit.
  if (!store.get('hinted', false) && !q.has('nohint')) { store.set('hinted', true); setTimeout(() => toast('Press ? for help and keys.', 4200), 900); }
}
