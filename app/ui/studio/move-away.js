/* "Move to another book", in a chapter's own card: the other books by name, typing narrows them, Enter moves the chapter
   to the end (or of the part you choose). What cannot go along is said first, in one line. */
import { h } from '../reader/set.js';

const plain = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** o: { card, books: [{ id, title }], api, from, n, move(to, part), back() } -> { close() } */
export function moveAway(o) {
  let rows = [], on = 0, step = null, asked = 0;
  const field = h('input', { type: 'text', class: 'pp-field pp-name', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pp-away-list' });
  const list = h('div', { class: 'pp-away-list', id: 'pp-away-list', role: 'listbox' });
  const says = h('p', { class: 'pp-away-says', role: 'status', hidden: true });
  const acts = h('div', { class: 'pp-acts', hidden: true });
  const el = h('div', { class: 'pp-away' }, field, list, says, acts);
  const draw = () => {
    const q = plain(field.value.trim()), shown = rows.filter((r) => plain(r.name).includes(q));
    on = Math.max(0, Math.min(on, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((r, i) => h('button', { type: 'button', role: 'option', tabindex: '-1', id: 'pp-away-' + i, class: 'pp-proj-row', 'aria-selected': String(i === on), onclick: () => r.act() }, r.name)) : [h('p', { class: 'pp-none' }, 'No such book.')]));
    if (shown.length) field.setAttribute('aria-activedescendant', 'pp-away-' + on); else field.removeAttribute('aria-activedescendant');
    list.children[on]?.scrollIntoView?.({ block: 'nearest' });
    return shown;
  };
  const choose = (label, next, at = 0) => { field.value = ''; field.placeholder = label; field.setAttribute('aria-label', label); rows = next; on = at; draw(); };
  const fail = (e) => { says.hidden = false; says.textContent = e?.message || 'It could not be moved.'; };
  async function go(book, part) {
    const mine = ++asked;
    let line = '';
    try { line = (await o.api('GET', `/api/manuscripts/${o.from}/chapters/${o.n}/move?to=${encodeURIComponent(book.id)}`)).says; } catch (e) { if (mine === asked) fail(e); return; }
    if (mine !== asked || !el.isConnected) return;
    const move = () => { asked++; o.move(book, part); };
    if (!line) { move(); return; }
    step = 'sure';
    const yes = h('button', { type: 'button', onclick: move }, 'Move to ' + book.title);
    says.hidden = false; says.textContent = line; list.hidden = field.hidden = true; acts.hidden = false;
    acts.replaceChildren(h('button', { type: 'button', onclick: () => o.back() }, 'Cancel'), yes);
    yes.focus({ preventScroll: true });
  }
  async function toParts(book) {
    const mine = ++asked;
    let parts = [];
    try { parts = (await o.api('GET', `/api/manuscripts/${book.id}/draft`)).manuscript.parts || []; } catch (e) { if (mine === asked) fail(e); return; }
    if (mine !== asked || !el.isConnected) return;
    if (parts.length < 2) { go(book, parts[0]?.n); return; }
    step = 'part';
    choose('To which part', parts.map((p, i) => ({ name: p.title || 'Part ' + (i + 1), act: () => go(book, p.n) })), parts.length - 1); // the last is the end of the book
    field.focus({ preventScroll: true });
  }
  choose('Move to which book', o.books.map((b) => ({ name: b.title || 'Untitled', act: () => toParts({ id: b.id, title: b.title || 'Untitled' }) })));
  field.addEventListener('input', () => { on = 0; draw(); });
  el.addEventListener('keydown', (e) => {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape') o.back();
    else if (step !== 'sure' && by) { on += by; draw(); }
    else if (step !== 'sure' && e.key === 'Enter') list.children[on]?.click();
    else if (e.key !== 'Enter' && e.key !== ' ') { if (!e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation(); return; } // letters are for the box
    else { e.stopPropagation(); return; } // Enter presses the button that is chosen
    e.preventDefault(); e.stopPropagation();
  });
  o.card.classList.add('is-away');
  o.card.append(el);
  field.focus({ preventScroll: true });
  return { close() { asked++; o.card.classList.remove('is-away'); el.remove(); } };
}
