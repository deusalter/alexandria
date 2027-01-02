// Test runs on one computer share its places: a run waits for one, takes one left by a run that has gone, and never
// waits when it has nothing left to run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRunner } from './ui-harness.mjs';

const RUN = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs');
const { check, finish } = createRunner();
const temps = [];

function start(places, held) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alex-places-'));
  temps.push(tmp);
  const dir = path.join(tmp, 'alexandria-test-places');
  fs.mkdirSync(dir);
  for (const [place, pid] of Object.entries(held)) fs.writeFileSync(path.join(dir, place), String(pid));
  const env = { ...process.env, TMP: tmp, TEMP: tmp, TMPDIR: tmp, ALEX_TEST_PLACES: String(places), ALEX_TEST_PART: '' };
  delete env.CI;
  delete env.ALEXANDRIA_APP_DATA; // the one of this run lies outside the folder the other run takes for the temporary one
  const child = spawn(process.execPath, [RUN, 'router'], { env });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const ended = new Promise((done) => child.on('close', (code) => done({ code, out })));
  const said = async (words) => {
    for (let i = 0; i < 400 && !out.includes(words); i++) await new Promise((r) => setTimeout(r, 50));
    if (!out.includes(words)) throw new Error(`it never said "${words}": ${out}`);
  };
  return { dir, ended, said, stop: () => child.kill() };
}

async function ends(run) {
  let timer;
  const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error('the run did not end')), 60000)));
  try {
    const { code, out } = await Promise.race([run.ended, late]);
    if (code !== 0) throw new Error(out);
    return out;
  } finally {
    clearTimeout(timer);
    run.stop();
  }
}

await Promise.all([
  check('a run waits for a place, takes it when it is free, and leaves it', async () => {
    const run = start(1, { 0: process.pid });
    await run.said('waiting: 1');
    fs.rmSync(path.join(run.dir, '0'));
    await ends(run);
    if (fs.readdirSync(run.dir).length) throw new Error('a place was left taken');
  }),
  check('a run with one suite needs one place, and does not wait for more', async () => {
    const out = await ends(start(2, { 0: process.pid }));
    if (out.includes('waiting')) throw new Error(out);
  }),
  check('a place left by a run that has gone is free', async () => {
    const out = await ends(start(1, { 0: 2 ** 30 }));
    if (out.includes('waiting')) throw new Error(out);
  }),
]);
for (const tmp of temps) fs.rmSync(tmp, { recursive: true, force: true });
process.exit(finish() ? 1 : 0);
