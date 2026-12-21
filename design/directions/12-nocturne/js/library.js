// Lucubration — the Library: the stacks at night. One long shelf, seen only where the lamp falls.
// Every spine is shaded live (Lambert across a rounded spine, inverse-square falloff from the lamp,
// Purkinje desaturation in the dark). Her own manuscripts are not lit: they give off their own light.
import { A, h, $, $$, md, fmt, seal, afterglow, clamp, lerp, bus } from './core.js';

let R, cv, ctx, W, H, dpr;
const S = { sort: 'acquired', sel: 0, scroll: 0, scrollT: 0, lampX: null, lampT: null, items: [], raf: 0 };
const SORTS = { acquired: 'as she shelved them', author: 'by author', lit: 'by last lit' };

const hex = c => { const n = parseInt(c.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const toLin = v => Math.pow(v, 2.2), toS = v => Math.round(255 * Math.pow(clamp(v, 0, 1), 1 / 2.2));

function items() {
  let ws = [...A.works];
  if (S.sort === 'acquired') ws.sort((a, b) => a.acquired.localeCompare(b.acquired));
  if (S.sort === 'author') ws.sort((a, b) => a.authorSort.localeCompare(b.authorSort));
  if (S.sort === 'lit') ws.sort((a, b) => b.lastOpened.localeCompare(a.lastOpened));
  const out = ws.map(w => ({ kind: 'work', w, th: Math.max(w.spineMm, 5), ht: w.heightMm, col: w.spineColor }));
  // her manuscripts: three boxes of loose leaves, at the end of the shelf, lit from within
  A.manuscripts.forEach(m => out.push({ kind: 'ms', m, th: Math.round(18 + m.words / 4000), ht: 300, col: '#2a2016' }));
  return out;
}

const library = {
  id: 'library', pos: [-1, 0], title: 'Library',
  build(el) {
    R = el;
    cv = h('canvas', { class: 'lb-cv' });
    el.append(
      h('div', { class: 'rg-head lb-head' }, h('div', { class: 'sc' }, 'the library · 89 books, 3 manuscripts'), h('div', { class: 'title' }, 'The stacks, at night'),
        h('div', { class: 'lb-sorts' }, Object.entries(SORTS).map(([k, v]) => h('button', { class: 'sc' + (k === S.sort ? ' here' : ''), 'data-s': k, onclick: () => setSort(k) }, v)))),
      cv,
      h('div', { class: 'lb-detail' }),
      h('div', { class: 'lb-foot sc' }, 'move the lamp along the shelf · ', h('span', { class: 'k' }, '←'), h('span', { class: 'k' }, '→'), ' or the wheel · ', h('span', { class: 'k' }, 'enter'), ' open · the line under a spine is when it was last opened'));
    ctx = cv.getContext('2d');
    cv.addEventListener('mousemove', e => { S.lampT = e.clientX; const i = hit(e.clientX, e.clientY); if (i >= 0 && i !== S.sel) { S.sel = i; detail(); } kick(); });
    cv.addEventListener('mouseleave', () => { S.lampT = null; kick(); });
    cv.addEventListener('click', e => { const i = hit(e.clientX, e.clientY); if (i >= 0) { S.sel = i; detail(); openSel(); } });
    cv.addEventListener('wheel', e => { S.scrollT = clamp(S.scrollT + (e.deltaY + e.deltaX), 0, maxScroll()); kick(); e.preventDefault(); }, { passive: false });
    bus.on('day', () => { S.lastLX = -1; kick(); });
    S.items = items();
    S.sel = S.items.findIndex(x => x.w && x.w.id === 'w-moby-dick');
    resize(); centreOn(S.sel, true); detail();
  },
  enter(o = {}) { resize(); if (o.id) { const i = S.items.findIndex(x => (x.w && x.w.id === o.id) || (x.m && x.m.id === o.id)); if (i >= 0) { S.sel = i; centreOn(i, true); detail(); } } kick(); },
  leave() { },
  lights(W, H) { const x = S.items.length ? spineX(S.sel) + S.items[S.sel].th * scale() / 2 - S.scroll : W / 2; return [{ x, y: H * .34, rx: 520, ry: 460, i: 1, w: 1 }, { x: W * .5, y: H * .8, rx: W * .55, ry: 260, i: .6, w: .6 }]; },
  resize() { resize(); },
  onKey(e, typing) {
    if (typing) return false;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { S.sel = clamp(S.sel + (e.key === 'ArrowRight' ? 1 : -1), 0, S.items.length - 1); S.lampT = null; centreOn(S.sel); detail(); return true; }
    if (e.key === 'Enter') { openSel(); return true; }
    return false;
  }
};
export default library;

const scale = () => clamp((H * .5) / 333, .8, W >= 2200 ? 2.1 : 1.5);
const shelfY = () => H * .58;
function spineX(i) { let x = 140; const s = scale(); for (let k = 0; k < i; k++) x += S.items[k].th * s + 2 + (S.items[k].kind !== S.items[k + 1]?.kind ? 40 : 0); return x; }
function maxScroll() { return Math.max(0, spineX(S.items.length) - W + 160); }
function centreOn(i, instant) { S.scrollT = clamp(spineX(i) - W * .42, 0, maxScroll()); if (instant) S.scroll = S.scrollT; kick(); }
function hit(mx, my) { const s = scale(), y0 = shelfY(); for (let i = 0; i < S.items.length; i++) { const x = spineX(i) - S.scroll, w = S.items[i].th * s; if (mx >= x - 1 && mx <= x + w + 1 && my <= y0 + 10 && my >= y0 - S.items[i].ht * s - 30) return i; } return -1; }

function setSort(k) { S.sort = k; const cur = S.items[S.sel]; S.items = items(); S.sel = Math.max(0, S.items.findIndex(x => x === cur || (x.w && cur.w && x.w.id === cur.w.id) || (x.m && cur.m && x.m.id === cur.m.id))); $$('.lb-sorts button', R).forEach(b => b.classList.toggle('here', b.dataset.s === k)); centreOn(S.sel); detail(); }

function resize() { if (!cv) return; dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * .66 * dpr; cv.style.height = H * .66 + 'px'; kick(); }
function kick() { if (!S.raf) S.raf = requestAnimationFrame(draw); }

function draw() {
  S.raf = 0;
  if (!R.classList.contains('on')) return;
  S.scroll = lerp(S.scroll, S.scrollT, .16);
  const selX = spineX(S.sel) + S.items[S.sel].th * scale() / 2 - S.scroll;
  const target = S.lampT ?? selX;
  S.lampX = S.lampX == null ? target : lerp(S.lampX, target, .18);
  const moving = Math.abs(S.scroll - S.scrollT) > .5 || Math.abs(S.lampX - target) > .5;
  const day = document.body.classList.contains('day');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const s = scale(), y0 = shelfY(), lx = S.lampX, ly = y0 - 420, lz = 260;
  // the shelf edge, lit where the lamp is
  const g = ctx.createLinearGradient(0, 0, W, 0);
  for (let k = 0; k <= 10; k++) { const x = k / 10 * W, I = 1 / (1 + Math.pow((x - lx) / 380, 2)); g.addColorStop(k / 10, day ? `rgba(60,50,38,${.25 + .25 * I})` : `rgba(${80 + 120 * I | 0},${62 + 90 * I | 0},${44 + 56 * I | 0},${.25 + .55 * I})`); }
  ctx.fillStyle = g; ctx.fillRect(0, y0 + 1, W, 1.2);
  for (let i = 0; i < S.items.length; i++) {
    const it = S.items[i], x = spineX(i) - S.scroll, w = it.th * s, hgt = it.ht * s;
    if (x > W + 50 || x + w < -50) continue;
    const top = y0 - hgt, cx = x + w / 2;
    const dx = cx - lx, dist2 = dx * dx + (top + hgt * .4 - ly) ** 2 + lz * lz;
    const I = 1.45 / Math.pow(1 + Math.pow(dx / 160, 2), 1.5) * (day ? .55 : 1);
    if (it.kind === 'ms') { drawMs(it, x, top, w, hgt, i === S.sel, day); continue; }
    const alb = hex(it.col).map(toLin);
    // Lambert across a rounded spine: normal sweeps from -70° to +70°
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    const lum = .2126 * alb[0] + .7152 * alb[1] + .0722 * alb[2]; let mid = alb;
    for (let k = 0; k <= 4; k++) {
      const a = (k / 4 - .5) * 2.4, nx = Math.sin(a), nz = Math.cos(a);
      const L = [-dx, 0, lz], ll = Math.hypot(...L), lam = Math.max(0, (nx * L[0] + nz * L[2]) / ll);
      const e = (day ? .55 : .035) + I * (.2 + .95 * lam);
      const seen = clamp((I - .08) * 2.2, 0, 1);  // Purkinje: colour only where there is light
      const c = alb.map((v, j) => { const grey = lum * [.78, .9, 1.25][j]; return lerp(grey, v, day ? 1 : seen) * e; });
      if (k === 2) mid = c; grad.addColorStop(k / 4, `rgb(${toS(c[0])},${toS(c[1])},${toS(c[2])})`);
    }
    ctx.fillStyle = grad; ctx.fillRect(x, top, w, hgt);
    // head of the spine catches the lamp
    ctx.fillStyle = `rgba(255,236,200,${clamp(I * .22, 0, .25)})`; ctx.fillRect(x, top, w, 1);
    if (!day) { ctx.fillStyle = 'rgba(150,165,190,.10)'; ctx.fillRect(x, top, w, 1); ctx.fillRect(x, top, 1, hgt); }
    // title, visible only in the light
    const ta = day ? .9 : clamp((I - .12) * 3, 0, 1);
    if (ta > .02 && w >= 20) {   // narrower spines carry no title: under 13 px it could not be read
      ctx.save(); ctx.translate(cx + 4, top + 12); ctx.rotate(Math.PI / 2);
      ctx.font = `${clamp(w * .6, 13, 15) | 0}px Literata`; // the ink is whichever of dark or pale stands further from the spine as it is lit now (judged on the middle of the spine as drawn; their contrasts cross at 0.176)
      const shown = Math.min(1, .2126 * mid[0] + .7152 * mid[1] + .0722 * mid[2]);
      ctx.fillStyle = shown > .176 ? `rgba(24,19,14,${ta})` : `rgba(240,231,212,${ta})`;
      const t = it.w.short.toUpperCase(); ctx.letterSpacing = '1.5px'; ctx.fillText(t.length > 34 ? t.slice(0, 32) + '…' : t, 0, 0, hgt - 24); ctx.restore();
    }
    // the ember line: when it was last opened
    ctx.fillStyle = afterglow(it.w.lastOpened, day); ctx.globalAlpha = .85; ctx.fillRect(x + 1, y0 + 6, Math.max(1, w - 2), 1.6); ctx.globalAlpha = 1;
    if (it.w.author === 'Ines Varley') { ctx.fillStyle = day ? '#A2551C' : '#E9A95B'; ctx.beginPath(); ctx.arc(cx, y0 + 15, 2, 0, 7); ctx.fill(); }
    if (i === S.sel) { ctx.fillStyle = day ? 'rgba(40,35,28,.8)' : 'rgba(233,169,91,.9)'; ctx.fillRect(x, y0 + 12, w, 1); }
  }
  if (moving) kick();
  else if (R.classList.contains('on')) bus.emit('lib-still');
  if (Math.abs(S.lastLX - lx) > 4 || moving) { S.lastLX = lx; window.LUC?.ground.set([{ x: lx, y: H * .34, rx: 520, ry: 460, i: 1, w: 1 }, { x: W * .5, y: H * .82, rx: W * .55, ry: 260, i: .6, w: .6 }], 0); }
}

function drawMs(it, x, top, w, hgt, sel, day) {
  // a box of loose leaves that is its own light source: warm from within, visible from anywhere
  const g = ctx.createLinearGradient(x, 0, x + w, 0);
  g.addColorStop(0, day ? '#cdb58e' : '#3a2814'); g.addColorStop(.5, day ? '#e2cfa8' : '#6b4a22'); g.addColorStop(1, day ? '#c6ad84' : '#3a2814');
  ctx.fillStyle = g; ctx.fillRect(x, top, w, hgt);
  const lines = Math.floor(hgt / 3);
  for (let k = 0; k < lines; k++) { ctx.fillStyle = day ? 'rgba(90,60,25,.25)' : `rgba(240,190,120,${.07 + .1 * ((k * 7) % 5) / 5})`; ctx.fillRect(x + 2, top + k * 3 + 1, w - 4, 1); }
  if (!day) { const rg = ctx.createRadialGradient(x + w / 2, top + hgt / 2, 0, x + w / 2, top + hgt / 2, hgt * .7); rg.addColorStop(0, 'rgba(233,169,91,.10)'); rg.addColorStop(1, 'rgba(233,169,91,0)'); ctx.fillStyle = rg; ctx.fillRect(x - hgt, top - 40, w + hgt * 2, hgt + 80); }
  ctx.save(); ctx.translate(x + w / 2 + 4, top + 14); ctx.rotate(Math.PI / 2); ctx.font = '13px "Roboto Serif"'; ctx.fillStyle = day ? '#3B2A16' : '#F2DDB4'; ctx.fillText(it.m.title, 0, 0, hgt - 28); ctx.restore();
  ctx.fillStyle = day ? '#A2551C' : '#E9A95B'; ctx.beginPath(); ctx.arc(x + w / 2, shelfY() + 15, 2, 0, 7); ctx.fill();
  if (sel) { ctx.fillStyle = day ? 'rgba(40,35,28,.8)' : 'rgba(233,169,91,.9)'; ctx.fillRect(x, shelfY() + 12, w, 1); }
}

function detail() {
  const it = S.items[S.sel], d = $('.lb-detail', R); if (!it) return;
  d.innerHTML = '';
  if (it.kind === 'ms') {
    const m = it.m, done = m.chapters.filter(c => c.status === 'revised').length;
    d.append(
      h('div', { class: 'lb-a' }, h('div', { class: 'sc' }, `her own · ${m.kind} · begun ${fmt(m.started)}`), h('div', { class: 'lb-t v-ines' }, m.title), h('p', { class: 'lb-n v-ines' }, h('span', { class: 'c-ines', html: seal('human', 1, 12) }), ' ', m.premise)),
      h('div', { class: 'lb-b' },
        row('words', `${m.words.toLocaleString('en-GB')} of ${m.targetWords.toLocaleString('en-GB')}`), row('chapters', `${m.chapters.length} · ${done} revised · ${m.chapters.filter(c => c.status === 'stalled').length} stalled`),
        row('repository', `${m.repo.name} · ${m.repo.commits} commits · last ${fmt(m.repo.lastCommit)}`), row('status', m.status),
        h('button', { class: 'lb-open sc', onclick: openSel }, 'take it to the studio →')));
    return;
  }
  const w = it.w;
  d.append(
    h('div', { class: 'lb-a' }, h('div', { class: 'sc' }, `${w.author} · ${w.yearLabel}${w.translator ? ' · tr. ' + w.translator : ''}`), h('div', { class: 'lb-t title' }, w.title),
      h('p', { class: 'lb-n v-ines' }, h('span', { class: 'c-ines', html: seal('human', 1, 12) }), ' ', h('span', { html: md(w.note) }))),
    h('div', { class: 'lb-b' },
      row('her copy', `${w.edition} · ${w.pages} pp. · ${w.format}`),
      row('acquired', fmt(w.acquired)), row('last opened', h('span', { glow: w.lastOpened }, fmt(w.lastOpened))),
      row('reading', `${w.status}${w.timesRead > 1 ? ' · read ' + w.timesRead + ' times' : ''} · ${Math.round(w.progress * 100)}%`),
      row('her marks', `${w.annotationCount}${w.annotationsInCorpus ? ' · ' + w.annotationsInCorpus + ' in this archive' : ''}`),
      row('motifs', w.motifs.map(m => A.get(m)?.name).filter(Boolean).join(' · ')),
      w.anchorTexts.length ? h('button', { class: 'lb-open sc', onclick: openSel }, `open ${A.get(w.anchorTexts[0]).label.split('·').slice(1).join('·').trim()} at the desk →`) : h('div', { class: 'sc lb-none' }, w.quotable ? `${w.passages.length} passage${w.passages.length === 1 ? "" : "s"} carried in the archive` : 'in copyright: her notes only')));
}
const row = (k, v) => h('div', { class: 'lb-r' }, h('span', { class: 'sc' }, k), h('span', { class: 'lb-v' }, v));

// the spine's place and colour on screen, so the reader can open out of it
function spineRect() {
  const it = S.items[S.sel], s = scale(), cr = cv.getBoundingClientRect(), x = spineX(S.sel) - S.scroll, w = it.th * s, hgt = it.ht * s;
  return { rect: { x: cr.left + x, y: cr.top + shelfY() - hgt, w, h: hgt }, col: it.kind === 'ms' ? '#6b4a22' : it.col };
}
function openSel() {
  const it = S.items[S.sel], flip = spineRect();
  if (it.kind === 'ms') { const c = it.m.chapters.find(c => c.text) || it.m.chapters.find(c => c.opening); bus.emit('go', { route: 'studio', opts: { ch: c.id, flip } }); return; }
  if (it.w.anchorTexts.length) bus.emit('go', { route: 'reader', opts: { text: it.w.anchorTexts[0], flip } });
}
