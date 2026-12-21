import fs from 'fs';
let f = 'js/app.js', s = fs.readFileSync(f, 'utf8');
const a = `const wellRange = document.createRange();`;
if (!s.includes(a)) throw 'a';
s = s.split(a).join(a + `\nmb.getContext('2d', { willReadFrequently: true });   // the dust reads it back`);
fs.writeFileSync(f, s);
