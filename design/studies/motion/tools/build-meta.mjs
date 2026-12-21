// build-meta.mjs — writes meta.json and the per-study spec tables in README.md from the study modules,
// so the numbers in the docs are the numbers the studies run on.
//   node design/studies/motion/tools/build-meta.mjs
import fs from 'node:fs';
import { STUDIES } from '../studies/index.js';
import { ease } from '../lib/ease.js';

const ROOT = 'design/studies/motion';
const ms = (v) => (v >= 1000 ? (v / 1000).toFixed(2).replace(/\.?0+$/, '') + ' s' : Math.round(v) + ' ms');

const meta = {
  id: 'motion',
  title: 'Motion studies: how things move in a house of reading',
  studies: STUDIES.map((s) => ({
    id: s.id, title: s.title, question: s.question, answer: s.short || s.answer,
    url: `index.html?solo=${s.id}`, video: `shots/${s.id}.webm`,
    frames: s.frames.map((_, i) => `shots/${s.id}-${i + 1}.png`),
  })),
};
fs.writeFileSync(`${ROOT}/meta.json`, JSON.stringify(meta, null, 2) + '\n');

const block = STUDIES.map((s) => {
  const rows = s.spec.map((it) => `| ${it.name} | ${ms(it.at)} | ${ms(it.dur)} | ${it.stagger ? `${it.stagger.each} ms × ${it.stagger.count}` : ''} | \`${ease(it.ease).label}\` | ${it.voice || ''} | ${(it.note || '').replace(/\|/g, '/')} |`).join('\n');
  return `### ${s.n} · ${s.title}\n\n**${s.question}**\n\n${s.answer}\n\n` +
    `Duration ${ms(s.duration)} · ground: ${s.ground} · phases: ${(s.phases || []).map((p) => `${p.name} @ ${ms(p.at)}`).join(', ')} · ` +
    `[study](index.html?study=${s.id}) · [solo](index.html?solo=${s.id}) · [video](shots/${s.id}.webm)\n\n` +
    `| Movement | At | Duration | Stagger | Curve | Voice | Note |\n|---|---|---|---|---|---|---|\n${rows}\n`;
}).join('\n');

const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8');
const A = '<!-- specs:start -->', B = '<!-- specs:end -->';
const out = readme.replace(new RegExp(`${A}[\\s\\S]*${B}`), `${A}\n${block}\n${B}`);
fs.writeFileSync(`${ROOT}/README.md`, out);
console.log(`meta.json: ${meta.studies.length} studies; README specs updated`);
