// A word looked up, offline. See app/CONTRACT.md.
import fs from 'node:fs/promises';
import { sizes, sources } from '../dictionary/english.mjs';
import { languageOf, lookUp, spellings } from '../dictionary/lookup.mjs';
import { system } from '../dictionary/open-folder.mjs';
import { listYours } from '../dictionary/yours.mjs';
import { safeResolve } from '../fs-atomic.mjs';

const LONGEST = 80;

export const routes = [
  {
    method: 'GET',
    path: '/api/dictionary/lookup',
    async handler(_req, res, { archiveDir, query, httpError, sendJson }) {
      const word = query.get('word') || '';
      if (!spellings(word).length) throw httpError(400, 'Which word?');
      if (word.length > LONGEST) throw httpError(400, 'That is more than a word or a short phrase.');
      sendJson(res, 200, await lookUp(archiveDir, {
        word,
        lang: query.get('lang'),
        workId: query.get('workId'),
        textId: query.get('textId'),
        blockId: query.get('blockId'),
        manuscript: query.get('manuscript'),
        outside: query.get('outside'),
        upTo: query.get('upTo'),
        upToBlock: query.get('upToBlock'),
        before: (query.get('before') || '').slice(-240),
        after: (query.get('after') || '').slice(0, 240),
        year: query.get('year'),
        author: query.get('author'),
        authorYear: query.get('authorYear'),
        places: query.get('places') === '0' ? false : query.get('places') === 'all' ? 'all' : true,
      }));
    },
  },
  {
    // The place for your own dictionaries of a language: made if it is not there, and shown to you.
    method: 'POST',
    path: '/api/dictionary/folder',
    async handler(req, res, { archiveDir, readJsonBody, httpError, sendJson }) {
      const code = languageOf((await readJsonBody(req))?.language)?.code;
      if (!/^[a-z]{2,3}$/.test(code || '')) throw httpError(400, 'Which language?');
      const folder = `dictionaries/${code}`;
      const dir = safeResolve(archiveDir, folder);
      await fs.mkdir(dir, { recursive: true });
      sendJson(res, 200, { folder, path: dir, opened: await system.open(dir) });
    },
  },
  {
    method: 'GET',
    path: '/api/dictionary/list',
    async handler(_req, res, { archiveDir, sendJson }) {
      const { wordnet, webster } = sources();
      const yours = await listYours(archiveDir, languageOf);
      sendJson(res, 200, {
        dictionaries: [
          { ...wordnet, language: 'en', builtIn: true, words: sizes().wordnet },
          { ...webster, language: 'en', builtIn: true, words: sizes().webster },
          ...yours.dictionaries,
        ],
        skipped: yours.skipped,
      });
    },
  },
];
