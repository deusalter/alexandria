// What an agent may note for the work. It points at a passage of a book, a draft or a note, and may read something into it, as
// long as it keeps to who and what is there. Of you, and of whoever wrote the text, it may say nothing. The place is looked
// up here, as the agent is sent it. One that is private is a place that is not there, and a day is none.
import path from 'node:path';
import { getTextById, getWorkById, loadArchive } from '../archive.mjs';
import { isLongEnoughToQuote, realQuote } from '../agents/quotes.mjs';
import { closed, NOTES, struck } from '../../ui/desk/withheld.js';
import { isAboutThePerson, readsInto, saidOf, speaksOfTheWriter, standsIn } from './about-you.mjs';
import { closedNames, definitionsIn, withoutNames } from './closed-names.mjs';
import { readAllowedLinkedNote } from './linked-notes.mjs';
import { matchExclusion, resolveAnchorRef } from './privacy.mjs';

const blockText = (b) => (typeof b?.text === 'string' ? b.text : (b?.lines || []).map((l) => (typeof l === 'string' ? l : l?.text || '')).join('\n'));
const noteText = (f) => (f.paragraphs || []).join('\n\n');
const chapterText = (ch) => closed(struck(ch.rawText || [].concat(ch.text || []).join('\n\n'), NOTES));
const OF_THEMSELVES = /\b(?:i|me|my|mine|myself)\b/i;
/** Whether a note is a day of yours, by its name or its folder. */
const isDay = (rel) => /(?:19|20)\d\d[-_. ]?\d\d[-_. ]?\d\d/.test(path.posix.basename(rel)) || /(?:^|\/)(?:daily|daybook|journals?|diar(?:y|ies)|logs?|daily[-_ ]?notes)\//i.test(rel);
/** Whether a book may tell of somebody who lives: of them only what stands there is noted. */
const ofTheLiving = (w) => !(w?.year && Number(w.year) < 1900) && (w?.kind === 'article' || /\b(?:auto)?biograph|\b(?:memoirs?|diar(?:y|ies)|journals?|letters|correspondence|interviews?|journalism|reportage)\b/i.test([w?.title, w?.subtitle, w?.kind, ...(w?.subjects || []), ...(w?.tags || [])].join(' ')));

