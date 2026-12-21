import fs from 'fs';
let f = 'js/studio.js', s = fs.readFileSync(f, 'utf8');
const a = `    col.addEventListener('keydown', onKey);`;
if (!s.includes(a)) throw 'a';
s = s.split(a).join(a + `\n    $('.st-scroll', el).addEventListener('scroll', () => caretPara(), { passive: true });`);
fs.writeFileSync(f, s);
