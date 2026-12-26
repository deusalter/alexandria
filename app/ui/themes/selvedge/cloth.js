/* Beside the contents of a book or a draft hangs its cloth: a band of weft for every chapter, as deep as the chapter is
   long. In a book it is woven as far as the page you are at, and below it the warp is bare. A draft is woven as far as it
   is written; bare below it is what is missing to the length you want. The chapter you are in is woven in marigold. */
import * as kit from '../../js/theme-kit.js';

const PICK = 3, END = 3; // one pick of weft, and one end of warp, in pixels
const digits = (el) => Number((el?.value ?? el?.textContent ?? '').replace(/\D/g, '')) || 0;

/** The chapters a panel lists, in shares of the whole, or null when it lists something else, such as what was found. */
function chaptersOf(panel) {
  const rows = [...panel.querySelectorAll('.pp-list > .pp-row.chapter')]; if (!rows.length) return null;
  if (panel.matches('.desk-panel')) { // a draft: the words its rows count
    const long = rows.map((r) => digits(r.querySelector('.pp-w'))), sum = long.reduce((a, b) => a + b, 0), whole = Math.max(sum, digits(panel.querySelector('.pp-sums .pp-goal')));
    return sum ? { rows, long, whole, to: sum / whole, dye: 'rose' } : null;
  }
  const id = kit.state.route?.arg?.split('?')[0], hit = id && kit.A.get(id), work = hit?.workId ? kit.A.get(hit.workId) : hit; if (!work) return null;
  const texts = (work.anchorTexts?.length ? work.anchorTexts.map((t) => kit.A.get(t)) : kit.A.texts.filter((t) => t.workId === work.id)).filter(Boolean), long = texts.map((t) => t.chars || 0), whole = long.reduce((a, b) => a + b, 0);
  return whole && rows.length === texts.length && !panel.querySelector('.pp-row:not(.chapter)') ? { rows, long, whole, work } : null;
}

/** How wide the cloth may be: as the warp beside the page, and clear of the numbers of the chapters. */
function room(panel, rows) {
  const r = document.createRange(), left = panel.getBoundingClientRect().left; let wide = parseFloat(getComputedStyle(panel).getPropertyValue('--sv-warp-w')) || 26;
  for (const row of rows) { const n = row.querySelector('.pp-n'); if (n?.firstChild) { r.selectNodeContents(n); wide = Math.min(wide, r.getBoundingClientRect().left - left - 5); } }
  return Math.floor(wide);
}

/** One sheet of threads. dye(pick) says what a pick is woven with; none is bare warp. */
function weave(canvas, W, H, night, tint, dye) {
  const by = Math.max(2, window.devicePixelRatio || 1), c = canvas.getContext('2d', { willReadFrequently: true }); canvas.width = Math.round(W * by); canvas.height = Math.round(H * by); canvas.style.height = H + 'px';
  c.setTransform(by, 0, 0, by, 0, 0); c.lineCap = 'round'; const ends = Math.ceil(W / END), picks = Math.ceil(H / PICK), lift = night ? .06 : 0;
  if (!dye) { for (let i = 0; i < ends; i++) for (const [x, wide, tone] of [[0, 1.7, .5], [-.35, .6, .8]]) { c.strokeStyle = tint('ink', tone - (night ? .16 : 0)); c.lineWidth = wide; c.beginPath(); c.moveTo((i + .5) * END + x, 0); c.lineTo((i + .5) * END + x, H); c.stroke(); } return; }
  for (let p = 0; p < picks; p++) {
    const d = dye(p); if (!d) continue; const y = (p + .5) * PICK;
    c.fillStyle = tint(d.col, d.edge ? .06 : .16); c.fillRect(0, p * PICK, W, PICK);
    for (let i = 0; i < ends; i++) { // plain weave in one chapter, twill in the next, so that they are told apart without their colour
      const over = d.twill ? (i + p) % 4 < 2 : (i + p) % 2 === 0, tone = d.edge ? .1 : over ? d.twill ? .56 : .44 : .25;
      for (const [off, t, wide] of [[0, tone, 2.3], [-.5, tone + .15, .7]]) { c.strokeStyle = tint(d.col, Math.min(.95, t + lift)); c.lineWidth = wide; c.beginPath(); c.moveTo(i * END + .7, y + off + .4); c.lineTo((i + 1) * END - .7, y + off - .4); c.stroke(); }
    }
  }
}

