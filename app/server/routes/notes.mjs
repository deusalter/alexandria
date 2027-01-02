import fs from 'node:fs/promises';
import { preview, putAway } from '../notes/put-away.mjs';
import { listDailyNotes } from '../notes/daily.mjs';
import { lookupClientKey, rememberClientKey } from '../idempotency.mjs';
import { makeNote, destination, evaluate, learnFolder, projectAt } from '../notes/filing.mjs';
import { notifyArchiveChanged } from '../archive.mjs';
import { refsFollow } from '../notes/followed.mjs';
import path from 'node:path';
import {
  getNotesTree,
  getNotesCatalogue,
  listNotes,
  listNoteNames,
  getNote,
  saveNote,
  keepBeside,
  createFolder,
  saveAttachment,
  readAttachment,
  moveNoteOrFolder,
  moveNotesBatch,
  trashPath,
  listTrash,
  restoreTrash,
  getBacklinks,
  getOutgoingLinks,
  resolveLink,
  listRows,
  listTags,
  listTasks,
  searchNotes,
} from '../notes/store.mjs';
import { safePath } from '../notes/safe-names.mjs';
import { splitNote, undoSplitNote } from '../notes/split.mjs';
import {
  agentAccess, readPrivacyDoc,
  getNotesPrivacy,
  setFolderAgentAccess,
  setFoldersAgentAccess,
} from '../notes/privacy.mjs';
import { noteThatWas } from '../history/engine.mjs';
import { openNoteIndex, syncNoteIndex } from '../notes/index-db.mjs';
import { inTurn } from '../turns.mjs';
import { whatArrived } from '../notes/arrival.mjs';

let obsidianModPromise = null;
const loadObsidian = () => (obsidianModPromise ||= import('../notes/obsidian.mjs'));
let askedModPromise = null;
const loadAsked = () => (askedModPromise ||= import('../team/asked.mjs'));
let projectRulesModPromise = null;
const loadProjectRules = () => (projectRulesModPromise ||= import('../agents/project-rules.mjs'));
async function followRules(archiveDir, ...args) {
  try {
    await fs.access(path.join(archiveDir, 'memory', 'project-rules.json'));
  } catch {
    return;
  }
  const mod = await loadProjectRules();
  await mod.followRules(archiveDir, ...args);
}
let mentionsModPromise = null;
const loadMentions = () => (mentionsModPromise ||= import('../notes/mentions.mjs'));
import {
  listTemplates,
  getTemplate,
  createTemplate,
  saveTemplate,
  trashTemplate,
  renderSavedTemplate,
  listTrashedTemplates,
  restoreTemplate,
} from '../notes/templates.mjs';
import { getCast } from '../notes/cast.mjs';
import { getDaysLeading } from '../notes/in-days.mjs';
import { resolveBookLink } from '../notes/book-links.mjs';
import { getQuotedPassages, getQuotingNotes } from '../notes/quoted.mjs';
import { MAX_UPLOAD_BYTES } from '../http.mjs';

function parseBoolParam(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes') return true;
  if (s === '0' || s === 'false' || s === 'no') return false;
  return fallback;
}

/** No note has this name. When one had it that has another since, the answer says so: `{ error, now }`. Else `err` is thrown on. */
async function notHere(archiveDir, relPath, err, res, sendJson) {
  if (err?.statusCode !== 404) throw err;
  // The index still has it: another program renamed it a moment ago, and nobody has looked since.
  if ((await openNoteIndex(archiveDir)).prepare('SELECT 1 FROM files WHERE path = ?').get(relPath)) await syncNoteIndex(archiveDir);
  const now = await noteThatWas(archiveDir, relPath);
  if (!now) throw err;
  sendJson(res, 404, { error: err.message, now });
}

/** A card of a canvas names a note as it is called in the vault it came from: What is time?.md is What is time.md here. One that is called so here is that one. */
async function asKept(relPath, read) {
  const kept = /^[A-Za-z]:[\\/]/.test(relPath) ? relPath : safePath(relPath.replace(/\\/g, '/'));
  try {
    return await read(relPath);
  } catch (err) {
    if (kept === relPath || ![400, 404].includes(err.statusCode)) throw err; // 400: no file of this computer can have that name
    return read(kept);
  }
}

