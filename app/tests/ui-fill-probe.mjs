// A probe, not for master: does a copy of an opening paragraph break where the paragraph itself does?
import { openReader } from './helpers/reader.mjs';
const t = await openReader(['w-moby-dick']), p = await t.page('#reader/t-moby-dick-42');
const out = await p.evaluate(async () => {
  const f = AX.state.page.flow, said = [], { h } = await import('/ui/reader/set.js');
  const line = (el) => { el.style.textAlign = 'start'; const b = el.getClientRects()[0], y = b.top + f.geo.line / 2, all = document.createRange(); all.selectNodeContents(el); const rs = [...all.getClientRects()].filter((r) => Math.abs((r.top + r.bottom) / 2 - y) < f.geo.line * .6); const end = Math.max(...rs.map((r) => r.right)); const n = [...all.getClientRects()].length; el.style.textAlign = ''; return { gap: +((b.right - end) / f.geo.read).toFixed(3), w: b.width, x: b.left, first: rs[0] && +(rs[0].left - b.left).toFixed(3), wide: rs.map((r) => +r.width.toFixed(3)).join('+'), n }; };
  for (let i = 1; i < 60; i++) {
    const P = await f.go('t-moby-dick-' + i), own = P.col.querySelector('p.first'); if (!own) continue;
    const set = own.style.getPropertyValue('--open-by'); const now = line(own); own.style.removeProperty('--open-by'); const was = line(own);
    const copy = (keep) => { const el = own.cloneNode(true), aside = h('article', { class: 'column', 'aria-hidden': 'true', style: 'position:absolute;visibility:hidden;columns:auto;width:auto;height:auto' }, own.previousElementSibling?.matches('.text-head') ? h('div', { class: 'text-head' }) : '', el); if (!keep) el.removeAttribute('data-block'); el.style.boxSizing = 'border-box'; el.style.width = own.getClientRects()[0].width + 'px'; P.body.append(aside); const r = line(el); if (set) { el.style.setProperty('--open-by', set); r.set = line(el).gap; } aside.remove(); return r; };
    const a = copy(), b = copy(true); if (set) own.style.setProperty('--open-by', set);
    const odd = a.gap !== was.gap || now.gap > was.gap + .05 || (a.set != null && a.set !== now.gap); said.push((odd ? 'ODD ' : '    ') + i + ' by ' + (set || '0') + ' ' + JSON.stringify(odd ? { now, was, a, b, cls: own.className, words: own._text.slice(0, 70) } : { now: now.gap, was: was.gap }));
  } return [JSON.stringify({ geo: f.geo, fonts: [...document.fonts].filter((x) => x.status === 'loaded').map((x) => x.family + ' ' + x.style + ' ' + x.weight) }), ...said].join('\n');
}); console.log(out); await t.runner.check('red on purpose', async () => { throw new Error('see above'); }); await t.finish();
