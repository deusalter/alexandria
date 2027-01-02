/* The Reader before you have a book: the ten classics and the guide, each open at its first page, set as the Reader sets it.
   Read puts it on your shelf and takes the frame away: you go on in the words you see. */
import { makeFlow } from '../../reader/flow.js';
import { fit } from '../../reader/type.js';
import { chooseFiles } from '../adding.js';
import { api, refresh } from '../archive.js';
import { on } from '../bus.js';
import { keyLabel } from '../commands.js';
import { h } from '../dom.js';
import { openGuide } from '../guide.js';
import { hand } from '../hand.js';
import { announce } from '../pieces.js';
import { go, openTarget } from '../router.js';
import { scale, textZoom } from '../scale.js';
import { store } from '../store.js';
import { handLine } from '../whole.js';
import { applyPendingPharosMark } from '../pharos/mark.js';

let last = null; // the one you had come to, when you are back
const same = (a, b) => a.toLowerCase().replace(/^the /, '') === b.toLowerCase().replace(/^the /, '');

/** otherwise(): what stands here when the books cannot be told. Returns what to do when you leave. */
export function firstBook(host, otherwise, { trial = false } = {}) {
  const list = h('div', { class: 'first-list', role: 'listbox', 'aria-label': 'Books', tabindex: '0' }), over = h('header', { class: 'first-over' }), leaf = h('div', { class: 'first-leaf' }), act = h('button', { type: 'button', class: 'primary', onclick: () => read() }, 'Read'), said = h('p', { role: 'alert' });
  const sheet = h('section', { class: 'first-sheet' }, over, leaf, h('div', { class: 'first-do' }, act, said)), page = h('div', { class: 'page first-book even' }, h('div', { class: 'first-side' }, list, h('button', { type: 'button', class: 'word', onclick: chooseFiles }, 'Add your own')), sheet);
  let books = [], pages = {}, at = 0, busy = false, dead = false, flow = null, shown = null, turn = 0; host.append(page);

  const flowType = () => {
    const { size, leading, measure: chars } = hand.layout.tune || {};
    const own = Object.fromEntries(Object.entries({ size, leading, chars }).filter(([, v]) => v != null));
    return { ...fit({ ...store.get('type', {}), ...own }), turned: false, numbers: false };
  };

  async function read() {
    const b = books[at]; if (busy || !b) return; if (b.name === 'guide') return void openGuide(); // the guide is put there by itself
    busy = true; said.textContent = ''; act.textContent = 'Adding…'; act.setAttribute('aria-disabled', 'true'); announce(`Adding ${b.title}.`);
    try { const { work } = await api('POST', '/api/starters/' + b.name); await refresh(); if (b.name === 'moby-dick') await applyPendingPharosMark(work.id).catch(() => {}); if (!dead) go(pages[b.name] ? `#reader/t-${work.id.slice(2)}-${pages[b.name][0].text}` : openTarget(work.id)); }
    catch (e) { said.textContent = e.message; busy = false; act.textContent = 'Read'; act.removeAttribute('aria-disabled'); }
  }
  /** Its first page, from the Reader's own hand. The one before it stays until this one is set. */
  async function set() {
    const mine = ++turn, b = books[at], p = pages[b.name], run = h('div', { class: 'first-run coming' });
    if (!p) { flow?.destroy(); shown?.remove(); flow = shown = null; return; } leaf.append(run);
    const next = makeFlow(run, { chapters: p.map(t => ({ id: t.text, title: '' })), load: async id => { const t = p.find(x => x.text === id); return { lang: 'en', footnotes: [], marks: [], ...t, id, title: same(t.title, b.title) || same(t.title, b.short) ? '' : t.title }; }, type: flowType(), scale: () => scale * textZoom(), keys: b.name === 'guide' ? keyLabel : null });
    await next.go(p[0].text).catch(e => console.error('first page', e));
    for (let i = 0; i < 30 && p[1] && run.children.length < 2; i++) await new Promise(r => requestAnimationFrame(r)); // a short poem, and the next below it
    if (dead || mine !== turn) { next.destroy(); run.remove(); return; }
    flow?.destroy(); shown?.remove(); flow = next; shown = run; run.classList.remove('coming'); measured();
  }
  let seen = null; // the column itself is watched too: it moves in when its typeface comes, and may be another one then
  const measured = () => { const col = shown?.querySelector('.column'); if (!col) return; if (col !== seen) { if (seen) sized.unobserve(seen); sized.observe(seen = col); } sheet.style.setProperty('--first-in', Math.round(col.getBoundingClientRect().left - sheet.getBoundingClientRect().left) + 'px'); }, sized = new ResizeObserver(() => requestAnimationFrame(measured)); sized.observe(leaf);
  const line = () => { [...list.children].forEach((row, i) => i !== at && row.lastChild.replaceChildren()); handLine(list.children[at].lastChild, books[at].title); };
  function draw() {
    const b = books[at], [name, second] = b.title.split(/(?<=;) /); if (!trial) last = b.name; said.textContent = ''; // as a title page has it: Moby-Dick; whole, and smaller, or, The Whale
    [...list.children].forEach((row, i) => row.setAttribute('aria-selected', String(i === at))); list.setAttribute('aria-activedescendant', 'first-' + at); list.children[at].scrollIntoView({ block: 'nearest' }); act.setAttribute('aria-label', 'Read ' + b.title);
    over.replaceChildren(h('h1', { class: 'first-title' + (name.length > 14 ? ' long' : '') }, name.split(/(\S+-\S+)/).map((x, i) => (i % 2 ? h('span', null, x) : x)), second ? [' ', h('small', null, second)] : null), h('p', { class: 'first-by' }, b.author + (b.translator ? ', translated by ' + b.translator : ''))); line(); return set();
  }
  const to = i => { if (busy || i === at || !books[i]) return; at = i; draw(); };
  page.addEventListener('keydown', e => {
    if (trial || e.ctrlKey || e.metaKey || e.altKey) return; const n = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: books.length - 1 }[e.key];
    if (n !== undefined) { e.preventDefault(); to(n); } else if (e.key === 'Enter' && e.target === list) { e.preventDefault(); read(); }
  });
  const off = on('theme', () => { if (page.isConnected && books.length) { line(); if (flow) flow.setType(flowType()); else set(); } });
  Promise.all([api('GET', '/api/starters'), api('GET', '/api/starters/first-pages')]).then(([got, first]) => {
    if (dead) return; pages = first; books = [...(got.guide ? [{ ...got.guide, name: 'guide' }] : []), ...got.books]; if (!books.length) throw new Error('none');
    const classicIdx = books.findIndex(b => b.name !== 'guide');
    at = trial ? Math.max(0, classicIdx) : Math.max(0, books.findIndex(b => b.name === last));
    list.append(...books.map((b, i) => h('div', { class: 'first-row', role: 'option', id: 'first-' + i, 'aria-label': `${b.title}, ${b.author}`, onclick: () => to(i), ondblclick: trial ? null : read }, h('b', null, b.short || b.title), h('i', { 'aria-hidden': 'true' }))));
    return draw().finally(() => { page.classList.add('here'); if (!dead && !trial && document.activeElement === document.body) list.focus({ preventScroll: true }); });
  }).catch(() => { if (!dead) page.replaceWith(otherwise()); });
  return () => { dead = true; off(); sized.disconnect(); flow?.destroy(); page.remove(); };
}
