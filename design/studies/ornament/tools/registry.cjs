// dev helper: rewrite ornament.js imports to the engines that exist on disk (in canonical order)
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..');
let s = fs.readFileSync(path.join(dir, 'ornament.js'), 'utf8');
const have = fs.readdirSync(path.join(dir, 'engines')).map(f => f.replace('.js', ''));
const all = ['radiolaria', 'siphonophore', 'constellation', 'vine', 'asemic', 'sigil', 'volvelle', 'fleuron', 'chart', 'hatching', 'manicule', 'neuron', 'marbling', 'weave', 'strata', 'theatre'];
const list = all.filter(a => have.includes(a));
s = s.replace(/import \* as (\w+) from '\.\/engines\/\w+\.js';\n/g, '').replace(/\n*export const engines = \{[^}]*\};/, '\n' + list.map(a => `import * as ${a} from './engines/${a}.js';`).join('\n') + '\n\nexport const engines = { ' + list.join(', ') + ' };');
fs.writeFileSync(path.join(dir, 'ornament.js'), s);
console.log(list.join(' '));
