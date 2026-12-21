// dev helper: node tools/rep.cjs <file> <pairs.json>  — exact-string replacements, fails loudly when a needle is missing
const fs = require('fs');
const [file, pairsFile] = process.argv.slice(2);
let s = fs.readFileSync(file, 'utf8');
const pairs = JSON.parse(fs.readFileSync(pairsFile, 'utf8'));
let bad = 0;
for (const [a, b] of pairs) { if (!s.includes(a)) { console.error('MISSING: ' + a.slice(0, 90)); bad++; continue; } s = s.split(a).join(b); }
fs.writeFileSync(file, s);
console.log(`${pairs.length - bad}/${pairs.length} replaced in ${file}`);
process.exit(bad ? 1 : 0);
