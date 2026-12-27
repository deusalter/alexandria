import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { manuscriptDir } from '../manuscripts/paths.mjs';
import { evaluate, projectAt } from './filing.mjs';
import { old } from './filing-rank.mjs';
import { moveTogether } from './store.mjs';

const parent = path.posix.dirname, name = path.posix.basename;
function requireCurrent(ok) {
  if (!ok) throw Object.assign(new Error('The notes have changed. Open Put away again.'), { statusCode: 409 });
}

async function latest(dir, project) {
  const doc = await readJsonIfExists(safeResolve(manuscriptDir(dir, project.id), 'belongs.json'));
  const steps = doc?.putAway ?? [];
  requireCurrent(Array.isArray(steps));
  return steps.findLast(s => s?.root === project.root && !s.back && s.by === 'Alexandria' && s.moves?.length);
}

export async function preview(dir, root, summary) {
  const project = await projectAt(dir, root);
  if (!project || project.root !== root) return {};
  if (summary) {
    const step = await latest(dir, project);
    return { root, back: step && { id: step.id, count: step.moves.length } };
  }
  return await evaluate(dir, project, { loose: true }) || {};
}

export async function putAway(dir, { root, notes, back }) {
  const project = await projectAt(dir, root);
  requireCurrent(project && project.root === root);
  const plan = await evaluate(dir, project, back ? { choices: true } : { loose: true });
  requireCurrent(plan);
  return moveTogether(dir, async () => {
    const here = await projectAt(dir, root);
    requireCurrent(here?.id === project.id && here.root === root && JSON.stringify(here.separate) === JSON.stringify(project.separate));
    const folders = new Set(plan.folders), at = new Date().toISOString();
    const filing = { project: here.id, roots: here.roots };
    if (back) {
      const step = await latest(dir, here);
      requireCurrent(step?.id === back && Array.isArray(step.moves));
      const moves = step.moves.map(({ from, to, rev }) => {
        requireCurrent(parent(from) === root && folders.has(parent(to)) && name(from) === name(to));
        return { from: to, to: from, rev };
      });
      return { filing: { ...filing, step: { ...step, back: at } }, moves };
    }
    requireCurrent(Array.isArray(notes) && notes.length && notes.length <= plan.notes.length);
    const loose = new Map(plan.notes.map(n => [n.path, n])), created = new Map();
    const moves = notes.map(({ path: from, folder, rev, proposed }) => {
      requireCurrent(loose.has(from) && loose.get(from).rev === rev && typeof folder === 'string');
      if (!folders.has(folder)) {
        requireCurrent(plan.proposed.includes(proposed) && (!created.has(proposed) || created.get(proposed) === folder));
        if (parent(folder) !== root || folder !== root + '/' + name(folder) || old.test(name(folder)) ||
            /[\\/]|[. ]$/.test(name(folder)) || name(folder).startsWith('.') || here.separate.includes(folder)) {
          throw Object.assign(new Error('Choose another name for the new folder.'), { statusCode: 400 });
        }
        created.set(proposed, folder);
      }
      return { from, to: folder + '/' + name(from), rev };
    });
    const step = { id: randomUUID(), root, by: 'Alexandria', at, moves, created: [...new Set(created.values())] };
    return { filing: { ...filing, step }, moves };
  });
}
