/* One entry of your own memory: read exactly as its file has it, and saved when you change it. */
import fs from 'node:fs/promises';
import { atomicWriteFile, safeResolve } from '../fs-atomic.mjs';
import { parseFrontMatter, withArchiveIndex } from '../index-db.mjs';

const turns = new Map(); // file → the change to it that is under way: one at a time
const HEAD = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)?/;

/** The file an entry is kept in, by the id the index gave it. */
const fileOf = (archiveDir, id) =>
  withArchiveIndex(archiveDir, async index => {
    const look = () => index.db.prepare('SELECT rel_path FROM memories WHERE id = ?').get(id);
    let row = look();
    if (!row) {
      await index.sync();
      row = look();
    }
    return row ? safeResolve(archiveDir, ...row.rel_path.split('/')) : null;
  });

/** What is in it: the lines the app keeps at the top, and your words. */
async function read(file, httpError) {
  const bytes = file && (await fs.readFile(file).catch(e => (e.code === 'ENOENT' ? null : Promise.reject(e))));
  if (!bytes) throw httpError(404, 'That entry is not here any more.');
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw httpError(415, 'That file is not in UTF-8, so it is left as it is.');
  }
  const head = (HEAD.exec(raw) || [''])[0];
  return { head, body: raw.slice(head.length), voice: parseFrontMatter(raw.replace(/^\uFEFF/, '')).fm.voice };
}

export const routes = [
  {
    method: 'GET',
    path: '/api/memory/:id',
    paramLabels: { id: 'entry id' },
    async handler(_req, res, { archiveDir, params, httpError, sendJson }) {
      const { body } = await read(await fileOf(archiveDir, params.id), httpError);
      sendJson(res, 200, { id: params.id, body });
    },
  },
  {
    // { body, was }: `was` is the text you started from. If the file has changed since, nothing is written (409).
    method: 'PUT',
    path: '/api/memory/:id',
    paramLabels: { id: 'entry id' },
    async handler(req, res, { archiveDir, params, readJsonBody, httpError, sendJson }) {
      const { body, was } = await readJsonBody(req);
      if (typeof body !== 'string') throw httpError(400, 'The text of the entry is missing.');
      const file = await fileOf(archiveDir, params.id);
      const change = async () => {
        const now = await read(file, httpError);
        if (now.voice && !['human', 'you', 'owner'].includes(now.voice)) throw httpError(403, 'Those are not your words to change.');
        if (now.body === body) return;
        if (typeof was === 'string' && was !== now.body) throw httpError(409, 'This entry changed somewhere else.');
        await atomicWriteFile(file, now.head + body, 'utf8');
      };
      const turn = (turns.get(file) || Promise.resolve()).catch(() => {}).then(change);
      turns.set(file, turn);
      try {
        await turn;
      } finally {
        if (turns.get(file) === turn) turns.delete(file);
      }
      sendJson(res, 200, { id: params.id, body });
    },
  },
];
