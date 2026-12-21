// capture.mjs — exact filmstrips (and optionally videos) of the motion studies.
//   node design/studies/motion/tools/capture.mjs [id …] [--video] [--sheet <dir>] [--reduced]
// Frames are rendered frozen at the study's own `frames` times (?t= / MOTION.seek), so they are exact.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { STUDIES } from '../studies/index.js';

const args = process.argv.slice(2);
const flag = (k) => args.includes('--' + k);
const val = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : null; };
const ids = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--sheet')));
const list = ids.length ? STUDIES.filter((s) => ids.includes(s.id)) : STUDIES;
const ROOT = 'design/studies/motion';
const sheetDir = val('sheet');
const red = flag('reduced') ? '&reduced=1' : '';

for (const s of list) {
  const steps = [];
  s.frames.forEach((t, i) => {
    steps.push({ eval: `MOTION.seek(${t})` }, { wait: 80 }, { shot: `${ROOT}/shots/${s.id}${red ? '-reduced' : ''}-${i + 1}.png` });
  });
  const sf = path.join(process.env.TEMP || '.', `steps-${s.id}.json`);
  fs.writeFileSync(sf, JSON.stringify(steps));
  console.log(`— ${s.id}: ${s.frames.length} frames`);
  try {
    execFileSync('node', ['design/tools/shot.mjs', `${ROOT}/index.html?solo=${s.id}&t=0${red}`, '-', '--wait', '900', '--steps', sf, '--quiet'], { stdio: 'inherit' });
  } catch (e) { console.error('  failed', s.id); }
  if (flag('video')) {
    try {
      execFileSync('node', ['design/tools/shot.mjs', `${ROOT}/index.html?solo=${s.id}&loop=1`, '-', '--video', `${ROOT}/shots/${s.id}.webm`, '--duration', String(Math.max(8000, s.duration + 400)), '--quiet'], { stdio: 'inherit' });
    } catch (e) { console.error('  video failed', s.id); }
  }
  if (sheetDir) {
    const q = `id=${s.id}${red ? '-reduced' : ''}&n=${s.frames.length}&times=${s.frames.join(',')}`;
    try {
      execFileSync('node', ['design/tools/shot.mjs', `${ROOT}/tools/sheet.html?${q}`, path.join(sheetDir, `sheet-${s.id}${red ? '-reduced' : ''}.png`), '--w', '1600', '--h', String(Math.ceil(s.frames.length / 4) * 252 + 8), '--wait', '600', '--quiet'], { stdio: 'inherit' });
    } catch (e) { console.error('  sheet failed', s.id); }
  }
}
