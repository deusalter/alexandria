import fs from 'fs';
let f = 'js/studio.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a); s = s.split(a).join(b); };
rep(`  lights(W, H) {
    const g = geometry(W, H);
    return [{ x: g.left + g.colW / 2, y: H * .52, rx: Math.max(g.colW * 1.05, 700), ry: H * .95, i: 1, w: 1.4 },
      { x: g.left + g.colW + g.gap + g.marginW * .4, y: H * .5, rx: g.marginW * 1.2, ry: H * .8, i: .45, w: .5 }];
  },`,
`  // To write by this light: there is no lamp in the studio. The only light is her own flame, standing at the
  // paragraph the caret is in; writing feeds it (the faster she writes, the further it reaches), and it gutters
  // down when she stops. The words already written are lit by nothing but themselves.
  lights(W, H) {
    const g = geometry(W, H), y = clamp(S.flameY ?? H * .45, 60, H - 60), heat = S.heat || 0;
    return [{ x: g.left - 92, y, rx: 520 + 260 * heat, ry: 420 + 200 * heat, i: 1.25 + .7 * heat, kind: 'flame' },
      { x: g.left + g.colW + g.gap + g.marginW * .5, y: H * 1.05, rx: g.marginW * 1.4, ry: H * .55, i: .35, kind: 'lamp' }];
  },`);
rep(`    col.addEventListener('input', () => { clearTimeout(S.t); S.t = setTimeout(status, 250); });`,
`    col.addEventListener('input', () => { clearTimeout(S.t); S.t = setTimeout(status, 250); S.heat = Math.min(1, (S.heat || 0) + .09); feed(); });`);
rep(`  if (p) p.classList.add('cur');
`, `  if (p) p.classList.add('cur');
  if (p) { const r = p.getBoundingClientRect(), y = r.top + Math.min(r.height / 2, 60); if (Math.abs((S.flameY ?? -999) - y) > 12) { S.flameY = y; bus.emit('relight'); } }
`);
rep(`function placeCaretEnd(p) {`, `// writing feeds the flame; it gutters down over a few seconds when she stops
function feed() {
  if (S.feeding) return; S.feeding = true;
  (function tick() { S.heat = Math.max(0, (S.heat || 0) - .035); if (R.classList.contains('on')) bus.emit('relight'); if (S.heat > 0) setTimeout(tick, 320); else S.feeding = false; })();
}
function placeCaretEnd(p) {`);
fs.writeFileSync(f, s);
