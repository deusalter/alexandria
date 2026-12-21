import fs from 'fs';
let f = 'js/reader.js', s = fs.readFileSync(f, 'utf8');
const a = "`<span class=\"sc lg-k\">select to summon · <span class=\"k\">j</span><span class=\"k\">k</span> lamp · <span class=\"k\">F</span> hyperfocus</span>`";
if (!s.includes(a)) throw 'a';
s = s.split(a).join("`<span class=\"sc lg-k\">select a passage to summon<br><span class=\"k\">j</span><span class=\"k\">k</span> carry the lamp<br><span class=\"k\">F</span> hyperfocus</span>`");
fs.writeFileSync(f, s);
f = 'css/reader.css'; s = fs.readFileSync(f, 'utf8');
s = s.split('.rd-legend > .lg-k { display: block; margin-top: 6px; max-width: 190px; line-height: 1.9; }').join('.rd-legend > .lg-k { display: block; margin-top: 6px; max-width: 230px; line-height: 1.9; }\n.rd-legend .lg-k .k { margin: 0 4px 0 0; }');
fs.writeFileSync(f, s);
