// Longform, the plugin of Obsidian for novels, keeps the order of the scenes in the head of an index note: `longform:` with
// `scenes`, in the folder of that note or in its `sceneFolder`. What is not in the list is not in the draft.
import fs from 'node:fs/promises';
import { posix } from 'node:path';
import { parseMarkdown } from './markdown.mjs';

const HEAD_BYTES = 4096;

/** What an index note says of its novel, or null: `{ index, folder, title, order: the scenes as paths in the vault }`. */
export function longformOf(relPath, data) {
  const said = data?.longform;
  if (!said || typeof said !== 'object' || !Array.isArray(said.scenes)) return null;
  const within = String(said.sceneFolder ?? '/').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''), at = posix.normalize(posix.join(posix.dirname(relPath), within));
  if (at.startsWith('..')) return null;
  const folder = at === '.' ? '' : at.replace(/\/+$/, '');
  // A scene under another one is a list in the list: "- - Quay".
  const names = said.scenes.filter((x) => typeof x === 'string' || typeof x === 'number').map((x) => String(x).replace(/^(?:-\s+)+/, '').trim()).filter(Boolean);
  if (!names.length) return null;
  const title = typeof said.title === 'string' ? said.title.trim() : '';
  return { index: relPath, folder, title: title || null, order: names.map((name) => `${folder ? `${folder}/` : ''}${name}.md`) };
}

/** Which of the notes of this novel are not in it: the index, and what its list does not name. None when nothing would be left. */
export function notListed(longform, files) {
  const listed = new Set(longform.order.map((p) => p.normalize('NFC').toLowerCase()));
  const out = files.filter((f) => !listed.has(f.relPath.normalize('NFC').toLowerCase()));
  return new Set(out.length < files.length ? out : []);
}

/** The index of the manuscript in `owner`: in that folder, or beside it. */
export async function longformFor(owner, files) {
  if (!owner) return null;
  for (const f of files) {
    if (!f.isMarkdown || (f.folder !== owner && f.folder !== (owner.includes('/') ? posix.dirname(owner) : ''))) continue;
    let file = null;
    try {
      file = await fs.open(f.absPath, 'r');
      const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
      if (!/^longform[ \t]*:/m.test(buffer.toString('utf8', 0, bytesRead))) continue;
      const its = longformOf(f.relPath, parseMarkdown(await fs.readFile(f.absPath, 'utf8')).frontMatter?.data);
      if (its && (its.folder === owner || its.folder.startsWith(`${owner}/`))) return its;
    } catch {
      // Not to be read: then the names of the files say the order.
    } finally {
      await file?.close().catch(() => {});
    }
  }
  return null;
}
