// Nothing composed by an agent stands in the margin. A new page has a byline.
// An edit to an existing page is signed in the work record, not on the page.
import fs from 'node:fs/promises';
import path from 'node:path';
import { chaptersOfTwo } from '../manuscripts/shared-numbers.mjs';
import { getNote } from '../notes/store.mjs';
import { agentAccess } from '../notes/privacy.mjs';
import { exclusionsForAgents, matchExclusion } from '../memory/privacy.mjs';
import { nearbyNotes } from './nearby-notes.mjs';

const written = new Map();
export function forgetBylines(dir) { written.delete(path.resolve(dir)); }
const same = s => s.normalize('NFC').toLowerCase();
async function entries(dir) {
  try { return await fs.readdir(dir, { withFileTypes: true }); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}

async function edits(root) {
  const names = new Set();
  for (const work of await entries(root)) {
    if (!work.isDirectory()) continue;
    const asked = path.join(root, work.name, 'asked');
    if (!(await entries(path.join(root, work.name))).some(e => e.name === 'asked' && e.isDirectory())) continue;
    for (const file of await entries(asked)) {
      if (!file.isFile() || !/^a-\d+\.json$/.test(file.name)) continue;
      const r = JSON.parse(await fs.readFile(path.join(asked, file.name), 'utf8'));
      for (const x of [...(r.changes || []), ...(r.pages || [])]) {
        if (x.path && (x.state === 'made' || r.state === 'running')) names.add(same(x.path));
      }
    }
  }
  return names;
}

export async function marginNote(dir, { text, ref, open, signal }) {
  const [best] = await nearbyNotes(dir, { text, ref, limit: 1, signal });
  if (!best || best.closed || best.terms.length < 4 || best.score < .73 || (open && open !== best.ref)) return null;
  const file = best.ref.slice(5), root = path.resolve(dir);
  if (!written.has(root)) written.set(root, edits(path.join(root, 'manuscripts')));
  const bylines = written.get(root);
  try {
    if ((await bylines).has(same(file))) return null;
    const note = await getNote(dir, file);
    if (!note.allowAgents || !note.content?.includes(best.excerpt) || note.title !== best.title) return null;
    const { by, author, agent } = note.frontMatter;
    if (agent || [by, author].some(name => name && !/^(?:you|me|human)$/i.test(name))) return null;
    const chapters = ref.startsWith('ms-') ? await chaptersOfTwo(dir) : null;
    const rules = await exclusionsForAgents(dir);
    signal.throwIfAborted();
    const access = agentAccess(rules);
    if (written.get(root) !== bylines || !access(file).allowed) return null;
    if (chapters ? chapters.get(ref)?.unsure || matchExclusion(rules, ref, {}, { chapters }) : !access(ref.slice(5)).allowed) return null;
    return { ref: best.ref, title: note.title, excerpt: best.excerpt, terms: best.terms, ...(open && { content: note.content }) };
  } catch (e) {
    if (signal.aborted) throw e;
    forgetBylines(dir);
    return null;
  }
}
