// A chapter and just the notes that bear on it. The model may point to a pair,
// but never supplies a line of prose for the page or chooses a file to change.
import { objectsIn } from '../manuscripts/suggestions.mjs';
import { formatChapterId } from '../manuscripts/paths.mjs';
import { anchor } from '../../ui/desk/passage.js';
import { locateLoose } from './hand.mjs';
import { folderTier, isOldPaper } from './novel.mjs';
import { forAgents, standsOpen } from './since.mjs';

function replies(raw) {
  const rows = [];
  objectsIn(row => rows.push(row))(raw);
  return rows;
}

const stem = s => s.split('/').at(-1).replace(/\.md$/i, '');
const fold = s => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const useful = s => new Set(fold(s).split(' ').filter(w => w.length > 3));
const conflicts = 'Compare the chapter with the notes. Report only definite contradictions in facts, places, characters, chronology or the rules of this world. A belief, a lie, a change over time or a difference of opinion is not a contradiction.';
const format = 'One JSON object per line. Copy each quotation character for character, including punctuation. No commentary or edits. {"sentence":"a sentence from the chapter","note":1,"words":"the exact words in that numbered note"} Finish with {"end":true}.';

// A common first name can be all the chapter gives of a character's full name.
function rank(chapter, notes) {
  const names = ' ' + fold(chapter) + ' ', words = useful(chapter), links = new Set();
  for (const n of notes) {
    n.named = 0;
    for (const label of [stem(n.path), n.title, ...n.also]) {
      const title = fold(label), first = title.split(' ')[0];
      if (title && names.includes(' ' + title + ' ')) { n.named = 2; break; }
      if (first.length >= 3 && !['the', 'and', 'for'].includes(first) && names.includes(' ' + first + ' ')) n.named = 1;
    }
    if (n.named) for (const m of n.text.matchAll(/\[\[([^\]#|]+)|\]\(([^)#]+)/g)) {
      let target = m[1] || m[2];
      try { target = decodeURIComponent(target); } catch { continue; }
      links.add(fold(stem(target)));
    }
    n.overlap = [...useful(n.text.slice(0, 8000))].filter(w => words.has(w)).length;
  }
  const score = n => n.named ? 4 + n.named : links.has(fold(stem(n.path))) ? 3 : /\b(?:places|world|characters|people|timeline|rules)\b/i.test(n.path) ? 2 : 1;
  return notes.sort((a, b) => score(b) - score(a) || (a.tier ?? 1) - (b.tier ?? 1) || b.overlap - a.overlap || a.path.localeCompare(b.path));
}

function exact(item, words, originals) {
  if (typeof words !== 'string' || words.trim().length < 3 || words.length > 1600) return null;
  const text = originals.get(item.ref);
  if (typeof text !== 'string') return null;
  let from = -1, to = -1;
  if (item.text.includes(words)) {
    const at = text.indexOf(words);
    if (at >= 0 && text.indexOf(words, at + 1) < 0) { from = at; to = at + words.length; }
  }
  if (from < 0) {
    const needle = words.trim();
    if (locateLoose(item.text, needle).problem === 'lost') return null;
    const hit = locateLoose(text, needle);
    if (hit.problem) return null;
    from = hit.from; to = hit.to;
  }
  const side = { ref: item.ref, ...anchor(text, from, to, false) };
  return standsOpen(text, side) === from ? side : null;
}

const overlaps = (s, t) => s && t && s.ref === t.ref &&
  (s.words.includes(t.words) || t.words.includes(s.words) || (s.at < t.at + t.words.length && t.at < s.at + s.words.length));

export async function checkChapter({ r, ms, reach, was, pairs, fence, call, save }) {
  const c = reach.chapters.find(x => x.n === r.about.n && x.open);
  const text = forAgents(was.get(c.ref) || '');
  const openNotes = reach.notes.filter(n => n.open && was.has('note:' + n.path));
  const liveNotes = openNotes.filter(n => !isOldPaper(n.path, reach.folders));
  const pool = liveNotes.length ? liveNotes : openNotes;
  const notes = rank(text, pool
    .map(n => ({ path: n.path, ref: 'note:' + n.path, kind: 'note', title: n.title, also: n.also, tier: folderTier(n.path, reach.folders), text: forAgents(was.get('note:' + n.path)) }))
    .filter(n => n.text.trim()));
  const firstLook = r.noteCount == null;
  if (!text.trim() || (firstLook && !notes.length)) throw new Error('There is no open chapter and note to compare.');
  // Offsets in earlier decisions belong to the draft at the time of the decision.
  const here = s => s && { ...s, at: standsOpen(was.get(s.ref), s) };
  const meant = pairs.map(f => ({ first: here(f.first), second: here(f.second) }));
  // A first look at the likeliest notes. Only an explicit continuation pays for the rest.
  // Finish each batch against the entire chapter before crediting a note, even across Stop.
  const livePaths = new Set(notes.map(n => n.path));
  const seen = new Set((r.reads?.notes || []).filter(p => livePaths.has(p))), found = [...(r.found || [])];
  const pending = notes.filter(n => !seen.has(n.path));
  if (!pending.length) {
    await save({ found: found.sort((a, b) => a.first.at - b.first.at), noteCount: notes.length,
      reads: { chapters: [c.n], notes: [...seen] } });
    return;
  }
  let offset = 0;
  while (pending.length) {
    let batch, start = 0;
    while (start < text.length) {
      let items;
      const raw = await call(r.agent, room => {
        if (room < 1000) throw new Error('There is no room for a note with this chapter.');
        const from = Math.max(0, start - 400);
        const chapter = { ref: c.ref, kind: 'chapter', manuscriptId: ms, title: c.title,
          text: text.slice(from, from + Math.floor(room * .6)) };
        let left = room - chapter.text.length;
        const pieces = [];
        for (const n of batch || pending) {
          const body = batch || pieces.length ? n.text : n.text.slice(offset);
          const take = left - n.title.length - 64;
          if (take < body.length && (pieces.length || batch)) break;
          if (take < 1 || (take < 500 && take < body.length)) break;
          pieces.push({ ref: n.ref, kind: 'note', title: n.title, text: body.slice(0, take) });
          left -= n.title.length + 64 + body.length;
          if (firstLook && pieces.length === 24) break;
        }
        if (!pieces.length || (batch && pieces.length !== batch.length)) throw new Error('There is no room for a note with this chapter.');
        items = [chapter, ...pieces];
        const material = items.map((i, n) => (n ? '[Note ' + n + '] ' + i.title : '[Chapter]') + '\n' + i.text).join('\n\n');
        return { given: true, items, how: [conflicts], more: [fence('compare', material)], form: format };
      });
      batch = items.slice(1);
      let complete = false;
      for (const row of replies(raw)) {
        if (row?.end === true) { complete = true; break; }
        if (!Number.isInteger(row?.note) || row.note < 1 || !items[row.note]) continue;
        const first = exact(items[0], row.sentence, was), second = exact(items[row.note], row.words, was);
        if (!first || !second || [...meant, ...found].some(f => overlaps(f.first, first) && overlaps(f.second, second))) continue;
        found.push({ id: 'f' + (found.length + 1), state: 'open', kind: 'contradiction', by: r.agent, first, second, why: 'The two passages disagree.' });
      }
      if (!complete) throw new Error('The answer broke off. Try the check again.');
      start = Math.max(0, start - 400) + items[0].text.length;
    }
    for (const piece of batch) {
      if (offset + piece.text.length < pending[0].text.length) offset += piece.text.length - 400;
      else { seen.add(pending.shift().path); offset = 0; }
    }
    await save({ found: found.sort((a, b) => a.first.at - b.first.at), noteCount: notes.length,
      reads: { chapters: [c.n], notes: [...seen] } });
    if (firstLook) break;
  }
}

export async function mendPair({ r, ms, was, prior, call, fence }) {
  const old = prior.find(x => x.id === r.mends && x.checkNotes);
  const pair = old?.found?.find(f => f.id === r.correct.id && f.state === 'open');
  const target = pair?.[r.correct.side], both = [pair?.first, pair?.second];
  const chosen = r.about.path ? 'note:' + r.about.path : r.about.n && formatChapterId(ms, r.about.n);
  if (!target || chosen !== target.ref || target.words !== r.about.part?.words || both.some(s => !s || standsOpen(was.get(s.ref), s) < 0)) throw new Error('Those words are no longer there or open.');
  const items = both.map(s => ({ ref: s.ref, ...(s === pair.first ? { kind: 'chapter', manuscriptId: ms } : { kind: 'note' }),
    title: s === target ? 'Change this' : 'Keep this', text: s.words }));
  const raw = await call(r.agent, () => ({ given: true, items, how: ['Resolve this one contradiction. Change only the quoted words marked Change this. Keep the voice and language of the original.'],
    more: [fence('pair', items.map(i => i.title + '\n' + i.text).join('\n\n'))],
    form: 'Only one JSON object, {"replacement":"the revised words"}.' }));
  const rows = replies(raw), instead = rows.length === 1 && rows[0].replacement;
  if (typeof instead !== 'string' || !instead.trim() || instead === target.words || instead.length > target.words.length + 500) throw new Error('No replacement came back.');
  return { changes: [{ ref: target.ref, words: target.words, instead, why: r.ask }], pages: [], gone: [], saw: [], whole: true, say: '' };
}
