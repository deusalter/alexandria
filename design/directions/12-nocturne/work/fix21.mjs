import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
rep(`  for (const el of wellEls) {
    if (!el.isConnected) { wellEls = null; return updateWells(true); }`, `  for (const el of wellEls) {
    if (!el.isConnected) { wellEls = null; return updateWells(true); }
    if (faded(el)) continue;   // what has been put out (the hud in ambient mode, a folded field) needs no well`);
rep(`function rebuildWellList() {`, `function faded(el) { for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (+cs.opacity < .08 || cs.visibility === 'hidden' || cs.display === 'none') return true; } return false; }
function rebuildWellList() {`);
fs.writeFileSync(f, s);
f = 'js/graph.js'; s = fs.readFileSync(f, 'utf8');
rep(`rx: lampR() * 2.4, ry: lampR() * 2.4, i: .9, kind: 'lamp' }`, `rx: lampR() * 1.9, ry: lampR() * 1.9, i: .6, kind: 'lamp' }`);
rep(`  // mid / near: labels of what is inside the lamp's pool; real records first
  if (far < .3) {`, `  // the ambient caption and the walk line keep their own dark: no label is set over them
  for (const sel of ['.gr-cap.on', '.gr-walk']) { const el = $(sel, R); if (el && el.textContent) { const r = el.getBoundingClientRect(); if (r.width) placed.push([r.left - 20, r.top - 20, r.right + 20, r.bottom + 20]); } }
  // mid / near: labels of what is inside the lamp's pool; real records first
  if (far < .3) {`);
fs.writeFileSync(f, s);
