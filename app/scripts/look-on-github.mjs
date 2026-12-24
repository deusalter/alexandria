#!/usr/bin/env node
// Pictures of the app as your branch has it, taken on a machine at GitHub instead of in a browser here. From app/:
//   node scripts/look-on-github.mjs library reader all            two places in all eleven themes, by day, 1280x800
//   node scripts/look-on-github.mjs studio mordant tacet day night 1280x800 1920x1080 900
//   node scripts/look-on-github.mjs '#reader/t-walden-1?at=x' graph/planet full do=tests/looks/my-panel.mjs
// The words may stand in any order. It looks at what is pushed and pushes nothing; the PNG files and a sheet that lays
// them side by side land in a folder it names. One or two minutes.
//   places    library, reader, studio, notes, discoveries, agents, graph, morning, settings/… or any address of the app
//   themes    by name, or all (without one: mordant)              light    day, night (without one: day)
//   sizes     1280x800, 1920x1080, 900 (without one: 1280x800)    archive  books, full, empty, 500books (without one: books)
//   do=FILE   a script of your branch that brings the page into a state first; see the head of scripts/look.mjs
//   out=FOLDER, branch=NAME
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ALSO = { notes: 'human-memory', daybook: 'human-memory', agents: 'agent-memory', discoveries: 'discovery' };
const ON_A_SHEET = 12, MOST = 264, MANY = 26; // more than this many are shared by two machines
export const GRAPHS = ['celestial', 'cloisonne', 'murmuration', 'pixelfield', 'planet'];

/** What a line asks for, or an error in words. app: the folder that holds ui/, whose themes and places are meant. */
export function planOf(line, app) {
  const read = (f) => fs.readFileSync(path.join(app, 'ui', f), 'utf8');
  const themes = [...read('index.html').matchAll(/(?:href|data-lazy)="themes\/([\w-]+)\/theme\.css"/g)].map((m) => m[1]);
  const places = [...read('js/places/index.js').split('export const places')[1].matchAll(/^ {2}'?([\w-]+)'?[,:]/gm)].map((m) => m[1]);
  const got = { places: [], themes: [], lights: [], sizes: [], archives: [], script: '', out: '', branch: '', part: 1, parts: 1 };
  const put = (list, x) => { if (!list.includes(x)) list.push(x); }, names = new Set();
  /** Two addresses that are alike, or alike for their first sixty letters, get a picture each. */
  const named = (s) => { for (let n = 1; ; n++) { const file = nameOf(s, n), low = file.toLowerCase(); if (!names.has(low)) { names.add(low); return file; } } };
  for (const word of line) {
    const [, name, value] = /^(do|out|branch|part)=(.+)$/.exec(word) || [], size = /^([1-9]\d{2,3})(?:x([1-9]\d{2,3}))?$/.exec(word);
    if (name === 'part') { [, got.part, got.parts] = (/^(\d)\/(\d)$/.exec(value) || []).map(Number); if (!(got.part >= 1 && got.part <= got.parts)) throw new Error(`part=${value} should look like part=1/2`); }
    else if (name === 'do') { got.script = value.replace(/\\/g, '/').replace(/^(\.\/)?(app\/)?/, ''); if (/^\/|^\w:|(^|\/)\.\.(\/|$)/.test(got.script)) throw new Error(`do=${value} should be a file in app/`); }
    else if (name) got[name] = value;
    else if (word === 'all') themes.forEach((t) => put(got.themes, t));
    else if (themes.includes(word)) put(got.themes, word);
    else if (word === 'day' || word === 'night') put(got.lights, word);
    else if (size) put(got.sizes, `${size[1]}x${size[2] || (size[1] >= 1600 ? Math.round(size[1] * 9 / 16) : 800)}`);
    else if (/^(books|full|empty|\d{1,5}books)$/.test(word)) put(got.archives, word);
    else {
      const [, first, rest] = /^#?([\w-]+)((?:[/?].*)?)$/.exec(word) || [], place = ALSO[first] || first;
      if (!places.includes(place)) throw new Error(`“${word}” is no place, theme, light, size or archive.\nPlaces: ${places.join(', ')}\nThemes: all, ${themes.join(', ')}`);
      if (place === 'graph' && rest && !GRAPHS.some((g) => rest === '/' + g)) throw new Error(`Graphs: ${GRAPHS.map((g) => 'graph/' + g).join(', ')}`);
      put(got.places, place + rest);
    }
  }
  if (!got.places.length) throw new Error('Which place? node scripts/look-on-github.mjs library reader all day night 1280x800');
  for (const [list, first] of [['themes', 'mordant'], ['lights', 'day'], ['sizes', '1280x800'], ['archives', 'books']]) if (!got[list].length) got[list] = [first];
  const several = got.themes.length > 1, sheets = [];
  for (const archive of got.archives) for (const size of got.sizes) {
    // Themes stand beside themes; with one theme, places beside places. What belongs together is not torn apart.
    const groups = several ? got.places.flatMap((place) => got.lights.map((light) => got.themes.map((theme) => ({ place, light, theme })))) : got.lights.map((light) => got.places.map((place) => ({ place, light, theme: got.themes[0] })));
    let last = null;
    for (const group of groups) for (let i = 0; i < group.length; i += ON_A_SHEET) {
      const some = group.slice(i, i + ON_A_SHEET).map((s) => ({ ...s, archive, size, file: named({ ...s, archive, size }) }));
      if (last && last.length + some.length <= ON_A_SHEET) last.push(...some); else sheets.push(last = some);
    }
  }
  const all = sheets.flat().length;
  if (all > MOST) throw new Error(`That is ${all} pictures; ${MOST} at once are the most.`);
  got.machines = all > MANY && sheets.length > 1 ? 2 : 1;
  got.columns = several && got.themes.length <= 4 ? got.themes.length : 3;
  // The longest sheets first, each to the machine with least to do: a graph takes as long as eight pages.
  const load = Array(got.parts).fill(0), weigh = (shots) => shots.reduce((sum, s) => sum + (s.place.startsWith('graph') ? 8 : 1), 0);
  got.sheets = sheets.map((shots, i) => ({ name: `sheet-${i + 1}.png`, shots })).sort((a, b) => weigh(b.shots) - weigh(a.shots)).filter(({ shots }) => { const least = load.indexOf(Math.min(...load)); load[least] += weigh(shots); return least === got.part - 1; });
  return got;
}
const nameOf = (s, n) => `${[s.place.replace(/[^\w-]+/g, '-').replace(/-$/, '').slice(0, 60) + (n > 1 ? '-' + n : ''), s.theme, s.light, s.size, s.archive].filter((x) => x !== 'books').join('.')}.png`;

