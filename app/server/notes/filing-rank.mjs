// No move on a tie. A word on the note outweighs what other notes happen to mention.
import { parseMarkdown } from './markdown.mjs';
import { agentAccess } from './privacy.mjs';
import { loadStaticVectorModel } from '../vectors.mjs';

const fold = s => s.normalize('NFC').toLowerCase().replace(/[-_]+/g, ' ').trim();
const base = path => path.split('/').at(-1);
const old = /(?:^|[^\p{L}])(?:archives?|archived|old|superseded|obsolete|backups?|trash|reports?|discarded|deprecated|previous versions?|(?:19|20)\d\d(?:[-. ]\d{1,2}){0,2})(?!\p{L})/iu;
const families = ['people person characters character cast', 'places place locations location settings setting', 'plot plots storylines storyline', 'history histories', 'world lore rules', 'letter letters'];
function kind(text) {
  const value = fold(text).replace(/^#/, '').replace(/ (?:sheet|profile|template)$/, '');
  return families.find(s => s.split(' ').includes(value))?.split(' ')[0] || value;
}
const values = v => [v].flat().filter(s => typeof s === 'string' && s.trim() && s.length <= 80);
function clues(props, tags, template, cast) {
  props = Object.fromEntries(Object.entries(props).map(([k, v]) => [k.toLowerCase(), v]));
  return [values(props.type ?? props.kind ?? props.category), values(tags), values(template || props.template), values(cast)].map(list => [...new Set(list.map(kind))].filter(Boolean));
}
const common = new Set('that this with from were they there their what when where would could should about after before into have been more some only each then than another over under will which your just them these those other also very'.split(' '));
const words = text => new Set(fold(text).match(/\p{L}{4,}/gu)?.filter(w => !common.has(w)).slice(0, 64) || []);
function count(table, key, folder) {
  if (!table.has(key)) table.set(key, new Map());
  const inEach = table.get(key);
  inEach.set(folder, (inEach.get(folder) || 0) + 1);
}
function winner(scores, minimum) {
  const [[first, a] = [], [, b = 0] = []] = [...scores].sort((x, y) => y[1] - x[1]);
  return a >= minimum && a >= b * 2 ? first : null;
}

export async function rank(db, { archiveDir, root, rules, filing, note, choices, separate, learnFrom, template, cast }) {
  const allowed = agentAccess(rules), open = f => allowed(f, { isFolder: true }).allowed;
  const folders = db.prepare('SELECT path FROM folders WHERE path >= ? AND path < ? ORDER BY path').all(root + '/', root + '0')
    .map(r => r.path).filter(f => !old.test(f.slice(root.length + 1)) && open(f) && !separate.some(other => f === other || f.startsWith(other + '/')));
  if (choices) return { folders };
  if (learnFrom) {
    if (!allowed(learnFrom).allowed) return null;
    const row = db.prepare('SELECT frontmatter_json,tags_json FROM files WHERE path=?').get(learnFrom);
    if (!row) return null;
    return { learn: clues(JSON.parse(row.frontmatter_json), JSON.parse(row.tags_json), template, cast).find(list => list.length === 1)?.[0] };
  }
  const parses = parseMarkdown(note.content, { fallbackTitle: note.title });
  const hints = clues(parses.frontMatter.data, parses.tags, note.template, note.cast);
  const pool = new Set(folders), labelled = new Map(), terms = new Map(), samples = new Map();
  const query = words(note.title + ' ' + parses.opening);
  const links = new Set(parses.links.map(l => fold(l.target)));
  const read = db.prepare('SELECT title,opening,frontmatter_json,tags_json FROM files WHERE path=?');
  const outgoing = db.prepare('SELECT target_path_raw AS target FROM links WHERE source_path=? LIMIT 32');
  for (const { path, folder } of db.prepare("SELECT path,folder FROM files WHERE kind='markdown' AND path >= ? AND path < ?").iterate(root + '/', root + '0')) {
    if (!pool.has(folder) || !allowed(path).allowed) continue;
    const r = read.get(path);
    for (const key of new Set(clues(JSON.parse(r.frontmatter_json), JSON.parse(r.tags_json)).flat())) count(labelled, key, folder);
    for (const word of words(r.title + ' ' + r.opening)) if (query.has(word)) count(terms, word, folder);
    if (links.size) for (const link of outgoing.all(path)) if (links.has(fold(link.target))) count(terms, '[[' + fold(link.target), folder);
    if ((samples.get(folder)?.length || 0) < 1500) samples.set(folder, (samples.get(folder) || '') + ' ' + r.title + ' ' + r.opening);
  }
  for (const list of hints) {
    const matches = new Set();
    for (const key of list) {
      const taught = Object.hasOwn(filing, key) && filing[key];
      if (taught === root || pool.has(taught)) { matches.add(taught); continue; }
      const exact = folders.filter(f => kind(base(f)) === key);
      const byLabel = winner(labelled.get(key) || [], 2);
      if (byLabel) matches.add(byLabel);
      else for (const f of exact) matches.add(f);
    }
    if (matches.size) return { folder: matches.size === 1 ? [...matches][0] : root };
  }
  // Require independent evidence exclusive to one folder. A vector can reinforce it, never choose alone.
  const scores = new Map();
  for (const [word, hits] of terms) {
    if (hits.size !== 1) continue;
    const [[f, n]] = hits;
    if (n >= 2 || word.startsWith('[[')) scores.set(f, (scores.get(f) || 0) + (word.startsWith('[[') ? 2 : 1));
  }
  if ([...scores.values()].some(n => n >= 2)) {
    const model = await loadStaticVectorModel({ archiveDir }).catch(() => null);
    if (model) for (const [f, n] of scores) if (n >= 2 && model.compare(note.title + ' ' + parses.opening, samples.get(f)) > .65) scores.set(f, n + 1);
  }
  return { folder: winner(scores, 3) || root };
}
