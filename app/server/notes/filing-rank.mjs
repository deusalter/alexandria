// No move on a tie. A word on the note outweighs what other notes happen to mention.
import { parseMarkdown } from './markdown.mjs';
import { agentAccess } from './privacy.mjs';

const fold = s => s.normalize('NFC').toLowerCase().replace(/[-_]+/g, ' ').trim();
const base = path => path.split('/').at(-1);
export const old = /(?:^|[^\p{L}])(?:archives?|archived|old|superseded|obsolete|backups?|trash|reports?|discarded|deprecated|previous versions?|(?:19|20)\d\d(?:[-. ]\d{1,2}){0,2})(?!\p{L})/iu;
const families = ['people person characters character cast', 'places place locations location settings setting', 'plot plots storylines storyline', 'history histories', 'world lore rules', 'letter letters'];
function kind(text) {
  const value = fold(text).replace(/^#/, '').replace(/ (?:sheet|profile|template)$/, '');
  return families.find(s => s.split(' ').includes(value))?.split(' ')[0] || value;
}
const values = v => [v].flat().filter(s => typeof s === 'string' && s.trim() && s.length <= 80);
const fields = props => Object.fromEntries(Object.entries(props).map(([k, v]) => [k.toLowerCase(), v]));
const kinds = props => [props.type, props.kind, props.category].map(values).find(list => list.length);
function clues(props, tags, template, cast) {
  props = fields(props);
  return [kinds(props) || [], values(tags), values(template || props.template), values(cast)].map(list => [...new Set(list.map(kind))].filter(Boolean));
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

export async function rank(db, { archiveDir, root, rules, filing, note, choices, loose, separate, learnFrom, template, cast }) {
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
  const pool = new Set(folders), labelled = new Map(), terms = new Map(), samples = new Map();
  const read = db.prepare('SELECT title,opening,frontmatter_json,tags_json,mtime_ms,size FROM files WHERE path=?');
  const outgoing = db.prepare('SELECT target_path_raw AS target FROM links WHERE source_path=? LIMIT 32');
  const wanted = new Set(), pending = [];
  function add(title, opening, hints, links, info) {
    const query = words(title + ' ' + opening);
    for (const link of links) query.add('[[' + fold(link.target));
    for (const word of query) wanted.add(word);
    pending.push({ title, opening, hints, query, ...info });
  }
  if (loose) {
    for (const { path } of db.prepare("SELECT path FROM files WHERE folder=? AND kind='markdown' ORDER BY name_lower").iterate(root)) {
      if (!allowed(path).allowed) continue;
      const r = read.get(path), props = JSON.parse(r.frontmatter_json), tags = JSON.parse(r.tags_json);
      const names = kinds(fields(props)) || values(tags);
      add(r.title || base(path), r.opening, clues(props, tags), outgoing.all(path), {
        path, rev: r.mtime_ms + '/' + r.size, group: names.length === 1 ? names[0] : null,
      });
    }
  } else {
    const parsed = parseMarkdown(note.content, { fallbackTitle: note.title });
    add(note.title, parsed.opening, clues(parsed.frontMatter.data, parsed.tags, note.template, note.cast), parsed.links);
  }
  for (const { path, folder } of db.prepare("SELECT path,folder FROM files WHERE kind='markdown' AND path >= ? AND path < ?").iterate(root + '/', root + '0')) {
    if (!pool.has(folder) || !allowed(path).allowed) continue;
    const r = read.get(path);
    for (const key of new Set(clues(JSON.parse(r.frontmatter_json), JSON.parse(r.tags_json)).flat())) count(labelled, key, folder);
    for (const word of words(r.title + ' ' + r.opening)) if (wanted.has(word)) count(terms, word, folder);
    for (const link of outgoing.all(path)) if (wanted.has('[[' + fold(link.target))) count(terms, '[[' + fold(link.target), folder);
    if ((samples.get(folder)?.length || 0) < 1500) samples.set(folder, (samples.get(folder) || '') + ' ' + r.title + ' ' + r.opening);
  }
  let model;
  async function choose({ title, opening, hints, query }) {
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
      if (matches.size) return matches.size === 1 ? [...matches][0] : root;
    }
    // Require independent evidence exclusive to one folder. A vector can reinforce it, never choose alone.
    const scores = new Map();
    for (const word of query) {
      const hits = terms.get(word);
      if (hits?.size !== 1) continue;
      const [[f, n]] = hits;
      if (n >= 2 || word.startsWith('[[')) scores.set(f, (scores.get(f) || 0) + (word.startsWith('[[') ? 2 : 1));
    }
    if ([...scores.values()].some(n => n >= 2)) {
      if (model === undefined) {
        const { loadStaticVectorModel } = await import('../vectors.mjs');
        model = await loadStaticVectorModel({ archiveDir }).catch(() => null);
      }
      if (model) for (const [f, n] of scores) if (n >= 2 && model.compare(title + ' ' + opening, samples.get(f)) > .65) scores.set(f, n + 1);
    }
    return winner(scores, 3) || '';
  }
  if (!loose) return { folder: (await choose(pending[0])) || root };
  const notes = [], together = new Map(), proposed = [];
  const exists = db.prepare('SELECT 1 FROM files WHERE path=? UNION SELECT 1 FROM folders WHERE path=?');
  for (const n of pending) {
    const target = await choose(n), dest = target + '/' + base(n.path);
    const folder = target && target !== root && allowed(dest).allowed && !exists.get(dest, dest) ? target : '';
    const row = { path: n.path, title: n.title, rev: n.rev, folder };
    notes.push(row);
    if (target || !n.group || old.test(n.group) || !/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,59}$/u.test(n.group)) continue;
    const name = n.group[0].toUpperCase() + n.group.slice(1), f = root + '/' + name;
    if (!open(f) || exists.get(f, f) || !allowed(f + '/' + base(n.path)).allowed) continue;
    if (!together.has(f)) together.set(f, []);
    together.get(f).push(row);
  }
  for (const [f, rows] of together) if (rows.length >= 5) {
    proposed.push(f);
    for (const row of rows) row.folder = f;
  }
  return { root, folders, notes, proposed };
}
