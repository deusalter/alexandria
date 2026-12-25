// Before there is a manuscript, and when you want another: one line to name a new one, and those you have, laid out page by page.
import { h } from '../reader/set.js';
import { fitting, laid, nameOf, placeIn } from './laid.js';
import { nn } from './text.js';

// o: { ctx, all }
export function begin(host, { ctx, all }) {
  let kind = 'novel', busy = false; const last = String(ctx.store.get('last.studio', '') || '').split('/')[0], list = [...all].sort((a, b) => (b.id === last) - (a.id === last));   // the one you were in comes first
  const field = h('input', { type: 'text', class: 'begin-title', placeholder: 'Title', autocomplete: 'off', maxlength: '300' }), said = h('p', { class: 'begin-said', role: 'status' });
  const pick = h('div', { class: 'begin-kinds', role: 'radiogroup', 'aria-label': 'Kind' }, [['novel', 'Novel'], ['essay', 'Essay']].map(([id, name]) => h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(id === kind), tabindex: id === kind ? '0' : '-1', onclick: () => choose(id), onkeydown: (e) => { if (/^Arrow/.test(e.key)) { e.preventDefault(); e.stopPropagation(); choose(kind === 'novel' ? 'essay' : 'novel'); } } }, name)));
  function choose(id) { kind = id; for (const b of pick.children) { const yes = b.dataset.id === id; b.setAttribute('aria-checked', String(yes)); b.tabIndex = yes ? 0 : -1; if (yes && pick.contains(document.activeElement)) b.focus(); } }
  async function make(e) {
    e.preventDefault(); const title = field.value.trim(); if (!title) { field.focus(); return; } if (busy) return; busy = true; said.textContent = '';
    try { const { manuscript } = await ctx.api('POST', '/api/manuscripts', { title, kind }); await ctx.made?.(manuscript); ctx.go('#studio/' + manuscript.id); } catch (x) { said.textContent = 'It could not be begun. ' + x.message; busy = false; }
  }
  const form = h('form', { class: 'begin-new', onsubmit: make }, field, pick, ctx.bring ? h('a', { class: 'begin-bring', href: ctx.bring }, 'Bring in a draft') : null, h('button', { type: 'submit', class: 'begin-go' }, 'Begin'), said);
  const words = (m) => m.words ? Number(m.words).toLocaleString('en') : '';
  const open = (m) => (c, from) => { if (from != null) ctx.store.set('place.' + m.id, placeIn(c, from)); ctx.store.set('last.studio', m.id + '/' + nn(c.n)); ctx.go('#studio/' + m.id + '/' + nn(c.n)); };
  const row = (m, i) => {
    const on = h('span', { class: 'begin-on', 'aria-hidden': 'true' }), name = h('span', { class: 'begin-name' }, m.title), long = h('span', { class: 'begin-n' }, words(m)), chapters = m.chapters || [];
    const sheets = chapters.length ? laid({ id: 'laid-' + i, name: m.title, chapters, kept: ctx.store.get('place.' + m.id, null), open: open(m), said: (c) => { on.textContent = nameOf(c); } }) : null;
    return { m, chapters, name, long, sheets, el: h('section', { class: 'begin-ms' }, h('div', { class: 'begin-row' }, h('a', { href: '#studio/' + m.id, 'data-id': m.id }, name), on, long), sheets?.el) };
  };
  const rows = list.map(row), nav = rows.length ? h('nav', { class: 'begin-list', 'aria-label': 'Manuscripts' }, rows.map((r) => r.el)) : null, root = h('div', { class: 'page desk-begin even' + (nav ? ' full' : '') }, h('h1', { class: 'sr-only' }, 'Studio'), h('div', { class: 'begin-in' }, form, nav)); host.append(root);
  // All of them in pages of one size, as large as the window has room for.
  function lay() { const width = nav?.clientWidth, some = rows.filter((r) => r.sheets); if (!width || !some.length) return; const room = root.clientHeight - (nav.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop) - rows.reduce((n, r) => n + r.el.offsetHeight - (r.sheets?.el.offsetHeight || 0), 0) - 28 * ctx.scale(), w = fitting(some.map((r) => r.chapters), width, room, ctx.scale()); for (const r of some) r.sheets.place(width, w); }
  let was = ''; const wide = new ResizeObserver(() => { const now = root.clientWidth + ' ' + root.clientHeight; if (now !== was && root.clientWidth) { was = now; lay(); } }); wide.observe(root);
  return { beginning: true, ready: Promise.resolve(), key: () => false, id: null, show: () => false, again() { requestAnimationFrame(() => { was = ''; lay(); }); }, retune() {}, focus: () => field.focus(),
    // A manuscript was given another name meanwhile: its line says so, and the keyboard stays where it is.
    follow(all) { for (const r of rows) { const m = all.find((x) => x.id === r.m.id); if (m) { r.name.textContent = m.title; r.long.textContent = words(m); } } }, destroy() { wide.disconnect(); root.remove(); } };
}
