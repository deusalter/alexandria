/* One entry of your own memory: read exactly as its file has it, and saved when you change it. */
import fs from 'node:fs/promises';
import { atomicWriteFile, holdsNow, safeResolve, untilKept } from '../fs-atomic.mjs';
import { memoryEntries, parseFrontMatter, withArchiveIndex } from '../index-db.mjs';
import { getExclusions, loadArchiveExclusionMap, matchExclusion, setExclusion } from '../memory/privacy.mjs';
import { archiveQueueKey, createMemoryEntry, enqueueWrite } from '../writes.mjs';
import { keepWhatGoes } from '../written-over.mjs';

const HEAD = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)?/;

/** The file an entry is kept in, by the id the page knows it by. */
const fileOf = (archiveDir, id) =>
  withArchiveIndex(archiveDir, async index => {
    const look = () => memoryEntries(index.db).find(x => x.m.id === id);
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
  const { voice, date, title } = parseFrontMatter(raw.replace(/^\uFEFF/, '')).fm;
  return { head, body: raw.slice(head.length), voice, date, title };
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
    // { body, was, beside }: `was` is the text you started from, or several it may be. If the file has changed or gone since,
    // nothing is written (409). With `beside` (the window is closing) your words become an entry of the same day then.
    method: 'PUT',
    path: '/api/memory/:id',
    paramLabels: { id: 'entry id' },
    async handler(req, res, { archiveDir, params, readJsonBody, httpError, sendJson }) {
      const { body, was, beside, startClosed } = await readJsonBody(req);
      if (typeof body !== 'string') throw httpError(400, 'The text of the entry is missing.');
      const file = await fileOf(archiveDir, params.id);
      // Gives the new entry that your words need, if they do: that one waits for its own turn.
      const change = async () => {
        const now = await read(file, httpError).catch(e => {
          if (e.statusCode !== 404 || !beside) throw e;
          return { body: null }; // its file went away: your words need another
        });
        if (now.voice && !['human', 'you', 'owner'].includes(now.voice)) throw httpError(403, 'Those are not your words to change.');
        if (now.body === body) return null;
        const known = [was].flat().filter(x => typeof x === 'string');
        if (now.body === null || (known.length && !known.some(x => x === now.body || (!x.trim() && !now.body.trim())))) {
          if (!beside || !body.trim()) throw httpError(409, 'This entry changed somewhere else.');
          const day = /^\d{4}-\d\d-\d\d/,
            date = (day.exec(String(now.date)) || day.exec(String(beside)))?.[0];
          return { date, title: String(now.title || date || 'Entry'), body, ...(startClosed ? { startClosed: true } : {}) };
        }
        if (startClosed) {
          const rules = await getExclusions(archiveDir).catch(() => null);
          const alreadyAll = rules && matchExclusion(rules, params.id, { kind: 'memory' }, await loadArchiveExclusionMap(archiveDir))?.ref?.startsWith('all:');
          if (!alreadyAll) await setExclusion(archiveDir, params.id, true, { kind: 'memory', label: String(now.title || params.id) });
        }
        await keepWhatGoes(archiveDir, file, now.head + now.body, now.head + body, () => atomicWriteFile(file, now.head + body, 'utf8', { lastLook: () => holdsNow(file, now.head + now.body) }));
        return null;
      };
      // In turn with whatever else writes your days, as an earlier one that is brought back.
      const anew = await enqueueWrite(archiveQueueKey(archiveDir, 'memory::yours'), () => untilKept(change)); // another program may write in it too
      if (anew) await createMemoryEntry(archiveDir, { ...anew, beside: params.id });
      sendJson(res, 200, { id: params.id, body });
    },
  },
];
