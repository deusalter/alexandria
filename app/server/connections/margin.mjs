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

async function edits(root, cache) {
  const names = new Set();
  for (const work of await entries(root)) {
    if (!work.isDirectory()) continue;
    const asked = path.join(root, work.name, 'asked');
    if (!(await entries(path.join(root, work.name))).some(e => e.name === 'asked' && e.isDirectory())) continue;
    for (const file of await entries(asked)) {
      if (!file.isFile() || !/^a-\d+\.json$/.test(file.name)) continue;
      const key = path.join(asked, file.name);
      let prev = cache.get(key);
      try {
        const st = await fs.stat(key), rev = [st.ino, st.size, st.mtimeMs, st.ctimeMs].join('/');
        if (rev !== prev?.rev) {
          const r = JSON.parse(await fs.readFile(key, 'utf8'));
          if (!r || !Array.isArray(r.changes ?? []) || !Array.isArray(r.pages ?? [])) throw new SyntaxError('Incomplete work record');
          const paths = [...(r.changes || []), ...(r.pages || [])]
            .filter(x => typeof x?.path === 'string' && (['making', 'made'].includes(x.state) || r.state === 'running')).map(x => same(x.path));
          cache.set(key, prev = { rev, paths });
        }
      } catch (e) {
        if (e.code === 'ENOENT') continue;
        if (!(e instanceof SyntaxError)) throw e;
        // A partial sync must not erase an earlier signature. Try the file again next time.
      }
      for (const p of prev?.paths || []) names.add(p);
    }
  }
  return names;
}

export async function marginNote(dir, { text, ref, open, signal }) {
  const choices = (await nearbyNotes(dir, { text, ref, limit: 5, signal }))
    .filter(n => !n.closed && n.terms.length >= 4 && n.score >= .73 && (!open || open === n.ref));
  if (!choices.length) return null;
  const root = path.resolve(dir);
  if (!written.has(root)) written.set(root, new Map());
  const cache = written.get(root);
  try {
    const bylines = await edits(path.join(root, 'manuscripts'), cache);
    const chapters = ref.startsWith('ms-') ? await chaptersOfTwo(dir) : null;
    for (const best of choices) {
      const file = best.ref.slice(5);
      if (bylines.has(same(file))) continue;
      const note = await getNote(dir, file).catch(() => null);
      if (!note?.allowAgents || !note.content?.includes(best.excerpt) || note.title !== best.title) continue;
      const signed = Object.entries(note.frontMatter || {}).some(([key, value]) =>
        value && (/^agent$/i.test(key) || (/^(?:by|authors?)$/i.test(key) && !/^(?:you|me|human)$/i.test(String(value).trim()))));
      if (signed) continue;
      const rules = await exclusionsForAgents(dir), access = agentAccess(rules);
      signal.throwIfAborted();
      if (written.get(root) !== cache) return null;
      if (chapters ? chapters.get(ref)?.unsure || matchExclusion(rules, ref, {}, { chapters }) : !access(ref.slice(5)).allowed) return null;
      if (access(file).allowed) return { ref: best.ref, title: note.title, excerpt: best.excerpt, terms: best.terms, ...(open && { content: note.content }) };
    }
  } catch (e) {
    if (signal.aborted) throw e;
  }
  return null;
}
