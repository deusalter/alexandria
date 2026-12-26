// What an agent may note for the work: what stands in a passage, a note, a chapter or a source that it points at, in the
// words of that passage. The place is looked up here, as the agent is sent it. One that is private is a place that is not there.
import path from 'node:path';
import { getTextById, loadArchive } from '../archive.mjs';
import { isLongEnoughToQuote, realQuote } from '../agents/quotes.mjs';
import { closed, NOTES, struck } from '../../ui/desk/withheld.js';
import { isAboutThePerson, standsIn } from './about-you.mjs';
import { closedNames, definitionsIn, withoutNames } from './closed-names.mjs';
import { readAllowedLinkedNote } from './linked-notes.mjs';
import { matchExclusion, resolveAnchorRef } from './privacy.mjs';

const blockText = (b) => (typeof b?.text === 'string' ? b.text : (b?.lines || []).map((l) => (typeof l === 'string' ? l : l?.text || '')).join('\n'));
const noteText = (f) => (f.paragraphs || []).join('\n\n');
const OF_THEMSELVES = /\b(?:i|me|my|mine|myself)\b/i;

/** The text of a place, `{ text, title, workId, textId, yours, beside }`, or null. yours: a note of the person's own. */
async function placeAt(archiveDir, ref, { exclusions, archiveMap, archive }) {
  const shut = (id, meta = {}) => Boolean(matchExclusion(exclusions, id, meta, archiveMap));
  if (shut(ref)) return null;
  if (ref.startsWith('note:')) {
    const { note } = await readAllowedLinkedNote(archiveDir, ref, exclusions, archiveMap);
    return note && !/^\d{4}-\d\d-\d\d/.test(path.posix.basename(ref)) ? { text: note.content, title: note.displayTitle, yours: true } : null; // a day is no source
  }
  const t = await getTextById(archiveDir, ref.split(/[#:]/)[0]);
  if (t) {
    const at = { workId: t.workId, textId: t.id }, open = (b) => !shut(b.id, { ...at, kind: 'block' });
    if (shut(t.id, { ...at, kind: 'text' })) return null;
    const f = (t.footnotes || []).find((x) => x.id === ref);
    const parts = f ? (f.block && !open({ id: f.block }) ? [] : [noteText(f)]) : (t.blocks || []).filter((b) => (t.id === ref || b.id === ref) && open(b)).map(blockText);
    const beside = definitionsIn([...(t.blocks || []).map(blockText), ...(t.footnotes || []).map(noteText)].join('\n\n'));
    return parts.length ? { ...at, title: t.title, text: parts.join('\n\n'), beside } : null;
  }
  const all = await archive();
  for (const w of all.works || []) {
    const p = (w.passages || []).find((x) => x.id === ref);
    if (p) return shut(p.id, { workId: w.id, kind: 'passage' }) ? null : { workId: w.id, title: w.title, text: String(p.text || '') };
  }
  for (const ms of all.manuscripts || []) {
    const ch = (ms.chapters || []).find((c) => c.id === ref);
    if (ch) return shut(ch.id, { manuscriptId: ms.id, kind: 'chapter' }) ? null : { title: `${ms.title} · ${ch.title}`, text: closed(struck(ch.rawText || [].concat(ch.text || []).join('\n\n'), NOTES)) };
  }
  const a = (all.annotations || []).find((x) => x.id === ref);
  if (!a || shut(a.id, { workId: a.workId, textId: a.textId, kind: 'note' }) || (a.target && shut(a.target, { workId: a.workId, textId: a.textId }))) return null;
  return { workId: a.workId, text: String(a.note || ''), yours: true };
}

/** The paragraphs of a text in which a quotation stands; one that runs over several is all there is. */
export const around = (text, quote) => String(text).split(/\n\s*\n/).filter((p) => realQuote(p, quote) !== null).concat(quote);

/**
 * The note an agent wants to make or to change, with what was looked up and nothing else of the agent's: `{ entry }`, or
 * `{ no: why }`. before: the entry it changes.
 */
export async function noteForTheWork(archiveDir, act, { exclusions, archiveMap = null, before = null } = {}) {
  const sure = { sure: act?.sure, confidence: act?.confidence }, given = Array.isArray(act?.evidence) ? act.evidence : [];
  if (isAboutThePerson(act)) return { no: 'This is about the reader. In a conversation in Alexandria, name the sentence they said with a "memory" item of your answer, "about": "you" and their words as "quote".' };
  if (before && !act.claim && !given.length) return { entry: sure };
  const claim = String(act?.claim || before?.claim || '').replace(/\s+/g, ' ').trim();
  let loaded = null;
  const names = await closedNames(archiveDir), archive = () => (loaded ??= loadArchive(archiveDir, { includeBlocks: false, includeTexts: false }));
  const found = [], passages = [];
  for (const [i, ev] of [...given, ...(before?.evidence || [])].slice(0, 12).entries()) {
    const ref = resolveAnchorRef(ev), quote = String(ev?.quote || '').trim();
    if (!ref || !isLongEnoughToQuote(quote)) continue;
    const place = await placeAt(archiveDir, ref, { exclusions, archiveMap, archive });
    const text = place && withoutNames(names, place.text, { beside: place.beside || '', whole: true }), real = place ? realQuote(text, quote) : null;
    if (real === null) continue;
    const its = around(text, real);
    if (place.yours && OF_THEMSELVES.test(its.join(' '))) continue; // they speak of themselves there
    passages.push(...its, withoutNames(names, String(place.title || ''), { beside: text }));
    if (i < given.length) found.push({ ref, ...(place.workId ? { workId: place.workId } : {}), ...(place.textId ? { textId: place.textId } : {}), quote: real, for: ev.for !== false });
  }
  if (!passages.length || (given.length && !found.length)) return { no: 'A note for the work needs the place it rests on: the "ref" of a passage, a note or a chapter, and a "quote" that stands there.' };
  if (!standsIn(claim, passages)) return { no: 'The passage does not say this. Say it in the words of the passage, or point at one that says so.' };
  return { entry: before ? { ...(act.claim ? { claim } : {}), ...sure, ...(found.length ? { evidence: found } : {}) } : { kind: act.kind, about: 'work', claim, ...sure, evidence: found } };
}
