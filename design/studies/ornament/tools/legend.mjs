// dev helper: print every engine's legend/options as markdown (used to write README.md)
import { engines, order } from '../ornament.js';
for (const id of order) {
  const m = engines[id].meta;
  console.log(`### ${m.n}. ${m.title} — \`${id}\`\n\n*${m.kicker}.* ${m.blurb}\n`);
  console.log('| what you see | what it encodes |\n|---|---|');
  for (const [k, v] of m.legend) console.log(`| ${k} | ${v.replace(/\|/g, '/')} |`);
  const opts = [];
  if (m.styles && m.styles.length > 1) opts.push('`style`: ' + m.styles.map(s => `'${s}'`).join(' · '));
  for (const c of m.controls || []) opts.push('`' + c.key + '`' + (c.type === 'select' ? ': ' + c.options.map(s => `'${s.id ?? s}'`).join(' · ') : c.type === 'check' ? ': true/false' : `: ${c.min}–${c.max}`) + ` (default ${JSON.stringify(c.value)})`);
  console.log('\nOptions: ' + (opts.length ? opts.join('; ') : 'the common ones only') + '. Data ids: `' + m.items(globalThis.ALEXANDRIA).slice(0, 3).map(i => i.id).join('`, `') + '` …\n');
}
