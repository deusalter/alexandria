/* The Reader before you have a book: the ten classics and the guide, each open at its first words. Read puts it on your shelf and goes on from there. */
import { chooseFiles } from '../adding.js';
import { api, refresh } from '../archive.js';
import { on } from '../bus.js';
import { h } from '../dom.js';
import { openGuide } from '../guide.js';
import { announce, toast } from '../pieces.js';
import { go, openTarget } from '../router.js';
import { handLine } from '../whole.js';

let last = null; // the one you had come to, when you are back

/** otherwise(): what stands here when the books cannot be told. */
export async function firstBook(host, otherwise) {
  const list = h('div', { class: 'first-list', role: 'listbox', 'aria-label': 'Books', tabindex: '0' }), sheet = h('section', { class: 'first-sheet' }), page = h('div', { class: 'page reader first-book even' }, h('div', { class: 'first-side' }, list, h('button', { type: 'button', class: 'word', onclick: chooseFiles }, 'Add your own')), sheet);
  host.append(page); let books = [], busy = false;
  try { const got = await api('GET', '/api/starters'); books = [...(got.guide ? [{ ...got.guide, name: '' }] : []), ...got.books].filter(b => b.opens); } catch { books = []; }
  if (!page.isConnected) return; if (!books.length) { page.replaceWith(otherwise()); return; }
  let at = Math.max(0, books.findIndex(b => b.name === last));
  const read = async () => {
    const b = books[at]; if (busy) return; if (!b.name) return void openGuide(); // the guide is put there by itself
    busy = true; const act = sheet.querySelector('.primary'); act.textContent = 'Adding…'; act.setAttribute('aria-disabled', 'true'); announce(`Adding ${b.title}.`);
    try { const { work } = await api('POST', '/api/starters/' + b.name); await refresh(); if (page.isConnected) go(b.opens.text ? `#reader/t-${work.id.slice(2)}-${b.opens.text}` : openTarget(work.id)); }
    catch (e) { toast(e.message); busy = false; if (page.isConnected) draw(); }
  };
  const lines = () => { handLine(list.children[at].querySelector('i'), books[at].title); handLine(sheet.querySelector('.first-line'), books[at].title, { size: 3.4 }); };
  function draw() {
    const b = books[at], held = sheet.contains(document.activeElement); last = b.name;
    [...list.children].forEach((row, i) => { row.setAttribute('aria-selected', String(i === at)); row.querySelector('i').replaceChildren(); }); list.setAttribute('aria-activedescendant', 'first-' + at); list.children[at].scrollIntoView({ block: 'nearest' });
    const [name, second] = b.title.split(/(?<=;) /); // as a title page has it: Moby-Dick; and smaller, or, The Whale
    sheet.replaceChildren(h('h1', { class: 'first-title' + (name.length > 14 ? ' long' : '') }, name, second ? [' ', h('small', null, second)] : null), h('p', { class: 'first-by' }, b.author + (b.translator ? ', translated by ' + b.translator : '')), h('i', { class: 'first-line', 'aria-hidden': 'true' }),
      h('p', { class: 'first-words' + (/\n/.test(b.opens.words) ? ' verse' : '') + (b.opens.words.length < 130 ? ' few' : '') }, b.opens.words), h('button', { type: 'button', class: 'primary', 'aria-label': 'Read ' + b.title, onclick: read }, 'Read'));
    if (held) sheet.querySelector('.primary').focus(); lines();
  }
  const to = i => { if (busy || i === at || !books[i]) return; at = i; draw(); };
  list.append(...books.map((b, i) => h('div', { class: 'first-row', role: 'option', id: 'first-' + i, 'aria-label': `${b.title}, ${b.author}`, onclick: () => to(i), ondblclick: read }, h('b', null, b.short || b.title), h('i', { 'aria-hidden': 'true' }))));
  page.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const n = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: books.length - 1 }[e.key];
    if (n !== undefined) { e.preventDefault(); to(n); } else if (e.key === 'Enter' && e.target === list) { e.preventDefault(); read(); }
  });
  draw(); if (document.activeElement === document.body) list.focus({ preventScroll: true });
  const off = on('theme', () => (page.isConnected ? lines() : off())); document.fonts.ready.then(() => page.isConnected && lines());
}