/** The text of a place, `{ text, title, workId, textId, beside, all, printed, living, yours }`, or null. all: what it is a part of; yours: a note of the person's own. */
async function placeAt(archiveDir, ref, { exclusions, archiveMap, archive }) {
  const shut = (id, meta = {}) => Boolean(matchExclusion(exclusions, id, meta, archiveMap));
  if (shut(ref)) return null;
  if (ref.startsWith('note:')) {
    const { note } = await readAllowedLinkedNote(archiveDir, ref, exclusions, archiveMap);
    return note && !isDay(ref.slice('note:'.length)) ? { text: note.content, title: note.displayTitle, yours: true } : null;
  }
  if (ref.startsWith('ms-')) {
    const [id] = ref.split(/[/:#]/), at = ref.split(/[:#]/)[0], ms = ((await archive()).manuscripts || []).find((x) => x.id === id);
    const open = (ms?.chapters || []).filter((c) => !shut(c.id, { manuscriptId: id, kind: 'chapter' })), its = open.filter((c) => at === id || c.id === at);
    if (!its.length || shut(id, { manuscriptId: id, kind: 'manuscript' })) return null;
    return { title: [ms.title, ...(its.length === 1 ? [its[0].title] : [])].join(' · '), text: its.map(chapterText).join('\n\n'), all: open.map((c) => `${c.title}\n\n${chapterText(c)}`).join('\n\n') };
  }
  const t = await getTextById(archiveDir, ref.split(/[#:]/)[0]);
  if (t) {
    const at = { workId: t.workId, textId: t.id }, open = (b) => !shut(b.id, { ...at, kind: 'block' }), w = t.workId ? await getWorkById(archiveDir, t.workId) : null;
    if (shut(t.id, { ...at, kind: 'text' })) return null;
    const f = (t.footnotes || []).find((x) => x.id === ref);
    const parts = f ? (f.block && !open({ id: f.block }) ? [] : [noteText(f)]) : (t.blocks || []).filter((b) => (t.id === ref || b.id === ref) && open(b)).map(blockText);
    const beside = definitionsIn([...(t.blocks || []).map(blockText), ...(t.footnotes || []).map(noteText)].join('\n\n'));
    return parts.length ? { ...at, title: t.title, text: parts.join('\n\n'), beside, printed: true, living: ofTheLiving(w), all: [w?.title, w?.author, ...(t.blocks || []).filter(open).map(blockText)].join('\n\n') } : null;
  }
  const all = await archive();
  for (const w of all.works || []) {
    const p = (w.passages || []).find((x) => x.id === ref);
    if (p) return shut(p.id, { workId: w.id, kind: 'passage' }) ? null : { workId: w.id, title: w.title, text: String(p.text || ''), printed: true, living: ofTheLiving(w), all: `${w.title} ${w.author}` };
  }
  const a = (all.annotations || []).find((x) => x.id === ref);
  if (!a || shut(a.id, { workId: a.workId, textId: a.textId, kind: 'note' }) || (a.target && shut(a.target, { workId: a.workId, textId: a.textId }))) return null;
  return { workId: a.workId, text: String(a.note || ''), yours: true };
}

/** The paragraphs of a text in which a quotation stands; one that runs over several is all there is. */
export const around = (text, quote) => String(text).split(/\n\s*\n/).filter((p) => realQuote(p, quote) !== null).concat(quote);

const WHAT_IS_KEPT = 'A note for the work is kept when it begins with a name or a thing from the passage it points at ("ref", and a "quote" that stands there), names nobody else, and says nothing of the reader or of whoever wrote the text.';
/** What an agent is told once when something was refused, so that it does not try again and again. */
export const MAY_BE_KEPT = `${WHAT_IS_KEPT} Of the reader, only a sentence of theirs is kept.`;

/**
 * The note an agent wants to make or to change, with what was looked up and nothing else of the agent's: `{ entry }`, or
 * `{ no: why }`. before: the entry it changes. said, where: the question it answers, and what that was asked about; a
 * sentence of yours about somebody in your draft or your note is kept as you said it.
 */
export async function noteForTheWork(archiveDir, act, { exclusions, archiveMap = null, before = null, said = [], where = [] } = {}) {
  const sure = { sure: act?.sure, confidence: act?.confidence }, given = Array.isArray(act?.evidence) ? act.evidence : [];
  const no = { no: WHAT_IS_KEPT };
  if (before && !act.claim && !given.length) return { entry: sure };
  const claim = String(act?.claim || before?.claim || '').replace(/\s+/g, ' ').trim();
  let loaded = null;
  const names = await closedNames(archiveDir), archive = () => (loaded ??= loadArchive(archiveDir, { includeBlocks: false, includeTexts: false }));
  /** As the agent is sent it: `text`, and `all` with the title over it. */
  const placeOf = async (ref) => {
    const place = await placeAt(archiveDir, ref, { exclusions, archiveMap, archive });
    if (!place) return null;
    const as = (text) => withoutNames(names, String(text || ''), { beside: place.beside || '', whole: true }), text = as(place.text), title = withoutNames(names, String(place.title || ''), { beside: text });
    return { ...place, text, title, all: `${title}\n\n${place.all ? as(place.all) : text}` };
  };
  const found = [], passages = [], places = [];
  for (const [i, ev] of [...given, ...(before?.evidence || [])].slice(0, 12).entries()) {
    const ref = resolveAnchorRef(ev), quote = String(ev?.quote || '').trim();
    if (!ref || !isLongEnoughToQuote(quote)) continue;
    const place = await placeOf(ref), real = place ? realQuote(place.text, quote) : null;
    if (real === null) continue;
    const its = around(place.text, real);
    if (place.yours && OF_THEMSELVES.test(its.join(' '))) continue; // they speak of themselves there
    passages.push(...its, place.title);
    places.push({ ...place, its: [...its, place.title] });
    if (i < given.length) found.push({ ref, ...(place.workId ? { workId: place.workId } : {}), ...(place.textId ? { textId: place.textId } : {}), quote: real, for: ev.for !== false });
  }
  if (!places.length && !before) {
    const quotes = [act?.quote, ...given.map((ev) => ev?.quote)];
    for (const { ref } of where.slice(0, 12)) {
      const place = /^(?:ms-|note:)/.test(ref || '') ? await placeOf(ref) : null, its = place && saidOf(quotes, said[0], place.all);
      if (its) return { entry: { kind: 'understanding', about: 'work', claim: its.text, sure: 1, note: 'You said so.', evidence: [{ ref, note: 'Where you said it.', for: true }, { ref: its.ref, quote: its.text, for: true }] } };
    }
  }
  if (isAboutThePerson(act) || !places.length || (given.length && !found.length)) return no;
  const ofTheWriter = speaksOfTheWriter(claim), its = standsIn(claim, passages) && (!ofTheWriter || places.every((x) => x.printed));
  if (!its && (ofTheWriter || places.some((x) => x.living) || !places.some((x) => readsInto(claim, x.its, x.all, places.map((y) => y.all).join('\n\n'))))) return no;
  return { entry: before ? { ...(act.claim ? { claim } : {}), ...sure, ...(found.length ? { evidence: found } : {}) } : { kind: act.kind, about: 'work', claim, ...sure, evidence: found } };
}
