/* Which books and manuscripts touch a subject: what "pull forward what bears on exile" brings forward. */
import { A } from './archive.js';

const PULL_STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'over',
  'under', 'about', 'what', 'which', 'your', 'my', 'her', 'his', 'its', 'are', 'was', 'not',
  'but', 'all', 'any',
]);
const PULL_LEAD = /^(?:(?:please\s+)?(?:show(?:\s+me)?|pull(?:\s+forward)?|bring(?:\s+forward)?|find|list|gather|highlight|filter(?:\s+to)?)\s+)?(?:(?:all|the|any|my|your)\s+)?(?:(?:what|which)\s+)?(?:(?:books|works|volumes|manuscripts|titles)\s+)?(?:(?:that|which)\s+)?(?:bears?\s+on|touch(?:es|ing)?|deals?\s+with|mentions?|mentioning|relat(?:es?|ing)\s+to|pertain(?:s|ing)?\s+to|about|around|regarding|concerning|on|for|of)\s+/i;
const pullStem = tk => {
  if (tk.length >= 5 && tk.endsWith('ies')) return tk.slice(0, -3) + 'y';
  if (tk.length >= 5 && /(?:ches|shes|xes|zes|sses)$/.test(tk)) return tk.slice(0, -2);
  if (tk.length >= 4 && tk.endsWith('s') && !/(?:ss|us|is)$/.test(tk)) return tk.slice(0, -1);
  return tk;
};
function pullMatchText(hay, topic, tokens) {
  const s = String(hay || '').toLowerCase();
  if (!s) return false;
  if (s.includes(topic)) return true;
  if (!tokens.length) return false;
  return tokens.every(tk => s.includes(tk) || s.includes(pullStem(tk)));
}
export function computeLibraryPull(query) {
  let topic = String(query || '').trim().toLowerCase().replace(/^["'“‘]+|["'”’?.!,;:]+$/g, '').trim();
  const stripped = topic.replace(PULL_LEAD, '').trim();
  if (stripped) topic = stripped;
  if (!topic) return { query: '', ids: [], bookCount: 0, msCount: 0, count: 0, label: '' };
  const rawTokens = topic.split(/[^a-z0-9]+/).filter(Boolean);
  let tokens = rawTokens.filter(t => t.length >= 3 && !PULL_STOP.has(t));
  if (!tokens.length) tokens = rawTokens;

  const motifIds = new Set(
    (A.motifs || [])
      .filter(m => pullMatchText(m.id + ' ' + m.name + ' ' + (m.gloss || ''), topic, tokens))
      .map(m => m.id)
  );
  const annWorkIds = new Set(
    (A.annotations || [])
      .filter(a => a.workId && pullMatchText((a.note || '') + ' ' + (a.quote || ''), topic, tokens))
      .map(a => a.workId)
  );
  const idSet = new Set();
  let bookCount = 0;
  let msCount = 0;
  for (const w of (A.works || [])) {
    const hay = [w.title, w.author, (w.subjects || []).join(' '), w.note, w.kind].join(' ');
    if ((w.motifs || []).some(m => motifIds.has(m)) || annWorkIds.has(w.id) || pullMatchText(hay, topic, tokens)) {
      idSet.add(w.id);
      bookCount++;
    }
  }
  for (const m of (A.manuscripts || [])) {
    const chHay = (m.chapters || []).map(c => (c.title || '') + ' ' + (c.summary || '')).join(' ');
    const hay = [m.title, m.premise, m.synopsis, chHay].join(' ');
    if ((m.motifs || []).some(id => motifIds.has(id)) || pullMatchText(hay, topic, tokens)) {
      idSet.add(m.id);
      msCount++;
    }
  }
  let label = '';
  if (bookCount > 0 && msCount === 0) {
    label = `${bookCount} ${bookCount === 1 ? 'book that touches' : 'books that touch'} ${topic}`;
  } else if (bookCount > 0 && msCount > 0) {
    label = `${bookCount} ${bookCount === 1 ? 'book' : 'books'} and ${msCount} ${msCount === 1 ? 'manuscript' : 'manuscripts'} that touch ${topic}`;
  } else if (bookCount === 0 && msCount > 0) {
    label = `${msCount} ${msCount === 1 ? 'manuscript that touches' : 'manuscripts that touch'} ${topic}`;
  }
  return { query: topic, ids: [...idSet], bookCount, msCount, count: idSet.size, label };
}
