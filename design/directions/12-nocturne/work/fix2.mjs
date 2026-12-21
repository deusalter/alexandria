import fs from 'fs';
let f = 'js/reader.js', s = fs.readFileSync(f, 'utf8');
s = s.split(`    return [
      { x: g.left + g.colW / 2, y: H * .5, rx: Math.max(g.colW * 1.02, 700), ry: H * .95, i: 1, w: 1 },
      { x: g.left + g.colW + g.gap + g.marginW * .45, y: H * .5, rx: g.marginW * 1.2, ry: H * .8, i: .55, w: .6 },
    ];`).join(`    // the lamp stands behind her right shoulder; the page lies in her own shadow and the words glow in it
    const right = g.left + g.colW + g.gap + g.marginW;
    return [
      { x: Math.min(W - 60, right + 40), y: H * .06, rx: W * .62, ry: H * .95, i: 1.15, kind: 'lamp' },
      { x: g.left - 40, y: H * .98, rx: W * .32, ry: H * .35, i: .35, kind: 'lamp' },
    ];`);
s = s.split(`  leave() { closeStand(); },
  lights(W, H) {`).join(`  leave() { closeStand(); },
  wellsAlso: '.rd-col, .rd-margin > .mn, .rd-margin > .answer',
  lights(W, H) {`);
fs.writeFileSync(f, s);
f = 'js/app.js'; s = fs.readFileSync(f, 'utf8');
s = s.split(`  const b = mb.getContext('2d'); b.fillStyle = '#000'; b.fillRect(0, 0, w, hh); b.filter = 'blur(5px)'; b.drawImage(mk, 0, 0); b.filter = 'none';`).join(
`  // two scales: a wide umbra (the shadow the words sit in) and a tight one, so even a one-line label is fully in shade
  const b = mb.getContext('2d'); b.fillStyle = '#000'; b.fillRect(0, 0, w, hh);
  b.filter = 'blur(16px)'; b.drawImage(mk, 0, 0); b.drawImage(mk, 0, 0);
  b.globalCompositeOperation = 'lighten'; b.filter = 'blur(3px)'; b.drawImage(mk, 0, 0);
  b.filter = 'none'; b.globalCompositeOperation = 'source-over';`);
fs.writeFileSync(f, s);
