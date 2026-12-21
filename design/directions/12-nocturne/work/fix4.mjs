import fs from 'fs';
let f = 'js/reader.js', s = fs.readFileSync(f, 'utf8');
s = s.split(`umbra(W, H) { const g = geometry(W, H); return [[g.left - 70, -200, g.colW + g.gap + g.marginW + 140, H + 400, 200]]; },`).join(`umbra(W, H) { const g = geometry(W, H); return [[g.left - 46, -200, g.colW + 92, H + 400, 120]]; },`);
fs.writeFileSync(f, s);
