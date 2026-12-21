import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`  currentRoute = route;
  if (busy) return;`, `  currentRoute = route;
  // interruptible: a new destination snaps the running passage to its end, then sets off from there
  if (busy) { anims.forEach(a => { try { a.finish(); } catch (e) { } }); return; }`);
rep(`let current = null, currentRoute = null, busy = false;`, `let current = null, currentRoute = null, busy = false, anims = [];`);
rep(`  const D = Math.round(520 + 300 * dist);`, `  const D = Math.round(Math.min(820, 440 + 170 * dist));   // every passage under ~900 ms`);
rep(`{ duration: D * .85, delay: D * .25, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' });`, `{ duration: D * .8, delay: D * .2, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' });
  anims = [a1, a2];`);
rep(`    if (opts.fall && !reduced) target.el.animate(`, `    if (opts.flip && !reduced) await flip(opts.flip, prev, target);
    if (opts.fall && !reduced) target.el.animate(`);
rep(`  if (!prev || instant || reduced || opts.fall) {`, `  if (!prev || instant || reduced || opts.fall || opts.flip) {`);
rep(`window.LUC.go = go;`, `// the spine becomes the column: the book taken off the shelf opens into the measure (FLIP, ~640 ms)
async function flip(f, prev, target) {
  const col = $('.rd-col', target.el) || $('.st-col', target.el); if (!col) return;
  const to = col.getBoundingClientRect(), from = f.rect;
  const ghost = h('div', { class: 'flip-ghost', style: { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', background: f.col } });
  document.body.append(ghost);
  const D = 640, toH = Math.min(to.height, innerHeight - to.top + 40);
  target.el.style.opacity = '0'; prev.el.classList.add('on');
  const a0 = prev.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: D * .45, fill: 'forwards' });
  const a1 = ghost.animate([
    { left: from.x + 'px', top: from.y + 'px', width: from.w + 'px', height: from.h + 'px', opacity: 1, borderRadius: '1px' },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: .55, offset: .6 },
    { left: to.left - 20 + 'px', top: Math.max(0, to.top - 30) + 'px', width: to.width + 40 + 'px', height: toH + 'px', opacity: 0 }], { duration: D, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' });
  const a2 = target.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: D * .5, delay: D * .45, fill: 'backwards' });
  target.el.style.opacity = '';
  anims = [a0, a1, a2];
  await Promise.all([a1.finished, a2.finished]).catch(() => { });
  ghost.remove(); a0.cancel(); prev.el.classList.remove('on'); anims = [];
}
window.LUC.go = go;`);
fs.writeFileSync(f, s);

f = 'js/library.js'; s = fs.readFileSync(f, 'utf8');
rep(`  enter() { resize(); kick(); },`, `  enter(o = {}) { resize(); if (o.id) { const i = S.items.findIndex(x => (x.w && x.w.id === o.id) || (x.m && x.m.id === o.id)); if (i >= 0) { S.sel = i; centreOn(i, true); detail(); } } kick(); },`);
rep(`function openSel() {
  const it = S.items[S.sel];`, `// the spine's place and colour on screen, so the reader can open out of it
function spineRect() {
  const it = S.items[S.sel], s = scale(), cr = cv.getBoundingClientRect(), x = spineX(S.sel) - S.scroll, w = it.th * s, hgt = it.ht * s;
  return { rect: { x: cr.left + x, y: cr.top + shelfY() - hgt, w, h: hgt }, col: it.kind === 'ms' ? '#6b4a22' : it.col };
}
function openSel() {
  const it = S.items[S.sel], flip = spineRect();`);
rep(`bus.emit('go', { route: 'studio', opts: { ch: c.id } }); return; }
  if (it.w.anchorTexts.length) bus.emit('go', { route: 'reader', opts: { text: it.w.anchorTexts[0] } });`,
`bus.emit('go', { route: 'studio', opts: { ch: c.id, flip } }); return; }
  if (it.w.anchorTexts.length) bus.emit('go', { route: 'reader', opts: { text: it.w.anchorTexts[0], flip } });`);
rep("ctx.font = `${Math.min(13, w * .5) | 0}px Literata`;", "ctx.font = `${clamp(w * .6, 13, 15) | 0}px Literata`;");
rep(`if (ta > .02 && w > 9) {`, `if (ta > .02 && w >= 20) {   // narrower spines carry no title: under 13 px it could not be read`);
fs.writeFileSync(f, s);

f = 'css/base.css'; s = fs.readFileSync(f, 'utf8');
s += `\n/* the spine opening into the column (library -> reader) */\n.flip-ghost { position: fixed; z-index: 40; pointer-events: none; box-shadow: 0 0 60px rgba(233,169,91,.25); }\n`;
fs.writeFileSync(f, s);
