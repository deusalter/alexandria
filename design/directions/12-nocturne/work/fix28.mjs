import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'js/graph.js'; s = fs.readFileSync(f, 'utf8');
rep(`i: .6, kind: 'lamp' }, { x: W * .14, y: H * .2, rx: 420, ry: 360, i: .25, kind: 'lamp' }]; },`, `i: .6, kind: 'lamp' }]; },`);
fs.writeFileSync(f, s);
f = 'css/surfaces.css'; s = fs.readFileSync(f, 'utf8');
rep(`.gr-cv { position: absolute; inset: 0; width: 100%; height: 100%; }`, `.gr-cv { position: absolute; inset: 0; width: 100%; height: 100%; }
/* the key is never crossed by rays: the night is masked out behind it (and behind the held thing's card) */
#r-graph .gr-cv { -webkit-mask-image: radial-gradient(ellipse 250px 330px at 190px 300px, #000 72%, transparent 100%), linear-gradient(#000, #000); -webkit-mask-composite: xor; mask-image: radial-gradient(ellipse 250px 330px at 190px 300px, #000 72%, transparent 100%), linear-gradient(#000, #000); mask-composite: exclude; }
body.nohud #r-graph .gr-cv, body.ambient #r-graph .gr-cv { -webkit-mask-image: none; mask-image: none; }`);
fs.writeFileSync(f, s);
