import fs from 'fs';
let f = 'js/app.js', s = fs.readFileSync(f, 'utf8');
s = s.split(`b.globalCompositeOperation = 'lighten'; b.filter = 'blur(7px)'; b.drawImage(mk, 0, 0); b.drawImage(mk, 0, 0);`).join(`b.globalCompositeOperation = 'lighten'; b.filter = 'blur(4px)'; b.drawImage(mk, 0, 0); b.drawImage(mk, 0, 0);`);
s = s.split(`rs.push([r.left - (big ? 16 : 12), r.top - (big ? 10 : 7), r.width + (big ? 32 : 24), r.height + (big ? 20 : 14)]);`).join(`rs.push([r.left - (big ? 14 : 9), r.top - (big ? 8 : 5), r.width + (big ? 28 : 18), r.height + (big ? 16 : 10)]);`);
fs.writeFileSync(f, s);
f = 'js/studio.js'; s = fs.readFileSync(f, 'utf8');
s = s.split(`  lights(W, H) {
    const g = geometry(W, H);`).join(`  umbra(W, H) { const g = geometry(W, H); return [[g.left - 46, -200, g.colW + 92, H + 400, 120]]; },
  lights(W, H) {
    const g = geometry(W, H);`);
fs.writeFileSync(f, s);
