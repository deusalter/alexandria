import fs from 'fs';
let f = 'js/app.js', s = fs.readFileSync(f, 'utf8');
const a0 = s.indexOf('  const sig = W + '), a1 = s.indexOf('  ground.wells(mb);');
s = s.slice(0, a0) + `  // the umbra: a region may name broad shapes (in CSS px) that lie in shadow, e.g. the reader's own shadow on the page
  const us = current.umbra ? current.umbra(W, H) : [];
  const sig = W + 'x' + H + ':' + rs.map(r => r.map(v => Math.round(v / 2)).join(',')).join(';') + '|' + us.map(r => r.map(v => Math.round(v / 4)).join(',')).join(';');
  if (!force && sig === wellSig) return; wellSig = sig;
  const w = Math.ceil(W / WQ), hh = Math.ceil(H / WQ);
  if (mk.width !== w || mk.height !== hh) { mk.width = mb.width = mu.width = w; mk.height = mb.height = mu.height = hh; }
  const a = mk.getContext('2d'); a.clearRect(0, 0, w, hh); a.fillStyle = '#fff';
  for (const [x, y, rw, rh] of rs) a.fillRect(x / WQ, y / WQ, rw / WQ, rh / WQ);
  const c = mu.getContext('2d'); c.clearRect(0, 0, w, hh); c.fillStyle = '#fff';
  for (const [x, y, rw, rh, rad] of us) { c.beginPath(); c.roundRect(x / WQ, y / WQ, rw / WQ, rh / WQ, (rad ?? 40) / WQ); c.fill(); }
  // three scales: the broad umbra with a long penumbra, a medium shade round every text, and a tight core
  const b = mb.getContext('2d'); b.fillStyle = '#000'; b.fillRect(0, 0, w, hh);
  b.filter = 'blur(22px)'; b.drawImage(mu, 0, 0);
  b.globalCompositeOperation = 'lighten'; b.filter = 'blur(7px)'; b.drawImage(mk, 0, 0); b.drawImage(mk, 0, 0);
  b.filter = 'blur(2px)'; b.drawImage(mk, 0, 0);
  b.filter = 'none'; b.globalCompositeOperation = 'source-over';
` + s.slice(a1);
s = s.split("const WQ = 4, mk = document.createElement('canvas'), mb = document.createElement('canvas');").join("const WQ = 4, mk = document.createElement('canvas'), mb = document.createElement('canvas'), mu = document.createElement('canvas');");
fs.writeFileSync(f, s);
f = 'js/reader.js'; s = fs.readFileSync(f, 'utf8');
s = s.split(`  wellsAlso: '.rd-col, .rd-margin > .mn, .rd-margin > .answer',`).join(`  // her shadow on the page: one tall soft band over the measure and the margin; the words glow inside it
  umbra(W, H) { const g = geometry(W, H); return [[g.left - 70, -200, g.colW + g.gap + g.marginW + 140, H + 400, 200]]; },`);
fs.writeFileSync(f, s);
