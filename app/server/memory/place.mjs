// What an agent may note for the work. It points at a passage, and that is looked up here, as the agent is sent it. Into a book
// that somebody else wrote it may read something, with no word that it has only from elsewhere. Of what you wrote yourself, a draft or a
// note, it notes what stands there and nothing else. One that is private is a place that is not there, and a day is none.
import path from 'node:path';
import { getTextById, getWorkById, loadArchive } from '../archive.mjs';
import { isLongEnoughToQuote, realQuote } from '../agents/quotes.mjs';
import { fold } from '../import/same-words.mjs';
import { closed, NOTES, struck } from '../../ui/desk/withheld.js';
import { folded, hasWhatWasTold, isAboutThePerson, readsInto, saidOf, speaksOfTheWriter, standsIn } from './about-you.mjs';
import { closedNames, definitionsIn, withoutNames } from './closed-names.mjs';
import { readAllowedLinkedNote } from './linked-notes.mjs';
import { matchExclusion, passageRule, resolveAnchorRef } from './privacy.mjs';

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
  if (!a || shut(a.id, { workId: a.workId, textId: a.textId, kind: 'note' }) || passageRule(a, id => shut(id, { workId: a.workId, textId: a.textId }))) return null;
  return { workId: a.workId, text: String(a.note || ''), yours: true };
}

/** The paragraphs of a text in which a quotation stands; one that runs over several is all there is. */
export const around = (text, quote) => String(text).split(/\n\s*\n/).filter((p) => realQuote(p, quote) !== null).concat(quote);

const WHAT_IS_KEPT = 'A note for the work is kept when it points at a passage ("ref", and a "quote" that stands there) and, of a draft or a note of the reader, uses only words from it, or, of a book, begins with a name or a thing from it, names nobody else, and uses no word that comes from anywhere else.';
/** What an agent is told once when something was refused, so that it does not try again and again. */
export const MAY_BE_KEPT = `${WHAT_IS_KEPT} Of the reader, only a sentence of theirs is kept.`;

/** Looks up places as an agent is sent them: `text`, and `all` with the title over it. */
async function lookUp(archiveDir, { exclusions, archiveMap }) {
  let loaded = null;
  const names = await closedNames(archiveDir), archive = () => (loaded ??= loadArchive(archiveDir, { includeBlocks: false, includeTexts: false }));
  return async (ref) => {
    const place = await placeAt(archiveDir, ref, { exclusions, archiveMap, archive });
    if (!place) return null;
    const as = (text) => withoutNames(names, String(text || ''), { beside: place.beside || '', whole: true }), text = as(place.text), title = withoutNames(names, String(place.title || ''), { beside: text });
    return { ...place, text, title, all: `${title}\n\n${place.all ? as(place.all) : text}` };
  };
}
const inOneLine = (text) => folded(text).replace(/\s+/g, ' ').trim();
/** The words of a paragraph that this quotes, when only their accents or the signs that show nothing are written otherwise, or null. */
function inOtherSigns(text, quote) {
  const its = inOneLine(quote), one = its && inOneLine(text).includes(its) ? String(text).split(/\n\s*\n/).find((p) => inOneLine(p).includes(its)) : null;
  if (!one) return null;
  const all = fold(one), wanted = fold(quote).text.trim(), i = all.text.indexOf(wanted), there = i < 0 ? '' : one.slice(all.from[i], all.to[i + wanted.length - 1]);
  return there && inOneLine(there) === its ? there : null;
}
/** The pieces of evidence that hold: `[{ ev, place, its, quote }]`, its being the paragraphs around the quotation. */
async function holding(evidence, placeOf) {
  const out = [];
  for (const ev of (Array.isArray(evidence) ? evidence : []).slice(0, 12)) {
    const ref = resolveAnchorRef(ev), quote = String(ev?.quote || '').trim();
    if (!ref || !isLongEnoughToQuote(quote)) continue;
    const place = await placeOf(ref), real = place ? realQuote(place.text, quote) ?? inOtherSigns(place.text, quote) : null;
    if (real === null) continue;
    const its = around(place.text, real).join('\n\n');
    if (!(place.yours && OF_THEMSELVES.test(folded(its)))) out.push({ ev, ref, place, its, quote: real }); // else they speak of themselves there
  }
  return out;
}
/** Whether a claim may rest on these. told: all that the agent was given, `[{ text, work }]`, or null where nobody knows: then a book, too, is noted in its own words. */
function mayRest(claim, on, told) {
  const ofTheWriter = speaksOfTheWriter(claim), elsewhere = told?.filter((x) => !x.work || !on.some(({ place }) => place.workId === x.work));
  if (on.some(({ place, its }) => (place.printed ? !told || !hasWhatWasTold(claim, place.all, elsewhere) : !ofTheWriter) && standsIn(claim, place.yours ? `${place.title}\n\n${its}` : place.printed ? place.all : `${place.title}\n\n${place.text}`))) return true;
  if (!told || ofTheWriter || !on.length || on.some(({ place }) => !place.printed || place.living)) return false;
  const others = on.map(({ place }) => place.all).join('\n\n');
  return on.some(({ place, its }) => readsInto(claim, [its, place.title], { text: place.all, others, told: elsewhere }));
}