export const routes = [
  // List Obsidian-style daily notes in memory/notes/ (read-only) for the Daybook
  {
    method: 'GET',
    path: '/api/notes/daily',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await listDailyNotes(archiveDir, { sync });
      sendJson(res, 200, result);
    },
  },

  // One-level folder tree + trail + counts
  {
    method: 'GET',
    path: '/api/notes/tree',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const folder = query.get('folder') || '';
      const includeAttachments = parseBoolParam(query.get('includeAttachments'), true);
      const sync = parseBoolParam(query.get('sync'), false);
      const forAgents = parseBoolParam(query.get('forAgents'), false);
      const allFolders = parseBoolParam(query.get('allFolders'), false);
      const result = await getNotesTree(archiveDir, { folder, includeAttachments, sync, forAgents, partial: true, allFolders });
      sendJson(res, 200, result);
    },
  },

  {
    method: 'GET',
    path: '/api/notes/catalogue',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const sort = query.get('sort') === 'updated' ? 'updated' : 'name';
      const recent = query.get('recent') ? Number(query.get('recent')) : 4;
      const perFolder = query.get('perFolder') ? Number(query.get('perFolder')) : 7;
      const looseLimit = query.get('looseLimit') ? Number(query.get('looseLimit')) : 21;
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await getNotesCatalogue(archiveDir, { recent, perFolder, looseLimit, sort, sync });
      sendJson(res, 200, result);
    },
  },

  {
    method: 'GET',
    path: '/api/notes/names',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, await listNoteNames(archiveDir));
    },
  },

  // Filtered list + live `q=` search (titles first, then body words with match offsets)
  {
    method: 'GET',
    path: '/api/notes/list',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const folder = query.get('folder') || '';
      const recursive = parseBoolParam(query.get('recursive'), true);
      const tag = query.get('tag') || null;
      const kind = query.get('kind') || null;
      const q = query.get('q') || null;
      const sort = query.get('sort') || 'name';
      const limit = query.get('limit') ? Number(query.get('limit')) : 500;
      const offset = query.get('offset') ? Number(query.get('offset')) : 0;
      const sync = parseBoolParam(query.get('sync'), false);
      const among = query.getAll('path'); // these notes and no others, in this order
      const namesOnly = parseBoolParam(query.get('names'), false);
      const list = () => listNotes(archiveDir, { folder, recursive, tag, kind, q, sort, limit, offset, sync, among, finder: query.get('finder'), near: parseBoolParam(query.get('near'), false), namesOnly, partial: true });
      const result = await (q ? inTurn(res, list, 'notes') : list());
      if (result) sendJson(res, 200, result);
    },
  },

  // Read single note (instant verbatim read + backlinks + outgoing links + privacy)
  {
    method: 'GET',
    path: '/api/notes/file',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      try {
        sendJson(res, 200, { note: await asKept(relPath, (p) => getNote(archiveDir, p, { partial: true })) });
      } catch (err) {
        await notHere(archiveDir, relPath, err, res, sendJson);
      }
    },
  },

  {
    method: 'GET',
    path: '/api/notes/filing',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const project = await projectAt(archiveDir, query.get('folder') || '', query.get('project'));
      const access = project && agentAccess(await readPrivacyDoc(archiveDir)), source = query.get('path');
      const visible = project && access(query.get('folder') || project.root, { isFolder: true }).allowed && (!source || access(source).allowed);
      const result = visible && (query.has('choices') ? await evaluate(archiveDir, project, { choices: true, source }) : {});
      sendJson(res, 200, result ? { root: project.root, ...result } : {});
    },
  },
  {
    method: 'GET',
    path: '/api/notes/put-away',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      sendJson(res, 200, await preview(archiveDir, query.get('folder'), query.has('summary')));
    },
  },
  {
    method: 'POST',
    path: '/api/notes/put-away',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const moves = await putAway(archiveDir, await readJsonBody(req, 16 * 1024 * 1024));
      const filing = new Map(moves.map(m => [m.from, m.to]));
      await followRules(archiveDir, filing).catch(() => {});
      await loadAsked().then(({ renamedInAsked }) => renamedInAsked(archiveDir, filing)).catch(() => {});
      const told = await refsFollow(archiveDir, { filing }).catch(() => []);
      if (told.length) await notifyArchiveChanged(archiveDir, told).catch(() => {});
      sendJson(res, 200, { count: moves.length });
    },
  },
  // A title may reach disk before the first words in a new note.
  {
    method: 'POST',
    path: '/api/notes/filing',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const { path: file, template, cast, chosen } = await readJsonBody(req);
      const note = await getNote(archiveDir, file);
      const project = note.allowAgents && await projectAt(archiveDir, note.path);
      if (!project || (!chosen && path.posix.dirname(note.path) !== project.root)) return sendJson(res, 200, { outside: true });
      const learned = chosen && await learnFolder(archiveDir, note.path, note.path, { template, cast });
      const folder = !chosen && note.allowAgents && note.kind === 'markdown' && await destination(archiveDir, {
        folder: path.posix.dirname(note.path), title: path.posix.basename(note.path, '.md'), content: note.content, template, cast,
      });
      sendJson(res, 200, { folder: folder || null, rev: note.rev, learned });
    },
  },
  // Create note (or untitled note when called with only `{ folder }`)
  {
    method: 'POST',
    path: '/api/notes/file',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const { keepHeld: _ignored, ...body } = (await readJsonBody(req)) || {};
      try {
        const note = await makeNote(archiveDir, body);
        sendJson(res, 201, { note });
      } catch (err) {
        if (err && err.statusCode === 409 && err.conflict) {
          sendJson(res, 409, {
            error: err.message || 'This note changed on disk since you opened it.',
            conflict: true,
            currentRev: err.currentRev ?? null,
            currentContent: err.currentContent ?? null,
            diskMtimeMs: err.diskMtimeMs ?? null,
          });
          return;
        }
        throw err;
      }
    },
  },

  // Save note verbatim atomically
  {
    method: 'PUT',
    path: '/api/notes/file',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        throw httpError(400, 'Note path is required.');
      }
      const expectedRev =
        body.expectedRev !== undefined
          ? body.expectedRev
          : body.baseRevision !== undefined
            ? body.baseRevision
            : body.rev !== undefined
              ? body.rev
              : null;
      const saveTo = async (targetPath, rev = expectedRev, mtime = body.expectedMtimeMs ?? null) => {
        const note = await saveNote(archiveDir, targetPath, body.content, {
          expectedRev: rev,
          expectedMtimeMs: mtime,
          priorContent: typeof body.priorContent === 'string' ? body.priorContent : null,
          saveKey: typeof body.saveKey === 'string' ? body.saveKey : null,
          allowEncodingConversion: Boolean(body.allowEncodingConversion),
          startClosed: Boolean(body.startClosed),
        });
        await followRules(archiveDir, note.path, null, rev, note.rev).catch(() => {});
        if (typeof body.moveTo === 'string' && body.moveTo.trim() && body.moveTo.trim() !== note.path) {
          const linkRevisions = new Map();
          const moved = await moveNoteOrFolder(archiveDir, note.path, body.moveTo.trim(), {
            updateLinks: body.updateLinks !== false,
            linkRevisions,
            unique: Boolean(body.moveUnique),
          }).catch(() => null);
          const dest = moved?.moved?.to || moved?.to;
          if (dest) {
            await loadAsked().then(({ renamedInAsked }) => renamedInAsked(archiveDir, note.path, dest, linkRevisions)).catch(() => {});
            const after = await getNote(archiveDir, dest).catch(() => null);
            if (after) return after;
          }
        }
        return note;
      };
      try {
        const note = await saveTo(body.path);
        if (body.clientKey) rememberClientKey(archiveDir, 'note', body.clientKey, { path: note.path, rev: note.rev });
        sendJson(res, 200, { note });
      } catch (err) {
        if (err?.statusCode === 404 && body.clientKey) {
          const cur = lookupClientKey(archiveDir, 'note', body.clientKey);
          if (cur?.path && cur.path !== body.path) {
            try {
              const revToCheck = expectedRev !== null && expectedRev !== undefined
                ? expectedRev
                : (cur.rev || null);
              const note = await saveTo(cur.path, revToCheck, body.expectedMtimeMs ?? null);
              rememberClientKey(archiveDir, 'note', body.clientKey, { path: note.path, rev: note.rev });
              sendJson(res, 200, { note });
              return;
            } catch (retryErr) {
              err = retryErr;
            }
          }
        }
        if (body.beside === true && (err?.conflict || [404, 422].includes(err?.statusCode)) && typeof body.content === 'string' && body.content.trim()) {
          sendJson(res, 200, { note: await keepBeside(archiveDir, body.path, body.content, { closed: body.closed === true || body.startClosed === true }), beside: true });
          return;
        }
        if (err && err.statusCode === 409 && err.conflict) {
          sendJson(res, 409, {
            error: err.message || 'This note changed on disk since you opened it.',
            conflict: true,
            currentRev: err.currentRev ?? null,
            currentContent: err.currentContent ?? null,
            diskMtimeMs: err.diskMtimeMs ?? null,
          });
          return;
        }
        await notHere(archiveDir, body.path, err, res, sendJson);
      }
    },
  },

  // Your words in a note that changed somewhere else, as a note of its own next to it
  {
    method: 'POST',
    path: '/api/notes/beside',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.path !== 'string' || typeof body.content !== 'string') throw httpError(400, 'Both "path" and "content" are required.');
      sendJson(res, 201, { note: await keepBeside(archiveDir, body.path, body.content, { closed: body.closed === true }) });
    },
  },

  // DELETE /api/notes/file?path=... moves to archive trash (never permanently deletes)
  {
    method: 'DELETE',
    path: '/api/notes/file',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      const expectedRev = query.get('expectedRev'), expectedMtimeMs = query.get('expectedMtimeMs');
      const guard = expectedRev || expectedMtimeMs
        ? { expectedRev: expectedRev || null, expectedMtimeMs: expectedMtimeMs || null, onlyEmpty: true }
        : undefined;
      const result = await trashPath(archiveDir, relPath, guard);
      sendJson(res, 200, result);
    },
  },

  // Create folder
  {
    method: 'POST',
    path: '/api/notes/folder',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        throw httpError(400, 'Folder path is required.');
      }
      const result = await createFolder(archiveDir, body.path);
      sendJson(res, 201, result);
    },
  },

  // Rename / move note, folder, or attachment with surgical link updates
  {
    method: 'POST',
    path: '/api/notes/move',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.from !== 'string' || typeof body.to !== 'string') {
        throw httpError(400, 'Both "from" and "to" paths are required.');
      }
      const updateLinks = body.updateLinks !== false;
      const undoId = typeof body.undoId === 'string' && body.undoId ? body.undoId : null;
      const linkRevisions = new Map();
      const fromId = typeof body.fromId === 'string' && body.fromId ? body.fromId : null;
      const result = await moveNoteOrFolder(archiveDir, body.from, body.to, { updateLinks, linkRevisions, undoId, clientKey: body.clientKey, fromId, unique: Boolean(body.unique) });
      if (body.filing && !result.moved.isDir) await learnFolder(archiveDir, result.moved.from, result.moved.to, body.filing).catch(() => {});
      // Discoveries and conversations about it go along, and the work asked of agents on it. The note is in its new place by now, whatever comes of that.
      await followRules(archiveDir, result.moved.from, result.moved.to, null, null, linkRevisions).catch(() => {});
      await loadAsked().then(({ renamedInAsked }) => renamedInAsked(archiveDir, result.moved.from, result.moved.to, linkRevisions)).catch(() => {});
      const followed = await refsFollow(archiveDir, result.moved).catch(() => []);
      const told = [
        ...followed,
        ...(result.atlasFollowed && !followed.includes('state.json') ? ['state.json'] : []),
        ...(result.updatedBeyond || []).map((f) => f.path),
      ];
      if (told.length) await notifyArchiveChanged(archiveDir, told).catch(() => {});
      sendJson(res, 200, { ...result, ...(followed.length ? { followed: followed.length } : {}) });
    },
  },

  // Split a heading section or chosen passage into a new note beside it (with one-step undo)
  {
    method: 'POST',
    path: '/api/notes/split',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        throw httpError(400, 'Note path is required.');
      }
      const result = await splitNote(archiveDir, body);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/notes/split/undo',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.splitId !== 'string' || !body.splitId.trim()) {
        throw httpError(400, 'Split id is required.');
      }
      const result = await undoSplitNote(archiveDir, body.splitId);
      sendJson(res, 200, result);
    },
  },

  // Batch move / Step back for multiple notes or folders in one request
  {
    method: 'POST',
    path: '/api/notes/move-batch',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (!Array.isArray(body.items) || !body.items.length) {
        throw httpError(400, 'An "items" array of { from, to } moves is required.');
      }
      const updateLinks = body.updateLinks !== false;
      const batch = await moveNotesBatch(archiveDir, body.items, { updateLinks });
      const { renamedInAsked } = await loadAsked();
      const told = new Set();
      let totalFollowed = 0;
      const moved = [];
      for (const item of batch.moved) {
        const { linkRevisions, ...clean } = item;
        await followRules(archiveDir, clean.moved.from, clean.moved.to, null, null, linkRevisions).catch(() => {});
        await renamedInAsked(archiveDir, clean.moved.from, clean.moved.to, linkRevisions).catch(() => {});
        const followed = await refsFollow(archiveDir, clean.moved).catch(() => []);
        totalFollowed += followed.length;
        for (const p of followed) told.add(p);
        if (clean.atlasFollowed) told.add('state.json');
        for (const f of clean.updatedBeyond || []) told.add(f.path);
        moved.push({ ...clean, ...(followed.length ? { followed: followed.length } : {}) });
      }
      if (told.size) await notifyArchiveChanged(archiveDir, [...told]).catch(() => {});
      sendJson(res, 200, {
        moved,
        failed: batch.failed,
        ...(totalFollowed ? { followed: totalFollowed } : {}),
      });
    },
  },

  // Trash & restore
  {
    method: 'POST',
    path: '/api/notes/trash',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.path !== 'string' || !body.path.trim()) {
        throw httpError(400, 'Path to trash is required.');
      }
      const result = await trashPath(archiveDir, body.path);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/trash',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await listTrash(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/notes/trash/restore',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.id !== 'string' || !body.id.trim()) {
        throw httpError(400, 'Trash id is required.');
      }
      const result = await restoreTrash(archiveDir, body.id, {
        targetPath: typeof body.targetPath === 'string' && body.targetPath.trim() ? body.targetPath : null,
      });
      sendJson(res, 200, result);
    },
  },

  // Backlinks, outgoing links, link resolution, tags, tasks, search
  {
    method: 'GET',
    path: '/api/notes/backlinks',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await getBacklinks(archiveDir, relPath, { sync });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/mentions',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      const { getMentions } = await loadMentions();
      sendJson(res, 200, await getMentions(archiveDir, relPath));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/days',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      sendJson(res, 200, await getDaysLeading(archiveDir, relPath));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/passages',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      sendJson(res, 200, await getQuotedPassages(archiveDir, relPath));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/cast',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const folder = query.get('folder');
      if (!folder) throw httpError(400, 'Query parameter "folder" is required.');
      sendJson(res, 200, await getCast(archiveDir, folder, { all: parseBoolParam(query.get('all'), false) }));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/quoting',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const textId = query.get('textId');
      if (!textId) throw httpError(400, 'Query parameter "textId" is required.');
      sendJson(res, 200, await getQuotingNotes(archiveDir, textId));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/links',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await getOutgoingLinks(archiveDir, relPath, { sync });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/resolve',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const target = query.get('target');
      if (target === null) throw httpError(400, 'Query parameter "target" is required.');
      const from = query.get('from') || '';
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await resolveLink(archiveDir, target, from, { sync });
      const meant = /^\.\.?\//.test(target) ? path.posix.join(path.posix.dirname(from), target) : target; // from where the link stands
      const chapter = result.resolvedPath || result.status === 'ambiguous' ? null : await loadObsidian().then(({ movedChapter }) => movedChapter(archiveDir, meant)).catch(() => null);
      if (chapter) return sendJson(res, 200, { ...result, chapter });
      if (!result.resolvedPath && result.status !== 'ambiguous') {
        const bookHit = await resolveBookLink(archiveDir, target).catch(() => null);
        if (bookHit) return sendJson(res, 200, { ...result, ...bookHit });
      }
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/rows',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      sendJson(res, 200, await listRows(archiveDir, { made: parseBoolParam(query.get('made'), false), said: parseBoolParam(query.get('said'), false) }));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/tags',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await listTags(archiveDir, { sync });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/tasks',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const status = query.get('status') || 'all';
      const folder = query.get('folder') || '';
      const tag = query.get('tag') || null;
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await listTasks(archiveDir, { status, folder, tag, sync });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/search',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const q = query.get('q') || '';
      const folder = query.get('folder') || null;
      const tag = query.get('tag') || null;
      const limit = query.get('limit') ? Number(query.get('limit')) : 50;
      const sync = parseBoolParam(query.get('sync'), false);
      const result = await searchNotes(archiveDir, q, { folder, tag, limit, sync });
      sendJson(res, 200, result);
    },
  },

  // Raw attachment download / safe inline serving & binary upload
  {
    method: 'GET',
    path: '/api/notes/raw',
    async handler(_req, res, { archiveDir, query, httpError }) {
      const relPath = query.get('path');
      if (!relPath) throw httpError(400, 'Query parameter "path" is required.');
      const file = await asKept(relPath, (p) => readAttachment(archiveDir, p));
      const headers = {
        'Content-Type': file.mimeType,
        'Content-Length': String(file.data.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      };
      if (file.sandbox) {
        headers['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
      }
      res.writeHead(200, headers);
      res.end(file.data);
    },
  },
  {
    method: 'POST',
    path: '/api/notes/attachment',
    async handler(req, res, { archiveDir, query, readRawBody, httpError, sendJson }) {
      const relPath = query.get('path') || String(req.headers['x-path'] || '').trim();
      if (!relPath) throw httpError(400, 'Attachment "path" query parameter is required.');
      const overwrite = parseBoolParam(query.get('overwrite'), false);
      const keepClosed = parseBoolParam(query.get('keepClosed'), false);
      const buf = await readRawBody(req, MAX_UPLOAD_BYTES);
      const note = await saveAttachment(archiveDir, relPath, buf, { overwrite, keepClosed });
      sendJson(res, 201, { note });
    },
  },

  // Folder-level agent access policy (synced with privacy/exclusions.json)
  {
    method: 'GET',
    path: '/api/notes/privacy',
    async handler(_req, res, { archiveDir, sendJson }) {
      const result = await getNotesPrivacy(archiveDir);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'PUT',
    path: '/api/notes/privacy',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (Array.isArray(body.folders)) {
        for (const item of body.folders) {
          if (
            !item ||
            typeof item !== 'object' ||
            Array.isArray(item) ||
            typeof item.folder !== 'string' ||
            typeof item.allowAgents !== 'boolean'
          ) {
            throw httpError(400, 'Each entry in "folders" must be { folder: string, allowAgents: boolean }.');
          }
        }
        const result = await setFoldersAgentAccess(archiveDir, body.folders);
        sendJson(res, 200, result);
        return;
      }
      if (typeof body.folder !== 'string' || typeof body.allowAgents !== 'boolean') {
        throw httpError(400, 'Provide { folder, allowAgents } or { folders: [...] }.');
      }
      const result = await setFolderAgentAccess(archiveDir, body.folder, body.allowAgents);
      sendJson(res, 200, result);
    },
  },

  // Obsidian vault read-only dry-run, importer (JSON or SSE), and saved import reports
  {
    method: 'POST',
    path: '/api/notes/import/obsidian/dry-run',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      if (typeof body.vaultPath !== 'string' || !body.vaultPath.trim()) {
        throw httpError(400, 'Vault path is required.');
      }
      const { dryRunObsidianVault } = await loadObsidian();
      const result = await dryRunObsidianVault(archiveDir, { vaultPath: body.vaultPath });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'POST',
    path: '/api/notes/import/obsidian/run',
    async handler(req, res, { archiveDir, query, readJsonBody, httpError, sendJson }) {
      const {
        recordObsidianImportFailure,
        registerPendingObsidianImport,
        validateObsidianVaultPath,
        validateFolderChoices,
        releasePendingObsidianImport,
        importObsidianVault,
      } = await loadObsidian();
      const body = await readJsonBody(req);
      if (typeof body.vaultPath !== 'string' || !body.vaultPath.trim()) {
        const err = httpError(400, 'Vault path is required.');
        recordObsidianImportFailure(archiveDir, err, '');
        throw err;
      }
      const folders = body.folders ?? [];
      const runToken = registerPendingObsidianImport(archiveDir);
      try {
        await validateObsidianVaultPath(archiveDir, body.vaultPath);
        validateFolderChoices(folders);
      } catch (err) {
        releasePendingObsidianImport(archiveDir, runToken);
        recordObsidianImportFailure(archiveDir, err, body.vaultPath);
        throw err;
      }

      const accept = String(req.headers.accept || '').toLowerCase();
      const wantsStream = accept.includes('text/event-stream') || parseBoolParam(query.get('stream'), false);

      if (!wantsStream) {
        const report = await importObsidianVault(archiveDir, {
          vaultPath: body.vaultPath,
          folders,
          _runToken: runToken,
        });
        sendJson(res, 200, { report });
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      const sendSse = (eventName, payload) => {
        if (res.writableEnded || res.destroyed) return;
        try {
          res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
        } catch {
          // Client disconnected mid-stream
        }
      };

      try {
        const report = await importObsidianVault(archiveDir, {
          vaultPath: body.vaultPath,
          folders,
          onProgress: (progress) => sendSse('progress', progress),
          _runToken: runToken,
        });
        sendSse('done', { report });
      } catch (err) {
        sendSse('error', { message: err?.message || 'Obsidian import failed.' });
      } finally {
        if (!res.writableEnded) res.end();
      }
    },
  },
  {
    method: 'POST',
    path: '/api/notes/import/obsidian/stop',
    async handler(_req, res, { archiveDir, sendJson }) {
      const { stopObsidianImport } = await loadObsidian();
      const state = stopObsidianImport(archiveDir);
      sendJson(res, 200, state);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/import/obsidian/progress',
    async handler(_req, res, { archiveDir, sendJson }) {
      const { getObsidianImportProgress } = await loadObsidian();
      const progress = getObsidianImportProgress(archiveDir);
      sendJson(res, 200, progress);
    },
  },
  {
    method: 'GET',
    path: '/api/notes/import/obsidian/arrival',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, await whatArrived(archiveDir));
    },
  },
  {
    method: 'GET',
    path: '/api/notes/import/obsidian/reports',
    async handler(_req, res, { archiveDir, sendJson }) {
      const { listObsidianReports } = await loadObsidian();
      const reports = await listObsidianReports(archiveDir);
      sendJson(res, 200, { reports });
    },
  },

  // User-authored templates (`<archive>/templates/` for note, day, book, or chapter)
  {
    method: 'GET',
    path: '/api/templates',
    async handler(_req, res, { archiveDir, query, sendJson }) {
      const kind = query.get('kind') || null;
      const result = await listTemplates(archiveDir, { kind });
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/templates/file',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const id = query.get('id') || query.get('path');
      if (!id) throw httpError(400, 'Query parameter "id" is required.');
      const template = await getTemplate(archiveDir, id);
      sendJson(res, 200, { template });
    },
  },
  {
    method: 'POST',
    path: '/api/templates',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const template = await createTemplate(archiveDir, body);
      sendJson(res, 201, { template });
    },
  },
  {
    method: 'PUT',
    path: '/api/templates/file',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const body = await readJsonBody(req);
      const id = body.id || body.path;
      if (!id) throw httpError(400, 'Template id is required.');
      try {
        sendJson(res, 200, { template: await saveTemplate(archiveDir, id, body) });
      } catch (err) {
        if (!err?.conflict) throw err;
        sendJson(res, 409, { error: err.message, conflict: true, currentRev: err.currentRev, currentContent: err.currentContent });
      }
    },
  },
  {
    method: 'DELETE',
    path: '/api/templates/file',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const id = query.get('id') || query.get('path');
      if (!id) throw httpError(400, 'Query parameter "id" is required.');
      const result = await trashTemplate(archiveDir, id);
      sendJson(res, 200, result);
    },
  },
  {
    method: 'GET',
    path: '/api/templates/trash',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, await listTrashedTemplates(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/templates/restore',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      sendJson(res, 200, { template: await restoreTemplate(archiveDir, body?.id) });
    },
  },
  {
    method: 'POST',
    path: '/api/templates/render',
    async handler(req, res, { archiveDir, readJsonBody, sendJson }) {
      const body = await readJsonBody(req);
      const result = await renderSavedTemplate(archiveDir, body);
      sendJson(res, 200, result);
    },
  },
];
