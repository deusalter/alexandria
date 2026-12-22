// Copies the parts of CodeMirror the Studio uses into ui/vendor/codemirror, as they were published, except that they
// import each other by path. The app then needs no build step, no import map and no package at run time.
//   npm install --prefix <folder> @codemirror/state @codemirror/view @codemirror/commands @codemirror/search
//   node scripts/vendor-codemirror.mjs <folder>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const from = process.argv[2] && path.resolve(process.argv[2], 'node_modules'); if (!from) { console.log('Say which folder the packages were installed in.'); process.exit(1); }
const to = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'vendor', 'codemirror');
const FILES = {
  '@codemirror/state': 'state.js', '@codemirror/view': 'view.js', '@codemirror/commands': 'commands.js', '@codemirror/search': 'search.js',
  '@codemirror/language': 'language.js', '@codemirror/streamparser': 'streamparser.js', '@lezer/common': 'lezer-common.js', '@lezer/highlight': 'lezer-highlight.js',
  'style-mod': 'style-mod.js', 'w3c-keyname': 'w3c-keyname.js', crelt: 'crelt.js', '@marijn/find-cluster-break': 'find-cluster-break.js',
};
const list = [], licences = new Map();
fs.mkdirSync(to, { recursive: true });
for (const [name, file] of Object.entries(FILES)) {
  const dir = path.join(from, name), pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (pkg.license !== 'MIT') throw new Error(`${name} is now licensed as ${pkg.license}`);
  const main = pkg.exports?.import || pkg.exports?.['.']?.import || pkg.module || pkg.main;
  const src = fs.readFileSync(path.join(dir, main), 'utf8').replace(/^((?:import|export)[^;]*?from\s*)(['"])([^'"]+)\2/gm, (all, head, q, dep) => {
    if (!FILES[dep]) throw new Error(`${name} needs ${dep}, which is not on the list`); return `${head}${q}./${FILES[dep]}${q}`;
  });
  fs.writeFileSync(path.join(to, file), src); list.push(`- \`${file}\`: ${name} ${pkg.version}`);
  const text = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8').trim(); licences.set(text, [...licences.get(text) || [], name]);
}
fs.writeFileSync(path.join(to, 'LICENSE'), [...licences].map(([text, names]) => `${names.join(', ')}\n\n${text}\n`).join('\n\n'));
fs.writeFileSync(path.join(to, 'README.md'), `CodeMirror 6 and what it needs, by Marijn Haverbeke and others, MIT licence (\`LICENSE\`). Unchanged except that the files import each other by path. Written by \`scripts/vendor-codemirror.mjs\`; do not edit.\n\n${list.join('\n')}\n`);
console.log(list.join('\n'));