/**
 * The note an agent wants to make or to change, with what was looked up and nothing else of the agent's: `{ entry }`, or
 * `{ no: why }`. before: the entry it changes. told: all that the agent was given or has read for this answer (agents/prompt.mjs, givenIn).
 */
export async function noteForTheWork(archiveDir, act, { exclusions, archiveMap = null, before = null, told = null } = {}) {
  const sure = { sure: act?.sure, confidence: act?.confidence }, given = Array.isArray(act?.evidence) ? act.evidence : [], no = { no: WHAT_IS_KEPT };
  if (isAboutThePerson(act)) return no;
  if (before && !act.claim && !given.length) return (await thatStand(archiveDir, [before], { exclusions, archiveMap })).length ? { entry: sure } : no;
  const claim = String(act?.claim || before?.claim || '').replace(/\s+/g, ' ').trim(), placeOf = await lookUp(archiveDir, { exclusions, archiveMap });
  const found = await holding(given, placeOf), on = given.length ? found : await holding(before?.evidence, placeOf);
  if (!mayRest(claim, on, told)) return no;
  const evidence = found.map(({ ev, ref, place, quote }) => ({ ref, ...(place.workId ? { workId: place.workId } : {}), ...(place.textId ? { textId: place.textId } : {}), quote, for: ev.for !== false }));
  return { entry: before ? { ...(act.claim ? { claim } : {}), ...sure, ...(evidence.length ? { evidence, replaceEvidence: true } : {}) } : { kind: act.kind, about: 'work', claim, ...sure, evidence } };
}

/** Of these entries those that may go to an agent. One that was looked at when it was made says so (`stands`); an older one is looked at now. */
export async function thatStand(archiveDir, entries, { exclusions, archiveMap = null } = {}) {
  const out = [];
  let placeOf = null;
  for (const e of entries) {
    if (e.about === 'you' || e.stands === true) out.push(e);
    else if (e.evidence?.length && !isAboutThePerson({ claim: e.claim }) && mayRest(e.claim, await holding(e.evidence, (placeOf ??= await lookUp(archiveDir, { exclusions, archiveMap }))), null)) out.push(e);
  }
  return out;
}

/** What the reader says of somebody in the draft or the note they ask from, as an entry in their words, or null. said: the question, `{ text, ref, at }`. */
export async function saidOfTheDraft(archiveDir, act, { exclusions, archiveMap = null, said = [], where = [] } = {}) {
  const quotes = [act?.quote, ...(Array.isArray(act?.evidence) ? act.evidence : []).map((ev) => ev?.quote)], placeOf = await lookUp(archiveDir, { exclusions, archiveMap });
  for (const { ref } of where.slice(0, 12)) {
    const place = /^(?:ms-|note:)/.test(ref || '') ? await placeOf(ref) : null, claim = place && saidOf(quotes, said[0], place.all);
    if (claim) return { kind: 'understanding', about: 'you', of: ref, claim, asked: false, sure: 1, note: 'You said so.', at: said[0].at, evidence: [{ ref: said[0].ref, quote: claim, for: true }, { ref, note: 'Where you said it.', for: true }] };
  }
  return null;
}
