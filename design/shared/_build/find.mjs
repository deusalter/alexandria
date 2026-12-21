// usage: node find.mjs <file> "<phrase>" [before=400] [after=900] [max=2]
// Whitespace-insensitive search in a raw Gutenberg text; prints raw context.
import fs from 'node:fs';
const [, , file, phrase, before = '400', after = '900', max = '2'] = process.argv;
const raw = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/['’]/g, "['’]");
const re = new RegExp(esc, 'gi');
let m, n = 0;
while ((m = re.exec(raw)) && n++ < +max) {
  console.log(`\n######## ${file.split(/[\\/]/).slice(-2).join('/')} @${m.index} :: ${phrase}`);
  console.log(raw.slice(Math.max(0, m.index - +before), m.index + +after));
}
if (!n) console.log(`\n######## NOT FOUND: ${phrase} in ${file}`);
