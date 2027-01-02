// Before there is a manuscript, and when you want another: one line to name a new one, and those you have, laid out page by page.
import { h } from '../reader/set.js';
import { bodyOf, fitting, laid, nameOf, placeIn, stopIn, TALL } from './laid.js';
import { sheet } from './held.js';
import { nn, UNTITLED } from './text.js';

/** What it is to be. say(id): another one was chosen. */
export function kinds(say) {
  let kind = 'novel'; const el = h('div', { class: 'begin-kinds', role: 'radiogroup', 'aria-label': 'Kind' }, [['novel', 'Novel'], ['essay', 'Essay']].map(([id, name]) => h('button', { type: 'button', role: 'radio', 'data-id': id, 'aria-checked': String(id === kind), tabindex: id === kind ? '0' : '-1', onclick: () => choose(id), onkeydown: (e) => { if (/^Arrow/.test(e.key)) { e.preventDefault(); e.stopPropagation(); choose(kind === 'novel' ? 'essay' : 'novel'); } } }, name)));
  function choose(id) { kind = id; say(id); for (const b of el.children) { const yes = b.dataset.id === id; b.setAttribute('aria-checked', String(yes)); b.tabIndex = yes ? 0 : -1; if (yes && el.contains(document.activeElement)) b.focus(); } }
  return el;
}
// o: { ctx, all }
export function begin(host, { ctx, all }) {
  let kind = 'novel', busy = false; const last = String(ctx.store.get('last.studio', '') || '').split('/')[0], first = (all) => [...all].sort((a, b) => (b.id === last) - (a.id === last));   // the one you were in comes first
  const field = h('input', { type: 'text', class: 'begin-title', placeholder: 'Title', autocomplete: 'off', maxlength: '300' }), said = h('p', { class: 'begin-said', role: 'status' });
  const pick = kinds((id) => { kind = id; });
  async function make(e) {
    e.preventDefault(); const title = field.value.trim() || UNTITLED; if (busy) return; busy = true; said.textContent = '';
    try { const { manuscript } = await ctx.api('POST', '/api/manuscripts', { title, kind }); await ctx.made?.(manuscript); ctx.go('#studio/' + manuscript.id); } catch (x) { said.textContent = 'It could not be begun. ' + x.message; busy = false; }
  }
  const form = h('form', { class: 'begin-new', onsubmit: make }, field, pick, ctx.bring ? h('a', { class: 'begin-bring', href: ctx.bring }, 'Bring in a draft') : null, h('button', { type: 'submit', class: 'begin-go' }, 'Begin'), said);
  const words = (m) => m.words ? Number(m.words).toLocaleString('en') : '';
  const open = (m) => (c, from) => { if (from != null) ctx.store.set('place.' + m.id, placeIn(c, from)); ctx.store.set('last.studio', m.id + '/' + nn(c.n)); ctx.go('#studio/' + m.id + '/' + nn(c.n)); };
  // A page you rest on is held up beside the others, large enough to read: always on the other side of the window, so that it covers nothing you point at.
  let held = null, rest = 0; const drop = () => { clearTimeout(rest); held?.remove(); held = null; }, level = () => { if (held) held.style.top = Math.round(root.scrollTop + (root.clientHeight - held.offsetHeight) / 2) + 'px'; };
  function hold(m, c, page, x, now) {
    clearTimeout(rest); if (!c) { rest = setTimeout(drop, 90); return; }
    rest = setTimeout(() => {
      const box = root.getBoundingClientRect(), high = Math.min(root.clientHeight - 32 * ctx.scale(), 820 * ctx.scale(), root.clientWidth * .43 * TALL); drop(); if (high < 380) return;
      held = sheet(c, page, (name) => `/api/manuscripts/${encodeURIComponent(m.id)}/pictures/${encodeURIComponent(name)}`); held.style.setProperty('--high', Math.floor(high) + 'px'); held.classList.add(x < box.left + root.clientWidth / 2 ? 'right' : 'left'); root.append(held); level();
      let fit = 1;
      for (let pass = 0; pass < 3; pass++) {
        let wide = 1;
        for (const l of held.querySelectorAll('p:not(.held-head, .held-picture)')) if (l.scrollWidth > l.clientWidth) {
          const { paddingLeft: a, paddingRight: b } = getComputedStyle(l), side = parseFloat(a) + parseFloat(b), over = (l.scrollWidth - side) / (l.clientWidth - side);
          if (l.matches('.held-name')) { const nf = (parseFloat(l.style.getPropertyValue('--name-fit')) || 1) / over; l.style.setProperty('--name-fit', (Math.floor(nf * 1000) / 1000).toFixed(3)); }
          else wide = Math.max(wide, over);
        }
        if (wide <= 1) break;
        fit = Math.floor((fit / wide) * 1000) / 1000;
        held.style.setProperty('--fit', fit.toFixed(3));
      }   // in every typeface the longest line has room, and a long word of the title
    }, held || now ? 0 : 160);
  }
  const row = (m, i) => {
    const on = h('span', { class: 'begin-on', 'aria-hidden': 'true' }), chapters = m.chapters || [];
    const sheets = chapters.length ? laid({ id: 'laid-' + i, name: m.title, chapters, kept: ctx.store.get('place.' + m.id, null), open: open(m), said: (c) => { on.textContent = c ? nameOf(c) : ''; }, hold: (c, page, x, now) => hold(m, c, page, x, now) }) : null;
    return { m, chapters, sheets, el: h('section', { class: 'begin-ms' }, h('div', { class: 'begin-row' }, h('a', { href: '#studio/' + m.id, 'data-id': m.id }, h('span', { class: 'begin-name' }, m.title)), on, h('span', { class: 'begin-n' }, words(m))), sheets?.el) };
  };
  let rows = [], shown = []; const told = (all) => all.flatMap((m) => [m.id, m.title, m.words, ...(m.chapters || []).flatMap((c) => [c.n, c.title, bodyOf(c)])]), nav = h('nav', { class: 'begin-list', 'aria-label': 'Manuscripts' }), room = h('div', { class: 'begin-in' }, form), root = h('div', { class: 'page desk-begin even' }, h('h1', { class: 'sr-only' }, 'Studio'), room); host.append(root);
  function fill(all) { drop(); shown = told(all); rows = first(all).map(row); nav.replaceChildren(...rows.map((r) => r.el)); root.classList.toggle('full', !!rows.length); if (rows.length) room.append(nav); else nav.remove(); } fill(all);
  function lay() { const width = nav.clientWidth, some = rows.filter((r) => r.sheets), u = ctx.scale(); if (!width || !some.length) return; const how = fitting(some.map((r) => ({ chapters: r.chapters, stop: stopIn(r.chapters, ctx.store.get('place.' + r.m.id, null)) })), width, innerHeight / 2, u); some.forEach((r, i) => r.sheets.place(width, how[i])); if (document.fonts?.status === 'loading') document.fonts.ready.then(() => { for (const r of rows) r.sheets?.draw(); }); }   // the names on the pages, once their letters are here
  let was = ''; const wide = new ResizeObserver(() => { const now = root.clientWidth + ' ' + root.clientHeight; if (now !== was && root.clientWidth) { was = now; lay(); } }); wide.observe(root); root.addEventListener('scroll', level);
  return { beginning: true, ready: Promise.resolve(), key: () => false, id: null, show: () => false, again() { requestAnimationFrame(() => { was = ''; lay(); }); }, retune() {}, focus: () => field.focus(),
    // Written elsewhere meanwhile: they are laid out anew, and the keyboard stays where it is.
    follow(all) { const now = told(all); if (now.length === shown.length && now.every((x, i) => x === shown[i])) return; const at = document.activeElement, r = rows.find((r) => r.el.contains(at)), sheets = r && at === r.sheets?.el, y = root.scrollTop, page = r?.sheets?.at(); fill(all); lay(); root.scrollTop = y; const its = r && rows.find((x) => x.m.id === r.m.id); if (its) ((sheets && its.sheets?.el) || its.el.querySelector('a')).focus({ preventScroll: true }); if (page) its?.sheets?.at(page); }, destroy() { drop(); wide.disconnect(); root.remove(); } };
}
