import fs from 'fs';
let f, s;
const rep = (a, b) => { if (!s.includes(a)) throw new Error(f + ': ' + a.slice(0, 80)); s = s.split(a).join(b); };
f = 'css/surfaces.css'; s = fs.readFileSync(f, 'utf8');
rep(`@media (min-width: 2200px) { #r-agents { zoom: 1.32; } }`, `@media (min-width: 2200px) { #r-agents { zoom: 1.32; } }
/* 2560: the stacks and the burning points are read from further away; their type grows by about a third */
@media (min-width: 2200px) {
  .lb-head .title { font-size: 70px; } .lb-head .sc, .lb-sorts button { font-size: 16px; }
  .lb-t { font-size: 60px; } .lb-t.v-ines { font-size: 52px; } .lb-n { font-size: 23px; }
  .lb-r { grid-template-columns: 150px 1fr; font-size: 19px; } .lb-r .sc { font-size: 16px; } .lb-open, .lb-none { font-size: 16px; }
  .lb-foot { font-size: 16px; }
  .dc-head .title { font-size: 66px; } .dc-head .sc { font-size: 16px; }
  .dc-node { width: 390px; } .dc-nl, .dc-role { font-size: 16px; } .dc-q { font-size: 22px; } .dc-q.v-codex { font-size: 17px; }
  .dc-thesis { max-width: 700px; } .dc-title { font-size: 62px; } .dc-th { font-size: 24px; } .dc-th.v-codex { font-size: 19px; }
  .dc-ex p { font-size: 19px; } .dc-her p { font-size: 21px; } .dc-thesis .sc, .dc-acts button { font-size: 16px; }
  .dc-sk, .dc-legend { font-size: 16px; } .dc-pt svg { width: 34px; height: 34px; }
}`);
fs.writeFileSync(f, s);
f = 'js/library.js'; s = fs.readFileSync(f, 'utf8');
rep(`const scale = () => clamp((H * .5) / 333, .8, 1.5);`, `const scale = () => clamp((H * .5) / 333, .8, W >= 2200 ? 2.1 : 1.5);`);
fs.writeFileSync(f, s);
f = 'js/discovery.js'; s = fs.readFileSync(f, 'utf8');
rep(`  const rx = Math.min(W * .4, 640), ry = Math.min(H * .33, 330);`, `  const k = big(), rx = Math.min(W * .4, 640 * k), ry = Math.min(H * .33, 330 * k);`);
rep(`function nodePos(n, i) {`, `const big = () => innerWidth >= 2200 ? 1.3 : 1;\nfunction nodePos(n, i) {`);
rep(`el.style.left = (x - 150) + 'px';`, `el.style.left = (x - 150 * big()) + 'px';`);
rep(`const [x, y] = nodePos(d.nodes.length, i), a = S.aim[i] || S.aim[0], sx = x + 160, sy = y`, `const [x, y] = nodePos(d.nodes.length, i), a = S.aim[i] || S.aim[0], sx = x + 160 * big(), sy = y`);
rep(`    const sx = x + 160, sy = y;`, `    const sx = x + 160 * big(), sy = y;`);
fs.writeFileSync(f, s);
