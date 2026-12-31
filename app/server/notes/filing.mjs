import fs from 'node:fs/promises';
import { readJob } from '../read-jobs.mjs';
import { atomicWriteJson, readJsonIfExists, safeResolve } from '../fs-atomic.mjs';
import { isManuscriptId, manuscriptDir, manuscriptMetaPath, withManuscriptLock } from '../manuscripts/paths.mjs';
import { exclusionsForAgents } from '../memory/privacy.mjs';
import { keyOf } from '../people/cast.mjs';
import { agentAccess } from './privacy.mjs';
import { getArchiveWriteGen, noteIndexDbPath, ensureNoteIndexReady } from './index-db.mjs';
import { createNote, validateRelPath } from './store.mjs';
import { novelOf } from '../team/novel.mjs';

const RESERVED_FOLDER = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
function safeFolderName(raw) {
  let s = String(raw || '').replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
  if (!s || RESERVED_FOLDER.test(s)) return '';
  try { return validateRelPath(s); } catch { return ''; }
}

const binding = (dir, id) => safeResolve(manuscriptDir(dir, id), 'belongs.json');
const inside = (path, root) => path === root || path.startsWith(root + '/');

// Works in the same folder share the first binding in manuscript order. Explicit roots
// win over a title, and an inner project always wins over an outer one.
export async function projectAt(dir, folder, project) {
  if (!folder && !isManuscriptId(project)) return null;
  if (folder) folder = validateRelPath(folder);
  const ids = (await fs.readdir(safeResolve(dir, 'manuscripts'), { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; }))
    .filter(d => d.isDirectory() && isManuscriptId(d.name)).map(d => d.name).sort();
  const found = [];
  for (const id of ids) {
    const said = await readJsonIfExists(binding(dir, id)).catch(() => ({}));
    if (said && !Array.isArray(said.folders)) continue;
    let roots = said?.folders;
    if (!roots) {
      const title = (await readJsonIfExists(manuscriptMetaPath(dir, id)).catch(() => null))?.title;
      if (typeof title !== 'string' || !title || title === '.' || title === '..' || title.includes('\\')) continue;
      const parts = folder.split('/'), at = parts.findIndex(p => p && keyOf(p) === keyOf(title));
      roots = at >= 0 ? [parts.slice(0, at + 1).join('/')] : [];
      if (!folder && id === project) {
        const guessed = await novelOf(dir, project).catch(() => null);
        if (guessed?.folders?.length) roots = [guessed.folders[0]];
      }
    }
    for (const root of roots) if (typeof root === 'string' && root) found.push({ id, root, roots, explicit: !!said, filing: said?.filing || {} });
  }
  const here = folder || found.find(x => x.id === project)?.root;
  if (!here) return null;
  const match = found.filter(x => inside(here, x.root)).sort((a, b) => b.root.length - a.root.length || b.explicit - a.explicit)[0];
  if (!match) return null;
  validateRelPath(match.root);
  const separate = found.filter(x => x.root !== match.root && inside(x.root, match.root)).map(x => x.root);
  return { ...match, separate };
}

export async function evaluate(dir, project, input) {
  const { db } = await ensureNoteIndexReady(dir);
  const rules = await exclusionsForAgents(dir), access = agentAccess(rules);
  if (!access(project.root, { isFolder: true }).allowed || (input.source && !access(input.source).allowed)) return null;
  const revision = () => [getArchiveWriteGen(dir), db.prepare('SELECT total_changes() AS n').get().n, db.prepare('PRAGMA data_version').get().data_version].join('/');
  const before = revision();
  const result = await readJob(dir, { kind: 'filing', ...project, ...input, file: noteIndexDbPath(dir), archiveDir: dir, rules });
  if (before !== revision() || JSON.stringify(rules) !== JSON.stringify(await exclusionsForAgents(dir))) return null;
  if (result?.folder && input.source && !access(result.folder + '/' + input.source.split('/').at(-1)).allowed) return null;
  return result;
}

export async function destination(dir, body) {
  const { title = '', folder = '', content = '', project, template, cast } = body;
  const p = await projectAt(dir, folder, project);
  if (!p) {
    if (!folder && isManuscriptId(project)) {
      const guessed = await novelOf(dir, project).catch(() => null);
      if (guessed?.folders?.length) return guessed.folders[0];
      if (!guessed || guessed.guessed !== false) {
        const safe = safeFolderName(guessed?.title || (await readJsonIfExists(manuscriptMetaPath(dir, project)).catch(() => null))?.title);
        if (safe) return safe;
      }
    }
    return folder;
  }
  if (folder && folder !== p.root) return folder;
  if (!content && !template && !cast) return p.root;
  const source = p.root + '/' + (title || 'Untitled').replace(/[<>:"/\\|?*#^\[\]\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim() + '.md';
  const result = await evaluate(dir, p, { source, note: { title, content: content.slice(0, 32768), template, cast } }).catch(() => null);
  return result?.folder || p.root;
}

export async function makeNote(dir, body) {
  if (body.path != null || [body.title, body.content, body.folder].some(x => x !== undefined && typeof x !== 'string')) return createNote(dir, body);
  const folder = !body.startClosed && (body.project || body.sortInto) ? await destination(dir, body) : body.folder;
  const note = await createNote(dir, { ...body, folder });
  if (body.filing && note.allowAgents) await learnFolder(dir, note.path, note.path, body.filing).catch(() => {});
  return note;
}

export async function learnFolder(dir, from, to, hints) {
  const p = await projectAt(dir, from);
  const folder = to.split('/').slice(0, -1).join('/');
  if (!p || !inside(folder, p.root) || p.separate.some(f => inside(folder, f))) return;
  const result = await evaluate(dir, p, { source: to, learnFrom: to, template: hints.template, cast: hints.cast });
  if (!result?.learn) return;
  return withManuscriptLock(dir, p.id, async () => {
    const file = binding(dir, p.id), now = await readJsonIfExists(file, { folders: p.roots, showFirst: false });
    if (!now?.folders?.includes(p.root)) return;
    await atomicWriteJson(file, { ...now, filing: { ...now.filing, [result.learn]: folder } });
    return true;
  });
}
