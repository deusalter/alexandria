const fs=require('fs');const f='js/app.js';let s=fs.readFileSync(f,'utf8');
const a=s.indexOf('/* ---------- the wells: where the plate is burnished behind the words ----------');
const b=s.indexOf('function watchWells()');
if(a<0||b<0)throw new Error('anchors');
const NEW=`/* ---------- the cast shadows: where the words lie ----------
   Nothing in the night is dark without a cause. Every block of text lies in the shadow of something standing
   between its light and the plate: a ruled frisket (the printer's mask) under the lamp, a pressed leaf under the
   moon, a shutter under the slit. One silhouette per block, never per line. The shadow is sharp where the object
   meets the plate and softens as it falls away from the light, and it moves when the light moves. Different lights
   throw different shadows: the lamp a firm one, the moon soft and long, the slit hard and short, phosphor almost none.
   Inside the silhouette the plate is held at the well's ceiling, so every contrast figure still holds. */
const WQ = 4, mk = document.createElement('canvas'), mb = document.createElement('canvas'), mu = document.createElement('canvas');
const wellRange = document.createRange();
mb.getContext('2d', { willReadFrequently: true });   // the dust reads it back
let wellEls = null, wellSig = '', wellObs = null, wellsForce = false;
function wellTargets(root) {
  const set = new Set(), tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n; while ((n = tw.nextNode())) { if (/\\S/.test(n.nodeValue)) { const p = n.parentElement; if (p && !p.closest('svg, canvas, .no-well')) set.add(p.closest('p, li, h1, h2, h3, button, a, .well') || p); } }
  return [...set];
}
function faded(el) { for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (+cs.opacity < .08 || cs.visibility === 'hidden' || cs.display === 'none') return true; } return false; }
function rebuildWellList() {
  wellEls = current ? [...wellTargets(current.el), ...(current.wellsAlso ? $$(current.wellsAlso, current.el) : [])] : [];
  wellEls.push(...$$('#chart, #furniture > *'));
}
// what stands between each light and the plate (CSS px): pad round the words, the reach of the fall,
// the penumbra at the object's edge and at the far end of the fall, the corner of the object
const CASTERS = {
  lamp: { obj: 'a ruled frisket', pad: 14, reach: 54, edge: 3, spread: 30, rad: 2 },
  moon: { obj: 'a pressed leaf', pad: 18, reach: 120, edge: 10, spread: 90, rad: 26 },
  slit: { obj: 'a shutter', pad: 12, reach: 22, edge: 1, spread: 4, rad: 0 },
  phosphor: { obj: 'nothing much', pad: 12, reach: 6, edge: 6, spread: 6, rad: 8 },
};
function casterOf(el) {
  const ans = el.closest('.answer.open'); if (!ans) return ['lamp', null];
  const v = $('.ans-voice', ans); const k = !v ? 'lamp' : v.classList.contains('av-claude') ? 'moon' : v.classList.contains('av-codex') ? 'slit' : v.classList.contains('av-anti') ? 'phosphor' : 'lamp';
  return [k, ans];
}
const wellGroupIds = new WeakMap(); let wellGroupN = 0;
const gid = o => { if (!o) return 0; if (!wellGroupIds.has(o)) wellGroupIds.set(o, ++wellGroupN); return wellGroupIds.get(o); };
function updateWells(force) {
  if (!current) return;
  if (!wellEls) rebuildWellList();
  const W = innerWidth, H = innerHeight, items = [];
  for (const el of wellEls) {
    if (!el.isConnected) { wellEls = null; return updateWells(true); }
    if (faded(el)) continue;   // what has been put out (the hud in ambient mode, a folded field) casts nothing
    let box = el.getBoundingClientRect();
    if (box.bottom < -40 || box.top > H + 40 || box.right < -40 || box.left > W + 40 || box.width < 2 || box.height < 2) continue;
    if (!el.matches('button, canvas, svg, #chart')) { wellRange.selectNodeContents(el); const t = wellRange.getBoundingClientRect(); if (t.width > 1 && t.height > 1) box = t; }
    const [kind, owner] = casterOf(el);
    items.push({ kind, g: gid(owner), x0: box.left, y0: box.top, x1: box.right, y1: box.bottom });
  }
  // one silhouette per block: words under the same light that stand close together share one object
  const GAP = 26, blocks = [];
  for (const it of items) {
    let bk = { ...it }, merged = true;
    while (merged) {
      merged = false;
      for (let i = blocks.length - 1; i >= 0; i--) { const o = blocks[i];
        if (o.kind !== bk.kind || o.g !== bk.g) continue;
        if (o.x0 - GAP < bk.x1 && bk.x0 - GAP < o.x1 && o.y0 - GAP < bk.y1 && bk.y0 - GAP < o.y1) { bk = { ...bk, x0: Math.min(bk.x0, o.x0), y0: Math.min(bk.y0, o.y0), x1: Math.max(bk.x1, o.x1), y1: Math.max(bk.y1, o.y1) }; blocks.splice(i, 1); merged = true; }
      }
    }
    blocks.push(bk);
  }
  // where each light is: the strongest of the region's own (the lamp, her flame, a burning point), or the agent's
  const ls = lightsOf(current, W, H), main = ls.filter(l => !['moon', 'slit', 'phosphor', 'ray', 'coldray'].includes(l.kind)).sort((p, q) => (q.i ?? 1) - (p.i ?? 1))[0];
  const src = k => k === 'moon' ? ls.find(l => l.kind === 'moon') : k === 'slit' || k === 'phosphor' ? null : main;
  const us = current.umbra ? current.umbra(W, H) : [];
  const sig = W + 'x' + H + ':' + blocks.map(bk => bk.kind + [bk.x0, bk.y0, bk.x1, bk.y1].map(v => Math.round(v / 3)).join(',')).join(';') + '|' + us.map(r => r.map(v => Math.round(v / 4)).join(',')).join(';') + '|' + ls.map(l => Math.round(l.x / 12) + ',' + Math.round(l.y / 12)).join(';');
  if (!force && sig === wellSig) return; wellSig = sig;
  const w = Math.ceil(W / WQ), hh = Math.ceil(H / WQ);
  if (mk.width !== w || mk.height !== hh) { mk.width = mb.width = mu.width = w; mk.height = mb.height = mu.height = hh; }
  const a = mk.getContext('2d'); a.clearRect(0, 0, w, hh);
  a.globalCompositeOperation = 'lighten';
  const STEPS = 7;
  for (const bk of blocks) {
    const C = CASTERS[bk.kind] || CASTERS.lamp, L = src(bk.kind);
    const x = bk.x0 - C.pad, y = bk.y0 - C.pad * .7, rw = bk.x1 - bk.x0 + C.pad * 2, rh = bk.y1 - bk.y0 + C.pad * 1.4;
    const cx = x + rw / 2, cy = y + rh / 2;
    // the fall: away from the light, and longer the further off the light stands (a low lamp throws a long shadow)
    let dx = 0, dy = 1, far = .6;
    if (L) { dx = cx - L.x; dy = cy - L.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d; far = clamp(d / 700, .15, 1.2); }
    for (let i = STEPS - 1; i >= 0; i--) {
      const t = i / (STEPS - 1), off = C.reach * far * t, bl = C.edge + C.spread * t;
      a.filter = \`blur(\${(bl / WQ).toFixed(2)}px)\`; a.fillStyle = \`rgba(255,255,255,\${(1 - .45 * t).toFixed(3)})\`;
      a.beginPath(); a.roundRect((x + dx * off) / WQ, (y + dy * off) / WQ, rw / WQ, rh / WQ, C.rad / WQ); a.fill();
    }
  }
  a.filter = 'none'; a.globalCompositeOperation = 'source-over';
  const c = mu.getContext('2d'); c.clearRect(0, 0, w, hh); c.fillStyle = '#fff';
  for (const [x, y, rw, rh, rad] of us) { c.beginPath(); c.roundRect(x / WQ, y / WQ, rw / WQ, rh / WQ, (rad ?? 40) / WQ); c.fill(); }
  const bb = mb.getContext('2d'); bb.fillStyle = '#000'; bb.fillRect(0, 0, w, hh);
  bb.filter = 'blur(22px)'; bb.drawImage(mu, 0, 0); bb.filter = 'none';
  bb.globalCompositeOperation = 'lighten'; bb.drawImage(mk, 0, 0); bb.globalCompositeOperation = 'source-over';
  ground.wells(mb);
  bus.emit('wells', mb);
}
`;
s=s.slice(0,a)+NEW+s.slice(b);fs.writeFileSync(f,s);console.log('ok')