/** Whether something that is no folder already has this name. */
export const taken = (folder) => fs.existsSync(folder) && !fs.statSync(folder).isDirectory();
/** Brings the pictures of a download into a folder: pictures and nothing else, for the branch they come from decides what is
    in it. Gives the names of the sheets and what was said, without the signs a terminal obeys. */
export function takeOver(box, folder) {
  const sheets = [], said = []; fs.mkdirSync(folder, { recursive: true });
  for (const part of fs.readdirSync(box, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) for (const f of fs.readdirSync(path.join(box, part), { withFileTypes: true })) {
    if (!f.isFile()) continue; const from = path.join(box, part, f.name);
    if (f.name === 'said.txt') said.push(fs.readFileSync(from, 'utf8').replace(/[^\P{C}\n\t]/gu, '').trim());
    else if (/^[\w-][\w.-]*\.png$/.test(f.name)) { fs.copyFileSync(from, path.join(folder, f.name)); if (/^sheet-\d+\.png$/.test(f.name)) sheets.push(f.name); }
  }
  return { sheets: sheets.sort((a, b) => parseInt(a.slice(6), 10) - parseInt(b.slice(6), 10)), said: said.filter(Boolean) };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) await main();

async function main() {
  const stop = (why, code = 2) => { console.log(why); process.exit(code); };
  const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 27 }).trim();
  const wait = (s) => new Promise((r) => setTimeout(r, s * 1000));
  /** GitHub drops a connection now and then: a question is asked up to five times. */
  const ask = async (...args) => { for (let i = 0; ; i++) try { return out('gh', ...args); } catch (err) { if (i === 4) throw err; await wait(4); } };

  const app = fs.existsSync('ui/index.html') ? process.cwd() : path.join(process.cwd(), 'app'), line = process.argv.slice(2);
  if (!fs.existsSync(path.join(app, 'ui/index.html'))) stop('Run this from app/ in your worktree.');
  let plan; try { plan = planOf(line, app); } catch (err) { stop(err.message); }
  const what = line.filter((w) => !/^(out|branch|part)=/.test(w)).map((w) => (w.startsWith('do=') ? 'do=' + plan.script : w));
  if (what.some((w) => /\s/.test(w))) stop('An address with a space in it cannot be sent; write %20.');

  if (plan.out && taken(path.resolve(plan.out))) stop(`out=${plan.out} is a file, not a folder.`);

  const mine = out('git', 'rev-parse', '--abbrev-ref', 'HEAD'), branch = plan.branch || mine;
  const there = out('git', 'ls-remote', 'origin', `refs/heads/${branch}`).split('\t')[0];
  if (branch === 'HEAD') stop('You are on no branch. branch=master looks at master.');
  if (!there) stop(`Push ${branch} first: GitHub does not have it.`);
  if (branch === mine) {
    if (out('git', 'rev-parse', 'HEAD') !== there) stop(`Push ${branch} first: GitHub has another commit.`);
    const open = out('git', 'status', '--porcelain', '--untracked-files=no');
    if (open) console.log(`Not committed, so not in the pictures:\n${open}\n`);
  }
  if (plan.script) try { try { out('git', 'cat-file', '-e', there); } catch { out('git', 'fetch', '-q', 'origin', branch); } out('git', 'cat-file', '-e', `${there}:app/${plan.script}`); } catch { stop(`${plan.script} is not in ${branch} as it is pushed. Its path begins at app/.`); }

  const began = Date.now(), mark = `${began.toString(36)}-${process.pid}`;
  // GitHub gives the number of the run at once. The tool comes from master, unless you are changing the tool itself.
  const start = async (flow, from) => JSON.parse(await out('gh', 'api', '-X', 'POST', `repos/{owner}/{repo}/actions/workflows/${flow}/dispatches`, '-f', `ref=${from}`,
    '-F', 'return_run_details=true', '-f', `inputs[branch]=${branch}`, '-f', `inputs[what]=${what.join(' ')}`, '-f', `inputs[machines]=${plan.machines}`, '-f', `inputs[mark]=${mark}`));
  const run = await start('look.yml', process.env.ALEX_LOOK_FROM || 'master');
  const id = run.workflow_run_id;
  console.log(`${plan.sheets.flatMap((s) => s.shots).length} pictures of ${branch}, at GitHub: ${run.html_url}`);

  // 5,000 questions an hour are free for everybody here together, and "nothing new" costs none: so the mark (ETag) of the last answer goes along.
  // After a refusal it waits a minute: asking on would only make it longer for everybody.
  let seen = { etag: '', body: { status: '' } }, refused = false;
  const state = async () => {
    let said = ''; try { said = out('gh', 'api', '-i', `repos/{owner}/{repo}/actions/runs/${id}`, ...(seen.etag ? ['-H', `If-None-Match: ${seen.etag}`] : [])); refused = false; } catch (err) { refused = /HTTP (403|429)/.test(`${err.stderr}`); return seen.body; }
    const [head, ...rest] = said.split(/\r?\n\r?\n/); seen = { etag: /^etag:\s*(.+?)\s*$/im.exec(head)?.[1] || '', body: JSON.parse(rest.join('\n\n')) }; return seen.body;
  };
  // Fifteen minutes, not counting the time it stands in GitHub's queue.
  const last = began + 90 * 60000; let end = began + 15 * 60000, now;
  do {
    await wait(refused ? 60 : now?.status === 'queued' ? 20 : 8); now = await state();
    if (refused || now.status === 'queued') end = Math.min(last, Date.now() + 15 * 60000);
  } while (now.status !== 'completed' && Date.now() < end);
  if (now.status !== 'completed') stop(`No answer in time. It may still come: ${run.html_url}`, 1);

  const folder = path.resolve(plan.out || path.join(os.tmpdir(), 'alexandria-look', `${branch.replace(/\W+/g, '-')}-${mark}`)), box = fs.mkdtempSync(path.join(os.tmpdir(), 'alexandria-look-')); let got = { sheets: [], said: [] };
  try { await ask('run', 'download', String(id), '--pattern', 'pictures-*', '--dir', box).then(() => { got = takeOver(box, folder); }, () => {}); } finally { fs.rmSync(box, { recursive: true, force: true }); }
  const { sheets, said } = got;
  if (!said.length) stop(`${now.conclusion}: no pictures. ${run.html_url}`, 1);
  console.log(said.join('\n')); if (now.conclusion !== 'success') console.log(run.html_url);
  console.log(`\n${Math.round((Date.now() - began) / 1000)} s. ${folder.replaceAll('\\', '/')}${sheets.map((f) => `\n  ${f}`).join('')}`);
  process.exit(now.conclusion === 'success' ? 0 : 1);
}
