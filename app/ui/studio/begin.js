// Before there is a manuscript, and when you want another: those you have, and one line to name a new one.
import { h } from '../reader/set.js';
import { UNTITLED } from './text.js';

// o: { ctx, all }
export function begin(host, { ctx, all }) {
  let kind = 'novel', busy = false; const list = all.slice();
  const field = h('input', { type: 'text', class: 'begin-title', placeholder: 'Title', autocomplete: 'off', maxlength: '300' }), said = h('p', { class: 'begin-said', role: 'status' });
  const pick = h('div', { class: 'begin-kinds', role: 'radiogroup', 'aria-label': 'Kind' }, [['novel', 'Novel'], ['essay', 'Essay']].map(([id, name]) => h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(id === kind), tabindex: id === kind ? '0' : '-1', onclick: () => choose(id), onkeydown: (e) => { if (/^Arrow/.test(e.key)) { e.preventDefault(); e.stopPropagation(); choose(kind === 'novel' ? 'essay' : 'novel'); } } }, name)));
  function choose(id) { kind = id; for (const b of pick.children) { const yes = b.dataset.id === id; b.setAttribute('aria-checked', String(yes)); b.tabIndex = yes ? 0 : -1; if (yes && pick.contains(document.activeElement)) b.focus(); } }
  async function make(e) {
    e.preventDefault(); const title = field.value.trim() || UNTITLED; if (busy) return; busy = true; said.textContent = '';
    try { const { manuscript } = await ctx.api('POST', '/api/manuscripts', { title, kind }); await ctx.made?.(manuscript); ctx.go('#studio/' + manuscript.id); } catch (x) { said.textContent = 'It could not be begun. ' + x.message; busy = false; }
  }
  const form = h('form', { class: 'begin-new', onsubmit: make }, field, pick, ctx.bring ? h('a', { class: 'begin-bring', href: ctx.bring }, 'Bring in a draft') : null, h('button', { type: 'submit', class: 'begin-go' }, 'Begin'), said);
  const words = (m) => m.words ? Number(m.words).toLocaleString('en') : '';
  const row = (m) => h('a', { href: '#studio/' + m.id, 'data-id': m.id }, h('span', { class: 'begin-name' }, m.title), h('span', { class: 'begin-n' }, words(m)));
  const root = h('div', { class: 'page desk-begin even' }, h('h1', { class: 'sr-only' }, 'Studio'), h('div', { class: 'begin-in' }, form, list.length ? h('nav', { class: 'begin-list', 'aria-label': 'Manuscripts' }, list.map(row)) : null)); host.append(root);
  return { beginning: true, ready: Promise.resolve(), key: () => false, id: null, show: () => false, again() {}, retune() {}, focus: () => field.focus(),
    // A manuscript was given another name meanwhile: its line says so, and the keyboard stays where it is.
    follow(all) { for (const a of root.querySelectorAll('.begin-list a')) { const m = all.find((x) => x.id === a.dataset.id); if (m) { a.firstChild.textContent = m.title; a.lastChild.textContent = words(m); } } }, destroy() { root.remove(); } };
}
