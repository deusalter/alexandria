// A word looked up, offline. See app/CONTRACT.md.
import { sizes, sources } from '../dictionary/english.mjs';
import { languageOf, lookUp, spellings } from '../dictionary/lookup.mjs';
import { listYours } from '../dictionary/yours.mjs';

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
        places: query.get('places') === '0' ? false : query.get('places') === 'all' ? 'all' : true,
      }));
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
