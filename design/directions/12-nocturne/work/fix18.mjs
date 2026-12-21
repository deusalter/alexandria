import fs from 'fs';
let f = 'js/reader.js', s = fs.readFileSync(f, 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error(a.slice(0, 80)); s = s.split(a).join(b); };
rep(`  leave() { closeStand(); },
  // her shadow`, `  leave() { closeStand(); },
  // what is being read right now (the graph opens on it)
  here() { const line = innerHeight * .38; let cur = null; for (const b of $$('.rd-col [data-block]', R)) { if (b.getBoundingClientRect().top <= line) cur = b; else break; } return cur?.dataset.block || S.text; },
  // her shadow`);
fs.writeFileSync(f, s);
f = 'js/studio.js'; s = fs.readFileSync(f, 'utf8');
rep(`  resize() { layout(); },`, `  resize() { layout(); },
  here() { return S.ch; },`);
fs.writeFileSync(f, s);