let hung = null;
/** Hangs the cloth of the panel that is open, and keeps it true while it is open. */
export function hang(panel, tint, dyeOf) {
  if (hung?.panel === panel) { hung.soon(); return; }
  hung?.down();
  const el = kit.h('div', { class: 'sv-cloth', 'aria-hidden': 'true' }), sheets = ['bare', 'woven', 'here'].map((name) => kit.h('canvas', { class: name })); el.append(...sheets); panel.append(el);
  const root = panel.closest('.page') || document, thread = root.querySelector?.('.read-thread') || document.querySelector('.read-thread'); let frame = 0, was = '';
  const reached = (of) => of.to ?? Math.max(0, Math.min(1, Number(thread?.style.getPropertyValue('--at')) || 0));
  function draw() {
    frame = 0; if (!panel.isConnected || panel.hidden || kit.state.theme !== 'selvedge') return down();
    const of = chaptersOf(panel), H = panel.clientHeight, W = of && H ? room(panel, of.rows) : 0; panel.classList.toggle('sv-woven', W >= 8); if (W < 8) { was = ''; return; }
    const night = kit.state.light === 'night', col = of.dye || dyeOf(of.work), at = of.rows.findIndex((r) => r.classList.contains('here')), ends = []; let n = 0; for (const x of of.long) ends.push(n += x / of.whole);
    const key = [W, H, night, col, ...of.long, of.whole].join(); el.style.setProperty('--sv-cloth', W + 'px'); panel.style.setProperty('--sv-cloth', W + 'px');
    if (key !== was) {
      was = key; const picks = H / PICK, bands = ends.map((e, i) => (e - (ends[i - 1] || 0)) * picks), in_ = (p) => ends.findIndex((e) => (p + .5) / picks < e);
      const dye = (c) => (p) => { const i = in_(p); return i < 0 ? null : { col: c, twill: i % 2 === 1, edge: i > 0 && bands[i] > 4 && bands[i - 1] > 4 && in_(p - 1) !== i }; };
      weave(sheets[0], W, H, night, tint, null); weave(sheets[1], W, H, night, tint, dye(col)); weave(sheets[2], W, H, night, tint, dye(col === 'sun' ? 'scarlet' : 'sun'));
    }
    const to = reached(of), a = at < 0 ? 0 : ends[at - 1] || 0, b = at < 0 ? 0 : ends[at], cut = (from, till) => `inset(${(from * 100).toFixed(2)}% 0 ${((1 - Math.max(from, till)) * 100).toFixed(2)}% 0)`;
    sheets[1].style.clipPath = cut(0, to); sheets[2].style.clipPath = cut(a, Math.min(b, to));
    Object.assign(el.dataset, { ends: ends.map((e) => e.toFixed(4)).join(' '), to: to.toFixed(4), here: at });
  }
  const soon = () => { frame ||= requestAnimationFrame(draw); }, seen = new MutationObserver(soon), wide = new ResizeObserver(soon);
  function down() { cancelAnimationFrame(frame); panel.removeEventListener('change', soon); seen.disconnect(); wide.disconnect(); el.remove(); panel.classList.remove('sv-woven'); panel.style.removeProperty('--sv-cloth'); if (hung?.panel === panel) hung = null; }
  seen.observe(panel, { attributes: true, attributeFilter: ['hidden'] }); seen.observe(panel.querySelector('.pp-list'), { childList: true, subtree: true, characterData: true }); if (thread) seen.observe(thread, { attributes: true, attributeFilter: ['style'] });
  panel.addEventListener('change', soon); wide.observe(panel); hung = { panel, soon, down }; soon();
}
